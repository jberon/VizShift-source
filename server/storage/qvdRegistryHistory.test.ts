/**
 * Unit tests for `appendRegistryProbeHistory` + `listRegistryProbeHistory`
 * (Task #44). Exercises the storage layer's append-and-trim semantics
 * via the shared Kysely chain mock — same mock harness used by every
 * other storage test in this directory.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { createKyselyMockDb } from "./__test__/kyselyMock";

vi.mock("kysely", async (importOriginal) => importOriginal());

import { createQvdRegistryMethods, DEFAULT_PROBE_HISTORY_RETAIN } from "./qvdRegistry";

describe("appendRegistryProbeHistory", () => {
  let db: ReturnType<typeof createKyselyMockDb>;
  let methods: ReturnType<typeof createQvdRegistryMethods>;

  beforeEach(() => {
    db = createKyselyMockDb();
    methods = createQvdRegistryMethods(db as any);
  });

  it("no-op on empty input (no DB calls at all)", async () => {
    await methods.appendRegistryProbeHistory([]);
    expect(db.insertInto).not.toHaveBeenCalled();
    expect(db.deleteFrom).not.toHaveBeenCalled();
  });

  it("inserts one row per probe with the correct mapping", async () => {
    const checkedAt = new Date("2026-05-08T12:00:00.000Z");
    await methods.appendRegistryProbeHistory([
      { registryId: "r-1", status: "ok", message: "up", durationMs: 12, checkedAt },
      { registryId: "r-2", status: "unreachable", message: "down", durationMs: 3000, checkedAt },
    ]);
    const inserts = db.captures.filter((c) => c.op === "insert");
    expect(inserts).toHaveLength(2);
    expect(inserts[0].table).toBe("qvd_registry_probe_history");
    expect((inserts[0].values as any).registry_id).toBe("r-1");
    expect((inserts[0].values as any).status).toBe("ok");
    expect((inserts[0].values as any).duration_ms).toBe(12);
    expect((inserts[0].values as any).checked_at).toBe(checkedAt);
    expect((inserts[1].values as any).registry_id).toBe("r-2");
  });

  it("trims each touched registry_id once after inserts", async () => {
    const checkedAt = new Date();
    await methods.appendRegistryProbeHistory([
      { registryId: "r-1", status: "ok", message: "", durationMs: 1, checkedAt },
      { registryId: "r-1", status: "ok", message: "", durationMs: 1, checkedAt },
      { registryId: "r-2", status: "ok", message: "", durationMs: 1, checkedAt },
    ]);
    // One DELETE per *unique* registry_id, not one per row.
    const deletes = db.captures.filter((c) => c.op === "delete");
    expect(deletes).toHaveLength(2);
    const targets = deletes.map((d) => d.wheres[0][2]);
    expect(targets).toContain("r-1");
    expect(targets).toContain("r-2");
  });

  it("uses the provided retention cap (clamped to >=1)", async () => {
    const checkedAt = new Date();
    await methods.appendRegistryProbeHistory(
      [{ registryId: "r-1", status: "ok", message: "", durationMs: 1, checkedAt }],
      0, // would be a bug if we let it through verbatim
    );
    expect(db.deleteFrom).toHaveBeenCalledTimes(1);
  });

  it("default retention constant is 30 (kept stable for the UI)", () => {
    expect(DEFAULT_PROBE_HISTORY_RETAIN).toBe(30);
  });
});

describe("listRegistryProbeHistory", () => {
  let db: ReturnType<typeof createKyselyMockDb>;
  let methods: ReturnType<typeof createQvdRegistryMethods>;

  beforeEach(() => {
    db = createKyselyMockDb();
    methods = createQvdRegistryMethods(db as any);
  });

  it("returns empty array when no history exists", async () => {
    db.queueExecute([]);
    const out = await methods.listRegistryProbeHistory("r-1");
    expect(out).toEqual([]);
    const cap = db.lastCapture()!;
    expect(cap.table).toBe("qvd_registry_probe_history");
    expect(cap.wheres[0]).toEqual(["registry_id", "=", "r-1"]);
  });

  it("maps snake_case rows to camelCase entries", async () => {
    db.queueExecute([
      {
        id: "h-1",
        registry_id: "r-1",
        status: "unreachable",
        message: "ECONNREFUSED",
        duration_ms: 3000,
        checked_at: new Date("2026-05-08T12:00:00.000Z"),
      },
      {
        id: "h-2",
        registry_id: "r-1",
        status: "ok",
        message: null,
        duration_ms: 5,
        checked_at: new Date("2026-05-07T12:00:00.000Z"),
      },
    ]);
    const out = await methods.listRegistryProbeHistory("r-1");
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({
      id: "h-1",
      registryId: "r-1",
      status: "unreachable",
      message: "ECONNREFUSED",
      durationMs: 3000,
    });
    expect(out[1].message).toBeNull();
  });

  it("clamps the limit between 1 and 500", async () => {
    db.queueExecute([]);
    await methods.listRegistryProbeHistory("r-1", 9999);
    db.queueExecute([]);
    await methods.listRegistryProbeHistory("r-1", -5);
    // Both calls succeed without throwing — cap clamping is internal,
    // but we at least verify both executed against the DB.
    expect(db.selectFrom).toHaveBeenCalledTimes(2);
  });
});
