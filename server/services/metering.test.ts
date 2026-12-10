/**
 * Unit tests for the metering core — Task #136.
 *
 * Covers the pure helpers that don't require a DB. The full
 * Kysely-shape integration test suite for recordMeteringEvent /
 * getOrgUsage / quotas is deferred to the operator's MSSQL container
 * (same posture as `server/storage/admin.test.ts`).
 */
import { describe, it, expect } from "vitest";
import {
  normalizeOrgId,
  periodYm,
  lastNPeriods,
  UNASSIGNED_ORG_ID,
  METERING_EVENT_KINDS,
} from "./metering";

describe("metering helpers", () => {
  describe("normalizeOrgId", () => {
    it("returns the sentinel for null/undefined/empty", () => {
      expect(normalizeOrgId(null)).toBe(UNASSIGNED_ORG_ID);
      expect(normalizeOrgId(undefined)).toBe(UNASSIGNED_ORG_ID);
      expect(normalizeOrgId("")).toBe(UNASSIGNED_ORG_ID);
      expect(normalizeOrgId("   ")).toBe(UNASSIGNED_ORG_ID);
    });

    it("trims and caps at 255 chars", () => {
      expect(normalizeOrgId("  Cardiology  ")).toBe("Cardiology");
      expect(normalizeOrgId("x".repeat(300))).toHaveLength(255);
    });
  });

  describe("periodYm", () => {
    it("formats YYYY-MM in UTC", () => {
      expect(periodYm(new Date(Date.UTC(2026, 4, 10, 23, 59)))).toBe("2026-05");
      expect(periodYm(new Date(Date.UTC(2026, 0, 1, 0, 0)))).toBe("2026-01");
      expect(periodYm(new Date(Date.UTC(2026, 11, 31)))).toBe("2026-12");
    });
  });

  describe("lastNPeriods", () => {
    it("returns oldest-first 'YYYY-MM' strings", () => {
      const out = lastNPeriods(3, new Date(Date.UTC(2026, 4, 15))); // May 2026
      expect(out).toEqual(["2026-03", "2026-04", "2026-05"]);
    });

    it("crosses year boundary correctly", () => {
      const out = lastNPeriods(3, new Date(Date.UTC(2026, 1, 15))); // Feb 2026
      expect(out).toEqual(["2025-12", "2026-01", "2026-02"]);
    });

    it("respects n=1", () => {
      expect(lastNPeriods(1, new Date(Date.UTC(2026, 4, 10)))).toEqual(["2026-05"]);
    });
  });

  describe("METERING_EVENT_KINDS", () => {
    it("contains exactly the six chokepoint kinds (frozen contract)", () => {
      expect([...METERING_EVENT_KINDS].sort()).toEqual(
        [
          "ai_tokens_in",
          "ai_tokens_out",
          "ai_request",
          "conversion_minutes",
          "storage_bytes_written",
          "sidecar_minutes",
        ].sort(),
      );
    });
  });
});
