import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SidebarProvider } from "@/components/ui/sidebar";
import { TOUR_RESUME_KEY, TourProvider, useTour } from "./InteractiveTour";
import {
  TOUR_STEPS,
  stepIndexForBack,
  stepIndexForResume,
  type TourStep,
} from "./tourSteps";

function StartButton() {
  const { start } = useTour();
  return (
    <button data-testid="harness-start" onClick={start}>
      go
    </button>
  );
}

function renderTour() {
  return render(
    <TooltipProvider>
      <SidebarProvider>
        <TourProvider>
          <StartButton />
        </TourProvider>
      </SidebarProvider>
    </TooltipProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  if (!window.matchMedia) {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  }
});

afterEach(() => {
  vi.useRealTimers();
});

describe("tour step definitions", () => {
  it("are coherent", () => {
    const ids = TOUR_STEPS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    // Welcome + finish are centered cards.
    expect(TOUR_STEPS[0].target).toBeUndefined();
    expect(TOUR_STEPS[TOUR_STEPS.length - 1].target).toBeUndefined();
    for (const step of TOUR_STEPS) {
      expect(step.title.length).toBeGreaterThan(0);
      expect(step.body.length).toBeGreaterThan(0);
      if (step.advance.kind === "route") {
        // User-driven navigation steps must point at something and explain the action.
        expect(step.target, step.id).toBeTruthy();
        expect(step.advance.hint.length, step.id).toBeGreaterThan(0);
        expect(step.advance.route.startsWith("/"), step.id).toBe(true);
      }
      if (step.advance.kind === "click") {
        // Click steps need a real element to click and an instruction.
        expect(step.target, step.id).toBeTruthy();
        expect(step.advance.hint.length, step.id).toBeGreaterThan(0);
      }
      if (step.advance.kind === "exists") {
        // Waiting steps spotlight something meanwhile and say what they wait for.
        expect(step.target, step.id).toBeTruthy();
        expect(step.advance.selector.length, step.id).toBeGreaterThan(0);
        expect(step.advance.hint.length, step.id).toBeGreaterThan(0);
        // Prefix targets are for click/spotlight lookup; exists selectors
        // must be concrete testids.
        expect(step.advance.selector.endsWith("*"), step.id).toBe(false);
      }
      // Sidebar targets only render with the sidebar open.
      if (step.target?.startsWith("nav-")) {
        expect(step.openSidebar, step.id).toBe(true);
      }
    }
  });

  it("Back always skips auto-satisfied steps (no re-advance bounce)", () => {
    // Route steps (location still matches) and exists steps (the element is
    // still in the DOM) auto-complete on re-entry, so Back must never land
    // on either.
    for (let i = 1; i < TOUR_STEPS.length; i++) {
      const target = stepIndexForBack(TOUR_STEPS, i);
      expect(target).toBeLessThan(i);
      expect(target).toBeGreaterThanOrEqual(0);
      if (target > 0) {
        const kind = TOUR_STEPS[target].advance.kind;
        expect(kind, `back from ${TOUR_STEPS[i].id}`).not.toBe("route");
        expect(kind, `back from ${TOUR_STEPS[i].id}`).not.toBe("exists");
      }
    }
    // Spot-checks on the real script: Back from "conversions are running"
    // (nav-queue) skips the exists + route steps and lands on welcome; Back
    // from the honesty moment lands on the expressions-tab click step.
    const navQueue = TOUR_STEPS.findIndex((s) => s.id === "nav-queue");
    expect(navQueue).toBeGreaterThan(0);
    expect(stepIndexForBack(TOUR_STEPS, navQueue)).toBe(0);
    const honesty = TOUR_STEPS.findIndex((s) => s.id === "honesty-moment");
    const expressionsTab = TOUR_STEPS.findIndex((s) => s.id === "expressions-tab");
    expect(honesty).toBeGreaterThan(0);
    expect(stepIndexForBack(TOUR_STEPS, honesty)).toBe(expressionsTab);
  });
});

describe("stepIndexForResume", () => {
  const never = () => false;
  const always = () => true;

  it("clamps out-of-range saved indexes", () => {
    expect(stepIndexForResume(TOUR_STEPS, -5, never)).toBe(0);
    expect(stepIndexForResume(TOUR_STEPS, TOUR_STEPS.length + 10, never)).toBe(
      TOUR_STEPS.length - 1,
    );
  });

  it("resumes exactly where the user left off on non-exists steps when no route matches", () => {
    for (let i = 0; i < TOUR_STEPS.length; i++) {
      if (TOUR_STEPS[i].advance.kind === "exists") continue;
      expect(stepIndexForResume(TOUR_STEPS, i, never)).toBe(i);
    }
  });

  it("keeps an UNsatisfied route step — that's where the user left off", () => {
    const navQueue = TOUR_STEPS.findIndex((s) => s.id === "nav-queue");
    expect(navQueue).toBeGreaterThan(0);
    expect(TOUR_STEPS[navQueue].advance.kind).toBe("route");
    expect(stepIndexForResume(TOUR_STEPS, navQueue, never)).toBe(navQueue);
  });

  it("never lands on an exists step — its condition can't be verified from the resume page", () => {
    // Regardless of what the route predicate says, exists steps could turn
    // out to be satisfied once the tour navigates, so resume must skip them.
    for (let i = 1; i < TOUR_STEPS.length; i++) {
      for (const pred of [never, always]) {
        const landed = stepIndexForResume(TOUR_STEPS, i, pred);
        expect(landed).toBeLessThanOrEqual(i);
        expect(landed).toBeGreaterThanOrEqual(0);
        expect(
          TOUR_STEPS[landed].advance.kind,
          `resume at ${TOUR_STEPS[i].id}`,
        ).not.toBe("exists");
      }
    }
  });

  it("never resumes onto a route step whose route already matches", () => {
    for (let i = 1; i < TOUR_STEPS.length; i++) {
      const landed = stepIndexForResume(TOUR_STEPS, i, always);
      if (landed > 0) {
        const kind = TOUR_STEPS[landed].advance.kind;
        expect(kind, `resume at ${TOUR_STEPS[i].id}`).not.toBe("route");
        expect(kind, `resume at ${TOUR_STEPS[i].id}`).not.toBe("exists");
      }
    }
  });

  it("skips satisfied route + all exists steps, landing on the nearest safe one", () => {
    // Saved on nav-queue (route /queue) while already on /queue: skip it,
    // skip load-sample-data (exists — unverifiable), land on nav-settings
    // only if its route doesn't match, which it doesn't here.
    const navQueue = TOUR_STEPS.findIndex((s) => s.id === "nav-queue");
    const navSettings = TOUR_STEPS.findIndex((s) => s.id === "nav-settings");
    const satisfiedOnlyNavQueue = (s: TourStep) => s.id === "nav-queue";
    expect(stepIndexForResume(TOUR_STEPS, navQueue, satisfiedOnlyNavQueue)).toBe(
      navSettings,
    );
  });

  it("terminates at the welcome step when everything is satisfied back to the start", () => {
    const navQueue = TOUR_STEPS.findIndex((s) => s.id === "nav-queue");
    expect(stepIndexForResume(TOUR_STEPS, navQueue, always)).toBe(0);
  });
});

describe("InteractiveTour", () => {
  it("is hidden until started, then shows the welcome card", () => {
    renderTour();
    expect(screen.queryByTestId("tour-tooltip")).toBeNull();
    fireEvent.click(screen.getByTestId("harness-start"));
    expect(screen.getByTestId("tour-tooltip")).toBeInTheDocument();
    expect(screen.getByText(TOUR_STEPS[0].title)).toBeInTheDocument();
    // Welcome is a Next-style step: the button is present.
    expect(screen.getByTestId("tour-next")).toBeInTheDocument();
  });

  it("moves focus to the tour card when started", () => {
    renderTour();
    fireEvent.click(screen.getByTestId("harness-start"));
    expect(document.activeElement).toBe(screen.getByTestId("tour-tooltip"));
  });

  it("skip ends the tour and marks it seen", () => {
    renderTour();
    fireEvent.click(screen.getByTestId("harness-start"));
    fireEvent.click(screen.getByTestId("tour-skip"));
    expect(screen.queryByTestId("tour-tooltip")).toBeNull();
    expect(localStorage.getItem("vizshift-onboarding-completed")).toBe("true");
  });

  it("advancing to a user-action step shows the hint instead of Next", () => {
    renderTour();
    fireEvent.click(screen.getByTestId("harness-start"));
    fireEvent.click(screen.getByTestId("tour-next"));
    // Step 1 asks the user to click the sidebar entry themselves.
    expect(screen.getByTestId("tour-action-hint")).toBeInTheDocument();
    expect(screen.queryByTestId("tour-next")).toBeNull();
    expect(screen.getByTestId("tour-back")).toBeInTheDocument();
  });

  it("falls back to a Next button when the target never appears", () => {
    vi.useFakeTimers();
    renderTour();
    fireEvent.click(screen.getByTestId("harness-start"));
    fireEvent.click(screen.getByTestId("tour-next"));
    // nav-upload does not exist in this harness (no AppSidebar rendered).
    expect(screen.queryByTestId("tour-next")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(3200);
    });
    // After TARGET_WAIT_MS the tour must not dead-end: Next appears.
    expect(screen.getByTestId("tour-next")).toBeInTheDocument();
  });

  it("Escape ends the tour", () => {
    renderTour();
    fireEvent.click(screen.getByTestId("harness-start"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("tour-tooltip")).toBeNull();
    expect(localStorage.getItem("vizshift-onboarding-completed")).toBe("true");
  });
});

describe("resuming an interrupted tour", () => {
  it("ending early remembers the step index", () => {
    renderTour();
    fireEvent.click(screen.getByTestId("harness-start"));
    fireEvent.click(screen.getByTestId("tour-next")); // welcome → nav-settings
    fireEvent.keyDown(document, { key: "Escape" });
    expect(localStorage.getItem(TOUR_RESUME_KEY)).toBe("1");
  });

  it("restarting resumes at the saved step", () => {
    // Step 1 (nav-settings) is a route step to /settings; location is "/",
    // so its condition is NOT satisfied and resume lands right on it.
    localStorage.setItem(TOUR_RESUME_KEY, "1");
    renderTour();
    fireEvent.click(screen.getByTestId("harness-start"));
    expect(screen.getByText(TOUR_STEPS[1].title)).toBeInTheDocument();
    // With a Back affordance for "I wanted an earlier step".
    expect(screen.getByTestId("tour-back")).toBeInTheDocument();
  });

  it("never resumes onto a route step whose route is already current", () => {
    window.history.replaceState(null, "", "/settings");
    localStorage.setItem(TOUR_RESUME_KEY, "1"); // nav-settings → /settings
    renderTour();
    fireEvent.click(screen.getByTestId("harness-start"));
    // Bounced back to the welcome card instead of instantly re-advancing.
    expect(screen.getByText(TOUR_STEPS[0].title)).toBeInTheDocument();
  });

  it("never resumes onto an exists step, even if its condition would only turn true after navigating", () => {
    // Reviewer scenario: the user exits during "wait-completed" (an exists
    // step on /queue), leaves the page, and the job completes while away.
    // Restarting from a different route must NOT land on the exists step —
    // navigation would reveal the completed job and instantly bounce it.
    const waitCompleted = TOUR_STEPS.findIndex((s) => s.id === "wait-completed");
    const navQueue = TOUR_STEPS.findIndex((s) => s.id === "nav-queue");
    expect(TOUR_STEPS[waitCompleted].advance.kind).toBe("exists");
    localStorage.setItem(TOUR_RESUME_KEY, String(waitCompleted));
    // Simulate the completion element already existing in the app (even
    // though on the real /queue page it would only appear after navigation).
    const done = document.createElement("div");
    done.setAttribute("data-job-name", "Cardiology KPI Dashboard");
    done.innerHTML = '<span data-testid="job-status-completed"></span>';
    document.body.appendChild(done);
    try {
      window.history.replaceState(null, "", "/command-center");
      renderTour();
      fireEvent.click(screen.getByTestId("harness-start"));
      // Lands on the preceding route step (nav-queue, unsatisfied here) —
      // not on wait-completed, and never auto-advanced past it.
      expect(screen.getByText(TOUR_STEPS[navQueue].title)).toBeInTheDocument();
    } finally {
      done.remove();
    }
  });

  it("ignores a garbage saved index and starts from welcome", () => {
    localStorage.setItem(TOUR_RESUME_KEY, "not-a-number");
    renderTour();
    fireEvent.click(screen.getByTestId("harness-start"));
    expect(screen.getByText(TOUR_STEPS[0].title)).toBeInTheDocument();
  });

  it("finishing on the welcome card leaves nothing to resume", () => {
    renderTour();
    fireEvent.click(screen.getByTestId("harness-start"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(localStorage.getItem(TOUR_RESUME_KEY)).toBeNull();
  });
});

describe("auto-start on first visit", () => {
  function renderAutoStartTour() {
    return render(
      <TooltipProvider>
        <SidebarProvider>
          <TourProvider autoStart>
            <StartButton />
          </TourProvider>
        </SidebarProvider>
      </TooltipProvider>,
    );
  }

  it("offers the tour automatically after the shell paints", () => {
    vi.useFakeTimers();
    renderAutoStartTour();
    // Not instantly — the page should render first.
    expect(screen.queryByTestId("tour-tooltip")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(700);
    });
    expect(screen.getByTestId("tour-tooltip")).toBeInTheDocument();
    expect(screen.getByText(TOUR_STEPS[0].title)).toBeInTheDocument();
  });

  it("never auto-offers again once completed or skipped", () => {
    vi.useFakeTimers();
    localStorage.setItem("vizshift-onboarding-completed", "true");
    renderAutoStartTour();
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(screen.queryByTestId("tour-tooltip")).toBeNull();
  });

  it("skipping the auto-offered tour marks it seen", () => {
    vi.useFakeTimers();
    renderAutoStartTour();
    act(() => {
      vi.advanceTimersByTime(700);
    });
    fireEvent.click(screen.getByTestId("tour-skip"));
    expect(screen.queryByTestId("tour-tooltip")).toBeNull();
    expect(localStorage.getItem("vizshift-onboarding-completed")).toBe("true");
  });
});

describe("pre-rename (QlikShift) carry-over", () => {
  function renderAutoStartCarryOver() {
    return render(
      <TooltipProvider>
        <SidebarProvider>
          <TourProvider autoStart>
            <StartButton />
          </TourProvider>
        </SidebarProvider>
      </TooltipProvider>,
    );
  }

  it("resumes from a legacy saved step and retires the old key", () => {
    localStorage.setItem("qlikshift-onboarding-step", "1");
    renderTour();
    fireEvent.click(screen.getByTestId("harness-start"));
    expect(screen.getByText(TOUR_STEPS[1].title)).toBeInTheDocument();
    expect(localStorage.getItem("qlikshift-onboarding-step")).toBeNull();
  });

  it("a legacy completion marker suppresses auto-start", () => {
    vi.useFakeTimers();
    localStorage.setItem("qlikshift-onboarding-completed", "true");
    renderAutoStartCarryOver();
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(screen.queryByTestId("tour-tooltip")).toBeNull();
    expect(localStorage.getItem("vizshift-onboarding-completed")).toBe("true");
    expect(localStorage.getItem("qlikshift-onboarding-completed")).toBeNull();
  });

  it("existing VizShift resume state wins over legacy", () => {
    localStorage.setItem(TOUR_RESUME_KEY, "1");
    localStorage.setItem("qlikshift-onboarding-step", "3");
    renderTour();
    fireEvent.click(screen.getByTestId("harness-start"));
    expect(localStorage.getItem("qlikshift-onboarding-step")).toBeNull();
    expect(screen.getByText(TOUR_STEPS[1].title)).toBeInTheDocument();
  });

  it("discards a garbage legacy resume index", () => {
    localStorage.setItem("qlikshift-onboarding-step", "not-a-number");
    renderTour();
    fireEvent.click(screen.getByTestId("harness-start"));
    expect(screen.getByText(TOUR_STEPS[0].title)).toBeInTheDocument();
    expect(localStorage.getItem("qlikshift-onboarding-step")).toBeNull();
    expect(localStorage.getItem(TOUR_RESUME_KEY)).toBeNull();
  });
});
