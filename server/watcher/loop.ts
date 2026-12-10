/**
 * Watcher main loop. One tick = scan every configured folder, send each
 * un-ingested candidate to the API, sleep `pollIntervalMs`, repeat.
 *
 * Failures are logged but do not stop the loop — a flaky NFS share or a
 * transient API blip should not require a restart. Per-file errors are
 * counted and surfaced to the next health probe.
 */
import { hostname } from "os";
import { scanFolder, type CandidateFile } from "./scanner";
import { ingestFile } from "./ingestClient";
import type { WatcherConfig } from "./config";

export type LoopStats = {
  ticks: number;
  scanned: number;
  ingested: number;
  duplicates: number;
  errors: number;
  lastError?: string;
};

export type RunOptions = {
  config: WatcherConfig;
  shouldContinue?: () => boolean;
  log?: (msg: string, level?: "info" | "warn" | "error") => void;
  // For tests — replaces the scan + sleep so they can run deterministically.
  scan?: typeof scanFolder;
  sleep?: (ms: number) => Promise<void>;
};

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function runWatcherLoop(opts: RunOptions): Promise<LoopStats> {
  const stats: LoopStats = {
    ticks: 0,
    scanned: 0,
    ingested: 0,
    duplicates: 0,
    errors: 0,
  };
  const log = opts.log ?? ((m, lvl = "info") => console.log(`[watcher][${lvl}] ${m}`));
  const shouldContinue = opts.shouldContinue ?? (() => true);
  const scan = opts.scan ?? scanFolder;
  const sleep = opts.sleep ?? defaultSleep;
  const host = hostname();

  log(
    `watcher starting — ${opts.config.folders.length} folder(s), poll=${opts.config.pollIntervalMs}ms, api=${opts.config.apiBase}`,
  );

  while (shouldContinue()) {
    stats.ticks++;
    for (const folder of opts.config.folders) {
      let candidates: CandidateFile[] = [];
      try {
        candidates = await scan(
          folder.path,
          opts.config.fileExtensions,
          opts.config.minAgeMs,
        );
      } catch (err) {
        stats.errors++;
        stats.lastError = (err as Error).message;
        log(`scan failed for ${folder.path}: ${stats.lastError}`, "error");
        continue;
      }
      stats.scanned += candidates.length;
      for (const c of candidates) {
        try {
          const result = await ingestFile(c, folder, {
            apiBase: opts.config.apiBase,
            serviceToken: opts.config.serviceToken,
            host,
          });
          if (result.duplicate) {
            stats.duplicates++;
          } else {
            stats.ingested++;
            log(`ingested ${c.fileName} → job ${result.jobId}`);
          }
        } catch (err) {
          stats.errors++;
          stats.lastError = (err as Error).message;
          log(`ingest failed ${c.filePath}: ${stats.lastError}`, "error");
        }
      }
    }
    if (!shouldContinue()) break;
    await sleep(opts.config.pollIntervalMs);
  }
  return stats;
}
