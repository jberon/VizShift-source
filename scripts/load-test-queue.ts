/**
 * Sprint #8 load-test harness for the worker queue.
 *
 * Enqueues N synthetic jobs directly into the database (bypassing the HTTP
 * upload path so we can stress the worker loop in isolation) and then polls
 * until they all reach a terminal state (completed/failed). Reports:
 *   - throughput (jobs/sec)
 *   - P50 / P95 / P99 pickup latency (created -> first claim, derived from
 *     audit logs of conversion_started)
 *   - terminal-status breakdown
 *   - reaper-recovery count (any job whose attemptCount > 1)
 *
 * Usage:
 *   DATABASE_URL=... npx tsx scripts/load-test-queue.ts [count=100] [priority=normal]
 *
 * Run external workers separately, e.g.:
 *   WORKER_MODE=external npx tsx server/worker.ts &
 *   WORKER_MODE=external npx tsx server/worker.ts &
 *   npx tsx scripts/load-test-queue.ts 500
 */
import { storage } from "../server/storage";

const COUNT = Number(process.argv[2] ?? 100);
const PRIORITY = (process.argv[3] ?? "normal") as "critical" | "high" | "normal" | "low";
const POLL_MS = 1000;
const TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes hard cap

function pct(arr: number[], p: number): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

async function main(): Promise<void> {
  console.log(`[load-test] enqueueing ${COUNT} synthetic jobs at priority=${PRIORITY}…`);
  const enqueueStart = Date.now();
  const jobIds: string[] = [];
  for (let i = 0; i < COUNT; i++) {
    const job = await storage.createConversionJob({
      name: `loadtest_${enqueueStart}_${i}`,
      sourceFileName: `synthetic_${i}.qvd`,
      sourceFileSize: 1024,
      sourceFileType: "qvd",
      // Sprint #12: schema requires NOT NULL. Use a synthetic path; the
      // worker will fail to read it and the job will surface as `failed`,
      // which is exactly what we want for a queue-pressure benchmark
      // (we measure pickup latency + throughput, not conversion quality).
      sourceFilePath: `/tmp/vizshift-loadtest/synthetic_${i}.qvd`,
      priority: PRIORITY,
      status: "pending",
      progress: 0,
    });
    jobIds.push(job.id);
  }
  const enqueueMs = Date.now() - enqueueStart;
  console.log(`[load-test] enqueued ${COUNT} jobs in ${enqueueMs}ms (${(COUNT / (enqueueMs / 1000)).toFixed(1)} jobs/s)`);

  console.log(`[load-test] polling for completion (timeout ${TIMEOUT_MS / 1000}s)…`);
  const startPoll = Date.now();
  const pickupLatencies: number[] = [];
  const finished = new Set<string>();
  const seenClaimed = new Set<string>();

  while (finished.size < COUNT) {
    if (Date.now() - startPoll > TIMEOUT_MS) {
      console.error(`[load-test] TIMEOUT — only ${finished.size}/${COUNT} finished`);
      break;
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
    for (const id of jobIds) {
      if (finished.has(id)) continue;
      const j = await storage.getConversionJob(id);
      if (!j) { finished.add(id); continue; }
      if (!seenClaimed.has(id) && j.claimedAt) {
        seenClaimed.add(id);
        pickupLatencies.push(new Date(j.claimedAt).getTime() - new Date(j.createdAt).getTime());
      }
      if (j.status === "completed" || j.status === "failed") finished.add(id);
    }
    process.stdout.write(`\r[load-test] progress: ${finished.size}/${COUNT} (claimed=${seenClaimed.size})    `);
  }
  console.log("");

  const totalMs = Date.now() - startPoll;
  const final = await Promise.all(jobIds.map((id) => storage.getConversionJob(id)));
  const completed = final.filter((j) => j?.status === "completed").length;
  const failed = final.filter((j) => j?.status === "failed").length;
  const retried = final.filter((j) => (j?.attemptCount ?? 0) > 1).length;

  console.log("\n=== load-test report ===");
  console.log(`enqueue:            ${enqueueMs} ms (${(COUNT / (enqueueMs / 1000)).toFixed(1)} jobs/s)`);
  console.log(`processing total:   ${totalMs} ms (${(finished.size / (totalMs / 1000)).toFixed(1)} jobs/s)`);
  console.log(`completed:          ${completed}`);
  console.log(`failed:             ${failed}`);
  console.log(`retried (attempts>1): ${retried}`);
  console.log(`pickup latency P50: ${pct(pickupLatencies, 50)} ms`);
  console.log(`pickup latency P95: ${pct(pickupLatencies, 95)} ms`);
  console.log(`pickup latency P99: ${pct(pickupLatencies, 99)} ms`);
  console.log(`pickup latency MAX: ${pickupLatencies.length ? Math.max(...pickupLatencies) : 0} ms`);
  console.log("========================\n");

  // Best-effort cleanup so repeated runs don't accumulate. Task #294:
  // single set-based bulk delete instead of one transaction per job.
  console.log(`[load-test] cleaning up ${jobIds.length} synthetic jobs…`);
  try {
    await storage.deleteConversionJobs(jobIds);
  } catch (err) {
    console.warn(`[load-test] bulk cleanup failed: ${(err as Error).message}`);
  }
  console.log("[load-test] done.");
  process.exit(0);
}

main().catch((err) => {
  console.error("[load-test] fatal:", err);
  process.exit(1);
});
