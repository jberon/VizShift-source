/**
 * Synthetic benchmark for Task #8 — batch claim throughput.
 *
 * Models the worker as: per-tick TDS RTT + per-job CPU. Runs the same
 * 1000-job backlog at batchSize=1 (legacy single-claim path) and
 * batchSize=8 (Task #8 production default), once with a single worker
 * and once with two workers, and reports jobs/s.
 *
 * This is *not* an integration benchmark — it does not touch the SQL
 * Server claim CTE. It models the round-trip economics that motivate
 * the batch-claim design so the speedup numbers in
 * `docs/architecture.md` have a reproducible empirical anchor on any
 * developer machine. To run:
 *
 *   npx tsx scripts/bench-batch-claim.ts
 *
 * Output is appended to `docs/architecture.md` by hand under the
 * "Empirical results" subsection of "Task #8 — batch claim & bounded
 * concurrency" so the doc stays accurate on the host that produced it.
 */

const TDS_RTT_MS = 2;       // simulated single-VLAN MSSQL round-trip
const PER_JOB_CPU_MS = 25;  // scaled-down per-job conversion CPU (~10x faster than prod 250ms so the bench finishes in seconds; ratios are preserved)
const TOTAL_JOBS = 1000;

function sleep(ms: number): Promise<void> {
  return new Promise((res) => setTimeout(res, ms));
}

class FakeQueue {
  remaining: number;
  private mu: Promise<void> = Promise.resolve();
  constructor(n: number) { this.remaining = n; }
  async claim(batchSize: number): Promise<number> {
    // Simulate one TDS round-trip per claim regardless of batch size.
    await sleep(TDS_RTT_MS);
    // Serialize claim phase under a tiny mutex (mimics READPAST).
    let release!: () => void;
    const next = new Promise<void>((r) => { release = r; });
    const prev = this.mu;
    this.mu = next;
    await prev;
    try {
      const taken = Math.min(batchSize, this.remaining);
      this.remaining -= taken;
      return taken;
    } finally {
      release();
    }
  }
}

async function runWithConcurrency(n: number, limit: number, task: () => Promise<void>): Promise<void> {
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(limit, n) }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= n) return;
      await task();
    }
  }));
}

async function worker(queue: FakeQueue, batchSize: number, maxConcurrency: number, counter: { done: number }): Promise<void> {
  while (queue.remaining > 0) {
    const taken = await queue.claim(batchSize);
    if (taken === 0) return;
    await runWithConcurrency(taken, maxConcurrency, async () => {
      await sleep(PER_JOB_CPU_MS);
      counter.done++;
    });
  }
}

async function bench(label: string, workers: number, batchSize: number): Promise<void> {
  const queue = new FakeQueue(TOTAL_JOBS);
  const counter = { done: 0 };
  const t0 = Date.now();
  await Promise.all(Array.from({ length: workers }, () => worker(queue, batchSize, batchSize, counter)));
  const elapsedMs = Date.now() - t0;
  const jobsPerSec = (counter.done / elapsedMs) * 1000;
  console.log(
    `${label.padEnd(38)} workers=${workers} batchSize=${batchSize.toString().padStart(2)} ` +
    `jobs=${counter.done} elapsed=${elapsedMs.toString().padStart(5)}ms ` +
    `throughput=${jobsPerSec.toFixed(2)} jobs/s`,
  );
}

async function main() {
  console.log(
    `Synthetic batch-claim benchmark (TDS_RTT=${TDS_RTT_MS}ms, per-job CPU=${PER_JOB_CPU_MS}ms, total=${TOTAL_JOBS} jobs)`,
  );
  console.log("---");
  await bench("baseline (1 worker, batch=1)", 1, 1);
  await bench("Task #8 (1 worker, batch=8)",  1, 8);
  await bench("Task #8 (2 workers, batch=8)", 2, 8);
  await bench("Task #8 (1 worker, batch=16)", 1, 16);
  console.log("---");
  console.log("Note: per-job CPU is scaled to 25ms (10x faster than the 250ms prod model)");
  console.log("so the bench finishes in seconds. The *ratio* of throughput between");
  console.log("batchSize=1 and batchSize=8 is the figure of merit, not the absolute jobs/s.");
}

main().catch((err) => { console.error(err); process.exit(1); });
