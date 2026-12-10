import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { BackendStatusBanner } from "./BackendStatusBanner";

// Control what the health poll reports so we can drive consecutive-failure
// transitions deterministically without a real network/timer.
let queryState: {
  status: string;
  errorUpdatedAt: number;
  dataUpdatedAt: number;
  error?: Error & { dbOutage?: boolean };
} = {
  status: "success",
  errorUpdatedAt: 0,
  dataUpdatedAt: 0,
};

vi.mock("@tanstack/react-query", () => ({
  useQuery: () => queryState,
}));

vi.mock("@/lib/queryClient", () => ({
  pollingInterval: () => 10_000,
}));

vi.mock("lucide-react", () => ({
  WifiOff: (props: any) => <div data-testid="wifi-off" {...props} />,
  DatabaseZap: (props: any) => <div data-testid="database-zap" {...props} />,
}));

describe("BackendStatusBanner — F-09 outage banner", () => {
  beforeEach(() => {
    queryState = { status: "success", errorUpdatedAt: 0, dataUpdatedAt: 0 };
  });

  it("does not render while healthy", () => {
    const { container } = render(<BackendStatusBanner />);
    expect(container.innerHTML).toBe("");
  });

  it("stays hidden after a single failure (transient blip)", () => {
    const { rerender } = render(<BackendStatusBanner />);
    queryState = { status: "error", errorUpdatedAt: 100, dataUpdatedAt: 0 };
    rerender(<BackendStatusBanner />);
    expect(screen.queryByTestId("banner-backend-unreachable")).toBeNull();
  });

  it("renders only after two consecutive distinct failures", () => {
    const { rerender } = render(<BackendStatusBanner />);

    queryState = { status: "error", errorUpdatedAt: 100, dataUpdatedAt: 0 };
    rerender(<BackendStatusBanner />);
    expect(screen.queryByTestId("banner-backend-unreachable")).toBeNull();

    // A second, distinct failure (new errorUpdatedAt) trips the banner.
    queryState = { status: "error", errorUpdatedAt: 200, dataUpdatedAt: 0 };
    rerender(<BackendStatusBanner />);
    expect(screen.getByTestId("banner-backend-unreachable")).toBeInTheDocument();
  });

  it("does not double-count the same failure (identical errorUpdatedAt)", () => {
    const { rerender } = render(<BackendStatusBanner />);
    queryState = { status: "error", errorUpdatedAt: 100, dataUpdatedAt: 0 };
    rerender(<BackendStatusBanner />);
    // Same errorUpdatedAt on re-render must not advance the counter to 2.
    rerender(<BackendStatusBanner />);
    rerender(<BackendStatusBanner />);
    expect(screen.queryByTestId("banner-backend-unreachable")).toBeNull();
  });

  it("clears the banner and resets the counter on the next success", () => {
    const { rerender } = render(<BackendStatusBanner />);

    queryState = { status: "error", errorUpdatedAt: 100, dataUpdatedAt: 0 };
    rerender(<BackendStatusBanner />);
    queryState = { status: "error", errorUpdatedAt: 200, dataUpdatedAt: 0 };
    rerender(<BackendStatusBanner />);
    expect(screen.getByTestId("banner-backend-unreachable")).toBeInTheDocument();

    // Recovery clears it immediately.
    queryState = { status: "success", errorUpdatedAt: 200, dataUpdatedAt: 300 };
    rerender(<BackendStatusBanner />);
    expect(screen.queryByTestId("banner-backend-unreachable")).toBeNull();

    // And a single post-recovery failure must NOT re-trip (counter reset).
    queryState = { status: "error", errorUpdatedAt: 400, dataUpdatedAt: 300 };
    rerender(<BackendStatusBanner />);
    expect(screen.queryByTestId("banner-backend-unreachable")).toBeNull();
  });

  it("shows database-specific copy when the failure is a DB outage", () => {
    const dbErr = Object.assign(new Error("health-503"), { dbOutage: true });
    const { rerender } = render(<BackendStatusBanner />);
    queryState = { status: "error", errorUpdatedAt: 100, dataUpdatedAt: 0, error: dbErr };
    rerender(<BackendStatusBanner />);
    queryState = { status: "error", errorUpdatedAt: 200, dataUpdatedAt: 0, error: dbErr };
    rerender(<BackendStatusBanner />);

    const banner = screen.getByTestId("banner-backend-unreachable");
    expect(banner.textContent).toContain("Database temporarily unavailable");
    expect(screen.getByTestId("database-zap")).toBeInTheDocument();
  });

  it("keeps generic copy when the failure is not DB-flavored (server truly unreachable)", () => {
    const netErr = new Error("health-fetch-failed");
    const { rerender } = render(<BackendStatusBanner />);
    queryState = { status: "error", errorUpdatedAt: 100, dataUpdatedAt: 0, error: netErr };
    rerender(<BackendStatusBanner />);
    queryState = { status: "error", errorUpdatedAt: 200, dataUpdatedAt: 0, error: netErr };
    rerender(<BackendStatusBanner />);

    const banner = screen.getByTestId("banner-backend-unreachable");
    expect(banner.textContent).toContain("Can't reach the server");
    expect(screen.getByTestId("wifi-off")).toBeInTheDocument();
  });
});
