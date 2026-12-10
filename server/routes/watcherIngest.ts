/**
 * `POST /api/uploads/from-watcher` — service-token endpoint for the
 * standalone watcher process. The watcher posts a multipart payload with
 * the file body and a metadata JSON blob. The route:
 *
 *   1. Authenticates with a constant-time compare of the bearer token
 *      against `WATCHER_SERVICE_TOKEN` (must be ≥32 chars).
 *   2. Dedups against `watch_folder_ingests` by (folder, sha256). Existing
 *      hit returns 200 with `duplicate: true` and the prior job_id.
 *   3. Streams the body into the storage adapter under a per-job UUID.
 *   4. Creates a `pending` conversion job and the ingest row.
 *   5. Writes a `watcher_ingested` audit entry.
 *
 * Service-token auth (not session auth) is used because the watcher runs
 * as a separate process — possibly on a separate host — without a browser.
 * The token IS the proof of identity; rotate via env var.
 */
import type { Express, Request, Response } from "express";
import { Transform } from "stream";
import { pipeline } from "stream/promises";
import { createHash, timingSafeEqual } from "crypto";
import { asyncHandler } from "../middleware/errorHandler";
import { getStorageAdapter } from "../storage-adapter";
import { storage } from "../storage";
import { safeReqIp, safeReqHeader } from "../lib/reqContext";
import { appendAuditLog } from "../audit/chain";
import { parseWatcherIngestHeaders } from "./watcherIngestHeaders";
import type { FileType } from "@shared/schema";

const MAX_BYTES = (() => {
  const raw = process.env.MAX_UPLOAD_BYTES;
  const parsed = raw ? Number(raw) : 500 * 1024 * 1024;
  if (!Number.isFinite(parsed) || parsed <= 0) return 500 * 1024 * 1024;
  return Math.floor(parsed);
})();

function checkBearer(req: Request): boolean {
  const expected = process.env.WATCHER_SERVICE_TOKEN;
  if (!expected || expected.length < 32) return false;
  const header = safeReqHeader(req, "authorization") ?? "";
  const m = /^Bearer\s+(.+)$/.exec(header);
  if (!m) return false;
  const supplied = m[1].trim();
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function registerWatcherIngestRoute(app: Express): void {
  const adapter = getStorageAdapter();

  app.post(
    "/api/uploads/from-watcher",
    asyncHandler(async (req: Request, res: Response) => {
      if (!checkBearer(req)) {
        return res.status(401).json({ error: "invalid or missing service token" });
      }

      // Headers carry metadata (chosen over multipart to keep the watcher
      // dependency-light — no busboy/formidable on the watcher side).
      // Reads go through `parseWatcherIngestHeaders` so a malformed or
      // partial request surfaces as a typed 400 instead of a TypeError
      // → opaque 500 (Task #115).
      const parsed = parseWatcherIngestHeaders(req);
      if (!parsed.ok) {
        return res.status(parsed.status).json({
          error: parsed.error,
          code: parsed.code,
        });
      }
      const {
        folderPath,
        filePath,
        fileName,
        fileType: ext,
        declaredSha,
        sizeHeader,
        department,
        project,
        priority,
        host,
      } = parsed.value;

      // Fast-path dedup using the declared sha (the watcher hashes before
      // sending). We still re-hash the body below to make the audit chain
      // honest if the dedup row doesn't exist yet.
      if (declaredSha) {
        const existing = await storage.findWatchFolderIngestBySha(folderPath, declaredSha);
        if (existing) {
          return res.json({
            duplicate: true,
            jobId: existing.jobId,
            ingestId: existing.id,
          });
        }
      }

      // Stream upload through a hashing + size-limiting transform.
      const hasher = createHash("sha256");
      let seenBytes = 0;
      const limited = new Transform({
        transform(chunk: Buffer, _enc, cb) {
          seenBytes += chunk.length;
          if (seenBytes > MAX_BYTES) {
            return cb(new Error("UPLOAD_TOO_LARGE"));
          }
          hasher.update(chunk);
          cb(null, chunk);
        },
      });

      const { uploadURL: _u, objectPath } = await adapter.getUploadURL({
        contentType: "application/octet-stream",
      });
      // Reuse the local-filesystem direct-write path when present; otherwise
      // fall back to a generic putObject if the adapter exposes one.
      const objectId = objectPath.replace(/^\/objects\/uploads\//, "");
      try {
        const writePromise = (adapter as any).writeUpload
          ? (adapter as any).writeUpload(objectId, limited, "application/octet-stream")
          : Promise.reject(
              new Error(
                "watcher ingest requires an adapter that supports writeUpload (LocalFilesystemAdapter or S3Adapter). " +
                  "Set up object storage before running the watcher.",
              ),
            );
        await Promise.all([pipeline(req, limited), writePromise]);
      } catch (err) {
        if ((err as Error).message === "UPLOAD_TOO_LARGE") {
          return res.status(413).json({ error: "file too large", maxBytes: MAX_BYTES });
        }
        throw err;
      }

      const computedSha = hasher.digest("hex");
      if (declaredSha && declaredSha !== computedSha) {
        return res.status(400).json({
          error: "sha256 mismatch between header and body",
          expected: declaredSha,
          actual: computedSha,
        });
      }
      if (sizeHeader && sizeHeader !== seenBytes) {
        return res.status(400).json({
          error: "size mismatch between header and body",
          expected: sizeHeader,
          actual: seenBytes,
        });
      }

      // Atomically claim the (folder_path, sha256) slot BEFORE we create
      // the conversion job. MERGE WITH (HOLDLOCK) collapses the
      // pre-check + insert into one round-trip so two watcher
      // instances racing on the same file can't both reach the insert
      // and trip the unique index — one wins (`inserted: true`), the
      // other gets the existing row back (`inserted: false`) and is
      // returned as a clean duplicate response. Doing this BEFORE
      // createConversionJob also ensures we never leave an orphan
      // conversion_jobs row when the loser bows out.
      const claim = await storage.claimWatchFolderIngestSlot({
        folderPath,
        filePath,
        fileName,
        sha256: computedSha,
        sizeBytes: seenBytes,
        jobId: null,
        status: "queued",
        host,
      });
      if (!claim.inserted) {
        return res.json({
          duplicate: true,
          jobId: claim.ingest.jobId,
          ingestId: claim.ingest.id,
        });
      }

      const job = await storage.createConversionJob({
        name: fileName,
        status: "pending",
        priority,
        progress: 0,
        sourceFileName: fileName,
        sourceFileSize: seenBytes,
        sourceFileType: ext as FileType,
        sourceFilePath: objectPath,
        department,
        category: project,
        tags: "watcher",
      } as any);

      // Invariant: we just inserted this ingest row with job_id=null and
      // the attach is guarded by `WHERE job_id IS NULL`, so it MUST
      // succeed. If it returns null, something has corrupted the row
      // (e.g. a manual DB edit). Throw — the global error handler
      // converts this to a 500 and we'd rather surface that than
      // silently emit a 201 + audit row that doesn't reflect reality.
      const ingest = await storage.attachJobToWatchFolderIngest(
        claim.ingest.id,
        job.id,
      );
      if (!ingest) {
        throw new Error(
          `watcher ingest ${claim.ingest.id} could not be attached to job ${job.id} (row missing or already attached)`,
        );
      }

      await appendAuditLog({
        jobId: job.id,
        userId: null,
        username: "watcher",
        action: "watcher_ingested",
        details: {
          ingestId: ingest.id,
          jobId: job.id,
          folder: folderPath,
          file: fileName,
          sha256: computedSha,
          sizeBytes: seenBytes,
          host,
        },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });

      res.status(201).json({
        duplicate: false,
        jobId: job.id,
        ingestId: ingest.id,
        sha256: computedSha,
      });
    }),
  );
}
