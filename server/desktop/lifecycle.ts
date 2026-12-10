import type { Readable } from "node:stream";
import type { WorkerSupervisorHandle } from "../services/workerSupervisor";

export const DESKTOP_QUIT_LINE = "vizshift-desktop-quit";

/** Never close the database or release the launcher's owner before PID proof. */
export async function drainDesktopWorker(
  supervisor: WorkerSupervisorHandle | null,
  complete: () => Promise<void>,
): Promise<boolean> {
  if (supervisor && await supervisor.stopAndWait() !== "exited") return false;
  await complete();
  return true;
}

/**
 * Installs the launcher's private stdin control protocol. It deliberately
 * exposes no HTTP equivalent. Only an exact, complete line is accepted;
 * whitespace, prefixes, and suffixes are ignored.
 * Concurrent requests are ignored; an incomplete drain can be retried.
 */
export function installDesktopStdinLifecycle(
  input: Readable,
  shutdown: () => Promise<void>,
): () => void {
  let buffered = "";
  let accepted = false;

  const onData = (chunk: Buffer | string): void => {
    if (accepted) return;
    buffered += chunk.toString();
    let newline: number;
    while ((newline = buffered.indexOf("\n")) !== -1) {
      let line = buffered.slice(0, newline);
      buffered = buffered.slice(newline + 1);
      if (line.endsWith("\r")) line = line.slice(0, -1);
      if (line !== DESKTOP_QUIT_LINE) continue;
      accepted = true;
      void shutdown().finally(() => {
        accepted = false;
        buffered = "";
      });
      return;
    }
  };

  input.on("data", onData);
  input.resume();
  return () => input.off("data", onData);
}