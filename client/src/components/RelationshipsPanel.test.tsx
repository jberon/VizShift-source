import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { RelationshipsPanel } from "./RelationshipsPanel";
import type { ConversionReport } from "@shared/schema";

type Rel = NonNullable<ConversionReport["relationships"]>;

function make(overrides?: Partial<Rel>): Rel {
  return {
    detected: [
      {
        fromTable: "Sales",
        fromColumn: "Customer_ID",
        toTable: "Customers",
        toColumn: "Customer_ID",
        cardinality: "manyToOne",
        crossFilter: "single",
        isActive: true,
        confidence: "high",
        rule: "key_naming_convention",
      },
    ],
    flagged: [],
    counts: { detected: 1, flagged: 0, requiresManualReview: 0 },
    ...overrides,
  };
}

describe("RelationshipsPanel", () => {
  it("renders empty state when relationships is undefined", () => {
    render(<RelationshipsPanel relationships={undefined} />);
    expect(screen.getByTestId("card-relationships-empty")).toBeInTheDocument();
  });

  it("renders detected relationships with confidence + rule label", () => {
    render(<RelationshipsPanel relationships={make()} />);
    expect(screen.getByTestId("card-relationships")).toBeInTheDocument();
    expect(screen.getByTestId("badge-relationships-count")).toHaveTextContent("1 auto · 0 flagged");
    expect(screen.getByTestId("row-relationship-0")).toHaveTextContent("Sales.Customer_ID");
    expect(screen.getByTestId("row-relationship-0")).toHaveTextContent("Customers.Customer_ID");
    expect(screen.getByTestId("badge-confidence-0")).toHaveTextContent("high");
    expect(screen.getByText(/Key naming convention/)).toBeInTheDocument();
  });

  it("renders flagged ambiguity alert with reason text", () => {
    const rel = make({
      detected: [],
      flagged: [
        {
          field: "Year",
          tables: ["A", "B", "C"],
          reason: 'Field "Year" appears in 3 tables — ambiguous join, manual review required',
          requiresManualReview: true,
        },
      ],
      counts: { detected: 0, flagged: 1, requiresManualReview: 1 },
    });
    render(<RelationshipsPanel relationships={rel} />);
    expect(screen.getByTestId("alert-relationships-flagged")).toBeInTheDocument();
    expect(screen.getByTestId("row-flagged-Year")).toHaveTextContent("Year");
    expect(screen.getByTestId("row-flagged-Year")).toHaveTextContent("ambiguous join");
  });

  it("renders conservative-model diagnostics even with no candidate edge", () => {
    render(<RelationshipsPanel relationships={make({
      detected: [],
      counts: { detected: 0, flagged: 0, requiresManualReview: 1 },
      diagnostics: [{
        code: "semantic_load_unsupported",
        message: "MAPPING LOAD was omitted from relationship inference",
        table: "MapA",
        requiresManualReview: true,
      }],
    })} />);
    expect(screen.getByTestId("alert-relationships-diagnostics")).toHaveTextContent(
      "MAPPING LOAD was omitted",
    );
  });

  it("uses no-lineage label when rule is identical_field_name_no_lineage", () => {
    const rel = make({
      detected: [
        {
          fromTable: "A",
          fromColumn: "Status",
          toTable: "B",
          toColumn: "Status",
          cardinality: "manyToOne",
          crossFilter: "single",
          isActive: true,
          confidence: "low",
          rule: "identical_field_name_no_lineage",
        },
      ],
    });
    render(<RelationshipsPanel relationships={rel} />);
    expect(screen.getByText(/different lineage/)).toBeInTheDocument();
  });
});
