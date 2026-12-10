import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { FirstConversion } from "./FirstConversion";

vi.mock("wouter", () => ({ Link: ({ children, ...props }: any) => <a {...props}>{children}</a>, useLocation: () => ["/command-center", vi.fn()] }));
const refreshDemoMode = vi.fn().mockResolvedValue(undefined);
vi.mock("@/contexts/DemoModeContext", () => ({ useDemoMode: () => ({ refresh: refreshDemoMode }) }));
const desktop = { app: "vizshift", protocolVersion: 1, instanceId: "i", workspaceId: "w1", version: "1", revision: null, ready: true, paths: { data: "d", storage: "s", backups: "b" }, privacy: { localOnly: true, aiConfigured: false, externalConnectionsPossible: true } };
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const view = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><FirstConversion /></QueryClientProvider>);

describe("FirstConversion live query flow", () => {
  beforeEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

  it("does not render on a public 404 desktop probe", async () => {
    vi.stubGlobal("fetch", vi.fn((url: string) => Promise.resolve(url === "/api/desktop/status" ? response({}, 404) : response({ id: "u" }))));
    view();
    await waitFor(() => expect(screen.queryByTestId("first-conversion")).not.toBeInTheDocument());
  });

  it("posts seed only as admin and follows the returned real jobs shape", async () => {
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url === "/api/desktop/status") return Promise.resolve(response(desktop));
      if (url === "/api/auth/me") return Promise.resolve(response({ id: "u", role: "admin" }));
      if (url === "/api/jobs") return Promise.resolve(response([]));
      if (url === "/api/seed") return Promise.resolve(response({ alreadySeeded: false, seeded: true, jobs: [{ id: "j1", name: "Sample", status: "pending" }] }, 201));
      return Promise.resolve(response({}));
    });
    vi.stubGlobal("fetch", fetchMock);
    view();
    fireEvent.click(await screen.findByTestId("button-first-conversion-sample"));
    await waitFor(() => expect(localStorage.getItem("vizshift.lastSubmittedJob.w1.u")).toBe("j1"));
    expect(fetchMock.mock.calls.find(([url]) => url === "/api/seed")?.[1]).toMatchObject({ method: "POST" });
    expect(refreshDemoMode).toHaveBeenCalledTimes(1);
  });

  it("clears a forbidden resume using its workspace and identity-scoped key", async () => {
    localStorage.setItem("vizshift.lastSubmittedJob.w1.u", "gone");
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      if (url === "/api/desktop/status") return Promise.resolve(response(desktop));
      if (url === "/api/auth/me") return Promise.resolve(response({ id: "u", role: "admin" }));
      if (url === "/api/jobs") return Promise.resolve(response([{ id: "other" }]));
      if (url === "/api/jobs/gone") return Promise.resolve(response({}, 403));
      return Promise.resolve(response({}));
    }));
    view();
    await waitFor(() => expect(localStorage.getItem("vizshift.lastSubmittedJob.w1.u")).toBeNull());
  });
});