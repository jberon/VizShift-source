import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useSidebar } from "@/components/ui/sidebar";
import { ArrowLeft, ArrowRight, MousePointerClick, X } from "lucide-react";
import {
  TOUR_STEPS,
  stepIndexForBack,
  stepIndexForResume,
  type TourStep,
} from "./tourSteps";
import {
  adoptLegacyLocalStorageKey,
  isIntegerString,
} from "@/lib/legacyStateImport";

/**
 * Interactive product tour.
 *
 * Unlike the old modal slideshow, this spotlights real UI elements and
 * advances when the user actually performs the highlighted action (e.g.
 * clicking a sidebar entry navigates the real app, loading sample data
 * seeds real conversion jobs). The page stays fully interactive underneath:
 * the dimmed overlay is pointer-transparent, only the tooltip card captures
 * the pointer.
 */

const TOUR_DONE_KEY = "vizshift-onboarding-completed";
/**
 * Step index saved when the tour ends early (Esc, ✕, Skip), so a restart can
 * pick up where it left off instead of re-clicking through the loop. Cleared
 * when the user reaches the final step's Done.
 */
export const TOUR_RESUME_KEY = "vizshift-onboarding-step";

/** Pre-rename (QlikShift-era) keys — imported once on upgrade, then removed. */
const LEGACY_TOUR_DONE_KEY = "qlikshift-onboarding-completed";
const LEGACY_TOUR_RESUME_KEY = "qlikshift-onboarding-step";

/** One-time upgrade carry-over; never overwrites an existing VizShift key. */
function adoptLegacyTourState(): void {
  adoptLegacyLocalStorageKey(TOUR_DONE_KEY, LEGACY_TOUR_DONE_KEY, (raw) => raw === "true");
  adoptLegacyLocalStorageKey(TOUR_RESUME_KEY, LEGACY_TOUR_RESUME_KEY, isIntegerString);
}

/** Saved resume index, or null when there's nothing (valid) to resume. */
function readSavedResumeIndex(): number | null {
  const raw = localStorage.getItem(TOUR_RESUME_KEY);
  if (raw === null) return null;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}

interface TourContextValue {
  active: boolean;
  start: () => void;
  stop: () => void;
}

const TourContext = createContext<TourContextValue | null>(null);

export function useTour(): TourContextValue {
  const ctx = useContext(TourContext);
  if (!ctx) throw new Error("useTour must be used within TourProvider");
  return ctx;
}

export function TourProvider({
  children,
  autoStart = false,
}: {
  children: ReactNode;
  /**
   * Offer the tour automatically on the first visit (until the user finishes
   * or skips it once). A fresh install greets its first evaluator hands-on
   * instead of hiding the tour in the ⋯ menu.
   */
  autoStart?: boolean;
}) {
  const [active, setActive] = useState(() => {
    // Carry pre-rename tour state forward BEFORE anything reads tour keys:
    // the autoStart effect below must see an imported completion marker, and
    // a later TourOverlay mount must see an imported resume index. Lazy
    // initializer = runs once per mount, ahead of every effect.
    adoptLegacyTourState();
    return false;
  });

  const start = useCallback(() => setActive(true), []);
  const stop = useCallback(() => {
    localStorage.setItem(TOUR_DONE_KEY, "true");
    setActive(false);
  }, []);

  useEffect(() => {
    if (!autoStart) return;
    if (localStorage.getItem(TOUR_DONE_KEY)) return;
    // Let the shell paint first so the welcome card lands on a real page.
    const t = window.setTimeout(() => setActive(true), 600);
    return () => window.clearTimeout(t);
  }, [autoStart]);

  const value = useMemo(() => ({ active, start, stop }), [active, start, stop]);

  return (
    <TourContext.Provider value={value}>
      {children}
      {active && <TourOverlay onFinish={stop} />}
    </TourContext.Provider>
  );
}

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

function rectsDiffer(a: Rect | null, b: Rect | null): boolean {
  if (!a || !b) return a !== b;
  return (
    Math.abs(a.top - b.top) > 1 ||
    Math.abs(a.left - b.left) > 1 ||
    Math.abs(a.width - b.width) > 1 ||
    Math.abs(a.height - b.height) > 1
  );
}

/** Exact-or-child pathname match, so "/upload" never matches "/uploads-archive". */
function routeMatches(location: string, route: string): boolean {
  const path = location.split("?")[0];
  return path === route || path.startsWith(route + "/");
}

/**
 * CSS selector for a tour target.
 * - "css:" prefix: the rest is a raw CSS selector, for targets that a plain
 *   testid can't express (e.g. "the Cardiology job card", whose testid is
 *   `job-card-<uuid>` — matched via its `data-job-name` attribute instead).
 * - Trailing "*": prefix match on data-testid, for per-entity testids where
 *   any instance will do.
 * - Otherwise: exact data-testid match.
 */
function selectorFor(target: string): string {
  if (target.startsWith("css:")) return target.slice(4);
  return target.endsWith("*")
    ? `[data-testid^="${target.slice(0, -1)}"]`
    : `[data-testid="${target}"]`;
}

const SPOTLIGHT_PADDING = 6;
const TOOLTIP_WIDTH = 380;
/** After this long without finding the target, show a fallback card so the tour never dead-ends. */
const TARGET_WAIT_MS = 2500;

function TourOverlay({ onFinish }: { onFinish: () => void }) {
  const [rect, setRect] = useState<Rect | null>(null);
  const [targetMissing, setTargetMissing] = useState(false);
  const [location, setLocation] = useLocation();
  // Resume from an interrupted run — but never land on a step whose
  // completion condition is already satisfied (it would instantly re-advance
  // and bounce forward). Exists steps are skipped outright: their selector is
  // only meaningful on the page they teach on, and the restart may come from
  // anywhere. A Back affordance covers "I wanted an earlier step".
  const [stepIndex, setStepIndex] = useState(() => {
    const saved = readSavedResumeIndex();
    if (saved === null) return 0;
    return stepIndexForResume(TOUR_STEPS, saved, (s) =>
      s.advance.kind === "route"
        ? routeMatches(window.location.pathname, s.advance.route)
        : false,
    );
  });
  const { setOpen, setOpenMobile, isMobile } = useSidebar();
  const scrolledRef = useRef(false);
  const enteredAtRef = useRef(Date.now());
  const cardRef = useRef<HTMLDivElement | null>(null);

  const step: TourStep = TOUR_STEPS[stepIndex];
  const isLast = stepIndex === TOUR_STEPS.length - 1;

  const goTo = useCallback(
    (index: number) => {
      const clamped = Math.max(0, Math.min(index, TOUR_STEPS.length - 1));
      const next = TOUR_STEPS[clamped];
      scrolledRef.current = false;
      enteredAtRef.current = Date.now();
      setRect(null);
      setTargetMissing(false);
      setStepIndex(clamped);
      // Steps that teach on a page bring the user there; steps whose whole
      // point is that the USER navigates (advance.kind === "route") do not.
      if (next.route && next.advance.kind !== "route") {
        setLocation(next.route);
      }
    },
    [setLocation],
  );

  const advance = useCallback(() => {
    if (stepIndex >= TOUR_STEPS.length - 1) {
      // The tour was actually completed: nothing left to resume.
      localStorage.removeItem(TOUR_RESUME_KEY);
      onFinish();
    } else {
      goTo(stepIndex + 1);
    }
  }, [stepIndex, goTo, onFinish]);

  // Remember our place so an interrupted tour (Esc, ✕, Skip) can resume.
  useEffect(() => {
    if (stepIndex > 0) {
      localStorage.setItem(TOUR_RESUME_KEY, String(stepIndex));
    } else {
      localStorage.removeItem(TOUR_RESUME_KEY);
    }
  }, [stepIndex]);

  // When resuming onto a step that teaches on a specific page, bring the
  // user there (goTo does this for normal transitions; the initial mount
  // needs the same courtesy). Steps the USER navigates for are left alone.
  useEffect(() => {
    const s = TOUR_STEPS[stepIndex];
    if (s.route && s.advance.kind !== "route" && !routeMatches(location, s.route)) {
      setLocation(s.route);
    }
    // Mount-only: goTo owns navigation for every later transition.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Back skips steps whose completion condition would still be satisfied on
  // re-entry (route: location still matches; exists: the element is still
  // there) — re-entering those would instantly re-advance and bounce forward.
  const goBack = useCallback(() => {
    goTo(stepIndexForBack(TOUR_STEPS, stepIndex));
  }, [goTo, stepIndex]);

  // Restore focus to wherever the user was when the tour ends.
  useEffect(() => {
    const previous = document.activeElement;
    return () => {
      if (previous instanceof HTMLElement && document.contains(previous)) {
        previous.focus({ preventScroll: true });
      }
    };
  }, []);

  // Move focus (without scrolling) to the tour card on each step so keyboard
  // and screen-reader users land on the instructions, not obscured controls.
  // Deliberately no focus trap: the whole point is clicking the real UI.
  useEffect(() => {
    cardRef.current?.focus({ preventScroll: true });
  }, [stepIndex, targetMissing]);

  // Open the sidebar for steps that point at it.
  useEffect(() => {
    if (step.openSidebar) {
      setOpen(true);
      if (isMobile) setOpenMobile(true);
    }
  }, [step, setOpen, setOpenMobile, isMobile]);

  // Track the target element's rect (and drive `exists` advancement).
  useEffect(() => {
    let cancelled = false;
    const tick = () => {
      if (cancelled) return;
      if (step.advance.kind === "exists") {
        const found = document.querySelector(selectorFor(step.advance.selector));
        if (found) {
          advance();
          return;
        }
      }
      if (!step.target) {
        setRect(null);
        return;
      }
      const el = document.querySelector(selectorFor(step.target));
      if (el instanceof HTMLElement) {
        if (!scrolledRef.current) {
          scrolledRef.current = true;
          el.scrollIntoView({ block: "center", behavior: "smooth" });
        }
        const r = el.getBoundingClientRect();
        const next: Rect = {
          top: r.top,
          left: r.left,
          width: r.width,
          height: r.height,
        };
        setTargetMissing(false);
        setRect((prev) => (rectsDiffer(prev, next) ? next : prev));
      } else {
        setRect(null);
        if (Date.now() - enteredAtRef.current > TARGET_WAIT_MS) {
          setTargetMissing(true);
        }
      }
    };
    tick();
    const interval = window.setInterval(tick, 200);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [step, advance]);

  // Route-based advancement: the user navigated where the step asked.
  useEffect(() => {
    if (step.advance.kind === "route" && routeMatches(location, step.advance.route)) {
      advance();
    }
  }, [location, step, advance]);

  // Click-based advancement: the user clicked the highlighted element.
  useEffect(() => {
    if (step.advance.kind !== "click" || !step.target) return;
    const selector = selectorFor(step.target);
    let timeout: number | undefined;
    const handler = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest(selector)) {
        // Let the app react to the click before moving on.
        timeout = window.setTimeout(advance, 350);
      }
    };
    document.addEventListener("click", handler, true);
    return () => {
      document.removeEventListener("click", handler, true);
      if (timeout !== undefined) window.clearTimeout(timeout);
    };
  }, [step, advance]);

  // Esc ends the tour.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onFinish();
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [onFinish]);

  // Steps that wait on a user action or real app state show the pulsing
  // hint. Only action steps (route/click) hide Next; "exists" steps keep it
  // as an escape hatch — e.g. skip waiting for a job to finish converting.
  const requiresAction = step.advance.kind === "route" || step.advance.kind === "click";
  const hasHint = step.advance.kind !== "next";
  const showCentered = !step.target || (targetMissing && !rect);
  const spotlightVisible = Boolean(step.target && rect);

  const tooltipStyle: React.CSSProperties = useMemo(() => {
    if (!rect || showCentered) return {};
    const margin = 12;
    const estimatedHeight = 230;
    const below = rect.top + rect.height + margin + estimatedHeight < window.innerHeight;
    const top = below
      ? rect.top + rect.height + margin
      : Math.max(margin, rect.top - estimatedHeight - margin);
    const left = Math.min(
      Math.max(margin, rect.left + rect.width / 2 - TOOLTIP_WIDTH / 2),
      window.innerWidth - TOOLTIP_WIDTH - margin,
    );
    return { top, left, width: TOOLTIP_WIDTH, position: "fixed" as const };
  }, [rect, showCentered]);

  const card = (
    <div
      className={
        showCentered
          ? "fixed inset-0 z-[90] flex items-center justify-center p-4 pointer-events-none"
          : "z-[90] pointer-events-none"
      }
      style={showCentered ? undefined : tooltipStyle}
    >
      <div
        ref={cardRef}
        tabIndex={-1}
        className="pointer-events-auto w-full max-w-[380px] rounded-lg border bg-popover text-popover-foreground shadow-xl p-4 space-y-3 outline-none"
        data-testid="tour-tooltip"
        role="dialog"
        aria-label={`Tour step ${stepIndex + 1} of ${TOUR_STEPS.length}: ${step.title}`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <h2 className="font-semibold leading-tight">{step.title}</h2>
              {step.badge && (
                <Badge variant="secondary" className="text-[10px]">
                  {step.badge}
                </Badge>
              )}
            </div>
            <p className="text-sm text-muted-foreground">{step.body}</p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 shrink-0 -mr-1 -mt-1"
            onClick={onFinish}
            aria-label="End tour"
            data-testid="tour-close"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        {hasHint && !targetMissing && (
          <div
            className="flex items-center gap-2 rounded-md bg-primary/10 text-primary px-3 py-2 text-sm"
            data-testid="tour-action-hint"
          >
            <MousePointerClick className="h-4 w-4 shrink-0 animate-pulse" />
            <span>{step.advance.kind !== "next" ? step.advance.hint : null}</span>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-1" data-testid="tour-progress" aria-hidden>
            {TOUR_STEPS.map((s, i) => (
              <span
                key={s.id}
                className={`h-1.5 rounded-full transition-all ${
                  i === stepIndex ? "w-4 bg-primary" : "w-1.5 bg-muted-foreground/30"
                }`}
              />
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              variant="ghost"
              size="sm"
              onClick={onFinish}
              data-testid="tour-skip"
            >
              Skip tour
            </Button>
            {stepIndex > 0 && (
              <Button
                variant="outline"
                size="sm"
                onClick={goBack}
                data-testid="tour-back"
                aria-label="Previous step"
              >
                <ArrowLeft className="h-4 w-4" />
              </Button>
            )}
            {(!requiresAction || targetMissing) && (
              <Button size="sm" onClick={advance} data-testid="tour-next">
                {isLast ? "Done" : "Next"}
                {!isLast && <ArrowRight className="ml-1.5 h-4 w-4" />}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(
    <div data-testid="tour-overlay">
      {/* Dim + spotlight. pointer-events-none keeps the real app clickable. */}
      {showCentered ? (
        <div className="fixed inset-0 z-[80] bg-background/80 backdrop-blur-[2px] pointer-events-none" />
      ) : spotlightVisible && rect ? (
        <div
          className="fixed z-[80] rounded-md border-2 border-primary pointer-events-none transition-all duration-200"
          data-testid="tour-spotlight"
          style={{
            top: rect.top - SPOTLIGHT_PADDING,
            left: rect.left - SPOTLIGHT_PADDING,
            width: rect.width + SPOTLIGHT_PADDING * 2,
            height: rect.height + SPOTLIGHT_PADDING * 2,
            boxShadow: "0 0 0 200vmax rgba(2, 6, 23, 0.55)",
          }}
        />
      ) : null}
      {card}
    </div>,
    document.body,
  );
}
