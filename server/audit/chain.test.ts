import { describe, it, expect } from "vitest";
import {
  canonicalize,
  computeRowHash,
  verifyChain,
  initChainVerifierState,
  feedChainRows,
  finalizeChainVerification,
  type AuditChainRow,
  type VerifyResult,
} from "./chain";

describe("canonicalize", () => {
  it("sorts object keys deterministically", () => {
    expect(canonicalize({ b: 1, a: 2 })).toBe(canonicalize({ a: 2, b: 1 }));
  });
  it("recurses into nested objects and arrays", () => {
    expect(canonicalize({ x: { z: 1, y: 2 }, a: [3, { c: 4, b: 5 }] }))
      .toBe('{"a":[3,{"b":5,"c":4}],"x":{"y":2,"z":1}}');
  });
  it("drops undefined but keeps null", () => {
    expect(canonicalize({ a: null, b: undefined, c: 1 })).toBe('{"a":null,"c":1}');
  });
  it("emits Dates as ISO strings", () => {
    expect(canonicalize(new Date("2026-05-05T12:34:56.000Z")))
      .toBe('"2026-05-05T12:34:56.000Z"');
  });
});

describe("computeRowHash", () => {
  const payload = {
    id: "row-1",
    jobId: null,
    action: "force_requeue_job",
    details: { reason: "stuck" },
    ipAddress: "10.0.0.1",
    userAgent: "ops-cli/1.0",
    userId: "user-1",
    username: "alice",
    createdAt: new Date("2026-05-05T00:00:00Z"),
  };
  it("is deterministic", () => {
    expect(computeRowHash(null, payload)).toBe(computeRowHash(null, payload));
  });
  it("differs when prevHash differs", () => {
    expect(computeRowHash(null, payload)).not.toBe(computeRowHash("abc", payload));
  });
  it("differs when payload mutates", () => {
    const tampered = { ...payload, details: { reason: "different" } };
    expect(computeRowHash(null, payload)).not.toBe(computeRowHash(null, tampered));
  });
});

function makeChain(payloads: Array<Partial<AuditChainRow> & { id: string }>): AuditChainRow[] {
  let prev: string | null = null;
  const baseDate = new Date("2026-05-05T00:00:00Z").getTime();
  return payloads.map((p, i) => {
    const full = {
      id: p.id,
      jobId: p.jobId ?? null,
      action: p.action ?? "conversion_started",
      details: p.details ?? {},
      ipAddress: p.ipAddress ?? null,
      userAgent: p.userAgent ?? null,
      userId: p.userId ?? null,
      username: p.username ?? null,
      createdAt: p.createdAt ?? new Date(baseDate + i * 1000),
    };
    const rowHash = computeRowHash(prev, full);
    const row: AuditChainRow = { ...full, prevHash: prev, rowHash };
    prev = rowHash;
    return row;
  });
}

describe("verifyChain", () => {
  it("returns ok for an untampered chain", () => {
    const chain = makeChain([{ id: "1" }, { id: "2" }, { id: "3" }]);
    const r = verifyChain(chain);
    expect(r.ok).toBe(true);
    expect(r.totalRows).toBe(3);
    expect(r.brokenRowIds).toEqual([]);
  });

  it("flags a tampered details field", () => {
    const chain = makeChain([{ id: "1" }, { id: "2" }, { id: "3" }]);
    chain[1] = { ...chain[1], details: { tampered: true } };
    const r = verifyChain(chain);
    expect(r.ok).toBe(false);
    expect(r.firstBreak?.id).toBe("2");
    expect(r.brokenRowIds).toContain("2");
  });

  it("flags a deleted row by detecting prev_hash mismatch on the next row", () => {
    const chain = makeChain([{ id: "1" }, { id: "2" }, { id: "3" }]);
    const without2 = [chain[0], chain[2]];
    const r = verifyChain(without2);
    expect(r.ok).toBe(false);
    expect(r.firstBreak?.id).toBe("3");
  });

  it("flags an inserted row that has no valid prev_hash", () => {
    const chain = makeChain([{ id: "1" }, { id: "2" }]);
    const forged: AuditChainRow = {
      id: "forged",
      jobId: null, action: "file_deleted", details: { evidence: "nope" },
      ipAddress: null, userAgent: null, userId: null, username: null,
      createdAt: new Date("2026-05-05T00:00:30Z"),
      prevHash: chain[0].rowHash,
      rowHash: "deadbeef",
    };
    const r = verifyChain([chain[0], forged, chain[1]]);
    expect(r.ok).toBe(false);
    expect(r.brokenRowIds).toContain("forged");
  });

  it("skips legacy pre-Sprint-9 rows (empty rowHash) and verifies the suffix", () => {
    const chain = makeChain([{ id: "real-1" }, { id: "real-2" }]);
    const legacy: AuditChainRow = {
      id: "legacy-row",
      jobId: null, action: "file_uploaded", details: {},
      ipAddress: null, userAgent: null, userId: null, username: null,
      createdAt: new Date("2025-01-01T00:00:00Z"),
      prevHash: null, rowHash: "",
    };
    const r = verifyChain([legacy, ...chain]);
    expect(r.ok).toBe(true);
    expect(r.totalRows).toBe(2); // legacy excluded
  });

  it("genesis row has prevHash null", () => {
    const chain = makeChain([{ id: "g" }]);
    expect(chain[0].prevHash).toBeNull();
    expect(verifyChain(chain).ok).toBe(true);
  });

  it("marks corrupt details unverifiable and does not cascade to the following row", () => {
    const chain = makeChain([{ id: "1" }, { id: "2" }, { id: "3" }]);
    chain[1] = {
      ...chain[1],
      details: null,
      detailsDiagnostic: {
        rowId: "2",
        provider: "sqlite",
        reason: "malformed_json",
      },
    };
    const result = verifyChain(chain);
    expect(result.ok).toBe(false);
    expect(result.brokenRowIds).toEqual(["2"]);
    expect(result.unverifiableRowIds).toEqual(["2"]);
    expect(result.corruptDetails).toEqual({
      count: 1,
      rowIds: ["2"],
      diagnostics: [{ rowId: "2", provider: "sqlite", reason: "malformed_json" }],
    });
    expect(result.firstBreak).toBeUndefined();
  });
});

// ────────────────────────────────────────────────────────────────────
// Task #249 — chunked (keyset-paginated) verification reducer. The
// streaming primitives MUST be bit-identical to the whole-array
// verifyChain regardless of how the chain is sliced into chunks.
// ────────────────────────────────────────────────────────────────────
function verifyInChunks(rows: AuditChainRow[], chunk: number): VerifyResult {
  const state = initChainVerifierState();
  for (let i = 0; i < rows.length; i += chunk) {
    feedChainRows(state, rows.slice(i, i + chunk));
  }
  return finalizeChainVerification(state);
}

describe("chunked verification reducer (Task #249)", () => {
  it("chunked feed matches whole-array verifyChain on a large untampered chain", () => {
    const chain = makeChain(Array.from({ length: 5000 }, (_, i) => ({ id: `row-${i}` })));
    const whole = verifyChain(chain);
    expect(whole.ok).toBe(true);
    expect(whole.totalRows).toBe(5000);
    for (const chunk of [1, 2, 7, 500, 5000, 99999]) {
      expect(verifyInChunks(chain, chunk)).toEqual(whole);
    }
  });

  it("detects a tampered row no matter which chunk boundary it straddles", () => {
    const chain = makeChain(Array.from({ length: 200 }, (_, i) => ({ id: `row-${i}` })));
    chain[137] = { ...chain[137], details: { tampered: true } };
    const whole = verifyChain(chain);
    expect(whole.ok).toBe(false);
    expect(whole.firstBreak?.id).toBe("row-137");
    for (const chunk of [1, 10, 137, 138, 200]) {
      const r = verifyInChunks(chain, chunk);
      expect(r).toEqual(whole);
      expect(r.firstBreak?.id).toBe("row-137");
      expect(r.brokenRowIds).toContain("row-137");
    }
  });

  it("skips the contiguous leading legacy prefix across chunk boundaries", () => {
    const real = makeChain([{ id: "real-1" }, { id: "real-2" }, { id: "real-3" }]);
    const legacy: AuditChainRow = {
      id: "legacy",
      jobId: null, action: "file_uploaded", details: {},
      ipAddress: null, userAgent: null, userId: null, username: null,
      createdAt: new Date("2025-01-01T00:00:00Z"),
      prevHash: null, rowHash: "",
    };
    const rows = [legacy, ...real];
    const whole = verifyChain(rows);
    expect(whole.ok).toBe(true);
    expect(whole.totalRows).toBe(3); // legacy row excluded from the count
    // The legacy skip must survive being split into its own chunk.
    for (const chunk of [1, 2, 4]) {
      expect(verifyInChunks(rows, chunk)).toEqual(whole);
    }
  });

  it("an empty chain verifies as ok with zero rows", () => {
    expect(finalizeChainVerification(initChainVerifierState())).toEqual(verifyChain([]));
    expect(verifyInChunks([], 5000)).toEqual({
      ok: true,
      totalRows: 0,
      firstBreak: undefined,
      brokenRowIds: [],
    });
  });
});
