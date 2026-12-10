import { describe, it, expect, beforeEach, vi } from "vitest";
import { createKyselyMockDb } from "./__test__/kyselyMock";

vi.mock("kysely", async (importOriginal) => importOriginal());

import { createQvdRegistryMethods } from "./qvdRegistry";
import { BulkImportRowError } from "../services/bulkImportError";
import type { InsertQvdRegistryEntry } from "@shared/schema";

describe("bulkUpsertQvdRegistry", () => {
  let db: ReturnType<typeof createKyselyMockDb>;
  let methods: ReturnType<typeof createQvdRegistryMethods>;

  beforeEach(() => {
    db = createKyselyMockDb();
    methods = createQvdRegistryMethods(db as any);
  });

  it("returns zero counts and skips DB calls when both arrays are empty", async () => {
    const result = await methods.bulkUpsertQvdRegistry({ create: [], update: [] });
    expect(result).toEqual({ created: 0, updated: 0 });
    expect(db.insertInto).not.toHaveBeenCalled();
    expect(db.updateTable).not.toHaveBeenCalled();
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it("inserts every create row and counts each one inside one transaction", async () => {
    const create: InsertQvdRegistryEntry[] = [
      {
        filenamePattern: "a.qvd",
        upstreamKind: "sql_server",
        upstreamConfig: { server: "s", database: "d", table: "t" },
        notes: null,
      },
      {
        filenamePattern: "b.qvd",
        upstreamKind: "csv",
        upstreamConfig: { filePath: "/x.csv" },
        notes: "two",
      },
    ];
    const result = await methods.bulkUpsertQvdRegistry({
      create,
      update: [],
      createdBy: "alice",
    });
    expect(result).toEqual({ created: 2, updated: 0 });
    expect(db.transaction).toHaveBeenCalledTimes(1);
    const insertCaps = db.captures.filter((c) => c.op === "insert");
    expect(insertCaps).toHaveLength(2);
    expect((insertCaps[0].values as any).filename_pattern).toBe("a.qvd");
    expect((insertCaps[0].values as any).created_by).toBe("alice");
    expect((insertCaps[1].values as any).upstream_kind).toBe("csv");
    // upstream_config is JSON-encoded.
    expect(JSON.parse((insertCaps[1].values as any).upstream_config)).toEqual({
      filePath: "/x.csv",
    });
  });

  it("updates rows and only counts ones that actually matched", async () => {
    db.queueTakeFirst({ numUpdatedRows: 1n });
    db.queueTakeFirst({ numUpdatedRows: 0n });
    const result = await methods.bulkUpsertQvdRegistry({
      create: [],
      update: [
        {
          id: "id-1",
          payload: {
            filenamePattern: "x.qvd",
            upstreamKind: "sql_server",
            upstreamConfig: { server: "s", database: "d", table: "t" },
          },
        },
        {
          id: "id-missing",
          payload: { notes: "noop" },
        },
      ],
    });
    expect(result).toEqual({ created: 0, updated: 1 });
    const updateCaps = db.captures.filter((c) => c.op === "update");
    expect(updateCaps).toHaveLength(2);
    expect((updateCaps[0].set as any).filename_pattern).toBe("x.qvd");
    expect((updateCaps[0].set as any).updated_at).toBeInstanceOf(Date);
  });

  it("propagates errors so the transaction wrapper rolls back", async () => {
    // First insert throws — the transaction layer would roll back. We
    // simulate the throw at execute time via the chain mock.
    const realInsertInto = db.insertInto;
    db.insertInto = vi.fn((t: string) => {
      const chain = realInsertInto(t);
      chain.execute = vi.fn(async () => {
        throw new Error("FK violation");
      });
      return chain;
    }) as any;
    await expect(
      methods.bulkUpsertQvdRegistry({
        create: [
          {
            filenamePattern: "boom.qvd",
            upstreamKind: "sql_server",
            upstreamConfig: { server: "s", database: "d", table: "t" },
          },
        ],
        update: [],
      }),
    ).rejects.toBeInstanceOf(BulkImportRowError);
  });

  it("attributes a SQL Server unique-violation back to the offending row + pattern", async () => {
    // Simulate two creates: row 2 succeeds, row 3 hits a UNIQUE
    // constraint violation (SQL Server error 2627). The thrown
    // BulkImportRowError should carry rowNumber=3, the pattern, the
    // friendly reason, and the original SQL number.
    let callCount = 0;
    const realInsertInto = db.insertInto;
    db.insertInto = vi.fn((t: string) => {
      const chain = realInsertInto(t);
      chain.execute = vi.fn(async () => {
        callCount++;
        if (callCount === 2) {
          const err: any = new Error(
            "Violation of UNIQUE KEY constraint 'ux_qsr_pattern'. Cannot insert duplicate key in object 'qvd_source_registry'.",
          );
          err.number = 2627;
          throw err;
        }
        return undefined;
      });
      return chain;
    }) as any;
    let caught: BulkImportRowError | null = null;
    try {
      await methods.bulkUpsertQvdRegistry({
        create: [
          {
            rowNumber: 2,
            filenamePattern: "ok.qvd",
            upstreamKind: "csv",
            upstreamConfig: { filePath: "/x.csv" },
          },
          {
            rowNumber: 3,
            filenamePattern: "dup.qvd",
            upstreamKind: "csv",
            upstreamConfig: { filePath: "/y.csv" },
          },
        ],
        update: [],
      });
    } catch (e) {
      caught = e as BulkImportRowError;
    }
    expect(caught).toBeInstanceOf(BulkImportRowError);
    expect(caught!.details.rowNumber).toBe(3);
    expect(caught!.details.phase).toBe("create");
    expect(caught!.details.pattern).toBe("dup.qvd");
    expect(caught!.details.sqlNumber).toBe(2627);
    expect(caught!.details.reason).toMatch(/duplicate/i);
    expect(caught!.message).toMatch(/row 3/);
    expect(caught!.message).toMatch(/dup\.qvd/);
  });

  it("attributes update-phase failures to the right row number", async () => {
    const realUpdateTable = db.updateTable;
    db.updateTable = vi.fn((t: string) => {
      const chain = realUpdateTable(t);
      chain.executeTakeFirst = vi.fn(async () => {
        const err: any = new Error(
          "String or binary data would be truncated. Msg 8152.",
        );
        throw err;
      });
      return chain;
    }) as any;
    await expect(
      methods.bulkUpsertQvdRegistry({
        create: [],
        update: [
          {
            id: "id-1",
            rowNumber: 7,
            payload: {
              filenamePattern: "wide.qvd",
              upstreamKind: "sql_server",
              upstreamConfig: { server: "s", database: "d", table: "t" },
            },
          },
        ],
      }),
    ).rejects.toMatchObject({
      name: "BulkImportRowError",
      details: {
        rowNumber: 7,
        phase: "update",
        pattern: "wide.qvd",
        sqlNumber: 8152,
        reason: expect.stringMatching(/too long/i),
      },
    });
  });
});

describe("deleteQvdRegistryEntry affected-row evidence", () => {
  it("returns true only for an executing mock result with deleted rows", async () => {
    const db = createKyselyMockDb();
    const methods = createQvdRegistryMethods(db as any);
    db.queueExecute([{ numDeletedRows: 1n }]);
    expect(await methods.deleteQvdRegistryEntry("present")).toBe(true);

    db.queueExecute([{ numDeletedRows: 0n }]);
    expect(await methods.deleteQvdRegistryEntry("lost-race")).toBe(false);
  });

  it("does not fabricate success from an absent execute result", async () => {
    const db = createKyselyMockDb();
    const methods = createQvdRegistryMethods(db as any);
    expect(await methods.deleteQvdRegistryEntry("missing")).toBe(false);
  });
});
