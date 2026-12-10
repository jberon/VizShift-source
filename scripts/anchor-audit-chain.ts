#!/usr/bin/env tsx
/**
 * Sprint #9 follow-up: external WORM anchoring of the audit hash chain.
 *
 * What this does
 * --------------
 * 1. Calls `GET /api/admin/audit/verify` against a running VizShift instance
 *    using a service-account API session cookie.  If the chain is *already*
 *    broken, the script exits non-zero **before** writing an anchor — we
 *    must never anchor a tampered state and grant it forensic legitimacy.
 * 2. Calls `GET /api/admin/audit/tail?limit=1` to fetch the current tail
 *    `rowHash` and the row's `id` + `createdAt`.
 * 3. Writes a JSON anchor file to `--out-dir` named
 *    `vizshift-anchor-<ISO8601>.json` containing the hostname, verify
 *    result, tail row, and the timestamp the anchor was captured.
 * 4. Prints the anchor file path on **stdout** and *nothing else*, so
 *    callers can safely do `ANCHOR=$(anchor-audit-chain ...)`. All
 *    log/info/error messages go to **stderr**.
 * 5. Exits 0 on success, 0 with empty stdout when the chain is empty
 *    (greenfield install — nothing to anchor), non-zero on any failure
 *    or on a broken chain (never anchor a tampered tail).
 *
 * Pipeline contract for systemd / cron:
 *
 *      ANCHOR=$(anchor-audit-chain ...) \
 *        && [[ -n "$ANCHOR" ]] \
 *        && aws s3 cp "$ANCHOR" ...
 *
 * The `[[ -n "$ANCHOR" ]]` guard is required so the empty-chain case
 * (exit 0 + empty stdout) skips the upload cleanly without invoking
 * the uploader against a bogus path.
 *
 * What this does NOT do
 * ---------------------
 * Upload to S3 / Azure Blob / MinIO. That is intentional:
 *
 *   - On-prem healthcare deployments target a wide variety of WORM stores
 *     (S3 Object Lock, Azure Blob immutability policies, NetApp SnapLock,
 *     MinIO retention, EMC Centera, …).  Each has its own auth model.
 *   - Your platform team almost certainly already has a curated upload
 *     path with key rotation, network policy, and retention enforcement.
 *
 * The expected wiring is a systemd timer (or Kubernetes CronJob) that:
 *
 *   1. runs this script (`--out-dir /var/lib/vizshift/anchors`)
 *   2. on success, runs your local upload command (e.g. `aws s3 cp`,
 *      `az storage blob upload --auth-mode login`, `mc cp`) with the
 *      site-specific retention policy.
 *
 * See `deploy/systemd/vizshift-audit-anchor.{service,timer}` for an
 * example unit pair, and `docs/audit-integrity.md` for the operational
 * runbook.
 *
 * Usage
 * -----
 *   tsx scripts/anchor-audit-chain.ts \
 *     --base-url https://vizshift.internal.example.org \
 *     --cookie-file /etc/vizshift/anchor.cookie \
 *     --out-dir /var/lib/vizshift/anchors
 *
 * Auth
 * ----
 * The two endpoints require role >= admin.  Provision a dedicated service
 * account (e.g. `audit-anchor@example.org`) and write its session cookie
 * to a file readable only by the systemd unit user (`chmod 0400`).  Do
 * NOT reuse a human admin account.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { join } from "node:path";
import { argv, exit } from "node:process";
// Shared, dependency-light anchor document builders (Task #249). Importing
// the runtime builders from `server/audit/anchor` is safe — that module's
// only runtime import is `node:path`. `VerifyResult` is imported as a TYPE
// (erased at build time), so it does NOT drag in `server/audit/chain`'s
// runtime `db` import.
import {
  buildAnchorDocument,
  anchorFileName,
  type AnchorTailRow,
} from "../server/audit/anchor";
import type { VerifyResult } from "../server/audit/chain";

interface Args {
  baseUrl: string;
  cookieFile: string;
  outDir: string;
}

function parseArgs(rawArgs: string[]): Args {
  const args: Partial<Args> = {};
  for (let i = 0; i < rawArgs.length; i++) {
    const a = rawArgs[i];
    if (a === "--base-url") args.baseUrl = rawArgs[++i];
    else if (a === "--cookie-file") args.cookieFile = rawArgs[++i];
    else if (a === "--out-dir") args.outDir = rawArgs[++i];
    else if (a === "--help" || a === "-h") {
      printHelp();
      exit(0);
    } else {
      die(`Unknown argument: ${a}`);
    }
  }
  if (!args.baseUrl) die("--base-url is required");
  if (!args.cookieFile) die("--cookie-file is required");
  if (!args.outDir) die("--out-dir is required");
  return args as Args;
}

function printHelp(): void {
  console.log(
    `Usage: anchor-audit-chain --base-url URL --cookie-file PATH --out-dir DIR

Verifies the VizShift audit hash chain and writes an anchor JSON file
suitable for immediate upload to a WORM store (S3 Object Lock, Azure
Blob immutability, NetApp SnapLock, MinIO retention, …).

Exits non-zero if verification fails — DO NOT upload anchors when this
script exits non-zero, you would be legitimizing a tampered state.

See docs/audit-integrity.md for full operational guidance.`,
  );
}

function die(msg: string): never {
  console.error(`anchor-audit-chain: ${msg}`);
  exit(2);
}

async function getJson<T>(url: string, cookie: string): Promise<T> {
  const res = await fetch(url, {
    headers: { Cookie: cookie, Accept: "application/json" },
    redirect: "manual",
  });
  if (res.status === 401 || res.status === 403) {
    die(
      `auth failed (${res.status}) hitting ${url} — cookie expired? Re-issue the service account session.`,
    );
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "<unreadable>");
    die(`HTTP ${res.status} from ${url}: ${body.slice(0, 500)}`);
  }
  return (await res.json()) as T;
}

async function main(): Promise<void> {
  const args = parseArgs(argv.slice(2));
  const cookie = (await readFile(args.cookieFile, "utf8")).trim();
  if (!cookie) die(`cookie file is empty: ${args.cookieFile}`);

  const base = args.baseUrl.replace(/\/+$/, "");

  // 1) Verify FIRST. Anchoring a broken chain would be malpractice.
  const verify = await getJson<VerifyResult>(
    `${base}/api/admin/audit/verify`,
    cookie,
  );
  if (!verify.ok) {
    console.error(
      `anchor-audit-chain: chain verification FAILED — refusing to anchor.`,
    );
    console.error(JSON.stringify(verify, null, 2));
    exit(1);
  }

  // 2) Fetch the tail row.
  const tail = await getJson<{ rows: AnchorTailRow[] }>(
    `${base}/api/admin/audit/tail?limit=1`,
    cookie,
  );
  if (tail.rows.length === 0) {
    // Empty chain isn't an error (greenfield install) but there is
    // nothing to anchor. Exit 0 with **empty stdout** — the systemd
    // unit's `[[ -n "$ANCHOR" ]]` guard then skips the upload step
    // without paging anyone. Informational message goes to stderr only.
    console.error(
      "anchor-audit-chain: chain is empty (no audit rows); nothing to anchor.",
    );
    exit(0);
  }
  const tailRow = tail.rows[0];
  if (!tailRow.rowHash) {
    die("tail row has empty rowHash — pre-Sprint-9 row leaked into tail?");
  }

  // 3) Compose the anchor document via the shared builder. Keep it small +
  //    textual; WORM stores bill per-object on some platforms, and the
  //    smaller the anchor the cheaper the 7-year retention horizon.
  const capturedAt = new Date().toISOString();
  const anchor = buildAnchorDocument({
    verify,
    tail: tailRow,
    capturedAt,
    capturedBy: hostname(),
    source: base,
  });

  await mkdir(args.outDir, { recursive: true });
  const outPath = join(args.outDir, anchorFileName(capturedAt));
  await writeFile(outPath, JSON.stringify(anchor, null, 2) + "\n", {
    mode: 0o440,
  });
  console.log(outPath);
}

main().catch((err) => {
  console.error("anchor-audit-chain: unexpected error");
  console.error(err);
  exit(2);
});
