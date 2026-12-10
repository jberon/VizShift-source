/**
 * Task #488 — first real tests for the Fabric Integration SHOWCASE page.
 *
 * This page is demo fixture content (invented workspaces, OneLake assets,
 * pipelines), so the one contract that matters is the demo-honesty gate:
 * with demo mode OFF it must show only the "Enable Demo Mode" empty state
 * — never a fixture — and with demo mode ON the fixtures render inside the
 * globally-bannered demo experience (DemoModeBanner is mounted app-wide in
 * App.tsx). The LIVE Fabric movement surface with real API state lives at
 * admin/DataMovement and has its own suites.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, act } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import FabricIntegration from "./FabricIntegration";
import { queryClient } from "@/lib/queryClient";

let demoOn = false;
vi.mock("@/contexts/DemoModeContext", () => ({
  useDemoMode: () => ({ isDemoMode: demoOn }),
}));

describe("FabricIntegration demo gating", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    queryClient.clear();
    fetchMock = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url === "/api/jobs") {
        return {
          ok: true,
          status: 200,
          statusText: "200",
          json: async () => [],
          text: async () => "[]",
        } as unknown as Response;
      }
      throw new Error(`Unexpected fetch in test: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    queryClient.clear();
    vi.unstubAllGlobals();
  });

  async function renderPage() {
    render(
      <QueryClientProvider client={queryClient}>
        <FabricIntegration />
      </QueryClientProvider>,
    );
    await act(async () => {});
  }

  it("demo OFF: only the empty state renders — no fixture workspaces, assets, or action buttons", async () => {
    demoOn = false;
    await renderPage();
    expect(screen.getByText("Enable Demo Mode")).toBeInTheDocument();
    expect(
      screen.getByText(/Enable demo mode to see Microsoft Fabric integration options/),
    ).toBeInTheDocument();
    // No fixture content may leak into the demo-off experience.
    expect(screen.queryByTestId("button-deploy")).toBeNull();
    expect(screen.queryByTestId("button-sync")).toBeNull();
    expect(screen.queryByTestId("text-workspaces")).toBeNull();
    expect(screen.queryByTestId("tab-pipelines")).toBeNull();
  });

  it("demo ON: the showcase renders its fixture stats and tabs", async () => {
    demoOn = true;
    await renderPage();
    expect(screen.getByText("Microsoft Fabric Integration")).toBeInTheDocument();
    expect(screen.getByTestId("button-sync")).toBeInTheDocument();
    expect(screen.getByTestId("button-deploy")).toBeInTheDocument();
    // Fixture stats render with numeric counts.
    expect(screen.getByTestId("text-workspaces").textContent).toMatch(/^\d+$/);
    // All four showcase tabs exist (overview is the default).
    for (const tab of ["tab-overview", "tab-workspaces", "tab-onelake", "tab-pipelines"]) {
      expect(screen.getByTestId(tab)).toBeInTheDocument();
    }
  });
});
