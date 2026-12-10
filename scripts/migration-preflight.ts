#!/usr/bin/env tsx
import { basename } from "node:path";
import {
  RecoveryGateError,
  evidenceDigest,
  loadRecoveryManifest,
  readJsonFileStrict,
  validateRecoveryEvidence,
  validateRecoveryRequest,
  type RecoveryEvidence,
  type RecoveryRequest,
} from "./migration-recovery";

export interface MigrationPreflightInput {
  requestPath: string;
  evidencePath: string;
  backupPath: string;
  now?: Date;
  manifestPath?: string;
  migrationsRoot?: string;
}

export interface MigrationPreflightResult {
  request: RecoveryRequest;
  evidence: RecoveryEvidence;
  evidenceDigest: string;
}

export function runMigrationPreflight(input: MigrationPreflightInput): MigrationPreflightResult {
  const request = validateRecoveryRequest(readJsonFileStrict(input.requestPath));
  const manifest = loadRecoveryManifest({
    manifestPath: input.manifestPath,
    migrationsRoot: input.migrationsRoot,
  });
  const expected = request.migrations.map((migration) => {
    const entry = manifest.migrations.find((candidate) =>
      candidate.provider === request.provider &&
      candidate.filename === migration.filename &&
      candidate.sha256 === migration.sha256 &&
      candidate.recoveryRequired);
    if (!entry) {
      throw new RecoveryGateError(
        "mismatch",
        `Requested migration is not an exact recovery-required manifest entry: ${migration.filename}`,
      );
    }
    return { provider: request.provider, ...migration };
  });
  const evidence = validateRecoveryEvidence({
    evidence: readJsonFileStrict(input.evidencePath),
    provider: request.provider,
    targetDatabaseId: request.targetDatabaseId,
    expectedMigrations: expected,
    manifest,
    backupArtifactPath: input.backupPath,
    now: input.now,
  });
  return { request, evidence, evidenceDigest: evidenceDigest(evidence) };
}

function parseCli(argv: string[]): Omit<MigrationPreflightInput, "now"> {
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const equal = arg.indexOf("=");
    const key = equal >= 0 ? arg.slice(0, equal) : arg;
    if (!["--request", "--evidence", "--backup"].includes(key) || values.has(key)) {
      throw new RecoveryGateError("invalid", `Unknown or duplicate argument: ${key}`);
    }
    const value = equal >= 0 ? arg.slice(equal + 1) : argv[++i];
    if (!value || value.startsWith("--")) {
      throw new RecoveryGateError("missing", `${key} requires a file`);
    }
    values.set(key, value);
  }
  for (const key of ["--request", "--evidence", "--backup"]) {
    if (!values.has(key)) throw new RecoveryGateError("missing", `${key} is required`);
  }
  return {
    requestPath: values.get("--request")!,
    evidencePath: values.get("--evidence")!,
    backupPath: values.get("--backup")!,
  };
}

export function formatMigrationPreflightPass(
  result: MigrationPreflightResult,
  input: Pick<MigrationPreflightInput, "requestPath" | "evidencePath" | "backupPath">,
): string {
  return [
    "PASS",
    `provider=${result.request.provider}`,
    `request=${basename(input.requestPath)}`,
    `evidence=${basename(input.evidencePath)}`,
    `backup=${basename(input.backupPath)}`,
    `requestDigest=${result.request.digest.slice(0, 12)}`,
    `evidenceDigest=${result.evidenceDigest.slice(0, 12)}`,
    `expires=${result.evidence.restoreDrill.expiresAt}`,
  ].join(" ");
}

if (process.argv[1]?.endsWith("migration-preflight.ts")) {
  try {
    const input = parseCli(process.argv.slice(2));
    const result = runMigrationPreflight(input);
    process.stdout.write(`${formatMigrationPreflightPass(result, input)}\n`);
  } catch (error) {
    const gate = error instanceof RecoveryGateError
      ? error
      : new RecoveryGateError("invalid", error instanceof Error ? error.message : String(error));
    process.stderr.write(`migration-preflight: ${gate.reason}\n`);
    process.exit(gate.exitCode);
  }
}