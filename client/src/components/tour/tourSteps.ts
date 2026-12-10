/**
 * Interactive tour script — a hands-on lap of the real migration loop.
 *
 * This is not a slideshow: the user loads real (labeled) sample data,
 * watches actual conversion jobs run, opens a real conversion report and
 * meets the honesty moment (a flagged expression) in live UI. Steps advance
 * when the user performs the action, not when they click "Next".
 *
 * Advance kinds:
 * - "next":   informational card, user clicks Next.
 * - "route":  completes when the user navigates to the route themselves
 *             (typically by clicking the spotlighted sidebar entry).
 * - "click":  completes when the user clicks the spotlighted element.
 * - "exists": completes when a DOM element appears — used to wait for real
 *             app state (sample data loaded, a job reaching Completed).
 *
 * Targets are data-testid values — the same stable anchors the e2e suite
 * uses, so tour breakage shows up in tests, not in front of users.
 * A trailing "*" makes the target a prefix match (first element whose
 * data-testid starts with the prefix), for per-entity ids like job cards.
 */

export type TourAdvance =
  | { kind: "next" }
  | { kind: "route"; route: string; hint: string }
  | { kind: "click"; hint: string }
  | { kind: "exists"; selector: string; hint: string };

export interface TourStep {
  id: string;
  title: string;
  body: string;
  badge?: string;
  /** Page this step teaches on; auto-navigated unless the user is meant to navigate themselves. */
  route?: string;
  /** data-testid of the element to spotlight (trailing "*" = prefix match). Omit for centered cards. */
  target?: string;
  /** Open the sidebar before highlighting (needed for nav targets — sidebar defaults closed). */
  openSidebar?: boolean;
  advance: TourAdvance;
}

/**
 * Where Back should land from `fromIndex`: the nearest previous step whose
 * completion condition wouldn't still be satisfied on re-entry. Route steps
 * (location still matches) and exists steps (the element is still there)
 * would instantly re-advance and bounce the user forward, so Back skips
 * them. Index 0 (welcome) is a "next" step, so this always terminates.
 */
export function stepIndexForBack(steps: TourStep[], fromIndex: number): number {
  for (let i = fromIndex - 1; i > 0; i--) {
    const kind = steps[i].advance.kind;
    if (kind !== "route" && kind !== "exists") return i;
  }
  return 0;
}

/**
 * Where a resumed tour should land, given the step index saved when the tour
 * was interrupted. Same bounce rule as Back: never land on a step whose
 * completion condition is ALREADY satisfied (it would instantly re-advance).
 *
 * - "exists" steps are skipped unconditionally: their selector can only be
 *   evaluated in the DOM of the page they teach on, and resume may start from
 *   anywhere — checking the current page's DOM would say "not satisfied",
 *   then the post-resume navigation could reveal the element and bounce.
 *   Skipping is cheap: satisfied exists steps self-skip on re-entry anyway.
 * - "route" steps CAN be checked against the live location, so the caller
 *   supplies `isRouteSatisfied`; an unsatisfied route step is a fine place to
 *   resume — that's exactly where the user left off.
 *
 * Index 0 (welcome, a "next" step) always terminates the walk.
 */
export function stepIndexForResume(
  steps: TourStep[],
  savedIndex: number,
  isRouteSatisfied: (step: TourStep) => boolean,
): number {
  const clamped = Math.max(0, Math.min(savedIndex, steps.length - 1));
  for (let i = clamped; i > 0; i--) {
    const step = steps[i];
    const kind = step.advance.kind;
    if (kind === "exists") continue;
    if (kind === "route" && isRouteSatisfied(step)) continue;
    return i;
  }
  return 0;
}

export const TOUR_STEPS: TourStep[] = [
  {
    id: "welcome",
    title: "Welcome to VizShift",
    badge: "~3 min, hands-on",
    body:
      "This tour is the real thing — you'll load labeled sample data, watch actual conversions run, and open a real conversion report. You do the clicking; the tour follows. Press Esc to leave anytime.",
    advance: { kind: "next" },
  },
  {
    id: "nav-settings",
    title: "First: something to convert",
    body:
      "VizShift ships three sample hospital Qlik apps so you can walk the whole loop before touching your own files.",
    target: "nav-settings",
    openSidebar: true,
    advance: {
      kind: "route",
      route: "/settings",
      hint: "Click “Settings” in the sidebar",
    },
  },
  {
    id: "load-sample-data",
    title: "Load the sample apps",
    body:
      "This seeds three hospital Qlik apps as real conversion jobs — clearly labeled as sample data, removable with one click. Nothing is faked downstream: the converter runs on them for real.",
    route: "/settings",
    target: "button-load-sample-data",
    advance: {
      kind: "exists",
      selector: "list-sample-data-jobs",
      hint: "Click “Load sample data” (already loaded? This step skips itself)",
    },
  },
  {
    id: "nav-queue",
    title: "Conversions are running",
    body: "The converter is parsing those apps right now. Let's watch.",
    target: "nav-queue",
    openSidebar: true,
    advance: {
      kind: "route",
      route: "/queue",
      hint: "Click “Conversion Queue” in the sidebar",
    },
  },
  {
    id: "wait-completed",
    title: "Real jobs, real statuses",
    body:
      "Each app is parsed, its expressions translated to DAX, Section Access mapped to RLS. The triage banner splits auto-ready from needs-review — nothing passes silently. This takes a few seconds.",
    route: "/queue",
    target: "banner-triage-summary",
    advance: {
      // Wait for the Cardiology app specifically: it's the report the next
      // steps open, and the one whose flagged Peek() row is the honesty
      // moment. Waiting on "any completed" could spotlight a still-running
      // Cardiology card one step later.
      kind: "exists",
      selector: 'css:[data-job-name^="Cardiology"] [data-testid="job-status-completed"]',
      hint: "Watch the statuses — this advances when the Cardiology app hits Completed",
    },
  },
  {
    id: "open-report",
    title: "Open a conversion report",
    body:
      "Every job gets a full report: what converted, how faithfully, and what needs a human. Let's open the Cardiology one — it has something to show you.",
    route: "/queue",
    // Cardiology by name, not "first card": priority ordering puts ED
    // Throughput first, and ED has no flagged expression — following the
    // spotlight must land on the report that delivers the honesty moment.
    target: 'css:[data-job-name^="Cardiology"]',
    advance: {
      kind: "click",
      hint: "Click the “Cardiology KPI Dashboard” card",
    },
  },
  {
    id: "expressions-tab",
    title: "The expression ledger",
    body:
      "This is where Qlik formulas become DAX — every single one accounted for.",
    target: "tab-expressions",
    advance: {
      kind: "click",
      hint: "Open the “Expressions” tab",
    },
  },
  {
    id: "honesty-moment",
    title: "When we can't convert it, we say so",
    body:
      "This row is flagged Review: it uses a Qlik function with no faithful DAX equivalent. VizShift never invents a plausible-looking formula — it flags the gap and hands it to a human. Every green checkmark you see is earned.",
    target: "row-expression-flagged",
    advance: { kind: "next" },
  },
  {
    id: "fidelity-scoreboard",
    title: "The honest scoreboard",
    body:
      "Analyzed, auto-converted, flagged — these numbers come from the engine, not a marketing slide. Auditors can trace every count to a row below.",
    target: "expression-fidelity-summary",
    advance: { kind: "next" },
  },
  {
    id: "close-report",
    title: "Back to the queue",
    body: "Reports are always one click away from any job.",
    target: "button-close-report",
    advance: {
      kind: "click",
      hint: "Close the report",
    },
  },
  {
    id: "nav-command-center",
    title: "Your home base",
    body:
      "The Migration Command Center tracks the whole migration — every stage from first upload to go-live sign-off.",
    target: "nav-command-center",
    openSidebar: true,
    advance: {
      kind: "route",
      route: "/command-center",
      hint: "Click “Command Center” in the sidebar",
    },
  },
  {
    id: "next-action",
    title: "Always know the next step",
    body:
      "This card reads your real migration state and points at the single next best action — right now it should be telling you to review those conversion results.",
    route: "/command-center",
    target: "hero-next-action",
    advance: { kind: "next" },
  },
  {
    id: "finish",
    title: "That was the real loop",
    body:
      "Upload, triage, review, track — exactly what you'll run in production, with honest reporting the whole way. Deeper tools live in Documentation, ⌘K (Ctrl+K) opens the command palette, and you can restart this tour anytime from the ⋯ menu.",
    advance: { kind: "next" },
  },
];
