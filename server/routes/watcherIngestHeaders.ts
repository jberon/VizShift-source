/**
 * Guarded reader for the `x-watch-*` payload headers on
 * `POST /api/uploads/from-watcher`.
 *
 * The watcher route reads a handful of headers as functional payload
 * (folder, file path, file name, sha256, size, department, project,
 * priority, host) — distinct from audit-context reads (ip, user-agent)
 * which are guarded by `server/lib/reqContext.ts`.
 *
 * Pre-Task #115 the route called `req.get(...)` directly. If a future
 * caller (test harness, internal dispatcher, framework upgrade) ever
 * passed a partial request object without `.get`, the route would
 * throw a TypeError and surface as an opaque 500 to the watcher
 * daemon, which would retry indefinitely without a clear failure
 * signal.
 *
 * This helper returns a typed result so the route can emit a clean
 * 400 with a descriptive error code instead.
 */
import type { Request } from "express";
import type { FileType, Priority } from "@shared/schema";
import { extname } from "path";
import { safeReqHeader } from "../lib/reqContext";

const VALID_FILE_TYPES: readonly FileType[] = ["qvd", "qvw", "qvf"];
const VALID_PRIORITIES: readonly Priority[] = [
  "critical",
  "high",
  "normal",
  "low",
];

export type WatcherIngestHeaders = {
  folderPath: string;
  filePath: string;
  fileName: string;
  fileType: FileType;
  declaredSha: string; // lowercase hex or "" if not supplied
  sizeHeader: number; // 0 if not supplied
  department: string | null;
  project: string | null;
  priority: Priority;
  host: string | null;
};

export type ParseResult =
  | { ok: true; value: WatcherIngestHeaders }
  | { ok: false; status: 400; code: string; error: string };

export function parseWatcherIngestHeaders(req: Request): ParseResult {
  const folderPath = safeReqHeader(req, "x-watch-folder") ?? "";
  const filePath = safeReqHeader(req, "x-watch-file-path") ?? "";
  const fileName = safeReqHeader(req, "x-watch-file-name") ?? "";

  if (!folderPath || !filePath || !fileName) {
    return {
      ok: false,
      status: 400,
      code: "MISSING_REQUIRED_HEADER",
      error:
        "missing required watcher headers (x-watch-folder, x-watch-file-path, x-watch-file-name)",
    };
  }

  const declaredSha = (safeReqHeader(req, "x-watch-sha256") ?? "").toLowerCase();
  if (declaredSha && !/^[0-9a-f]{64}$/.test(declaredSha)) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_SHA256_HEADER",
      error: "invalid sha256 header (expected 64 lowercase hex chars)",
    };
  }

  const sizeRaw = safeReqHeader(req, "x-watch-size");
  let sizeHeader = 0;
  if (sizeRaw) {
    const parsed = Number(sizeRaw);
    if (!Number.isInteger(parsed) || parsed < 0) {
      return {
        ok: false,
        status: 400,
        code: "INVALID_SIZE_HEADER",
        error: "invalid x-watch-size header (expected non-negative integer)",
      };
    }
    sizeHeader = parsed;
  }

  const ext = extname(fileName).slice(1).toLowerCase();
  if (!VALID_FILE_TYPES.includes(ext as FileType)) {
    return {
      ok: false,
      status: 400,
      code: "UNSUPPORTED_FILE_TYPE",
      error: `unsupported file type '${ext}' (expected qvd/qvw/qvf)`,
    };
  }

  const priorityHeader = (
    safeReqHeader(req, "x-watch-priority") ?? "normal"
  ).toLowerCase();
  const priority: Priority = (VALID_PRIORITIES as readonly string[]).includes(
    priorityHeader,
  )
    ? (priorityHeader as Priority)
    : "normal";

  return {
    ok: true,
    value: {
      folderPath,
      filePath,
      fileName,
      fileType: ext as FileType,
      declaredSha,
      sizeHeader,
      department: safeReqHeader(req, "x-watch-department"),
      project: safeReqHeader(req, "x-watch-project"),
      priority,
      host: safeReqHeader(req, "x-watch-host"),
    },
  };
}
