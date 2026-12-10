import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

function malformedZip64WithoutExtraField(): Buffer {
  const centralDirectory = Buffer.alloc(46);
  centralDirectory.writeUInt32LE(0x02014b50, 0);
  centralDirectory.writeUInt32LE(0xffffffff, 20);
  centralDirectory.writeUInt32LE(0xffffffff, 24);
  centralDirectory.writeUInt32LE(0xffffffff, 42);

  const zip64End = Buffer.alloc(56);
  zip64End.writeUInt32LE(0x06064b50, 0);
  zip64End.writeBigUInt64LE(44n, 4);
  zip64End.writeBigUInt64LE(1n, 32);
  zip64End.writeBigUInt64LE(1n, 40);
  zip64End.writeBigUInt64LE(BigInt(centralDirectory.length), 48);

  const zip64Locator = Buffer.alloc(20);
  zip64Locator.writeUInt32LE(0x07064b50, 0);
  zip64Locator.writeBigUInt64LE(BigInt(centralDirectory.length), 8);
  zip64Locator.writeUInt32LE(1, 16);

  const endOfCentralDirectory = Buffer.alloc(22);
  endOfCentralDirectory.writeUInt32LE(0x06054b50, 0);
  endOfCentralDirectory.writeUInt16LE(0xffff, 8);
  endOfCentralDirectory.writeUInt16LE(0xffff, 10);
  endOfCentralDirectory.writeUInt32LE(0xffffffff, 12);
  endOfCentralDirectory.writeUInt32LE(0xffffffff, 16);

  return Buffer.concat([centralDirectory, zip64End, zip64Locator, endOfCentralDirectory]);
}

describe("archive dependency security", () => {
  it("bounds malformed ZIP64 extra-field parsing without hanging", () => {
    const archive = malformedZip64WithoutExtraField().toString("base64");
    const script = `
      const { unzipSync } = require("fflate");
      const archive = Buffer.from(process.argv[1], "base64");
      try {
        unzipSync(archive);
        process.stdout.write("accepted");
      } catch {
        process.stdout.write("rejected");
      }
    `;

    const result = spawnSync(process.execPath, ["-e", script, archive], {
      encoding: "utf8",
      timeout: 1_000,
    });

    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
    expect(["accepted", "rejected"]).toContain(result.stdout);
  });
});