/**
 * Task #433 — certificate expiry on the Probe credentials tab.
 *
 * Certificate-mode Fabric credentials stop signing in the moment their
 * cert's notAfter passes; the row must warn BEFORE that happens:
 *  - inside the shared ~30-day window → amber "cert expires in Nd" badge
 *  - past notAfter → destructive "cert expired <date>" badge
 *  - comfortably in the future → plain muted expiry date (no alarm)
 *  - legacy rows without a known expiry → muted "expiry unknown —
 *    re-save" hint (Task #436), never a fabricated date or an alarm
 *  - editing such a row → the dialog's certificate field repeats the
 *    nudge: re-paste, a blank field keeps the unreadable cert (Task #438)
 *
 * Same harness conventions as QvdRegistry.setup.test.tsx (mocked
 * react-query with per-key stable results; heavy siblings mocked out).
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

const DAY_MS = 86_400_000;
const FP_EXPIRED = "fabric_warehouse:old.datawarehouse.fabric.microsoft.com:1433";
const FP_SOON = "fabric_warehouse:soon.datawarehouse.fabric.microsoft.com:1433";
const FP_OK = "fabric_warehouse:ok.datawarehouse.fabric.microsoft.com:1433";
const FP_LEGACY = "fabric_warehouse:legacy.datawarehouse.fabric.microsoft.com:1433";

function fabricCertRow(fingerprint: string, host: string, certificateNotAfter: string | null) {
  return {
    fingerprint,
    kind: "fabric_warehouse",
    host,
    port: 1433,
    user: "client-id-guid",
    hasDatabase: false,
    trustServerCertificate: false,
    allowPlaintext: false,
    hasTenantId: true,
    authMode: "certificate",
    hasCertificate: true,
    certificateNotAfter,
    updatedAt: "2026-08-01T00:00:00.000Z",
    updatedBy: "alice",
    coversRegistryEntries: 1,
    lastProbe: null,
  };
}

const CREDS_FIXTURE = {
  credentials: [
    fabricCertRow(FP_EXPIRED, "old.datawarehouse.fabric.microsoft.com",
      new Date(Date.now() - 5 * DAY_MS).toISOString()),
    fabricCertRow(FP_SOON, "soon.datawarehouse.fabric.microsoft.com",
      new Date(Date.now() + 10.5 * DAY_MS).toISOString()),
    // Far outside the warning window AND fixed, so this test never ages.
    fabricCertRow(FP_OK, "ok.datawarehouse.fabric.microsoft.com",
      "2076-08-08T12:21:09.000Z"),
    // Legacy row: PEM stored before expiry extraction existed and
    // unparseable at list time — expiry honestly unknown.
    fabricCertRow(FP_LEGACY, "legacy.datawarehouse.fabric.microsoft.com", null),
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
      return stableResult(key, CREDS_FIXTURE);
    }
    if (key.startsWith("/api/admin/qvd-registry/health-trend")) {
      return stableResult(key, { days: [], windowDays: 30 });
    }
    if (key.startsWith("/api/admin/qvd-registry")) {
      return stableResult(key, { entries: [] });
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

import QvdRegistryPage from "./QvdRegistry";

beforeEach(() => {
  queryResults.clear();
  window.history.replaceState({}, "", "/admin/qvd-registry?tab=probe-creds");
});

describe("probe credential rows — certificate expiry (Task #433)", () => {
  it("expired cert shows a destructive badge with the lapse date", () => {
    render(<QvdRegistryPage />);
    const badge = screen.getByTestId(`badge-cert-expired-${FP_EXPIRED}`);
    expect(badge.textContent).toMatch(/cert expired/i);
    // The date is on the badge so the admin sees WHEN it lapsed.
    const expected = new Date(
      CREDS_FIXTURE.credentials[0].certificateNotAfter as string,
    ).toLocaleDateString();
    expect(badge.textContent).toContain(expected);
  });

  it("cert inside the ~30-day window shows an amber countdown badge", () => {
    render(<QvdRegistryPage />);
    const badge = screen.getByTestId(`badge-cert-expiring-${FP_SOON}`);
    expect(badge.textContent).toMatch(/cert expires in 10d/i);
    expect(badge.className).toMatch(/amber/);
    // A near-expiry cert is a warning, never the destructive style.
    expect(badge.className).not.toMatch(/destructive/);
  });

  it("far-future cert shows the plain expiry date with no alarm badge", () => {
    render(<QvdRegistryPage />);
    const note = screen.getByTestId(`text-cert-expiry-${FP_OK}`);
    expect(note.textContent).toMatch(/cert expires/i);
    expect(note.textContent).toContain(
      new Date("2076-08-08T12:21:09.000Z").toLocaleDateString(),
    );
    expect(screen.queryByTestId(`badge-cert-expiring-${FP_OK}`)).toBeNull();
    expect(screen.queryByTestId(`badge-cert-expired-${FP_OK}`)).toBeNull();
    // Known expiry ⇒ no "expiry unknown" hint either (Task #436).
    expect(screen.queryByTestId(`text-cert-expiry-unknown-${FP_OK}`)).toBeNull();
  });

  it("legacy rows with unknown expiry show a muted re-save hint — no fabricated dates, no alarm (Task #436)", () => {
    render(<QvdRegistryPage />);
    // Row itself is present…
    expect(screen.getByTestId(`row-probe-cred-${FP_LEGACY}`)).toBeInTheDocument();
    // …with a muted hint that tells the admin expiry warnings are off for
    // this row and that re-saving the credential fixes it.
    const hint = screen.getByTestId(`text-cert-expiry-unknown-${FP_LEGACY}`);
    expect(hint.textContent).toMatch(/expiry unknown/i);
    expect(hint.textContent).toMatch(/re-save/i);
    // Muted styling, never the alarm treatments.
    expect(hint.className).toMatch(/text-muted-foreground/);
    expect(hint.className).not.toMatch(/destructive|amber/);
    // And none of the date-bearing affordances render — no fabricated dates.
    expect(screen.queryByTestId(`badge-cert-expired-${FP_LEGACY}`)).toBeNull();
    expect(screen.queryByTestId(`badge-cert-expiring-${FP_LEGACY}`)).toBeNull();
    expect(screen.queryByTestId(`text-cert-expiry-${FP_LEGACY}`)).toBeNull();
  });
});

describe("edit dialog certificate nudge (Task #438)", () => {
  it("unknown-expiry credential: the certificate field nudges to re-paste (blank keeps the old cert)", () => {
    render(<QvdRegistryPage />);
    fireEvent.click(screen.getByTestId(`button-edit-cred-${FP_LEGACY}`));
    // Certificate-mode credential ⇒ the PEM field renders…
    expect(screen.getByTestId("input-probe-certificate-pem")).toBeInTheDocument();
    // …with the muted nudge: the row hint said "re-save", so the dialog
    // must say that Save with a blank field keeps the old certificate
    // whose expiry can't be read (otherwise the hint never clears).
    const nudge = screen.getByTestId("text-cert-expiry-unknown-repaste-nudge");
    expect(nudge.textContent).toMatch(/expiry warnings/i);
    expect(nudge.textContent).toMatch(/paste the certificate again/i);
    expect(nudge.textContent).toMatch(/keeps the old one/i);
    // Muted like the row hint — informational, never an alarm.
    expect(nudge.className).toMatch(/text-muted-foreground/);
    expect(nudge.className).not.toMatch(/destructive|amber/);
  });

  it("known-expiry credential: no extra dialog copy", () => {
    render(<QvdRegistryPage />);
    fireEvent.click(screen.getByTestId(`button-edit-cred-${FP_OK}`));
    // Same certificate field…
    expect(screen.getByTestId("input-probe-certificate-pem")).toBeInTheDocument();
    // …but no nudge: expiry is known, warnings already work for this row.
    expect(screen.queryByTestId("text-cert-expiry-unknown-repaste-nudge")).toBeNull();
  });
});
