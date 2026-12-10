import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WINDOWS_SECURITY_POLICY, WINDOWS_SECURITY_REFRESH_PATH, type WindowsDownloadInfo } from "@shared/windowsRelease";
import LocalSetup from "./LocalSetup";

const apiRequestMock = vi.fn();
vi.mock("@/lib/queryClient", () => ({
  apiRequest: (...args: unknown[]) => apiRequestMock(...args),
}));

const originalLocation = window.location;
const originalFetch = global.fetch;
const fetchMock = vi.fn();
const assign = vi.fn();
let unlocked = false;
let role = "viewer";
const counts = { total: 0, info: 0, low: 0, moderate: 0, high: 0, critical: 0 };
const cleanInfo: WindowsDownloadInfo = {
  available: true, version: "1.0", fileName: "VizShift-Windows.zip",
  sha256: "zip", sizeBytes: 123, signed: false, verifiedOnWindows: true, unavailableReason: null,
  security: {
    status: "clean", policy: WINDOWS_SECURITY_POLICY,
    identity: { zipSha256: "zip", packageLockSha256: "lock", inventorySha256: "inventory" },
    checkedAt: "2026-08-01T00:00:00Z", attemptedAt: "2026-08-01T00:00:00Z",
    expiresAt: "2026-08-03T00:00:00Z", nextCheckAllowedAt: null,
    full: counts, production: counts, findings: [], message: "Both package inventories checked.",
  },
};
let windowsInfo: WindowsDownloadInfo;

function renderSetup() {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        queryFn: async ({ queryKey }) => {
          const res = await fetch(queryKey[0] as string);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json();
        },
      },
    },
  });
  return { ...render(<QueryClientProvider client={client}><LocalSetup /></QueryClientProvider>), client };
}

describe("LocalSetup download gate", () => {
  beforeEach(() => {
    unlocked = false;
    role = "viewer";
    windowsInfo = cleanInfo;
    assign.mockReset();
    apiRequestMock.mockReset();
    fetchMock.mockImplementation(async (url: string) => {
      if (url === "/api/gate/status") return Response.json({ unlocked });
      if (url === "/api/auth/me") return Response.json({ role });
      if (url === "/api/download/windows-info") return Response.json(windowsInfo);
      if (url === "/api/desktop/status") return new Response(null, { status: 404 });
      throw new Error(`Unexpected fetch: ${url}`);
    });
    global.fetch = fetchMock;
    Object.defineProperty(window, "location", { configurable: true, value: { assign } });
  });

  afterEach(() => {
    Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
    global.fetch = originalFetch;
  });

  it("prompts for locked Windows and resumes the Windows ZIP only on successful unlock", async () => {
    apiRequestMock.mockResolvedValue({ json: async () => ({ unlocked: true }) });
    renderSetup();
    fireEvent.click(await screen.findByRole("button", { name: "Download for Windows" }));
    expect(screen.getByText(/Windows desktop download is password-protected/)).toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId("input-gate-password"), { target: { value: "password" } });
    fireEvent.click(screen.getByTestId("button-gate-unlock"));
    await waitFor(() => expect(assign).toHaveBeenCalledExactlyOnceWith("/api/download/windows"));
    expect(apiRequestMock).toHaveBeenCalledWith("POST", "/api/gate/unlock", { password: "password" });
  });

  it("downloads the selected ZIP directly when already unlocked", async () => {
    unlocked = true;
    renderSetup();
    fireEvent.click(await screen.findByRole("button", { name: "Download for Windows" }));
    await waitFor(() => expect(screen.getByTestId("button-download-source")).toHaveTextContent("Download source"));
    expect(assign).toHaveBeenCalledExactlyOnceWith("/api/download/windows");
    expect(screen.queryByTestId("dialog-gate-password")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-download-source"));
    expect(assign).toHaveBeenLastCalledWith("/api/download/source");
    expect(apiRequestMock).not.toHaveBeenCalled();
  });

  it("keeps source intent through an error and retry, but drops a canceled Windows intent", async () => {
    apiRequestMock
      .mockRejectedValueOnce(new Error("Bad password"))
      .mockResolvedValue({ json: async () => ({ unlocked: true }) });
    renderSetup();
    fireEvent.click(await screen.findByRole("button", { name: "Download for Windows" }));
    fireEvent.click(screen.getByTestId("button-gate-cancel"));
    expect(assign).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("button-download-source"));
    expect(screen.getByText(/source download is password-protected/)).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("input-gate-password"), { target: { value: "wrong" } });
    fireEvent.click(screen.getByTestId("button-gate-unlock"));
    expect(await screen.findByTestId("text-gate-error")).toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId("input-gate-password"), { target: { value: "right" } });
    fireEvent.click(screen.getByTestId("button-gate-unlock"));
    await waitFor(() => expect(assign).toHaveBeenCalledExactlyOnceWith("/api/download/source"));
  });

  it("does not download a canceled in-flight intent even if another dialog opens", async () => {
    let finishUnlock!: (value: { json: () => Promise<{ unlocked: boolean }> }) => void;
    apiRequestMock.mockImplementation(() => new Promise((resolve) => { finishUnlock = resolve; }));
    renderSetup();
    fireEvent.click(await screen.findByRole("button", { name: "Download for Windows" }));
    fireEvent.change(screen.getByTestId("input-gate-password"), { target: { value: "password" } });
    fireEvent.click(screen.getByTestId("button-gate-unlock"));
    await waitFor(() => expect(apiRequestMock).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId("button-gate-cancel"));
    fireEvent.click(screen.getByTestId("button-download-source"));
    expect(screen.getByText(/source download is password-protected/)).toBeInTheDocument();
    finishUnlock({ json: async () => ({ unlocked: true }) });
    await waitFor(() => expect(screen.getByTestId("button-download-source")).toHaveTextContent("Download source"));
    expect(assign).not.toHaveBeenCalled();
  });

  it.each(["affected", "failed", "stale"] as const)("shows %s security state and withholds the ZIP", async (status) => {
    windowsInfo = {
      ...cleanInfo, available: false, unavailableReason: "security",
      security: {
        ...cleanInfo.security, status, message: `Package check ${status}.`,
        full: { ...counts, total: 2, high: 1, low: 1 },
        production: { ...counts, total: 1, high: 1 },
      },
    };
    renderSetup();
    expect(await screen.findByText(`Package check ${status}.`)).toBeInTheDocument();
    expect(screen.getByTestId("text-windows-security-status")).toHaveTextContent({
      affected: "affected", failed: "failed", stale: "expired",
    }[status]);
    expect(screen.getByText(/Full package lock:/).parentElement).toHaveTextContent("2 advisories");
    expect(screen.getByText(/Installed production dependencies:/).parentElement).toHaveTextContent("1 advisory");
    expect(screen.getByText(/Last completed check:/)).toHaveTextContent("valid until");
    expect(screen.getByTestId("button-download-windows")).toBeDisabled();
    expect(screen.queryByTestId("button-windows-security-recheck")).not.toBeInTheDocument();
    expect(screen.getByText(/This Windows package is unsigned/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-download-windows"));
    expect(assign).not.toHaveBeenCalled();
  });

  it("allows only the real session admin to recheck and updates the returned download metadata", async () => {
    role = "admin";
    windowsInfo = { ...cleanInfo, available: false, unavailableReason: "security", security: { ...cleanInfo.security, status: "stale" } };
    apiRequestMock.mockImplementation(async () => {
      windowsInfo = cleanInfo;
      return { json: async () => cleanInfo };
    });
    const { client } = renderSetup();
    const cancel = vi.spyOn(client, "cancelQueries");
    const update = vi.spyOn(client, "setQueryData");
    fireEvent.click(await screen.findByTestId("button-windows-security-recheck"));
    await waitFor(() => expect(apiRequestMock).toHaveBeenCalledWith("POST", WINDOWS_SECURITY_REFRESH_PATH));
    await waitFor(() => expect(screen.getByTestId("button-download-windows")).toBeEnabled());
    expect(screen.getByTestId("text-windows-security-status")).toHaveTextContent("clean");
    expect(fetchMock).toHaveBeenCalledWith("/api/download/windows-info", expect.objectContaining({ cache: "no-store", credentials: "include" }));
    expect(cancel).toHaveBeenCalledWith({ queryKey: ["/api/download/windows-info"] });
    expect(cancel.mock.invocationCallOrder[0]).toBeLessThan(update.mock.invocationCallOrder[0]);
  });

  it("shows admin refresh errors and enforces the server cooldown", async () => {
    role = "admin";
    windowsInfo = { ...cleanInfo, available: false, unavailableReason: "security", security: { ...cleanInfo.security, status: "failed" } };
    apiRequestMock.mockRejectedValue(new Error("503: Registry unavailable"));
    renderSetup();
    fireEvent.click(await screen.findByTestId("button-windows-security-recheck"));
    expect(await screen.findByTestId("text-windows-security-error")).toHaveTextContent("Registry unavailable");
    expect(screen.getByTestId("button-download-windows")).toBeDisabled();
  });

  it("does not offer recheck for an unverified or absent package even to admins", async () => {
    role = "admin";
    windowsInfo = { ...cleanInfo, available: false, unavailableReason: "unverified", security: { ...cleanInfo.security, status: "not_checked", identity: null, checkedAt: null, full: null, production: null } };
    renderSetup();
    expect(await screen.findByText(/No completed security check recorded/)).toBeInTheDocument();
    expect(screen.queryByTestId("button-windows-security-recheck")).not.toBeInTheDocument();
  });

  it("respects nextCheckAllowedAt for admin rechecks", async () => {
    role = "admin";
    windowsInfo = { ...cleanInfo, available: false, unavailableReason: "security", security: { ...cleanInfo.security, status: "affected", nextCheckAllowedAt: "2099-01-01T00:00:00Z" } };
    renderSetup();
    expect(await screen.findByTestId("button-windows-security-recheck")).toBeDisabled();
    expect(screen.getByTestId("text-windows-security-cooldown")).toHaveTextContent("Recheck available after");
  });

  it("warns on a verified package with invalid inventory and does not offer a recheck", async () => {
    role = "admin";
    windowsInfo = {
      ...cleanInfo, available: false, unavailableReason: "security",
      security: { ...cleanInfo.security, status: "failed", identity: null, checkedAt: null, full: null, production: null },
    };
    renderSetup();
    expect(await screen.findByTestId("text-windows-invalid-inventory")).toHaveTextContent("approved Windows build evidence");
    expect(screen.queryByTestId("button-windows-security-recheck")).not.toBeInTheDocument();
    expect(screen.getByTestId("button-download-windows")).toBeDisabled();
    expect(apiRequestMock).not.toHaveBeenCalled();
  });

  it("shows bounded advisory details with only safe HTTPS links", async () => {
    windowsInfo = {
      ...cleanInfo, available: false, unavailableReason: "security",
      security: {
        ...cleanInfo.security, status: "affected",
        findings: [
          { packageName: "example", advisoryId: "GHSA-1234", severity: "high", scope: "production", url: "https://example.com/advisory" },
          { packageName: "unsafe", advisoryId: "GHSA-5678", severity: "low", scope: "full", url: "javascript:alert(1)" },
        ],
      },
    };
    renderSetup();
    expect(await screen.findByTestId("details-windows-findings")).toHaveTextContent("Public advisory details (2)");
    expect(screen.getByRole("link", { name: "GHSA-1234" })).toHaveAttribute("href", "https://example.com/advisory");
    expect(screen.queryByRole("link", { name: "GHSA-5678" })).not.toBeInTheDocument();
    expect(screen.getByTestId("details-windows-findings")).toHaveTextContent("installed production");
  });
});