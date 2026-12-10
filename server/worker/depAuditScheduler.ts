/**
 * Dependency-audit refresh scheduler — Task #546.
 *
 * The Go-Live Cockpit's dependency-audit check measures `npm audit
 * --omit=dev` live, but only when something computes a readiness snapshot,
 * and its process cache lasts 6h. Without a schedule the evidence goes
 * stale the moment operators stop opening the page — the exact drift that
 * bit the G11 claim twice. This scheduler forces a fresh measurement once
 * a day (configurable) so "measured N hours ago" stays true on its own.
 *
 * Same operational shape as registryDriftScheduler: lives in the API
 * process (always running), never throws out of a tick, opt out with
 * DEP_AUDIT_SCHEDULER=off (wired in server/index.ts). Tuning:
 *   DEP_AUDIT_INTERVAL_MS       default 24h, floor 15min
 *   DEP_AUDIT_INITIAL_DELAY_MS  default 5min, floor 10s (skip boot storms)
 *
 * On air-gapped boxes each tick degrades to the same honest "manual"
 * result the on-demand path produces (npm unreachable → cached failure),
 * so the scheduler is safe to leave on everywhere.
 */
import {
  refreshDependencyAudit,
  type CheckDetectionResult,
} from "../services/readinessChecks";
import { refreshWindowsSecurity } from "../releases/windowsSecurity";
import type { WindowsSecurityInfo } from "@shared/windowsRelease";

export interface DepAuditSchedulerDeps {
  /** Injectable for tests. Default: refreshDependencyAudit({ force: true }). */
  runner?: () => Promise<CheckDetectionResult>;
  /** Injectable for tests. Refreshes artifact security evidence, not readiness. */
  windowsRunner?: () => Promise<Pick<WindowsSecurityInfo, "status" | "message">>;
  setTimer?: (cb: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (t: ReturnType<typeof setTimeout>) => void;
  logger?: (message: string, level: "info" | "warn") => void;
  intervalMs?: number;
  initialDelayMs?: number;
}

export interface DepAuditSchedulerHandle {
  stop(): void;
}

function envInt(raw: string | undefined, fallback: number, min: number): number {
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < min) return fallback;
  return n;
}

export function startDepAuditScheduler(
  deps: DepAuditSchedulerDeps = {},
): DepAuditSchedulerHandle {
  const runner = deps.runner ?? (() => refreshDependencyAudit({ force: true }));
  const windowsRunner =
    deps.windowsRunner ?? (() => refreshWindowsSecurity());
  const setTimer =
    deps.setTimer ?? ((cb: () => void, ms: number) => setTimeout(cb, ms));
  const clearTimer =
    deps.clearTimer ?? ((t: ReturnType<typeof setTimeout>) => clearTimeout(t));
  const logger =
    deps.logger ??
    ((message: string, level: "info" | "warn") => {
      // eslint-disable-next-line no-console
      (level === "warn" ? console.warn : console.log)(
        `[dep-audit-scheduler] ${message}`,
      );
    });
  const intervalMs =
    deps.intervalMs ??
    envInt(process.env.DEP_AUDIT_INTERVAL_MS, 24 * 60 * 60_000, 15 * 60_000);
  const initialDelayMs =
    deps.initialDelayMs ??
    envInt(process.env.DEP_AUDIT_INITIAL_DELAY_MS, 5 * 60_000, 10_000);

  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const tick = async (): Promise<void> => {
    // The Windows artifact audit is independent operational evidence; it is
    // deliberately not merged into or supplied to workspace readiness.
    const refreshDependencyAuditTask = async (): Promise<void> => {
      try {
        const result = await runner();
        const summary = result.detail.replace(/\s+/g, " ").slice(0, 160);
        logger(
          `dependency audit refreshed: ${result.status} — ${summary}`,
          result.status === "fail" ? "warn" : "info",
        );
      } catch (err) {
        // refreshDependencyAudit normally turns failures into a result, but
        // a tick must never kill the process either way.
        logger(
          `dependency audit refresh failed: ${(err as Error).message}`,
          "warn",
        );
      }
    };
    const refreshWindowsSecurityTask = async (): Promise<void> => {
      try {
        const result = await windowsRunner();
        const summary = result.message
          .replace(/[\u0000-\u001f\u007f]+/g, " ")
          .replace(/\s+/g, " ")
          .slice(0, 160);
        const level =
          result.status === "clean" || result.status === "unavailable"
            ? "info"
            : "warn";
        logger(
          `Windows security refreshed: ${result.status} — ${summary}`,
          level,
        );
      } catch {
        // Avoid logging an untrusted/raw error from the artifact refresh path.
        logger("Windows security refresh failed", "warn");
      }
    };

    try {
      // Start both tasks during this tick and contain failures independently.
      await Promise.all([
        refreshDependencyAuditTask(),
        refreshWindowsSecurityTask(),
      ]);
    } finally {
      if (!stopped) {
        timer = setTimer(() => void tick(), intervalMs);
      }
    }
  };

  timer = setTimer(() => void tick(), initialDelayMs);
  logger(
    `scheduled: first run in ${Math.round(initialDelayMs / 1000)}s, then every ${Math.round(intervalMs / 60_000)} min`,
    "info",
  );

  return {
    stop() {
      stopped = true;
      if (timer) {
        clearTimer(timer);
        timer = null;
      }
    },
  };
}
