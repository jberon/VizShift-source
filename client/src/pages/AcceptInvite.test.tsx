import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AcceptInvite from "./AcceptInvite";

const setLocation = vi.fn();

vi.mock("wouter", () => ({
  useLocation: () => ["/invite/invite-token", setLocation],
  useRoute: () => [true, { token: "invite-token" }],
}));

describe("AcceptInvite", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    setLocation.mockReset();
  });

  it("retries a transient status failure and renders the pending invite form", async () => {
    let resolveRetry: (response: Response) => void = () => {};
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("Service unavailable", { status: 503 }))
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveRetry = resolve;
          }),
      );
    vi.stubGlobal("fetch", fetchMock);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <AcceptInvite />
      </QueryClientProvider>,
    );

    expect(await screen.findByTestId("alert-invite-error")).toHaveTextContent(
      "Could not check this invite",
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Checking invitation…",
    );
    resolveRetry(
      new Response(JSON.stringify({ status: "pending", role: "Analyst" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    await waitFor(() => {
      expect(screen.getByLabelText("Username")).toBeInTheDocument();
    });
    expect(screen.getByText(/You've been invited as Analyst/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});