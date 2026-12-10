import { describe, it, expect } from "vitest";
import {
  BulkImportRowError,
  extractSqlNumber,
  reasonForSqlNumber,
  toBulkImportRowError,
} from "./bulkImportError";

describe("bulkImportError", () => {
  describe("extractSqlNumber", () => {
    it("reads .number from a tedious-style RequestError", () => {
      const e: any = new Error("boom");
      e.number = 2627;
      expect(extractSqlNumber(e)).toBe(2627);
    });

    it("falls through to .cause.number", () => {
      const inner: any = new Error("boom");
      inner.number = 547;
      const outer: any = new Error("wrapped");
      outer.cause = inner;
      expect(extractSqlNumber(outer)).toBe(547);
    });

    it("falls through to .originalError.number (mssql wrapper shape)", () => {
      const inner: any = new Error("boom");
      inner.number = 8152;
      const outer: any = new Error("wrapped");
      outer.originalError = inner;
      expect(extractSqlNumber(outer)).toBe(8152);
    });

    it("parses 'Msg <n>' out of a SQL Server message string", () => {
      const e = new Error("String or binary data would be truncated. Msg 8152, Level 16.");
      expect(extractSqlNumber(e)).toBe(8152);
    });

    it("parses 'Error <n>' out of a message string", () => {
      const e = new Error("Violation of UNIQUE KEY constraint. Error 2627.");
      expect(extractSqlNumber(e)).toBe(2627);
    });

    it("returns null when no number is recoverable", () => {
      expect(extractSqlNumber(new Error("just a plain error"))).toBeNull();
      expect(extractSqlNumber("string error")).toBeNull();
      expect(extractSqlNumber(null)).toBeNull();
    });
  });

  describe("reasonForSqlNumber", () => {
    it.each([
      [2627, /duplicate/i],
      [2601, /duplicate/i],
      [547, /foreign-key|check/i],
      [515, /required.*null/i],
      [8152, /too long/i],
      [2628, /too long/i],
      [245, /conversion/i],
    ])("maps %s to a friendly reason", (n, re) => {
      expect(reasonForSqlNumber(n)).toMatch(re);
    });

    it("uses a fixed generic reason for unknown or absent numbers", () => {
      expect(reasonForSqlNumber(99999)).toBe("Database rejected the row");
      expect(reasonForSqlNumber(null)).toBe("Database rejected the row");
    });
  });

  describe("toBulkImportRowError", () => {
    it("wraps an unknown error with row attribution and a parsed reason", () => {
      const original: any = new Error("dup key");
      original.number = 2627;
      const wrapped = toBulkImportRowError(original, {
        rowNumber: 5,
        phase: "create",
        pattern: "Sales_*.qvd",
      });
      expect(wrapped).toBeInstanceOf(BulkImportRowError);
      expect(wrapped.details.rowNumber).toBe(5);
      expect(wrapped.details.phase).toBe("create");
      expect(wrapped.details.pattern).toBe("Sales_*.qvd");
      expect(wrapped.details.sqlNumber).toBe(2627);
      expect(wrapped.details.reason).toMatch(/duplicate/i);
      expect(wrapped.details).not.toHaveProperty("sqlMessage");
      expect(wrapped.cause).toBe(original);
      expect(wrapped.message).toContain("row 5");
      expect(wrapped.message).toContain("Sales_*.qvd");
    });

    it("does not double-wrap an already-wrapped error", () => {
      const inner = new BulkImportRowError(
        {
          rowNumber: 1,
          phase: "update",
          pattern: "x.qvd",
          reason: "boom",
          sqlNumber: 547,
        },
        new Error("orig"),
      );
      const wrapped = toBulkImportRowError(inner, {
        rowNumber: 99,
        phase: "create",
        pattern: "other.qvd",
      });
      expect(wrapped).toBe(inner);
      expect(wrapped.details.rowNumber).toBe(1);
    });
  });
});
