import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { DeploymentChecklistPanel } from "./DeploymentChecklistPanel";
import type { ConversionReport } from "@shared/schema";

type Sources = NonNullable<ConversionReport["mFidelity"]>["dataSources"];

function mkReport(dataSources: Sources): ConversionReport {
  return {
    summary: {
      totalFields: 0,
      convertedFields: 0,
      warningsCount: 0,
      errorsCount: 0,
      recordsProcessed: 0,
    },
    mFidelity: { tables: [], dataSources, counts: { real: 0, placeholder: 0 } },
  } as ConversionReport;
}

describe("DeploymentChecklistPanel", () => {
  it("groups gateway vs cloud sources and shows the gateway verdict", () => {
    render(
      <DeploymentChecklistPanel
        jobName="Claims"
        report={mkReport([
          {
            name: "fact_sales.qvd",
            type: "file",
            kind: "qvd",
            upstreamKind: "sql_server",
            registryBound: true,
            server: "edw-prod.corp.example.org",
            database: "ClaimsDW",
            parameterNames: ["P_edw_prod_corp_example_org_Server"],
          },
          {
            name: "enc.qvd",
            type: "file",
            kind: "qvd",
            upstreamKind: "fabric_warehouse",
            registryBound: true,
            server: "ws.datawarehouse.fabric.microsoft.com",
            database: "GoldWH",
          },
        ])}
      />,
    );
    expect(screen.getByTestId("badge-gateway-verdict")).toHaveTextContent(
      "Gateway required",
    );
    expect(screen.getByTestId("deploy-group-required")).toHaveTextContent(
      "edw-prod.corp.example.org",
    );
    expect(screen.getByTestId("deploy-group-cloud")).toHaveTextContent(
      "Microsoft Fabric Warehouse",
    );
    expect(screen.getByTestId("text-deployment-params")).toHaveTextContent(
      "P_edw_prod_corp_example_org_Server",
    );
    expect(
      screen.getByTestId("button-download-deployment-checklist"),
    ).toBeInTheDocument();
  });

  it("cloud-only report shows 'No gateway needed'", () => {
    render(
      <DeploymentChecklistPanel
        jobName="Claims"
        report={mkReport([
          {
            name: "enc.qvd",
            type: "file",
            kind: "qvd",
            upstreamKind: "fabric_warehouse",
            registryBound: true,
            server: "ws.datawarehouse.fabric.microsoft.com",
            database: "GoldWH",
          },
        ])}
      />,
    );
    expect(screen.getByTestId("badge-gateway-verdict")).toHaveTextContent(
      "No gateway needed",
    );
  });

  it("renders the honest empty state for reports without mFidelity", () => {
    render(<DeploymentChecklistPanel jobName="Legacy" report={undefined} />);
    expect(screen.getByTestId("text-deployment-empty")).toBeInTheDocument();
    expect(
      screen.queryByTestId("button-download-deployment-checklist"),
    ).not.toBeInTheDocument();
  });

  it("surfaces unresolved manual-review sources without claiming deployability", () => {
    render(
      <DeploymentChecklistPanel
        jobName="Claims"
        report={mkReport([
          {
            name: "Manual review: Broken",
            type: "other",
            kind: "resident",
            requiresManualCompletion: true,
            reason: "unparseable_load",
          },
        ])}
      />,
    );
    expect(screen.getByTestId("deploy-group-unresolved")).toHaveTextContent(
      "manual completion",
    );
  });
});
