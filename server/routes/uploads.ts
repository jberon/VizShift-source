import type { Express, Request, Response } from "express";
import { Transform } from "stream";
import { pipeline } from "stream/promises";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth, getEffectiveUser } from "../middleware/auth";
import { storage } from "../storage";
import { appendAuditLog } from "../audit/chain";
import { getClientInfo } from "./clientInfo";
import { logSafeError } from "../services/logSafeError";
import { getStorageAdapter, ObjectNotFoundError } from "../storage-adapter";
import { LocalFilesystemAdapter } from "../storage-adapter/local";
import { S3StorageAdapter } from "../storage-adapter/s3";

const MAX_UPLOAD_BYTES = (() => {
  const raw = process.env.MAX_UPLOAD_BYTES;
  if (!raw) return 500 * 1024 * 1024;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Invalid MAX_UPLOAD_BYTES: ${raw}`);
  }
  return Math.floor(parsed);
})();

class UploadTooLargeError extends Error {
  readonly code = "UPLOAD_TOO_LARGE";
  constructor(public limit: number) {
    super(`Upload exceeded the ${limit}-byte limit`);
  }
}

function lengthLimitedStream(maxBytes: number): Transform {
  let seen = 0;
  return new Transform({
    transform(chunk: Buffer, _enc, cb) {
      seen += chunk.length;
      if (seen > maxBytes) {
        return cb(new UploadTooLargeError(maxBytes));
      }
      cb(null, chunk);
    },
  });
}

export function registerUploadRoutes(app: Express): void {
  const adapter = getStorageAdapter();

  app.post(
    "/api/uploads/request-url",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const { name, size, contentType } = req.body ?? {};
      if (!name) {
        return res.status(400).json({ error: "Missing required field: name" });
      }
      if (typeof size === "number" && Number.isFinite(size) && size > MAX_UPLOAD_BYTES) {
        return res.status(413).json({
          error: "File too large",
          code: "UPLOAD_TOO_LARGE",
          maxBytes: MAX_UPLOAD_BYTES,
        });
      }
      const { uploadURL, objectPath, requiredHeaders } = await adapter.getUploadURL({ contentType });
      res.json({
        uploadURL,
        objectPath,
        // Task #130 — when present (UPLOAD_MODE=presigned_put_with_sse_kms),
        // the client MUST forward these on the PUT or the presigned
        // signature won't validate and the bucket policy will deny.
        ...(requiredHeaders ? { requiredHeaders } : {}),
        metadata: { name, size, contentType },
      });
    })
  );

  // Task #130 — server-mediated S3 upload route. Mounted only when
  // STORAGE_DRIVER=s3 AND UPLOAD_MODE=server_mediated (the default).
  // The route is byte-for-byte the same shape as /api/local-uploads:
  // HMAC-token verification + length-limited streaming through
  // adapter.writeUpload() (which applies envelope encryption inline).
  // The presigned-with-SSE-KMS mode bypasses this route entirely;
  // the browser PUTs directly to S3 with required SSE-KMS headers.
  if (adapter instanceof S3StorageAdapter && adapter.getUploadMode() === "server_mediated") {
    app.put(
      "/api/s3-uploads/:token",
      asyncHandler(async (req: Request, res: Response) => {
        const declared = Number(req.header("content-length"));
        if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) {
          return res.status(413).json({
            error: "File too large",
            code: "UPLOAD_TOO_LARGE",
            maxBytes: MAX_UPLOAD_BYTES,
          });
        }
        let objectId: string;
        try {
          ({ objectId } = adapter.verifyUploadToken(String(req.params.token)));
        } catch (err) {
          return res.status(401).json({ error: (err as Error).message });
        }
        const contentType = req.header("content-type") || undefined;
        const limited = lengthLimitedStream(MAX_UPLOAD_BYTES);
        const writePromise = adapter.writeUpload(objectId, limited, contentType);
        try {
          await Promise.all([pipeline(req, limited), writePromise]);
        } catch (err) {
          if (!req.destroyed) req.destroy();
          if (!limited.destroyed) limited.destroy();
          if (err instanceof UploadTooLargeError) {
            return res.status(413).json({
              error: "File too large",
              code: "UPLOAD_TOO_LARGE",
              maxBytes: err.limit,
            });
          }
          const code = (err as NodeJS.ErrnoException)?.code;
          if (code === "ECONNRESET" || code === "ECONNABORTED" || code === "ERR_STREAM_PREMATURE_CLOSE") {
            return;
          }
          throw err;
        }
        res.status(200).json({ success: true, objectPath: `/objects/uploads/${objectId}` });
      }),
    );
  }

  if (adapter instanceof LocalFilesystemAdapter) {
    app.put(
      "/api/local-uploads/:token",
      asyncHandler(async (req: Request, res: Response) => {
        // Reject early on declared Content-Length (cheap path; spares us
        // streaming garbage just to abort it). The counting transform below
        // is the real enforcer for clients that omit/lie about the header.
        const declared = Number(req.header("content-length"));
        if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) {
          return res.status(413).json({
            error: "File too large",
            code: "UPLOAD_TOO_LARGE",
            maxBytes: MAX_UPLOAD_BYTES,
          });
        }

        let objectId: string;
        try {
          ({ objectId } = adapter.verifyToken(String(req.params.token)));
        } catch (err) {
          return res.status(401).json({ error: (err as Error).message });
        }
        const contentType = req.header("content-type") || undefined;
        const limited = lengthLimitedStream(MAX_UPLOAD_BYTES);
        // Use stream/promises `pipeline` to feed req → limited so that any
        // error on req (client disconnect, ECONNRESET) and any error on
        // limited (UploadTooLargeError) propagates and destroys the chain
        // — no leaked sockets, no half-written files. writeUpload pipes
        // `limited → out` internally and registers its own error handlers,
        // so a failure on either side surfaces as a rejection on whichever
        // promise loses the race; we await both.
        const writePromise = adapter.writeUpload(objectId, limited, contentType);
        try {
          await Promise.all([pipeline(req, limited), writePromise]);
        } catch (err) {
          // Best-effort cleanup if anything is still draining.
          if (!req.destroyed) req.destroy();
          if (!limited.destroyed) limited.destroy();
          if (err instanceof UploadTooLargeError) {
            return res.status(413).json({
              error: "File too large",
              code: "UPLOAD_TOO_LARGE",
              maxBytes: err.limit,
            });
          }
          // Swallow client-disconnect errors silently — the user is gone.
          const code = (err as NodeJS.ErrnoException)?.code;
          if (code === "ECONNRESET" || code === "ECONNABORTED" || code === "ERR_STREAM_PREMATURE_CLOSE") {
            return; // response is gone with the client
          }
          throw err;
        }
        res.status(200).json({ success: true, objectPath: `/objects/uploads/${objectId}` });
      })
    );
  }

  // Task #416 — object download entitlement. `requireAuth` alone let ANY
  // authenticated session fetch ANY blob by URL (uploaded QVDs carry PHI).
  // Non-admins may only fetch objects referenced by a job they submitted;
  // everything else answers 404 — indistinguishable from "no such object",
  // so the route never confirms existence to a non-owner. Admins (and the
  // synthetic admin in AUTH_DISABLED / portal mode) keep full access.
  // Service-token paths (sidecar PUT/POST routes) are separate and untouched.
  app.get(
    /^\/objects\/(.+)/,
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const user = getEffectiveUser(req);
      if (!user) {
        // requireAuth guarantees a principal; keep a fail-closed guard anyway.
        return res.status(401).json({ error: "Authentication required" });
      }
      if (user.role !== "admin") {
        const { matched, submitters } = await storage.listObjectPathSubmitters(req.path);
        const entitled =
          matched && !!user.username && submitters.includes(user.username);
        if (!entitled) {
          // Best-effort deny audit (same contract as requireScope): a
          // chain blip must not wedge the request path.
          try {
            const clientInfo = getClientInfo(req);
            await appendAuditLog({
              jobId: null,
              action: "abac_scope_denied",
              details: {
                op: "object_access_denied",
                objectPath: req.path,
                matched,
                role: user.role,
              },
              ipAddress: clientInfo.ipAddress,
              userAgent: clientInfo.userAgent,
              userId: clientInfo.userId,
              username: clientInfo.username,
            });
          } catch (auditErr) {
            console.error(
              "[uploads] object-access deny audit failed:",
              logSafeError(auditErr),
            );
          }
          return res.status(404).json({ error: "Object not found" });
        }
      }
      try {
        await adapter.serveObject(req.path, res);
      } catch (err) {
        if (err instanceof ObjectNotFoundError) {
          return res.status(404).json({ error: "Object not found" });
        }
        throw err;
      }
    })
  );
}
