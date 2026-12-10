/**
 * Task #137 — admin routes for AD/Entra group → role mapping.
 *
 *   GET    /api/admin/group-role-mapping            → merged map + meta
 *   PUT    /api/admin/group-role-mapping            → save / replace stored override (audited diff)
 *   DELETE /api/admin/group-role-mapping            → drop the stored override (env-only)
 *   GET    /api/admin/group-role-mapping/history    → recent diff audit rows
 *   POST   /api/admin/group-role-mapping/effective  → resolve groups → role with the active map
 *
 * All admin-only. Every state-changing route emits a
 * `group_role_mapping_changed` audit row carrying the structured diff
 * so a forensic question like "who added Bob to the admin group?" is
 * answerable from the audit chain alone — without diffing two
 * consecutive snapshots by hand.
 */
import type { Express, Request, Response } from "express";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth, requireMinRole } from "../middleware/auth";
import { parsePageParams } from "./pagination";
import { appendAuditLog } from "../audit/chain";
import { safeReqIp, safeReqHeader } from "../lib/reqContext";
import { storage } from "../storage";
import {
  loadGroupRoleMappingMeta,
  loadMergedRoleMap,
  saveGroupRoleMappingConfig,
  clearGroupRoleMappingConfig,
  validateGroupRoleMappingConfig,
  diffMappings,
  resolveRoleFromGroups,
  readEnvRoleMap,
  type GroupRoleMappingConfig,
  type MergedRoleMap,
  type Role,
} from "../services/groupRoleMappingSettings";

/**
 * Reconstruct the merged role map as it stood at a point in time T,
 * using the `group_role_mapping_changed` audit chain. Each `op:saved`
 * row carries the full `details.after` snapshot; each `op:cleared`
 * row reverts the stored config to empty. We walk the audit log in
 * reverse-chronological order and return the config that was active
 * at T (i.e. the most recent saved snapshot at or before T, unless
 * a `cleared` row sits between then and T).
 *
 * Caveat: env-driven OIDC_/SAML_ROLE_MAP_* values are not audited,
 * so we layer the *current* env on top. The historical answer is
 * exact for the DB-managed override (which is the part operators
 * change frequently); the env layer is a best-effort approximation.
 */
async function buildHistoricalMergedMap(asOf: Date): Promise<MergedRoleMap> {
  // Task #137 follow-up — server-side action+date filter so this stays
  // correct in busy tenants where unrelated audit traffic could push
  // mapping events out of any reasonable LIMIT window. We only need
  // the most-recent qualifying row to reconstruct state, so LIMIT 1 is
  // sufficient and the rest of the loop is defensive.
  const relevant = await storage.getAuditLogs({
    action: "group_role_mapping_changed",
    createdBefore: asOf,
    limit: 1,
    offset: 0,
  });
  let storedAtT: GroupRoleMappingConfig = { map: {}, defaultRole: null };
  for (const row of relevant) {
    const details = (row.details ?? {}) as { op?: string; after?: GroupRoleMappingConfig };
    if (details.op === "saved" && details.after) {
      const v = validateGroupRoleMappingConfig(details.after);
      if (v.ok) {
        storedAtT = v.config;
      }
      break;
    }
    if (details.op === "cleared") {
      storedAtT = { map: {}, defaultRole: null };
      break;
    }
  }
  const fromEnv = readEnvRoleMap();
  return {
    map: { ...fromEnv.map, ...storedAtT.map },
    defaultRole: storedAtT.defaultRole ?? fromEnv.defaultRole ?? "viewer",
    sources: { env: fromEnv.map, stored: storedAtT.map },
  };
}

function actor(req: Request): { userId: string | null; username: string | null } {
  const u = req.user as { id?: string; username?: string } | undefined;
  return { userId: u?.id ?? null, username: u?.username ?? null };
}

export function registerGroupRoleMappingRoutes(app: Express): void {
  app.get(
    "/api/admin/group-role-mapping",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (_req: Request, res: Response) => {
      const meta = await loadGroupRoleMappingMeta();
      const merged = await loadMergedRoleMap();
      res.json({ ...meta, merged });
    }),
  );

  app.put(
    "/api/admin/group-role-mapping",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const validated = validateGroupRoleMappingConfig(req.body);
      if (!validated.ok) {
        return res.status(400).json({ error: validated.error, code: "INVALID_CONFIG" });
      }
      const before = (await loadGroupRoleMappingMeta()).config;
      const after = validated.config;
      const diff = diffMappings(before, after);
      const who = actor(req);
      await saveGroupRoleMappingConfig(after, who.userId);
      await appendAuditLog({
        jobId: null,
        userId: who.userId,
        username: who.username,
        action: "group_role_mapping_changed",
        details: { op: "saved", diff, after },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      const meta = await loadGroupRoleMappingMeta();
      const merged = await loadMergedRoleMap();
      return res.json({ ok: true, ...meta, merged, diff });
    }),
  );

  app.delete(
    "/api/admin/group-role-mapping",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const before = (await loadGroupRoleMappingMeta()).config;
      const after: GroupRoleMappingConfig = { map: {}, defaultRole: null };
      const diff = diffMappings(before, after);
      await clearGroupRoleMappingConfig();
      const who = actor(req);
      await appendAuditLog({
        jobId: null,
        userId: who.userId,
        username: who.username,
        action: "group_role_mapping_changed",
        details: { op: "cleared", diff },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      const meta = await loadGroupRoleMappingMeta();
      const merged = await loadMergedRoleMap();
      return res.json({ ok: true, ...meta, merged, diff });
    }),
  );

  app.get(
    "/api/admin/group-role-mapping/history",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const { limit } = parsePageParams(req.query as Record<string, unknown>, { defaultLimit: 50, maxLimit: 200 });
      // Task #137 follow-up — server-side filter so the history pane
      // stays correct in busy tenants where unrelated audit traffic
      // could push mapping events out of any reasonable LIMIT window.
      const rows = await storage.getAuditLogs({
        action: "group_role_mapping_changed",
        limit,
        offset: 0,
      });
      const history = rows.map((row) => ({
          id: row.id,
          createdAt: row.createdAt,
          username: row.username ?? null,
          ipAddress: row.ipAddress ?? null,
          details: row.details ?? null,
        }));
      res.json({ history, total: history.length });
      return;
    }),
  );

  app.post(
    "/api/admin/group-role-mapping/effective",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      // Caller supplies:
      //   { groups: string[] }                          → resolve against current map
      //   { groups, username }                          → also include the user's
      //                                                   currently persisted role
      //                                                   for drift comparison
      //   { groups, asOf: ISO-8601 timestamp }          → resolve against the
      //                                                   historical merged map
      //                                                   reconstructed from the
      //                                                   `group_role_mapping_changed`
      //                                                   audit chain at time T
      const body = req.body as { groups?: unknown; username?: unknown; asOf?: unknown };
      if (!Array.isArray(body.groups) || !body.groups.every((g) => typeof g === "string")) {
        return res.status(400).json({ error: "groups must be string[]", code: "INVALID_INPUT" });
      }
      let asOfDate: Date | null = null;
      if (body.asOf !== undefined && body.asOf !== null && body.asOf !== "") {
        if (typeof body.asOf !== "string") {
          return res.status(400).json({ error: "asOf must be an ISO-8601 string", code: "INVALID_INPUT" });
        }
        const d = new Date(body.asOf);
        if (Number.isNaN(d.getTime())) {
          return res.status(400).json({ error: "asOf must be a valid ISO-8601 timestamp", code: "INVALID_INPUT" });
        }
        asOfDate = d;
      }
      const merged = asOfDate
        ? await buildHistoricalMergedMap(asOfDate)
        : await loadMergedRoleMap();
      const resolved = resolveRoleFromGroups(body.groups, merged);
      let storedRole: string | null = null;
      let drift = false;
      if (typeof body.username === "string" && body.username.length > 0) {
        const u = await storage.getUserByUsername(body.username);
        storedRole = u?.role ?? null;
        // Drift only meaningful for the live (current-time) resolution;
        // for historical asOf queries the persisted role is the
        // *current* value and not directly comparable.
        drift = !asOfDate && storedRole !== null && storedRole !== resolved.role;
      }
      return res.json({
        resolved: resolved.role,
        matchedGroup: resolved.matchedGroup,
        defaultRoleApplied: resolved.matchedGroup === null,
        groups: body.groups,
        storedRole,
        drift,
        merged,
        asOf: asOfDate ? asOfDate.toISOString() : null,
        historical: asOfDate !== null,
      });
    }),
  );
}
