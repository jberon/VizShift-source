import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { LogoutButton } from "./LogoutButton";
import { SESSION_ENDED_STORAGE_KEY } from "@/lib/crossTabActivity";

// Drive the /api/auth/me query state directly so each auth mode renders
// deterministically without a network (Task #285: the control is honest per
// auth mode — identity + working sign-out under real auth, "Sign-in off"
// indicator under AUTH_DISABLED / PORTAL_ONLY bypass).
let meData: unknown = null;

vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: meData }),
}));

const apiRequestMock = vi.fn();
const clearMock = vi.fn();
const toastMock = vi.fn();

vi.mock("@/lib/queryClient", () => ({
  apiRequest: (...args: any[]) => apiRequestMock(...args),
  queryClient: { clear: () => clearMock() },
  getQueryFn: () => () => null,
}));

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: toastMock }),
}));

const realUser = {
  id: "71175a8e-0000-0000-0000-000000000001",
  username: "jberon",
  role: "analyst",
  email: null,
  department: null,
  authBypassed: false,
};

const bypassedUser = {
  id: "anonymous",
  username: "anonymous",
  role: "admin",
  email: null,
  department: null,
  authBypassed: true,
};

const renderLogout = () =>
  render(
    <TooltipProvider>
      <LogoutButton />
    </TooltipProvider>,
  );

describe("LogoutButton", () => {
  const originalLocation = window.location;

  beforeEach(() => {
    meData = null;
    apiRequestMock.mockReset();
    clearMock.mockReset();
    toastMock.mockReset();
    // Task #531: the session-ended broadcast is written to real (jsdom)
    // localStorage by the un-mocked crossTabActivity lib — start clean.
    window.localStorage.clear();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { assign: vi.fn(), href: "http://localhost/" },
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });

  it("renders nothing until the auth state resolves", () => {
    const { container } = renderLogout();
    expect(container.innerHTML).toBe("");
  });

  it("bypass mode: shows the 'Sign-in off' indicator and NO logout button", () => {
    meData = bypassedUser;
    renderLogout();
    expect(screen.getByTestId("status-auth-bypassed")).toBeInTheDocument();
    expect(screen.queryByTestId("button-logout")).toBeNull();
    expect(screen.queryByTestId("chip-current-user")).toBeNull();
  });

  it("real auth: shows the username + role chip and a 'Sign out' button", () => {
    meData = realUser;
    renderLogout();
    expect(screen.getByTestId("text-current-username")).toHaveTextContent("jberon");
    expect(screen.getByTestId("text-current-role")).toHaveTextContent(/analyst/i);
    expect(screen.getByTestId("button-logout")).toBeInTheDocument();
    expect(screen.getByLabelText("Sign out")).toBeInTheDocument();
    expect(screen.queryByTestId("status-auth-bypassed")).toBeNull();
  });

  it("POSTs /api/auth/logout, clears the query cache, and navigates to /login on click", async () => {
    meData = realUser;
    apiRequestMock.mockResolvedValue(new Response(null, { status: 200 }));
    renderLogout();

    fireEvent.click(screen.getByTestId("button-logout"));

    await waitFor(() => expect(apiRequestMock).toHaveBeenCalledWith("POST", "/api/auth/logout"));
    expect(clearMock).toHaveBeenCalledOnce();
    expect((window.location.assign as any)).toHaveBeenCalledWith("/login");
    // Task #531: a CONFIRMED sign-out broadcasts the session end so every
    // sibling tab leaves its (possibly PHI-bearing) screen too.
    await waitFor(() =>
      expect(window.localStorage.getItem(SESSION_ENDED_STORAGE_KEY)).not.toBeNull(),
    );
  });

  it("shows a destructive toast when the logout call fails — and broadcasts NOTHING", async () => {
    meData = realUser;
    apiRequestMock.mockRejectedValue(new Error("500: boom"));
    renderLogout();

    fireEvent.click(screen.getByTestId("button-logout"));

    await waitFor(() => expect(toastMock).toHaveBeenCalled());
    const arg = toastMock.mock.calls[0][0];
    expect(arg.variant).toBe("destructive");
    expect(arg.description).toBe("500: boom");
    expect((window.location.assign as any)).not.toHaveBeenCalled();
    // The session was NOT confirmed destroyed (5xx/network proves nothing) —
    // a broadcast here could sign out sibling tabs of a live session.
    expect(window.localStorage.getItem(SESSION_ENDED_STORAGE_KEY)).toBeNull();
  });

  it("treats a 401 from the logout POST as a confirmed end: broadcasts, clears, redirects", async () => {
    meData = realUser;
    const alreadyGone = Object.assign(new Error("401: Authentication required"), {
      status: 401,
    });
    apiRequestMock.mockRejectedValue(alreadyGone);
    renderLogout();

    fireEvent.click(screen.getByTestId("button-logout"));

    await waitFor(() =>
      expect((window.location.assign as any)).toHaveBeenCalledWith("/login"),
    );
    expect(clearMock).toHaveBeenCalledOnce();
    expect(toastMock).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(SESSION_ENDED_STORAGE_KEY)).not.toBeNull();
  });

  it("clicking the identity chip opens a popover listing the role's permissions", async () => {
    meData = realUser;
    renderLogout();

    fireEvent.click(screen.getByTestId("chip-current-user"));

    await waitFor(() =>
      expect(screen.getByTestId("popover-role-permissions")).toBeInTheDocument(),
    );
    // Analyst list is cumulative: includes viewer-tier and analyst-tier entries.
    const list = screen.getByTestId("list-role-permissions-analyst");
    expect(list).toHaveTextContent(/download converted power bi outputs/i);
    expect(list).toHaveTextContent(/approve or reject conversions/i);
    // But never admin-tier entries.
    expect(list).not.toHaveTextContent(/manage users, roles, and invitation links/i);
  });

  it("disables the button while the request is in-flight", async () => {
    meData = realUser;
    let resolve!: (v: Response) => void;
    apiRequestMock.mockReturnValue(new Promise<Response>((r) => { resolve = r; }));
    renderLogout();

    const btn = screen.getByTestId("button-logout") as HTMLButtonElement;
    fireEvent.click(btn);
    await waitFor(() => expect(btn).toBeDisabled());

    resolve(new Response(null, { status: 200 }));
  });
});
