/**
 * Task #77 — approval state-machine pure logic tests.
 *
 * The transition table is the security-critical part: a stray entry
 * here would let an analyst self-approve their own submission. We
 * exhaustively pin every (from, to) pair so any future diff is loud.
 */
import { describe, it, expect } from "vitest";
import { canTransition, ApprovalTransitionError } from "./conversionApproval";
import type { ApprovalState } from "@shared/schema";

const STATES: ApprovalState[] = ["draft", "submitted", "reviewed", "approved", "rejected"];

const VALID = new Set([
  "draft->submitted",
  "rejected->submitted",
  "submitted->reviewed",
  "reviewed->approved",
  "submitted->rejected",
  "reviewed->rejected",
]);

describe("canTransition", () => {
  for (const from of STATES) {
    for (const to of STATES) {
      const key = `${from}->${to}`;
      it(`${from} → ${to}: ${VALID.has(key) ? "ALLOWED" : "DENIED"}`, () => {
        expect(canTransition(from, to)).toBe(VALID.has(key));
      });
    }
  }
});

describe("ApprovalTransitionError", () => {
  it("carries the from/to pair and the allowed predecessor list", () => {
    const err = new ApprovalTransitionError("draft", "approved", ["reviewed"]);
    expect(err.code).toBe("APPROVAL_INVALID_TRANSITION");
    expect(err.statusCode).toBe(409);
    expect(err.from).toBe("draft");
    expect(err.to).toBe("approved");
    expect(err.allowedFrom).toEqual(["reviewed"]);
    expect(err.message).toContain("reviewed");
  });
});
