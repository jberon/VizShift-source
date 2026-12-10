/**
 * Task #498 — DataLocationSection render contract.
 *
 *  - all-cloud renders the plain positive verdict;
 *  - per-source rows show bucket labels, evidence, and disclosure notes;
 *  - admin deep links appear only for admins and only where actionable;
 *  - malformed payloads (the `{data: []}` harness stub) render nothing.
 */
import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DataLocationSection } from "./DataLocationSection";
import {
  DATA_LOCATION_BUCKET_LABELS,
  type DataLocationSourceRow,
} from "@shared/dataLocationPosture";

function renderWith(seed: (qc: QueryClient) => void) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  seed(qc);
  return render(
    <QueryClientProvider client={qc}>
      <DataLocationSection jobId="j1" open={true} />
    </QueryClientProvider>,
  );
}

const cloudRow: DataLocationSourceRow = {
  displayName: "Sales.qvd",
  kindLabel: "Microsoft Fabric Warehouse",
  effectiveKind: "fabric_warehouse",
  bucket: "cloud",
  bucketLabel: DATA_LOCATION_BUCKET_LABELS.cloud,
  evidence: "Reads Microsoft Fabric — cloud endpoint, no gateway.",
  registryBound: true,
  isQvdBacked: true,
};

const onPremRow: DataLocationSourceRow = {
  displayName: "Facts.qvd",
  kindLabel: "SQL Server (on-premises)",
  effectiveKind: "sql_server",
  bucket: "on_prem",
  bucketLabel: DATA_LOCATION_BUCKET_LABELS.on_prem,
  evidence: "Needs the on-premises data gateway to reach sql01 / DW.",
  note: "More than one registry mapping matches this QVD — resolve the ambiguity in the QVD Source Registry to track its cloud path.",
  registryBound: true,
  isQvdBacked: true,
};

function payload(sources: DataLocationSourceRow[], appPosture: string, verdict: string) {
  const counts = {
    cloud: 0,
    on_prem: 0,
    moved_awaiting_repoint: 0,
    repointed_rerun_needed: 0,
    unknown: 0,
  } as Record<string, number>;
  sources.forEach((s) => {
    counts[s.bucket] += 1;
  });
  return {
    jobId: "j1",
    generatedAt: "2026-08-23T00:00:00Z",
    sources,
    summary: {
      counts,
      totalSources: sources.length,
      appPosture,
      appPostureLabel: appPosture,
      verdict,
    },
  };
}

describe("DataLocationSection", () => {
  it("renders the plain positive all-cloud verdict", () => {
    renderWith((qc) => {
      qc.setQueryData(["/api/auth/me"], { role: "viewer" });
      qc.setQueryData(
        ["/api/jobs", "j1", "data-location"],
        payload([cloudRow], "all_cloud", "Its only data source reads from the cloud — this app needs no on-premises gateway."),
      );
    });
    expect(screen.getByTestId("section-data-location")).toBeTruthy();
    expect(screen.getByTestId("text-data-location-verdict").textContent).toContain(
      "no on-premises gateway",
    );
    expect(screen.getByTestId("badge-data-location-cloud").textContent).toContain("1");
  });

  it("shows evidence, notes, and admin links after expanding", () => {
    renderWith((qc) => {
      qc.setQueryData(["/api/auth/me"], { role: "admin" });
      qc.setQueryData(
        ["/api/jobs", "j1", "data-location"],
        payload([onPremRow], "on_prem", "1 of 1 data sources still read on-premises data and need the gateway."),
      );
    });
    fireEvent.click(screen.getByTestId("button-data-location-toggle"));
    expect(screen.getByTestId("row-data-location-0").textContent).toContain("Facts.qvd");
    expect(screen.getByTestId("row-data-location-0").textContent).toContain(
      "on-premises data gateway",
    );
    expect(screen.getByTestId("note-data-location-0").textContent).toContain(
      "More than one registry mapping",
    );
    expect(screen.getByTestId("link-qvd-registry-0")).toBeTruthy();
    expect(screen.getByTestId("link-data-movement-0")).toBeTruthy();
    expect(screen.getByTestId("link-qvd-guide-0")).toBeTruthy();
  });

  it("hides admin links from non-admins", () => {
    renderWith((qc) => {
      qc.setQueryData(["/api/auth/me"], { role: "viewer" });
      qc.setQueryData(
        ["/api/jobs", "j1", "data-location"],
        payload([onPremRow], "on_prem", "1 of 1 data sources still read on-premises data and need the gateway."),
      );
    });
    fireEvent.click(screen.getByTestId("button-data-location-toggle"));
    expect(screen.queryByTestId("link-qvd-registry-0")).toBeNull();
    expect(screen.queryByTestId("link-data-movement-0")).toBeNull();
    expect(screen.getByTestId("link-qvd-guide-0")).toBeTruthy();
  });

  it("renders nothing for a malformed payload", () => {
    renderWith((qc) => {
      qc.setQueryData(["/api/auth/me"], { role: "admin" });
      qc.setQueryData(["/api/jobs", "j1", "data-location"], []);
    });
    expect(screen.queryByTestId("section-data-location")).toBeNull();
  });
});
