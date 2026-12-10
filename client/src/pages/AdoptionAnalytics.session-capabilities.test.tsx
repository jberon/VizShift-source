import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AdoptionAnalyticsPage from "./AdoptionAnalytics";
import { UserRoleProvider } from "@/contexts/UserRoleContext";

const { apiRequest } = vi.hoisted(() => ({ apiRequest: vi.fn() }));

vi.mock("@/lib/queryClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/queryClient")>();
  return { ...actual, apiRequest };
});
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/components/ui/dialog", async () => {
  const React = await import("react");
  const DialogContext = React.createContext({ open: false, setOpen: (_open: boolean) => {} });
  return {
    Dialog: ({ children, open, onOpenChange }: any) => (
      <DialogContext.Provider value={{ open, setOpen: onOpenChange }}>{children}</DialogContext.Provider>
    ),
    DialogTrigger: ({ children }: any) => {
      const { setOpen } = React.useContext(DialogContext);
      return React.cloneElement(children, { onClick: () => setOpen(true) });
    },
    DialogContent: ({ children }: any) => {
      const { open } = React.useContext(DialogContext);
      return open ? <section>{children}</section> : null;
    },
    DialogDescription: ({ children }: any) => <p>{children}</p>,
    DialogFooter: ({ children }: any) => <div>{children}</div>,
    DialogHeader: ({ children }: any) => <div>{children}</div>,
    DialogTitle: ({ children }: any) => <h2>{children}</h2>,
  };
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["/api/auth/me"], { role: "admin" });
  client.setQueryData(["/api/adoption-analytics"], [{
    id: "entry-1",
    dashboardName: "Existing dashboard",
    adoptionRate: 50,
  }]);
  client.setQueryData(["/api/adoption-analytics/summary"], {});
  client.setQueryData(["/api/jobs"], []);
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <UserRoleProvider>
          <AdoptionAnalyticsPage />
        </UserRoleProvider>
      </QueryClientProvider>,
    ),
  };
}

describe("Adoption Analytics session capability changes", () => {
  beforeEach(() => apiRequest.mockReset());

  it("closes and resets the create form and blocks stale create/delete actions after downgrade", async () => {
    const { client } = renderPage();
    const staleDeleteButton = screen.getByTestId("button-delete-entry-1");

    fireEvent.click(screen.getByTestId("button-add-analytics"));
    fireEvent.change(screen.getByTestId("input-dashboard-name"), {
      target: { value: "Draft dashboard" },
    });
    fireEvent.change(screen.getByTestId("input-department"), {
      target: { value: "Finance" },
    });
    const staleCreateButton = screen.getByTestId("button-submit");

    act(() => client.setQueryData<{ role: string }>(["/api/auth/me"], { role: "viewer" }));

    await waitFor(() => {
      expect(screen.queryByText("Add Adoption Analytics")).not.toBeInTheDocument();
      expect(screen.queryByTestId("button-delete-entry-1")).not.toBeInTheDocument();
    });
    fireEvent.click(staleCreateButton);
    fireEvent.click(staleDeleteButton);
    expect(apiRequest).not.toHaveBeenCalled();

    act(() => client.setQueryData<{ role: string }>(["/api/auth/me"], { role: "admin" }));
    await waitFor(() => expect(screen.getByTestId("button-add-analytics")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("button-add-analytics"));
    expect(screen.getByTestId("input-dashboard-name")).toHaveValue("");
    expect(screen.getByTestId("input-department")).toHaveValue("");
  });
});