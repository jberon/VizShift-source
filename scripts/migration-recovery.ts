import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  fsyncSync,
  chmodSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { z } from "zod";

export const RECOVERY_MANIFEST_PATH = join(process.cwd(), "migrations", "recovery-requirements.json");
export const MAX_EVIDENCE_BYTES = 1024 * 1024;
export const MAX_BACKUP_BYTES = 16 * 1024 ** 4; // explicit 16 TiB stat bound

/** Published SQLite read-only cutover, explicitly outside both portal modes. */
export function isSqliteReadOnlyCutoverBoot(
  env: NodeJS.ProcessEnv,
  resolveProvider: () => "sqlite" | "mssql",
): boolean {
  return env.NODE_ENV === "production" &&
    (env.REPLIT_DEPLOYMENT === "1" || env.REPLIT_DEPLOYMENT === "true") &&
    env.SKIP_MIGRATIONS_ON_BOOT === "true" &&
    env.PORTAL_ONLY === "false" &&
    (!env.PORTAL_STATELESS_BOOT || env.PORTAL_STATELESS_BOOT === "false") &&
    resolveProvider() === "sqlite";
}

/**
 * Recovery evidence is unnecessary only when this cutover opens NO database.
 * Select the restricted portal before migration startup; never use this to
 * waive evidence inside a migration runner. Provider resolution must retain
 * its refusal to guess when an unset provider has SQL Server configuration.
 */
export function isRecoveryExemptPortalBoot(
  env: NodeJS.ProcessEnv,
  resolveProvider: () => "sqlite" | "mssql",
): boolean {
  const flag = env.PORTAL_STATELESS_BOOT;
  if (flag && flag !== "true" && flag !== "false") {
    throw new Error("PORTAL_STATELESS_BOOT must be exactly true or false");
  }
  if (flag === "true") {
    if (env.PORTAL_ONLY !== "true" || env.NODE_ENV !== "production") {
      throw new Error("PORTAL_STATELESS_BOOT=true requires PORTAL_ONLY=true and NODE_ENV=production");
    }
    if (env.SKIP_MIGRATIONS_ON_BOOT !== "true") {
      throw new Error("PORTAL_STATELESS_BOOT=true requires SKIP_MIGRATIONS_ON_BOOT=true");
    }
  }
  if (flag === "false" || env.NODE_ENV !== "production" ||
      env.PORTAL_ONLY !== "true" || env.SKIP_MIGRATIONS_ON_BOOT !== "true") return false;
  const published = env.REPLIT_DEPLOYMENT === "1" || env.REPLIT_DEPLOYMENT === "true";
  if (flag !== "true" && !published) return false;
  // Includes the supported non-MSSQL demo/default (unset → SQLite), but never
  // treats unknown provider names or ambiguous SQL Server config as a demo.
  return resolveProvider() === "sqlite";
}

const providerSchema = z.enum(["mssql", "sqlite"]);
const shaSchema = z.string().regex(/^[0-9a-f]{64}$/);
const labelSchema = z.string().min(1).max(256).regex(/^[^\u0000-\u001f\u007f]+$/);
const filenameSchema = z.string().min(1).max(255).refine(
  (value) => basename(value) === value && value !== "." && value !== ".." && !/[\\/]/.test(value),
  "must be a basename-safe filename",
);
const migrationFilenameSchema = z.string().min(1).max(255)
  .regex(/^\d{4}_[A-Za-z0-9_]+\.sql$/)
  .refine((value) => basename(value) === value && !/[\\/]/.test(value), "must be basename-safe");
const timestampSchema = z.string().datetime({ offset: true });
const destructiveOperationSchema = z.enum([
  "delete-from",
  "truncate-table",
  "drop-object",
  "alter-table",
  "update",
  "replace",
  "merge",
  "ambiguous-sql",
  "dynamic-sql",
]);

const mssqlCaptureBoundarySchema = z.object({
  batchIndex: z.number().int().positive(),
  batchCount: z.number().int().positive(),
  safeSetup: z.array(z.object({
    batchIndex: z.number().int().positive(),
    sha256: shaSchema,
    classification: z.literal("guarded-additive-column"),
    reason: z.string().min(1).max(1_000),
  }).strict()).max(20),
}).strict();

export const preStateProbeSchema = z.object({
  name: z.string().min(1).max(100).regex(/^[A-Za-z0-9._-]+$/),
  countSql: z.string().min(1).max(16_384),
  rowsSql: z.string().min(1).max(32_768),
  maxRows: z.number().int().positive().max(10_000),
  checksumColumns: z.array(z.string().min(1).max(128).regex(/^[A-Za-z_][A-Za-z0-9_]*$/))
    .min(1).max(32),
}).strict().superRefine((probe, context) => {
  for (const [field, sql, ordered] of [
    ["countSql", probe.countSql, false],
    ["rowsSql", probe.rowsSql, true],
  ] as const) {
    const stripped = stripSqlCommentsAndStrings(sql).trim();
    if (!/^SELECT\b/i.test(stripped) || /;\s*\S/.test(stripped) ||
        /\b(?:INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|CREATE|MERGE|EXEC(?:UTE)?)\b/i.test(stripped)) {
      context.addIssue({ code: "custom", path: [field], message: "must be one SELECT statement" });
    }
    if (ordered && !/\bORDER\s+BY\b/i.test(stripped)) {
      context.addIssue({ code: "custom", path: [field], message: "must include deterministic ORDER BY" });
    }
  }
});

export const recoveryManifestEntrySchema = z.object({
  provider: providerSchema,
  filename: migrationFilenameSchema,
  sha256: shaSchema,
  operations: z.array(destructiveOperationSchema),
  classification: z.string().min(1).max(100),
  rationale: z.string().min(1).max(2_000),
  freshInstallExempt: z.boolean(),
  recoveryRequired: z.boolean(),
  maxBackupAgeHours: z.number().positive().max(8_760),
  maxRestoreAgeHours: z.number().positive().max(8_760),
  preState: z.array(preStateProbeSchema).max(20),
  captureBoundary: mssqlCaptureBoundarySchema.optional(),
  nonRecoveryProof: z.object({
    kind: z.enum([
      "fresh-install-baseline",
      "transactional-lossless-rebuild",
      "recomputable-operational-update",
      "reviewed-additive-declaration",
    ]),
    verificationTest: z.string().regex(/^scripts\/[A-Za-z0-9._/-]+\.test\.ts$/)
      .refine((value) => !value.includes(".."), "must not traverse directories"),
    reviewedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    why: z.string().min(1).max(2_000),
  }).strict().optional(),
}).strict().superRefine((entry, context) => {
  if (entry.recoveryRequired && entry.preState.length === 0) {
    context.addIssue({ code: "custom", path: ["preState"], message: "recovery-required entries need probes" });
  }
  if (entry.provider === "mssql" && entry.recoveryRequired && !entry.captureBoundary) {
    context.addIssue({ code: "custom", path: ["captureBoundary"], message: "recovery-required MSSQL entries need an explicit capture boundary" });
  }
  if ((entry.provider !== "mssql" || !entry.recoveryRequired) && entry.captureBoundary) {
    context.addIssue({ code: "custom", path: ["captureBoundary"], message: "capture boundaries are only valid for recovery-required MSSQL entries" });
  }
  if (!entry.recoveryRequired && !entry.nonRecoveryProof) {
    context.addIssue({ code: "custom", path: ["nonRecoveryProof"], message: "non-recovery entries need reviewed proof" });
  }
});

export const recoveryManifestSchema = z.object({
  schemaVersion: z.literal(2),
  migrations: z.array(recoveryManifestEntrySchema).min(1),
  schemaDeclarations: z.array(z.tuple([
    providerSchema,
    migrationFilenameSchema,
    shaSchema,
    z.array(destructiveOperationSchema),
  ]).transform(([provider, filename, sha256, operations]) => ({
    provider,
    filename,
    sha256,
    operations,
  }))).default([]),
  schemaDeclarationProof: z.object({
    kind: z.literal("reviewed-schema-declaration"),
    verificationTest: z.string().regex(/^scripts\/[A-Za-z0-9._/-]+\.test\.ts$/)
      .refine((value) => !value.includes(".."), "must not traverse directories"),
    reviewedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    rationale: z.string().min(1).max(2_000),
    why: z.string().min(1).max(2_000),
  }).strict().optional(),
}).strict();

export type MigrationProvider = z.infer<typeof providerSchema>;
export type PreStateProbe = z.infer<typeof preStateProbeSchema>;
export type RecoveryManifestEntry = z.infer<typeof recoveryManifestEntrySchema>;
export type RecoveryManifest = z.infer<typeof recoveryManifestSchema>;
export type SchemaDeclaration = RecoveryManifest["schemaDeclarations"][number];
export type ExpectedRecoveryMigration = Pick<RecoveryManifestEntry, "provider" | "filename" | "sha256">;

const evidenceMigrationSchema = z.object({
  filename: migrationFilenameSchema,
  sha256: shaSchema,
}).strict();

const mssqlAlgorithmSchema = z.enum(["AES_128", "AES_192", "AES_256", "TRIPLE_DES_3KEY"]);
const mssqlEncryptorTypeSchema = z.enum(["CERTIFICATE", "ASYMMETRIC KEY"]);
const normalizedThumbprintSchema = z.string().regex(/^(?:[0-9a-f]{2})+$/).max(256);
const normalizedUuidSchema = z.string().uuid().refine((value) => value === value.toLowerCase(), "must be a normalized lowercase UUID");

export const verifiedEncryptionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("mssql-backup-header"),
    algorithm: mssqlAlgorithmSchema,
    encryptorType: mssqlEncryptorTypeSchema,
    encryptorThumbprint: normalizedThumbprintSchema,
    hasBackupChecksums: z.literal(true),
    backupFamilyGuid: normalizedUuidSchema,
    backupStartedAt: timestampSchema,
    backupFinishedAt: timestampSchema,
  }).strict(),
  z.object({
    kind: z.literal("sqlite-aes-256-gcm-container"),
    containerVersion: z.literal(1),
    authenticated: z.literal(true),
    keyReference: labelSchema,
    plaintextSha256: shaSchema,
    databaseIdentity: labelSchema,
    containerCreatedAt: timestampSchema,
  }).strict(),
]);
export type VerifiedEncryption = z.infer<typeof verifiedEncryptionSchema>;

const evidenceEncryptionSchema = z.discriminatedUnion("kind", [
  z.object({
    status: z.literal("encrypted"),
    kind: z.literal("mssql-backup-header"),
    algorithm: mssqlAlgorithmSchema,
    encryptorType: mssqlEncryptorTypeSchema,
    encryptorThumbprint: normalizedThumbprintSchema,
    hasBackupChecksums: z.literal(true),
    backupFamilyGuid: normalizedUuidSchema,
    backupStartedAt: timestampSchema,
    backupFinishedAt: timestampSchema,
    method: z.string(),
    keyReference: z.string(),
  }).strict(),
  z.object({
    status: z.literal("encrypted"),
    kind: z.literal("sqlite-aes-256-gcm-container"),
    containerVersion: z.literal(1),
    authenticated: z.literal(true),
    keyReference: labelSchema,
    plaintextSha256: shaSchema,
    databaseIdentity: labelSchema,
    containerCreatedAt: timestampSchema,
    method: z.literal("aes-256-gcm"),
  }).strict(),
]);

export const recoveryEvidenceSchema = z.object({
  schemaVersion: z.literal(3),
  provider: providerSchema,
  targetDatabaseId: labelSchema,
  migrations: z.array(evidenceMigrationSchema).min(1).max(1_000),
  issuedAt: timestampSchema,
  backup: z.object({
    id: labelSchema,
    artifactFilename: filenameSchema,
    sha256: shaSchema,
    bytes: z.number().int().positive().max(MAX_BACKUP_BYTES),
    snapshotCreatedAt: timestampSchema,
    artifactMtime: timestampSchema,
    integrityVerifiedAt: timestampSchema,
    integrityOutcome: z.literal("passed"),
    encryption: evidenceEncryptionSchema,
  }).strict(),
  restoreDrill: z.object({
    id: labelSchema,
    targetDatabaseId: labelSchema,
    backupSha256: shaSchema,
    environment: labelSchema,
    verifier: labelSchema,
    startedAt: timestampSchema,
    completedAt: timestampSchema,
    expiresAt: timestampSchema,
    outcome: z.literal("passed"),
    integrityOutcome: z.literal("passed"),
    measuredRestoreMs: z.number().int().positive().max(604_800_000),
  }).strict(),
}).strict().superRefine((evidence, context) => {
  const encryption = evidence.backup.encryption;
  if (evidence.provider === "mssql") {
    if (encryption.kind !== "mssql-backup-header") {
      context.addIssue({ code: "custom", path: ["backup", "encryption", "kind"], message: "MSSQL requires backup-header proof" });
    } else {
      if (evidence.targetDatabaseId !== encryption.backupFamilyGuid) {
        context.addIssue({ code: "custom", path: ["targetDatabaseId"], message: "must match backup family GUID" });
      }
      if (encryption.method !== `${encryption.algorithm}/${encryption.encryptorType}`) {
        context.addIssue({ code: "custom", path: ["backup", "encryption", "method"], message: "must be derived from algorithm/encryptorType" });
      }
      if (encryption.keyReference !== `thumbprint:${encryption.encryptorThumbprint}`) {
        context.addIssue({ code: "custom", path: ["backup", "encryption", "keyReference"], message: "must be derived from thumbprint" });
      }
      if (evidence.backup.snapshotCreatedAt !== encryption.backupFinishedAt) {
        context.addIssue({ code: "custom", path: ["backup", "snapshotCreatedAt"], message: "must equal MSSQL backupFinishedAt" });
      }
    }
  } else {
    if (encryption.kind !== "sqlite-aes-256-gcm-container") {
      context.addIssue({ code: "custom", path: ["backup", "encryption", "kind"], message: "SQLite requires authenticated container proof" });
    } else {
      if (evidence.targetDatabaseId !== encryption.databaseIdentity) {
        context.addIssue({ code: "custom", path: ["targetDatabaseId"], message: "must match container database identity" });
      }
      if (evidence.backup.snapshotCreatedAt !== encryption.containerCreatedAt) {
        context.addIssue({ code: "custom", path: ["backup", "snapshotCreatedAt"], message: "must equal authenticated containerCreatedAt" });
      }
    }
  }
});

export type RecoveryEvidence = z.infer<typeof recoveryEvidenceSchema>;

export const recoveryRequestSchema = z.object({
  schemaVersion: z.literal(1),
  provider: providerSchema,
  targetDatabaseId: labelSchema,
  migrations: z.array(evidenceMigrationSchema).min(1).max(1_000),
  digest: shaSchema,
  createdAt: timestampSchema,
}).strict();
export type RecoveryRequest = z.infer<typeof recoveryRequestSchema>;

export function validateRecoveryRequest(input: unknown): RecoveryRequest {
  const parsed = recoveryRequestSchema.safeParse(input);
  if (!parsed.success) {
    throw new RecoveryGateError("malformed", `Malformed recovery request: ${parsed.error.message}`);
  }
  const tagged = parsed.data.migrations.map((migration) => ({
    provider: parsed.data.provider,
    filename: migration.filename,
    sha256: migration.sha256,
  }));
  if (parsed.data.digest !== expectedSetDigest(tagged)) {
    throw new RecoveryGateError("mismatch", "Recovery request digest does not match its exact ordered migration set");
  }
  return parsed.data;
}

export const RECOVERY_EXIT_CODES = {
  missing: 9,
  malformed: 10,
  stale: 11,
  mismatch: 12,
  invalid: 13,
  prestate: 14,
} as const;
export type RecoveryGateReason = keyof typeof RECOVERY_EXIT_CODES;

export class RecoveryGateError extends Error {
  readonly exitCode: number;
  constructor(readonly reason: RecoveryGateReason, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "RecoveryGateError";
    this.exitCode = RECOVERY_EXIT_CODES[reason];
  }
}

/** Removes comments and literal contents while retaining token boundaries. */
export function stripSqlCommentsAndStrings(sql: string): string {
  let out = "";
  let i = 0;
  let state: "code" | "line" | "block" | "string" = "code";
  while (i < sql.length) {
    const c = sql[i], n = sql[i + 1];
    if (state === "code" && c === "-" && n === "-") { state = "line"; out += "  "; i += 2; continue; }
    if (state === "code" && c === "/" && n === "*") { state = "block"; out += "  "; i += 2; continue; }
    if (state === "code" && c === "'") { state = "string"; out += " "; i++; continue; }
    if (state === "line") {
      if (c === "\n") { state = "code"; out += "\n"; } else out += " ";
      i++; continue;
    }
    if (state === "block") {
      if (c === "*" && n === "/") { state = "code"; out += "  "; i += 2; }
      else { out += c === "\n" ? "\n" : " "; i++; }
      continue;
    }
    if (state === "string") {
      if (c === "'" && n === "'") { out += "  "; i += 2; }
      else if (c === "'") { state = "code"; out += " "; i++; }
      else { out += c === "\n" ? "\n" : " "; i++; }
      continue;
    }
    out += c; i++;
  }
  return out;
}

export type DestructiveOperation =
  | "delete-from"
  | "truncate-table"
  | "drop-object"
  | "alter-table"
  | "update"
  | "replace"
  | "merge"
  | "ambiguous-sql"
  | "dynamic-sql";

interface SqlToken {
  readonly value: string;
  readonly keyword: boolean;
  readonly depth: number;
}

/**
 * Quote- and comment-aware SQL lexer. Literals/comments are discarded and
 * delimited identifiers are retained as single opaque, non-keyword tokens.
 */
function tokenizeSql(sql: string): { tokens: SqlToken[]; ambiguous: boolean } {
  const tokens: SqlToken[] = [];
  let index = 0;
  let depth = 0;
  let ambiguous = false;
  const push = (value: string, keyword: boolean): void => {
    tokens.push({ value: keyword ? value.toUpperCase() : value, keyword, depth });
  };
  while (index < sql.length) {
    const char = sql[index];
    const next = sql[index + 1];
    if (/\s/.test(char)) { index++; continue; }
    if (char === "-" && next === "-") {
      index += 2;
      while (index < sql.length && sql[index] !== "\n") index++;
      continue;
    }
    if (char === "/" && next === "*") {
      index += 2;
      let closed = false;
      while (index < sql.length) {
        if (sql[index] === "/" && sql[index + 1] === "*") {
          ambiguous = true;
          index += 2;
          continue;
        }
        if (sql[index] === "*" && sql[index + 1] === "/") {
          index += 2;
          closed = true;
          break;
        }
        index++;
      }
      if (!closed) ambiguous = true;
      continue;
    }
    if (char === "'") {
      index++;
      let closed = false;
      while (index < sql.length) {
        if (sql[index] === "'" && sql[index + 1] === "'") { index += 2; continue; }
        if (sql[index++] === "'") { closed = true; break; }
      }
      if (!closed) ambiguous = true;
      continue;
    }
    if (char === "[" || char === '"' || char === "`") {
      const close = char === "[" ? "]" : char;
      const start = index++;
      let closed = false;
      while (index < sql.length) {
        if (sql[index] === close && sql[index + 1] === close) { index += 2; continue; }
        if (sql[index++] === close) { closed = true; break; }
      }
      push(sql.slice(start, index), false);
      if (!closed) ambiguous = true;
      continue;
    }
    if (/[A-Za-z_]/.test(char)) {
      const start = index++;
      while (index < sql.length && /[A-Za-z0-9_$]/.test(sql[index])) index++;
      push(sql.slice(start, index), true);
      continue;
    }
    if (char === ")") depth = Math.max(0, depth - 1);
    if (";(),.".includes(char)) push(char, false);
    if (char === "(") depth++;
    index++;
  }
  return { tokens, ambiguous };
}

function isKeyword(tokens: readonly SqlToken[], index: number, value: string): boolean {
  return index >= 0 && index < tokens.length &&
    tokens[index].keyword && tokens[index].value === value;
}

export function scanDestructiveSql(sql: string): DestructiveOperation[] {
  const { tokens, ambiguous } = tokenizeSql(sql);
  const found = new Set<DestructiveOperation>();
  if (ambiguous) found.add("ambiguous-sql");
  for (let index = 0; index < tokens.length; index++) {
    if (isKeyword(tokens, index, "UPDATE")) found.add("update");
    if (isKeyword(tokens, index, "DELETE")) found.add("delete-from");
    if (isKeyword(tokens, index, "TRUNCATE")) found.add("truncate-table");
    if (isKeyword(tokens, index, "DROP")) found.add("drop-object");
    if (isKeyword(tokens, index, "ALTER") && isKeyword(tokens, index + 1, "TABLE")) {
      found.add("alter-table");
    }

    if ((isKeyword(tokens, index, "INSERT") && isKeyword(tokens, index + 1, "OR") &&
         isKeyword(tokens, index + 2, "REPLACE")) ||
        (isKeyword(tokens, index, "REPLACE") &&
         (isKeyword(tokens, index + 1, "INTO") || !isKeyword(tokens, index - 1, "OR")))) {
      found.add("replace");
    }

    if (isKeyword(tokens, index, "MERGE")) found.add("merge");
  }
  // Dynamic execution is deliberately rejected when its source cannot be
  // statically inspected. Literal destructive SQL was blanked during tokenization and is
  // still classified here because execution itself crosses the tripwire.
  if (tokens.some((token) => token.keyword &&
      (token.value === "EXEC" || token.value === "EXECUTE" || token.value === "SP_EXECUTESQL"))) {
    found.add("dynamic-sql");
  }
  return Array.from(found);
}

export interface ManifestLoadOptions {
  manifestPath?: string;
  migrationsRoot?: string;
  policyForwardOnly?: Set<string>;
}

export interface DiscoveredForwardMigration {
  provider: MigrationProvider;
  filename: string;
  sha256: string;
  body: string;
}

/** SQL Server GO splitting shared by manifest validation and the runner. */
export function splitMssqlGoBatches(body: string): string[] {
  return body
    .split(/^\s*GO\s*$/im)
    .map((batch) => batch.trim())
    .filter((batch) => batch.length > 0);
}

export function validateMssqlCaptureBoundary(
  entry: RecoveryManifestEntry,
  body: string,
  key = `${entry.provider}/${entry.filename}`,
): void {
  if (entry.provider !== "mssql" || !entry.recoveryRequired) return;
  const boundary = entry.captureBoundary;
  if (!boundary) throw new RecoveryGateError("invalid", `${key}: capture boundary is required`);
  const batches = splitMssqlGoBatches(body);
  if (boundary.batchCount !== batches.length ||
      boundary.batchIndex > batches.length ||
      boundary.safeSetup.length !== boundary.batchIndex - 1 ||
      boundary.safeSetup.some((setup, index) => setup.batchIndex !== index + 1)) {
    throw new RecoveryGateError("invalid", `${key}: capture boundary or safe-setup order is invalid`);
  }
  for (const setup of boundary.safeSetup) {
    const batch = batches[setup.batchIndex - 1];
    const digest = createHash("sha256").update(batch, "utf8").digest("hex");
    const setupSignals = scanDestructiveSql(batch);
    const stripped = stripSqlCommentsAndStrings(batch);
    if (digest !== setup.sha256) {
      throw new RecoveryGateError("mismatch", `${key}: safe-setup batch hash drift`);
    }
    if (setupSignals.some((signal) => signal !== "alter-table") ||
        /\b(?:INSERT|UPDATE|DELETE|MERGE|REPLACE|TRUNCATE|DROP|EXEC(?:UTE)?)\b/i.test(stripped) ||
        !/\bIF\s+(?:NOT\s+EXISTS\s*\(|COL_LENGTH\s*\()/i.test(stripped) ||
        !/\bALTER\s+TABLE\b[\s\S]*\bADD\b/i.test(stripped)) {
      throw new RecoveryGateError("invalid", `${key}: safe setup is not guarded additive schema work`);
    }
  }
  const boundarySignals = scanDestructiveSql(batches[boundary.batchIndex - 1]);
  if (!boundarySignals.some((signal) =>
    signal === "update" || signal === "delete-from" || signal === "truncate-table" ||
    signal === "drop-object" || signal === "replace" || signal === "merge")) {
    throw new RecoveryGateError("invalid", `${key}: capture boundary is additive-only`);
  }
}

/** Uses the runners' forward-file rule: *.sql excluding *.down.sql, lexicographically sorted. */
export function discoverForwardMigrations(
  migrationsRoot: string = join(process.cwd(), "migrations"),
): DiscoveredForwardMigration[] {
  return (["mssql", "sqlite"] as const).flatMap((provider) =>
    readdirSync(join(migrationsRoot, provider))
      .filter((filename) => filename.endsWith(".sql") && !filename.endsWith(".down.sql"))
      .sort()
      .map((filename) => {
        const body = readFileSync(join(migrationsRoot, provider, filename), "utf8");
        return {
          provider,
          filename,
          sha256: createHash("sha256").update(body, "utf8").digest("hex"),
          body,
        };
      }));
}

export function loadRecoveryManifest(options: ManifestLoadOptions = {}): RecoveryManifest {
  const path = options.manifestPath ?? RECOVERY_MANIFEST_PATH;
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(path, "utf8")); }
  catch (error) { throw new RecoveryGateError("malformed", `Cannot parse recovery manifest: ${(error as Error).message}`, { cause: error }); }
  const parsed = recoveryManifestSchema.safeParse(raw);
  if (!parsed.success) throw new RecoveryGateError("malformed", `Invalid recovery manifest: ${parsed.error.message}`);
  const root = options.migrationsRoot ?? join(process.cwd(), "migrations");
  let discovered: DiscoveredForwardMigration[];
  try { discovered = discoverForwardMigrations(root); }
  catch (error) {
    throw new RecoveryGateError("mismatch", `Cannot discover migration inventory: ${(error as Error).message}`, { cause: error });
  }
  const discoveredKeys = new Set(discovered.map((migration) => `${migration.provider}/${migration.filename}`));
  const keys = new Set<string>();
  for (const entry of parsed.data.migrations) {
    const key = `${entry.provider}/${entry.filename}`;
    if (keys.has(key)) throw new RecoveryGateError("invalid", `Duplicate recovery manifest entry: ${key}`);
    keys.add(key);
    const diskPath = join(root, entry.provider, entry.filename);
    let body: Buffer;
    try { body = readFileSync(diskPath); }
    catch { throw new RecoveryGateError("mismatch", `Manifest migration missing on disk: ${key}`); }
    const actual = createHash("sha256").update(body).digest("hex");
    if (actual !== entry.sha256) throw new RecoveryGateError("mismatch", `Manifest hash drift: ${key}`);
    const signals = scanDestructiveSql(body.toString("utf8"));
    if (signals.length !== entry.operations.length ||
        signals.some((signal, index) => signal !== entry.operations[index])) {
      throw new RecoveryGateError("mismatch", `${key}: manifest operations do not match lexical scan`);
    }
    validateMssqlCaptureBoundary(entry, body.toString("utf8"), key);
    if (!entry.recoveryRequired) {
      if (signals.includes("dynamic-sql") || signals.includes("ambiguous-sql")) {
        throw new RecoveryGateError("invalid", `${key}: dynamic or ambiguous SQL requires recoveryRequired=true`);
      }
      const proof = entry.nonRecoveryProof;
      if (!proof) throw new RecoveryGateError("invalid", `${key}: non-recovery classification requires nonRecoveryProof`);
      if (!existsSync(join(process.cwd(), proof.verificationTest))) {
        throw new RecoveryGateError("invalid", `${key}: nonRecoveryProof verification test does not exist`);
      }
      const allowed = signals.length === 0
        ? proof.kind === "reviewed-additive-declaration" &&
          (entry.classification === "additive-or-declaration" ||
           entry.classification === "rollback-floor-additive")
        : (proof.kind === "transactional-lossless-rebuild" &&
          entry.classification === "transactional-lossless-rebuild" &&
          signals.every((signal) => signal === "drop-object" || signal === "alter-table" || signal === "delete-from")) ||
        (proof.kind === "recomputable-operational-update" &&
          entry.classification === "operational-recomputable-update" &&
          signals.every((signal) => signal === "update" || signal === "alter-table" || signal === "delete-from")) ||
        (proof.kind === "fresh-install-baseline" &&
          entry.classification === "baseline-forward-only" && entry.freshInstallExempt);
      if (!allowed) {
        throw new RecoveryGateError("invalid", `${key}: nonRecoveryProof kind does not justify signals ${signals.join(", ")}`);
      }
    }
  }
  for (const declaration of parsed.data.schemaDeclarations) {
    const key = `${declaration.provider}/${declaration.filename}`;
    if (keys.has(key)) throw new RecoveryGateError("invalid", `Duplicate recovery manifest entry: ${key}`);
    keys.add(key);
    const diskPath = join(root, declaration.provider, declaration.filename);
    let body: Buffer;
    try { body = readFileSync(diskPath); }
    catch { throw new RecoveryGateError("mismatch", `Manifest migration missing on disk: ${key}`); }
    const actual = createHash("sha256").update(body).digest("hex");
    if (actual !== declaration.sha256) throw new RecoveryGateError("mismatch", `Manifest hash drift: ${key}`);
    const signals = scanDestructiveSql(body.toString("utf8"));
    if (signals.includes("dynamic-sql") || signals.includes("ambiguous-sql")) {
      throw new RecoveryGateError("invalid", `${key}: dynamic or ambiguous SQL cannot use a schema-declaration proof`);
    }
    if (signals.length !== declaration.operations.length ||
        signals.some((signal, index) => signal !== declaration.operations[index])) {
      throw new RecoveryGateError("mismatch", `${key}: schema-declaration operations do not match lexical scan`);
    }
  }
  if (parsed.data.schemaDeclarations.length > 0) {
    const proof = parsed.data.schemaDeclarationProof;
    if (!proof) throw new RecoveryGateError("invalid", "Schema declarations require a constrained reviewed proof");
    if (!existsSync(join(process.cwd(), proof.verificationTest))) {
      throw new RecoveryGateError("invalid", "Schema-declaration verification test does not exist");
    }
  }
  for (const migration of discovered) {
    const key = `${migration.provider}/${migration.filename}`;
    if (!keys.has(key)) throw new RecoveryGateError("mismatch", `Migration lacks manifest classification: ${key}`);
  }
  for (const key of Array.from(keys)) {
    if (!discoveredKeys.has(key)) throw new RecoveryGateError("mismatch", `Manifest entry is not a discovered forward migration: ${key}`);
  }
  if (options.policyForwardOnly) {
    for (const filename of Array.from(options.policyForwardOnly)) {
      if (!parsed.data.migrations.some((entry) => entry.filename === filename)) {
        throw new RecoveryGateError("invalid", `Policy forward-only migration lacks manifest entry: ${filename}`);
      }
    }
  }
  return parsed.data;
}

export function deriveExpectedDestructiveSet(
  pending: readonly { filename: string; sha256: string; body: string }[],
  provider: MigrationProvider,
  manifest: RecoveryManifest,
): ExpectedRecoveryMigration[] {
  return pending.flatMap((migration) => {
    const signals = scanDestructiveSql(migration.body);
    const sameName = manifest.migrations.find((entry) =>
      entry.provider === provider && entry.filename === migration.filename);
    const entry = sameName?.sha256 === migration.sha256 &&
      sameName.operations.length === signals.length &&
      signals.every((signal, index) => signal === sameName.operations[index])
      ? sameName
      : undefined;
    const sameDeclaration = manifest.schemaDeclarations.find((candidate) =>
      candidate.provider === provider && candidate.filename === migration.filename);
    const declaration = manifest.schemaDeclarationProof &&
      sameDeclaration?.sha256 === migration.sha256 &&
      sameDeclaration.operations.length === signals.length &&
      signals.every((signal, index) => signal === sameDeclaration.operations[index])
      ? sameDeclaration
      : undefined;
    if (!entry && !declaration) {
      throw new RecoveryGateError("mismatch", `Pending migration is undeclared, hash-stale, or operation-stale: ${provider}/${migration.filename}`);
    }
    if ((signals.includes("dynamic-sql") || signals.includes("ambiguous-sql")) && declaration) {
      throw new RecoveryGateError("mismatch", `Pending dynamic or ambiguous SQL requires recovery: ${provider}/${migration.filename}`);
    }
    if ((signals.includes("dynamic-sql") || signals.includes("ambiguous-sql")) &&
        !entry?.recoveryRequired) {
      throw new RecoveryGateError("mismatch", `Pending dynamic or ambiguous SQL requires recovery: ${provider}/${migration.filename}`);
    }
    if (!entry) return [];
    if (!entry.recoveryRequired) return [];
    return [{ provider, filename: migration.filename, sha256: migration.sha256 }];
  });
}

function canonicalize(value: unknown): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new RecoveryGateError("invalid", "Canonical JSON rejects non-finite numbers");
    return Object.is(value, -0) ? 0 : value;
  }
  if (typeof value === "bigint") return { $bigint: value.toString(10) };
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) throw new RecoveryGateError("invalid", "Canonical JSON rejects invalid dates");
    return { $date: value.toISOString() };
  }
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return { $bytes: Buffer.from(value).toString("hex") };
  }
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new RecoveryGateError("invalid", `Canonical JSON rejects unsupported object ${prototype?.constructor?.name ?? "type"}`);
    }
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, child]) => [key, canonicalize(child)]));
  }
  throw new RecoveryGateError("invalid", `Canonical JSON rejects ${typeof value}`);
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}
export function canonicalDigest(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value), "utf8").digest("hex");
}
export const expectedSetDigest = (set: readonly ExpectedRecoveryMigration[]): string => canonicalDigest(set);
export const evidenceDigest = (evidence: RecoveryEvidence): string => canonicalDigest(evidence);

export function createRecoveryRequest(
  provider: MigrationProvider,
  targetDatabaseId: string,
  migrations: readonly ExpectedRecoveryMigration[],
  createdAt: Date = new Date(),
): RecoveryRequest {
  return recoveryRequestSchema.parse({
    schemaVersion: 1, provider, targetDatabaseId,
    migrations: migrations.map(({ filename, sha256 }) => ({ filename, sha256 })),
    digest: expectedSetDigest(migrations),
    createdAt: createdAt.toISOString(),
  });
}

function dateMs(value: string, field: string): number {
  const result = Date.parse(value);
  if (!Number.isFinite(result)) throw new RecoveryGateError("malformed", `${field} is not a valid timestamp`);
  return result;
}

export const backupArtifactInspectionSchema = z.object({
  artifactFilename: filenameSchema,
  sha256: shaSchema,
  bytes: z.number().int().positive().max(MAX_BACKUP_BYTES),
  mtime: timestampSchema,
}).strict();
export type BackupArtifactInspection = z.infer<typeof backupArtifactInspectionSchema>;

export function inspectBackupArtifact(path: string): BackupArtifactInspection {
  let preflight;
  try {
    preflight = lstatSync(path);
  } catch (error) {
    throw new RecoveryGateError("missing", "Backup artifact is missing", { cause: error });
  }
  if (preflight.isSymbolicLink() || !preflight.isFile()) {
    throw new RecoveryGateError("invalid", "Backup artifact must be a regular non-symlink file");
  }
  const hash = createHash("sha256");
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  // O_NOFOLLOW closes the lstat/open race on platforms that expose it. The
  // preflight lstat below provides the portable rejection; fstat binds all
  // subsequent size/mtime/hash checks to the exact descriptor that was opened.
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);
  let fd: number;
  try {
    fd = openSync(path, flags);
  } catch (error) {
    throw new RecoveryGateError("invalid", "Backup artifact could not be opened without following links", { cause: error });
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new RecoveryGateError("invalid", "Backup artifact descriptor is not a regular file");
    if (stat.size <= 0 || stat.size > MAX_BACKUP_BYTES) {
      throw new RecoveryGateError("invalid", `Backup artifact size must be between 1 and ${MAX_BACKUP_BYTES} bytes`);
    }
    for (;;) {
      const bytesRead = readSync(fd, buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      hash.update(buffer.subarray(0, bytesRead));
    }
    return backupArtifactInspectionSchema.parse({
      artifactFilename: basename(path),
      sha256: hash.digest("hex"),
      bytes: stat.size,
      mtime: stat.mtime.toISOString(),
    });
  } finally {
    closeSync(fd);
  }
}

export interface CreateRecoveryEvidenceInput {
  request: RecoveryRequest;
  backupArtifactPath: string;
  /** Inspection captured from the exact descriptor/staged artifact restored. */
  restoredBackupArtifact: BackupArtifactInspection;
  restoredTargetDatabaseId: string;
  restoreEnvironment: string;
  verifier: string;
  restoreStartedAt: string;
  restoreCompletedAt: string;
  restoreExpiresAt: string;
  measuredRestoreMs: number;
  verifiedEncryption: VerifiedEncryption;
  issuedAt?: string;
  backupId?: string;
  restoreDrillId?: string;
}

/**
 * Builds evidence from an already restored artifact without claiming to
 * discover encryption or operator identity. The privileged caller explicitly
 * attests encryption method/key reference and verifier; operator/filesystem
 * access is the authenticity boundary, while hashes provide integrity/binding.
 */
export function createRecoveryEvidence(input: CreateRecoveryEvidenceInput): RecoveryEvidence {
  const request = validateRecoveryRequest(input.request);
  const restoredBackupArtifact = backupArtifactInspectionSchema.safeParse(input.restoredBackupArtifact);
  if (!restoredBackupArtifact.success) {
    throw new RecoveryGateError("malformed", `Malformed restored backup inspection: ${restoredBackupArtifact.error.message}`);
  }
  const parsedEncryption = verifiedEncryptionSchema.safeParse(input.verifiedEncryption);
  if (!parsedEncryption.success) {
    throw new RecoveryGateError("malformed", `Malformed verified encryption proof: ${parsedEncryption.error.message}`);
  }
  const verifiedEncryption = parsedEncryption.data;
  if (input.restoredTargetDatabaseId !== request.targetDatabaseId) {
    throw new RecoveryGateError("mismatch", "Restored target database does not match the recovery request");
  }
  if ((request.provider === "mssql" && verifiedEncryption.kind !== "mssql-backup-header") ||
      (request.provider === "sqlite" && verifiedEncryption.kind !== "sqlite-aes-256-gcm-container")) {
    throw new RecoveryGateError("mismatch", "Verified encryption proof does not match request provider");
  }
  if (verifiedEncryption.kind === "mssql-backup-header" &&
      request.targetDatabaseId !== verifiedEncryption.backupFamilyGuid) {
    throw new RecoveryGateError("mismatch", "MSSQL target database family ID does not match backup header");
  }
  if (verifiedEncryption.kind === "sqlite-aes-256-gcm-container" &&
      request.targetDatabaseId !== verifiedEncryption.databaseIdentity) {
    throw new RecoveryGateError("mismatch", "SQLite target database identity does not match container");
  }
  const artifact = inspectBackupArtifact(input.backupArtifactPath);
  if (canonicalJson(artifact) !== canonicalJson(restoredBackupArtifact.data)) {
    throw new RecoveryGateError("mismatch", "Current backup artifact does not match the exact bytes restored");
  }
  const encryption = verifiedEncryption.kind === "mssql-backup-header"
    ? {
        status: "encrypted" as const,
        ...verifiedEncryption,
        method: `${verifiedEncryption.algorithm}/${verifiedEncryption.encryptorType}`,
        keyReference: `thumbprint:${verifiedEncryption.encryptorThumbprint}`,
      }
    : {
        status: "encrypted" as const,
        ...verifiedEncryption,
        method: "aes-256-gcm" as const,
      };
  const snapshotCreatedAt = verifiedEncryption.kind === "mssql-backup-header"
    ? verifiedEncryption.backupFinishedAt
    : verifiedEncryption.containerCreatedAt;
  return recoveryEvidenceSchema.parse({
    schemaVersion: 3,
    provider: request.provider,
    targetDatabaseId: request.targetDatabaseId,
    migrations: request.migrations,
    issuedAt: input.issuedAt ?? input.restoreCompletedAt,
    backup: {
      id: input.backupId ?? `backup-${restoredBackupArtifact.data.sha256.slice(0, 24)}`,
      artifactFilename: restoredBackupArtifact.data.artifactFilename,
      sha256: restoredBackupArtifact.data.sha256,
      bytes: restoredBackupArtifact.data.bytes,
      snapshotCreatedAt,
      artifactMtime: restoredBackupArtifact.data.mtime,
      integrityVerifiedAt: input.restoreCompletedAt,
      integrityOutcome: "passed",
      encryption,
    },
    restoreDrill: {
      id: input.restoreDrillId ?? `restore-${request.digest.slice(0, 24)}`,
      targetDatabaseId: input.restoredTargetDatabaseId,
      backupSha256: restoredBackupArtifact.data.sha256,
      environment: input.restoreEnvironment,
      verifier: input.verifier,
      startedAt: input.restoreStartedAt,
      completedAt: input.restoreCompletedAt,
      expiresAt: input.restoreExpiresAt,
      outcome: "passed",
      integrityOutcome: "passed",
      measuredRestoreMs: input.measuredRestoreMs,
    },
  });
}

/**
 * Operator-controlled access to the evidence and backup is the authenticity
 * boundary. Their SHA-256 values provide integrity and exact-plan binding;
 * a self-reported hash is not a signature and does not authenticate a writer.
 */
export function validateRecoveryEvidence(input: {
  evidence: unknown;
  provider: MigrationProvider;
  targetDatabaseId: string;
  expectedMigrations: readonly ExpectedRecoveryMigration[];
  manifest: RecoveryManifest;
  backupArtifactPath: string;
  now?: Date;
}): RecoveryEvidence {
  const parsed = recoveryEvidenceSchema.safeParse(input.evidence);
  if (!parsed.success) throw new RecoveryGateError("malformed", `Malformed recovery evidence: ${parsed.error.message}`);
  const evidence = parsed.data;
  const now = (input.now ?? new Date()).getTime();
  if (evidence.provider !== input.provider || evidence.targetDatabaseId !== input.targetDatabaseId) {
    throw new RecoveryGateError("mismatch", "Evidence provider or target database does not match");
  }
  const expected = input.expectedMigrations.map(({ filename, sha256 }) => ({ filename, sha256 }));
  if (canonicalJson(evidence.migrations) !== canonicalJson(expected)) {
    throw new RecoveryGateError("mismatch", "Evidence migrations are not the exact ordered pending set");
  }
  const entries = input.expectedMigrations.map((migration) =>
    input.manifest.migrations.find((entry) =>
      entry.provider === input.provider && entry.filename === migration.filename && entry.sha256 === migration.sha256));
  if (entries.some((entry) => !entry)) throw new RecoveryGateError("mismatch", "Expected migration is absent from manifest");
  const backupHours = Math.min(...entries.map((entry) => entry!.maxBackupAgeHours));
  const restoreHours = Math.min(...entries.map((entry) => entry!.maxRestoreAgeHours));
  const futureTolerance = 5 * 60 * 1000;
  const issued = dateMs(evidence.issuedAt, "issuedAt");
  const backupCreated = dateMs(evidence.backup.snapshotCreatedAt, "backup.snapshotCreatedAt");
  const declaredArtifactMtime = dateMs(evidence.backup.artifactMtime, "backup.artifactMtime");
  const integrityAt = dateMs(evidence.backup.integrityVerifiedAt, "backup.integrityVerifiedAt");
  const restoreStarted = dateMs(evidence.restoreDrill.startedAt, "restoreDrill.startedAt");
  const restoreCompleted = dateMs(evidence.restoreDrill.completedAt, "restoreDrill.completedAt");
  const restoreExpires = dateMs(evidence.restoreDrill.expiresAt, "restoreDrill.expiresAt");
  // expiresAt is intentionally in the future; all observations must not be.
  if ([issued, backupCreated, declaredArtifactMtime, integrityAt, restoreStarted, restoreCompleted].some((time) => time > now + futureTolerance)) {
    throw new RecoveryGateError("invalid", "Recovery evidence contains a future timestamp");
  }
  if (backupCreated > integrityAt + futureTolerance ||
      backupCreated > restoreStarted + futureTolerance ||
      // The evidence builder records the final integrity verification when
      // the restore completes, so it may occur during (but never after) it.
      integrityAt > restoreCompleted + futureTolerance ||
      restoreStarted > restoreCompleted ||
      issued + futureTolerance < restoreCompleted ||
      restoreExpires <= restoreCompleted ||
      restoreExpires > restoreCompleted + restoreHours * 3_600_000) {
    throw new RecoveryGateError("invalid", "Restore drill timestamps are inconsistent");
  }
  const encryption = evidence.backup.encryption;
  if (encryption.kind === "mssql-backup-header") {
    const backupStarted = dateMs(encryption.backupStartedAt, "backup.encryption.backupStartedAt");
    const backupFinished = dateMs(encryption.backupFinishedAt, "backup.encryption.backupFinishedAt");
    if (backupStarted > backupFinished || backupFinished > restoreStarted + futureTolerance ||
        backupStarted > now + futureTolerance || backupFinished > now + futureTolerance) {
      throw new RecoveryGateError("invalid", "MSSQL backup header timeline is inconsistent");
    }
  } else {
    const containerCreated = dateMs(encryption.containerCreatedAt, "backup.encryption.containerCreatedAt");
    if (containerCreated > restoreStarted + futureTolerance || containerCreated > now + futureTolerance) {
      throw new RecoveryGateError("invalid", "SQLite authenticated container timestamp is inconsistent");
    }
  }
  const measuredDuration = restoreCompleted - restoreStarted;
  if (Math.abs(evidence.restoreDrill.measuredRestoreMs - measuredDuration) > 1_000) {
    throw new RecoveryGateError("invalid", "measuredRestoreMs does not match the restore interval");
  }
  if (now - issued > backupHours * 3_600_000 || now - backupCreated > backupHours * 3_600_000 ||
      now - restoreCompleted > restoreHours * 3_600_000 || restoreExpires < now) {
    throw new RecoveryGateError("stale", "Backup or restore evidence is stale/expired");
  }
  if (evidence.restoreDrill.backupSha256 !== evidence.backup.sha256 ||
      evidence.restoreDrill.targetDatabaseId !== input.targetDatabaseId) {
    throw new RecoveryGateError("mismatch", "Restore drill is not bound to this backup and target");
  }
  const artifact = inspectBackupArtifact(input.backupArtifactPath);
  if (artifact.bytes !== evidence.backup.bytes) throw new RecoveryGateError("mismatch", "Backup artifact size mismatch");
  if (artifact.mtime !== evidence.backup.artifactMtime) {
    throw new RecoveryGateError("mismatch", "Backup artifact mtime mismatch");
  }
  if (artifact.sha256 !== evidence.backup.sha256) throw new RecoveryGateError("mismatch", "Backup artifact digest mismatch");
  if (artifact.artifactFilename !== evidence.backup.artifactFilename) {
    throw new RecoveryGateError("mismatch", "Backup artifact filename mismatch");
  }
  return evidence;
}

export interface PreStateReportEntry {
  name: string;
  rowCount: number;
  sampledRows: number;
  truncated: boolean;
  algorithm: "sha256-canonical-json-v1";
  columns: string[];
  checksum: string;
}

export const preStateReportEntrySchema = z.object({
  name: z.string().min(1).max(100).regex(/^[A-Za-z0-9._-]+$/),
  rowCount: z.number().int().nonnegative(),
  sampledRows: z.number().int().nonnegative().max(10_000),
  truncated: z.boolean(),
  algorithm: z.literal("sha256-canonical-json-v1"),
  columns: z.array(z.string().min(1).max(128)).min(1).max(32),
  checksum: shaSchema,
}).strict();
export const preStateReportSchema = z.object({
  schemaVersion: z.literal(2),
  provider: providerSchema,
  targetDatabaseId: labelSchema,
  evidenceDigest: shaSchema,
  expectedMigrations: z.array(evidenceMigrationSchema).min(1).max(1_000),
  expectedMigrationsDigest: shaSchema,
  migration: evidenceMigrationSchema,
  createdAt: timestampSchema,
  probes: z.array(preStateReportEntrySchema).max(100),
}).strict().superRefine((report, context) => {
  const seen = new Set<string>();
  for (let index = 0; index < report.expectedMigrations.length; index++) {
    const migration = report.expectedMigrations[index];
    if (seen.has(migration.filename)) {
      context.addIssue({ code: "custom", path: ["expectedMigrations", index, "filename"], message: "duplicate migration filename" });
    }
    seen.add(migration.filename);
  }
  const tagged = report.expectedMigrations.map((migration) => ({
    provider: report.provider,
    filename: migration.filename,
    sha256: migration.sha256,
  }));
  if (report.expectedMigrationsDigest !== expectedSetDigest(tagged)) {
    context.addIssue({ code: "custom", path: ["expectedMigrationsDigest"], message: "does not match ordered expected migrations" });
  }
  const currentMatches = report.expectedMigrations.filter((migration) =>
    migration.filename === report.migration.filename && migration.sha256 === report.migration.sha256);
  if (currentMatches.length !== 1) {
    context.addIssue({ code: "custom", path: ["migration"], message: "current migration must appear exactly once with the same sha256" });
  }
});
export type PreStateReport = z.infer<typeof preStateReportSchema>;

export function buildPreStateReportEntry(
  probeInput: PreStateProbe,
  fullRowCount: number,
  returnedRows: readonly Record<string, unknown>[],
): PreStateReportEntry {
  const probe = preStateProbeSchema.parse(probeInput);
  if (!Number.isSafeInteger(fullRowCount) || fullRowCount < 0) throw new RecoveryGateError("prestate", "Invalid full row count");
  const bounded = returnedRows.slice(0, probe.maxRows);
  const projected = bounded.map((row) => Object.fromEntries(probe.checksumColumns.map((column) => {
    if (!(column in row)) throw new RecoveryGateError("prestate", `Probe row is missing checksum column ${column}`);
    return [column, row[column]];
  })));
  return {
    name: probe.name,
    rowCount: fullRowCount,
    sampledRows: bounded.length,
    truncated: fullRowCount > bounded.length || returnedRows.length > bounded.length,
    algorithm: "sha256-canonical-json-v1",
    columns: [...probe.checksumColumns],
    checksum: canonicalDigest(projected),
  };
}

export function readJsonFileStrict(path: string, maxBytes = MAX_EVIDENCE_BYTES): unknown {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch (error) {
    const reason = (error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "invalid";
    throw new RecoveryGateError(reason, reason === "missing" ? "JSON input is missing" : "JSON input could not be opened safely", { cause: error });
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new RecoveryGateError("invalid", "JSON input must be a regular non-symlink file");
    if (stat.size > maxBytes) throw new RecoveryGateError("invalid", `JSON input exceeds ${maxBytes} bytes`);
    const chunks: Buffer[] = [];
    let total = 0;
    const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, maxBytes + 1));
    for (;;) {
      const bytesRead = readSync(fd, buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      total += bytesRead;
      if (total > maxBytes) throw new RecoveryGateError("invalid", `JSON input exceeds ${maxBytes} bytes`);
      chunks.push(Buffer.from(buffer.subarray(0, bytesRead)));
    }
    try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
    catch (error) { throw new RecoveryGateError("malformed", `Malformed JSON: ${(error as Error).message}`, { cause: error }); }
  } finally {
    closeSync(fd);
  }
}

export function atomicWriteJson0600(path: string, value: unknown): void {
  try {
    const existing = lstatSync(path);
    if (existing.isSymbolicLink()) throw new RecoveryGateError("invalid", "Refusing to replace symlink");
  } catch (error) {
    if (error instanceof RecoveryGateError) throw error;
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const payload = `${JSON.stringify(value, null, 2)}\n`;
  if (Buffer.byteLength(payload, "utf8") > MAX_EVIDENCE_BYTES) {
    throw new RecoveryGateError("invalid", `JSON output exceeds ${MAX_EVIDENCE_BYTES} bytes`);
  }
  const temporary = join(dirname(path), `.${basename(path)}.${process.pid}.tmp`);
  let fd: number | undefined;
  try {
    fd = openSync(temporary, "wx", 0o600);
    writeFileSync(fd, payload, "utf8");
    fsyncSync(fd);
    closeSync(fd); fd = undefined;
    renameSync(temporary, path);
    chmodSync(path, 0o600);
  } catch (error) {
    if (fd !== undefined) closeSync(fd);
    try { unlinkSync(temporary); } catch { /* no temporary to clean */ }
    throw error;
  }
}

export function writeRecoveryRequest(path: string, request: unknown): void {
  atomicWriteJson0600(path, recoveryRequestSchema.parse(request));
}

export function writeRecoveryEvidence(path: string, evidence: unknown): void {
  atomicWriteJson0600(path, recoveryEvidenceSchema.parse(evidence));
}

export function writePreStateReport(path: string, report: unknown): void {
  atomicWriteJson0600(path, preStateReportSchema.parse(report));
}