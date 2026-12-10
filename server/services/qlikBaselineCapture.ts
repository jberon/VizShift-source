/**
 * Task #62 + #86 — Best-effort Qlik baseline screenshot capture.
 *
 * Triggered at upload time (from `enqueueOrRun` in routes/jobs.ts and
 * the watcher ingest path) so that by the time the conversion worker
 * generates a PBIX and the Windows render sidecar starts diffing
 * pages, the Qlik baselines are already on file.
 *
 * Task #86 refactor: this module is now a thin orchestrator over
 * `QlikSenseClient` (server/services/qlikSenseClient.ts). The client
 * owns the REST calls, auth/transport classification, and endpoint
 * fallback; this file owns the per-job loop, the per-app capture
 * allowlist, and the sheet → candidate transform. Splitting them
 * lets future per-measure data-sample comparison reuse the same
 * client without duplicating the env / auth boilerplate.
 *
 * Operator config:
 *   - QLIK_BASELINE_BASE_URL  — required to enable
 *   - QLIK_BASELINE_TOKEN     — required to enable (Bearer)
 *   - QLIK_BASELINE_TIMEOUT_MS (optional, default 8000)
 *   - app_settings[qlik_baseline_app_allowlist] — optional CSV of
 *     Qlik app IDs to capture; empty/missing = capture all apps.
 *
 * NEVER throws. Returns `[]` on any failure (auth, transport, parse,
 * unsupported tenant, app-not-allowlisted) so an unreachable Qlik
 * instance never wedges a conversion. The analyst-facing manual upload
 * route in `routes/visualFidelity.ts` is the documented workaround when
 * REST capture isn't available.
 */
import { log } from "../index";
import { QlikSenseClient, resolveQlikSenseConfig, isAppCaptureEnabled } from "./qlikSenseClient";

export interface QlikBaselineCandidate {
  sheetId: string;
  sheetName: string;
  pngBytes: Buffer;
  width: number | null;
  height: number | null;
}

async function loadAppAllowlist(): Promise<string | null> {
  // Lazy + best-effort. Never lets an admin-storage failure block
  // baseline capture (worst case: capture proceeds for every app —
  // the same as default behavior).
  try {
    const { storage } = await import("../storage");
    const setting = await storage.getAppSetting?.("qlik_baseline_app_allowlist");
    if (typeof setting === "string") return setting;
    if (setting && typeof (setting as { value?: unknown }).value === "string") {
      return (setting as { value: string }).value;
    }
    return null;
  } catch {
    return null;
  }
}

export async function captureQlikBaselines(args: {
  jobId: string;
  qlikAppId: string | null;
  signal?: AbortSignal;
}): Promise<QlikBaselineCandidate[]> {
  const cfg = resolveQlikSenseConfig();
  if (!cfg) return [];
  if (!args.qlikAppId) return [];

  const allowlist = await loadAppAllowlist();
  if (!isAppCaptureEnabled(args.qlikAppId, allowlist)) {
    log(
      `qlikBaselineCapture: app ${args.qlikAppId} not in qlik_baseline_app_allowlist; skipping`,
      "info",
    );
    return [];
  }

  const client = new QlikSenseClient(cfg);
  const sheetsResult = await client.listSheets(args.qlikAppId, args.signal);
  if (!sheetsResult.ok) {
    log(
      `qlikBaselineCapture: list sheets ${sheetsResult.reason} for app ${args.qlikAppId}: ${sheetsResult.message}`,
      "warn",
    );
    return [];
  }

  const out: QlikBaselineCandidate[] = [];
  for (const sheet of sheetsResult.data) {
    const r = await client.fetchSheetThumbnail(args.qlikAppId, sheet.id, args.signal);
    if (!r.ok) {
      log(
        `qlikBaselineCapture: thumbnail ${r.reason} for ${args.qlikAppId}/${sheet.id}: ${r.message}`,
        "warn",
      );
      continue;
    }
    if (!r.data) continue; // 404 — sheet has no captured thumbnail
    out.push({
      sheetId: sheet.id,
      sheetName: sheet.name,
      pngBytes: r.data,
      width: null,
      height: null,
    });
  }

  return out;
}
