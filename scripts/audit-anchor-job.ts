#!/usr/bin/env tsx
/**
 * Task #249 — shipped, DB-backed audit-anchor job.
 *
 * This is the in-cluster / on-host form of external audit-chain anchoring
 * (the HTTP + service-cookie variant is `scripts/anchor-audit-chain.ts`).
 * It talks to the database directly via the storage layer, so it can run
 * as a Kubernetes CronJob or systemd timer alongside the app with no HTTP
 * session or cookie provisioning:
 *
 *   1. Verifies the audit hash chain end-to-end (bounded memory). If the
 *      chain is broken it refuses to anchor — we must never grant forensic
 *      legitimacy to a tampered tail.
 *   2. Fetches the current tail row. An empty (greenfield) chain is a
 *      no-op (exit 0, empty stdout).
 *   3. Writes a small JSON anchor document to `--out-dir` (mode 0o440).
 *   4. Emits an **auditable record** of the anchor into the tamper-evident
 *      log itself (so the chain carries evidence of its own anchoring
 *      cadence).
 *   5. Prints the anchor file path on **stdout** and nothing else, so a
 *      systemd unit can `ANCHOR=$(audit-anchor-job ...) && [[ -n "$ANCHOR" ]]
 *      && aws s3 cp "$ANCHOR" ...`. All logs go to stderr.
 *
 * Exit codes: 0 anchored (path on stdout) / 0 empty (empty stdout) /
 * 1 broken chain / 2 usage or unexpected error.
 *
 * The auditable record reuses the `file_downloaded` action with
 * `details.op="audit_chain_anchor"` (matching the verify route's
 * precedent) so no new CHECK-constrained enum value / migration / client
 * change is required.
 */
import "../server/loadEnv";
import { hostname } from "node:os";
import { argv, exit } from "node:process";
// Provider-dispatching barrel — the anchor job must target whichever
// engine the install actually runs (sqlite default / mssql enterprise),
// never SQL Server unconditionally. The DB-backed deps live in
// server/audit/anchorJobDeps.ts so the integration suites can run the
// job's real core against a live database.
import { db } from "../server/db";
import { runAuditAnchor } from "../server/audit/anchor";
import { buildAnchorJobDeps } from "../server/audit/anchorJobDeps";

interface Args {
  outDir: string;
  source?: string;
}

function die(msg: string): never {
  console.error(`audit-anchor-job: ${msg}`);
  exit(2);
}

function parseArgs(rawArgs: string[]): Args {
  const args: Partial<Args> = {};
  for (let i = 0; i < rawArgs.length; i++) {
    const a = rawArgs[i];
    if (a === "--out-dir") args.outDir = rawArgs[++i];
    else if (a === "--source") args.source = rawArgs[++i];
    else if (a === "--help" || a === "-h") {
      console.log(
        `Usage: audit-anchor-job --out-dir DIR [--source LABEL]

Verifies the VizShift audit hash chain directly against the database and
writes an anchor JSON file suitable for upload to a WORM store. Emits an
auditable record of each anchor. Exits non-zero on a broken chain — DO NOT
upload anchors when this exits non-zero. See docs/audit-integrity.md.`,
      );
      exit(0);
    } else die(`Unknown argument: ${a}`);
  }
  if (!args.outDir) die("--out-dir is required");
  return args as Args;
}

async function main(): Promise<void> {
  const args = parseArgs(argv.slice(2));

  const result = await runAuditAnchor(buildAnchorJobDeps(), {
    outDir: args.outDir,
    source: args.source ?? hostname(),
  });

  if (result.status === "broken") {
    console.error("audit-anchor-job: chain verification FAILED — refusing to anchor.");
    console.error(JSON.stringify(result.verify, null, 2));
    exit(1);
  }
  if (result.status === "empty") {
    console.error("audit-anchor-job: chain is empty (no audit rows); nothing to anchor.");
    exit(0);
  }
  // anchored — path on stdout, nothing else.
  console.log(result.anchorPath);
}

main()
  .then(() => db.destroy().catch(() => undefined))
  .catch(async (err) => {
    console.error("audit-anchor-job: unexpected error");
    console.error(err);
    await db.destroy().catch(() => undefined);
    exit(2);
  });
