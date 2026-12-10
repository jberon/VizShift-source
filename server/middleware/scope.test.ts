/**
 * Task #77 — ABAC scope predicate tests.
 *
 * Pure-function coverage for `isInScope` — the runtime middleware path
 * is exercised by the routes integration suite. We focus here on the
 * decision matrix because that's the security-critical part: every
 * 403/200 hinges on this single predicate.
 */
import { describe, it, expect } from "vitest";
import { isInScope, type ScopeContext } from "./scope";

const ADMIN: ScopeContext = { role: "admin", departmentAllowlist: null, dataClassAllowlist: null };
const RESTRICTED: ScopeContext = {
  role: "analyst",
  departmentAllowlist: ["cardiology"],
  dataClassAllowlist: ["deidentified"],
};
const UNRESTRICTED_ANALYST: ScopeContext = {
  role: "analyst",
  departmentAllowlist: null,
  dataClassAllowlist: null,
};
const DENY_ALL: ScopeContext = {
  role: "analyst",
  departmentAllowlist: [],
  dataClassAllowlist: [],
};

describe("ABAC isInScope", () => {
  it("admin always passes", () => {
    expect(isInScope(ADMIN, { department: "any", dataClass: "phi" })).toBe(true);
    expect(isInScope(ADMIN, { department: null, dataClass: "phi" })).toBe(true);
  });

  it("matching department + data class passes", () => {
    expect(
      isInScope(RESTRICTED, { department: "cardiology", dataClass: "deidentified" }),
    ).toBe(true);
  });

  it("wrong department fails", () => {
    expect(isInScope(RESTRICTED, { department: "oncology", dataClass: "deidentified" })).toBe(
      false,
    );
  });

  it("wrong data class fails even if department matches", () => {
    expect(isInScope(RESTRICTED, { department: "cardiology", dataClass: "phi" })).toBe(false);
  });

  it("null department on the row falls through (no department restriction applied)", () => {
    // A row with no department is treated as "open"; only the
    // data-class check is enforced. This matches the documented
    // backwards-compat contract for legacy rows.
    expect(isInScope(RESTRICTED, { department: null, dataClass: "deidentified" })).toBe(true);
    expect(isInScope(RESTRICTED, { department: null, dataClass: "phi" })).toBe(false);
  });

  it("unrestricted analyst (null allowlists) passes anything", () => {
    expect(
      isInScope(UNRESTRICTED_ANALYST, { department: "anything", dataClass: "phi" }),
    ).toBe(true);
  });

  it("empty allowlist arrays = explicit deny-all", () => {
    expect(isInScope(DENY_ALL, { department: "cardiology", dataClass: "deidentified" })).toBe(
      false,
    );
    // Even a null department row gets denied because data-class fails.
    expect(isInScope(DENY_ALL, { department: null, dataClass: "deidentified" })).toBe(false);
  });

  it("regression: empty department allowlist denies even a null-department row when dataClassAllowlist is null", () => {
    // Pre-fix bug: dept=[] + dc=null + target.department=null fell
    // through the "row dept is null" check and returned true. Fix
    // makes empty allowlist deny-all on its own axis regardless of
    // the target row.
    const ctx = {
      role: "analyst" as const,
      departmentAllowlist: [] as string[],
      dataClassAllowlist: null,
    };
    expect(isInScope(ctx, { department: null, dataClass: "phi" })).toBe(false);
    expect(isInScope(ctx, { department: "cardiology", dataClass: "phi" })).toBe(false);
  });
});
