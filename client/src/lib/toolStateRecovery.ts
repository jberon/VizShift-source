const LEGACY_RECOVERY_PREFIX = "qlikshift.tool-state-recovery.v1:";
const RECOVERY_PREFIX = "qlikshift.tool-state-recovery.v2:";
const MAX_RECOVERY_BYTES = 256 * 1024 + 1024;

export interface ToolStateRecoveryEnvelope<T> {
  version: 2;
  ownerId: string;
  toolKey: string;
  expectedRevision: number;
  state: T;
  savedAt: string;
}

export function toolStateRecoveryKey(ownerId: string, toolKey: string): string {
  return `${RECOVERY_PREFIX}${encodeURIComponent(ownerId)}:${toolKey}`;
}

export function readToolStateRecovery<T>(
  ownerId: string,
  toolKey: string,
): ToolStateRecoveryEnvelope<T> | null {
  try {
    // Version 1 records had no account owner and are unsafe to restore under
    // any session. Remove the tool-specific legacy record without inspecting
    // or migrating its contents.
    localStorage.removeItem(`${LEGACY_RECOVERY_PREFIX}${toolKey}`);

    const raw = localStorage.getItem(toolStateRecoveryKey(ownerId, toolKey));
    if (!raw || new Blob([raw]).size > MAX_RECOVERY_BYTES) return null;
    const value = JSON.parse(raw) as Partial<ToolStateRecoveryEnvelope<T>>;
    if (
      value.version !== 2 ||
      value.ownerId !== ownerId ||
      value.toolKey !== toolKey ||
      !Number.isSafeInteger(value.expectedRevision) ||
      (value.expectedRevision as number) < 0 ||
      value.state === null ||
      typeof value.state !== "object" ||
      Array.isArray(value.state)
    ) {
      return null;
    }
    return value as ToolStateRecoveryEnvelope<T>;
  } catch {
    return null;
  }
}

export function writeToolStateRecovery<T>(
  ownerId: string,
  toolKey: string,
  serialized: string,
  expectedRevision: number,
): void {
  try {
    const envelope = JSON.stringify({
      version: 2,
      ownerId,
      toolKey,
      expectedRevision,
      state: JSON.parse(serialized) as T,
      savedAt: new Date().toISOString(),
    } satisfies ToolStateRecoveryEnvelope<T>);
    if (new Blob([envelope]).size <= MAX_RECOVERY_BYTES) {
      localStorage.setItem(toolStateRecoveryKey(ownerId, toolKey), envelope);
    }
  } catch {
    // Storage can be disabled or full. The server size cap still protects PUT.
  }
}

export function clearToolStateRecovery(ownerId: string, toolKey: string): void {
  try {
    localStorage.removeItem(toolStateRecoveryKey(ownerId, toolKey));
  } catch {
    // Storage can be disabled.
  }
}

export function clearAllToolStateRecovery(): void {
  try {
    const keys: string[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (
        key &&
        (key.startsWith(RECOVERY_PREFIX) || key.startsWith(LEGACY_RECOVERY_PREFIX))
      ) {
        keys.push(key);
      }
    }
    keys.forEach((key) => localStorage.removeItem(key));
  } catch {
    // Storage can be disabled.
  }
}