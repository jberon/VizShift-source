import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import { WINDOWS_RELEASE_CHECKS } from "@shared/windowsRelease";
import pinnedBaseline from "../../packaging/windows/upgrade-baseline.json";
import { isNewerVersion } from "../../packaging/windows/upgrade-version.cjs";

const hash = z.string().regex(/^[a-f0-9]{64}$/i);
const revision = z.string().regex(/^[a-f0-9]{40}$/i);
const version = z.string().refine((value) => {
  try {
    isNewerVersion(value, value);
    return true;
  } catch {
    return false;
  }
}, "Invalid SemVer version");
const size = z.number().int().positive().max(4 * 1024 ** 3);
const fileName = z.string().max(140).regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*\.zip$/)
  .refine((name) => !name.includes(".."));
const baselineSchema = z.object({
  version, revision, sha256: hash, sizeBytes: size, fileName,
  nodeVersion: z.string().regex(/^v?\d+\.\d+\.\d+$/),
}).strict();
const provenanceSchema = z.object({
  repository: z.string().min(1), runId: z.string().min(1),
  runUrl: z.string().url(), workflowCommit: revision,
  sourceKind: z.literal("allowlisted-current-workspace-snapshot"),
  sourceArchiveSha256: hash, artifactId: z.string().min(1),
  artifactSha256: hash, verifiedAt: z.string().datetime(),
}).strict();
const retentionSchema = z.object({
  kind: z.literal("private-git-commit"), repository: z.string().min(1),
  commit: revision, tree: revision, manifestSha256: hash,
}).strict();
const pinSchema = z.object({
  schemaVersion: z.literal(1),
  baseline: baselineSchema,
  provenance: provenanceSchema,
  archive: retentionSchema.extend({
    retentionRef: z.string().min(1), manifestPath: z.string().min(1),
    parts: z.array(z.object({
      path: z.string().min(1), blobSha: revision, sha256: hash, sizeBytes: size,
    }).strict()).nonempty(),
  }).strict(),
}).strict();
const pin = pinSchema.safeParse(pinnedBaseline);
const candidateProvenanceBase = z.object({
  repository: z.string().min(1), runId: z.string().min(1),
  runAttempt: z.number().int().positive(), workflowCommit: revision,
});
const candidateProvenanceSchema = z.discriminatedUnion("sourceKind", [
  candidateProvenanceBase.extend({
    sourceKind: z.literal("allowlisted-current-workspace-snapshot"),
    sourceArchiveSha256: hash,
  }).strict(),
  candidateProvenanceBase.extend({
    sourceKind: z.literal("git-checkout"),
    sourceArchiveSha256: z.null(),
  }).strict(),
]);
const migrationSchema = z.object({
  filename: z.string().regex(/^[^/\\]+\.sql$/i)
    .refine((name) => !/(?:^|[._-])down\.sql$/i.test(name)),
  sha256: hash,
}).strict();
const schemaVerdict = z.object({
  status: z.enum(["passed", "not_tested_no_pending_changes"]),
  historicalSchemaMigrationTested: z.boolean(),
  pendingMigrations: z.array(migrationSchema),
  appliedMigrations: z.array(migrationSchema),
  beforeLedgerSha256: hash, afterLedgerSha256: hash,
  beforeSchemaSha256: hash, afterSchemaSha256: hash,
}).strict();
const restoreCaseBase = {
  status: z.literal("passed"), completedAt: z.string().datetime(),
  candidateOpened: z.literal(true), conversionReportsApi: z.literal(true),
  settingsApi: z.literal(true), objectRoundTrip: z.literal(true),
  sourceBackupSha256: hash, integrityCheck: z.literal(true),
  isolatedWorkspace: z.literal(true), sourceBackupUnchanged: z.literal(true),
  upgradeWorkspaceUnchanged: z.literal(true), sessionSecret: z.literal(true),
  conversionCount: z.number().int().positive(),
  reportCount: z.number().int().positive(),
  settingCount: z.literal(3), storageFileCount: z.number().int().positive(),
  conversionIds: z.literal(true), conversionReports: z.literal(true),
  settings: z.literal(true), storageFiles: z.literal(true),
  schema: schemaVerdict,
};
const backupRestoreSchema = z.object({
  schemaVersion: z.literal(1), status: z.literal("passed"),
  objectRecovery: z.literal("separate-baseline-storage-snapshot"),
  plain: z.object({
    ...restoreCaseBase,
    sourceKind: z.literal("baseline-created-backup"),
    encryptedArtifactSha256: z.null(),
    encryptionAuthenticated: z.literal(false), wrongKeyRejected: z.literal(false),
  }).strict(),
  encrypted: z.object({
    ...restoreCaseBase,
    sourceKind: z.literal("candidate-encrypted-baseline-backup"),
    encryptedArtifactSha256: hash,
    encryptionAuthenticated: z.literal(true), wrongKeyRejected: z.literal(true),
  }).strict(),
}).strict();
const upgradeSchema = z.object({
  schemaVersion: z.literal(1), status: z.literal("passed"),
  fixtureKind: z.literal("retained-historical-package"),
  historicalReleaseTested: z.literal(true),
  baseline: baselineSchema.extend({
    provenance: provenanceSchema, retention: retentionSchema,
  }).strict(),
  candidate: z.object({
    version, revision, sha256: hash, sizeBytes: size,
    provenance: candidateProvenanceSchema,
  }).strict(),
  executableChanges: z.array(z.enum([
    "app/dist/index.cjs", "app/dist/worker.cjs", "VizShift.exe",
  ])).nonempty().refine((changes) => new Set(changes).size === changes.length),
  workspace: z.object({ disposable: z.literal(true), synthetic: z.literal(true) }).strict(),
  preservation: z.object({
    conversionCount: z.number().int().positive(),
    reportCount: z.number().int().positive(),
    settingCount: z.number().int().min(3),
    storageFileCount: z.number().int().positive(),
    backupFileCount: z.number().int().positive(),
    workspaceIdentity: z.literal(true), conversionIds: z.literal(true),
    conversionReports: z.literal(true), settings: z.literal(true),
    storageFiles: z.literal(true), backupFiles: z.literal(true),
    browserResume: z.literal(true), userIdentity: z.literal(true),
    settingsApi: z.literal(true), objectRoundTrip: z.literal(true),
  }).strict(),
  schema: schemaVerdict,
  backupRestore: backupRestoreSchema,
}).strict();

export const releaseSchema = z.object({
  schemaVersion: z.union([z.literal(1), z.literal(2)]),
  platform: z.literal("win32"),
  arch: z.literal("x64"),
  version, revision,
  nodeVersion: z.string().regex(/^v?\d+\.\d+\.\d+$/),
  fileName, sha256: hash, sizeBytes: size,
  signed: z.literal(false),
  provenance: z.unknown().optional(),
  verification: z.object({
    status: z.enum(["passed", "not_run"]),
    platform: z.literal("win32"),
    completedAt: z.string().datetime().nullable(),
    checks: z.array(z.string()).max(100),
    upgrade: z.unknown().optional(),
  }),
  // Written after the Windows harness compares the inventory with the actual
  // candidate extraction, not the older baseline. Not an online audit verdict.
  securityAudit: z.object({
    candidateZipSha256: z.string().regex(/^[a-f0-9]{64}$/),
    packageLockSha256: z.string().regex(/^[a-f0-9]{64}$/),
    inventorySha256: z.string().regex(/^[a-f0-9]{64}$/),
    completedAt: z.string().datetime(),
  }).nullish(),
});
export type WindowsReleaseManifest = z.infer<typeof releaseSchema>;

function sameFields(a: unknown, b: unknown): boolean {
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  return Object.keys(left).length === Object.keys(right).length
    && Object.keys(left).every((key) => left[key] === right[key]);
}

function validMigrationVerdict(schema: z.infer<typeof upgradeSchema>["schema"]): boolean {
  const pending = schema.pendingMigrations, applied = schema.appliedMigrations;
  if (pending.length === 0) {
    return applied.length === 0 && schema.status === "not_tested_no_pending_changes"
      && !schema.historicalSchemaMigrationTested
      && schema.beforeLedgerSha256 === schema.afterLedgerSha256
      && schema.beforeSchemaSha256 === schema.afterSchemaSha256;
  }
  const sorted = (entries: typeof pending) =>
    entries.every((entry, index) => index === 0 || entries[index - 1].filename < entry.filename);
  return schema.status === "passed" && schema.historicalSchemaMigrationTested
    && pending.length === applied.length && sorted(pending) && sorted(applied)
    && pending.every((entry, index) => sameFields(entry, applied[index]))
    && schema.beforeLedgerSha256 !== schema.afterLedgerSha256;
}

/** Preserve the historical-upgrade gate independently of advisory freshness. */
export function hasWindowsEvidence(manifest: WindowsReleaseManifest): boolean {
  if (manifest.schemaVersion !== 2 || !pin.success) return false;
  const upgrade = upgradeSchema.safeParse(manifest.verification.upgrade);
  const candidateProvenance = candidateProvenanceSchema.safeParse(manifest.provenance);
  if (!upgrade.success || !candidateProvenance.success) return false;
  const proof = upgrade.data;
  const { plain, encrypted } = proof.backupRestore;
  const { baseline, provenance, archive } = pin.data;
  const { retention, provenance: proofProvenance, ...proofBaseline } = proof.baseline;
  if (!sameFields(proofBaseline, baseline) || !sameFields(proofProvenance, provenance)
    || !sameFields(retention, {
      kind: archive.kind, repository: archive.repository, commit: archive.commit,
      tree: archive.tree, manifestSha256: archive.manifestSha256,
    })
    || !sameFields(proof.candidate.provenance, candidateProvenance.data)
    || !sameFields({
      version: proof.candidate.version, revision: proof.candidate.revision,
      sha256: proof.candidate.sha256, sizeBytes: proof.candidate.sizeBytes,
    }, {
      version: manifest.version, revision: manifest.revision,
      sha256: manifest.sha256, sizeBytes: manifest.sizeBytes,
    })
    || !isNewerVersion(manifest.version, baseline.version)
    || manifest.revision.toLowerCase() === baseline.revision.toLowerCase()
    || manifest.sha256.toLowerCase() === baseline.sha256.toLowerCase()
    || proof.preservation.conversionCount !== proof.preservation.reportCount
    || !validMigrationVerdict(proof.schema)
    || plain.sourceBackupSha256.toLowerCase() !== encrypted.sourceBackupSha256.toLowerCase()
    || ![plain, encrypted].every((restored) =>
      restored.conversionCount === proof.preservation.conversionCount
      && restored.reportCount === proof.preservation.reportCount
      && restored.conversionCount === restored.reportCount
      && restored.settingCount === proof.preservation.settingCount
      && restored.storageFileCount === proof.preservation.storageFileCount
      && isDeepStrictEqual(restored.schema, proof.schema)
      && validMigrationVerdict(restored.schema)
      && Date.parse(restored.completedAt) >= Date.parse(provenance.verifiedAt)
      && manifest.verification.completedAt !== null
      && Date.parse(restored.completedAt) <= Date.parse(manifest.verification.completedAt))
    || Date.parse(plain.completedAt) > Date.parse(encrypted.completedAt)
    || Date.parse(encrypted.completedAt) > Date.now()) return false;
  return manifest.verification.status === "passed"
    && manifest.verification.completedAt !== null
    && Date.parse(manifest.verification.completedAt) <= Date.now()
    && Date.parse(manifest.verification.completedAt) >= Date.parse(provenance.verifiedAt)
    && WINDOWS_RELEASE_CHECKS.every((check) => manifest.verification.checks.includes(check));
}