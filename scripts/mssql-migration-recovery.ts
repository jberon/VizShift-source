import { mkdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { sql, type Kysely } from "kysely";
import {
  RecoveryGateError,
  buildPreStateReportEntry,
  canonicalDigest,
  createRecoveryRequest,
  deriveExpectedDestructiveSet,
  evidenceDigest,
  expectedSetDigest,
  loadRecoveryManifest,
  readJsonFileStrict,
  validateRecoveryEvidence,
  writePreStateReport,
  writeRecoveryRequest,
  type ExpectedRecoveryMigration,
  type RecoveryManifest,
  type RecoveryManifestEntry,
  type RecoveryEvidence,
} from "./migration-recovery";
import type { OnDiskMigration } from "./mssql-migrate";

export interface MssqlRecoveryOptions {
  now?: Date;
  env?: Record<string, string | undefined>;
  evidencePath?: string;
  backupPath?: string;
  reportDir?: string;
  requestPath?: string;
  targetIdentity?: <DB>(db: Kysely<DB>) => Promise<string>;
}

export interface MssqlRecoveryContext {
  manifest: RecoveryManifest;
  expected: ExpectedRecoveryMigration[];
  migrationsDigest?: string;
  targetDatabaseId?: string;
  evidenceDigest?: string;
  reportDir?: string;
  evidence?: RecoveryEvidence;
  evidencePath?: string;
  backupPath?: string;
  now?: Date;
}

export function normalizeMssqlFamilyGuid(value: unknown): string {
  const text = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(text)) {
    throw new RecoveryGateError("invalid", "SQL Server family_guid is absent or malformed");
  }
  return text;
}

/** @deprecated use normalizeMssqlFamilyGuid. */
export const normalizeMssqlDatabaseGuid = normalizeMssqlFamilyGuid;

export async function resolveMssqlTargetIdentity<DB>(db: Kysely<DB>): Promise<string> {
  try {
    const result = await sql<{ family_guid: unknown }>`
      SELECT CONVERT(varchar(36), [family_guid]) AS [family_guid]
      FROM sys.database_recovery_status
      WHERE [database_id] = DB_ID()
    `.execute(db);
    return normalizeMssqlFamilyGuid(result.rows[0]?.family_guid);
  } catch (error) {
    if (error instanceof RecoveryGateError) throw error;
    throw new RecoveryGateError("invalid", "Could not resolve stable SQL Server database identity");
  }
}

export async function prepareMssqlRecovery<DB>(input: {
  db: Kysely<DB>;
  pending: readonly OnDiskMigration[];
  freshInstall: boolean;
  dryRun: boolean;
  policyForwardOnly: Set<string>;
  options?: MssqlRecoveryOptions;
  log: (line: string) => void;
}): Promise<MssqlRecoveryContext> {
  const options = input.options ?? {};
  const manifest = loadRecoveryManifest({ policyForwardOnly: input.policyForwardOnly });
  let expected = deriveExpectedDestructiveSet(input.pending, "mssql", manifest);
  if (input.freshInstall) {
    expected = expected.filter((migration) => {
      const entry = manifest.migrations.find((candidate) =>
        candidate.provider === "mssql" && candidate.filename === migration.filename &&
        candidate.sha256 === migration.sha256);
      return !entry?.freshInstallExempt;
    });
  }
  if (expected.length === 0) return { manifest, expected };

  let normalizedTarget: string;
  try {
    const targetDatabaseId = await (options.targetIdentity ?? resolveMssqlTargetIdentity)(input.db);
    // Always normalize injected resolvers too; tests and alternate callers
    // cannot weaken the stable-identity contract.
    normalizedTarget = normalizeMssqlFamilyGuid(
      typeof targetDatabaseId === "string"
        ? targetDatabaseId
        : targetDatabaseId,
    );
  } catch (error) {
    if (error instanceof RecoveryGateError) throw error;
    throw new RecoveryGateError("invalid", "Could not resolve stable SQL Server database identity");
  }
  const migrationsDigest = expectedSetDigest(expected);
  const request = createRecoveryRequest("mssql", normalizedTarget, expected, options.now);
  const env = options.env ?? process.env;
  const requestPath = options.requestPath ?? env.MIGRATION_RECOVERY_REQUEST_OUT;
  if (requestPath) {
    try {
      writeRecoveryRequest(requestPath, request);
    } catch {
      throw new RecoveryGateError("invalid", "Recovery request could not be written");
    }
    input.log(
      `Recovery request ${basename(requestPath)} digest=${request.digest.slice(0, 12)}`,
    );
  }
  input.log(
    `Recovery required (${expected.map((migration) => migration.filename).join(", ")}); ` +
      `request digest=${request.digest.slice(0, 12)}`,
  );
  if (input.dryRun) {
    return { manifest, expected, targetDatabaseId: normalizedTarget, migrationsDigest };
  }

  const evidencePath = options.evidencePath ?? env.MIGRATION_RECOVERY_EVIDENCE;
  const backupPath = options.backupPath ?? env.MIGRATION_RECOVERY_BACKUP;
  if (!evidencePath || !backupPath) {
    throw new RecoveryGateError("missing", "Recovery evidence and backup artifact are required");
  }
  let evidenceInput: unknown;
  try {
    evidenceInput = readJsonFileStrict(evidencePath);
  } catch (error) {
    if (error instanceof RecoveryGateError) {
      throw new RecoveryGateError(error.reason, "Recovery evidence could not be read or parsed");
    }
    throw new RecoveryGateError("invalid", "Recovery evidence could not be read");
  }
  let evidence;
  try {
    evidence = validateRecoveryEvidence({
      evidence: evidenceInput,
      provider: "mssql",
      targetDatabaseId: normalizedTarget,
      expectedMigrations: expected,
      manifest,
      backupArtifactPath: backupPath,
      now: options.now,
    });
  } catch (error) {
    if (error instanceof RecoveryGateError) {
      throw new RecoveryGateError(error.reason, `Recovery evidence validation failed (${error.reason})`);
    }
    throw new RecoveryGateError("invalid", "Recovery evidence validation failed");
  }
  return {
    manifest,
    expected,
    targetDatabaseId: normalizedTarget,
    migrationsDigest,
    evidenceDigest: evidenceDigest(evidence),
    reportDir: options.reportDir ?? env.MIGRATION_RECOVERY_REPORT_DIR ??
      join(dirname(evidencePath), "migration-recovery-reports"),
    evidence,
    evidencePath,
    backupPath,
    now: options.now,
  };
}

export function revalidateMssqlRecovery(context: MssqlRecoveryContext): void {
  if (!context.evidence || !context.evidencePath || !context.evidenceDigest ||
      !context.targetDatabaseId || !context.backupPath) {
    throw new RecoveryGateError("invalid", "Recovery context cannot be revalidated");
  }
  try {
    const currentEvidence = validateRecoveryEvidence({
      evidence: readJsonFileStrict(context.evidencePath),
      provider: "mssql",
      targetDatabaseId: context.targetDatabaseId,
      expectedMigrations: context.expected,
      manifest: context.manifest,
      backupArtifactPath: context.backupPath,
      now: context.now,
    });
    if (evidenceDigest(currentEvidence) !== context.evidenceDigest) {
      throw new RecoveryGateError("mismatch", "Recovery evidence changed after initial validation");
    }
  } catch (error) {
    if (error instanceof RecoveryGateError) {
      throw new RecoveryGateError(error.reason, `Recovery evidence revalidation failed (${error.reason})`);
    }
    throw new RecoveryGateError("invalid", "Recovery evidence revalidation failed");
  }
}

function parseSafeCount(value: unknown): number {
  let count: number;
  if (typeof value === "number") count = value;
  else if (typeof value === "bigint") count = Number(value);
  else if (typeof value === "string" && /^(?:0|[1-9]\d*)$/.test(value)) count = Number(value);
  else throw new RecoveryGateError("prestate", "Probe count is not a non-negative integer");
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new RecoveryGateError("prestate", "Probe count exceeds the safe integer range");
  }
  return count;
}

function manifestEntry(
  context: MssqlRecoveryContext,
  migration: OnDiskMigration,
): RecoveryManifestEntry | undefined {
  if (!context.expected.some((item) => item.filename === migration.filename && item.sha256 === migration.sha256)) {
    return undefined;
  }
  return context.manifest.migrations.find((entry) =>
    entry.provider === "mssql" && entry.filename === migration.filename &&
    entry.sha256 === migration.sha256);
}

/** Captures pre-state at the manifest's reviewed batch boundary in the same
 * driver transaction as that batch, while the pinned session applock is held. */
export async function captureMssqlPreState<DB>(
  db: Kysely<DB>,
  migration: OnDiskMigration,
  context: MssqlRecoveryContext,
  now: Date,
  log: (line: string) => void,
): Promise<void> {
  const entry = manifestEntry(context, migration);
  if (!entry) return;
  try {
    if (!context.targetDatabaseId || !context.migrationsDigest ||
        !context.evidenceDigest || !context.reportDir) {
      throw new Error("Recovery context is incomplete");
    }
    const probes = [];
    for (const probe of entry.preState) {
      const countResult = await sql.raw<{ row_count: unknown }>(probe.countSql).execute(db);
      if (countResult.rows.length !== 1) {
        throw new Error("Probe count query did not return exactly one row");
      }
      const countRow = countResult.rows[0] as Record<string, unknown> | undefined;
      const fullCount = parseSafeCount(countRow?.row_count);
      const rowResult = await sql.raw<Record<string, unknown>>(probe.rowsSql).execute(db);
      if (rowResult.rows.length > probe.maxRows) {
        throw new Error("Probe returned more than its declared row bound");
      }
      probes.push(buildPreStateReportEntry(probe, fullCount, rowResult.rows));
    }
    mkdirSync(context.reportDir, { recursive: true, mode: 0o700 });
    const stamp = now.toISOString().replace(/[:.]/g, "-");
    const filename = `${basename(migration.filename, ".sql")}-${stamp}.json`;
    const report = {
      schemaVersion: 2,
      provider: "mssql",
      targetDatabaseId: context.targetDatabaseId,
      createdAt: now.toISOString(),
      evidenceDigest: context.evidenceDigest,
      expectedMigrations: context.expected.map(({ filename, sha256 }) => ({ filename, sha256 })),
      expectedMigrationsDigest: expectedSetDigest(context.expected),
      migration: { filename: migration.filename, sha256: migration.sha256 },
      probes,
    };
    writePreStateReport(join(context.reportDir, filename), report);
    log(`  Pre-state report ${filename} digest=${canonicalDigest(report).slice(0, 12)}`);
  } catch (error) {
    if (error instanceof RecoveryGateError && error.reason === "prestate") throw error;
    throw new RecoveryGateError("prestate", `Pre-state capture failed for ${migration.filename}`);
  }
}