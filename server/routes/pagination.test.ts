/**
 * Task #251 — unit tests for the shared pagination helpers. Pure functions,
 * no DB, so these run in the default (ungated) suite.
 */
import { describe, it, expect } from "vitest";
import { parsePageParams, parseAuditKeyset, MAX_PAGE_SIZE } from "./pagination";

describe("parsePageParams", () => {
  it("defaults limit when absent; offset defaults to 0", () => {
    expect(parsePageParams({}, { defaultLimit: 50 })).toEqual({ limit: 50, offset: 0 });
  });

  it("parses numeric limit/offset strings (Express query shape)", () => {
    expect(parsePageParams({ limit: "20", offset: "40" }, { defaultLimit: 50 })).toEqual({
      limit: 20,
      offset: 40,
    });
  });

  it("clamps limit to the global MAX_PAGE_SIZE ceiling", () => {
    expect(parsePageParams({ limit: "99999" }, { defaultLimit: 50 }).limit).toBe(MAX_PAGE_SIZE);
  });

  it("clamps limit to a lower per-route maxLimit", () => {
    expect(parsePageParams({ limit: "500" }, { defaultLimit: 20, maxLimit: 50 }).limit).toBe(50);
  });

  it("never lets a per-route maxLimit exceed the global ceiling", () => {
    expect(parsePageParams({ limit: "100000" }, { defaultLimit: 20, maxLimit: 1_000_000 }).limit).toBe(
      MAX_PAGE_SIZE,
    );
  });

  it("treats zero / non-numeric limit as the default, then floors negatives at 1", () => {
    expect(parsePageParams({ limit: "0" }, { defaultLimit: 50 }).limit).toBe(50);
    expect(parsePageParams({ limit: "abc" }, { defaultLimit: 50 }).limit).toBe(50);
    expect(parsePageParams({ limit: "-5" }, { defaultLimit: 50 }).limit).toBe(1);
  });

  it("floors offset at 0 for negative / garbage input", () => {
    expect(parsePageParams({ offset: "-10" }, { defaultLimit: 50 }).offset).toBe(0);
    expect(parsePageParams({ offset: "xyz" }, { defaultLimit: 50 }).offset).toBe(0);
  });

  it("never throws on non-string query values", () => {
    expect(() =>
      parsePageParams({ limit: {}, offset: [] } as unknown as Record<string, unknown>, {
        defaultLimit: 50,
      }),
    ).not.toThrow();
  });
});

describe("parseAuditKeyset", () => {
  it("is inactive unless keyset=1 or keyset=true", () => {
    expect(parseAuditKeyset({}).active).toBe(false);
    expect(parseAuditKeyset({ keyset: "0" }).active).toBe(false);
    expect(parseAuditKeyset({ keyset: "yes" }).active).toBe(false);
    expect(parseAuditKeyset({ keyset: "1" }).active).toBe(true);
    expect(parseAuditKeyset({ keyset: "true" }).active).toBe(true);
  });

  it("is active with no cursor on the first page", () => {
    expect(parseAuditKeyset({ keyset: "1" })).toEqual({ active: true });
  });

  it("parses a well-formed cursor losslessly (ISO round-trips)", () => {
    const iso = "2026-07-01T12:00:00.000Z";
    const r = parseAuditKeyset({ keyset: "1", cursorCreatedAt: iso, cursorId: "abc-123" });
    expect(r.active).toBe(true);
    expect(r.cursor?.beforeId).toBe("abc-123");
    expect(r.cursor?.beforeCreatedAt.toISOString()).toBe(iso);
  });

  it("ignores a malformed cursor (bad date / missing part) → first page, no throw", () => {
    expect(parseAuditKeyset({ keyset: "1", cursorCreatedAt: "not-a-date", cursorId: "x" }).cursor).toBeUndefined();
    expect(parseAuditKeyset({ keyset: "1", cursorCreatedAt: "2026-07-01T00:00:00.000Z" }).cursor).toBeUndefined();
    expect(parseAuditKeyset({ keyset: "1", cursorId: "x" }).cursor).toBeUndefined();
  });
});
