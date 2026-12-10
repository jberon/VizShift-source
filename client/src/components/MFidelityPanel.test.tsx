/**
 * Task #388 — provenance + producer-aware guidance rendering.
 *
 * The panel is the ONE component both arrival paths render through, so this
 * locks the shared vocabulary: Origin badges ("Standalone upload" vs
 * "Loaded in app"), producer-aware guidance copy on placeholder QVD rows,
 * the generic fallback for guidance-less rows, and the "—" degradation for
 * reports stamped before the provenance work.
 */
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MFidelityPanel } from "./MFidelityPanel";
import type { ConversionReport } from "@shared/schema";

type MFidelity = NonNullable<ConversionReport["mFidelity"]>;

function fidelity(tables: MFidelity["tables"]): MFidelity {
  const placeholder = tables.filter((t) => t.fidelity === "placeholder").length;
  const real = tables.filter((t) => t.fidelity === "real").length;
  return {
    tables,
    dataSources: [],
    counts: { real, placeholder, manualReview: 0 },
  };
}

describe("MFidelityPanel — provenance + guidance", () => {
  it("renders Origin badges for both arrival paths with the shared vocabulary", () => {
    render(
      <MFidelityPanel
        fidelity={fidelity([
          {
            tableName: "Standalone",
            fidelity: "placeholder",
            sourceKind: "qvd",
            provenance: "standalone_upload",
            qvdBasename: "standalone.qvd",
            reason: "qvd_requires_upstream_conversion",
          },
          {
            tableName: "Embedded",
            fidelity: "placeholder",
            sourceKind: "qvd",
            provenance: "in_app_load",
            qvdBasename: "embedded.qvd",
            reason: "qvd_requires_upstream_conversion",
          },
        ])}
      />,
    );
    expect(screen.getByTestId("badge-provenance-Standalone")).toHaveTextContent(
      "Standalone upload",
    );
    expect(screen.getByTestId("badge-provenance-Embedded")).toHaveTextContent(
      "Loaded in app",
    );
  });

  it("renders ambiguity guidance with contenders and the pinning path (Task #417)", () => {
    render(
      <MFidelityPanel
        fidelity={fidelity([
          {
            tableName: "Ambiguous",
            fidelity: "placeholder",
            sourceKind: "qvd",
            qvdBasename: "Sales.qvd",
            reason: "qvd_registry_ambiguous",
            guidance: {
              kind: "registry_ambiguous",
              ambiguousPatterns: ["Sales.qvd (finance/data)", "Sales.qvd (marketing/data)"],
            },
          },
        ])}
      />,
    );
    const cell = screen.getByTestId("text-fidelity-reason-Ambiguous");
    expect(cell).toHaveTextContent("matches more than one registry mapping");
    expect(cell).toHaveTextContent("Sales.qvd (finance/data)");
    expect(cell).toHaveTextContent("Sales.qvd (marketing/data)");
    expect(cell).toHaveTextContent("Pin one mapping to a directory or file fingerprint");
  });

  it("falls back to the ambiguity reason label when a report carries the code without guidance", () => {
    render(
      <MFidelityPanel
        fidelity={fidelity([
          {
            tableName: "NoGuidance",
            fidelity: "placeholder",
            sourceKind: "qvd",
            qvdBasename: "Sales.qvd",
            reason: "qvd_registry_ambiguous",
          },
        ])}
      />,
    );
    expect(screen.getByTestId("text-fidelity-reason-NoGuidance")).toHaveTextContent(
      "Multiple registry mappings tie for this QVD — pin one to a directory or file fingerprint",
    );
  });

  it("renders producer-aware guidance instead of the generic placeholder note", () => {
    render(
      <MFidelityPanel
        fidelity={fidelity([
          {
            tableName: "Suggested",
            fidelity: "placeholder",
            sourceKind: "qvd",
            qvdBasename: "sales_facts.qvd",
            reason: "qvd_requires_upstream_conversion",
            guidance: {
              kind: "suggestion_pending",
              suggestionConfidence: "high",
              producerJobName: "Sales ETL App",
            },
          },
          {
            tableName: "Produced",
            fidelity: "placeholder",
            sourceKind: "qvd",
            qvdBasename: "enc.qvd",
            reason: "qvd_requires_upstream_conversion",
            guidance: { kind: "produced_by_job", producerJobName: "Cardiology App" },
          },
          {
            tableName: "Creator",
            fidelity: "placeholder",
            sourceKind: "qvd",
            qvdBasename: "labs.qvd",
            reason: "qvd_requires_upstream_conversion",
            guidance: { kind: "produced_by_app", producerApp: "Lab ETL.qvw" },
          },
        ])}
      />,
    );
    const suggested = screen.getByTestId("text-fidelity-reason-Suggested");
    expect(suggested).toHaveTextContent(/suggestion for sales_facts\.qvd is waiting/i);
    expect(suggested).toHaveTextContent(/high confidence/i);
    expect(suggested).toHaveTextContent(/Sales ETL App/);

    const produced = screen.getByTestId("text-fidelity-reason-Produced");
    expect(produced).toHaveTextContent(/written by the converted app "Cardiology App"/i);

    const creator = screen.getByTestId("text-fidelity-reason-Creator");
    expect(creator).toHaveTextContent(/written by the Qlik app "Lab ETL\.qvw"/i);
    expect(creator).toHaveTextContent(/per the file's header/i);
    // Honesty: absence of a producer scan hit is NOT evidence the creator
    // app was never converted — the copy must not claim conversion status.
    expect(creator.textContent).not.toMatch(/not been converted/i);
  });

  it("keeps the generic honest note when no guidance exists, and degrades Origin to — on old reports", () => {
    render(
      <MFidelityPanel
        fidelity={fidelity([
          {
            tableName: "Legacy",
            fidelity: "placeholder",
            sourceKind: "qvd",
            reason: "qvd_requires_upstream_conversion",
          },
        ])}
      />,
    );
    expect(screen.queryByTestId("badge-provenance-Legacy")).not.toBeInTheDocument();
    expect(screen.getByTestId("text-fidelity-reason-Legacy")).toHaveTextContent(
      /QVD data rows are NOT migrated/i,
    );
  });
});
