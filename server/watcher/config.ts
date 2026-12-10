/**
 * Watcher configuration.
 *
 * Driven entirely by env so a single binary can serve every customer:
 *
 *   WATCHER_FOLDERS_JSON   JSON array of FolderConfig objects (preferred).
 *   WATCHER_FOLDERS        Compact CSV form: "/share/qlik:dept-a:high,/share/qa:dept-b:normal"
 *                          (fields are path:project:priority — project + priority optional).
 *   WATCHER_API_BASE       http://localhost:5000 (default — co-located with the API).
 *   WATCHER_SERVICE_TOKEN  shared secret with the API; required, must be ≥32 chars.
 *   WATCHER_POLL_INTERVAL_MS   default 30_000 (30s).
 *   WATCHER_MIN_AGE_MS     default 5_000 — file mtime must be at least this stale before
 *                          we ingest, to dodge half-written files.
 *   WATCHER_FILE_GLOB      default "*.qvd|*.qvw|*.qvf" (pipe-separated, case-insensitive).
 */
export type FolderConfig = {
  path: string;
  project?: string;
  department?: string;
  priority?: "critical" | "high" | "normal" | "low";
};

export type WatcherConfig = {
  folders: FolderConfig[];
  apiBase: string;
  serviceToken: string;
  pollIntervalMs: number;
  minAgeMs: number;
  fileExtensions: string[];
};

function parseFolderCsv(s: string): FolderConfig[] {
  return s
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [path, project, priority] = entry.split(":").map((p) => p?.trim());
      if (!path) throw new Error(`empty folder path in WATCHER_FOLDERS entry "${entry}"`);
      const cfg: FolderConfig = { path };
      if (project) cfg.project = project;
      if (priority) {
        if (!["critical", "high", "normal", "low"].includes(priority)) {
          throw new Error(`invalid priority "${priority}" in WATCHER_FOLDERS`);
        }
        cfg.priority = priority as FolderConfig["priority"];
      }
      return cfg;
    });
}

function parseFolderJson(s: string): FolderConfig[] {
  const parsed = JSON.parse(s);
  if (!Array.isArray(parsed)) throw new Error("WATCHER_FOLDERS_JSON must be an array");
  for (const f of parsed) {
    if (!f || typeof f.path !== "string" || !f.path) {
      throw new Error("each folder entry needs a non-empty 'path'");
    }
  }
  return parsed as FolderConfig[];
}

export function loadWatcherConfig(env: NodeJS.ProcessEnv = process.env): WatcherConfig {
  const folders =
    env.WATCHER_FOLDERS_JSON?.trim()
      ? parseFolderJson(env.WATCHER_FOLDERS_JSON)
      : env.WATCHER_FOLDERS?.trim()
        ? parseFolderCsv(env.WATCHER_FOLDERS)
        : [];
  if (folders.length === 0) {
    throw new Error(
      "no watch folders configured — set WATCHER_FOLDERS or WATCHER_FOLDERS_JSON",
    );
  }
  const serviceToken = env.WATCHER_SERVICE_TOKEN || "";
  if (serviceToken.length < 32) {
    throw new Error("WATCHER_SERVICE_TOKEN must be set and ≥32 characters");
  }
  const exts = (env.WATCHER_FILE_GLOB || "*.qvd|*.qvw|*.qvf")
    .split("|")
    .map((g) => g.trim().toLowerCase().replace(/^\*\./, ""))
    .filter(Boolean);
  return {
    folders,
    apiBase: (env.WATCHER_API_BASE || "http://localhost:5000").replace(/\/$/, ""),
    serviceToken,
    pollIntervalMs: Math.max(1_000, Number(env.WATCHER_POLL_INTERVAL_MS) || 30_000),
    minAgeMs: Math.max(0, Number(env.WATCHER_MIN_AGE_MS) || 5_000),
    fileExtensions: exts,
  };
}
