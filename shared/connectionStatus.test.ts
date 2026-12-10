import { describe, it, expect } from "vitest";
import {
  classifyConnectionStatus,
  summarizeConnectionDisplays,
  normalizeProbeVerification,
  CONNECTION_STATUS_LABELS,
  type ProbeStatus,
  type ProbeVerification,
} from "./connectionStatus";

const STATUSES: ProbeStatus[] = [
  "ok",
  "unreachable",
  "table_missing",
  "not_supported",
  "error",
];
const VERIFICATIONS: (ProbeVerification | null | undefined)[] = [
  "signed_in",
  "file_accessible",
  "reachability_only",
  "none",
  null,
  undefined,
];

describe("classifyConnectionStatus", () => {
  it("never-probed rows are 'Not tested' regardless of verification", () => {
    for (const v of VERIFICATIONS) {
      for (const s of [null, undefined, ""] as const) {
        const d = classifyConnectionStatus(s, v as any);
        expect(d.key).toBe("not_tested");
        expect(d.label).toBe("Not tested");
        expect(d.severity).toBe("neutral");
      }
    }
  });

  it("ok + signed_in is the ONLY way to get a positive (green) display", () => {
    const green: string[] = [];
    for (const s of STATUSES) {
      for (const v of VERIFICATIONS) {
        const d = classifyConnectionStatus(s, v as any);
        if (d.severity === "positive") green.push(`${s}+${v}`);
      }
    }
    expect(green).toEqual(["ok+signed_in"]);
  });

  it("a reachability-only result never shares label or severity with signed-in", () => {
    const signedIn = classifyConnectionStatus("ok", "signed_in");
    for (const v of ["file_accessible", "reachability_only", "none", null, undefined]) {
      const d = classifyConnectionStatus("ok", v as any);
      expect(d.key).toBe("reachable_only");
      expect(d.label).toBe("Reachable only");
      expect(d.label).not.toBe(signedIn.label);
      expect(d.severity).toBe("caution");
      expect(d.severity).not.toBe(signedIn.severity);
    }
  });

  it("absent verification under-claims (fail-toward-unverified)", () => {
    expect(classifyConnectionStatus("ok", undefined).key).toBe("reachable_only");
    expect(classifyConnectionStatus("ok", "garbage").key).toBe("reachable_only");
    expect(normalizeProbeVerification("garbage")).toBe("none");
    expect(normalizeProbeVerification(undefined)).toBe("none");
    expect(normalizeProbeVerification("signed_in")).toBe("signed_in");
  });

  it("file_accessible is caution, not green — gateway view is unproven", () => {
    const d = classifyConnectionStatus("ok", "file_accessible");
    expect(d.key).toBe("reachable_only");
    expect(d.severity).toBe("caution");
    expect(d.detail).toMatch(/gateway/i);
  });

  it("table_missing / unreachable / error all collapse to 'Failed'", () => {
    for (const s of ["table_missing", "unreachable", "error"] as const) {
      for (const v of VERIFICATIONS) {
        const d = classifyConnectionStatus(s, v as any);
        expect(d.key).toBe("failed");
        expect(d.label).toBe("Failed");
        expect(d.severity).toBe("negative");
      }
    }
    // Sign-in-worked-but-target-gone keeps the nuance in the detail only.
    expect(classifyConnectionStatus("table_missing", "signed_in").detail).toMatch(
      /sign-in succeeded/i,
    );
  });

  it("not_supported is neutral with its own word", () => {
    const d = classifyConnectionStatus("not_supported", "none");
    expect(d.key).toBe("not_supported");
    expect(d.label).toBe("Not supported");
    expect(d.severity).toBe("neutral");
  });

  it("unknown status strings claim nothing", () => {
    const d = classifyConnectionStatus("weird_future_status", "signed_in");
    expect(d.key).toBe("not_tested");
    expect(d.severity).toBe("neutral");
  });

  it("every label is exactly one of the five vocabulary words", () => {
    const allowed = new Set(Object.values(CONNECTION_STATUS_LABELS));
    expect(allowed.size).toBe(5);
    for (const s of [...STATUSES, null, "future"] as const) {
      for (const v of VERIFICATIONS) {
        expect(allowed.has(classifyConnectionStatus(s as any, v as any).label)).toBe(true);
      }
    }
  });
});

describe("summarizeConnectionDisplays", () => {
  it("never sums signed-in and reachable-only together", () => {
    const displays = [
      classifyConnectionStatus("ok", "signed_in"),
      classifyConnectionStatus("ok", "reachability_only"),
      classifyConnectionStatus("ok", "file_accessible"),
      classifyConnectionStatus("ok", undefined),
      classifyConnectionStatus("unreachable", "none"),
      classifyConnectionStatus("table_missing", "signed_in"),
      classifyConnectionStatus("error", "none"),
      classifyConnectionStatus("not_supported", "none"),
    ];
    expect(summarizeConnectionDisplays(displays)).toEqual({
      signedIn: 1,
      reachableOnly: 3,
      failed: 3,
      notSupported: 1,
    });
  });
});
