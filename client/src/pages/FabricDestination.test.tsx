/**
 * Task #488 — first real tests for the Fabric Destination GUIDE page.
 *
 * A static explainer/mock-configurator: destination-type cards, projected
 * improvement stats (clearly labeled "Projected"), and tabbed detail
 * content. Nothing here talks to a server — the tests pin the page's
 * static honesty (labels) and its one piece of interactivity, destination
 * card selection. The live movement admin surface is tested separately.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import FabricDestination from "./FabricDestination";

describe("FabricDestination guide page", () => {
  afterEach(cleanup);

  it("renders the three destination cards with Lakehouse pre-selected and recommended", () => {
    render(<FabricDestination />);
    expect(screen.getByTestId("text-page-title").textContent).toBe(
      "Microsoft Fabric Destination",
    );
    const lakehouse = screen.getByTestId("card-destination-lakehouse");
    const warehouse = screen.getByTestId("card-destination-warehouse");
    expect(lakehouse).toBeInTheDocument();
    expect(warehouse).toBeInTheDocument();
    expect(screen.getByTestId("card-destination-semantic")).toBeInTheDocument();
    // Default selection: Lakehouse (ring highlight), and it carries the
    // Recommended badge.
    expect(lakehouse.className).toContain("ring-2");
    expect(warehouse.className).not.toContain("ring-2");
    expect(screen.getByText("Recommended")).toBeInTheDocument();
  });

  it("clicking another destination card moves the selection", () => {
    render(<FabricDestination />);
    fireEvent.click(screen.getByTestId("card-destination-warehouse"));
    expect(screen.getByTestId("card-destination-warehouse").className).toContain("ring-2");
    expect(screen.getByTestId("card-destination-lakehouse").className).not.toContain("ring-2");
  });

  it("improvement stats are presented as projections, not measurements", () => {
    render(<FabricDestination />);
    // The framing label must stay — these are projected, not measured.
    expect(screen.getByText("Projected improvements with Fabric")).toBeInTheDocument();
    expect(screen.getByTestId("stat-query-perf")).toBeInTheDocument();
    expect(screen.getByTestId("stat-storage")).toBeInTheDocument();
    expect(screen.getByTestId("stat-refresh")).toBeInTheDocument();
    expect(screen.getByTestId("stat-freshness")).toBeInTheDocument();
  });

  it("detail tabs exist with Features as the default", () => {
    render(<FabricDestination />);
    expect(screen.getByTestId("tab-features")).toBeInTheDocument();
    expect(screen.getByTestId("tab-configuration")).toBeInTheDocument();
    expect(screen.getByTestId("tab-migration")).toBeInTheDocument();
    expect(screen.getByTestId("tab-features").getAttribute("data-state")).toBe("active");
  });
});
