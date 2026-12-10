/**
 * Task #405 — registry tab deep links + suggestion-row highlight.
 *
 * The supply-chain page links to /admin/qvd-registry?tab=suggestions&file=<basename>
 * when a pending suggestion exists for the file. This suite proves:
 *   - ?tab= opens the requested tab; unknown/absent values fall back to Mappings
 *   - ?file= highlights exactly the suggestion row(s) whose pattern covers the
 *     basename (same shared matcher as the server's suggestion↔file join)
 *   - the transient ?file= param is stripped from the URL after mount
 *
 * Task #409 — mapped-file counterpart: "View mapping" links carry
 * ?tab=mappings&entry=<id> (the covering entry the server's lookup picked),
 * and the Mappings tab highlights exactly that row. Unknown ids highlight
 * nothing; the transient ?entry= param is stripped the same way.
 */
import { vi, describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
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

const SUGGESTIONS_FIXTURE = {
  suggestions: [
    {
      id: "sug-match",
      // Glob pattern on purpose: proves the highlight runs the real shared
      // matcher, not an equality check on the raw ?file= string.
      filenamePattern: "Sales_*.qvd",
      upstreamKind: "sql_server",
      upstreamConfig: { server: "warehouse", database: "EDW", table: "fact_sales" },
      confidence: "high",
      status: "pending",
      sourceJobId: "aaaaaaaa-1111-2222-3333-444444444444",
      sourceLine: 12,
    },
    {
      id: "sug-other",
      filenamePattern: "Inventory.qvd",
      upstreamKind: "postgres",
      upstreamConfig: { server: "pg", database: "ops", table: "inventory" },
      confidence: "medium",
      status: "pending",
      sourceJobId: "bbbbbbbb-1111-2222-3333-444444444444",
      sourceLine: 40,
    },
  ],
};

// Two registry rows so the ?entry= highlight can prove it picks exactly
// the referenced row, not every row (Task #409).
const ENTRIES_FIXTURE = {
  entries: [
    {
      id: "reg-match",
      filenamePattern: "Sales_2024.qvd",
      upstreamKind: "sql_server",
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
      id: "reg-other",
      filenamePattern: "Inventory.qvd",
      upstreamKind: "postgres",
      upstreamConfig: { server: "pg", database: "ops", table: "inventory" },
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
      return stableResult(key, SUGGESTIONS_FIXTURE);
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

// Heavy sibling feature with its own test suite — not under test here.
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

import QvdRegistryPage, { initialRegistryTab } from "./QvdRegistry";

function setUrl(pathAndSearch: string) {
  window.history.replaceState({}, "", pathAndSearch);
}

beforeEach(() => {
  queryResults.clear();
  setUrl("/admin/qvd-registry");
});

describe("initialRegistryTab", () => {
  it("returns known tab values and falls back to mappings otherwise", () => {
    expect(initialRegistryTab("?tab=suggestions")).toBe("suggestions");
    expect(initialRegistryTab("?tab=health")).toBe("health");
    expect(initialRegistryTab("?tab=bulk")).toBe("bulk");
    expect(initialRegistryTab("?tab=probe-creds")).toBe("probe-creds");
    expect(initialRegistryTab("?tab=mappings")).toBe("mappings");
    expect(initialRegistryTab("?tab=bogus")).toBe("mappings");
    expect(initialRegistryTab("")).toBe("mappings");
    expect(initialRegistryTab("?file=x.qvd")).toBe("mappings");
  });
});

describe("QvdRegistry deep links", () => {
  it("opens the Suggestions tab from ?tab=suggestions and highlights the ?file= row", () => {
    setUrl("/admin/qvd-registry?tab=suggestions&file=Sales_2024.qvd");
    render(<QvdRegistryPage />);

    // Suggestions tab content is active…
    expect(screen.getByText("Suggested Mappings")).toBeInTheDocument();
    // …and the mappings tab content is not.
    expect(screen.queryByText("QVD Source Registry")).not.toBeInTheDocument();

    // The row whose pattern covers the file is highlighted; the other is not.
    expect(screen.getByTestId("row-suggestion-sug-match")).toHaveAttribute(
      "data-highlighted",
      "true",
    );
    expect(screen.getByTestId("row-suggestion-sug-other")).not.toHaveAttribute(
      "data-highlighted",
    );

    // The transient ?file= param is stripped; ?tab= survives.
    expect(window.location.search).toBe("?tab=suggestions");
  });

  it("falls back to the Mappings tab for unknown ?tab= values", () => {
    setUrl("/admin/qvd-registry?tab=nonsense");
    render(<QvdRegistryPage />);

    expect(screen.getByText("QVD Source Registry")).toBeInTheDocument();
    expect(screen.queryByText("Suggested Mappings")).not.toBeInTheDocument();
  });

  it("opens the Probe credentials tab from ?tab=probe-creds", () => {
    setUrl("/admin/qvd-registry?tab=probe-creds");
    render(<QvdRegistryPage />);

    expect(screen.queryByText("QVD Source Registry")).not.toBeInTheDocument();
    // Probe-creds panel renders its own content (empty-state or table).
    expect(screen.getByTestId("tab-probe-creds")).toHaveAttribute("data-state", "active");
  });

  // Task #410 — the reverse direction: clicking a tab writes ?tab= back
  // into the address bar via replaceState (no history growth, no remount),
  // so the copied URL always points at the tab on screen.
  it("mirrors tab clicks into ?tab= via replaceState", () => {
    setUrl("/admin/qvd-registry");
    render(<QvdRegistryPage />);
    const historyBefore = window.history.length;

    // Radix tab triggers activate on mousedown.
    fireEvent.mouseDown(screen.getByTestId("tab-health-trend"));

    expect(screen.getByTestId("tab-health-trend")).toHaveAttribute("data-state", "active");
    expect(window.location.search).toBe("?tab=health");
    expect(window.history.length).toBe(historyBefore);

    fireEvent.mouseDown(screen.getByTestId("tab-probe-creds"));

    expect(window.location.search).toBe("?tab=probe-creds");
    expect(window.history.length).toBe(historyBefore);
  });

  it("highlights nothing when ?file= matches no pending suggestion", () => {
    setUrl("/admin/qvd-registry?tab=suggestions&file=unrelated.qvd");
    render(<QvdRegistryPage />);

    expect(screen.getByTestId("row-suggestion-sug-match")).not.toHaveAttribute(
      "data-highlighted",
    );
    expect(screen.getByTestId("row-suggestion-sug-other")).not.toHaveAttribute(
      "data-highlighted",
    );
  });

  it("opens the Mappings tab and highlights exactly the ?entry= row", () => {
    setUrl("/admin/qvd-registry?tab=mappings&entry=reg-match");
    render(<QvdRegistryPage />);

    expect(screen.getByText("QVD Source Registry")).toBeInTheDocument();
    expect(screen.getByTestId("row-entry-reg-match")).toHaveAttribute(
      "data-highlighted",
      "true",
    );
    expect(screen.getByTestId("row-entry-reg-other")).not.toHaveAttribute(
      "data-highlighted",
    );

    // The transient ?entry= param is stripped; ?tab= survives.
    expect(window.location.search).toBe("?tab=mappings");
  });

  it("highlights no mapping row when ?entry= matches no registry entry", () => {
    setUrl("/admin/qvd-registry?tab=mappings&entry=deleted-since");
    render(<QvdRegistryPage />);

    expect(screen.getByTestId("row-entry-reg-match")).not.toHaveAttribute(
      "data-highlighted",
    );
    expect(screen.getByTestId("row-entry-reg-other")).not.toHaveAttribute(
      "data-highlighted",
    );
    // The bogus param is still stripped so back-nav stays clean.
    expect(window.location.search).toBe("?tab=mappings");
  });
});
