/**
 * Task #513 — provoke REAL Microsoft throttling on a pilot Fabric tenant
 * and prove the recovery path against it.
 *
 * The throttle-recovery machinery (Task #507: withThrottleRetries honoring
 * Retry-After, the "throttled" outcome eligible for Continue) is proven
 * against SIMULATED responses only. This script closes the loop with a
 * live tenant:
 *
 *   1. Burst — escalating waves of concurrent read-only GETs
 *      (listWorkspaceItems) until Microsoft actually throttles.
 *   2. Record — every throttle's raw wire form lands in the in-process
 *      evidence recorder (server/services/fabricApi.ts, Task #513):
 *      verbatim Retry-After header + errorCode.
 *   3. Compare — observed forms vs what the retry path parses
 *      (parseRetryAfterMs) and classifies (FABRIC_THROTTLE_ERROR_CODES).
 *      A mismatch is named with the exact fix, never buried.
 *   4. Recover — the SAME withThrottleRetries HELPER the bulk routes use
 *      runs until a request succeeds again, honoring the observed
 *      Retry-After. Helper-level proof only: the production bulk-pass
 *      loop (pass deadline, totals, Continue eligibility) is not
 *      exercised here — that half of the proof is runbook Route A.
 *
 * Nothing here simulates anything: every claim in the output derives from
 * a live Microsoft response. If throttling cannot be provoked within the
 * request budget, the script says so and exits 2 — that is a truthful
 * "not proven today", not a failure of the retry path.
 *
 * Environment (see docs/fabric-pilot-runbook.md §"Throttling recovery proof"):
 *   FABRIC_PILOT_WORKSPACE_ID   required — workspace GUID to list items in
 *   FABRIC_PILOT_AUTH_MODE      client_secret (default) | certificate | default_azure
 *   FABRIC_PILOT_TENANT_ID      required for client_secret / certificate
 *   FABRIC_PILOT_CLIENT_ID      required for client_secret / certificate
 *   FABRIC_PILOT_CLIENT_SECRET  required for client_secret
 *   FABRIC_PILOT_CERT_PEM_FILE  required for certificate (path to PEM)
 *   FABRIC_BURST_MAX_REQUESTS   default 1000 — hard cap on burst GETs
 *   FABRIC_BURST_CONCURRENCY    default 32   — parallel GETs per wave
 *   FABRIC_BURST_RECOVERY_BUDGET_MS  default 300000 — recovery phase deadline
 *   FABRIC_BURST_RECOVERY_RETRIES    default 8 — recovery-phase retry cap
 *     (production bulk passes use THROTTLE_MAX_RETRIES=3 inside a pass
 *     deadline; the proof phase allows more retries so a long real-world
 *     Retry-After can still complete — the MECHANISM exercised is identical)
 *
 * Exit codes:
 *   0 — throttling observed, forms matched the parser, and the retry
 *       HELPER recovered (wire-form + helper-recovery proof; the
 *       bulk-pass totals/Continue half still needs runbook Route A)
 *   1 — throttling observed but a form/code MISMATCH was found (fix + pin)
 *   2 — could not provoke throttling within the request budget (honest no-result)
 *   3 — setup/auth/baseline failure (nothing about throttling was tested)
 *   4 — throttling observed and forms matched, but recovery did not
 *       complete within the recovery budget (rerun with a larger budget)
 *
 * Read-only by design: the burst issues GET /workspaces/{id}/items only —
 * it never creates, runs, or deletes anything. Coordinate with the tenant
 * admin anyway: the burst deliberately consumes API quota, and other
 * Fabric clients of the same capacity may see 429s while it runs.
 */
import "../server/loadEnv"; // FIRST — standalone script must see .env before any env-reading import
import fs from "node:fs";
import path from "node:path";
import {
  FABRIC_API_BASE,
  FABRIC_THROTTLE_ERROR_CODES,
  THROTTLE_MAX_RETRIES,
  acquireFabricApiToken,
  listWorkspaceItems,
  withThrottleRetries,
  getFabricThrottleObservations,
  resetFabricThrottleObservations,
  type FabricMovementCredential,
  type FabricThrottleObservation,
} from "../server/services/fabricApi";

const REAL_FABRIC_BASE = "https://api.fabric.microsoft.com/v1";

function intEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n <= 0) {
    console.error(`${name} must be a positive integer (got "${raw}")`);
    process.exit(3);
  }
  return n;
}

function fail(code: number, message: string): never {
  console.error(`\n${message}`);
  process.exit(code);
}

async function main(): Promise<void> {
  // ── Guard: real Microsoft origin only ─────────────────────────────────
  // This proof is meaningless against the FABRIC_API_TEST_BASE stub (and a
  // burst against a local stub would "pass" without proving anything).
  if (FABRIC_API_BASE !== REAL_FABRIC_BASE) {
    fail(
      3,
      `Refusing to run: FABRIC_API_BASE is "${FABRIC_API_BASE}", not the real Microsoft origin ` +
        `(${REAL_FABRIC_BASE}). This script proves behavior against REAL Microsoft throttling; ` +
        `unset FABRIC_API_TEST_BASE (or run outside dev/test) and retry.`,
    );
  }

  const workspaceId = process.env.FABRIC_PILOT_WORKSPACE_ID?.trim();
  if (!workspaceId) fail(3, "FABRIC_PILOT_WORKSPACE_ID is required (workspace GUID).");

  const authMode = process.env.FABRIC_PILOT_AUTH_MODE?.trim() || "client_secret";
  const tenantId = process.env.FABRIC_PILOT_TENANT_ID?.trim();
  const clientId = process.env.FABRIC_PILOT_CLIENT_ID?.trim();
  const clientSecret = process.env.FABRIC_PILOT_CLIENT_SECRET;
  const certPemFile = process.env.FABRIC_PILOT_CERT_PEM_FILE?.trim();

  const cred: FabricMovementCredential = { authMode };
  if (authMode === "client_secret") {
    if (!tenantId || !clientId || !clientSecret) {
      fail(
        3,
        "client_secret mode needs FABRIC_PILOT_TENANT_ID, FABRIC_PILOT_CLIENT_ID and FABRIC_PILOT_CLIENT_SECRET.",
      );
    }
    Object.assign(cred, { tenantId, clientId, clientSecret });
  } else if (authMode === "certificate") {
    if (!tenantId || !clientId || !certPemFile) {
      fail(
        3,
        "certificate mode needs FABRIC_PILOT_TENANT_ID, FABRIC_PILOT_CLIENT_ID and FABRIC_PILOT_CERT_PEM_FILE.",
      );
    }
    let pem: string;
    try {
      pem = fs.readFileSync(certPemFile, "utf8");
    } catch (e) {
      fail(3, `Could not read FABRIC_PILOT_CERT_PEM_FILE (${certPemFile}): ${(e as Error).message}`);
    }
    Object.assign(cred, { tenantId, clientId, certificatePem: pem });
  } else if (authMode === "default_azure") {
    if (clientId) Object.assign(cred, { clientId });
  } else {
    fail(3, `Unknown FABRIC_PILOT_AUTH_MODE "${authMode}" (client_secret | certificate | default_azure).`);
  }

  const maxRequests = intEnv("FABRIC_BURST_MAX_REQUESTS", 1000);
  const concurrency = intEnv("FABRIC_BURST_CONCURRENCY", 32);
  const recoveryBudgetMs = intEnv("FABRIC_BURST_RECOVERY_BUDGET_MS", 300_000);
  const recoveryRetries = intEnv("FABRIC_BURST_RECOVERY_RETRIES", 8);

  console.log(`Fabric throttle burst (Task #513)`);
  console.log(`  base:        ${FABRIC_API_BASE}`);
  console.log(`  workspace:   ${workspaceId}`);
  console.log(`  auth mode:   ${authMode}${tenantId ? ` (tenant ${tenantId.slice(0, 8)}…)` : ""}`);
  console.log(`  burst cap:   ${maxRequests} requests, ${concurrency} concurrent per wave`);
  console.log(`  recovery:    budget ${recoveryBudgetMs} ms, up to ${recoveryRetries} retries`);
  console.log(
    `  (production bulk passes retry ${THROTTLE_MAX_RETRIES}× inside the pass deadline — same mechanism, tighter caps)\n`,
  );

  // ── Token + baseline ───────────────────────────────────────────────────
  const tokenResult = await acquireFabricApiToken(cred, 30_000);
  if ("error" in tokenResult) fail(3, `Entra sign-in failed: ${tokenResult.error}`);
  const token = tokenResult.token;
  console.log("Entra sign-in OK.");

  const baseline = await listWorkspaceItems({ token, workspaceId });
  if (!baseline.ok) {
    fail(
      3,
      `Baseline GET /workspaces/{id}/items failed BEFORE any burst — this is an access problem, ` +
        `not a throttling result: ${baseline.error}`,
    );
  }
  console.log("Baseline list-items OK — the SP can read the workspace.\n");

  // ── Phase 1: burst until Microsoft throttles ───────────────────────────
  resetFabricThrottleObservations();
  const startedAt = new Date().toISOString();
  const statusTally = new Map<string, number>();
  let sent = 0;
  let wave = 0;
  while (sent < maxRequests && getFabricThrottleObservations().total === 0) {
    wave += 1;
    const size = Math.min(concurrency, maxRequests - sent);
    const results = await Promise.all(
      Array.from({ length: size }, () => listWorkspaceItems({ token, workspaceId })),
    );
    sent += size;
    for (const r of results) {
      const key = r.ok ? "200" : String(("status" in r && r.status) || "transport");
      statusTally.set(key, (statusTally.get(key) ?? 0) + 1);
    }
    const tally = [...statusTally.entries()].map(([k, v]) => `${k}×${v}`).join(", ");
    console.log(`wave ${wave}: sent ${sent}/${maxRequests} — statuses so far: ${tally}`);
  }

  const evidence = getFabricThrottleObservations();
  const { total, observations, mismatchObservations } = evidence;
  if (total === 0) {
    fail(
      2,
      `Could not provoke throttling within ${sent} requests (all answered without a throttle signal). ` +
        `Nothing about the throttle path was proven today — that is the honest result. Options: raise ` +
        `FABRIC_BURST_MAX_REQUESTS / FABRIC_BURST_CONCURRENCY, run during a real bulk movement pass, or ` +
        `watch GET /api/admin/fabric-movement/throttle-observations during normal pilot traffic instead.`,
    );
  }

  console.log(`\nTHROTTLED after ${sent} requests — ${total} throttle signal(s) observed.\n`);
  console.log(`Newest ${observations.length} of ${total} (bounded ring):`);
  for (const o of observations) {
    console.log(`  ${JSON.stringify(o)}`);
  }
  if (mismatchObservations.length > 0) {
    console.log(`Pinned mismatch-relevant observations (first-seen, never evicted):`);
    for (const o of mismatchObservations) {
      console.log(`  ${JSON.stringify(o)}`);
    }
  }

  // ── Phase 2: comparison against what the retry path parses ────────────
  // Every number here comes from the recorder's AGGREGATE counters, which
  // cover all observations since reset — a mismatch that scrolled out of
  // the bounded ring still counts, and its first occurrences stay pinned
  // verbatim in mismatchObservations.
  const unknownCodes = evidence.distinctUnknownErrorCodes;
  const unparseableCount = evidence.byRetryAfterForm.unparseable;
  const formsObserved = (
    ["delta-seconds", "http-date", "absent", "unparseable"] as const
  ).filter((f) => evidence.byRetryAfterForm[f] > 0);
  const mismatch = evidence.unknownErrorCodeCount > 0 || unparseableCount > 0;

  console.log(`\nComparison against the retry path (aggregates over all ${total} observations):`);
  console.log(
    `  Retry-After forms observed:   ${formsObserved.map((f) => `${f}×${evidence.byRetryAfterForm[f]}`).join(", ")}`,
  );
  console.log(
    `  parseable by parseRetryAfterMs: ${unparseableCount === 0 ? "yes — every observed header" : `NO — ${unparseableCount} unparseable (fell back to exponential backoff)`}`,
  );
  console.log(
    `  errorCodes observed (ring):   ${[...new Set(observations.map((o) => o.errorCode ?? "(none)"))].join(", ")}`,
  );
  console.log(
    `  in FABRIC_THROTTLE_ERROR_CODES [${[...FABRIC_THROTTLE_ERROR_CODES].sort().join(", ")}]: ${
      evidence.unknownErrorCodeCount === 0
        ? "yes — every code that came back"
        : `NO — ${evidence.unknownErrorCodeCount} observation(s) carried unknown code(s): ${unknownCodes.join(", ")}`
    }`,
  );

  // ── Phase 3: recovery through the REAL withThrottleRetries ────────────
  // The bulk routes feed withThrottleRetries the throttle info attached to
  // create/run results; listWorkspaceItems does not carry one, so this
  // adapter reads the evidence recorder instead: a new observation during
  // the attempt means that response WAS a throttle signal (exactly the
  // 429-or-known-errorCode predicate fabricThrottleOf applies), and the
  // parsed Retry-After it carries is exactly what the route path would
  // have parsed from that response.
  console.log(`\nRecovery phase: withThrottleRetries until a request succeeds…`);
  const recoveryStarted = Date.now();
  let observedBeforeAttempt = getFabricThrottleObservations().total;
  const recovery = await withThrottleRetries(
    async () => {
      observedBeforeAttempt = getFabricThrottleObservations().total;
      return listWorkspaceItems({ token, workspaceId });
    },
    (r) => {
      if (r.ok) return undefined;
      const now = getFabricThrottleObservations();
      if (now.total <= observedBeforeAttempt) return undefined; // non-throttle failure
      const ms = now.observations.at(-1)?.retryAfterParsedMs;
      return ms === null || ms === undefined ? {} : { retryAfterMs: ms };
    },
    { deadline: Date.now() + recoveryBudgetMs, maxRetries: recoveryRetries },
  );
  const recoveredMs = Date.now() - recoveryStarted;
  const recovered = recovery.result.ok === true;
  if (recovered) {
    console.log(
      `RECOVERED after ${recoveredMs} ms — a request succeeded again through the same retry helper the bulk routes use.`,
    );
  } else if (recovery.throttleExhausted) {
    console.log(
      `NOT recovered within budget (${recoveredMs} ms) — Microsoft is still throttling after ${recoveryRetries} retries. Rerun with a larger FABRIC_BURST_RECOVERY_BUDGET_MS / FABRIC_BURST_RECOVERY_RETRIES, or simply wait and rerun.`,
    );
  } else {
    console.log(
      `NOT recovered — the last request failed for a NON-throttle reason: ${recovery.result.ok ? "" : recovery.result.error}. This is an access/transport problem, not a throttling result.`,
    );
  }

  // ── Evidence file ──────────────────────────────────────────────────────
  const evidenceFile = {
    task: "513",
    scope:
      "wire-form comparison + withThrottleRetries HELPER recovery only — the production bulk-pass totals/deadline/Continue behavior is NOT exercised by this script; prove that half with a natural bulk pass (runbook Route A)",
    startedAt,
    finishedAt: new Date().toISOString(),
    base: FABRIC_API_BASE,
    workspaceId,
    authMode,
    burst: {
      requestsSent: sent,
      concurrency,
      statusTally: Object.fromEntries(statusTally),
    },
    observationsTotal: total,
    observations,
    mismatchObservations,
    mismatchObservationsDropped: evidence.mismatchObservationsDropped,
    aggregates: {
      byRetryAfterForm: evidence.byRetryAfterForm,
      unknownErrorCodeCount: evidence.unknownErrorCodeCount,
      distinctUnknownErrorCodes: evidence.distinctUnknownErrorCodes,
    },
    comparison: {
      retryAfterFormsObserved: formsObserved,
      unparseableRetryAfterCount: unparseableCount,
      errorCodesNotInKnownList: unknownCodes,
      knownThrottleErrorCodes: [...FABRIC_THROTTLE_ERROR_CODES].sort(),
      mismatch,
    },
    recovery: {
      scope:
        "withThrottleRetries helper with script-local budget/retry knobs — not the production bulk-pass loop",
      recovered,
      elapsedMs: recoveredMs,
      throttleExhausted: recovery.throttleExhausted,
      budgetMs: recoveryBudgetMs,
      maxRetries: recoveryRetries,
      productionMaxRetries: THROTTLE_MAX_RETRIES,
    },
  };
  const outDir = path.resolve(process.cwd(), "evidence");
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(
    outDir,
    `throttle-burst-${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
  );
  fs.writeFileSync(outFile, `${JSON.stringify(evidenceFile, null, 2)}\n`);
  console.log(`\nEvidence written to ${outFile}`);
  console.log(
    `Record the result in docs/conversion-engine.md (movement validation status) — template in docs/fabric-pilot-runbook.md.`,
  );

  if (mismatch) {
    fail(
      1,
      `MISMATCH: Microsoft's real throttle form differs from what the retry path handles.\n` +
        (unknownCodes.length > 0
          ? `  - Add ${unknownCodes.join(", ")} to FABRIC_THROTTLE_ERROR_CODES in server/services/fabricApi.ts\n`
          : "") +
        (unparseableCount > 0
          ? `  - Extend parseRetryAfterMs to read the observed Retry-After form (raw values are in the evidence file)\n`
          : "") +
        `  - Pin the observed real-world form with a regression test in server/services/fabricApi.test.ts (Task #513).`,
    );
  }
  if (!recovered) process.exit(4);
  console.log(
    `\nWIRE-FORM + HELPER-RECOVERY PROOF COMPLETE: real Microsoft throttling was observed, every observed ` +
      `wire form matches the parser, and withThrottleRetries — the same helper the bulk routes use — recovered.`,
  );
  console.log(
    `NOT proven by this script: the production bulk-pass totals/deadline/Continue behavior. Run a natural ` +
      `bulk pass during throttling (runbook Route A) to close that half of Task #513.`,
  );
  process.exit(0);
}

main().catch((e) => {
  console.error(`Unexpected failure: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
  process.exit(3);
});
