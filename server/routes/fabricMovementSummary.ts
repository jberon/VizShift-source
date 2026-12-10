/**
 * Task #508 — estate-level movement health summary.
 *
 * One small read-only endpoint the Command Center card, sidebar badge,
 * and notification bell consume. It derives counts from EXACTLY the same
 * persisted facts the Data Movement snapshot renders per row — movement
 * item states (Microsoft-reported run status + run-keyed verification)
 * joined with landing facts and assessed by the same shared freshness
 * logic — then buckets them through shared/movementSummary.ts, which the
 * page strip also uses. No surface re-derives verdicts.
 *
 * Honesty posture mirrors the snapshot route: a landing-facts read
 * failure degrades to freshness-not-assessed (flagged via
 * `landingFactsUnavailable`), never to an assessment against missing
 * facts — and never takes the endpoint down. Page read — unaudited,
 * admin-gated like the rest of the movement surface.
 */

import type { Express, Request, Response } from "express";
import { storage } from "../storage";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth, requireMinRole } from "../middleware/auth";
import { scopeFromRequest } from "../middleware/scope";
import { getMovementState } from "../services/fabricMovementStore";
import {
  assessFreshnessForMapping,
  landingFactsForEntries,
} from "../services/fabricMovementRuntime";
import { computeMovementSummary, MOVEMENT_SUMMARY_API_PATH } from "@shared/movementSummary";

export function registerFabricMovementSummaryRoutes(app: Express): void {
  app.get(
    MOVEMENT_SUMMARY_API_PATH,
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const [entries, state] = await Promise.all([
        storage.listQvdRegistry(),
        getMovementState(),
      ]);
      // Same degrade rule as the snapshot route: on a failed landing-facts
      // read the WHOLE map is null and freshness is "not assessed" for
      // every row — never an assessment against missing facts. The raw
      // error stays in the server log.
      const landing = await landingFactsForEntries(scopeFromRequest(req), entries).catch(
        (err: unknown): null => {
          // eslint-disable-next-line no-console
          console.error(
            `[fabricMovementSummary] landing facts read failed (freshness not assessed this response): ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
          return null;
        },
      );
      const nowMs = Date.now();
      const rows = entries.map((e) => {
        const st = state[e.id];
        return {
          id: e.id,
          filenamePattern: e.filenamePattern,
          lastRunStatus: st?.lastRun?.status ?? null,
          freshness: landing ? assessFreshnessForMapping(st, landing.get(e.id), nowMs) : null,
        };
      });
      res.json({ ok: true, summary: computeMovementSummary(rows, landing === null) });
    }),
  );
}
