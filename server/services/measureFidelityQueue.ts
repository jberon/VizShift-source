/**
 * Process-local bounded executor for post-conversion fidelity work.
 *
 * Conversion completion only enqueues a closure; the conversion worker slot
 * returns immediately. Concurrency and backlog are bounded so an unavailable
 * sidecar cannot create an unbounded set of detached promises.
 */
type FidelityWork = () => Promise<void>;

const pending: FidelityWork[] = [];
const drainWaiters = new Set<() => void>();
let active = 0;

function positiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function notifyIfDrained(): void {
  if (active !== 0 || pending.length !== 0) return;
  for (const resolve of Array.from(drainWaiters)) resolve();
  drainWaiters.clear();
}

function pump(): void {
  const concurrency = positiveInt(process.env.MEASURE_FIDELITY_CONCURRENCY, 1);
  while (active < concurrency && pending.length > 0) {
    const work = pending.shift();
    if (!work) break;
    active++;
    void work()
      .catch(() => {
        // The processor closure logs the concrete failure. This catch prevents
        // a rejected background job from becoming an unhandled rejection.
      })
      .finally(() => {
        active--;
        pump();
        notifyIfDrained();
      });
  }
}

export function enqueueMeasureFidelityJob(work: FidelityWork): boolean {
  const maxBacklog = positiveInt(process.env.MEASURE_FIDELITY_QUEUE_LIMIT, 100);
  if (pending.length + active >= maxBacklog) return false;
  pending.push(work);
  pump();
  return true;
}

export function drainMeasureFidelityQueue(): Promise<void> {
  if (active === 0 && pending.length === 0) return Promise.resolve();
  return new Promise((resolve) => drainWaiters.add(resolve));
}

export function measureFidelityQueueDepth(): number {
  return pending.length + active;
}

/** Test-only reset; callers must drain active work before invoking. */
export function resetMeasureFidelityQueueForTests(): void {
  if (active !== 0) throw new Error("cannot reset an active measure-fidelity queue");
  pending.length = 0;
  drainWaiters.clear();
}