import type { Response } from "express";
import type { Readable } from "node:stream";
import type { EnvelopeMetadata } from "../services/envelopeCrypto";

export interface UploadURLResult {
  uploadURL: string;
  objectPath: string;
  /**
   * Envelope-encryption metadata for the just-written blob, when
   * `ENVELOPE_ENCRYPTION_ENABLED=true`. Callers persist a subset of
   * these onto `conversion_jobs.envelope_*` columns (or the matching
   * table) so the DB mirrors the on-disk sidecar for audit + ops
   * queries. `undefined` when encryption is disabled or when the
   * driver doesn't support envelope encryption (e.g. S3 stub).
   */
  envelopeMetadata?: EnvelopeMetadata;
  /**
   * Task #130 — Headers the client MUST forward verbatim on the
   * presigned PUT for the bucket policy + presigned-URL signature
   * to accept it. Today this is the SSE-KMS pair
   * (`x-amz-server-side-encryption=aws:kms` +
   * `x-amz-server-side-encryption-aws-kms-key-id=<key>`) emitted
   * when `UPLOAD_MODE=presigned_put_with_sse_kms` so a browser-
   * direct upload cannot land an unencrypted object even if the
   * uploader strips headers. `undefined` for server-mediated
   * uploads (no client-side header contract) and for legacy
   * presigned URLs.
   */
  requiredHeaders?: Record<string, string>;
}

export interface ServeOptions {
  cacheTtlSec?: number;
  isPublic?: boolean;
}

export interface StorageAdapter {
  readonly driver: "local" | "s3";

  getUploadURL(opts?: { contentType?: string }): Promise<UploadURLResult>;

  serveObject(objectPath: string, res: Response, opts?: ServeOptions): Promise<void>;

  normalizeObjectPath(rawPath: string): string;

  /**
   * Server-side direct write of an in-memory buffer. Returns the canonical
   * object path (e.g. `/objects/uploads/<id>`). Used by the upload route in
   * external worker mode to persist the buffer before enqueueing the job, so
   * a separate worker process can read it back.
   */
  putBuffer(buffer: Buffer, opts?: { contentType?: string }): Promise<UploadURLResult>;

  /**
   * Read an object's content into a Buffer. Used by the worker process to
   * fetch the source file the user uploaded.
   */
  readObject(objectPath: string): Promise<Buffer>;

  /**
   * Streaming read of a (possibly envelope-encrypted) object. The
   * returned Readable emits PLAINTEXT bytes only — for encrypted
   * blobs the implementation MUST verify the AES-GCM auth tag
   * BEFORE emitting any data so callers can never observe
   * unauthenticated bytes. Today this is satisfied by buffering the
   * entire ciphertext, decrypt-and-verifying, then pushing the
   * plaintext through a Readable. The 500 MB upload cap bounds the
   * memory cost; chunked-AEAD streaming would require a custom
   * format (out of scope).
   */
  readObjectStream(objectPath: string): Promise<Readable>;

  /**
   * Returns the envelope metadata sidecar for this object, or
   * `null` if the blob was written before envelope encryption was
   * enabled (legacy path) or the driver doesn't support sidecars.
   * Used by upload routes to persist DB mirror columns.
   */
  getEnvelopeMetadata(objectPath: string): Promise<EnvelopeMetadata | null>;

  /**
   * Streaming write that returns the envelope metadata produced by
   * the streaming encryptor (when enabled), so callers can persist
   * DB mirror columns the same way putBuffer's caller does.
   */
  writeUpload(
    objectId: string,
    source: NodeJS.ReadableStream,
    contentType?: string,
  ): Promise<{ envelopeMetadata?: EnvelopeMetadata }>;

  /**
   * Sprint #13: cheap readiness probe for `/api/health`. MUST NOT mutate
   * state. MUST complete fast (<1s) under nominal conditions. Failure
   * (returns `{ ok: false, ... }` or throws) signals the operator that
   * file uploads / downloads are likely to fail and the load balancer
   * should drain this node.
   */
  ping(): Promise<{ ok: boolean; detail?: string }>;

  /**
   * Task #293 — PHI retention sweep. Permanently deletes the object's
   * blob AND every associated sidecar artifact (`.env.json` envelope
   * sidecar, `.meta.json` content-type record, crash-orphan `.tmp` /
   * `.staging` leftovers). Contract:
   *
   *   - Idempotent: a missing object (already deleted / never written)
   *     resolves normally — the desired end state is "gone".
   *   - Paths that are not canonical `/objects/uploads/<uuid>` object
   *     paths (e.g. legacy `/temp/...` or `/qlik-import/...` markers
   *     stored on old job rows) resolve as a silent no-op — there is
   *     no managed blob behind them to delete.
   *   - Any OTHER failure (permissions, network, bucket outage) MUST
   *     reject so the retention sweep never marks a job purged while
   *     its PHI may still exist.
   */
  deleteObject(objectPath: string, opts?: { signal?: AbortSignal }): Promise<void>;

  /**
   * Inspect every managed artifact belonging to an object. This is deliberately
   * separate from reads: reconciliation must include sidecars and interrupted
   * write staging files.
   */
  inspectPurgeObject(objectPath: string): Promise<"present" | "absent" | "unmanaged">;
}

export class ObjectNotFoundError extends Error {
  constructor() {
    super("Object not found");
    this.name = "ObjectNotFoundError";
    Object.setPrototypeOf(this, ObjectNotFoundError.prototype);
  }
}
