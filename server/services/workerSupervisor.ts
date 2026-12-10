/**
 * Worker supervisor — the engine behind `WORKER_MODE=supervised`.
 *
 * Task #124 bans the inline worker in production because conversion work
 * saturates the web tier. Until now the only production-legal shape was
 * WORKER_MODE=external — which forces every single-host install to script,
 * start, and babysit a SECOND OS process (`node dist/worker.cjs`). That was
 * the biggest "list of things to do after download" item for on-prem
 * operators.
 *
 * `supervised` keeps Task #124's isolation guarantee (conversion work never
 * runs on the web process's event loop) with zero extra operator steps: the
 * API process spawns the same worker entrypoint as a CHILD process and
 * supervises it — restart with exponential backoff on crash, SIGTERM drain
 * on shutdown. The child claims jobs from the same DB queue as any external
 * worker (UPDLOCK/READPAST claiming), so `supervised` and `external` workers
 * can even coexist safely during a topology migration.
 *
 * Shape summary:
 *   inline      dev/demo only — the production boot guard refuses it
 *   supervised  single-host production — this module (`npm run go-live` sets it)
 *   external    scale-out production — operator-run worker deployments (Helm)
 */
import { spawn } from "child_process";
import { existsSync } from "fs";
import path from "path";

/** Structural subset of ChildProcess so tests can inject fakes. */
export interface WorkerChildLike {
  pid?: number;
  connected?: boolean;
  send?(message: unknown, callback: (error: Error | null) => void): boolean;
  kill(signal?: NodeJS.Signals): boolean;
  on(
    event: "exit",
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): unknown;
  on(event: "error", listener: (err: Error) => void): unknown;
}

export interface WorkerSupervisorOptions {
  /** Test seam — production resolves the real worker entrypoint. */
  spawnWorker?: () => WorkerChildLike;
  minBackoffMs?: number;
  maxBackoffMs?: number;
  /** Uptime after which the next crash restarts at minBackoffMs again. */
  healthyResetMs?: number;
  log?: (message: string, level?: string) => void;
  /**
   * Kill the child on parent SIGTERM/SIGINT/exit (default true). An orphaned
   * worker keeps claiming jobs, and the NEXT boot would add a second one.
   * Tests turn this off so they don't touch real process signal handlers.
   */
  registerSignalHandlers?: boolean;
  /**
   * Liveness probe used by the spurious-exit guard and stop().
   * Default: `process.kill(pid, 0)`.
   */
  isProcessAlive?: (pid: number | undefined) => boolean;
  /** Signal sender used for adopted children. Default: `process.kill`. */
  killPid?: (pid: number, signal: NodeJS.Signals) => void;
  /** How often to poll an adopted child for real death. Default 2s. */
  adoptPollMs?: number;
}

export interface WorkerSupervisorHandle {
  stop(): void;
  /** A deadline is NOT evidence of exit. On failure the owner must stay alive. */
  stopAndWait(waitMs?: number): Promise<"exited" | "still-running">;
  isRunning(): boolean;
}

/**
 * Resolve how to launch the worker:
 *   - production build present: `node dist/worker.cjs` (VIZSHIFT_ENTRY is
 *     compiled into that bundle — see script/build.ts)
 *   - source checkout: `node --import tsx server/worker.ts`
 *
 * Both forms spawn node DIRECTLY (one process, no npx/tsx wrapper chain),
 * so `child.kill("SIGTERM")` reaches the actual worker — a wrapper chain
 * left orphaned grandchildren alive after parent shutdown. Direct node
 * invocation also works identically on Windows (no shell needed).
 * `--import tsx` resolves the bare specifier from the spawn cwd's
 * node_modules, which is the repo root in every source-checkout scenario.
 */
export function resolveWorkerCommand(cwd = process.cwd()): {
  command: string;
  args: string[];
} {
  const dist = path.join(cwd, "dist", "worker.cjs");
  if (existsSync(dist)) {
    return { command: process.execPath, args: [dist] };
  }
  return {
    command: process.execPath,
    args: ["--import", "tsx", path.join(cwd, "server", "worker.ts")],
  };
}

function defaultSpawnWorker(): WorkerChildLike {
  const { command, args } = resolveWorkerCommand();
  return spawn(command, args, {
    stdio: ["inherit", "inherit", "inherit", "ipc"],
    env: {
      ...process.env,
      // dist/worker.cjs has this compiled in; the source path (tsx
      // server/worker.ts) needs it so server/index.ts's API bootstrap
      // stays disabled inside the child.
      VIZSHIFT_ENTRY: "worker",
      WORKER_SUPERVISED: "true",
    },
  });
}

export function startWorkerSupervisor(
  options: WorkerSupervisorOptions = {},
): WorkerSupervisorHandle {
  const {
    spawnWorker = defaultSpawnWorker,
    minBackoffMs = 1_000,
    maxBackoffMs = 30_000,
    healthyResetMs = 60_000,
    log = (message: string, level?: string) =>
      // eslint-disable-next-line no-console
      console.log(`[worker-supervisor]${level ? ` [${level}]` : ""} ${message}`),
    registerSignalHandlers = true,
    isProcessAlive = (pid: number | undefined): boolean => {
      if (!pid) return false;
      try {
        process.kill(pid, 0);
        return true;
      } catch (error) {
        // Access denied/unknown probe failures are not evidence of death.
        return (error as NodeJS.ErrnoException).code !== "ESRCH";
      }
    },
    killPid = (pid: number, signal: NodeJS.Signals) => process.kill(pid, signal),
    adoptPollMs = 2_000,
  } = options;

  let child: WorkerChildLike | null = null;
  let stopped = false;
  let backoffMs = minBackoffMs;
  let restartTimer: NodeJS.Timeout | null = null;
  let adoptTimer: NodeJS.Timeout | null = null;
  let startedAt = 0;

  const scheduleRestart = (why: string) => {
    if (stopped || restartTimer) return;
    const uptimeMs = Date.now() - startedAt;
    if (uptimeMs >= healthyResetMs) backoffMs = minBackoffMs;
    log(`${why} — restarting conversion worker in ${backoffMs}ms`, "warn");
    restartTimer = setTimeout(() => {
      restartTimer = null;
      launch();
    }, backoffMs);
    // Never hold the parent process open just to restart a worker.
    restartTimer.unref?.();
    backoffMs = Math.min(backoffMs * 2, maxBackoffMs);
  };

  const launch = () => {
    if (stopped) return;
    startedAt = Date.now();
    let spawned: WorkerChildLike;
    try {
      spawned = spawnWorker();
    } catch (err) {
      child = null;
      scheduleRestart(`worker failed to spawn: ${(err as Error).message}`);
      return;
    }
    child = spawned;
    log(`conversion worker started (pid ${spawned.pid ?? "?"})`);
    spawned.on("exit", (code, signal) => {
      if (child !== spawned) return;
      // Spurious-exit guard. Under sandboxed/container kernels (observed on
      // Replit's) the parent can receive an exit event for a child that is
      // STILL RUNNING when that child reaps short-lived grandchildren of its
      // own (the source-checkout worker does: tsx spawns esbuild). Restarting
      // on a false exit stacks duplicate workers, so verify the pid actually
      // died; if it is alive, keep it and watch it via liveness polling —
      // node's handle for it is spent and will emit nothing further.
      if (isProcessAlive(spawned.pid)) {
        log(
          `ignoring spurious exit event (code=${code ?? "null"} signal=${signal ?? "null"}) — pid ${spawned.pid} is still alive; switching to liveness polling`,
          "warn",
        );
        if (!stopped) adopt(spawned);
        return;
      }
      child = null;
      scheduleRestart(
        `worker exited (code=${code ?? "null"} signal=${signal ?? "null"})`,
      );
    });
    spawned.on("error", (err) => {
      if (isProcessAlive(spawned.pid)) {
        log("worker process error while owned pid is still alive", "warn");
        if (!stopped) adopt(spawned);
        return;
      }
      if (child === spawned) child = null;
      if (stopped) return;
      scheduleRestart(`worker process error: ${err.message}`);
    });
  };

  // Watch an adopted child (one whose exit event fired falsely) for real
  // death, since its ChildProcess handle no longer reports anything.
  const adopt = (spawned: WorkerChildLike) => {
    if (adoptTimer) {
      clearInterval(adoptTimer);
      adoptTimer = null;
    }
    adoptTimer = setInterval(() => {
      if (stopped || child !== spawned) {
        if (adoptTimer) clearInterval(adoptTimer);
        adoptTimer = null;
        return;
      }
      if (!isProcessAlive(spawned.pid)) {
        if (adoptTimer) clearInterval(adoptTimer);
        adoptTimer = null;
        child = null;
        scheduleRestart(`worker (adopted pid ${spawned.pid}) died`);
      }
    }, adoptPollMs);
    adoptTimer.unref?.();
  };

  const onSigterm = () => {
    stop();
    process.exit(143);
  };
  const onSigint = () => {
    stop();
    process.exit(130);
  };
  const onExit = () => stop();

  function stop(): void {
    if (stopped) return;
    stopped = true;
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
    if (adoptTimer) {
      clearInterval(adoptTimer);
      adoptTimer = null;
    }
    if (child) {
      const owned = child;
      if (owned.send) {
        // Windows SIGTERM is termination, not a catchable drain request.
        // IPC reaches only the directly spawned worker on every platform.
        try {
          if (!owned.connected) throw new Error("Worker IPC disconnected");
          owned.send({ type: "vizshift-worker-drain" }, (error) => {
            if (error) log("worker drain request failed; retaining ownership until exit", "error");
          });
        } catch {
          log("worker drain request failed; retaining ownership until exit", "error");
        }
      } else {
        try {
          // Legacy/non-IPC worker seam. Production supervised children
          // always use the private IPC drain above, including on Windows.
          owned.kill("SIGTERM");
        } catch {
          /* child already gone */
        }
        // A spent adopted handle cannot signal; retain the known owned PID.
        if (owned.pid && isProcessAlive(owned.pid)) {
          try {
            killPid(owned.pid, "SIGTERM");
          } catch {
            /* died between the check and the signal */
          }
        }
      }
      if (!isProcessAlive(owned.pid)) child = null;
    }
    if (registerSignalHandlers) {
      process.off("SIGTERM", onSigterm);
      process.off("SIGINT", onSigint);
      process.off("exit", onExit);
    }
  }

  async function stopAndWait(waitMs = 10_000): Promise<"exited" | "still-running"> {
    if (!Number.isFinite(waitMs) || waitMs < 0) throw new Error("Invalid worker drain deadline");
    stop();
    const deadline = Date.now() + waitMs;
    while (child) {
      if (!isProcessAlive(child.pid)) {
        child = null;
        break;
      }
      if (Date.now() >= deadline) {
        log("worker drain deadline reached; worker still running, ownership retained", "warn");
        return "still-running";
      }
      // Deliberately ref'd: the owner must not disappear while awaiting proof.
      await new Promise<void>((resolve) => setTimeout(resolve, Math.min(100, deadline - Date.now())));
    }
    log("owned conversion worker exit confirmed");
    return "exited";
  }

  if (registerSignalHandlers) {
    process.once("SIGTERM", onSigterm);
    process.once("SIGINT", onSigint);
    process.once("exit", onExit);
  }

  launch();
  return { stop, stopAndWait, isRunning: () => child !== null };
}
