import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "events";
import fs from "fs";
import os from "os";
import path from "path";
import {
  startWorkerSupervisor,
  resolveWorkerCommand,
  type WorkerChildLike,
} from "./workerSupervisor";

class FakeChild extends EventEmitter implements WorkerChildLike {
  pid = 4242;
  kill = vi.fn().mockReturnValue(true);
}

function harness(opts: {
  minBackoffMs?: number;
  maxBackoffMs?: number;
  healthyResetMs?: number;
  isProcessAlive?: (pid: number | undefined) => boolean;
  killPid?: (pid: number, signal: NodeJS.Signals) => void;
  adoptPollMs?: number;
} = {}) {
  const children: FakeChild[] = [];
  const spawnWorker = vi.fn(() => {
    const c = new FakeChild();
    children.push(c);
    return c;
  });
  const log = vi.fn();
  const handle = startWorkerSupervisor({
    spawnWorker,
    log,
    registerSignalHandlers: false,
    // Default the guard to "pid is dead" so the pre-guard restart tests
    // keep exercising the plain restart path.
    isProcessAlive: () => false,
    ...opts,
  });
  return { children, spawnWorker, log, handle };
}

describe("startWorkerSupervisor", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("spawns the worker immediately", () => {
    const { spawnWorker, handle } = harness();
    expect(spawnWorker).toHaveBeenCalledTimes(1);
    expect(handle.isRunning()).toBe(true);
    handle.stop();
  });

  it("awaits actual owned PID death, not a false exit, and never restarts while draining", async () => {
    let alive = true;
    const { children, handle, spawnWorker } = harness({ isProcessAlive: () => alive, killPid: vi.fn() });
    const completed = vi.fn();
    const drain = handle.stopAndWait(1000).then(completed);
    children[0].emit("exit", 0, null);
    children[0].emit("error", new Error("spent handle"));
    await vi.advanceTimersByTimeAsync(500);
    expect(completed).not.toHaveBeenCalled();
    expect(handle.isRunning()).toBe(true);
    alive = false;
    await vi.advanceTimersByTimeAsync(100);
    await drain;
    expect(completed).toHaveBeenCalledWith("exited");
    expect(handle.isRunning()).toBe(false);
    expect(spawnWorker).toHaveBeenCalledTimes(1);
  });

  it("returns a bounded incomplete outcome and retains ownership for a later Quit", async () => {
    let alive = true;
    const { handle, spawnWorker } = harness({ isProcessAlive: () => alive, killPid: vi.fn() });
    const drain = handle.stopAndWait(250);
    await vi.advanceTimersByTimeAsync(250);
    expect(await drain).toBe("still-running");
    expect(handle.isRunning()).toBe(true);
    alive = false;
    expect(await handle.stopAndWait(250)).toBe("exited");
    expect(spawnWorker).toHaveBeenCalledTimes(1);
  });

  it("uses private IPC rather than Windows' terminating SIGTERM for graceful drain", async () => {
    const { children, handle } = harness();
    const send = vi.fn((_message, callback) => { callback(null); return true; });
    Object.assign(children[0], { connected: true, send });
    expect(await handle.stopAndWait()).toBe("exited");
    expect(send).toHaveBeenCalledWith({ type: "vizshift-worker-drain" }, expect.any(Function));
    expect(children[0].kill).not.toHaveBeenCalled();
  });

  it("fails closed if the owned IPC channel is lost; never force-kills as fallback", async () => {
    const killPid = vi.fn();
    const { children, handle } = harness({ isProcessAlive: () => true, killPid });
    const send = vi.fn();
    Object.assign(children[0], { connected: false, send });
    const drain = handle.stopAndWait(100);
    await vi.advanceTimersByTimeAsync(100);
    expect(await drain).toBe("still-running");
    expect(handle.isRunning()).toBe(true);
    expect(send).not.toHaveBeenCalled();
    expect(children[0].kill).not.toHaveBeenCalled();
    expect(killPid).not.toHaveBeenCalled();
  });

  it("restarts a crashed worker with exponential backoff", () => {
    const { children, spawnWorker, handle } = harness();
    children[0].emit("exit", 1, null);
    expect(spawnWorker).toHaveBeenCalledTimes(1); // restart still pending
    vi.advanceTimersByTime(1000);
    expect(spawnWorker).toHaveBeenCalledTimes(2);

    children[1].emit("exit", 1, null);
    vi.advanceTimersByTime(1999); // second delay doubles to 2000ms
    expect(spawnWorker).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1);
    expect(spawnWorker).toHaveBeenCalledTimes(3);
    handle.stop();
  });

  it("caps the backoff at maxBackoffMs", () => {
    const { children, spawnWorker, handle } = harness({
      minBackoffMs: 1000,
      maxBackoffMs: 4000,
      healthyResetMs: 60_000,
    });
    // Crash chain: delays should be 1000, 2000, 4000, then capped at 4000.
    children[0].emit("exit", 1, null);
    vi.advanceTimersByTime(1000);
    children[1].emit("exit", 1, null);
    vi.advanceTimersByTime(2000);
    children[2].emit("exit", 1, null);
    vi.advanceTimersByTime(4000);
    expect(spawnWorker).toHaveBeenCalledTimes(4);

    children[3].emit("exit", 1, null);
    vi.advanceTimersByTime(3999);
    expect(spawnWorker).toHaveBeenCalledTimes(4); // capped: still 4000ms
    vi.advanceTimersByTime(1);
    expect(spawnWorker).toHaveBeenCalledTimes(5);
    handle.stop();
  });

  it("resets the backoff after a healthy uptime", () => {
    const { children, spawnWorker, handle } = harness({
      minBackoffMs: 1000,
      maxBackoffMs: 30_000,
      healthyResetMs: 60_000,
    });
    children[0].emit("exit", 1, null); // backoff now doubles to 2000
    vi.advanceTimersByTime(1000);
    expect(spawnWorker).toHaveBeenCalledTimes(2);

    // Run healthy past the reset threshold, then crash again.
    vi.advanceTimersByTime(60_000);
    children[1].emit("exit", 1, null);
    vi.advanceTimersByTime(999);
    expect(spawnWorker).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1); // back to the 1000ms minimum
    expect(spawnWorker).toHaveBeenCalledTimes(3);
    handle.stop();
  });

  it("stop() kills the child with SIGTERM and prevents restarts", () => {
    const { children, spawnWorker, handle } = harness();
    handle.stop();
    expect(children[0].kill).toHaveBeenCalledWith("SIGTERM");
    expect(handle.isRunning()).toBe(false);

    children[0].emit("exit", 0, "SIGTERM");
    vi.advanceTimersByTime(120_000);
    expect(spawnWorker).toHaveBeenCalledTimes(1);
  });

  it("stop() cancels a pending restart", () => {
    const { children, spawnWorker, handle } = harness();
    children[0].emit("exit", 1, null);
    handle.stop(); // restart timer pending — must be cancelled
    vi.advanceTimersByTime(120_000);
    expect(spawnWorker).toHaveBeenCalledTimes(1);
  });

  it("retries when spawn itself throws", () => {
    let calls = 0;
    const good = new FakeChild();
    const spawnWorker = vi.fn((): WorkerChildLike => {
      calls++;
      if (calls === 1) throw new Error("ENOENT");
      return good;
    });
    const handle = startWorkerSupervisor({
      spawnWorker,
      log: vi.fn(),
      registerSignalHandlers: false,
    });
    expect(spawnWorker).toHaveBeenCalledTimes(1);
    expect(handle.isRunning()).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(spawnWorker).toHaveBeenCalledTimes(2);
    expect(handle.isRunning()).toBe(true);
    handle.stop();
  });

  it("recovers via the child 'error' event", () => {
    const { children, spawnWorker, handle } = harness();
    children[0].emit("error", new Error("spawn failed"));
    vi.advanceTimersByTime(1000);
    expect(spawnWorker).toHaveBeenCalledTimes(2);
    handle.stop();
  });

  it("does not double-schedule when 'error' and 'exit' both fire", () => {
    const { children, spawnWorker, handle } = harness();
    children[0].emit("error", new Error("boom"));
    children[0].emit("exit", 1, null);
    vi.advanceTimersByTime(1000);
    expect(spawnWorker).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(120_000);
    expect(spawnWorker).toHaveBeenCalledTimes(2); // only ONE restart happened
    handle.stop();
  });

  it("ignores a spurious exit event while the pid is alive (no duplicate spawn)", () => {
    let alive = true;
    const { children, spawnWorker, log, handle } = harness({
      isProcessAlive: () => alive,
      adoptPollMs: 2000,
    });
    children[0].emit("exit", 0, null); // false report — process still alive
    vi.advanceTimersByTime(30_000);
    expect(spawnWorker).toHaveBeenCalledTimes(1); // NOT restarted
    expect(handle.isRunning()).toBe(true);
    expect(log.mock.calls.some(([m]) => /spurious/.test(m))).toBe(true);

    // When the adopted child REALLY dies, polling notices and restarts.
    alive = false;
    vi.advanceTimersByTime(2000); // poll tick detects death
    vi.advanceTimersByTime(1000); // backoff elapses
    expect(spawnWorker).toHaveBeenCalledTimes(2);
    handle.stop();
  });

  it("stop() signals an adopted child by pid (handle kill is a no-op)", () => {
    const killPid = vi.fn();
    const { children, handle } = harness({
      isProcessAlive: () => true,
      killPid,
    });
    children[0].emit("exit", 0, null); // adopted
    handle.stop();
    expect(children[0].kill).toHaveBeenCalledWith("SIGTERM");
    expect(killPid).toHaveBeenCalledWith(4242, "SIGTERM");
  });

  it("adoption poll stops cleanly after stop()", () => {
    let polls = 0;
    const { children, spawnWorker, handle } = harness({
      isProcessAlive: () => {
        polls++;
        return true;
      },
      adoptPollMs: 1000,
    });
    children[0].emit("exit", 0, null);
    handle.stop();
    const pollsAtStop = polls;
    vi.advanceTimersByTime(60_000);
    expect(polls).toBe(pollsAtStop); // no polling after stop
    expect(spawnWorker).toHaveBeenCalledTimes(1);
  });
});

describe("resolveWorkerCommand", () => {
  it("prefers dist/worker.cjs when the production bundle exists", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "supervisor-test-"));
    fs.mkdirSync(path.join(tmp, "dist"));
    fs.writeFileSync(path.join(tmp, "dist", "worker.cjs"), "// bundle");
    const cmd = resolveWorkerCommand(tmp);
    expect(cmd.command).toBe(process.execPath);
    expect(cmd.args).toEqual([path.join(tmp, "dist", "worker.cjs")]);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("falls back to a single direct node process (--import tsx) from source", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "supervisor-test-"));
    const cmd = resolveWorkerCommand(tmp);
    // Must be node itself — a wrapper chain (npx → tsx → node) breaks
    // SIGTERM delivery and leaves orphaned workers after parent shutdown.
    expect(cmd.command).toBe(process.execPath);
    expect(cmd.args).toEqual([
      "--import",
      "tsx",
      path.join(tmp, "server", "worker.ts"),
    ]);
    fs.rmSync(tmp, { recursive: true, force: true });
  });
});
