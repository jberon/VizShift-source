import {
  closeSync,
  chmodSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { randomBytes } from "node:crypto";
import { inspectBackupArtifact, RecoveryGateError } from "./migration-recovery";

export interface MssqlBackupRecoverySidecar {
  schemaVersion: 1;
  provider: "mssql";
  artifact: { sha256: string; bytes: number };
  source: {
    softwareVersionMajor: number;
    backupSetUuid: string;
    familyGuid: string;
    position: number;
    backupType: "D";
    backupStartLocal: string;
    backupFinishLocal: string;
    timeZoneQuarters: number;
    offsetBeforeMinutes: number;
    offsetAfterMinutes: number;
  };
  createdAt: string;
}

const GUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const LOCAL = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/;

function integer(value: unknown, label: string, min: number, max: number): number {
  const text = typeof value === "number" || typeof value === "string" ? String(value).trim() : "";
  if (!/^-?\d+$/.test(text)) throw new RecoveryGateError("invalid", `${label} must be an integer`);
  const parsed = Number(text);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new RecoveryGateError("invalid", `${label} is out of range`);
  }
  return parsed;
}

function guid(value: unknown, label: string): string {
  const text = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!GUID.test(text)) throw new RecoveryGateError("invalid", `${label} is not a GUID`);
  return text;
}

function local(value: unknown, label: string): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!LOCAL.test(text)) throw new RecoveryGateError("invalid", `${label} is not CONVERT style 121`);
  const parsed = Date.parse(text.replace(" ", "T") + "Z");
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString().replace("T", " ").replace("Z", "") !== text) {
    throw new RecoveryGateError("invalid", `${label} is not a valid local timestamp`);
  }
  return text;
}

export function parseMssqlSourceMetadata(stdout: string): MssqlBackupRecoverySidecar["source"] {
  const rows = stdout.split(/\r?\n/).map((line) => line.trim())
    .filter((line) => line && !/^\(\d+ rows? affected\)$/i.test(line));
  if (rows.length !== 1) throw new RecoveryGateError("invalid", "Source backup metadata must contain exactly one row");
  const values = rows[0].split("|").map((value) => value.trim());
  if (values.length !== 10) throw new RecoveryGateError("invalid", "Source backup metadata row is malformed");
  const timeZoneQuarters = integer(values[7], "timeZoneQuarters", -48, 48);
  if (timeZoneQuarters === 127) throw new RecoveryGateError("invalid", "timeZoneQuarters is unknown");
  const offsetBeforeMinutes = integer(values[8], "offsetBeforeMinutes", -720, 720);
  const offsetAfterMinutes = integer(values[9], "offsetAfterMinutes", -720, 720);
  if (offsetBeforeMinutes !== offsetAfterMinutes ||
      offsetBeforeMinutes !== timeZoneQuarters * 15) {
    throw new RecoveryGateError("invalid", "Source timezone offset changed or disagrees with backup metadata");
  }
  if (values[4] !== "D") throw new RecoveryGateError("invalid", "Source backup is not a full database backup");
  return {
    softwareVersionMajor: integer(values[0], "softwareVersionMajor", 13, 99),
    backupSetUuid: guid(values[1], "backupSetUuid"),
    familyGuid: guid(values[2], "familyGuid"),
    position: integer(values[3], "position", 1, 2_147_483_647),
    backupType: "D",
    backupStartLocal: local(values[5], "backupStartLocal"),
    backupFinishLocal: local(values[6], "backupFinishLocal"),
    timeZoneQuarters,
    offsetBeforeMinutes,
    offsetAfterMinutes,
  };
}

export function validateMssqlBackupSidecar(value: unknown): MssqlBackupRecoverySidecar {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new RecoveryGateError("malformed", "Recovery sidecar must be an object");
  }
  const record = value as Record<string, unknown>;
  const artifact = record.artifact as Record<string, unknown>;
  const source = record.source as Record<string, unknown>;
  const allowed = (object: Record<string, unknown>, keys: string[]) =>
    Object.keys(object).length === keys.length && keys.every((key) => key in object);
  if (!allowed(record, ["schemaVersion", "provider", "artifact", "source", "createdAt"]) ||
      record.schemaVersion !== 1 || record.provider !== "mssql" ||
      !artifact || !source ||
      !allowed(artifact, ["sha256", "bytes"]) ||
      !allowed(source, [
        "softwareVersionMajor", "backupSetUuid", "familyGuid", "position", "backupType",
        "backupStartLocal", "backupFinishLocal", "timeZoneQuarters",
        "offsetBeforeMinutes", "offsetAfterMinutes",
      ])) {
    throw new RecoveryGateError("malformed", "Recovery sidecar has an unsupported shape");
  }
  const sha256 = typeof artifact.sha256 === "string" ? artifact.sha256.toLowerCase() : "";
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new RecoveryGateError("invalid", "Sidecar artifact SHA-256 is invalid");
  const parsedSource = parseMssqlSourceMetadata([
    source.softwareVersionMajor, source.backupSetUuid, source.familyGuid, source.position,
    source.backupType, source.backupStartLocal, source.backupFinishLocal,
    source.timeZoneQuarters, source.offsetBeforeMinutes, source.offsetAfterMinutes,
  ].join("|"));
  const createdAt = typeof record.createdAt === "string" ? record.createdAt : "";
  if (!Number.isFinite(Date.parse(createdAt)) || !createdAt.endsWith("Z")) {
    throw new RecoveryGateError("invalid", "Sidecar createdAt is invalid");
  }
  return {
    schemaVersion: 1,
    provider: "mssql",
    artifact: { sha256, bytes: integer(artifact.bytes, "artifact bytes", 1, Number.MAX_SAFE_INTEGER) },
    source: parsedSource,
    createdAt,
  };
}

export function readMssqlBackupSidecar(
  sidecarPath: string,
  artifactPath: string,
): MssqlBackupRecoverySidecar {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(sidecarPath, "utf8"));
  } catch {
    throw new RecoveryGateError("missing", "SQL Server recovery sidecar is missing or unreadable");
  }
  const sidecar = validateMssqlBackupSidecar(parsed);
  const artifact = inspectBackupArtifact(artifactPath);
  if (artifact.sha256 !== sidecar.artifact.sha256 || artifact.bytes !== sidecar.artifact.bytes) {
    throw new RecoveryGateError("mismatch", "Recovery sidecar does not match backup artifact bytes");
  }
  return sidecar;
}

export function writeMssqlBackupSidecar(
  sidecarPath: string,
  artifactPath: string,
  source: MssqlBackupRecoverySidecar["source"],
  createdAt = new Date().toISOString(),
): MssqlBackupRecoverySidecar {
  const artifact = inspectBackupArtifact(artifactPath);
  const sidecar = validateMssqlBackupSidecar({
    schemaVersion: 1, provider: "mssql",
    artifact: { sha256: artifact.sha256, bytes: artifact.bytes },
    source, createdAt,
  });
  const temp = `${sidecarPath}.tmp-${process.pid}-${randomBytes(16).toString("hex")}`;
  try {
    writeFileSync(temp, JSON.stringify(sidecar) + "\n", { mode: 0o600, flag: "wx" });
    chmodSync(temp, 0o600);
    const fd = openSync(temp, "r");
    try { fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(temp, sidecarPath);
    chmodSync(sidecarPath, 0o600);
    const dirFd = openSync(dirname(sidecarPath), "r");
    try { fsyncSync(dirFd); } finally { closeSync(dirFd); }
  } catch (error) {
    try { unlinkSync(temp); } catch { /* no partial publication */ }
    throw error;
  }
  return sidecar;
}

if (process.argv[1]?.endsWith("mssql-backup-sidecar.ts") && process.argv[2] === "write") {
  const artifactPath = process.argv[3];
  const metadataPath = process.argv[4];
  if (!artifactPath || !metadataPath) throw new Error("usage: mssql-backup-sidecar.ts write ARTIFACT METADATA");
  const source = parseMssqlSourceMetadata(readFileSync(metadataPath, "utf8"));
  writeMssqlBackupSidecar(`${artifactPath}.recovery.json`, artifactPath, source);
}