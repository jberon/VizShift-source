#!/usr/bin/env tsx
/**
 * Disaster-recovery restore drill (SQL Server edition — Task #9, 2026-05-08).
 * =========================================================================
 *
 * Drives a real `BACKUP DATABASE` artifact through a `RESTORE DATABASE …
 * WITH MOVE` into a uniquely-named temp database, then walks the audit
 * SHA-256 hash chain on the restored copy via the production
 * `verifyChain()` from `server/audit/chain.ts`. The drill fails loudly
 * (non-zero exit) if either step fails. The temp DB is always dropped on
 * the way out (success or failure) unless `--keep` is passed.
 *
 * History: the original Sprint #11 implementation drove `pg_restore`
 * against a `pg.Pool`. That died with the Postgres → SQL Server
 * re-platform (2026-05-07). This rewrite shells out to `sqlcmd` for
 * `RESTORE FILELISTONLY` + `RESTORE DATABASE` + `DROP DATABASE`
 * (admin-script convention; matches `scripts/backup-db.sh`) and uses a
 * one-off `tedious`/`kysely` connection only for the chain-walk SELECT.
 *
 * Why the drill matters: a backup that has never been restored is hope,
 * not a backup. Running this nightly catches (a) corrupted .bak files,
 * (b) schema drift that breaks `WITH MOVE`, (c) audit-chain breakage
 * caused by replication artifacts, and (d) tooling regressions in the
 * restore path itself — none of which surface from a successful
 * `BACKUP DATABASE` alone. The intent is that operators wire
 * `vizshift-restore-drill.timer` to journal alerting and only hear
 * about it on failure.
 *
 * Environments supported
 * ----------------------
 * The drill talks to `sqlcmd` two ways, controlled by environment:
 *
 *   1. **Native** (default): `sqlcmd` is on $PATH on the host running
 *      the drill. Requires the host to be able to read both the .bak
 *      file path and the SQL Server data dir at the same paths SQL
 *      Server itself sees them. Typical for bare-metal Windows / RHEL
 *      installs where the DB and the drill share the filesystem.
 *
 *   2. **Container**: when `VIZSHIFT_COMPOSE_FILE` is set (or
 *      `VIZSHIFT_RESTORE_MODE=container`), the drill prefixes every
 *      sqlcmd call with `docker compose -f $COMPOSE_FILE exec -T
 *      $MSSQL_SERVICE` so paths resolve inside the container. The .bak
 *      file is `docker compose cp`'d INTO the container first (mirror
 *      image of `backup-db.sh` which `cp`'s OUT after BACKUP DATABASE).
 *
 * The container/native split is the same caveat documented in
 * `docs/backup-restore.md` ("Bare cron snippet"). It is not a feature
 * flag — it follows from where the SQL Server process actually lives.
 *
 * Inputs
 * ------
 * Required env (parsed via `loadMssqlConfig` in `server/db.mssql.ts`):
 *   MSSQL_CONNECTION_STRING   ADO-style or sqlserver:// URL. Used for
 *                             credentials AND the master DB host.
 *
 * Optional env / overrides (override via systemd EnvironmentFile):
 *   VIZSHIFT_BACKUP_DIR              dir to scan for db_*.bak (default /backups/vizshift)
 *   VIZSHIFT_COMPOSE_FILE            triggers container mode
 *   VIZSHIFT_RESTORE_MODE            'container' | 'native' (overrides auto-detect)
 *   VIZSHIFT_MSSQL_SERVICE           docker compose service name (default 'mssql')
 *   VIZSHIFT_MSSQL_DATA_DIR          where WITH MOVE targets land
 *                                     (default /var/opt/mssql/data — matches the
 *                                     bundled Linux container; override for native
 *                                     Windows e.g. C:\Program Files\…\DATA)
 *   VIZSHIFT_MSSQL_BACKUP_DIR_IN_DB  where the .bak is staged inside the SQL
 *                                     Server process's filesystem
 *                                     (default /var/opt/mssql/backup)
 *   VIZSHIFT_RESTORE_TEMP_PREFIX     temp DB name prefix (default 'vizshift_drill_')
 *
 * Flags:
 *   --dump <path>   restore this specific .bak instead of latest in
 *                   $VIZSHIFT_BACKUP_DIR (used by the quarterly
 *                   "restore an old backup" rehearsal)
 *   --keep          skip the DROP DATABASE on exit (forensic inspection)
 *   --help          print usage
 *
 * Exit codes
 * ----------
 *   0  PASS — restore + chain verification both succeeded
 *   1  RESTORE step failed (BACKUP unreadable, WITH MOVE rejected, etc.)
 *   2  Chain verification failed (the restored audit log breaks at row N)
 *   3  Setup error (missing env, missing .bak file, sqlcmd not on PATH, …)
 *
 * The 0/1/2/3 split lets `vizshift-restore-drill.service` distinguish
 * "data is corrupt — page someone NOW" (exit 2) from "tooling broke —
 * fix tomorrow" (exit 1 or 3) at the journald-alerting layer.
 *
 * Cleanup discipline
 * ------------------
 * The DROP DATABASE runs from a `try { … } finally { … }` block so a
 * crash mid-verification still releases the temp DB. We use
 * `ALTER DATABASE … SET SINGLE_USER WITH ROLLBACK IMMEDIATE` before the
 * DROP because our own connection from the chain-walk step may still be
 * pooled even after `kysely.destroy()`; `ROLLBACK IMMEDIATE` evicts any
 * such stragglers.
 */

import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import { Kysely, MssqlDialect, sql } from "kysely";
import * as Tedious from "tedious";
import * as Tarn from "tarn";
import type { Database } from "@shared/schema.mssql";
import {
  verifyChain,
  type AuditChainRow,
  type VerifyResult,
} from "../server/audit/chain";
import { loadMssqlConfig } from "../server/db.mssql";
import { resolveMssqlTargetIdentity } from "./mssql-migration-recovery";
import {
  RecoveryGateError,
  createRecoveryEvidence,
  evidenceDigest,
  inspectBackupArtifact,
  readJsonFileStrict,
  validateRecoveryRequest,
  writeRecoveryEvidence,
  type RecoveryRequest,
  type VerifiedEncryption,
  type BackupArtifactInspection,
} from "./migration-recovery";
import { normalizeMssqlFamilyGuid } from "./mssql-migration-recovery";
import {
  readMssqlBackupSidecar,
  type MssqlBackupRecoverySidecar,
} from "./mssql-backup-sidecar";

// ---------------------------------------------------------------------------
// Tiny logger — stderr-only so stdout stays free for any future machine
// hand-off. Format mirrors backup-db.sh for grep-friendliness.
// ---------------------------------------------------------------------------
const TS_TAG = `vizshift-restore-drill[${new Date()
  .toISOString()
  .replace(/[-:]/g, "")
  .replace(/\..+/, "Z")}]`;
function log(msg: string): void {
  process.stderr.write(`${TS_TAG} ${msg}\n`);
}

// ---------------------------------------------------------------------------
// Argument parsing
// ---------------------------------------------------------------------------
interface CliArgs {
  dump: string | null;
  keep: boolean;
  help: boolean;
  evidenceFlags: Record<string, string>;
}

function parseArgs(argv: string[]): CliArgs {
  const out: CliArgs = { dump: null, keep: false, help: false, evidenceFlags: {} };
  const evidenceNames: Record<string, string> = {
    "--recovery-request": "requestPath",
    "--evidence-out": "evidenceOutputPath",
    "--verifier": "verifier",
    "--restore-environment": "restoreEnvironment",
    "--evidence-validity-hours": "validityHours",
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") out.help = true;
    else if (a === "--keep") out.keep = true;
    else if (a === "--dump") {
      out.dump = argv[++i] ?? null;
      if (!out.dump) throw new Error("--dump requires a path argument");
    } else if (a.startsWith("--dump=")) {
      out.dump = a.slice("--dump=".length);
    } else if (evidenceNames[a]) {
      const value = argv[++i];
      if (!value) throw new Error(`${a} requires a value`);
      out.evidenceFlags[evidenceNames[a]] = value;
    } else {
      throw new Error(`unknown argument: ${a}`);
    }
  }
  return out;
}

const USAGE = `Usage: tsx scripts/restore-drill.ts [--dump <path>] [--keep]

Drills a SQL Server backup → restore → audit-chain-verify cycle.

  --dump <path>   restore this specific .bak (default: newest db_*.bak in
                  $VIZSHIFT_BACKUP_DIR)
  --keep          do not DROP the temp DB on exit (forensic inspection)
  --recovery-request <file>  validated request for optional evidence mode
  --evidence-out <file>      atomically written evidence (requires request)
  --verifier <label> --restore-environment <label>
  --evidence-validity-hours <hours>  greater than 0, at most 168 (default 168)
  -h, --help      print this message

Exit codes: 0 PASS, 1 RESTORE failed, 2 chain failed, 3 setup error.
See docs/backup-restore.md for the full procedure + systemd install.
`;

export interface RestoreDrillEvidenceOptions {
  requestPath: string;
  evidenceOutputPath: string;
  verifier: string;
  restoreEnvironment: string;
  validityHours: number;
}

export function resolveRestoreDrillEvidenceOptions(
  flags: Record<string, string>,
  env: NodeJS.ProcessEnv = process.env,
): RestoreDrillEvidenceOptions | null {
  const requestPath = flags.requestPath ?? env.MIGRATION_RECOVERY_REQUEST;
  const evidenceOutputPath = flags.evidenceOutputPath ?? env.MIGRATION_RECOVERY_EVIDENCE_OUT;
  if (!requestPath && !evidenceOutputPath) return null;
  if (!requestPath || !evidenceOutputPath) {
    throw new RecoveryGateError("missing", "Recovery request and evidence output must be supplied together");
  }
  const required = (value: string | undefined, label: string): string => {
    if (!value?.trim()) throw new RecoveryGateError("missing", `${label} is required in evidence mode`);
    return value;
  };
  const validityHours = Number(
    flags.validityHours ?? env.MIGRATION_RECOVERY_EVIDENCE_VALIDITY_HOURS ?? "168",
  );
  if (!Number.isFinite(validityHours) || validityHours <= 0 || validityHours > 168) {
    throw new RecoveryGateError("invalid", "Evidence validity hours must be greater than 0 and no more than 168");
  }
  return {
    requestPath,
    evidenceOutputPath,
    verifier: required(flags.verifier ?? env.MIGRATION_RECOVERY_VERIFIER, "verifier"),
    restoreEnvironment: required(
      flags.restoreEnvironment ?? env.MIGRATION_RECOVERY_RESTORE_ENVIRONMENT,
      "restore environment",
    ),
    validityHours,
  };
}

// ---------------------------------------------------------------------------
// sqlcmd execution wrapper — handles native vs container transparently.
// ---------------------------------------------------------------------------
type SqlcmdMode =
  | { kind: "native" }
  | { kind: "container"; composeFile: string; service: string };

function detectMode(): SqlcmdMode {
  const explicit = process.env.VIZSHIFT_RESTORE_MODE;
  const composeFile = process.env.VIZSHIFT_COMPOSE_FILE;
  const service = process.env.VIZSHIFT_MSSQL_SERVICE ?? "mssql";
  if (explicit === "container") {
    if (!composeFile) {
      throw new Error(
        "VIZSHIFT_RESTORE_MODE=container requires VIZSHIFT_COMPOSE_FILE",
      );
    }
    return { kind: "container", composeFile, service };
  }
  if (explicit === "native") return { kind: "native" };
  // Auto-detect: any compose file present implies container path.
  if (composeFile) {
    return { kind: "container", composeFile, service };
  }
  return { kind: "native" };
}

interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

function execChild(
  cmd: string,
  args: string[],
  opts: { timeoutMs?: number } = {},
): Promise<ExecResult> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { env: process.env });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stderr.on("data", (d) => (stderr += d.toString()));
    const timeoutMs = opts.timeoutMs ?? 30 * 60_000; // 30 min default — RESTORE of large DBs is slow
    const t = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        /* already dead */
      }
    }, timeoutMs);
    child.on("close", (code) => {
      clearTimeout(t);
      resolve({ code: code ?? 1, stdout, stderr });
    });
    child.on("error", (err) => {
      clearTimeout(t);
      resolve({ code: 127, stdout, stderr: stderr + String(err) });
    });
  });
}

/**
 * Run a single sqlcmd Q-batch against `master` (the admin DB).
 *
 * Flags used:
 *   -b           exit non-zero on T-SQL error (without this, sqlcmd
 *                returns 0 even when RESTORE FAILS — silent-failure trap)
 *   -r 1         route informational/error messages to stderr so machine
 *                stdout contains only the delimited result set
 *   -h -1        suppress column headers (cleaner machine parsing)
 *   -W           trim trailing whitespace from columns
 *   -w 65535     prevent RESTORE HEADERONLY's wide machine-readable row
 *                from wrapping (header mode only)
 *   -s "|"       column separator (parse-friendly)
 *   -d master    always issue against master so the temp-DB lifecycle
 *                does not depend on which DB the connection landed in
 */
export function buildSqlcmdArgs(
  query: string,
  cfg: { server: string; port: number; user: string; password: string },
  headers: boolean,
): string[] {
  return [
    "-S",
    `${cfg.server},${cfg.port}`,
    "-U",
    cfg.user,
    "-P",
    cfg.password,
    "-d",
    "master",
    "-b",
    "-r",
    "1",
    ...(headers ? ["-w", "65535"] : ["-h", "-1"]),
    "-W",
    "-s",
    "|",
    "-Q",
    query,
  ];
}

async function sqlcmd(
  mode: SqlcmdMode,
  query: string,
  cfg: { server: string; port: number; user: string; password: string },
  opts: { timeoutMs?: number; quiet?: boolean; headers?: boolean } = {},
): Promise<ExecResult> {
  const sqlcmdArgs = buildSqlcmdArgs(query, cfg, opts.headers === true);

  let cmd: string;
  let args: string[];
  if (mode.kind === "container") {
    // SQL Server 2022 images ship sqlcmd at /opt/mssql-tools18/bin/sqlcmd
    // (which defaults to encrypted connections, so it needs -C to trust the
    // instance's self-signed cert); older images only have
    // /opt/mssql-tools/bin/sqlcmd. Detect at run time inside the container
    // so the drill works against either image — same approach as
    // scripts/backup-db.sh and the docker-compose healthcheck.
    cmd = "docker";
    args = [
      "compose",
      "-f",
      mode.composeFile,
      "exec",
      "-T",
      mode.service,
      "sh",
      "-c",
      'SQLCMD=/opt/mssql-tools18/bin/sqlcmd; if [ -x "$SQLCMD" ]; then set -- -C "$@"; else SQLCMD=/opt/mssql-tools/bin/sqlcmd; fi; exec "$SQLCMD" "$@"',
      "sh",
      ...sqlcmdArgs,
    ];
  } else {
    cmd = "sqlcmd";
    args = sqlcmdArgs;
  }
  if (!opts.quiet) {
    log("sqlcmd: executing administrative batch");
  }
  return execChild(cmd, args, { timeoutMs: opts.timeoutMs });
}

/**
 * Stage the .bak file into the SQL Server process's filesystem. In
 * container mode this is a `docker compose cp` to MSSQL_BACKUP_DIR_IN_DB;
 * in native mode we assume the operator already placed the file at a
 * path SQL Server can read (the host running the drill IS the host
 * running SQL Server in the native scenario).
 *
 * Returns the path SQL Server itself will see (i.e. the path we feed
 * into FROM DISK = N'…').
 */
async function stageBackupForRestore(
  mode: SqlcmdMode,
  hostBackupPath: string,
): Promise<string> {
  const inDbDir =
    process.env.VIZSHIFT_MSSQL_BACKUP_DIR_IN_DB ?? "/var/opt/mssql/backup";
  if (mode.kind === "native") {
    // Native: the file path IS the path SQL Server will read.
    return hostBackupPath;
  }
  const stem = path.basename(hostBackupPath).replace(/[^A-Za-z0-9._-]/g, "_");
  const inDbPath = `${inDbDir}/restore_${Date.now()}_${stem}`;
  log(`copying backup ${path.basename(hostBackupPath)} into SQL Server staging`);
  const r = await execChild(
    "docker",
    [
      "compose",
      "-f",
      mode.composeFile,
      "cp",
      hostBackupPath,
      `${mode.service}:${inDbPath}`,
    ],
    { timeoutMs: 10 * 60_000 },
  );
  if (r.code !== 0) {
    throw new Error(`docker compose cp failed (exit ${r.code})`);
  }
  return inDbPath;
}

// ---------------------------------------------------------------------------
// Backup discovery
// ---------------------------------------------------------------------------
async function pickLatestBackup(): Promise<string> {
  const dir = process.env.VIZSHIFT_BACKUP_DIR ?? "/backups/vizshift";
  let entries: string[];
  try {
    entries = await fs.readdir(dir);
  } catch (e) {
    throw new Error(
      "cannot read backup directory",
    );
  }
  const candidates: { p: string; mtime: number }[] = [];
  for (const name of entries) {
    if (!/^db_.*\.bak$/.test(name)) continue;
    const p = path.join(dir, name);
    const st = await fs.stat(p).catch(() => null);
    if (st?.isFile()) candidates.push({ p, mtime: st.mtimeMs });
  }
  if (candidates.length === 0) {
    throw new Error(
      "no db_*.bak files found — has scripts/backup-db.sh ever run?",
    );
  }
  candidates.sort((a, b) => b.mtime - a.mtime);
  return candidates[0].p;
}

// ---------------------------------------------------------------------------
// FILELISTONLY parsing
// ---------------------------------------------------------------------------
interface BackupFileEntry {
  logicalName: string;
  type: "D" | "L"; // Data or Log
}

function normalizeHeaderThumbprint(value: unknown): string {
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return Buffer.from(value).toString("hex");
  }
  const text = typeof value === "string" ? value.trim().toLowerCase().replace(/^0x/, "") : "";
  if (!/^(?:[0-9a-f]{2})+$/.test(text)) {
    throw new RecoveryGateError("invalid", "Backup header has no valid encryptor thumbprint");
  }
  return text;
}

/** Normalize HEADERONLY wall-clock values using the verified source sidecar offset. */
export function parseMssqlBackupHeaderTimestamp(
  value: unknown,
  field: string,
  timezoneQuarters: number,
): string {
  const text = typeof value === "string" ? value.trim() : "";
  let localMilliseconds: number;
  let expected: number[];
  let match = text.match(
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,7}))?$/,
  );
  if (match) {
    expected = [
      Number(match[1]), Number(match[2]), Number(match[3]),
      Number(match[4]), Number(match[5]), Number(match[6]),
    ];
    localMilliseconds = Date.UTC(
      Number(match[1]), Number(match[2]) - 1, Number(match[3]),
      Number(match[4]), Number(match[5]), Number(match[6]),
      Number((match[7] ?? "").padEnd(3, "0").slice(0, 3)),
    );
  } else {
    match = text.match(
      /^(\d{1,2})\/(\d{1,2})\/(\d{4})[ T](\d{1,2}):(\d{2}):(\d{2})(?:\.(\d{1,7}))?$/,
    );
    if (match) {
      expected = [
        Number(match[3]), Number(match[1]), Number(match[2]),
        Number(match[4]), Number(match[5]), Number(match[6]),
      ];
      localMilliseconds = Date.UTC(
        Number(match[3]), Number(match[1]) - 1, Number(match[2]),
        Number(match[4]), Number(match[5]), Number(match[6]),
        Number((match[7] ?? "").padEnd(3, "0").slice(0, 3)),
      );
    } else {
      if (/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(text)) {
        throw new RecoveryGateError(
          "invalid",
          `RESTORE HEADERONLY ${field} mixes an explicit offset with source metadata`,
        );
      }
      throw new RecoveryGateError("invalid", `RESTORE HEADERONLY ${field} is not a supported timestamp`);
    }
  }
  if (!Number.isFinite(localMilliseconds)) {
    throw new RecoveryGateError("invalid", `RESTORE HEADERONLY ${field} is invalid`);
  }
  const local = new Date(localMilliseconds);
  // Date.UTC normalizes impossible dates (for example February 30), so
  // timezone-less formats need an explicit component round-trip.
  const actual = [
    local.getUTCFullYear(), local.getUTCMonth() + 1, local.getUTCDate(),
    local.getUTCHours(), local.getUTCMinutes(), local.getUTCSeconds(),
  ];
  if (actual.some((part, index) => part !== expected[index])) {
    throw new RecoveryGateError("invalid", `RESTORE HEADERONLY ${field} is invalid`);
  }
  return new Date(localMilliseconds - timezoneQuarters * 15 * 60_000).toISOString();
}

/** Builds header-derived encryption/timeline proof only from RESTORE HEADERONLY. */
export function verifyMssqlBackupHeader(
  row: Record<string, unknown>,
  expectedFamilyGuid: string,
  sidecar: MssqlBackupRecoverySidecar,
  now: Date = new Date(),
): Extract<VerifiedEncryption, { kind: "mssql-backup-header" }> {
  const family = normalizeMssqlFamilyGuid(row.FamilyGUID);
  if (family !== normalizeMssqlFamilyGuid(expectedFamilyGuid) ||
      family !== normalizeMssqlFamilyGuid(sidecar.source.familyGuid)) {
    throw new RecoveryGateError("mismatch", "Backup family does not match recovery request");
  }
  const integerHeader = (name: string): number => {
    const text = String(row[name] ?? "").trim();
    if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text))) {
      throw new RecoveryGateError("invalid", `Backup header ${name} is invalid`);
    }
    return Number(text);
  };
  if (integerHeader("SoftwareVersionMajor") !== sidecar.source.softwareVersionMajor ||
      integerHeader("Position") !== sidecar.source.position ||
      String(row.BackupType ?? "").trim() !== "1" ||
      sidecar.source.backupType !== "D") {
    throw new RecoveryGateError("mismatch", "Backup header source/version/position/type disagrees with sidecar");
  }
  const backupSetGuid = String(row.BackupSetGUID ?? "").trim().toLowerCase();
  if (backupSetGuid !== sidecar.source.backupSetUuid.toLowerCase()) {
    throw new RecoveryGateError("mismatch", "Backup set GUID disagrees with sidecar");
  }
  const algorithm = String(row.KeyAlgorithm ?? "").trim().toUpperCase().replace(/[- ]/g, "_");
  if (!["AES_128", "AES_192", "AES_256", "TRIPLE_DES_3KEY"].includes(algorithm)) {
    throw new RecoveryGateError("invalid", "Backup header encryption algorithm is unsupported or absent");
  }
  const encryptorType = String(row.EncryptorType ?? "").trim().toUpperCase();
  if (encryptorType !== "CERTIFICATE" && encryptorType !== "ASYMMETRIC KEY") {
    throw new RecoveryGateError("invalid", "Backup header encryptor type is unsupported or absent");
  }
  const checksums = row.HasBackupChecksums === true || row.HasBackupChecksums === 1 ||
    String(row.HasBackupChecksums).trim() === "1";
  if (!checksums) throw new RecoveryGateError("invalid", "Backup header does not prove backup checksums");
  const timezoneQuarters = sidecar.source.timeZoneQuarters;
  const backupStartLocal = String(row.BackupStartDate ?? "").trim();
  const backupFinishLocal = String(row.BackupFinishDate ?? "").trim();
  if (backupStartLocal !== sidecar.source.backupStartLocal ||
      backupFinishLocal !== sidecar.source.backupFinishLocal) {
    throw new RecoveryGateError("mismatch", "Backup header local timestamps disagree with source sidecar");
  }
  const backupStartedAt = parseMssqlBackupHeaderTimestamp(
    backupStartLocal, "BackupStartDate", timezoneQuarters,
  );
  const backupFinishedAt = parseMssqlBackupHeaderTimestamp(
    backupFinishLocal, "BackupFinishDate", timezoneQuarters,
  );
  const started = Date.parse(backupStartedAt);
  const finished = Date.parse(backupFinishedAt);
  if (started > finished || finished > now.getTime() + 5 * 60_000) {
    throw new RecoveryGateError("invalid", "Backup header timeline is inconsistent");
  }
  return {
    kind: "mssql-backup-header",
    algorithm: algorithm as "AES_128" | "AES_192" | "AES_256" | "TRIPLE_DES_3KEY",
    encryptorType,
    encryptorThumbprint: normalizeHeaderThumbprint(row.EncryptorThumbprint),
    hasBackupChecksums: true,
    backupFamilyGuid: family,
    backupStartedAt,
    backupFinishedAt,
  };
}

export function parseMssqlBackupHeader(stdout: string): Record<string, string> {
  const lines = stdout.split(/\r?\n/).map((line) => line.trim())
    .filter((line) => line && !/^\(\d+ rows? affected\)$/i.test(line) && !/^[-| ]+$/.test(line));
  if (lines.length !== 2) throw new RecoveryGateError("invalid", "RESTORE HEADERONLY must return exactly one header row");
  const names = lines[0].split("|").map((value) => value.trim());
  const values = lines[1].split("|").map((value) => value.trim());
  if (names.length !== values.length || names.some((name) => !name)) {
    throw new RecoveryGateError("invalid", "RESTORE HEADERONLY columns are malformed");
  }
  if (new Set(names).size !== names.length) {
    throw new RecoveryGateError("invalid", "RESTORE HEADERONLY contains duplicate columns");
  }
  const row = Object.fromEntries(names.map((name, index) => [name, values[index] ?? ""]));
  for (const name of [
    "FamilyGUID", "KeyAlgorithm", "EncryptorThumbprint", "EncryptorType",
    "HasBackupChecksums", "BackupStartDate", "BackupFinishDate",
    "SoftwareVersionMajor", "BackupSetGUID", "Position", "BackupType",
  ]) {
    if (!(name in row)) throw new RecoveryGateError("invalid", `RESTORE HEADERONLY omitted ${name}`);
  }
  return row;
}

export interface StagedBackupInspection {
  sha256: string;
  bytes: number;
}

export function parseContainerStagedBackupInspection(
  sha256Output: string,
  statOutput: string,
): StagedBackupInspection {
  const shaLines = sha256Output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const statLines = statOutput.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (shaLines.length !== 1 || statLines.length !== 1) {
    throw new RecoveryGateError("invalid", "Staged backup verification returned ambiguous output");
  }
  const shaMatch = shaLines[0].match(/^([0-9a-fA-F]{64})\s+[*]?.+$/);
  if (!shaMatch || !/^(?:0|[1-9]\d*)$/.test(statLines[0])) {
    throw new RecoveryGateError("invalid", "Staged backup verification output is malformed");
  }
  const bytes = Number(statLines[0]);
  if (!Number.isSafeInteger(bytes) || bytes <= 0) {
    throw new RecoveryGateError("invalid", "Staged backup byte count is invalid");
  }
  return { sha256: shaMatch[1].toLowerCase(), bytes };
}

export function assertSameBackupBytes(
  expected: Pick<BackupArtifactInspection, "sha256" | "bytes">,
  actual: StagedBackupInspection,
): void {
  if (expected.sha256 !== actual.sha256 || expected.bytes !== actual.bytes) {
    throw new RecoveryGateError("mismatch", "Staged backup bytes differ from the selected host artifact");
  }
}

async function inspectSqlVisibleBackup(
  mode: SqlcmdMode,
  sqlVisiblePath: string,
): Promise<StagedBackupInspection> {
  if (mode.kind === "native") {
    const inspected = inspectBackupArtifact(sqlVisiblePath);
    return { sha256: inspected.sha256, bytes: inspected.bytes };
  }
  const prefix = ["compose", "-f", mode.composeFile, "exec", "-T", mode.service];
  const sha = await execChild("docker", [...prefix, "sha256sum", "--", sqlVisiblePath], {
    timeoutMs: 10 * 60_000,
  });
  const size = await execChild("docker", [...prefix, "stat", "-c", "%s", "--", sqlVisiblePath], {
    timeoutMs: 60_000,
  });
  if (sha.code !== 0 || size.code !== 0) {
    throw new RecoveryGateError("invalid", "Staged backup verification is unavailable");
  }
  return parseContainerStagedBackupInspection(sha.stdout, size.stdout);
}

/**
 * Parse the output of `RESTORE FILELISTONLY` (already shaped by
 * `-h -1 -W -s "|"` into header-less pipe-separated rows). We only
 * need column 0 (LogicalName) and column 2 (Type, single char).
 *
 * The RESTORE FILELISTONLY column set is documented at
 * https://learn.microsoft.com/sql/t-sql/statements/restore-statements-filelistonly-transact-sql
 * — the first three columns (LogicalName, PhysicalName, Type) have been
 * stable across SQL Server 2008 → 2022. Newer columns get appended at
 * the end so positional parsing is forwards-compatible.
 */
function parseFileList(stdout: string): BackupFileEntry[] {
  const out: BackupFileEntry[] = [];
  for (const rawLine of stdout.split("\n")) {
    const line = rawLine.replace(/\r$/, "").trim();
    if (!line) continue;
    // sqlcmd prints "(N rows affected)" trailers; skip them.
    if (/^\(\d+ rows? affected\)$/i.test(line)) continue;
    const cols = line.split("|");
    if (cols.length < 3) continue;
    const logicalName = cols[0].trim();
    const type = cols[2].trim().toUpperCase();
    if (!logicalName) continue;
    if (type !== "D" && type !== "L") continue;
    out.push({ logicalName, type: type as "D" | "L" });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Restore + chain-verify orchestration
// ---------------------------------------------------------------------------
async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stderr.write(USAGE);
    return 0;
  }
  let evidenceOptions: RestoreDrillEvidenceOptions | null;
  let recoveryRequest: RecoveryRequest | null = null;
  try {
    evidenceOptions = resolveRestoreDrillEvidenceOptions(args.evidenceFlags);
    if (evidenceOptions) {
      recoveryRequest = validateRecoveryRequest(readJsonFileStrict(evidenceOptions.requestPath));
      if (recoveryRequest.provider !== "mssql") {
        throw new RecoveryGateError("mismatch", "Recovery request provider is not mssql");
      }
    }
  } catch (e) {
    log(`FATAL: ${e instanceof Error ? e.message : String(e)}`);
    return 3;
  }

  // ---- Setup ----
  let cfg: ReturnType<typeof loadMssqlConfig>;
  try {
    cfg = loadMssqlConfig();
  } catch (e) {
    log(`FATAL: ${e instanceof Error ? e.message : String(e)}`);
    return 3;
  }

  const mode = (() => {
    try {
      return detectMode();
    } catch (e) {
      log(`FATAL: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  })();
  if (!mode) return 3;
  log(`mode: ${mode.kind}`);

  let hostBackupPath: string;
  let selectedBackupInspection: BackupArtifactInspection | null = null;
  let sourceSidecar: MssqlBackupRecoverySidecar | null = null;
  try {
    hostBackupPath = args.dump ?? (await pickLatestBackup());
  } catch (e) {
    log(`FATAL: ${e instanceof Error ? e.message : String(e)}`);
    return 3;
  }
  log(`backup file: ${path.basename(hostBackupPath)}`);
  if (evidenceOptions) {
    try {
      selectedBackupInspection = inspectBackupArtifact(hostBackupPath);
      sourceSidecar = readMssqlBackupSidecar(
        `${hostBackupPath}.recovery.json`,
        hostBackupPath,
      );
    } catch (error) {
      log(`FATAL: selected backup inspection failed (${error instanceof RecoveryGateError ? error.reason : "invalid"})`);
      return 3;
    }
  }

  // Stage backup into SQL Server-visible filesystem.
  let inDbBackupPath: string;
  try {
    inDbBackupPath = await stageBackupForRestore(mode, hostBackupPath);
  } catch (e) {
    log(`FATAL: ${e instanceof Error ? e.message : String(e)}`);
    return 3;
  }

  if (evidenceOptions && selectedBackupInspection) {
    try {
      assertSameBackupBytes(
        selectedBackupInspection,
        await inspectSqlVisibleBackup(mode, inDbBackupPath),
      );
    } catch (error) {
      log(`FAIL: staged backup verification failed (${error instanceof RecoveryGateError ? error.reason : "invalid"})`);
      return 1;
    }
  }

  let verifiedEncryption: Extract<VerifiedEncryption, { kind: "mssql-backup-header" }> | null = null;
  if (evidenceOptions && recoveryRequest) {
    const header = await sqlcmd(
      mode,
      `RESTORE HEADERONLY FROM DISK = N'${inDbBackupPath.replace(/'/g, "''")}'`,
      cfg,
      { timeoutMs: 60_000, quiet: true, headers: true },
    );
    if (header.code !== 0) {
      log("FAIL: RESTORE HEADERONLY could not verify encrypted checksummed backup");
      return 1;
    }
    try {
      verifiedEncryption = verifyMssqlBackupHeader(
        parseMssqlBackupHeader(header.stdout),
        recoveryRequest.targetDatabaseId,
        sourceSidecar!,
      );
    } catch (error) {
      log(`FAIL: backup header verification refused evidence (${error instanceof RecoveryGateError ? error.reason : "invalid"})`);
      return 1;
    }
  }

  const dataDirInDb =
    process.env.VIZSHIFT_MSSQL_DATA_DIR ?? "/var/opt/mssql/data";
  // Temp DB name: timestamp + random suffix avoids collision if two
  // drills race (shouldn't happen in production but keeps tests safe).
  const tempDbName =
    (process.env.VIZSHIFT_RESTORE_TEMP_PREFIX ?? "vizshift_drill_") +
    new Date().toISOString().replace(/[^0-9]/g, "").slice(0, 14) +
    "_" +
    Math.random().toString(36).slice(2, 8);

  // ---- 1. RESTORE FILELISTONLY ----
  const fileList = await sqlcmd(
    mode,
    `RESTORE FILELISTONLY FROM DISK = N'${inDbBackupPath.replace(/'/g, "''")}'`,
    cfg,
    { timeoutMs: 60_000 },
  );
  if (fileList.code !== 0) {
    log(
      `FAIL: RESTORE FILELISTONLY exit ${fileList.code}`,
    );
    return 1;
  }
  const files = parseFileList(fileList.stdout);
  const dataFiles = files.filter((f) => f.type === "D");
  const logFiles = files.filter((f) => f.type === "L");
  if (dataFiles.length === 0 || logFiles.length === 0) {
    log(
      `FAIL: parsed ${dataFiles.length} data + ${logFiles.length} log file(s) from FILELISTONLY — expected ≥1 of each`,
    );
    return 1;
  }
  log(
    `FILELISTONLY: ${dataFiles.length} data + ${logFiles.length} log file(s)`,
  );

  // ---- 2. RESTORE DATABASE … WITH MOVE ----
  // Build a MOVE clause per logical file. Physical names get a temp-DB
  // prefix so even an attacker who supplies a malicious .bak with a
  // logical name like "../../etc/passwd" cannot escape the data dir
  // (the path is built deterministically from tempDbName + index, not
  // from the logical name).
  const moveClauses: string[] = [];
  dataFiles.forEach((f, i) => {
    const physName = `${tempDbName}_data_${i}.mdf`;
    moveClauses.push(
      `MOVE N'${f.logicalName.replace(/'/g, "''")}' TO N'${dataDirInDb}/${physName}'`,
    );
  });
  logFiles.forEach((f, i) => {
    const physName = `${tempDbName}_log_${i}.ldf`;
    moveClauses.push(
      `MOVE N'${f.logicalName.replace(/'/g, "''")}' TO N'${dataDirInDb}/${physName}'`,
    );
  });

  const restoreSql = `RESTORE DATABASE [${tempDbName}]
  FROM DISK = N'${inDbBackupPath.replace(/'/g, "''")}'
  WITH ${moveClauses.join(",\n       ")},
       REPLACE, RECOVERY, STATS = 10`;

  const restoreStartedAt = new Date();
  const restore = await sqlcmd(mode, restoreSql, cfg, {
    timeoutMs: 2 * 60 * 60_000, // 2h matches systemd unit
  });
  if (restore.code !== 0) {
    log(
      `FAIL: RESTORE DATABASE exit ${restore.code}`,
    );
    return 1;
  }
  log(`RESTORE DATABASE [${tempDbName}] ok`);

  // From here on we MUST run cleanup in `finally`, because the temp DB
  // exists on the server and would leak otherwise.
  let exitCode = 0;
  let drillDb: Kysely<Database> | null = null;
  let restoredTargetDatabaseId: string | null = null;
  let restoreCompletedAt: Date | null = null;
  try {
    if (evidenceOptions && selectedBackupInspection) {
      assertSameBackupBytes(
        selectedBackupInspection,
        await inspectSqlVisibleBackup(mode, inDbBackupPath),
      );
    }
    // ---- 3. Chain-walk on the restored DB ----
    drillDb = new Kysely<Database>({
      dialect: new MssqlDialect({
        tarn: { ...Tarn, options: { min: 0, max: 2 } },
        tedious: {
          ...Tedious,
          connectionFactory: () =>
            new Tedious.Connection({
              server: cfg.server,
              authentication: {
                type: "default",
                options: { userName: cfg.user, password: cfg.password },
              },
              options: {
                database: tempDbName,
                port: cfg.port,
                encrypt: cfg.encrypt,
                trustServerCertificate: cfg.trustServerCertificate,
                rowCollectionOnRequestCompletion: true,
                useUTC: true,
              },
            }),
        },
      }),
    });

    const rows = await drillDb
      .selectFrom("audit_logs")
      .selectAll()
      .orderBy("created_at", "asc")
      .orderBy("id", "asc")
      .execute();
    log(`fetched ${rows.length} audit_logs row(s) from restored DB`);

    // Map to AuditChainRow shape. Keep the mapping inline rather than
    // importing from server/storage/core.ts so this script depends only
    // on the audit module (smaller blast radius for tsc/refactors).
    const chainRows: AuditChainRow[] = rows.map((r) => ({
      id: r.id,
      jobId: r.job_id,
      action: r.action,
      details: r.details ? JSON.parse(r.details) : null,
      ipAddress: r.ip_address,
      userAgent: r.user_agent,
      userId: r.user_id,
      username: r.username,
      createdAt: r.created_at as unknown as Date,
      prevHash: r.prev_hash,
      rowHash: r.row_hash,
    }));

    const result: VerifyResult = verifyChain(chainRows);
    if (result.ok) {
      log(`PASS: chain verified end-to-end (${result.totalRows} verifiable rows)`);
      if (evidenceOptions) {
        restoredTargetDatabaseId = await resolveMssqlTargetIdentity(drillDb);
        if (restoredTargetDatabaseId !== recoveryRequest!.targetDatabaseId) {
          throw new RecoveryGateError("mismatch", "Restored database identity does not match recovery request");
        }
      }
      restoreCompletedAt = new Date();
      exitCode = 0;
    } else {
      log(
        `FAIL: chain broken at row ${result.firstBreak?.id ?? "?"} ` +
          `(${result.brokenRowIds.length} broken row(s) total)`,
      );
      log(
        `  expectedRowHash=${result.firstBreak?.expectedRowHash}\n` +
          `  actualRowHash  =${result.firstBreak?.actualRowHash}\n` +
          `  expectedPrevHash=${result.firstBreak?.expectedPrevHash}\n` +
          `  actualPrevHash =${result.firstBreak?.actualPrevHash}`,
      );
      exitCode = 2;
    }
  } catch (e) {
    log(
      `FAIL: chain-walk threw: ${e instanceof Error ? e.message : String(e)}`,
    );
    exitCode = 2;
  } finally {
    // Tear down our pool first so SET SINGLE_USER doesn't have to evict
    // ourselves (it's idempotent if the pool is already gone).
    if (drillDb) {
      try {
        await drillDb.destroy();
      } catch {
        /* ignore — best effort */
      }
    }

    if (args.keep) {
      log(`--keep set, leaving temp DB [${tempDbName}] in place`);
    } else {
      // SET SINGLE_USER WITH ROLLBACK IMMEDIATE evicts any stragglers
      // (pooled connections, ghost SPIDs, the chain-walk reader if
      // destroy() didn't drain in time). DROP DATABASE is then safe.
      const drop = await sqlcmd(
        mode,
        `IF DB_ID(N'${tempDbName.replace(/'/g, "''")}') IS NOT NULL
         BEGIN
           ALTER DATABASE [${tempDbName}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
           DROP DATABASE [${tempDbName}];
         END`,
        cfg,
        { timeoutMs: 60_000 },
      );
      if (drop.code !== 0) {
        // Cleanup failure shouldn't override a chain-verify failure
        // (operator priority: data integrity > tooling) but it should
        // still surface — escalate to exit 1 if we'd otherwise be 0.
        log(
          `WARN: temp DB cleanup failed (exit ${drop.code})`,
        );
        if (exitCode === 0) exitCode = 1;
      } else {
        log(`dropped temp DB [${tempDbName}]`);
      }
    }

    // Container mode also leaves the staged .bak inside the container.
    // Remove it so the container's backup dir doesn't grow forever.
    if (mode.kind === "container") {
      const rm = await execChild(
        "docker",
        [
          "compose",
          "-f",
          mode.composeFile,
          "exec",
          "-T",
          mode.service,
          "rm",
          "-f",
          inDbBackupPath,
        ],
        { timeoutMs: 30_000 },
      );
      if (rm.code !== 0) {
        log(
          `WARN: could not remove staged backup from container (exit ${rm.code})`,
        );
      }
    }
  }

  if (exitCode === 0 && evidenceOptions && recoveryRequest && restoredTargetDatabaseId && restoreCompletedAt) {
    try {
      const evidence = createRecoveryEvidence({
        request: recoveryRequest,
        backupArtifactPath: hostBackupPath,
        restoredBackupArtifact: selectedBackupInspection!,
        restoredTargetDatabaseId,
        restoreEnvironment: evidenceOptions.restoreEnvironment,
        verifier: evidenceOptions.verifier,
        restoreStartedAt: restoreStartedAt.toISOString(),
        restoreCompletedAt: restoreCompletedAt.toISOString(),
        restoreExpiresAt: new Date(
          restoreCompletedAt.getTime() + evidenceOptions.validityHours * 3_600_000,
        ).toISOString(),
        measuredRestoreMs: Math.max(1, restoreCompletedAt.getTime() - restoreStartedAt.getTime()),
        verifiedEncryption: verifiedEncryption!,
      });
      writeRecoveryEvidence(evidenceOptions.evidenceOutputPath, evidence);
      log(
        `evidence ${path.basename(evidenceOptions.evidenceOutputPath)} digest=${evidenceDigest(evidence).slice(0, 12)}`,
      );
    } catch (e) {
      log(`FATAL: could not write recovery evidence: ${e instanceof Error ? e.message : String(e)}`);
      exitCode = 3;
    }
  }
  log(`DONE exit=${exitCode}`);
  return exitCode;
}

if (process.argv[1]?.endsWith("restore-drill.ts")) {
  main()
    .then((code) => process.exit(code))
    .catch((err) => {
      log(`FATAL (uncaught): ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
      process.exit(3);
    });
}
