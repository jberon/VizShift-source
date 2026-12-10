/**
 * Task #75 — PHI classifier unit tests.
 *
 * Coverage:
 *   * Each detector class fires on representative payloads
 *   * False-positive resilience: dates/numbers in SET expressions don't
 *     trigger; INLINE LOAD is fail-closed by default (Task #250) but the
 *     row threshold is operator-tunable for legitimate constant tables
 *   * Bloom filter round-trips and rejects non-members
 *   * Gate verdict per-mode (block / redact_then_send / allow_with_consent)
 *   * Redaction preserves the syntactic structure of the rest of the
 *     script so downstream AI can still operate on the placeholder
 *   * `PhiBlockedError` carries class names + counts but NEVER the
 *     PHI substring itself
 */
import { describe, expect, it } from "vitest";
import {
  PhiBlockedError,
  buildBloomFromNames,
  bloomContains,
  classifyAndGate,
  classifyText,
  defaultPhiPolicy,
} from "./phiClassifier";

const blockPolicy = () => ({ ...defaultPhiPolicy(), mode: "block" as const });
const redactPolicy = () => ({
  ...defaultPhiPolicy(),
  mode: "redact_then_send" as const,
});
const consentPolicy = () => ({
  ...defaultPhiPolicy(),
  mode: "allow_with_consent" as const,
});

describe("phiClassifier — detectors", () => {
  it("flags Epic-style MRN", () => {
    const r = classifyText("Patient E1234567 needs follow-up.", defaultPhiPolicy());
    expect(r.matches.find((m) => m.class === "mrn")?.count).toBeGreaterThanOrEqual(1);
  });

  it("flags MRN with explicit prefix", () => {
    const r = classifyText("MRN: 1234567", defaultPhiPolicy());
    expect(r.matches.find((m) => m.class === "mrn")?.count).toBeGreaterThanOrEqual(1);
  });

  it("flags 9-10 digit bare MRN", () => {
    const r = classifyText("ID 1234567890 has data", defaultPhiPolicy());
    expect(r.matches.find((m) => m.class === "mrn")).toBeDefined();
  });

  it("flags SSN with separators", () => {
    const r = classifyText("SSN 123-45-6789 on file", defaultPhiPolicy());
    expect(r.matches.find((m) => m.class === "ssn")?.count).toBe(1);
  });

  it("flags DOB only when adjacent to identifying token", () => {
    const r = classifyText("DOB: 01/15/1980 confirmed", defaultPhiPolicy());
    expect(r.matches.find((m) => m.class === "dob")?.count).toBe(1);
  });

  it("does NOT flag bare dates inside SET expressions", () => {
    const r = classifyText(
      "SET vStartDate = '01/15/2024'; LOAD * FROM Sales WHERE Date >= '01/01/2024';",
      defaultPhiPolicy(),
    );
    expect(r.matches.find((m) => m.class === "dob")).toBeUndefined();
  });

  it("flags US phone in common formats", () => {
    const r = classifyText(
      "Call (614) 555-1234 or 614-555-9876 or 614.555.0001",
      defaultPhiPolicy(),
    );
    expect(r.matches.find((m) => m.class === "us_phone")?.count).toBe(3);
  });

  it("does NOT flag bare 10-digit numerics as phone", () => {
    const r = classifyText("OrderID 6145551234 processed", defaultPhiPolicy());
    expect(r.matches.find((m) => m.class === "us_phone")).toBeUndefined();
  });

  it("flags emails", () => {
    const r = classifyText("Contact jane.doe@example.org for details.", defaultPhiPolicy());
    expect(r.matches.find((m) => m.class === "email")?.count).toBe(1);
  });

  it("flags INLINE LOAD with > N data rows", () => {
    const text = `LOAD * INLINE [
      Name, MRN
      Alice, E1234567
      Bob, E2345678
      Carol, E3456789
      Dan, E4567890
    ];`;
    const r = classifyText(text, defaultPhiPolicy());
    expect(r.matches.find((m) => m.class === "inline_load_rows")?.count).toBe(1);
  });

  it("flags a single-record INLINE LOAD under the fail-closed default (Task #250)", () => {
    const text = `LOAD * INLINE [
      Name, Note
      Alice, hypertension
    ];`;
    const r = classifyText(text, defaultPhiPolicy());
    expect(r.matches.find((m) => m.class === "inline_load_rows")?.count).toBe(1);
  });

  it("allows small constant tables when an operator raises inlineLoadMaxRows", () => {
    const policy = { ...defaultPhiPolicy(), inlineLoadMaxRows: 2 };
    const text = `LOAD * INLINE [
      Key, Value
      foo, 1
    ];`;
    const r = classifyText(text, policy);
    expect(r.matches.find((m) => m.class === "inline_load_rows")).toBeUndefined();
  });

  it("blocks a single pasted patient record via INLINE LOAD (Task #250 fail-closed gate)", () => {
    const text = `LOAD * INLINE [
      Name, Diagnosis
      Jane Roe, asthma
    ];`;
    const v = classifyAndGate([{ role: "user", content: text }], blockPolicy());
    expect(v.action).toBe("block");
    expect(v.matches.find((m) => m.class === "inline_load_rows")).toBeDefined();
  });

  it("returns no matches on a clean Qlik script", () => {
    const text = `Sales:
LOAD
  OrderID,
  Sum(Quantity * Price) as Revenue
RESIDENT Orders
GROUP BY OrderID;`;
    const r = classifyText(text, defaultPhiPolicy());
    expect(r.totalMatches).toBe(0);
  });
});

describe("phiClassifier — Bloom filter", () => {
  it("recognizes inserted names and rejects unseen", () => {
    const bf = buildBloomFromNames(["Smith", "Johnson", "Williams"], { m: 4096, k: 4 });
    expect(bloomContains(bf, "smith")).toBe(true);
    expect(bloomContains(bf, "johnson")).toBe(true);
    expect(bloomContains(bf, "zzznotpresent")).toBe(false);
  });

  it("integrates with classifier when allowlist configured", () => {
    const bf = buildBloomFromNames(["Smith"], { m: 4096, k: 4 });
    const policy = { ...defaultPhiPolicy(), nameBloom: bf };
    const r = classifyText("Patient Smith arrived for surgery.", policy);
    expect(r.matches.find((m) => m.class === "name_allowlist")?.count).toBeGreaterThanOrEqual(1);
  });

  it("name_allowlist is a no-op when no Bloom configured", () => {
    const r = classifyText("Patient Smith arrived.", defaultPhiPolicy());
    expect(r.matches.find((m) => m.class === "name_allowlist")).toBeUndefined();
  });
});

describe("phiClassifier — gate verdict", () => {
  it("passes through when no PHI", () => {
    const v = classifyAndGate(
      [{ role: "user", content: "Convert SUM(Sales) to DAX" }],
      blockPolicy(),
    );
    expect(v.action).toBe("pass");
    expect(v.matches).toEqual([]);
  });

  it("blocks when policy=block and PHI present", () => {
    const v = classifyAndGate(
      [{ role: "user", content: "Lookup MRN: 1234567" }],
      blockPolicy(),
    );
    expect(v.action).toBe("block");
    expect(v.matches.length).toBeGreaterThan(0);
    expect(v.redactedMessages).toBeNull();
  });

  it("redacts and sends when policy=redact_then_send", () => {
    const v = classifyAndGate(
      [{ role: "user", content: "Patient SSN 123-45-6789 needs review" }],
      redactPolicy(),
    );
    expect(v.action).toBe("redact");
    expect(v.redactedMessages).not.toBeNull();
    const out = v.redactedMessages![0].content;
    expect(out).toContain("<PHI:SSN>");
    expect(out).not.toContain("123-45-6789");
    // Surrounding script preserved
    expect(out).toContain("Patient");
    expect(out).toContain("needs review");
  });

  it("passes (with reporting) when policy=allow_with_consent", () => {
    const v = classifyAndGate(
      [{ role: "user", content: "DOB: 01/15/1980" }],
      consentPolicy(),
    );
    expect(v.action).toBe("pass");
    expect(v.matches.length).toBeGreaterThan(0);
    expect(v.reason).toBe("phi_detected_consent_allowed");
  });

  it("scans every message in the array (system + history + user)", () => {
    const v = classifyAndGate(
      [
        { role: "system", content: "You are a helpful assistant." },
        { role: "user", content: "First question" },
        { role: "assistant", content: "MRN E9876543 was the prior context" },
        { role: "user", content: "Continue" },
      ],
      blockPolicy(),
    );
    expect(v.action).toBe("block");
  });
});

describe("phiClassifier — PhiBlockedError", () => {
  it("carries class names + counts, NEVER the PHI substring", () => {
    const err = new PhiBlockedError([
      { class: "ssn", count: 1 },
      { class: "mrn", count: 2 },
    ]);
    expect(err.code).toBe("PHI_BLOCKED");
    expect(err.statusCode).toBe(451);
    expect(err.patternClasses).toEqual(["ssn", "mrn"]);
    expect(err.message).toContain("ssn");
    expect(err.message).toContain("mrn");
    // The error body must NOT include the actual PHI text the
    // detectors saw.
    expect(err.message).not.toMatch(/\d{3}-\d{2}-\d{4}/);
    expect(err.message).not.toMatch(/E\d{7}/);
  });
});

describe("phiClassifier — redaction syntax preservation", () => {
  it("preserves Qlik script structure around redacted spans", () => {
    const text = `Patients:
LOAD * INLINE [
  Name, MRN
  Alice, E1234567
  Bob, E2345678
  Carol, E3456789
  Dan, E4567890
];
SUM(Revenue)`;
    const v = classifyAndGate([{ role: "user", content: text }], redactPolicy());
    expect(v.action).toBe("redact");
    const out = v.redactedMessages![0].content;
    // Script keywords intact
    expect(out).toContain("Patients:");
    expect(out).toContain("SUM(Revenue)");
    expect(out).toContain("<PHI:");
  });
});
