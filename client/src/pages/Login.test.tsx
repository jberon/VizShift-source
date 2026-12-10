import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Login from "./Login";

const apiRequestMock = vi.fn();
const clearMock = vi.fn();
vi.mock("@/lib/queryClient", async () => {
  return {
    apiRequest: (...args: any[]) => apiRequestMock(...args),
    queryClient: { clear: () => clearMock() },
  };
});

vi.mock("wouter", () => ({
  useLocation: () => ["/login", vi.fn()],
}));

const fetchMock = vi.fn();

function renderLogin() {
  const qc = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        gcTime: 0,
        queryFn: async ({ queryKey }) => {
          const res = await fetch(queryKey.join("/") as string, { credentials: "include" });
          if (res.status === 401) return null;
          if (!res.ok) throw new Error(`${res.status}`);
          return res.json();
        },
      },
    },
  });
  return render(
    <QueryClientProvider client={qc}>
      <Login />
    </QueryClientProvider>,
  );
}

describe("Login page", () => {
  const originalLocation = window.location;
  const originalFetch = global.fetch;

  beforeEach(() => {
    apiRequestMock.mockReset();
    clearMock.mockReset();
    fetchMock.mockReset();
    global.fetch = fetchMock as any;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { assign: vi.fn(), pathname: "/login", search: "", href: "http://localhost/login" },
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
    global.fetch = originalFetch;
  });

  it("renders title and local form when only local auth is available", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("/sso-providers")) {
        return new Response(JSON.stringify({ local: true, oidc: false, saml: false }), { status: 200 });
      }
      return new Response(null, { status: 401 });
    });
    renderLogin();
    await waitFor(() => expect(screen.getByTestId("input-username")).toBeInTheDocument());
    expect(screen.getByTestId("text-login-title")).toBeInTheDocument();
    expect(screen.getByTestId("input-password")).toBeInTheDocument();
    expect(screen.getByTestId("button-submit-login")).toBeInTheDocument();
    expect(screen.queryByTestId("button-sso-oidc")).not.toBeInTheDocument();
    expect(screen.queryByTestId("button-sso-saml")).not.toBeInTheDocument();
  });

  it("shows OIDC SSO button when oidc is enabled", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("/sso-providers")) {
        return new Response(JSON.stringify({ local: true, oidc: true, saml: false }), { status: 200 });
      }
      return new Response(null, { status: 401 });
    });
    renderLogin();
    await waitFor(() => expect(screen.getByTestId("button-sso-oidc")).toBeInTheDocument());

    fireEvent.click(screen.getByTestId("button-sso-oidc"));
    expect((window.location.assign as any)).toHaveBeenCalledWith(
      expect.stringContaining("/api/auth/oidc/login?returnTo="),
    );
  });

  it("submits local credentials, clears cache, and redirects to returnTo", async () => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { assign: vi.fn(), pathname: "/login", search: "?returnTo=/dashboard", href: "http://localhost/login?returnTo=/dashboard" },
    });
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("/sso-providers")) {
        return new Response(JSON.stringify({ local: true, oidc: false, saml: false }), { status: 200 });
      }
      return new Response(null, { status: 401 });
    });
    apiRequestMock.mockResolvedValue(new Response(null, { status: 200 }));

    renderLogin();
    await waitFor(() => expect(screen.getByTestId("input-username")).toBeInTheDocument());

    fireEvent.change(screen.getByTestId("input-username"), { target: { value: "alice" } });
    fireEvent.change(screen.getByTestId("input-password"), { target: { value: "secret123" } });
    fireEvent.click(screen.getByTestId("button-submit-login"));

    await waitFor(() =>
      expect(apiRequestMock).toHaveBeenCalledWith("POST", "/api/auth/login", {
        username: "alice",
        password: "secret123",
      }),
    );
    expect(clearMock).toHaveBeenCalled();
    expect((window.location.assign as any)).toHaveBeenCalledWith("/dashboard");
  });

  it("shows an error alert when local login fails", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("/sso-providers")) {
        return new Response(JSON.stringify({ local: true, oidc: false, saml: false }), { status: 200 });
      }
      return new Response(null, { status: 401 });
    });
    apiRequestMock.mockRejectedValue(new Error('401: {"error":"Invalid credentials"}'));

    renderLogin();
    await waitFor(() => expect(screen.getByTestId("input-username")).toBeInTheDocument());

    fireEvent.change(screen.getByTestId("input-username"), { target: { value: "alice" } });
    fireEvent.change(screen.getByTestId("input-password"), { target: { value: "wrong" } });
    fireEvent.click(screen.getByTestId("button-submit-login"));

    await waitFor(() => expect(screen.getByTestId("alert-login-error")).toBeInTheDocument());
    expect(screen.getByTestId("alert-login-error")).toHaveTextContent("Invalid credentials");
  });

  it("rejects open-redirect returnTo values and falls back to /", async () => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { assign: vi.fn(), pathname: "/login", search: "?returnTo=//evil.com", href: "http://localhost/login" },
    });
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("/sso-providers")) {
        return new Response(JSON.stringify({ local: true, oidc: false, saml: false }), { status: 200 });
      }
      return new Response(null, { status: 401 });
    });
    apiRequestMock.mockResolvedValue(new Response(null, { status: 200 }));

    renderLogin();
    await waitFor(() => expect(screen.getByTestId("input-username")).toBeInTheDocument());

    fireEvent.change(screen.getByTestId("input-username"), { target: { value: "alice" } });
    fireEvent.change(screen.getByTestId("input-password"), { target: { value: "secret123" } });
    fireEvent.click(screen.getByTestId("button-submit-login"));

    await waitFor(() => expect((window.location.assign as any)).toHaveBeenCalledWith("/"));
  });
});
