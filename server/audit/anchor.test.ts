import { describe, it, expect } from "vitest";
import {
  runAuditAnchor,
  buildAnchorDocument,
  anchorFileName,
  ANCHOR_SCHEMA,
  type AnchorDeps,
  type AnchorTailRow,
  type AnchorAuditRecord,
} from "./anchor";
import type { VerifyResult } from "./chain";

const OK: VerifyResult = { ok: true, totalRows: 3, brokenRowIds: [] };
const BROKEN: VerifyResult = {
  ok: false,
  totalRows: 3,
  brokenRowIds: ["row-x"],
  firstBreak: {
    id: "row-x",
    expectedRowHash: "aaaa",
    actualRowHash: "bbbb",
    expectedPrevHash: null,
    actualPrevHash: null,
  },
};

const TAIL: AnchorTailRow = {
  id: "tail-1",
  createdAt: "2026-07-04T00:00:00.000Z",
  action: "file_uploaded",
  username: "alice",
  rowHash: "abc123",
  prevHash: "prev999",
};

function makeDeps(overrides: Partial<AnchorDeps> = {}): {
  deps: AnchorDeps;
  writes: Array<{ path: string; contents: string }>;
  audits: AnchorAuditRecord[];
} {
  const writes: Array<{ path: string; contents: string }> = [];
  const audits: AnchorAuditRecord[] = [];
  const deps: AnchorDeps = {
    verifyChain: async () => OK,
    getTailRow: async () => TAIL,
    writeAnchorFile: async (path, contents) => {
      writes.push({ path, contents });
    },
    recordAnchorAudit: async (record) => {
      audits.push(record);
    },
    now: () => new Date("2026-07-04T12:00:00.000Z"),
    hostname: () => "host-01",
    ...overrides,
  };
  return { deps, writes, audits };
}

describe("anchorFileName", () => {
  it("strips colons so the name is filesystem- and S3-key-safe", () => {
    expect(anchorFileName("2026-07-04T12:00:00.000Z")).toBe(
      "vizshift-anchor-2026-07-04T12-00-00.000Z.json",
    );
  });
  it("is deterministic for the same timestamp", () => {
    expect(anchorFileName("2026-01-01T00:00:00.000Z")).toBe(
      anchorFileName("2026-01-01T00:00:00.000Z"),
    );
  });
});

describe("buildAnchorDocument", () => {
  it("captures the schema, a trimmed verify summary, and the full tail", () => {
    const doc = buildAnchorDocument({
      verify: OK,
      tail: TAIL,
      capturedAt: "2026-07-04T12:00:00.000Z",
      capturedBy: "host-01",
      source: "https://vizshift.example.com",
    });
    expect(doc.schema).toBe(ANCHOR_SCHEMA);
    expect(doc.verify).toEqual({ ok: true, totalRows: 3 });
    expect(doc.capturedBy).toBe("host-01");
    expect(doc.source).toBe("https://vizshift.example.com");
    expect(doc.tail).toEqual(TAIL);
  });
});

describe("runAuditAnchor", () => {
  it("anchors a healthy chain: writes the file then records the audit", async () => {
    const { deps, writes, audits } = makeDeps();
    const result = await runAuditAnchor(deps, {
      outDir: "/anchors",
      source: "https://qs",
    });
    expect(result.status).toBe("anchored");
    expect(writes).toHaveLength(1);
    expect(audits).toHaveLength(1);
    expect(writes[0].path).toBe(
      "/anchors/vizshift-anchor-2026-07-04T12-00-00.000Z.json",
    );
    const doc = JSON.parse(writes[0].contents);
    expect(doc.schema).toBe(ANCHOR_SCHEMA);
    expect(doc.tail.rowHash).toBe("abc123");
    expect(doc.capturedBy).toBe("host-01");
    expect(doc.source).toBe("https://qs");
    expect(audits[0]).toEqual({
      tailId: "tail-1",
      tailRowHash: "abc123",
      totalRows: 3,
      anchorPath: writes[0].path,
      capturedAt: "2026-07-04T12:00:00.000Z",
    });
  });

  it("REFUSES to anchor a broken chain — no file, no audit record", async () => {
    const { deps, writes, audits } = makeDeps({ verifyChain: async () => BROKEN });
    const result = await runAuditAnchor(deps, { outDir: "/anchors" });
    expect(result.status).toBe("broken");
    expect(writes).toHaveLength(0);
    expect(audits).toHaveLength(0);
  });

  it("is a no-op on an empty chain (null tail) — no file, no audit record", async () => {
    const { deps, writes, audits } = makeDeps({ getTailRow: async () => null });
    const result = await runAuditAnchor(deps, { outDir: "/anchors" });
    expect(result.status).toBe("empty");
    expect(writes).toHaveLength(0);
    expect(audits).toHaveLength(0);
  });

  it("treats a legacy-only chain (empty-rowHash tail) as empty", async () => {
    const legacyTail: AnchorTailRow = { ...TAIL, rowHash: "" };
    const { deps, writes, audits } = makeDeps({ getTailRow: async () => legacyTail });
    const result = await runAuditAnchor(deps, { outDir: "/anchors" });
    expect(result.status).toBe("empty");
    expect(writes).toHaveLength(0);
    expect(audits).toHaveLength(0);
  });

  it("writes the file BEFORE recording the audit (a recorded anchor always has a file)", async () => {
    const events: string[] = [];
    const { deps } = makeDeps({
      writeAnchorFile: async () => {
        events.push("file");
      },
      recordAnchorAudit: async () => {
        events.push("audit");
      },
    });
    await runAuditAnchor(deps, { outDir: "/anchors" });
    expect(events).toEqual(["file", "audit"]);
  });

  it("propagates a verifyChain failure without writing or recording anything", async () => {
    const { deps, writes, audits } = makeDeps({
      verifyChain: async () => {
        throw new Error("db down");
      },
    });
    await expect(runAuditAnchor(deps, { outDir: "/anchors" })).rejects.toThrow("db down");
    expect(writes).toHaveLength(0);
    expect(audits).toHaveLength(0);
  });

  it("does not record the audit if the file write fails (fail-safe ordering)", async () => {
    const { deps, audits } = makeDeps({
      writeAnchorFile: async () => {
        throw new Error("disk full");
      },
    });
    await expect(runAuditAnchor(deps, { outDir: "/anchors" })).rejects.toThrow("disk full");
    expect(audits).toHaveLength(0);
  });
});
