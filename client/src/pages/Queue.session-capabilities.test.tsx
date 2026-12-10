import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Queue from "./Queue";
import { UserRoleProvider } from "@/contexts/UserRoleContext";

const { apiRequest } = vi.hoisted(() => ({ apiRequest: vi.fn() }));

vi.mock("@/lib/queryClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/queryClient")>();
  return { ...actual, apiRequest, pollingInterval: () => false };
});
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/contexts/DemoModeContext", () => ({ useDemoMode: () => ({ isDemoMode: false }) }));
vi.mock("wouter", () => ({ Link: ({ children }: any) => <>{children}</> }));
vi.mock("@/components/ConversionReport", () => ({ ConversionReportDialog: () => null }));
vi.mock("@/components/ConversionQueue", () => ({
  ConversionQueue: ({ jobs, onDeploy }: any) => (
    <div>
      {jobs.map((job: any) => (
        <button key={job.id} data-testid={`open-deploy-${job.id}`} onClick={() => onDeploy?.(job)}>
          Deploy {job.name}
        </button>
      ))}
    </div>
  ),
}));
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
vi.mock("@/components/ui/select", () => ({
  Select: ({ children, value, onValueChange }: any) => (
    <select value={value} onChange={(event) => onValueChange(event.target.value)}>
      <option value="" />
      {children}
    </select>
  ),
  SelectContent: ({ children }: any) => <>{children}</>,
  SelectItem: ({ children, value }: any) => <option value={value}>{children}</option>,
  SelectTrigger: ({ children, ...props }: any) => <span {...props}>{children}</span>,
  SelectValue: () => null,
}));

const job = {
  id: "job-1",
  name: "Sales",
  status: "completed",
  sourceFileName: "sales.qvf",
  sourceFileType: "qvf",
  priority: "normal",
  tags: [],
};

function renderQueue() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["/api/auth/me"], { role: "analyst" });
  client.setQueryData(["/api/jobs"], [job]);
  client.setQueryData(["/api/categories"], { categories: [], tags: [] });
  client.setQueryData(["/api/autopilot/status"], undefined);
  client.setQueryData(["/api/integrations"], [
    { id: "qlik-1", name: "Qlik", type: "qlik_cloud" },
    { id: "pbi-1", name: "Power BI", type: "power_bi" },
  ]);
  client.setQueryData(["/api/qlik-apps", "qlik-1"], [
    { qlikAppId: "app-1", name: "Qlik Sales" },
  ]);
  client.setQueryData(["/api/powerbi-workspaces", "pbi-1"], [
    { workspaceId: "workspace-1", name: "Finance" },
  ]);
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <UserRoleProvider>
          <Queue />
        </UserRoleProvider>
      </QueryClientProvider>,
    ),
  };
}

describe("Queue session capability changes", () => {
  beforeEach(() => apiRequest.mockReset());

  it("closes and clears privileged dialogs and blocks stale mutations after downgrade", async () => {
    const { client } = renderQueue();

    fireEvent.click(screen.getByTestId("button-import-qlik"));
    fireEvent.change(screen.getByTestId("select-qlik-connection").closest("select")!, {
      target: { value: "qlik-1" },
    });
    await waitFor(() => expect(screen.getByTestId("checkbox-app-app-1")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("checkbox-app-app-1"));
    const staleImportButton = screen.getByTestId("button-import-selected");

    fireEvent.click(screen.getByTestId("open-deploy-job-1"));
    fireEvent.change(screen.getByTestId("select-pbi-connection").closest("select")!, {
      target: { value: "pbi-1" },
    });
    await waitFor(() => expect(screen.getByTestId("select-workspace")).toBeInTheDocument());
    fireEvent.change(screen.getByTestId("select-workspace").closest("select")!, {
      target: { value: "workspace-1" },
    });
    const staleDeployButton = screen.getByTestId("button-deploy");

    act(() => client.setQueryData<{ role: string }>(["/api/auth/me"], { role: "viewer" }));

    await waitFor(() => {
      expect(screen.queryByText("Import from Qlik")).not.toBeInTheDocument();
      expect(screen.queryByText("Deploy to Power BI")).not.toBeInTheDocument();
    });
    fireEvent.click(staleImportButton);
    fireEvent.click(staleDeployButton);
    expect(apiRequest).not.toHaveBeenCalled();

    act(() => client.setQueryData<{ role: string }>(["/api/auth/me"], { role: "analyst" }));
    await waitFor(() => expect(screen.getByTestId("button-import-qlik")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("button-import-qlik"));
    expect(screen.getByTestId("select-qlik-connection").closest("select")).toHaveValue("");
    expect(screen.queryByTestId("checkbox-app-app-1")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("open-deploy-job-1"));
    expect(screen.getByTestId("select-pbi-connection").closest("select")).toHaveValue("");
    expect(screen.queryByTestId("select-workspace")).not.toBeInTheDocument();
  });
});