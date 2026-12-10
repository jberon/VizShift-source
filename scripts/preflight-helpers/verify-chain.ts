#!/usr/bin/env tsx
/**
 * Sprint #12 fix: extracted from `scripts/preflight.ts`.
 *
 * The preflight script previously invoked the audit-chain check via
 * `npx tsx -e '<source-with-top-level-await>'`. esbuild's CJS target
 * rejects top-level await, so the check failed at parse time and the
 * preflight summary silently degraded (FAIL count went up while no
 * actual chain anomaly was present). Extracting to a real `.ts` file
 * means tsx loads it as ESM and top-level await works as written.
 *
 * Contract:
 *   - stdout: a single JSON object `{ ok: boolean, totalRows: number, ... }`
 *   - exit 0 if `ok === true`, else exit 1
 *   - all logs go to stderr
 */
import "../../server/loadEnv"; // FIRST — no-op when spawned by preflight.ts (env inherited), needed when run standalone against a .env install
import { storage } from "../../server/storage";

const result = await storage.verifyAuditChain({});
process.stdout.write(JSON.stringify(result));
process.exit(result.ok ? 0 : 1);
