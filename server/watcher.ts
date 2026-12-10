/**
 * VizShift watch-folder ingest entrypoint.
 *
 * Run alongside the API as a separate process:
 *
 *   node dist/watcher.cjs
 *
 * Configure via env (see server/watcher/config.ts). Required:
 *   WATCHER_FOLDERS or WATCHER_FOLDERS_JSON
 *   WATCHER_SERVICE_TOKEN  (≥32 chars; same value the API checks)
 *
 * The process is intentionally minimal — no DB connection, no session
 * store, no Express. It speaks HTTP to the API and the API writes to
 * SQL Server.
 */
import { loadWatcherConfig } from "./watcher/config";
import { runWatcherLoop } from "./watcher/loop";

let stopping = false;
function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  console.log(`[watcher] received ${signal}, finishing tick and exiting...`);
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

const config = loadWatcherConfig();
runWatcherLoop({ config, shouldContinue: () => !stopping })
  .then((stats) => {
    console.log(`[watcher] exit. stats=${JSON.stringify(stats)}`);
    process.exit(0);
  })
  .catch((err) => {
    console.error(`[watcher] fatal: ${(err as Error).message}`);
    process.exit(1);
  });
