import { afterEach, describe, expect, it, vi } from "vitest";
import {
  drainMeasureFidelityQueue,
  enqueueMeasureFidelityJob,
  measureFidelityQueueDepth,
  resetMeasureFidelityQueueForTests,
} from "./measureFidelityQueue";

afterEach(async () => {
  await drainMeasureFidelityQueue();
  resetMeasureFidelityQueueForTests();
  delete process.env.MEASURE_FIDELITY_CONCURRENCY;
  delete process.env.MEASURE_FIDELITY_QUEUE_LIMIT;
});

describe("measureFidelityQueue", () => {
  it("returns immediately and runs work within the concurrency bound", async () => {
    process.env.MEASURE_FIDELITY_CONCURRENCY = "1";
    const releases: Array<() => void> = [];
    const started = vi.fn();
    const work = () =>
      new Promise<void>((resolve) => {
        started();
        releases.push(resolve);
      });

    expect(enqueueMeasureFidelityJob(work)).toBe(true);
    expect(enqueueMeasureFidelityJob(work)).toBe(true);
    expect(started).toHaveBeenCalledTimes(1);
    expect(measureFidelityQueueDepth()).toBe(2);
    releases.shift()?.();
    await vi.waitFor(() => expect(started).toHaveBeenCalledTimes(2));
    releases.shift()?.();
    await drainMeasureFidelityQueue();
    expect(measureFidelityQueueDepth()).toBe(0);
  });

  it("refuses work beyond the configured backlog", async () => {
    process.env.MEASURE_FIDELITY_QUEUE_LIMIT = "1";
    let release!: () => void;
    expect(
      enqueueMeasureFidelityJob(
        () => new Promise<void>((resolve) => { release = resolve; }),
      ),
    ).toBe(true);
    expect(enqueueMeasureFidelityJob(async () => undefined)).toBe(false);
    release();
    await drainMeasureFidelityQueue();
  });
});