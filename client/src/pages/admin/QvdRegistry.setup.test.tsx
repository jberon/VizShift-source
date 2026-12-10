/**
 * Task #415 — guided connection setup with prerequisites shown first.
 *
 * Proves the four Done-looks-like behaviors at the form level:
 *  - creating an entry opens on a prerequisite checklist (kind picked first,
 *    each item says who to ask); Continue reveals the form with schema
 *    pre-filled to the kind's convention (dbo/public tracked default)
 *  - ?create=<basename> deep link (supply chain "Map in registry") prefills
 *    the filename pattern and is stripped from the URL — never re-typed
 *  - edit / saved values stay authoritative: no checklist detour, no
 *    rewritten fields; kind-aware visibility hides irrelevant inputs but a
 *    field with a value always stays visible
 *  - nothing asked twice: a row's "Add credentials" derives the fingerprint
 *    AND inherits the entry's database; "Copy for IT ticket" renders the
 *    manifest-driven gateway text without the admin writing it from memory
 */
import { vi, describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { createElement } from "react";

vi.mock("wouter", () => ({
  Link: ({ children, ...props }: any) => {
    const { href, to, ...rest } = props;
    return createElement("a", { ...rest, href: href || to || "#" }, children);
  },
  useLocation: () => ["/admin/qvd-registry", vi.fn()],
}));

// Per-key stable results (fresh objects every call risk render loops in
// pages with data-dependent effects — same rule as the shared page harness).
const queryResults = new Map<string, any>();
function stableResult(key: string, data: any) {
  let r = queryResults.get(key);
  if (!r) {
    r = { data, isLoading: false, isError: false, error: null, refetch: vi.fn() };
    queryResults.set(key, r);
  }
  return r;
}

const ENTRIES_FIXTURE = {
  entries: [
    {
      id: "reg-match",
      filenamePattern: "Sales_2024.qvd",
      upstreamKind: "sql_server",
      // No schema on purpose: edit mode must NOT inject the dbo default.
      upstreamConfig: { server: "warehouse", database: "EDW", table: "fact_sales" },
      notes: null,
      createdBy: null,
      createdAt: "2026-08-01T00:00:00.000Z",
      updatedAt: "2026-08-01T00:00:00.000Z",
      lastStatus: null,
      lastMessage: null,
      lastCheckedAt: null,
      lastDurationMs: null,
    },
    {
      id: "reg-csv",
      filenamePattern: "Ref.qvd",
      upstreamKind: "csv",
      upstreamConfig: { filePath: "\\\\corp\\share\\ref.csv" },
      notes: null,
      createdBy: null,
      createdAt: "2026-08-01T00:00:00.000Z",
      updatedAt: "2026-08-01T00:00:00.000Z",
      lastStatus: null,
      lastMessage: null,
      lastCheckedAt: null,
      lastDurationMs: null,
    },
  ],
};

vi.mock("@tanstack/react-query", () => ({
  useQuery: (options?: any) => {
    const key = options && Array.isArray(options.queryKey) ? String(options.queryKey[0]) : "";
    if (key.startsWith("/api/admin/qvd-registry/suggestions")) {
      return stableResult(key, { suggestions: [] });
    }
    if (key.startsWith("/api/admin/qvd-registry/rebind-suggestions")) {
      return stableResult(key, { suggestions: [] });
    }
    if (key.startsWith("/api/admin/qvd-registry/probe-credentials")) {
      return stableResult(key, { credentials: [] });
    }
    if (key.startsWith("/api/admin/qvd-registry/health-trend")) {
      return stableResult(key, { days: [], windowDays: 30 });
    }
    if (key.startsWith("/api/admin/qvd-registry")) {
      return stableResult(key, ENTRIES_FIXTURE);
    }
    return stableResult(key || "(none)", undefined);
  },
  useMutation: () => ({
    mutate: vi.fn(),
    mutateAsync: vi.fn(),
    isPending: false,
    isError: false,
    isSuccess: false,
    reset: vi.fn(),
  }),
  useQueryClient: () => ({ invalidateQueries: vi.fn(), setQueryData: vi.fn() }),
}));

vi.mock("@/lib/queryClient", () => ({
  apiRequest: vi.fn().mockResolvedValue({}),
  queryClient: { invalidateQueries: vi.fn() },
  getQueryFn: () => vi.fn().mockResolvedValue([]),
}));

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

// Heavy sibling features with their own suites — not under test here.
vi.mock("@/components/RetargetDialog", () => ({
  RetargetDialog: () => null,
  SQL_ENDPOINT_KINDS: ["sql_server", "fabric_warehouse", "postgres", "mysql"],
}));

vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: any) => children,
  BarChart: ({ children }: any) => children,
  Bar: () => null,
  XAxis: () => null,
  YAxis: () => null,
  Tooltip: () => null,
  Legend: () => null,
  CartesianGrid: () => null,
}));

import QvdRegistryPage, {
  nextFormForKindChange,
  visibleUpstreamFields,
  kindGatewayLine,
  EMPTY_FORM,
  type FormState,
} from "./QvdRegistry";

function setUrl(pathAndSearch: string) {
  window.history.replaceState({}, "", pathAndSearch);
}

const writeText = vi.fn().mockResolvedValue(undefined);

beforeEach(() => {
  queryResults.clear();
  writeText.mockClear();
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
  setUrl("/admin/qvd-registry");
});

describe("guided create — prerequisites first", () => {
  it("opens on the checklist; Continue reveals the form with schema defaulted", () => {
    render(<QvdRegistryPage />);
    fireEvent.click(screen.getByTestId("button-add-entry"));

    const panel = screen.getByTestId("panel-prereqs");
    // sql_server checklist: gateway machine + read-only account, each with
    // a who-to-ask affordance.
    expect(panel.textContent).toMatch(/on-premises data gateway/i);
    expect(panel.textContent).toMatch(/read-only/i);
    expect(panel.textContent).toMatch(/ask:/i);
    expect(panel.textContent).toMatch(/DBA/);
    // The field grid is NOT shown yet.
    expect(screen.queryByTestId("input-pattern")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("button-prereq-continue"));

    expect(screen.getByTestId("input-pattern")).toBeInTheDocument();
    // Tracked default: sql_server convention.
    expect(screen.getByTestId("input-schema")).toHaveValue("dbo");
    // Irrelevant inputs for sql_server stay hidden — fewer decisions.
    expect(screen.queryByTestId("input-dsn")).not.toBeInTheDocument();
    expect(screen.queryByTestId("input-tns")).not.toBeInTheDocument();
    expect(screen.queryByTestId("input-service-name")).not.toBeInTheDocument();
    expect(screen.queryByTestId("input-filepath")).not.toBeInTheDocument();
    // The checklist stays one click away.
    expect(screen.getByTestId("button-prereq-back")).toBeInTheDocument();
  });

  it("?create= deep link prefills the pattern and strips the param", () => {
    setUrl("/admin/qvd-registry?tab=mappings&create=Ref%20Data.qvd");
    render(<QvdRegistryPage />);

    // Guided dialog auto-opened on the prerequisite step…
    expect(screen.getByTestId("panel-prereqs")).toBeInTheDocument();
    // …and the transient param is gone (same convention as ?file=/?entry=).
    expect(window.location.search).toBe("?tab=mappings");

    fireEvent.click(screen.getByTestId("button-prereq-continue"));
    expect(screen.getByTestId("input-pattern")).toHaveValue("Ref Data.qvd");
  });
});

describe("saved values stay authoritative", () => {
  it("edit skips the checklist and never injects the schema default", () => {
    render(<QvdRegistryPage />);
    fireEvent.click(screen.getByTestId("button-edit-reg-match"));

    expect(screen.queryByTestId("panel-prereqs")).not.toBeInTheDocument();
    expect(screen.getByTestId("input-pattern")).toHaveValue("Sales_2024.qvd");
    // Entry was saved without a schema — the guided dbo default must NOT
    // appear here (saved values authoritative).
    expect(screen.getByTestId("input-schema")).toHaveValue("");
    expect(screen.queryByTestId("button-prereq-back")).not.toBeInTheDocument();
  });

  it("kind-aware visibility: csv entry shows the file path, hides DB-only fields", () => {
    render(<QvdRegistryPage />);
    fireEvent.click(screen.getByTestId("button-edit-reg-csv"));

    expect(screen.getByTestId("input-filepath")).toHaveValue("\\\\corp\\share\\ref.csv");
    expect(screen.queryByTestId("input-server")).not.toBeInTheDocument();
    expect(screen.queryByTestId("input-database")).not.toBeInTheDocument();
    expect(screen.queryByTestId("input-schema")).not.toBeInTheDocument();
    expect(screen.queryByTestId("input-dsn")).not.toBeInTheDocument();
  });
});

describe("nothing asked twice", () => {
  it("row 'Add credentials' derives the fingerprint and inherits the database", () => {
    render(<QvdRegistryPage />);
    fireEvent.click(screen.getByTestId("button-add-creds-reg-match"));

    expect(screen.getByTestId("input-probe-fingerprint")).toHaveValue(
      "sql_server:warehouse:1433",
    );
    expect(screen.getByTestId("input-probe-database")).toHaveValue("EDW");
    expect(screen.getByText(/inherited from the registry entry/i)).toBeInTheDocument();
  });

  it("switching Entra mode across the managed-identity boundary clears the identity field (Task #418)", () => {
    render(<QvdRegistryPage />);
    fireEvent.click(screen.getByTestId("button-add-creds-reg-match"));
    fireEvent.change(screen.getByTestId("input-probe-fingerprint"), {
      target: { value: "fabric_warehouse:ws.datawarehouse.fabric.microsoft.com:1433" },
    });
    fireEvent.change(screen.getByTestId("input-probe-user"), {
      target: { value: "app-registration-client-id" },
    });
    // Crossing INTO default_azure: the same value would silently become a
    // user-assigned managed-identity client ID — must clear.
    fireEvent.click(screen.getByTestId("radio-fabric-auth-default_azure"));
    expect(screen.getByTestId("input-probe-user")).toHaveValue("");
    // Staying within the app-registration family keeps the typed value.
    fireEvent.click(screen.getByTestId("radio-fabric-auth-client_secret"));
    fireEvent.change(screen.getByTestId("input-probe-user"), {
      target: { value: "same-app-client-id" },
    });
    fireEvent.click(screen.getByTestId("radio-fabric-auth-certificate"));
    expect(screen.getByTestId("input-probe-user")).toHaveValue("same-app-client-id");
  });

  it("'Copy for IT ticket' renders the manifest-driven gateway text", async () => {
    render(<QvdRegistryPage />);
    fireEvent.click(screen.getByTestId("button-ticket-reg-match"));

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const text = writeText.mock.calls[0][0] as string;
    expect(text).toContain("Replaces Qlik QVD: Sales_2024.qvd");
    expect(text).toContain('server "warehouse" and database "EDW"');
    expect(text).toContain("EXACTLY");
    expect(text).toContain("TCP 1433");
  });
});

describe("nextFormForKindChange — tracked schema default", () => {
  // `tracked` is the component's explicit touched flag (create mode +
  // schema never edited) — NOT a value comparison. An admin who
  // deliberately types "dbo" or deliberately clears the field has spoken,
  // even though the value looks like a default.
  const base: FormState = { ...EMPTY_FORM, schema: "dbo" };

  it("while tracked (never edited), schema follows the kind convention", () => {
    const pg = nextFormForKindChange(base, "postgres", true);
    expect(pg.schema).toBe("public");
    // mysql has no schema convention — tracked default clears.
    expect(nextFormForKindChange(pg, "mysql", true).schema).toBe("");
    expect(nextFormForKindChange({ ...base, schema: "" }, "postgres", true).schema).toBe(
      "public",
    );
  });

  it("once touched (or edit/accept), explicit input is never rewritten — even default-looking values", () => {
    // Deliberately typed "dbo" → kind switch keeps it.
    expect(nextFormForKindChange(base, "postgres", false).schema).toBe("dbo");
    // Deliberately cleared → stays cleared, no default re-injected.
    expect(nextFormForKindChange({ ...base, schema: "" }, "postgres", false).schema).toBe("");
    // Custom value untouched; the kind itself still switches.
    expect(nextFormForKindChange({ ...base, schema: "sales" }, "mysql", false).schema).toBe(
      "sales",
    );
    expect(nextFormForKindChange(base, "postgres", false).upstreamKind).toBe("postgres");
  });
});

describe("rest kind form helpers (Task #468)", () => {
  it("rest shows url + header names, hides DB/file/query — stale values stay visible", () => {
    const vis = visibleUpstreamFields("rest", EMPTY_FORM);
    expect(vis.url).toBe(true);
    expect(vis.headers).toBe(true);
    expect(vis.server).toBe(false);
    expect(vis.database).toBe(false);
    expect(vis.table).toBe(false);
    expect(vis.filePath).toBe(false);
    // A SQL override is meaningless against an HTTP endpoint.
    expect(vis.query).toBe(false);
    // Stale-field principle: a non-empty value must stay visible so it can
    // never be submitted invisibly or become unclearable.
    const stale = visibleUpstreamFields("rest", {
      ...EMPTY_FORM,
      server: "edw",
      query: "select 1",
    });
    expect(stale.server).toBe(true);
    expect(stale.query).toBe(true);
    // Non-rest kinds: query stays visible, url appears only with a value.
    expect(visibleUpstreamFields("sql_server", EMPTY_FORM).query).toBe(true);
    expect(visibleUpstreamFields("sql_server", EMPTY_FORM).url).toBe(false);
    expect(
      visibleUpstreamFields("sql_server", { ...EMPTY_FORM, url: "https://api.example.org" }).url,
    ).toBe(true);
  });

  it("kindGatewayLine for rest talks about endpoints, not file shares", () => {
    const line = kindGatewayLine("rest");
    expect(line).toMatch(/gateway/i);
    expect(line).toMatch(/endpoint/);
    expect(line).not.toMatch(/file/i);
  });
});
