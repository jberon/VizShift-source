import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  parseMssqlBackupHeader,
  parseMssqlBackupHeaderTimestamp,
  parseContainerStagedBackupInspection,
  assertSameBackupBytes,
  resolveRestoreDrillEvidenceOptions,
  verifyMssqlBackupHeader,
  buildSqlcmdArgs,
} from "./restore-drill";
import type { MssqlBackupRecoverySidecar } from "./mssql-backup-sidecar";

function sidecar(
  familyGuid: string,
  overrides: Partial<MssqlBackupRecoverySidecar["source"]> = {},
): MssqlBackupRecoverySidecar {
  return {
    schemaVersion: 1,
    provider: "mssql",
    artifact: { sha256: "ab".repeat(32), bytes: 42 },
    source: {
      softwareVersionMajor: 16,
      backupSetUuid: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
      familyGuid,
      position: 1,
      backupType: "D",
      backupStartLocal: "2026-05-08 12:34:56.120",
      backupFinishLocal: "2026-05-08 12:35:57.125",
      timeZoneQuarters: 0,
      offsetBeforeMinutes: 0,
      offsetAfterMinutes: 0,
      ...overrides,
    },
    createdAt: "2026-05-08T12:36:00.000Z",
  };
}

describe("SQL Server restore drill evidence options", () => {
  it("keeps ordinary drills optional", () => {
    expect(resolveRestoreDrillEvidenceOptions({}, {})).toBeNull();
  });

  it("requires paired paths and operator identity labels", () => {
    expect(() => resolveRestoreDrillEvidenceOptions({ requestPath: "request.json" }, {}))
      .toThrow(/supplied together/);
    expect(() => resolveRestoreDrillEvidenceOptions({
      requestPath: "request.json",
      evidenceOutputPath: "evidence.json",
    }, {})).toThrow(/verifier/);
  });

  it("accepts environment configuration and caps validity at 168 hours", () => {
    const env = {
      MIGRATION_RECOVERY_REQUEST: "request.json",
      MIGRATION_RECOVERY_EVIDENCE_OUT: "evidence.json",
      MIGRATION_RECOVERY_VERIFIER: "dba",
      MIGRATION_RECOVERY_RESTORE_ENVIRONMENT: "isolated-sql",
      MIGRATION_RECOVERY_EVIDENCE_VALIDITY_HOURS: "24",
    };
    expect(resolveRestoreDrillEvidenceOptions({}, env)).toMatchObject({ validityHours: 24 });
    expect(() => resolveRestoreDrillEvidenceOptions({}, {
      ...env,
      MIGRATION_RECOVERY_EVIDENCE_VALIDITY_HOURS: "169",
    })).toThrow(/no more than 168/);
  });

  it("normalizes named RESTORE HEADERONLY encryption proof", () => {
    const family = "123e4567-e89b-42d3-a456-426614174000";
    expect(verifyMssqlBackupHeader({
      FamilyGUID: family.toUpperCase(),
      KeyAlgorithm: "AES-256",
      EncryptorThumbprint: Buffer.from("aabbccdd", "hex"),
      EncryptorType: "Certificate",
      HasBackupChecksums: 1,
      BackupStartDate: "2026-05-08 12:34:56.120",
      BackupFinishDate: "2026-05-08 12:35:57.125",
      TimeZone: 0,
      SoftwareVersionMajor: 16,
      BackupSetGUID: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
      Position: 1,
      BackupType: 1,
    }, family, sidecar(family), new Date("2026-05-08T13:00:00.000Z"))).toEqual({
      kind: "mssql-backup-header",
      algorithm: "AES_256",
      encryptorType: "CERTIFICATE",
      encryptorThumbprint: "aabbccdd",
      hasBackupChecksums: true,
      backupFamilyGuid: family,
      backupStartedAt: "2026-05-08T12:34:56.120Z",
      backupFinishedAt: "2026-05-08T12:35:57.125Z",
    });
  });

  it.each([13, 15, 16])(
    "accepts documented SQL Server %i HEADERONLY shape with source sidecar",
    (major) => {
      const family = "123e4567-e89b-42d3-a456-426614174000";
      const source = sidecar(family, { softwareVersionMajor: major });
      const header: Record<string, unknown> = {
        FamilyGUID: family,
        KeyAlgorithm: "AES_256",
        EncryptorThumbprint: "AABB",
        EncryptorType: "CERTIFICATE",
        HasBackupChecksums: 1,
        BackupStartDate: source.source.backupStartLocal,
        BackupFinishDate: source.source.backupFinishLocal,
        SoftwareVersionMajor: major,
        BackupSetGUID: source.source.backupSetUuid,
        Position: source.source.position,
        BackupType: 1,
      };
      if (major >= 16) header.TimeZone = "UTC";
      expect(verifyMssqlBackupHeader(
        header,
        family,
        source,
        new Date("2026-05-08T13:00:00Z"),
      )).toMatchObject({
        backupStartedAt: "2026-05-08T12:34:56.120Z",
        backupFinishedAt: "2026-05-08T12:35:57.125Z",
      });
      if (major >= 16) {
        expect(() => verifyMssqlBackupHeader(
          { ...header, TimeZone: "Pacific Standard Time" },
          family,
          source,
          new Date("2026-05-08T13:00:00Z"),
        )).not.toThrow();
      }
    },
  );

  it("rejects header/sidecar version, GUID, position, type, time, and timezone mismatches", () => {
    const family = "123e4567-e89b-42d3-a456-426614174000";
    const source = sidecar(family);
    const base = {
      FamilyGUID: family, KeyAlgorithm: "AES_256", EncryptorThumbprint: "AABB",
      EncryptorType: "CERTIFICATE", HasBackupChecksums: 1,
      BackupStartDate: source.source.backupStartLocal,
      BackupFinishDate: source.source.backupFinishLocal,
      SoftwareVersionMajor: 16, BackupSetGUID: source.source.backupSetUuid,
      Position: 1, BackupType: 1, TimeZone: 0,
    };
    for (const changed of [
      { SoftwareVersionMajor: 15 },
      { BackupSetGUID: "bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee" },
      { FamilyGUID: "11111111-1111-1111-1111-111111111111" },
      { Position: 2 },
      { BackupType: 2 },
      { BackupStartDate: "2026-05-08 12:34:55.120" },
      { BackupFinishDate: "2026-05-08 12:35:58.125" },
    ]) {
      expect(() => verifyMssqlBackupHeader(
        { ...base, ...changed }, family, source, new Date("2026-05-08T13:00:00Z"),
      )).toThrow();
    }
  });

  it("parses named header output and rejects plaintext/unknown proof", () => {
    const family = "123e4567-e89b-42d3-a456-426614174000";
    const row = parseMssqlBackupHeader(
      "FamilyGUID|KeyAlgorithm|EncryptorThumbprint|EncryptorType|HasBackupChecksums|BackupStartDate|BackupFinishDate|TimeZone|SoftwareVersionMajor|BackupSetGUID|Position|BackupType\n" +
      "------------------------------------|------------|---------------------|-------------|------------------|-------------------|--------------------|--------\n" +
      `${family}|AES_256|0xAABB|CERTIFICATE|1|2026-05-08 12:34:56.000|2026-05-08 12:35:56.000|0|16|aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee|1|1\n`,
    );
    const proofSidecar = sidecar(family, {
      backupStartLocal: "2026-05-08 12:34:56.000",
      backupFinishLocal: "2026-05-08 12:35:56.000",
    });
    expect(verifyMssqlBackupHeader(row, family, proofSidecar, new Date("2026-05-08T13:00:00Z")).encryptorThumbprint).toBe("aabb");
    expect(() => verifyMssqlBackupHeader({
      ...row, KeyAlgorithm: "", EncryptorThumbprint: "",
    }, family, proofSidecar, new Date("2026-05-08T13:00:00Z"))).toThrow(/unsupported or absent/);
    expect(() => verifyMssqlBackupHeader({
      ...row, HasBackupChecksums: "0",
    }, family, proofSidecar, new Date("2026-05-08T13:00:00Z"))).toThrow(/checksums/);
    expect(() => verifyMssqlBackupHeader({
      ...row, FamilyGUID: "11111111-1111-1111-1111-111111111111",
    }, family, proofSidecar, new Date("2026-05-08T13:00:00Z"))).toThrow(/does not match/);
    expect(() => parseMssqlBackupHeader(
      "FamilyGUID|FamilyGUID|KeyAlgorithm|EncryptorThumbprint|EncryptorType|HasBackupChecksums|BackupStartDate|BackupFinishDate|TimeZone\n" +
      `${family}|${family}|AES_256|AA|CERTIFICATE|1|2026-05-08 12:00:00|2026-05-08 12:01:00|0`,
    )).toThrow(/duplicate/);
    expect(() => parseMssqlBackupHeader(
      "FamilyGUID|KeyAlgorithm|EncryptorThumbprint|EncryptorType|HasBackupChecksums|BackupStartDate|BackupFinishDate|TimeZone\n" +
      `${family}|AES_256|AA|CERTIFICATE|1|2026-05-08 12:00:00|2026-05-08 12:01:00|0\n` +
      `${family}|AES_256|BB|CERTIFICATE|1|2026-05-08 12:00:00|2026-05-08 12:01:00|0`,
    )).toThrow(/exactly one/);
    expect(() => parseMssqlBackupHeader(
      "FamilyGUID|KeyAlgorithm|EncryptorType|HasBackupChecksums|BackupStartDate|BackupFinishDate|TimeZone\n" +
      `${family}|AES_256|CERTIFICATE|1|2026-05-08 12:00:00|2026-05-08 12:01:00|0`,
    )).toThrow(/omitted/);
  });

  it.each([13, 15, 16])(
    "parses a complete wide SQL Server %i HEADERONLY row without wrapping",
    (major) => {
    const columns = [
      "BackupName", "BackupDescription", "BackupType", "ExpirationDate", "Compressed",
      "Position", "DeviceType", "UserName", "ServerName", "DatabaseName", "DatabaseVersion",
      "DatabaseCreationDate", "BackupSize", "FirstLSN", "LastLSN", "CheckpointLSN",
      "DatabaseBackupLSN", "BackupStartDate", "BackupFinishDate", "SortOrder", "CodePage",
      "UnicodeLocaleId", "UnicodeComparisonStyle", "CompatibilityLevel", "SoftwareVendorId",
      "SoftwareVersionMajor", "SoftwareVersionMinor", "SoftwareVersionBuild", "MachineName",
      "Flags", "BindingID", "RecoveryForkID", "Collation", "FamilyGUID", "HasBulkLoggedData",
      "IsSnapshot", "IsReadOnly", "IsSingleUser", "HasBackupChecksums", "IsDamaged",
      "BeginsLogChain", "HasIncompleteMetaData", "IsForceOffline", "IsCopyOnly",
      "FirstRecoveryForkID", "ForkPointLSN", "RecoveryModel", "DifferentialBaseLSN",
      "DifferentialBaseGUID", "BackupTypeDescription", "BackupSetGUID", "CompressedBackupSize",
      "Containment", "KeyAlgorithm", "EncryptorThumbprint", "EncryptorType",
      "LastValidRestoreTime", "TimeZone", "CompressionAlgorithm",
    ].filter((name) => major >= 16 || name !== "TimeZone");
    const values = columns.map((name) => ({
      FamilyGUID: "123e4567-e89b-42d3-a456-426614174000",
      KeyAlgorithm: "AES_256",
      EncryptorThumbprint: "0xAABBCCDD",
      EncryptorType: "CERTIFICATE",
      HasBackupChecksums: "1",
      BackupStartDate: "2026-05-08 12:34:56.000",
      BackupFinishDate: "2026-05-08 12:35:56.000",
      TimeZone: "UTC",
      SoftwareVersionMajor: String(major),
      BackupSetGUID: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
      Position: "1",
      BackupType: "1",
      BackupDescription: "x".repeat(1200),
    } as Record<string, string>)[name] ?? "0");
    const output = [
      columns.join("|"),
      columns.map(() => "--------------------").join("|"),
      values.join("|"),
      "(1 rows affected)",
      "",
    ].join("\n");
    expect(Math.max(...output.split("\n").map((line) => line.length))).toBeGreaterThan(1000);
    const row = parseMssqlBackupHeader(output);
    expect(row.FamilyGUID).toBe("123e4567-e89b-42d3-a456-426614174000");
    expect(row.BackupDescription).toHaveLength(1200);
    expect(() => parseMssqlBackupHeader(
      `${columns.join("|")}\n${columns.map(() => "---").join("|")}\n` +
      `${values.slice(0, 20).join("|")}\n${values.slice(20).join("|")}`,
    )).toThrow(/exactly one/);
  });

  it("uses wide trimmed sqlcmd output for HEADERONLY", () => {
    const args = buildSqlcmdArgs("RESTORE HEADERONLY", {
      server: "localhost", port: 1433, user: "sa", password: "secret",
    }, true);
    expect(args.slice(args.indexOf("-w"), args.indexOf("-w") + 2)).toEqual(["-w", "65535"]);
    expect(args).toContain("-W");
    expect(args).toContain("-s");
    expect(args.slice(args.indexOf("-r"), args.indexOf("-r") + 2)).toEqual(["-r", "1"]);
    expect(args).not.toContain("-h");
  });

  it("keeps HEADERONLY stdout uncontaminated and rejects informational lines", () => {
    const source = readFileSync(join(process.cwd(), "scripts", "restore-drill.ts"), "utf8");
    expect(source).not.toContain("SET LANGUAGE us_english");
    expect(() => parseMssqlBackupHeader(
      "Changed language setting to us_english.\n" +
      "FamilyGUID|KeyAlgorithm|EncryptorThumbprint|EncryptorType|HasBackupChecksums|BackupStartDate|BackupFinishDate|TimeZone\n" +
      "x|AES_256|AA|CERTIFICATE|1|2026-05-08 12:00:00|2026-05-08 12:01:00|0",
    )).toThrow(/exactly one/);
  });

  it("normalizes wall-clock HEADERONLY timestamps with signed quarter-hour metadata", () => {
    expect(parseMssqlBackupHeaderTimestamp("2026-05-08 20:34:56.1234567", "start", 32))
      .toBe("2026-05-08T12:34:56.123Z");
    expect(parseMssqlBackupHeaderTimestamp("05/08/2026 08:34:56.123", "start", -16))
      .toBe("2026-05-08T12:34:56.123Z");
    expect(parseMssqlBackupHeaderTimestamp("2026-05-08 18:04:56", "start", 22))
      .toBe("2026-05-08T12:34:56.000Z");
    expect(() => parseMssqlBackupHeaderTimestamp("2026-05-08T14:34:56+02:00", "start", 8))
      .toThrow(/mixes an explicit offset/);
    expect(() => parseMssqlBackupHeaderTimestamp("2026-02-30 12:00:00", "start", 0))
      .toThrow(/invalid/);
    const family = "123e4567-e89b-42d3-a456-426614174000";
    expect(() => verifyMssqlBackupHeader({
      FamilyGUID: family, KeyAlgorithm: "AES_256", EncryptorThumbprint: "AA",
      EncryptorType: "CERTIFICATE", HasBackupChecksums: 1,
      BackupStartDate: "2026-05-08 12:00:00", BackupFinishDate: "2026-05-08 14:00:00",
      TimeZone: 0,
      SoftwareVersionMajor: 16, BackupSetGUID: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
      Position: 1, BackupType: 1,
    }, family, sidecar(family, {
      backupStartLocal: "2026-05-08 12:00:00",
      backupFinishLocal: "2026-05-08 14:00:00",
    }), new Date("2026-05-08T12:30:00Z"))).toThrow(/timeline/);
  });

  it("uses TimeZone when deciding backup age rather than naive wall-clock time", () => {
    const family = "123e4567-e89b-42d3-a456-426614174000";
    const proof = verifyMssqlBackupHeader({
      FamilyGUID: family, KeyAlgorithm: "AES_256", EncryptorThumbprint: "AA",
      EncryptorType: "CERTIFICATE", HasBackupChecksums: 1,
      // At UTC+08 this is 2026-05-07T08:00Z: 28 hours before `now`.
      BackupStartDate: "2026-05-07 15:59:00",
      BackupFinishDate: "2026-05-07 16:00:00",
      TimeZone: 32,
      SoftwareVersionMajor: 16, BackupSetGUID: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
      Position: 1, BackupType: 1,
    }, family, sidecar(family, {
      backupStartLocal: "2026-05-07 15:59:00",
      backupFinishLocal: "2026-05-07 16:00:00",
      timeZoneQuarters: 32,
      offsetBeforeMinutes: 480,
      offsetAfterMinutes: 480,
    }), new Date("2026-05-08T12:00:00Z"));
    expect(proof.backupFinishedAt).toBe("2026-05-07T08:00:00.000Z");
    const age = new Date("2026-05-08T12:00:00Z").getTime() - Date.parse(proof.backupFinishedAt);
    expect(age).toBe(28 * 3_600_000);
    expect(age).toBeGreaterThan(24 * 3_600_000);
  });

  it("strictly parses staged container bytes and rejects mismatch", () => {
    const sha = "ab".repeat(32);
    expect(parseContainerStagedBackupInspection(
      `${sha.toUpperCase()}  /var/opt/mssql/backup/staged.bak\n`,
      "42\n",
    )).toEqual({ sha256: sha, bytes: 42 });
    expect(() => parseContainerStagedBackupInspection(`${sha}\n`, "42\n"))
      .toThrow(/malformed/);
    expect(() => assertSameBackupBytes(
      { sha256: sha, bytes: 42 },
      { sha256: "cd".repeat(32), bytes: 42 },
    )).toThrow(/differ/);
  });

  it("passes the originally inspected host artifact into evidence creation", () => {
    const source = readFileSync(join(process.cwd(), "scripts", "restore-drill.ts"), "utf8");
    expect(source).toContain("restoredBackupArtifact: selectedBackupInspection!");
    expect(source.match(/inspectSqlVisibleBackup\(mode, inDbBackupPath\)/g)).toHaveLength(2);
  });
});

describe("SQL Server backup encryption shell contract", () => {
  const source = readFileSync(join(process.cwd(), "scripts", "backup-db.sh"), "utf8");

  it("requires a validated certificate in strict recovery mode", () => {
    expect(source).toContain("VIZSHIFT_REQUIRE_ENCRYPTED_BACKUP");
    expect(source).toContain("VIZSHIFT_MSSQL_BACKUP_ENCRYPTION_CERTIFICATE");
    expect(source).toMatch(/\^\[A-Za-z_\]\[A-Za-z0-9_\]/);
  });

  it("uses native AES-256 encryption alongside CHECKSUM without logging the certificate", () => {
    expect(source).toContain("ENCRYPTION (ALGORITHM = AES_256, SERVER CERTIFICATE = [");
    expect(source).toContain("COMPRESSION, CHECKSUM${BACKUP_ENCRYPTION_CLAUSE}");
    expect(source).toContain("cannot produce migration recovery evidence");
    expect(source).not.toMatch(/log .*BACKUP_ENCRYPTION_CERTIFICATE/);
  });

  it("binds source metadata to a unique named backup and exact media path", () => {
    expect(source).toContain("NAME = N'$BACKUP_NAME'");
    expect(source).toContain("openssl rand -hex 16");
    expect(source).toContain('db_${DATE}_${BACKUP_NONCE}.bak');
    expect(source).toContain('.db_${DATE}_${BACKUP_NONCE}.source-metadata.tmp');
    expect(source).not.toContain('DUMP_PATH="$BACKUP_DIR/db_${DATE}.bak"');
    expect(source).toContain("bs.[name] = N'$BACKUP_NAME'");
    expect(source).toContain("bs.database_name = N'$MSSQL_DB'");
    expect(source).toContain("bs.[type] = 'D'");
    expect(source).toContain("bmf.physical_device_name = N'$DUMP_PATH_IN_DB'");
    expect(source).toContain("INNER JOIN msdb.dbo.backupmediafamily");
    expect(source).not.toMatch(/TOP\s*\(\s*1\s*\)|MAX\s*\(\s*backup_finish_date/i);
    expect(source).toContain("DATEPART(TZOFFSET, SYSDATETIMEOFFSET())");
    expect(source).toMatch(/mssql-backup-sidecar\.ts\" write/);
  });
});