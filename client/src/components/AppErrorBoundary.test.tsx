import { lazy, Suspense, useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppErrorBoundary } from "./AppErrorBoundary";

vi.mock("lucide-react", () => ({
  AlertTriangle: () => null,
  Home: () => null,
  LogIn: () => null,
  RefreshCw: () => null,
}));

vi.mock("@/components/ui/button", () => ({
  Button: ({ asChild, children, ...props }: any) =>
    asChild ? children : <button {...props}>{children}</button>,
}));

function Broken({ shouldThrow = true }: { shouldThrow?: boolean }) {
  if (shouldThrow) throw new Error("render failed");
  return <p>Recovered content</p>;
}

describe("AppErrorBoundary", () => {
  it("shows accessible route recovery actions after a render failure", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    render(
      <AppErrorBoundary level="route">
        <Broken />
      </AppErrorBoundary>,
    );

    expect(screen.getByRole("alert")).toHaveAccessibleName(
      "This page could not be loaded",
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/login",
    );
    expect(screen.getByRole("heading")).toHaveFocus();
    consoleError.mockRestore();
  });

  it("lets an injected retry recover a failed render", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const retry = vi.fn();

    function Recoverable() {
      const [failed, setFailed] = useState(true);
      return (
        <AppErrorBoundary
          onRetry={() => {
            retry();
            setFailed(false);
          }}
        >
          <Broken shouldThrow={failed} />
        </AppErrorBoundary>
      );
    }

    render(<Recoverable />);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(retry).toHaveBeenCalledOnce();
    expect(screen.getByText("Recovered content")).toBeInTheDocument();
    consoleError.mockRestore();
  });

  it("catches a rejected lazy page import", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const RejectedPage = lazy(() =>
      Promise.reject(new Error("Unable to fetch route chunk")),
    );

    render(
      <AppErrorBoundary level="route">
        <Suspense fallback={<p>Loading route</p>}>
          <RejectedPage />
        </Suspense>
      </AppErrorBoundary>,
    );

    expect(
      await screen.findByRole("heading", {
        name: "This page could not be loaded",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    consoleError.mockRestore();
  });

  it("resets a route failure when the route key changes", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const { rerender } = render(
      <AppErrorBoundary resetKey="/broken">
        <Broken />
      </AppErrorBoundary>,
    );

    rerender(
      <AppErrorBoundary resetKey="/working">
        <Broken shouldThrow={false} />
      </AppErrorBoundary>,
    );

    expect(screen.getByText("Recovered content")).toBeInTheDocument();
    consoleError.mockRestore();
  });
});