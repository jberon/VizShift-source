import type { Express, Request, Response } from "express";
import { z } from "zod";
import type { SuggestionStatus } from "@shared/schema";
import { appendAuditLog } from "../../audit/chain";
import { requireAuth, requireMinRole } from "../../middleware/auth";
import { asyncHandler } from "../../middleware/errorHandler";
import {
  qvdRegistryInsertSchema,
  qvdUpstreamConfigSchema,
  validateUpstreamConfig,
} from "../../services/qvdRegistry";
import { storage } from "../../storage";
import {
  auditedRegistryMutation,
  currentActor,
  registryAuditPayload,
  reject,
} from "./shared";

const suggestionOverrideSchema = qvdRegistryInsertSchema.partial().strict();

export function registerQvdRegistrySuggestionRoutes(app: Express): void {
  // ─── Auto-rebind suggestions (Task #58) ──────────────────────────────
  // List every pending rebind candidate (across all registry rows). The
  // UI groups by registry_id so the Mappings tab can render a per-row
  // "N rebind suggestions" badge without N separate fetches.
  app.get(
    "/api/admin/qvd-registry/rebind-suggestions",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (_req: Request, res: Response) => {
      const suggestions = await storage.listRebindSuggestions("pending");
      res.json({ suggestions });
    }),
  );

  // Accept: route through the same updateQvdRegistryEntry path a
  // manual edit uses, so the audit row + downstream invariants are
  // identical. Then mark the suggestion accepted (CAS-gated against a
  // double-click) and dismiss any sibling suggestions for the same
  // registry id — analysts shouldn't see "also try BAR" after they
  // accepted "rebind to FOO".
  app.post(
    "/api/admin/qvd-registry/rebind-suggestions/:id/accept",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const id = String(req.params.id);
      const suggestion = await storage.getRebindSuggestion(id);
      if (!suggestion) return reject(res, 404, "rebind suggestion not found");
      if (suggestion.status !== "pending") {
        return reject(res, 409, `rebind suggestion already ${suggestion.status}`, "ALREADY_RESOLVED");
      }
      const entry = await storage.getQvdRegistryEntry(suggestion.registryId);
      if (!entry) return reject(res, 404, "registry entry no longer exists");
      // Patch only `table` (and `schema` if the suggestion carried one)
      // — server/database/etc stay as the admin originally configured.
      const newConfig = {
        ...entry.upstreamConfig,
        table: suggestion.candidateTable,
        ...(suggestion.candidateSchema !== null && suggestion.candidateSchema !== undefined
          ? { schema: suggestion.candidateSchema }
          : {}),
      };
      const parsedConfig = qvdUpstreamConfigSchema.safeParse(newConfig);
      if (!parsedConfig.success) {
        return reject(
          res,
          400,
          parsedConfig.error.issues[0]?.message ?? "invalid upstream config",
        );
      }
      const cfgCheck = validateUpstreamConfig(entry.upstreamKind, parsedConfig.data);
      if (!cfgCheck.ok) return reject(res, 400, cfgCheck.error);
      const username = currentActor(req).username;
      // CAS-flip the suggestion FIRST. If another admin already
      // accepted/dismissed it between our pre-read and now,
      // markRebindSuggestion returns undefined and we 409 *without*
      // mutating the registry row — preserving idempotency under race.
      const entryVanished = new Error("registry entry vanished during rebind");
      let result;
      try {
        result = await auditedRegistryMutation(
          req,
          async (s) => {
            const marked = await s.markRebindSuggestion(id, "accepted", username);
            if (!marked) return null;
            const updated = await s.updateQvdRegistryEntry(entry.id, {
              upstreamConfig: parsedConfig.data,
            });
            // Throw (rather than return null) so the preceding CAS mark rolls
            // back with the transaction if the registry row vanished.
            if (!updated) throw entryVanished;
            const siblingsDismissed =
              await s.dismissPendingRebindSuggestionsForRegistry(entry.id, username);
            return { marked, updated, siblingsDismissed };
          },
          (result) => result ? {
            op: "rebind_accepted",
            suggestionId: id,
            registryId: entry.id,
            pattern: entry.filenamePattern,
            previousTable: entry.upstreamConfig.table,
            newTable: suggestion.candidateTable,
            newSchema: suggestion.candidateSchema ?? null,
            score: suggestion.score,
            confidence: suggestion.confidence,
            siblingsDismissed: result.siblingsDismissed,
          } : null,
        );
      } catch (err) {
        if (err === entryVanished) {
          return reject(res, 404, "registry entry not found");
        }
        throw err;
      }
      if (!result) {
        return reject(res, 409, "rebind suggestion was just resolved by another admin", "ALREADY_RESOLVED");
      }
      res.json({ entry: result.updated, suggestion: result.marked });
    }),
  );

  // Dismiss a single rebind suggestion (admin doesn't like any of
  // the candidates; intends to fix the row by hand later).
  app.post(
    "/api/admin/qvd-registry/rebind-suggestions/:id/dismiss",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const id = String(req.params.id);
      const suggestion = await storage.getRebindSuggestion(id);
      if (!suggestion) return reject(res, 404, "rebind suggestion not found");
      if (suggestion.status !== "pending") {
        return reject(res, 409, `rebind suggestion already ${suggestion.status}`, "ALREADY_RESOLVED");
      }
      const username = currentActor(req).username;
      const marked = await auditedRegistryMutation(
        req,
        (s) => s.markRebindSuggestion(id, "dismissed", username),
        (result) => result ? {
          op: "rebind_dismissed",
          suggestionId: id,
          registryId: suggestion.registryId,
          candidateTable: suggestion.candidateTable,
        } : null,
      );
      if (!marked) {
        return reject(res, 409, "rebind suggestion was just resolved by another admin", "ALREADY_RESOLVED");
      }
      res.json({ suggestion: marked });
    }),
  );

  // ─── Auto-suggestions (Task #27) ──────────────────────────────────────
  // List pending suggestions the worker mined from completed conversions.
  // Read access is admin-only (the suggestions surface raw upstream
  // table/server names that aren't visible to analysts).
  app.get(
    "/api/admin/qvd-registry/suggestions",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const statusQuery = z
        .enum(["pending", "accepted", "dismissed", "all"])
        .default("pending")
        .safeParse(req.query.status ?? "pending");
      if (!statusQuery.success) {
        return reject(
          res,
          400,
          "status must be one of: pending, accepted, dismissed, all",
          "INVALID_STATUS",
        );
      }
      const status: SuggestionStatus | "all" = statusQuery.data;
      const suggestions =
        status === "all"
          ? [
              ...(await storage.listQvdRegistrySuggestions("pending")),
              ...(await storage.listQvdRegistrySuggestions("accepted")),
              ...(await storage.listQvdRegistrySuggestions("dismissed")),
            ]
          : await storage.listQvdRegistrySuggestions(status);
      res.json({ suggestions });
    }),
  );

  // Promote a suggestion into qvd_source_registry. Idempotent on the
  // suggestion side (mark pending→accepted only succeeds once); the
  // promoted registry row is created with the same Zod validation a
  // manual create goes through, so admins still get a 400 if the
  // upstream config is incomplete.
  app.post(
    "/api/admin/qvd-registry/suggestions/:id/accept",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const id = String(req.params.id);
      const overrideResult = suggestionOverrideSchema.safeParse(req.body ?? {});
      if (!overrideResult.success) {
        return reject(
          res,
          400,
          overrideResult.error.issues[0]?.message ?? "invalid override",
        );
      }
      const overrides = overrideResult.data;
      const suggestion = await storage.getQvdRegistrySuggestion(id);
      if (!suggestion) return reject(res, 404, "suggestion not found");
      if (suggestion.status !== "pending") {
        return reject(res, 409, `suggestion already ${suggestion.status}`, "ALREADY_RESOLVED");
      }
      // Allow per-accept overrides so the admin can edit-and-accept in one
      // call (the UI pre-fills these from the suggestion).
      const merged = {
        filenamePattern: overrides.filenamePattern ?? suggestion.filenamePattern,
        upstreamKind: overrides.upstreamKind ?? suggestion.upstreamKind,
        upstreamConfig: overrides.upstreamConfig ?? suggestion.upstreamConfig,
        notes: overrides.notes ?? `Auto-suggested from job ${suggestion.sourceJobId ?? "unknown"} (line ${suggestion.sourceLine ?? "?"})`,
        // Task #417 — the miner's observed script directory becomes the
        // dir pin by default; the admin can override or clear (null) it.
        sourceDirPath:
          overrides.sourceDirPath !== undefined
            ? overrides.sourceDirPath
            : (suggestion.sourceDirPath ?? null),
        // Fingerprint pins are admin-supplied only (suggestions are mined
        // from scripts, which carry no content hash).
        contentSha256: overrides.contentSha256 ?? null,
      };
      const parsed = qvdRegistryInsertSchema.safeParse(merged);
      if (!parsed.success) {
        return reject(res, 400, parsed.error.issues[0]?.message ?? "invalid override");
      }
      const cfgCheck = validateUpstreamConfig(
        parsed.data.upstreamKind,
        parsed.data.upstreamConfig,
      );
      if (!cfgCheck.ok) return reject(res, 400, cfgCheck.error);

      // Single DB transaction promotes the suggestion AND inserts the
      // registry row, or rolls both back. The `where status='pending'`
      // gate inside the transaction is the race winner: a concurrent
      // accept that loses gets `null` back and is 409'd here before we
      // emit a duplicate registry row.
      const result = await auditedRegistryMutation(
        req,
        (s) => s.acceptQvdRegistrySuggestion({
          suggestionId: id,
          payload: {
            ...parsed.data,
            createdBy: currentActor(req).username,
          },
          reviewedBy: currentActor(req).username,
        }),
        (result) => result && !result.patternConflict ? {
          op: result.alreadyExisted
            ? "accept_suggestion_existing"
            : "accept_suggestion",
          suggestionId: id,
          registryId: result.entryId,
          pattern: result.suggestion.filenamePattern,
          ...(parsed.data.sourceDirPath ? { dirPin: parsed.data.sourceDirPath } : {}),
          ...(parsed.data.contentSha256
            ? { hashPin: parsed.data.contentSha256.slice(0, 12) }
            : {}),
        } : null,
      );
      if (!result) {
        return reject(res, 409, "suggestion was just resolved by another admin", "ALREADY_RESOLVED");
      }
      if (result.patternConflict) {
        await appendAuditLog(
          registryAuditPayload(req, {
            op: "accept_suggestion_pattern_conflict",
            suggestionId: id,
            existingRegistryId: result.entryId,
            pattern: parsed.data.filenamePattern,
            suggestionStatus: "pending",
          }),
        );
        return reject(
          res,
          409,
          `pattern '${parsed.data.filenamePattern}' with the same origin pins is already mapped to a different upstream — edit the existing mapping at /admin/qvd-registry, or pin this suggestion to a different directory/fingerprint`,
          "PATTERN_CONFLICT",
        );
      }
      // 200 if we resolved against an existing equivalent registry row
      // (idempotent accept), 201 if we created a new one.
      res.status(result.alreadyExisted ? 200 : 201).json({
        entry: { id: result.entryId, ...parsed.data },
        suggestion: result.suggestion,
        alreadyExisted: !!result.alreadyExisted,
      });
    }),
  );

  app.post(
    "/api/admin/qvd-registry/suggestions/:id/dismiss",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const id = String(req.params.id);
      const existing = await storage.getQvdRegistrySuggestion(id);
      if (!existing) return reject(res, 404, "suggestion not found");
      if (existing.status !== "pending") {
        return reject(res, 409, `suggestion already ${existing.status}`, "ALREADY_RESOLVED");
      }
      // `markQvdRegistrySuggestion` is `WHERE status='pending'` — if a
      // concurrent admin resolved it between our pre-read and the
      // mark, we get `undefined` here. Treat that as the race-loser
      // and 409 *without* writing a misleading dismiss audit row.
      const marked = await auditedRegistryMutation(
        req,
        (s) => s.markQvdRegistrySuggestion(
          id,
          "dismissed",
          currentActor(req).username,
        ),
        (result) => result ? {
          op: "dismiss_suggestion",
          suggestionId: id,
          pattern: existing.filenamePattern,
        } : null,
      );
      if (!marked) {
        return reject(res, 409, "suggestion was just resolved by another admin", "ALREADY_RESOLVED");
      }
      res.json({ suggestion: marked });
    }),
  );
}