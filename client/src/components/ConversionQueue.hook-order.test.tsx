import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ConversionJob } from "@shared/schema";
import { ConversionQueue } from "./ConversionQueue";

// Keep the real useQuery and useVirtualizer hooks: mocking either with a
// hookless function would conceal a change in ConversionQueue's hook order.
const job = { id: "hook-order-job", name: "Hook Order Job" } as ConversionJob;
const handlers = {
  onViewDetails: vi.fn(),
  onDownload: vi.fn(),
  onDelete: vi.fn(),
  onRetry: vi.fn(),
};

function renderQueue(initial: { jobs: ConversionJob[]; isLoading: boolean }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { enabled: false, retry: false } },
  });
  queryClient.setQueryData(["/api/config"], {
    staleMs: 900_000,
    maxClaimAttempts: 3,
    retryBaseMs: 1_000,
    reapIntervalMs: 60_000,
    pollIntervalMs: 5_000,
  });

  const view = (props: { jobs: ConversionJob[]; isLoading: boolean }) => (
    <QueryClientProvider client={queryClient}>
      <ConversionQueue {...handlers} {...props} />
    </QueryClientProvider>
  );
  const { rerender } = render(view(initial));
  return (props: { jobs: ConversionJob[]; isLoading: boolean }) =>
    rerender(view(props));
}

describe("ConversionQueue hook order across queue states", () => {
  it("can transition loading → jobs → loading without changing hooks", () => {
    const rerender = renderQueue({ jobs: [], isLoading: true });
    expect(screen.getByTestId("queue-loading")).toBeInTheDocument();

    rerender({ jobs: [job], isLoading: false });
    // jsdom does not measure scroll height, so virtual rows may not render.
    expect(screen.getByTestId("queue-virtual-container")).toBeInTheDocument();

    rerender({ jobs: [job], isLoading: true });
    expect(screen.getByTestId("queue-loading")).toBeInTheDocument();
  });

  it("can transition empty → jobs → empty without changing hooks", () => {
    const rerender = renderQueue({ jobs: [], isLoading: false });
    expect(screen.getByTestId("queue-empty")).toBeInTheDocument();

    rerender({ jobs: [job], isLoading: false });
    expect(screen.getByTestId("queue-virtual-container")).toBeInTheDocument();

    rerender({ jobs: [], isLoading: false });
    expect(screen.getByTestId("queue-empty")).toBeInTheDocument();
  });
});