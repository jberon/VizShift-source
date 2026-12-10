import { describe, it, expect, beforeEach } from "vitest";
import { vi } from "vitest";
import { createKyselyMockDb, buildSqlMock } from "./__test__/kyselyMock";

vi.mock("kysely", async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import("kysely");
  return buildSqlMock(actual);
});

import { createQvdRegistrySuggestionsMethods } from "./qvdRegistrySuggestions";
import { computeSignature } from "../services/qvdSuggestionMiner";

describe("storage / qvdRegistrySuggestions", () => {
  let db: ReturnType<typeof createKyselyMockDb>;
  let methods: ReturnType<typeof createQvdRegistrySuggestionsMethods>;

  beforeEach(() => {
    db = createKyselyMockDb();
    methods = createQvdRegistrySuggestionsMethods(db as any);
  });

  it("listQvdRegistrySuggestions filters by status", async () => {
    db.queueExecute([
      {
        id: "s1",
        filename_pattern: "Sales.qvd",
        upstream_kind: "sql_server",
        upstream_config: JSON.stringify({ table: "sales" }),
        source_job_id: "job1",
        source_line: 5,
        confidence: "high",
        signature: "deadbeef",
        status: "pending",
        reviewed_by: null,
        reviewed_at: null,
        created_at: new Date(),
      },
    ]);
    const out = await methods.listQvdRegistrySuggestions("pending");
    expect(out).toHaveLength(1);
    expect(out[0].filenamePattern).toBe("Sales.qvd");
    expect(out[0].upstreamConfig.table).toBe("sales");
    expect(db.lastCapture()?.wheres[0]).toEqual(["status", "=", "pending"]);
  });

  it("bulkInsertQvdRegistrySuggestions skips duplicates against existing suggestions", async () => {
    const sig = computeSignature("Sales.qvd", "sql_server", { table: "sales" });
    db.queueExecute([{ signature: sig }]);
    db.queueExecute([]);
    const inserted = await methods.bulkInsertQvdRegistrySuggestions([
      {
        filenamePattern: "Sales.qvd",
        upstreamKind: "sql_server",
        upstreamConfig: { table: "sales" },
        confidence: "high",
        signature: sig,
      },
    ]);
    expect(inserted).toHaveLength(0);
  });

  it("bulkInsertQvdRegistrySuggestions skips duplicates against existing registry rows", async () => {
    const sig = computeSignature("Sales.qvd", "sql_server", { table: "sales" });
    db.queueExecute([]);
    db.queueExecute([
      {
        filename_pattern: "Sales.qvd",
        upstream_kind: "sql_server",
        upstream_config: JSON.stringify({ table: "sales" }),
      },
    ]);
    const inserted = await methods.bulkInsertQvdRegistrySuggestions([
      {
        filenamePattern: "Sales.qvd",
        upstreamKind: "sql_server",
        upstreamConfig: { table: "sales" },
        confidence: "high",
        signature: sig,
      },
    ]);
    expect(inserted).toHaveLength(0);
  });

  it("bulkInsertQvdRegistrySuggestions inserts fresh candidates", async () => {
    const sig = computeSignature("Inventory.qvd", "postgres", { table: "inv" });
    db.queueExecute([]);
    db.queueExecute([]);
    db.queueTakeFirstOrThrow({
      id: "new1",
      filename_pattern: "Inventory.qvd",
      upstream_kind: "postgres",
      upstream_config: JSON.stringify({ table: "inv" }),
      source_job_id: null,
      source_line: null,
      confidence: "high",
      signature: sig,
      status: "pending",
      reviewed_by: null,
      reviewed_at: null,
      created_at: new Date(),
    });
    const inserted = await methods.bulkInsertQvdRegistrySuggestions([
      {
        filenamePattern: "Inventory.qvd",
        upstreamKind: "postgres",
        upstreamConfig: { table: "inv" },
        confidence: "high",
        signature: sig,
      },
    ]);
    expect(inserted).toHaveLength(1);
    expect(inserted[0].id).toBe("new1");
    expect(inserted[0].upstreamConfig.table).toBe("inv");
  });

  it("markQvdRegistrySuggestion returns the marked row", async () => {
    db.queueTakeFirst({
      id: "s1",
      filename_pattern: "Sales.qvd",
      upstream_kind: "sql_server",
      upstream_config: JSON.stringify({ table: "sales" }),
      source_job_id: null,
      source_line: null,
      confidence: "high",
      signature: "deadbeef",
      status: "accepted",
      reviewed_by: "alice",
      reviewed_at: new Date(),
      created_at: new Date(),
    });
    const out = await methods.markQvdRegistrySuggestion("s1", "accepted", "alice");
    expect(out?.status).toBe("accepted");
    expect(out?.reviewedBy).toBe("alice");
  });

  it("markQvdRegistrySuggestion returns undefined when no pending row", async () => {
    const out = await methods.markQvdRegistrySuggestion("missing", "dismissed", null);
    expect(out).toBeUndefined();
  });

  it("acceptQvdRegistrySuggestion runs select+mark+insert in one transaction and returns both", async () => {
    // Step 1: SELECT current pending suggestion.
    db.queueTakeFirst({
      id: "s1",
      filename_pattern: "Sales.qvd",
      upstream_kind: "sql_server",
      upstream_config: JSON.stringify({ database: "edw", table: "sales" }),
      source_job_id: null,
      source_line: null,
      confidence: "high",
      signature: "sig",
      status: "pending",
      reviewed_by: null,
      reviewed_at: null,
      created_at: new Date(),
    });
    // Step 2: signature dedup pre-check (no existing matching registry row).
    db.queueExecute([]);
    // Step 3: UPDATE marks suggestion accepted.
    db.queueTakeFirst({
      id: "s1",
      filename_pattern: "Sales.qvd",
      upstream_kind: "sql_server",
      upstream_config: JSON.stringify({ database: "edw", table: "sales" }),
      source_job_id: null,
      source_line: null,
      confidence: "high",
      signature: "sig",
      status: "accepted",
      reviewed_by: "alice",
      reviewed_at: new Date(),
      created_at: new Date(),
    });
    // Step 4: INSERT registry row.
    db.queueTakeFirstOrThrow({ id: "reg-1" });
    const out = await methods.acceptQvdRegistrySuggestion({
      suggestionId: "s1",
      payload: {
        filenamePattern: "Sales.qvd",
        upstreamKind: "sql_server",
        upstreamConfig: { database: "edw", table: "sales" },
      },
      reviewedBy: "alice",
    });
    expect(out).not.toBeNull();
    expect(out?.entryId).toBe("reg-1");
    expect(out?.suggestion.status).toBe("accepted");
  });

  it("acceptQvdRegistrySuggestion returns patternConflict and leaves suggestion PENDING when filename_pattern collides with a different upstream", async () => {
    // Step 1: SELECT current pending suggestion.
    db.queueTakeFirst({
      id: "s1",
      filename_pattern: "Sales.qvd",
      upstream_kind: "sql_server",
      upstream_config: JSON.stringify({ database: "edw", table: "sales" }),
      source_job_id: null,
      source_line: null,
      confidence: "high",
      signature: "new-sig",
      status: "pending",
      reviewed_by: null,
      reviewed_at: null,
      created_at: new Date(),
    });
    // Step 2: registry SELECT — same pattern, DIFFERENT upstream config.
    db.queueExecute([
      {
        id: "reg-existing",
        filename_pattern: "Sales.qvd",
        upstream_kind: "postgres",
        upstream_config: JSON.stringify({ database: "warehouse", table: "sales_v2" }),
      },
    ]);
    const out = await methods.acceptQvdRegistrySuggestion({
      suggestionId: "s1",
      payload: {
        filenamePattern: "Sales.qvd",
        upstreamKind: "sql_server",
        upstreamConfig: { database: "edw", table: "sales" },
      },
      reviewedBy: "alice",
    });
    expect(out).not.toBeNull();
    expect(out?.patternConflict).toBe(true);
    expect(out?.entryId).toBe("reg-existing");
    // Suggestion must remain PENDING — admin needs to be able to revisit
    // after editing the existing mapping.
    expect(out?.suggestion.status).toBe("pending");
  });

  it("acceptQvdRegistrySuggestion returns null when the suggestion is no longer pending", async () => {
    db.queueTakeFirst(undefined);
    const out = await methods.acceptQvdRegistrySuggestion({
      suggestionId: "s1",
      payload: {
        filenamePattern: "Sales.qvd",
        upstreamKind: "sql_server",
        upstreamConfig: { database: "edw", table: "sales" },
      },
      reviewedBy: "alice",
    });
    expect(out).toBeNull();
  });

  // ─── Task #417: composite identity (dir/fingerprint pins) ─────────────

  it("bulkInsert upgrades a PENDING dirless row in place when the same intent re-mines WITH a dir", async () => {
    const cfg = { database: "edw", table: "sales" };
    const legacySig = computeSignature("Sales.qvd", "sql_server", cfg);
    const compositeSig = computeSignature("Sales.qvd", "sql_server", cfg, "lib://store/out");
    // Step 1: existing suggestion signatures (the legacy row's sig).
    db.queueExecute([{ signature: legacySig }]);
    // Step 2: registry rows (none).
    db.queueExecute([]);
    // Step 3: legacy PENDING rows matching the dirless signature.
    db.queueExecute([
      {
        id: "s-legacy",
        filename_pattern: "Sales.qvd",
        upstream_kind: "sql_server",
        upstream_config: JSON.stringify(cfg),
        source_dir_path: null,
        source_job_id: null,
        source_line: null,
        confidence: "high",
        signature: legacySig,
        status: "pending",
        reviewed_by: null,
        reviewed_at: null,
        created_at: new Date(),
      },
    ]);
    // Step 4: UPDATE stamps dir + composite signature onto the same row.
    db.queueTakeFirst({
      id: "s-legacy",
      filename_pattern: "Sales.qvd",
      upstream_kind: "sql_server",
      upstream_config: JSON.stringify(cfg),
      source_dir_path: "lib://store/out",
      source_job_id: null,
      source_line: null,
      confidence: "high",
      signature: compositeSig,
      status: "pending",
      reviewed_by: null,
      reviewed_at: null,
      created_at: new Date(),
    });
    const out = await methods.bulkInsertQvdRegistrySuggestions([
      {
        filenamePattern: "Sales.qvd",
        upstreamKind: "sql_server",
        upstreamConfig: cfg,
        sourceDirPath: "lib://store/out",
        confidence: "high",
        signature: compositeSig,
      },
    ]);
    // Upgraded in place — NOT inserted as a near-duplicate.
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe("s-legacy");
    expect(out[0].sourceDirPath).toBe("lib://store/out");
    const update = db.captures.find(
      (c) => c.op === "update" && c.table === "qvd_registry_suggestions",
    );
    expect(update?.set).toMatchObject({
      source_dir_path: "lib://store/out",
      signature: compositeSig,
    });
    expect(
      db.captures.some((c) => c.op === "insert" && c.table === "qvd_registry_suggestions"),
    ).toBe(false);
  });

  it("bulkInsert dedups a dir-carrying candidate against the PINNED registry row it duplicates", async () => {
    const cfg = { database: "edw", table: "sales" };
    const compositeSig = computeSignature("Sales.qvd", "sql_server", cfg, "lib://store/out");
    // Step 1: no existing suggestions.
    db.queueExecute([]);
    // Step 2: registry already holds the pinned equivalent.
    db.queueExecute([
      {
        filename_pattern: "Sales.qvd",
        upstream_kind: "sql_server",
        upstream_config: JSON.stringify(cfg),
        source_dir_path: "lib://store/out",
      },
    ]);
    const out = await methods.bulkInsertQvdRegistrySuggestions([
      {
        filenamePattern: "Sales.qvd",
        upstreamKind: "sql_server",
        upstreamConfig: cfg,
        sourceDirPath: "lib://store/out",
        confidence: "high",
        signature: compositeSig,
      },
    ]);
    expect(out).toHaveLength(0);
  });

  it("accept does NOT conflict when the same pattern carries a DIFFERENT dir pin — coexistence is the point", async () => {
    const pending = {
      id: "s1",
      filename_pattern: "Sales.qvd",
      upstream_kind: "sql_server",
      upstream_config: JSON.stringify({ database: "edw", table: "sales" }),
      source_dir_path: "finance/out",
      source_job_id: null,
      source_line: null,
      confidence: "high",
      signature: "sig-fin",
      status: "pending",
      reviewed_by: null,
      reviewed_at: null,
      created_at: new Date(),
    };
    db.queueTakeFirst(pending); // Step 1: still pending.
    // Step 2: registry holds the SAME pattern pinned to a DIFFERENT dir.
    db.queueExecute([
      {
        id: "reg-mkt",
        filename_pattern: "Sales.qvd",
        upstream_kind: "postgres",
        upstream_config: JSON.stringify({ database: "wh", table: "sales_v2" }),
        source_dir_path: "marketing/out",
        content_sha256: null,
      },
    ]);
    db.queueTakeFirst({ ...pending, status: "accepted", reviewed_by: "alice" }); // Step 3: mark accepted.
    db.queueTakeFirstOrThrow({ id: "reg-fin" }); // Step 4: insert new pinned row.
    const out = await methods.acceptQvdRegistrySuggestion({
      suggestionId: "s1",
      payload: {
        filenamePattern: "Sales.qvd",
        upstreamKind: "sql_server",
        upstreamConfig: { database: "edw", table: "sales" },
        sourceDirPath: "finance/out",
      },
      reviewedBy: "alice",
    });
    expect(out?.patternConflict).toBeUndefined();
    expect(out?.entryId).toBe("reg-fin");
    const insert = db.captures.find(
      (c) => c.op === "insert" && c.table === "qvd_source_registry",
    );
    expect(insert?.values).toMatchObject({ source_dir_path: "finance/out" });
  });

  it("accept is idempotent ONLY when the fingerprint pin matches too — same sig + same hash → alreadyExisted", async () => {
    const HASH = "a".repeat(64);
    db.queueTakeFirst({
      id: "s1",
      filename_pattern: "Sales.qvd",
      upstream_kind: "sql_server",
      upstream_config: JSON.stringify({ database: "edw", table: "sales" }),
      source_dir_path: "finance/out",
      source_job_id: null,
      source_line: null,
      confidence: "high",
      signature: "sig-x",
      status: "pending",
      reviewed_by: null,
      reviewed_at: null,
      created_at: new Date(),
    });
    // Existing registry row: SAME signature identity AND same hash pin.
    db.queueExecute([
      {
        id: "reg-existing",
        filename_pattern: "Sales.qvd",
        upstream_kind: "sql_server",
        upstream_config: JSON.stringify({ database: "edw", table: "sales" }),
        source_dir_path: "finance/out",
        content_sha256: HASH,
      },
    ]);
    // Mark-accepted UPDATE.
    db.queueTakeFirst({
      id: "s1",
      filename_pattern: "Sales.qvd",
      upstream_kind: "sql_server",
      upstream_config: JSON.stringify({ database: "edw", table: "sales" }),
      source_dir_path: "finance/out",
      source_job_id: null,
      source_line: null,
      confidence: "high",
      signature: "sig-x",
      status: "accepted",
      reviewed_by: "alice",
      reviewed_at: new Date(),
      created_at: new Date(),
    });
    const out = await methods.acceptQvdRegistrySuggestion({
      suggestionId: "s1",
      payload: {
        filenamePattern: "Sales.qvd",
        upstreamKind: "sql_server",
        upstreamConfig: { database: "edw", table: "sales" },
        sourceDirPath: "Finance\\Out\\",
        contentSha256: HASH.toUpperCase(),
      },
      reviewedBy: "alice",
    });
    expect(out?.alreadyExisted).toBe(true);
    expect(out?.entryId).toBe("reg-existing");
    const insert = db.captures.find(
      (c) => c.op === "insert" && c.table === "qvd_source_registry",
    );
    expect(insert).toBeUndefined();
  });

  it("accept with same signature but a DIFFERENT hash pin creates a new canonical-pinned row (never silently drops the pin)", async () => {
    const HASH = "b".repeat(64);
    const pending = {
      id: "s1",
      filename_pattern: "Sales.qvd",
      upstream_kind: "sql_server",
      upstream_config: JSON.stringify({ database: "edw", table: "sales" }),
      source_dir_path: "finance/out",
      source_job_id: null,
      source_line: null,
      confidence: "high",
      signature: "sig-x",
      status: "pending",
      reviewed_by: null,
      reviewed_at: null,
      created_at: new Date(),
    };
    db.queueTakeFirst(pending);
    // Existing row matches the SIGNATURE (pattern/kind/config/dir) but has
    // NO hash pin — the admin's hash-pinned accept is a distinct identity.
    db.queueExecute([
      {
        id: "reg-existing",
        filename_pattern: "Sales.qvd",
        upstream_kind: "sql_server",
        upstream_config: JSON.stringify({ database: "edw", table: "sales" }),
        source_dir_path: "finance/out",
        content_sha256: null,
      },
    ]);
    db.queueTakeFirst({ ...pending, status: "accepted", reviewed_by: "alice" });
    db.queueTakeFirstOrThrow({ id: "reg-hashpinned" });
    const out = await methods.acceptQvdRegistrySuggestion({
      suggestionId: "s1",
      payload: {
        filenamePattern: "Sales.qvd",
        upstreamKind: "sql_server",
        upstreamConfig: { database: "edw", table: "sales" },
        sourceDirPath: "Finance\\Out\\",
        contentSha256: HASH.toUpperCase(),
      },
      reviewedBy: "alice",
    });
    expect(out?.alreadyExisted).toBeUndefined();
    expect(out?.patternConflict).toBeUndefined();
    expect(out?.entryId).toBe("reg-hashpinned");
    // Insert stored CANONICAL pins: normalized dir, lowercased hash.
    const insert = db.captures.find(
      (c) => c.op === "insert" && c.table === "qvd_source_registry",
    );
    expect(insert?.values).toMatchObject({
      source_dir_path: "finance/out",
      content_sha256: HASH,
    });
  });

  it("accept DOES conflict when pattern AND dir pin both match an existing row with a different upstream", async () => {
    db.queueTakeFirst({
      id: "s1",
      filename_pattern: "Sales.qvd",
      upstream_kind: "sql_server",
      upstream_config: JSON.stringify({ database: "edw", table: "sales" }),
      source_dir_path: "Finance\\Out",
      source_job_id: null,
      source_line: null,
      confidence: "high",
      signature: "sig-a",
      status: "pending",
      reviewed_by: null,
      reviewed_at: null,
      created_at: new Date(),
    });
    // Same pattern + same dir (different spelling — normalization must
    // still see it as the same pin) + different upstream.
    db.queueExecute([
      {
        id: "reg-existing",
        filename_pattern: "Sales.qvd",
        upstream_kind: "postgres",
        upstream_config: JSON.stringify({ database: "wh", table: "sales_v2" }),
        source_dir_path: "finance/out/",
        content_sha256: null,
      },
    ]);
    const out = await methods.acceptQvdRegistrySuggestion({
      suggestionId: "s1",
      payload: {
        filenamePattern: "Sales.qvd",
        upstreamKind: "sql_server",
        upstreamConfig: { database: "edw", table: "sales" },
        sourceDirPath: "Finance\\Out",
      },
      reviewedBy: "alice",
    });
    expect(out?.patternConflict).toBe(true);
    expect(out?.entryId).toBe("reg-existing");
    expect(out?.suggestion.status).toBe("pending");
  });
});
