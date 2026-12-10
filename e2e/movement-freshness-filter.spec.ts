/**
 * Data Movement — "Landing freshness" filter (Task #505, pins Task #500).
 *
 * The filter is a Radix Select, which jsdom can't drive (portal +
 * pointer-capture — see .agents/memory), so the unit suite pins the badge
 * text, the stale-scoped button, and the no-stale sentence, while THIS spec
 * verifies the actual interaction in a real browser: open the dropdown,
 * pick each verdict, and confirm the table narrows to exactly that subset —
 * a regression here would silently show operators the wrong rows.
 *
 * Seeding strategy: freshness verdicts derive from persisted movement facts
 * (Completed runs, run-keyed verified arrivals, QVD copy timestamps), which
 * can't be conjured through public APIs without a live Fabric tenant. The
 * status endpoint is therefore route-mocked with a payload whose freshness
 * objects are built by the REAL shared assessor (assessLandingFreshness) —
 * the exact function the server uses — so verdicts and notes stay honest to
 * production vocabulary. The client renders server-sent claims verbatim and
 * never re-derives them, so the mocked boundary is the same one production
 * crosses. Server-side assessment is unit-tested elsewhere.
 *
 * Nothing is persisted (the only mutation-free page read is mocked), so no
 * cleanup is needed and the spec is parallel-safe by construction.
 */
import { expect, test, type Page } from "@playwright/test";
import { ADMIN_PASSWORD, ADMIN_USERNAME } from "./fixtures/auth";
import {
  assessLandingFreshness,
  MOVEMENT_FRESHNESS_FILTERS,
  MOVEMENT_NO_STALE_MESSAGE,
  type MovementFreshnessAssessment,
} from "../shared/movementFreshness";

const XHR = { "X-Requested-With": "XMLHttpRequest" } as const;

/** Deterministic "now" for the assessor — keeps ages/verdicts stable. */
const NOW_MS = Date.parse("2026-08-23T12:00:00.000Z");

const IDS = {
  stale: "e2efm-stale",
  fresh: "e2efm-fresh",
  unknown: "e2efm-unknown",
  unassessed: "e2efm-unassessed",
} as const;

/** Filter labels come from the shared vocabulary (single source). */
const FILTER_LABEL = Object.fromEntries(
  MOVEMENT_FRESHNESS_FILTERS.map((f) => [f.value, f.label]),
) as Record<string, string>;

/** A Completed run + matching verified arrival (what freshness anchors to). */
function completedState(runId: string, checkedAt: string, rows: number) {
  return {
    itemId: `item-${runId}`,
    displayName: `Move e2e ${runId}`,
    workspaceId: "00000000-0000-0000-0000-0000000e2e00",
    createdAt: "2026-08-01T00:00:00.000Z",
    sourceBinding: "bound",
    lastRun: {
      jobInstanceId: runId,
      status: "Completed",
      startedAt: "2026-08-20T09:00:00.000Z",
      startTimeUtc: "2026-08-20T09:00:00.000Z",
      endTimeUtc: "2026-08-20T09:05:00.000Z",
    },
    verification: {
      verdict: "verified",
      jobInstanceId: runId,
      checkedAt,
      destinationTable: "dbo.e2e_landing",
      destinationBasis: "landing_suggestion",
      countedRows: rows,
      expectedRows: rows,
      expectedBasis: "qvd_header",
    },
  };
}

/** Run the real assessor and fail loudly if the fixture drifts off-verdict. */
function assessOrThrow(
  expected: "stale" | "fresh" | "unknown",
  input: Parameters<typeof assessLandingFreshness>[0],
): MovementFreshnessAssessment {
  const a = assessLandingFreshness(input);
  if (!a || a.verdict !== expected) {
    throw new Error(
      `fixture drift: expected a ${expected} verdict from assessLandingFreshness, got ${a ? a.verdict : "null"}`,
    );
  }
  return a;
}

// Stale: a converted source copy timestamped AFTER the verified arrival
// (header "YYYY-MM-DD hh:mm:ss" form — exercises the epoch normalizer too).
const STALE_STATE = completedState("run-stale", "2026-08-20T10:00:00.000Z", 120);
const STALE_F = assessOrThrow("stale", {
  lastRun: STALE_STATE.lastRun,
  verification: STALE_STATE.verification,
  sourceCopyTimestamp: "2026-08-22 09:30:00",
  sourceRecordCount: 120,
  nowMs: NOW_MS,
});

// Fresh: verified arrival inside an imported cadence window, no newer copy.
// (No cadence import exists in production yet, so fresh is unreachable live —
// but the filter vocabulary includes it and the UI must narrow correctly.)
const FRESH_STATE = completedState("run-fresh", "2026-08-23T09:00:00.000Z", 50);
const FRESH_F = assessOrThrow("fresh", {
  lastRun: FRESH_STATE.lastRun,
  verification: FRESH_STATE.verification,
  sourceCopyTimestamp: "2026-08-23 08:00:00",
  sourceRecordCount: 50,
  cadence: { intervalMs: 7 * 86_400_000, basis: "qmc_import" },
  nowMs: NOW_MS,
});

// Unknown: verified, no newer evidence, but no cadence to assert currency.
const UNKNOWN_STATE = completedState("run-unknown", "2026-08-21T11:00:00.000Z", 10);
const UNKNOWN_F = assessOrThrow("unknown", {
  lastRun: UNKNOWN_STATE.lastRun,
  verification: UNKNOWN_STATE.verification,
  sourceCopyTimestamp: "2026-08-20 10:00:00",
  sourceRecordCount: 10,
  nowMs: NOW_MS,
});

function mappingRow(
  id: string,
  pattern: string,
  state: ReturnType<typeof completedState> | null,
  freshness: MovementFreshnessAssessment | null,
) {
  return {
    id,
    filenamePattern: pattern,
    kind: "sql_server",
    kindLabel: "SQL Server (on-prem)",
    support: { status: "supported", fabricConnector: "SQL Server", notes: [] },
    state,
    // No `phi` key → the row renders the "PHI check unavailable" badge and
    // no gate UI, which is irrelevant to (and doesn't obstruct) filtering.
    freshness,
  };
}

const STALE_ROW = mappingRow(IDS.stale, "e2e_stale_sales.qvd", STALE_STATE, STALE_F);
const FRESH_ROW = mappingRow(IDS.fresh, "e2e_fresh_orders.qvd", FRESH_STATE, FRESH_F);
const UNKNOWN_ROW = mappingRow(IDS.unknown, "e2e_unknown_claims.qvd", UNKNOWN_STATE, UNKNOWN_F);
// Not assessed: no Copy job yet → the server sends no freshness at all.
const UNASSESSED_ROW = mappingRow(IDS.unassessed, "e2e_unassessed_members.qvd", null, null);

function statusPayload(mappings: unknown[]) {
  return {
    config: { workspaceId: "00000000-0000-0000-0000-0000000e2e00", lakehouseId: null, enabled: false },
    credential: null,
    liveModeReady: false,
    mappings,
  };
}

/** All mapping rows currently rendered (the table unmounts filtered rows). */
function visibleRows(page: Page) {
  return page.locator('[data-testid^="row-mapping-e2efm-"]');
}

/**
 * Best-effort admin login (AUTH_DISABLED dev boxes 401 the login but grant
 * anonymous admin; CI has a bootstrapped admin), mock the status read, and
 * open the page. `page.request` bypasses route mocks, so the probe sees the
 * real server's answer.
 */
async function openWithMock(page: Page, mappings: unknown[]): Promise<void> {
  const login = await page.request.post("/api/auth/login", {
    data: { username: ADMIN_USERNAME, password: ADMIN_PASSWORD },
    headers: XHR,
  });
  const probe = await page.request.get("/api/admin/fabric-movement");
  if (probe.status() === 401 || probe.status() === 403) {
    test.skip(!login.ok(), "admin login failed and app requires auth");
  }

  // First-run tour suppression — its overlay intercepts pointer events.
  await page.addInitScript(() => {
    try {
      localStorage.setItem("vizshift-onboarding-completed", "true");
    } catch {
      /* storage unavailable — tour may auto-start; spec will fail loudly */
    }
  });

  // Exact-tail glob: sub-paths like …/items/bulk-run stay unmocked.
  await page.route("**/api/admin/fabric-movement", (route) =>
    route.fulfill({ json: statusPayload(mappings) }),
  );

  await page.goto("/admin/data-movement");
  await expect(page.getByTestId("text-page-title")).toBeVisible();
}

/** Drive the Radix Select: open the dropdown, pick the option, confirm. */
async function pickFilter(page: Page, value: string): Promise<void> {
  await page.getByTestId("select-freshness-filter").click();
  await page.getByTestId(`option-freshness-${value}`).click();
  await expect(page.getByTestId("select-freshness-filter")).toContainText(FILTER_LABEL[value]);
}

test("freshness filter narrows the table to exactly the picked verdict", async ({ page }) => {
  await openWithMock(page, [STALE_ROW, FRESH_ROW, UNKNOWN_ROW, UNASSESSED_ROW]);

  // Unfiltered: all four rows, badges verbatim from the shared labels, and
  // the assessor's sentence rendered word-for-word (never recomposed).
  await expect(page.getByTestId("select-freshness-filter")).toContainText(FILTER_LABEL.all);
  await expect(visibleRows(page)).toHaveCount(4);
  await expect(page.getByTestId(`badge-freshness-${IDS.stale}`)).toHaveText("Stale");
  await expect(page.getByTestId(`badge-freshness-${IDS.fresh}`)).toHaveText("Fresh");
  await expect(page.getByTestId(`badge-freshness-${IDS.unknown}`)).toHaveText("Freshness unknown");
  await expect(page.getByTestId(`badge-freshness-${IDS.unassessed}`)).toHaveCount(0);
  await expect(page.getByTestId(`text-freshness-note-${IDS.stale}`)).toHaveText(STALE_F.note);

  // Stale → only the stale row.
  await pickFilter(page, "stale");
  await expect(visibleRows(page)).toHaveCount(1);
  await expect(page.getByTestId(`row-mapping-${IDS.stale}`)).toBeVisible();

  // Fresh → only the fresh row.
  await pickFilter(page, "fresh");
  await expect(visibleRows(page)).toHaveCount(1);
  await expect(page.getByTestId(`row-mapping-${IDS.fresh}`)).toBeVisible();

  // Freshness unknown → only the unknown row.
  await pickFilter(page, "unknown");
  await expect(visibleRows(page)).toHaveCount(1);
  await expect(page.getByTestId(`row-mapping-${IDS.unknown}`)).toBeVisible();

  // Not assessed → only the row the server sent no freshness for.
  await pickFilter(page, "unassessed");
  await expect(visibleRows(page)).toHaveCount(1);
  await expect(page.getByTestId(`row-mapping-${IDS.unassessed}`)).toBeVisible();

  // Back to All → everything returns.
  await pickFilter(page, "all");
  await expect(visibleRows(page)).toHaveCount(4);
});

test("stale filter with nothing stale shows the exact no-stale sentence", async ({ page }) => {
  // Pin the sentence itself: the empty state must say precisely this.
  expect(MOVEMENT_NO_STALE_MESSAGE).toBe(
    "No moved mapping shows stale-landing evidence right now.",
  );

  await openWithMock(page, [UNKNOWN_ROW, UNASSESSED_ROW]);
  await expect(visibleRows(page)).toHaveCount(2);

  // Stale → no rows, and the single-sourced no-stale sentence, verbatim.
  await pickFilter(page, "stale");
  await expect(visibleRows(page)).toHaveCount(0);
  await expect(page.getByTestId("text-no-freshness-match")).toHaveText(MOVEMENT_NO_STALE_MESSAGE);

  // Fresh (also empty) → the generic sentence, NOT the stale-specific one.
  await pickFilter(page, "fresh");
  await expect(visibleRows(page)).toHaveCount(0);
  await expect(page.getByTestId("text-no-freshness-match")).toHaveText(
    "No mappings match this freshness filter.",
  );

  // Picking a verdict that exists clears the empty state again.
  await pickFilter(page, "unknown");
  await expect(visibleRows(page)).toHaveCount(1);
  await expect(page.getByTestId(`row-mapping-${IDS.unknown}`)).toBeVisible();
});
