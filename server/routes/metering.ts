/**
 * Per-org metering, quotas, and chargeback admin routes — Task #136.
 *
 *   GET    /api/admin/metering                                     — all orgs, current period
 *   GET    /api/admin/metering/:orgId                              — single org + 12-month trend
 *   GET    /api/admin/metering/quotas                              — all quotas
 *   PUT    /api/admin/metering/quotas/:orgId/:kind                 — set
 *   DELETE /api/admin/metering/quotas/:orgId/:kind                 — clear
 *   GET    /api/admin/metering/chargeback/:orgId/:periodYm.csv     — CSV
 *   GET    /api/admin/metering/chargeback/:orgId/:periodYm.pdf     — PDF
 *
 * Admin-only, audited (quota mutations only — read endpoints are not
 * sensitive enough to merit chain-row noise).
 */
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth, requireMinRole } from "../middleware/auth";
import { appendAuditLog } from "../audit/chain";
import { safeReqIp, safeReqHeader } from "../lib/reqContext";
import {
  METERING_EVENT_KINDS,
  getOrgTrend,
  getOrgUsage,
  listOrgUsageForPeriod,
  listQuotas,
  loadQuota,
  normalizeOrgId,
  periodYm,
  setQuota,
  deleteQuota,
} from "../services/metering";
import {
  buildChargebackReport,
  renderChargebackCsv,
  renderChargebackPdf,
} from "../services/chargebackReport";

// Typed enum so `kind.data` narrows to MeteringEventKind, no `as never`
// at the setQuota / loadQuota / deleteQuota call sites below.
const kindSchema = z.enum(
  METERING_EVENT_KINDS as unknown as readonly [
    (typeof METERING_EVENT_KINDS)[number],
    ...(typeof METERING_EVENT_KINDS)[number][],
  ],
);
const periodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "period must be YYYY-MM");
const orgIdSchema = z.string().min(1).max(255);

function actor(req: Request): { userId: string | null; username: string | null } {
  const u = req.user as { id?: string; username?: string } | undefined;
  return { userId: u?.id ?? null, username: u?.username ?? null };
}

export function registerMeteringRoutes(app: Express): void {
  // ── All orgs, current (or specified) period ───────────────────────
  app.get(
    "/api/admin/metering",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const period = periodSchema.safeParse(req.query.period ?? periodYm());
      if (!period.success) {
        return res.status(400).json({ error: "invalid period; expected YYYY-MM" });
      }
      const rows = await listOrgUsageForPeriod(period.data);
      res.json({ period: period.data, orgs: rows });
    }),
  );

  // ── All quotas ────────────────────────────────────────────────────
  app.get(
    "/api/admin/metering/quotas",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (_req: Request, res: Response) => {
      res.json({ quotas: await listQuotas() });
    }),
  );

  // ── One org: current + trend + quotas ─────────────────────────────
  app.get(
    "/api/admin/metering/:orgId",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const orgId = normalizeOrgId(String(req.params.orgId ?? ""));
      const period = periodSchema.safeParse(req.query.period ?? periodYm());
      if (!period.success) {
        return res.status(400).json({ error: "invalid period; expected YYYY-MM" });
      }
      const monthsBack = Math.max(1, Math.min(12, Number(req.query.months ?? 12)));
      const { getOrgStorageTrend } = await import("../services/metering");
      const [usage, trend, storageTrend, allQuotas] = await Promise.all([
        getOrgUsage(orgId, period.data),
        getOrgTrend(orgId, monthsBack),
        // Task #136 (review-fix #3) — real GB-month time-series for
        // the storage occupancy line, derived from
        // conversion_jobs.created_at + source_file_size cumulatively.
        getOrgStorageTrend(orgId, monthsBack),
        listQuotas(),
      ]);
      const quotas = allQuotas.filter((q) => q.orgId === orgId);
      res.json({ orgId, period: period.data, usage, trend, storageTrend, quotas });
    }),
  );

  // ── Set / clear quota ─────────────────────────────────────────────
  const setQuotaBody = z.object({ capPerMonth: z.number().int().min(0) });
  app.put(
    "/api/admin/metering/quotas/:orgId/:kind",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const orgId = orgIdSchema.parse(normalizeOrgId(String(req.params.orgId ?? "")));
      const kind = kindSchema.safeParse(String(req.params.kind ?? ""));
      if (!kind.success) return res.status(400).json({ error: "invalid event_kind" });
      const body = setQuotaBody.safeParse(req.body);
      if (!body.success) return res.status(400).json({ error: body.error.issues[0]?.message ?? "invalid body" });
      const who = actor(req);
      await setQuota(orgId, kind.data, body.data.capPerMonth, who.username);
      await appendAuditLog({
        jobId: null,
        userId: who.userId,
        username: who.username,
        action: "quota_set",
        details: { op: "quota_set", orgId, kind: kind.data, capPerMonth: body.data.capPerMonth },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      res.json({ ok: true, quota: await loadQuota(orgId, kind.data) });
    }),
  );

  app.delete(
    "/api/admin/metering/quotas/:orgId/:kind",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const orgId = orgIdSchema.parse(normalizeOrgId(String(req.params.orgId ?? "")));
      const kind = kindSchema.safeParse(String(req.params.kind ?? ""));
      if (!kind.success) return res.status(400).json({ error: "invalid event_kind" });
      const who = actor(req);
      await deleteQuota(orgId, kind.data);
      await appendAuditLog({
        jobId: null,
        userId: who.userId,
        username: who.username,
        action: "quota_cleared",
        details: { op: "quota_cleared", orgId, kind: kind.data },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      res.json({ ok: true });
    }),
  );

  // ── Chargeback CSV / PDF ──────────────────────────────────────────
  app.get(
    "/api/admin/metering/chargeback/:orgId/:periodYm.csv",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const orgId = normalizeOrgId(String(req.params.orgId ?? ""));
      const period = periodSchema.safeParse(String(req.params.periodYm ?? ""));
      if (!period.success) return res.status(400).json({ error: "invalid period; expected YYYY-MM" });
      const { getOrgStorageGbMonths } = await import("../services/metering");
      const [usage, gb] = await Promise.all([
        getOrgUsage(orgId, period.data),
        getOrgStorageGbMonths(orgId, period.data).catch(() => 0),
      ]);
      const report = buildChargebackReport(orgId, period.data, usage, undefined, undefined, gb);
      // Task #416: chargeback exports are billing-relevant file egress.
      const whoCsv = actor(req);
      await appendAuditLog({
        jobId: null,
        userId: whoCsv.userId,
        username: whoCsv.username,
        action: "file_downloaded",
        details: { op: "metering_chargeback_csv", orgId, period: period.data },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="chargeback-${orgId}-${period.data}.csv"`,
      );
      res.send(renderChargebackCsv(report));
    }),
  );

  app.get(
    "/api/admin/metering/chargeback/:orgId/:periodYm.pdf",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const orgId = normalizeOrgId(String(req.params.orgId ?? ""));
      const period = periodSchema.safeParse(String(req.params.periodYm ?? ""));
      if (!period.success) return res.status(400).json({ error: "invalid period; expected YYYY-MM" });
      const { getOrgStorageGbMonths } = await import("../services/metering");
      const [usage, gb] = await Promise.all([
        getOrgUsage(orgId, period.data),
        getOrgStorageGbMonths(orgId, period.data).catch(() => 0),
      ]);
      const report = buildChargebackReport(orgId, period.data, usage, undefined, undefined, gb);
      const whoPdf = actor(req);
      await appendAuditLog({
        jobId: null,
        userId: whoPdf.userId,
        username: whoPdf.username,
        action: "file_downloaded",
        details: { op: "metering_chargeback_pdf", orgId, period: period.data },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="chargeback-${orgId}-${period.data}.pdf"`,
      );
      res.send(renderChargebackPdf(report));
    }),
  );
}
