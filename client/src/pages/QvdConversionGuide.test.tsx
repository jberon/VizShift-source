/**
 * "How QVDs Convert" guide — honesty guard.
 *
 * The guide is policy documentation, so it must not promise automation the
 * engine does not perform. The distinction under guard: a creator-header
 * stamp on a bare QVD is IDENTIFICATION ONLY — mapping suggestions are mined
 * exclusively from STORE statements in converted apps' scripts, never from
 * the header stamp or from "the app was converted" alone.
 */
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import QvdConversionGuide from "./QvdConversionGuide";

describe("QvdConversionGuide", () => {
  it("renders the guide with all policy sections", () => {
    render(<QvdConversionGuide />);
    expect(screen.getByTestId("text-guide-title")).toHaveTextContent("How QVDs Convert");
    for (const id of [
      "alert-qvd-policy",
      "card-arrival-paths",
      "card-outcomes",
      "card-producer-knowledge",
      "card-fixing-placeholders",
      "card-never-do",
    ]) {
      expect(screen.getByTestId(id)).toBeInTheDocument();
    }
  });

  it("states that creator-header provenance is identification only — no automation implied", () => {
    render(<QvdConversionGuide />);
    const creator = screen.getByTestId("text-creator-guidance");
    expect(creator).toHaveTextContent(/identification\s+only/i);
    expect(creator).toHaveTextContent(/mined only when that script stores this file/i);
  });

  it("never claims a suggestion arises from the header stamp or mere conversion of the named app", () => {
    const { container } = render(<QvdConversionGuide />);
    const text = container.textContent ?? "";
    // Forbidden overclaims (the exact phrasings a completion review rejected):
    expect(text).not.toMatch(/auto-suggested/i);
    expect(text).not.toMatch(/auto-discovers its upstream and suggests/i);
    expect(text).not.toMatch(/has not been converted/i);
    // The honest mechanism must be stated: suggestions come from STORE mining.
    expect(text).toMatch(/never from the header stamp alone/i);
  });
});
