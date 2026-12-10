/**
 * Task #493 — pure unit tests for the PHI movement gate: the
 * field-name heuristic, surface classification, signature binding, and
 * the gate decision matrix. No DB, no routes — the module's pure seam;
 * the value detectors (classifyText) run REAL so a change to the shared
 * classifier shows up here too.
 */
import { describe, it, expect, vi } from "vitest";

// Keep the module's impure imports inert — the pure functions under test
// never touch them.
vi.mock("../storage", () => ({ storage: {} }));
vi.mock("./phiPolicyStore", () => ({
  loadPolicy: vi.fn(),
  loadMovementPolicy: vi.fn(),
}));
vi.mock("./fabricMovementStore", () => ({
  getMovementPhiAck: vi.fn(),
  listMovementPhiAcks: vi.fn(),
}));
vi.mock("./fabricMovementRuntime", () => ({
  landingFactsForEntries: vi.fn(),
}));

import {
  normalizeFieldName,
  isPhiIndicativeName,
  classifyMovementSurfaces,
  decideMovementGate,
  type MovementPhiSurfaceInputs,
} from "./movementPhiGate";
import { defaultPhiPolicy } from "./phiClassifier";
import type { MovementPhiAckRecord } from "./fabricMovementStore";
import type {
  MovementPhiClassification,
  MovementPhiPolicy,
} from "@shared/fabricMovement";

const policy = defaultPhiPolicy();
const WARN: MovementPhiPolicy = { mode: "warn_and_acknowledge", ackMinRole: "admin" };
const BLOCK: MovementPhiPolicy = { mode: "block", ackMinRole: "admin" };

function inputs(overrides: Partial<MovementPhiSurfaceInputs> = {}): MovementPhiSurfaceInputs {
  return {
    fieldNames: ["order_id", "amount"],
    loadScript: "LOAD order_id, amount FROM sales.qvd (qvd);",
    metadataText: "sales_*.qvd | corp-sql01.example.org | EDW | dbo.fact_sales",
    metadataNames: ["sales_*.qvd", "fact_sales"],
    ...overrides,
  };
}

describe("normalizeFieldName", () => {
  it("splits camelCase, maps separators to spaces, lowercases", () => {
    expect(normalizeFieldName("PatientSSN")).toBe("patient ssn");
    expect(normalizeFieldName("member_id")).toBe("member id");
    expect(normalizeFieldName("Date.Of-Birth")).toBe("date of birth");
  });
});

describe("isPhiIndicativeName", () => {
  it("flags PHI-bearing column names in any casing convention", () => {
    for (const name of [
      "patient_ssn",
      "PatientSSN",
      "MemberID",
      "date_of_birth",
      "DOB",
      "mrn",
      "MedicalRecordNo",
      "email_address",
      "ZipCode",
      "home_phone",
      "SubscriberKey",
      "diagnosis_code",
    ]) {
      expect(isPhiIndicativeName(name), name).toBe(true);
    }
  });

  it("does not flag broad business dimensions or lookalike substrings", () => {
    for (const name of [
      "gzip_level", // "zip" not word-bounded inside gzip
      "streetlight", // "street" not word-bounded
      "team_member", // "member id" needs both words
      "city",
      "state",
      "country",
      "CustomerName", // bare "name" deliberately excluded
      "order_id",
      "revenue",
      "",
    ]) {
      expect(isPhiIndicativeName(name), name).toBe(false);
    }
  });
});

describe("classifyMovementSurfaces", () => {
  it("clear on benign inputs — no triggers, all three surfaces reported", () => {
    const c = classifyMovementSurfaces(inputs(), policy, "2026-08-23T00:00:00Z");
    expect(c.status).toBe("clear");
    expect(c.triggers).toEqual([]);
    expect(c.surfaces.map((s) => s.surface)).toEqual([
      "field_names",
      "load_script",
      "source_metadata",
    ]);
    expect(c.surfaces.every((s) => s.examined)).toBe(true);
  });

  it("flags PHI-indicative field names; each name counts at most once", () => {
    const c = classifyMovementSurfaces(
      inputs({ fieldNames: ["patient_ssn_dob", "amount", "MemberID"] }),
      policy,
      "2026-08-23T00:00:00Z",
    );
    expect(c.status).toBe("flagged");
    const t = c.triggers.find(
      (x) => x.surface === "field_names" && x.class === "phi_indicative_field_name",
    );
    // patient_ssn_dob has three terms but counts once; MemberID once.
    expect(t?.count).toBe(2);
    expect(t?.classLabel).toBe("PHI-indicative field name");
  });

  it("runs the real value detectors over the load script", () => {
    const c = classifyMovementSurfaces(
      inputs({ loadScript: "LOAD * INLINE [ssn\n123-45-6789];" }),
      policy,
      "2026-08-23T00:00:00Z",
    );
    expect(c.status).toBe("flagged");
    expect(
      c.triggers.some((x) => x.surface === "load_script" && x.class === "ssn"),
    ).toBe(true);
  });

  it("reports missing surfaces as NOT examined with a reason — never silently clear", () => {
    const c = classifyMovementSurfaces(
      inputs({ fieldNames: null, loadScript: null }),
      policy,
      "2026-08-23T00:00:00Z",
    );
    const byName = Object.fromEntries(c.surfaces.map((s) => [s.surface, s]));
    expect(byName.field_names.examined).toBe(false);
    expect(byName.field_names.note).toBeTruthy();
    expect(byName.load_script.examined).toBe(false);
    expect(byName.load_script.note).toBeTruthy();
    expect(byName.source_metadata.examined).toBe(true);
  });

  it("signature is deterministic: time-independent, order-insensitive, input-sensitive", () => {
    const a = classifyMovementSurfaces(
      inputs({ fieldNames: ["a", "b"] }),
      policy,
      "2026-08-23T00:00:00Z",
    );
    const b = classifyMovementSurfaces(
      inputs({ fieldNames: ["b", "a"] }),
      policy,
      "2027-01-01T12:34:56Z", // different evaluatedAt must not matter
    );
    expect(a.signature).toBe(b.signature);

    const changed = classifyMovementSurfaces(
      inputs({ fieldNames: ["a", "b", "patient_id"] }),
      policy,
      "2026-08-23T00:00:00Z",
    );
    expect(changed.signature).not.toBe(a.signature);

    const scriptChanged = classifyMovementSurfaces(
      inputs({ loadScript: "LOAD 1 as x AUTOGENERATE 1;" }),
      policy,
      "2026-08-23T00:00:00Z",
    );
    expect(scriptChanged.signature).not.toBe(a.signature);
  });
});

describe("decideMovementGate", () => {
  const flagged = classifyMovementSurfaces(
    inputs({ fieldNames: ["patient_ssn"] }),
    policy,
    "2026-08-23T00:00:00Z",
  );
  const clear = classifyMovementSurfaces(inputs(), policy, "2026-08-23T00:00:00Z");
  const errored: MovementPhiClassification = {
    status: "error",
    triggers: [],
    signature: "unavailable",
    evaluatedAt: "2026-08-23T00:00:00Z",
    surfaces: [],
    error: "classification failed",
  };

  function ack(signature: string): MovementPhiAckRecord {
    return {
      mappingId: "m1",
      signature,
      acknowledgedBy: "root",
      acknowledgedByUserId: "u-1",
      acknowledgedAt: "2026-08-23T00:00:00Z",
      triggers: flagged.triggers,
      note: null,
    };
  }

  it("clear → allow (both modes)", () => {
    expect(decideMovementGate(clear, WARN, null).gate).toBe("allow");
    expect(decideMovementGate(clear, BLOCK, null).gate).toBe("allow");
  });

  it("flagged + warn mode + no ack → require_ack with a reason", () => {
    const g = decideMovementGate(flagged, WARN, null);
    expect(g.gate).toBe("require_ack");
    expect(g.reason).toBeTruthy();
    expect(g.acknowledgment).toBeNull();
  });

  it("flagged + warn mode + CURRENT ack → allow, ack attached", () => {
    const g = decideMovementGate(flagged, WARN, ack(flagged.signature));
    expect(g.gate).toBe("allow");
    expect(g.acknowledgment?.current).toBe(true);
    expect(g.acknowledgment?.acknowledgedBy).toBe("root");
  });

  it("flagged + warn mode + STALE ack → require_ack again (inputs changed)", () => {
    const g = decideMovementGate(flagged, WARN, ack("f".repeat(64)));
    expect(g.gate).toBe("require_ack");
    expect(g.acknowledgment?.current).toBe(false);
  });

  it("flagged + block mode → block, even with a current ack", () => {
    expect(decideMovementGate(flagged, BLOCK, null).gate).toBe("block");
    expect(decideMovementGate(flagged, BLOCK, ack(flagged.signature)).gate).toBe("block");
  });

  it("error → error, fail closed; an ack never overrides it", () => {
    expect(decideMovementGate(errored, WARN, null).gate).toBe("error");
    expect(decideMovementGate(errored, WARN, ack("unavailable")).gate).toBe("error");
    expect(decideMovementGate(errored, BLOCK, null).gate).toBe("error");
    const g = decideMovementGate(errored, WARN, null);
    expect(g.reason).toContain("fails closed");
  });

  it("every verdict carries the limits note verbatim", async () => {
    const { MOVEMENT_PHI_LIMITS_NOTE } = await import("@shared/fabricMovement");
    for (const g of [
      decideMovementGate(clear, WARN, null),
      decideMovementGate(flagged, WARN, null),
      decideMovementGate(flagged, BLOCK, null),
      decideMovementGate(errored, WARN, null),
    ]) {
      expect(g.limitsNote).toBe(MOVEMENT_PHI_LIMITS_NOTE);
    }
  });
});
