import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { VisualFidelityPanel } from "./VisualFidelityPanel";
import type { ConversionReport } from "@shared/schema";

type VisualSummary = NonNullable<ConversionReport["visualSummary"]>;

function makeSummary(overrides?: Partial<VisualSummary>): VisualSummary {
  return {
    counts: { translated: 2, placeholder: 1, total: 3 },
    outcomes: [
      {
        qlikObjectId: "obj-1",
        sheetName: "Overview",
        title: "Sales by Region",
        qlikChartType: "bar_chart",
        powerbiVisualType: "clusteredColumnChart",
        status: "translated",
        confidence: 95,
        notes: [],
      },
      {
        qlikObjectId: "obj-2",
        sheetName: "Overview",
        title: "KPI Card",
        qlikChartType: "kpi",
        powerbiVisualType: "card",
        status: "translated",
        confidence: 90,
        notes: ["no_dimensions_bound"],
      },
      {
        qlikObjectId: "obj-3",
        sheetName: "Detail",
        title: "Action Button",
        qlikChartType: "button",
        powerbiVisualType: "shape",
        status: "placeholder",
        confidence: 0,
        reason: "qlik_button_no_powerbi_equivalent",
        notes: [],
      },
    ],
    ...overrides,
  };
}

describe("VisualFidelityPanel", () => {
  it("renders an unavailable card when visualSummary is undefined", () => {
    render(<VisualFidelityPanel visualSummary={undefined} />);
    expect(screen.getByTestId("text-visuals-unavailable")).toBeInTheDocument();
  });

  it("shows count tiles and groups outcomes by sheet", () => {
    render(<VisualFidelityPanel visualSummary={makeSummary()} />);
    expect(screen.getByTestId("text-visuals-total")).toHaveTextContent("3");
    expect(screen.getByTestId("text-visuals-translated")).toHaveTextContent("2");
    expect(screen.getByTestId("text-visuals-placeholder")).toHaveTextContent("1");
    expect(screen.getByTestId("card-sheet-Overview")).toBeInTheDocument();
    expect(screen.getByTestId("card-sheet-Detail")).toBeInTheDocument();
  });

  it("renders translated and placeholder badges with reason labels", () => {
    render(<VisualFidelityPanel visualSummary={makeSummary()} />);
    expect(screen.getByTestId("badge-visual-obj-1")).toHaveTextContent(/Translated/);
    const placeholderRow = screen.getByTestId("row-visual-obj-3");
    expect(placeholderRow).toHaveTextContent(/Placeholder/);
    expect(placeholderRow).toHaveTextContent(/no Power BI equivalent/i);
  });

  it("hides the manual-rebuild alert when no placeholders", () => {
    const summary = makeSummary({
      counts: { translated: 2, placeholder: 0, total: 2 },
      outcomes: [
        {
          qlikObjectId: "a",
          sheetName: "S",
          title: "T",
          qlikChartType: "bar_chart",
          powerbiVisualType: "clusteredColumnChart",
          status: "translated",
          confidence: 100,
          notes: [],
        },
      ],
    });
    render(<VisualFidelityPanel visualSummary={summary} />);
    expect(screen.queryByText(/Manual rebuild required/i)).not.toBeInTheDocument();
  });

  it("computes 0% translated correctly when nothing was translated", () => {
    const summary = makeSummary({
      counts: { translated: 0, placeholder: 1, total: 1 },
      outcomes: [
        {
          qlikObjectId: "x",
          sheetName: "S",
          title: "T",
          qlikChartType: "custom_extension",
          powerbiVisualType: "shape",
          status: "placeholder",
          confidence: 0,
          reason: "qlik_extension_requires_manual_rebuild",
          notes: [],
        },
      ],
    });
    render(<VisualFidelityPanel visualSummary={summary} />);
    expect(screen.getByTestId("text-visuals-translated")).toHaveTextContent("0");
    expect(screen.getByText("(0%)")).toBeInTheDocument();
  });
});
