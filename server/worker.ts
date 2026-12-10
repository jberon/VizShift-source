/**
 * VizShift conversion worker entrypoint.
 *
 * Run this as a separate process when WORKER_MODE=external in production:
 *   node dist/worker.cjs
 * (dist/worker.cjs compiles VIZSHIFT_ENTRY="worker" so the bundled
 * server/index.ts module never starts the API listener; when running the
 * worker from source instead, use: VIZSHIFT_ENTRY=worker tsx server/worker.ts)
 *
 * Multiple worker instances can run concurrently against the same database;
 * job claiming uses SQL Server's `WITH (UPDLOCK, READPAST, ROWLOCK)`
 * + `OUTPUT inserted.*` (the SQL Server analogue of Postgres'
 * `SELECT ... FOR UPDATE SKIP LOCKED` + `RETURNING *`), so two workers
 * will never grab the same job. Task #8: each tick claims up to
 * `WORKER_BATCH_SIZE` (default 8) jobs in a single round-trip and runs
 * them concurrently up to `WORKER_MAX_CONCURRENCY`.
 */
import "./loadEnv";
import "./proxySupport";
import { runWorkerLoop } from "./worker/loop";
import { workerConfig } from "./config";
import { ensureSqliteReady } from "./db/sqliteBoot";
import { log } from "./index";
import { hostname } from "os";
import { randomUUID } from "crypto";
import { drainMeasureFidelityQueue } from "./services/measureFidelityQueue";

let stopping = false;

function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  log(`Worker received ${signal}, finishing current job and exiting...`, "info");
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
if (process.env.WORKER_SUPERVISED === "true") {
  process.on("message", (message) => {
    if (message && typeof message === "object" && "type" in message &&
        message.type === "vizshift-worker-drain") shutdown("supervisor drain");
  });
}

// Anchor the event loop. Idle job-waiting can ride on unref'd timers (the
// in-process notifier wakeup), and in SQLite mode there are no DB sockets
// holding the process open — without this ref'd interval the worker can
// drain its event loop and exit 0 mid-wait (observed under
// WORKER_MODE=supervised; MSSQL installs were masked by the TCP pool).
// The explicit process.exit() calls below make clearing it unnecessary.
setInterval(() => {}, 60_000);

// Worker identity: prefer container hostname (Docker assigns one per container,
// distinct under `--scale worker=N`), suffixed with a short random nonce so
// restarted containers and accidentally-duplicated hostnames are still unique.
const workerId = `${process.env.WORKER_ID || hostname()}-${randomUUID().slice(0, 8)}`;

const staleMs = process.env.REAP_STALE_MS ? Number(process.env.REAP_STALE_MS) : undefined;
const reapAction = (process.env.REAP_ACTION === "fail" ? "fail" : "requeue") as "requeue" | "fail";

// Local (SQLite) mode: guarantee the schema exists before the loop claims
// its first job — the worker can be the first process to touch a fresh
// data directory. No-op on MSSQL (enterprise migrations are operator-run).
ensureSqliteReady()
  .then(() =>
    runWorkerLoop({
      workerId,
      staleMs,
      reapAction,
      // Task #8: production worker uses batch-claim by default (default
      // batchSize=8 via workerConfig). Override per-deploy with the
      // WORKER_BATCH_SIZE / WORKER_MAX_CONCURRENCY env vars.
      batchSize: workerConfig.batchSize,
      maxConcurrency: workerConfig.maxConcurrency,
      shouldContinue: () => !stopping,
      onFatalAttemptError: (error) => {
        log(
          `Worker attempt containment triggered: ${error instanceof Error ? error.message : String(error)}`,
          "error",
        );
        process.exit(1);
      },
    }),
  )
  .then(async () => {
    await drainMeasureFidelityQueue();
    process.exit(0);
  })
  .catch((err) => {
    log(`Worker fatal error: ${err?.message ?? err}`, "error");
    process.exit(1);
  });
