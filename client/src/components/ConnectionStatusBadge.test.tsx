/**
 * Task #413 — the five-word vocabulary badge.
 *
 * The load-bearing assertions: "Reachable only" must NEVER render with
 * the same visual treatment as "Signed in" (that ambiguity is the whole
 * bug this task kills), and the five labels are exactly the five words
 * the server emits — no client-side paraphrasing.
 */
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import {
  ConnectionStatusBadge,
  connectionBadgeClasses,
  probeHistoryDotClass,
} from "./ConnectionStatusBadge";
import { classifyConnectionStatus } from "@shared/connectionStatus";

describe("ConnectionStatusBadge", () => {
  it("renders the server label verbatim", () => {
    const display = classifyConnectionStatus("ok", "signed_in");
    render(<ConnectionStatusBadge display={display} testId="badge-x" />);
    expect(screen.getByTestId("badge-x").textContent).toBe("Signed in");
  });

  it("renders all five words exactly as the server emits them", () => {
    const cases: Array<[string | null, string | null, string]> = [
      [null, null, "Not tested"],
      ["ok", "file_accessible", "Reachable only"],
      ["ok", "signed_in", "Signed in"],
      ["unreachable", "none", "Failed"],
      ["not_supported", "none", "Not supported"],
    ];
    for (const [status, verification, label] of cases) {
      expect(classifyConnectionStatus(status, verification).label).toBe(label);
    }
  });

  it("reachable-only never shares visual treatment with signed-in", () => {
    const signedIn = connectionBadgeClasses("positive");
    const reachable = connectionBadgeClasses("caution");
    // Different variant AND different classes — a green solid can never
    // be confused with an amber outline.
    expect(reachable.variant).not.toBe(signedIn.variant);
    expect(reachable.className).not.toBe(signedIn.className);
    expect(signedIn.className).toContain("green");
    expect(reachable.className).not.toContain("green");
    expect(reachable.className).toContain("amber");
  });

  it("ok without signed_in is amber caution, not green", () => {
    const display = classifyConnectionStatus("ok", "file_accessible");
    expect(display.severity).toBe("caution");
    const { className } = connectionBadgeClasses(display.severity);
    expect(className).not.toContain("green");
  });

  it("appends extra tooltip lines after the classification detail", () => {
    const display = classifyConnectionStatus("ok", "signed_in");
    render(
      <ConnectionStatusBadge display={display} title="checked 2h ago" testId="badge-t" />,
    );
    const el = screen.getByTestId("badge-t");
    expect(el.getAttribute("title")).toContain(display.detail);
    expect(el.getAttribute("title")).toContain("checked 2h ago");
  });
});

describe("probeHistoryDotClass", () => {
  it("solid green only for verified sign-ins", () => {
    expect(probeHistoryDotClass("ok", "signed_in")).toBe("bg-green-600");
    // A bare ok (TCP-only, legacy NULL, or file access) must not be solid green.
    expect(probeHistoryDotClass("ok", null)).not.toContain("bg-green-600");
    expect(probeHistoryDotClass("ok", "file_accessible")).not.toContain("bg-green-600");
    expect(probeHistoryDotClass("ok", "none")).not.toContain("bg-green-600");
  });

  it("reachable-only renders hollow (border, transparent fill)", () => {
    const cls = probeHistoryDotClass("ok", "none");
    expect(cls).toContain("border-2");
    expect(cls).toContain("bg-transparent");
  });

  it("all failure statuses are solid red, including error", () => {
    for (const status of ["unreachable", "table_missing", "error"]) {
      expect(probeHistoryDotClass(status, "none")).toBe("bg-red-600");
    }
  });

  it("not_supported and unknown are gray", () => {
    expect(probeHistoryDotClass("not_supported", "none")).toContain("gray");
    expect(probeHistoryDotClass("mystery_status", null)).toContain("gray");
  });
});
