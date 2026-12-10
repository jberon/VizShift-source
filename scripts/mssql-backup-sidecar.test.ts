import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  parseMssqlSourceMetadata,
  readMssqlBackupSidecar,
  validateMssqlBackupSidecar,
  writeMssqlBackupSidecar,
} from "./mssql-backup-sidecar";

const metadata = [
  "16",
  "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
  "123e4567-e89b-42d3-a456-426614174000",
  "1",
  "D",
  "2026-05-08 12:00:00.000",
  "2026-05-08 12:01:00.000",
  "22",
  "330",
  "330",
].join("|");

describe("MSSQL source recovery sidecar", () => {
  it("strictly parses the unique source backup row and rejects ambiguity/DST changes", () => {
    expect(parseMssqlSourceMetadata(metadata)).toMatchObject({
      softwareVersionMajor: 16,
      position: 1,
      backupType: "D",
      timeZoneQuarters: 22,
      offsetBeforeMinutes: 330,
      offsetAfterMinutes: 330,
    });
    expect(() => parseMssqlSourceMetadata(`${metadata}\n${metadata}`)).toThrow(/exactly one/);
    expect(() => parseMssqlSourceMetadata(metadata.replace(/\|330\|330$/, "|330|345")))
      .toThrow(/changed or disagrees/);
    expect(() => parseMssqlSourceMetadata(metadata.replace("|22|330|330", "|127|330|330")))
      .toThrow();
  });

  it("publishes hash-bound sidecars atomically with mode 0600", () => {
    const dir = mkdtempSync(join(tmpdir(), "mssql-sidecar-"));
    const artifact = join(dir, "db.bak");
    const output = `${artifact}.recovery.json`;
    writeFileSync(artifact, "backup bytes");
    const written = writeMssqlBackupSidecar(
      output,
      artifact,
      parseMssqlSourceMetadata(metadata),
      "2026-05-08T12:02:00.000Z",
    );
    expect(statSync(output).mode & 0o777).toBe(0o600);
    expect(readMssqlBackupSidecar(output, artifact)).toEqual(written);
    writeFileSync(artifact, "tampered bytes");
    expect(() => readMssqlBackupSidecar(output, artifact)).toThrow(/does not match/);
    const source = readFileSync(join(process.cwd(), "scripts", "mssql-backup-sidecar.ts"), "utf8");
    expect(source).toContain("randomBytes(16)");
    expect(source).toContain("sidecarPath}.tmp-${process.pid}-${randomBytes");
  });

  it("never accepts a missing or partially published sidecar", () => {
    const dir = mkdtempSync(join(tmpdir(), "mssql-sidecar-partial-"));
    const artifact = join(dir, "db.bak");
    const output = `${artifact}.recovery.json`;
    writeFileSync(artifact, "backup bytes");
    expect(() => readMssqlBackupSidecar(output, artifact)).toThrow(/missing/);
    writeFileSync(output, '{"schemaVersion":1');
    expect(() => readMssqlBackupSidecar(output, artifact)).toThrow(/missing/);
    expect(() => validateMssqlBackupSidecar({
      ...JSON.parse(JSON.stringify({
        schemaVersion: 1,
        provider: "mssql",
        artifact: { sha256: "ab".repeat(32), bytes: 12 },
        source: parseMssqlSourceMetadata(metadata),
        createdAt: "2026-05-08T12:02:00.000Z",
      })),
      unexpected: true,
    })).toThrow(/unsupported shape/);
    expect(readFileSync(output, "utf8")).toBe('{"schemaVersion":1');
  });
});