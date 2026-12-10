import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from "vitest";
import { __resetDbProviderCacheForTests } from "./provider";
import {
  isMssql,
  isSqlite,
  takeTop,
  pageOffsetLimit,
  executeTriggerSafeReturningOne,
  returnAll,
  returnInsertedId,
  sqlNowUtc,
  sqlUtcMinutesAgo,
  sqlYearOf,
  sqlMonthOf,
} from "./sqlCompat";

/** Branch-selection contract of every compat helper under both providers.
 *  SQL rendering itself is covered by the sqlite integration suite and the
 *  Docker-gated MSSQL suites — here we assert the right builder method is
 *  chosen, which is exactly the class of bug (TOP vs LIMIT, OUTPUT vs
 *  RETURNING) that tsc and mocked storage tests cannot see. */
function setProvider(p: "mssql" | "sqlite") {
  process.env.DB_PROVIDER = p;
  __resetDbProviderCacheForTests();
}

afterEach(() => {
  setProvider("mssql"); // restore the suite-wide pin from test-setup
});
afterAll(() => {
  setProvider("mssql");
});

describe("provider predicates", () => {
  it("isMssql/isSqlite track the resolved provider", () => {
    setProvider("mssql");
    expect(isMssql()).toBe(true);
    expect(isSqlite()).toBe(false);
    setProvider("sqlite");
    expect(isMssql()).toBe(false);
    expect(isSqlite()).toBe(true);
  });
});

describe("takeTop", () => {
  it("uses .top(n) on MSSQL", () => {
    setProvider("mssql");
    const qb: any = { top: vi.fn(() => "TOPPED"), limit: vi.fn() };
    expect(takeTop(qb, 5)).toBe("TOPPED");
    expect(qb.top).toHaveBeenCalledWith(5);
    expect(qb.limit).not.toHaveBeenCalled();
  });
  it("uses .limit(n) on SQLite", () => {
    setProvider("sqlite");
    const qb: any = { top: vi.fn(), limit: vi.fn(() => "LIMITED") };
    expect(takeTop(qb, 5)).toBe("LIMITED");
    expect(qb.limit).toHaveBeenCalledWith(5);
    expect(qb.top).not.toHaveBeenCalled();
  });
});

describe("pageOffsetLimit", () => {
  it("uses OFFSET..FETCH on MSSQL", () => {
    setProvider("mssql");
    const after = { fetch: vi.fn(() => "PAGED") };
    const qb: any = { offset: vi.fn(() => after), limit: vi.fn() };
    expect(pageOffsetLimit(qb, 10, 20)).toBe("PAGED");
    expect(qb.offset).toHaveBeenCalledWith(10);
    expect(after.fetch).toHaveBeenCalledWith(20);
  });
  it("uses LIMIT..OFFSET on SQLite", () => {
    setProvider("sqlite");
    const after = { offset: vi.fn(() => "PAGED") };
    const qb: any = { limit: vi.fn(() => after), offset: vi.fn() };
    expect(pageOffsetLimit(qb, 10, 20)).toBe("PAGED");
    expect(qb.limit).toHaveBeenCalledWith(20);
    expect(after.offset).toHaveBeenCalledWith(10);
  });
});

describe("executeTriggerSafeReturningOne", () => {
  it("executes without OUTPUT then selects by id on MSSQL", async () => {
    setProvider("mssql");
    const row = { id: "job-1" };
    const executeTakeFirst = vi.fn(async () => ({ numUpdatedRows: 1n }));
    const selectTakeFirst = vi.fn(async () => row);
    const where = vi.fn(() => ({ executeTakeFirst: selectTakeFirst }));
    const selectAll = vi.fn(() => ({ where }));
    const executor: any = { selectFrom: vi.fn(() => ({ selectAll })) };
    const query: any = { executeTakeFirst, returningAll: vi.fn() };
    await expect(
      executeTriggerSafeReturningOne(executor, "conversion_jobs", "job-1", query),
    ).resolves.toBe(row);
    expect(query.returningAll).not.toHaveBeenCalled();
    expect(where).toHaveBeenCalledWith("id", "=", "job-1");
  });

  it("uses RETURNING on SQLite", async () => {
    setProvider("sqlite");
    const row = { id: "job-1" };
    const executeTakeFirst = vi.fn(async () => row);
    const returned = { executeTakeFirst };
    const query: any = {
      executeTakeFirst: vi.fn(),
      returningAll: vi.fn(() => returned),
    };
    await expect(
      executeTriggerSafeReturningOne({}, "conversion_jobs", "job-1", query),
    ).resolves.toBe(row);
    expect(query.returningAll).toHaveBeenCalledTimes(1);
    expect(query.executeTakeFirst).not.toHaveBeenCalled();
  });
});

describe("returnAll / returnInsertedId", () => {
  const protectedTables = [
    "conversion_jobs",
    "pbix_postprocess_jobs",
    "visual_fidelity_jobs",
    "visual_baselines",
    "visual_fidelity_pages",
  ];
  const protectedBuilder = (table: string): any => ({
    toOperationNode: () => ({
      kind: "UpdateQueryNode",
      table: {
        kind: "TableNode",
        table: {
          kind: "SchemableIdentifierNode",
          identifier: { kind: "IdentifierNode", name: table },
        },
      },
    }),
    outputAll: vi.fn(),
    output: vi.fn(),
  });

  it.each(protectedTables)("refuses returnAll for protected MSSQL table %s", (table) => {
    setProvider("mssql");
    expect(() => returnAll(protectedBuilder(table))).toThrow(/Bare MSSQL OUTPUT is forbidden/);
  });

  it.each(protectedTables)("refuses returnInsertedId for protected MSSQL table %s", (table) => {
    setProvider("mssql");
    expect(() => returnInsertedId(protectedBuilder(table))).toThrow(/Bare MSSQL OUTPUT is forbidden/);
  });

  it("keeps MSSQL OUTPUT available for an unrelated operation-node target", () => {
    setProvider("mssql");
    const qb: any = protectedBuilder("audit_logs");
    qb.outputAll.mockReturnValue("UNRELATED");
    expect(returnAll(qb)).toBe("UNRELATED");
  });

  it("returnAll → OUTPUT inserted.* on MSSQL", () => {
    setProvider("mssql");
    const qb: any = { outputAll: vi.fn(() => "OUT"), returningAll: vi.fn() };
    expect(returnAll(qb)).toBe("OUT");
    expect(qb.outputAll).toHaveBeenCalledWith("inserted");
    expect(qb.returningAll).not.toHaveBeenCalled();
  });
  it("returnAll → RETURNING * on SQLite", () => {
    setProvider("sqlite");
    const qb: any = { outputAll: vi.fn(), returningAll: vi.fn(() => "RET") };
    expect(returnAll(qb)).toBe("RET");
    expect(qb.returningAll).toHaveBeenCalledTimes(1);
    expect(qb.outputAll).not.toHaveBeenCalled();
  });
  it("returnInsertedId → OUTPUT inserted.id / RETURNING id", () => {
    setProvider("mssql");
    const m: any = { output: vi.fn(() => "OUT-ID"), returning: vi.fn() };
    expect(returnInsertedId(m)).toBe("OUT-ID");
    expect(m.output).toHaveBeenCalledWith(["inserted.id"]);
    setProvider("sqlite");
    const s: any = { output: vi.fn(), returning: vi.fn(() => "RET-ID") };
    expect(returnInsertedId(s)).toBe("RET-ID");
    expect(s.returning).toHaveBeenCalledWith(["id"]);
  });
});

describe("raw time/date helpers", () => {
  it.each(["mssql", "sqlite"] as const)("build without throwing under %s", (p) => {
    setProvider(p);
    expect(sqlNowUtc()).toBeTruthy();
    expect(sqlUtcMinutesAgo(30)).toBeTruthy();
    expect(sqlYearOf("audit_logs.created_at")).toBeTruthy();
    expect(sqlMonthOf("audit_logs.created_at")).toBeTruthy();
  });
});
