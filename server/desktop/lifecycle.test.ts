import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import {
  DESKTOP_QUIT_LINE,
  drainDesktopWorker,
  installDesktopStdinLifecycle,
} from "./lifecycle";

describe("desktop stdin lifecycle", () => {
  it("does not close resources/report completion until worker exit is confirmed", async () => {
    let resolve!: (outcome: "exited" | "still-running") => void;
    const supervisor = { stop: vi.fn(), isRunning: () => true,
      stopAndWait: vi.fn(() => new Promise<"exited" | "still-running">((done) => { resolve = done; })) };
    const complete = vi.fn(async () => undefined);
    const first = drainDesktopWorker(supervisor, complete);
    expect(complete).not.toHaveBeenCalled();
    resolve("still-running");
    expect(await first).toBe(false);
    expect(complete).not.toHaveBeenCalled();
    const retry = drainDesktopWorker(supervisor, complete);
    expect(complete).not.toHaveBeenCalled();
    resolve("exited");
    expect(await retry).toBe(true);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it("allows a new Quit after an incomplete drain but ignores concurrent requests", async () => {
    const input = new PassThrough();
    let resolve!: () => void;
    const shutdown = vi.fn(() => new Promise<void>((done) => { resolve = done; }));
    installDesktopStdinLifecycle(input, shutdown);
    input.write(`${DESKTOP_QUIT_LINE}\n`);
    input.write(`${DESKTOP_QUIT_LINE}\n`);
    expect(shutdown).toHaveBeenCalledTimes(1);
    resolve();
    await Promise.resolve();
    input.write(`${DESKTOP_QUIT_LINE}\n`);
    expect(shutdown).toHaveBeenCalledTimes(2);
    resolve();
  });
  it("accepts the exact launcher line once, including split chunks", async () => {
    const input = new PassThrough();
    const shutdown = vi.fn(async () => undefined);
    installDesktopStdinLifecycle(input, shutdown);
    input.write(DESKTOP_QUIT_LINE.slice(0, 8));
    input.write(`${DESKTOP_QUIT_LINE.slice(8)}\r\n${DESKTOP_QUIT_LINE}\n`);
    await new Promise((resolve) => setImmediate(resolve));
    expect(shutdown).toHaveBeenCalledTimes(1);
  });

  it("ignores near matches and unrelated stdin", async () => {
    const input = new PassThrough();
    const shutdown = vi.fn(async () => undefined);
    installDesktopStdinLifecycle(input, shutdown);
    input.write(` ${DESKTOP_QUIT_LINE}\n`);
    input.write(`${DESKTOP_QUIT_LINE} \n`);
    input.write(`prefix-${DESKTOP_QUIT_LINE}\n`);
    await new Promise((resolve) => setImmediate(resolve));
    expect(shutdown).not.toHaveBeenCalled();
  });
});