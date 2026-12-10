/**
 * Monthly chargeback emission scheduler — Task #136.
 *
 * On the first day of each month at 02:00 UTC, generates a chargeback
 * CSV+PDF for every org that produced metering events in the prior
 * month and writes them under `STORAGE_DIR/chargeback/YYYY-MM/{orgId}.{csv,pdf}`.
 *
 * Polling cadence: 1 hour. We intentionally avoid cron — operators
 * should not need a separate process. The scheduler skips quietly
 * when the trigger window has already been emitted (idempotency
 * marker file `STORAGE_DIR/chargeback/YYYY-MM/.emitted`). A failure
 * during emission is logged but does not crash the worker.
 *
 * Pattern lifted from registryDriftScheduler.ts.
 */
import * as fs from "fs/promises";
import * as path from "path";
import { Readable } from "stream";
import {
  listOrgUsageForPeriod,
  periodYm,
  lastNPeriods,
  getOrgStorageGbMonths,
} from "../services/metering";
import {
  buildChargebackReport,
  renderChargebackCsv,
  renderChargebackPdf,
} from "../services/chargebackReport";
import { appendAuditLog } from "../audit/chain";
import { getStorageAdapter } from "../storage-adapter";
import { randomUUID } from "crypto";

function chargebackRoot(): string {
  return path.join(process.env.STORAGE_DIR ?? "./storage", "chargeback");
}

function priorPeriod(): string {
  // lastNPeriods(2) = [prev, current]; index 0 is the prior month.
  return lastNPeriods(2)[0];
}

function shouldEmitNow(now: Date = new Date()): boolean {
  return now.getUTCDate() === 1 && now.getUTCHours() === 2;
}

/**
 * Catch-up predicate for the immediate startup tick. If the API
 * server restarts during or after the 02:00 UTC window on day 1
 * (e.g. node restart, k8s pod reschedule), we don't want to lose
 * the entire month — the prior period emit goes through as long
 * as we're still on day 1 and past 02:00 UTC. The `.emitted`
 * marker idempotency in `emitChargebackForPeriod` makes this safe
 * to call unconditionally on startup.
 */
function shouldCatchUpOnStartup(now: Date = new Date()): boolean {
  return now.getUTCDate() === 1 && now.getUTCHours() >= 2;
}

export async function emitChargebackForPeriod(period: string): Promise<{
  emitted: number;
  skipped: boolean;
}> {
  const dir = path.join(chargebackRoot(), period);
  const marker = path.join(dir, ".emitted");
  try {
    await fs.access(marker);
    return { emitted: 0, skipped: true };
  } catch {
    /* not yet emitted */
  }
  await fs.mkdir(dir, { recursive: true });
  const orgs = await listOrgUsageForPeriod(period);
  let count = 0;
  // Task #136 (review-fix) — persist via the project's storage
  // adapter abstraction so S3 / on-prem volumes both work. We keep
  // the local-FS write as a redundant on-disk archive (operators
  // expect a deterministic local path for finance pickup), but the
  // adapter object is the canonical artifact recorded in the audit
  // row's `details.objectPaths`.
  const adapter = getStorageAdapter();
  const objectPaths: Array<{ orgId: string; csv: string; pdf: string }> = [];
  for (const o of orgs) {
    // Task #136 (review-fix) — augment with current GB occupancy so
    // the report carries the operator-meaningful storage line.
    const gbMonths = await getOrgStorageGbMonths(o.orgId, period).catch(() => 0);
    const report = buildChargebackReport(o.orgId, period, o.usage, undefined, undefined, gbMonths);
    const safeOrg = o.orgId.replace(/[^a-zA-Z0-9._-]/g, "_");
    const csv = renderChargebackCsv(report);
    const pdf = renderChargebackPdf(report);
    // Local-FS archive (kept).
    await fs.writeFile(path.join(dir, `${safeOrg}.csv`), csv, "utf8");
    await fs.writeFile(path.join(dir, `${safeOrg}.pdf`), pdf);
    // Storage-adapter persistence (canonical, S3-aware). Object IDs
    // include the period + safe-org so finance can locate them.
    const csvId = `chargeback-${period}-${safeOrg}-${randomUUID()}.csv`;
    const pdfId = `chargeback-${period}-${safeOrg}-${randomUUID()}.pdf`;
    let csvPath = `local://${path.join(dir, `${safeOrg}.csv`)}`;
    let pdfPath = `local://${path.join(dir, `${safeOrg}.pdf`)}`;
    try {
      await adapter.writeUpload(csvId, Readable.from(Buffer.from(csv, "utf8")), "text/csv");
      await adapter.writeUpload(pdfId, Readable.from(pdf), "application/pdf");
      csvPath = `/objects/uploads/${csvId}`;
      pdfPath = `/objects/uploads/${pdfId}`;
    } catch (err) {
      console.error("[chargebackScheduler] adapter write failed (local archive remains):", (err as Error).message);
    }
    objectPaths.push({ orgId: o.orgId, csv: csvPath, pdf: pdfPath });
    count++;
  }
  await fs.writeFile(marker, new Date().toISOString(), "utf8");
  // One audit row per emission cycle (best-effort).
  try {
    await appendAuditLog({
      jobId: null,
      userId: null,
      username: "chargebackScheduler",
      action: "chargeback_emitted",
      details: {
        op: "chargeback_emitted",
        period,
        orgsEmitted: count,
        dir,
        objectPaths,
      },
      ipAddress: null,
      userAgent: null,
    });
  } catch (err) {
    console.error("[chargebackScheduler] audit write failed:", (err as Error).message);
  }
  return { emitted: count, skipped: false };
}

export function startChargebackScheduler(opts?: {
  intervalMs?: number;
}): () => void {
  const intervalMs = opts?.intervalMs ?? 60 * 60 * 1000; // 1h
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const tick = async (catchUp = false) => {
    if (stopped) return;
    try {
      // Restart-robust: on startup we also check the catch-up window
      // (day 1 with UTC hour >= 2) — the .emitted marker prevents a
      // double emit if we already ran successfully for this period.
      if (shouldEmitNow() || (catchUp && shouldCatchUpOnStartup())) {
        const period = priorPeriod();
        const result = await emitChargebackForPeriod(period);
        if (!result.skipped) {
          console.log(
            `[chargebackScheduler] emitted ${result.emitted} report(s) for ${period}`,
          );
        }
      }
    } catch (err) {
      console.error("[chargebackScheduler] tick failed:", (err as Error).message);
    } finally {
      if (!stopped) timer = setTimeout(tick, intervalMs);
    }
  };

  // Restart-robust startup: fire an immediate catch-up tick (the
  // .emitted marker prevents double-emit) before settling into the
  // 1h cadence. This closes the gap where a process restart during
  // the 02:00 UTC day-1 window would otherwise lose the entire month.
  timer = setTimeout(() => tick(true), 0);

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}

// Exposed for tests.
export const _internal = {
  shouldEmitNow,
  shouldCatchUpOnStartup,
  priorPeriod,
  chargebackRoot,
};
