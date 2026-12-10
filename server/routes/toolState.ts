/**
 * Task #286 — per-user persisted tool state (planners / calculators / wizards).
 *
 * GET  /api/tool-state/:toolKey  → the caller's saved state for that tool
 *                                  (`state: null` when nothing saved yet).
 * PUT  /api/tool-state/:toolKey  → upsert the caller's state for that tool.
 *
 * Security model:
 *   • `userKey` is derived SERVER-SIDE from the authenticated session — never
 *     from client input — so one user can never read or write another user's
 *     state (per-user isolation is structural, not advisory).
 *   • Under the AUTH_DISABLED/PORTAL_ONLY bypass the synthetic user id is the
 *     string "anonymous" (not a GUID); `user_key` is a plain NVARCHAR column
 *     precisely so dev mode keys cleanly instead of 500ing on a GUID cast
 *     (same problem class as the guidOrNull() helper in invitations.ts).
 *   • NOT on PUBLIC_API_ALLOWLIST: the global fail-closed gate (G1) covers
 *     both routes; per-route `requireAuth` is kept as defense in depth.
 *   • `toolKey` is validated against TOOL_KEY_PATTERN so arbitrary strings
 *     never become storage keys; the JSON payload is size-capped
 *     (TOOL_STATE_MAX_BYTES) → 413 when exceeded.
 *   • No audit rows: this is a per-user UI scratchpad, not business data.
 */
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { TOOL_KEY_PATTERN, TOOL_STATE_MAX_BYTES } from "@shared/schema";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth } from "../middleware/auth";
import { storage } from "../storage";

const putToolStateBody = z.object({
  /**
   * Opaque tool-owned JSON document. Must be a plain object (not an array /
   * scalar / null) so every tool snapshot stays self-describing and
   * forward-extensible.
   */
  state: z.record(z.unknown()),
  expectedRevision: z.number().int().nonnegative(),
});

function sessionUserKey(req: Request): string | null {
  const id = req.user?.id;
  if (typeof id !== "string" || id.length === 0 || id.length > 64) return null;
  return id;
}

function parseToolKey(req: Request, res: Response): string | null {
  const toolKey = String(req.params.toolKey ?? "");
  if (!TOOL_KEY_PATTERN.test(toolKey)) {
    res.status(400).json({ error: "Invalid tool key" });
    return null;
  }
  return toolKey;
}

export function registerToolStateRoutes(app: Express): void {
  app.get(
    "/api/tool-state/:toolKey",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const toolKey = parseToolKey(req, res);
      if (!toolKey) return;
      const userKey = sessionUserKey(req);
      if (!userKey) return res.status(401).json({ error: "Authentication required" });

      const saved = await storage.getUserToolState(userKey, toolKey);
      if (!saved) {
        return res.json({ toolKey, state: null, revision: 0, updatedAt: null });
      }

      let state: unknown = null;
      try {
        state = JSON.parse(saved.state);
      } catch {
        // A corrupt row must not brick the tool: report "nothing saved" and
        // let the next autosave overwrite it.
        return res.json({ toolKey, state: null, revision: saved.revision, updatedAt: saved.updatedAt });
      }
      res.json({ toolKey, state, revision: saved.revision, updatedAt: saved.updatedAt });
    }),
  );

  app.put(
    "/api/tool-state/:toolKey",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const toolKey = parseToolKey(req, res);
      if (!toolKey) return;
      const userKey = sessionUserKey(req);
      if (!userKey) return res.status(401).json({ error: "Authentication required" });

      const parsed = putToolStateBody.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: "Validation failed",
          details: parsed.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        });
      }

      const serialized = JSON.stringify(parsed.data.state);
      if (Buffer.byteLength(serialized, "utf8") > TOOL_STATE_MAX_BYTES) {
        return res.status(413).json({
          error: `Tool state exceeds the ${Math.floor(TOOL_STATE_MAX_BYTES / 1024)} KB limit`,
        });
      }

      const result = await storage.upsertUserToolState(
        userKey,
        toolKey,
        serialized,
        parsed.data.expectedRevision,
      );
      if ("conflict" in result) {
        let currentState: unknown = null;
        try {
          currentState = JSON.parse(result.conflict.state);
        } catch {
          // Preserve the revision even for a corrupt legacy document.
        }
        return res.status(409).json({
          error: "Tool state revision conflict",
          toolKey,
          state: currentState,
          revision: result.conflict.revision,
          updatedAt: result.conflict.updatedAt,
        });
      }
      res.json({
        toolKey: result.saved.toolKey,
        state: parsed.data.state,
        revision: result.saved.revision,
        updatedAt: result.saved.updatedAt,
      });
    }),
  );
}
