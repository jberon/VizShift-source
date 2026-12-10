import { createHmac, randomUUID, timingSafeEqual } from "crypto";
import { Readable, PassThrough } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Response } from "express";
import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  CopyObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { Upload } from "@aws-sdk/lib-storage";
import type { StorageAdapter, UploadURLResult, ServeOptions } from "./types";
import { ObjectNotFoundError } from "./types";
import {
  encryptBuffer,
  decryptBuffer,
  createStreamingEncryptor,
  createStreamingDecryptor,
  envelopeEncryptionEnabled,
  isEnvelopeMetadata,
  type EnvelopeMetadata,
} from "../services/envelopeCrypto";
import type { UploadMode } from "../services/uploadMode";

/**
 * S3-compatible storage adapter (MinIO, NetApp StorageGRID, AWS S3).
 *
 * Mirrors the LocalFilesystemAdapter contract; envelope-encryption
 * sidecars are stored as separate S3 objects keyed `<blob>.env.json`
 * next to the ciphertext blob.
 *
 * **Browser upload paths (Task #130).** Two modes, picked by the
 * `UPLOAD_MODE` env (resolver in `server/services/uploadMode.ts`):
 *
 *   - `server_mediated` (default in production for S3): `getUploadURL`
 *     mints an HMAC-signed token URL pointing at
 *     `${publicBaseUrl}/api/s3-uploads/<token>`. The browser PUTs
 *     there, the route streams the body through `writeUpload()` which
 *     applies envelope encryption inline before pushing to S3. The web
 *     pod sees every byte; envelope crypto contract is preserved.
 *
 *   - `presigned_put_with_sse_kms`: `getUploadURL` returns a 15-min
 *     presigned PUT URL with `ServerSideEncryption=aws:kms` +
 *     `SSEKMSKeyId=<S3_SSE_KMS_KEY_ID>` baked into the **required
 *     signed headers**, plus a `requiredHeaders` map the client MUST
 *     forward verbatim. Stripping the headers breaks the signature
 *     (403); using a different KEK is denied by the bucket policy at
 *     `deploy/aws/sse-kms-required-bucket-policy.json`. Envelope
 *     encryption does NOT run on this path — the SSE-KMS object
 *     replaces the application-layer DEK. The periodic auditor at
 *     `scripts/audit-bucket-encryption.ts` is the safety net for any
 *     object that lands without either form of encryption.
 *
 * S3 actions used (set the bucket policy accordingly):
 *   - s3:HeadBucket          (health probe)
 *   - s3:GetObject           (reads, presigned GET fallback)
 *   - s3:PutObject           (writes, presigned PUT)
 *   - s3:HeadObject          (sidecar existence check, auditor)
 *   - s3:ListBucket          (auditor)
 *   - s3:DeleteObject        (cleanup of failed multi-step writes)
 *
 * Crash-safety for envelope writes: `putBuffer` PUTs the sidecar FIRST,
 * then the blob, so a crash between the two leaves an orphan sidecar (no
 * readable blob) rather than an unrecoverable ciphertext blob. The
 * streaming `writeUpload` cannot write the sidecar first — GCM only
 * resolves the auth tag at end-of-stream — so it streams the ciphertext to
 * a STAGING key, writes the sidecar to its FINAL key, then materializes the
 * readable blob via server-side CopyObject(staging -> blob) and best-effort
 * deletes staging. On any failure it rolls back staging + blob + sidecar and
 * rethrows. Either way the final (readable) blob never exists until its
 * sidecar is already durable (see inline notes).
 */
export interface S3AdapterConfig {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region?: string;
  /**
   * When true (default), uses path-style addressing (`endpoint/bucket/key`).
   * Required for MinIO and NetApp StorageGRID; AWS S3 supports it for
   * legacy buckets but prefers virtual-hosted style. Override with
   * `S3_FORCE_PATH_STYLE=false` for AWS S3.
   */
  forcePathStyle?: boolean;
  /**
   * Task #130 — browser-upload mode. Defaults to `server_mediated`
   * for backwards compatibility when omitted (dev/CI); production
   * boot guard requires it to be set explicitly via `UPLOAD_MODE`.
   */
  uploadMode?: UploadMode;
  /**
   * Task #130 — KMS key id (or full ARN) baked into presigned PUT
   * URLs when `uploadMode === 'presigned_put_with_sse_kms'`. Must
   * match the key id referenced in the bucket policy template at
   * `deploy/aws/sse-kms-required-bucket-policy.json`.
   */
  sseKmsKeyId?: string;
  /**
   * Task #130 — HMAC signing secret for the server-mediated upload
   * token (`/api/s3-uploads/:token`). Defaults to `SESSION_SECRET`
   * via the factory in `storage-adapter/index.ts`.
   */
  signingSecret?: string;
  /**
   * Task #130 — base URL of the web tier, used to build the
   * server-mediated upload URL. Defaults to `PUBLIC_BASE_URL`.
   */
  publicBaseUrl?: string;
  /** Visible only for tests so they can inject a mocked S3Client. */
  client?: S3Client;
}

const PRESIGN_TTL_SEC = 900;
const TOKEN_TTL_SEC = 900;
const KEY_PREFIX = "uploads/";

function objectIdFromPath(objectPath: string): string | null {
  const m = objectPath.match(/^\/objects\/uploads\/([a-f0-9-]{36})$/);
  return m ? m[1] : null;
}

function blobKey(objectId: string): string {
  return `${KEY_PREFIX}${objectId}`;
}

function sidecarKey(objectId: string): string {
  return `${KEY_PREFIX}${objectId}.env.json`;
}

/**
 * Staging key for the crash-safe streaming write. Ciphertext is streamed
 * here first; the FINAL `blobKey` is only materialized (via CopyObject)
 * AFTER the sidecar is durably written. `objectIdFromPath` only matches
 * the bare `uploads/<uuid>` form, so a leftover `.staging` object can
 * never be resolved and read back as a blob.
 */
function stagingKey(objectId: string): string {
  return `${KEY_PREFIX}${objectId}.staging`;
}

/**
 * Whether an operator has explicitly opted in to reading pre-encryption
 * legacy plaintext blobs (no sidecar) while envelope encryption is on —
 * used only during a backfill window. Absent this opt-in, a sidecar-less
 * blob fails closed rather than being handed back as plaintext.
 */
function legacyPlaintextAllowed(): boolean {
  const v = (process.env.S3_ALLOW_LEGACY_PLAINTEXT ?? "").trim().toLowerCase();
  return v === "true" || v === "1" || v === "yes";
}

function metaKey(objectId: string): string {
  return `${KEY_PREFIX}${objectId}.meta.json`;
}

function isNotFound(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } };
  if (e.name === "NoSuchKey" || e.name === "NotFound") return true;
  if (e.Code === "NoSuchKey" || e.Code === "NotFound") return true;
  return e.$metadata?.httpStatusCode === 404;
}

async function readBodyToBuffer(body: unknown): Promise<Buffer> {
  if (!body) return Buffer.alloc(0);
  // AWS SDK v3 returns a stream-like object; handle both web ReadableStream
  // and Node Readable. transformToByteArray is the documented helper.
  const b = body as { transformToByteArray?: () => Promise<Uint8Array> };
  if (typeof b.transformToByteArray === "function") {
    return Buffer.from(await b.transformToByteArray());
  }
  if (body instanceof Readable) {
    const chunks: Buffer[] = [];
    for await (const chunk of body) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    return Buffer.concat(chunks);
  }
  throw new Error("S3StorageAdapter: unrecognized GetObject body shape");
}

function bodyToReadable(body: unknown): Readable {
  if (body instanceof Readable) return body;
  const b = body as { transformToWebStream?: () => ReadableStream };
  if (typeof b?.transformToWebStream === "function") {
    return Readable.fromWeb(b.transformToWebStream() as never);
  }
  throw new Error("S3StorageAdapter: cannot adapt GetObject body to Readable");
}

export class S3StorageAdapter implements StorageAdapter {
  readonly driver = "s3" as const;
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly uploadMode: UploadMode;
  private readonly sseKmsKeyId: string | null;
  private readonly signingSecret: string;
  private readonly publicBaseUrl: string;

  constructor(cfg: S3AdapterConfig) {
    this.bucket = cfg.bucket;
    this.uploadMode = cfg.uploadMode ?? "server_mediated";
    this.sseKmsKeyId = cfg.sseKmsKeyId ?? null;
    this.signingSecret = cfg.signingSecret ?? "";
    this.publicBaseUrl = (cfg.publicBaseUrl ?? "").replace(/\/$/, "");
    if (this.uploadMode === "presigned_put_with_sse_kms" && !this.sseKmsKeyId) {
      throw new Error(
        "S3StorageAdapter: UPLOAD_MODE=presigned_put_with_sse_kms requires S3_SSE_KMS_KEY_ID",
      );
    }
    if (this.uploadMode === "server_mediated" && !this.signingSecret) {
      // Soft warning rather than throw — ENV signal: the upload route
      // is what catches a misconfigured signer (any token will fail
      // verifyUploadToken()). This keeps unit tests that don't touch
      // the route from needing to wire SESSION_SECRET.
      // eslint-disable-next-line no-console
      console.warn(
        "S3StorageAdapter: UPLOAD_MODE=server_mediated without a signingSecret; tokens will fail HMAC verification.",
      );
    }
    this.client =
      cfg.client ??
      new S3Client({
        endpoint: cfg.endpoint,
        region: cfg.region ?? "us-east-1",
        credentials: {
          accessKeyId: cfg.accessKeyId,
          secretAccessKey: cfg.secretAccessKey,
        },
        forcePathStyle: cfg.forcePathStyle ?? true,
      });
  }

  /** Task #130 — exposed for routes + tests; never call from app code. */
  getUploadMode(): UploadMode {
    return this.uploadMode;
  }

  async ping(): Promise<{ ok: boolean; detail?: string }> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      return { ok: true, detail: `s3://${this.bucket}` };
    } catch (e: unknown) {
      const err = e as { name?: string; $metadata?: { httpStatusCode?: number }; message?: string };
      const status = err.$metadata?.httpStatusCode;
      if (status === 401 || status === 403) {
        return { ok: false, detail: `auth failure (HTTP ${status})` };
      }
      if (status === 404) {
        return { ok: false, detail: `bucket not found: ${this.bucket}` };
      }
      return { ok: false, detail: err.message ?? String(e) };
    }
  }

  // ──────────────────────────────────────────────────────────────────
  // Task #130 — server-mediated upload token (HMAC-signed)
  // Mirrors LocalFilesystemAdapter.signToken / verifyToken; we keep
  // them inlined per-adapter so token verification doesn't need to
  // import a sibling adapter (avoids circular constructor wiring).
  // ──────────────────────────────────────────────────────────────────
  private signUploadToken(payload: { objectId: string; exp: number }): string {
    const data = `${payload.objectId}.${payload.exp}`;
    const sig = createHmac("sha256", this.signingSecret).update(data).digest("hex");
    return Buffer.from(`${data}.${sig}`).toString("base64url");
  }

  verifyUploadToken(token: string): { objectId: string } {
    const decoded = Buffer.from(token, "base64url").toString("utf8");
    const parts = decoded.split(".");
    if (parts.length !== 3) {
      throw new Error("Invalid token format");
    }
    const [objectId, expStr, sig] = parts;
    const exp = parseInt(expStr, 10);
    if (!Number.isFinite(exp) || Date.now() / 1000 > exp) {
      throw new Error("Token expired");
    }
    const expectedSig = createHmac("sha256", this.signingSecret)
      .update(`${objectId}.${expStr}`)
      .digest("hex");
    const a = Buffer.from(sig, "hex");
    const b = Buffer.from(expectedSig, "hex");
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new Error("Invalid token signature");
    }
    if (!/^[a-f0-9-]{36}$/.test(objectId)) {
      throw new Error("Invalid object id");
    }
    return { objectId };
  }

  async getUploadURL(opts?: { contentType?: string }): Promise<UploadURLResult> {
    const objectId = randomUUID();
    if (this.uploadMode === "server_mediated") {
      const exp = Math.floor(Date.now() / 1000) + TOKEN_TTL_SEC;
      const token = this.signUploadToken({ objectId, exp });
      return {
        uploadURL: `${this.publicBaseUrl}/api/s3-uploads/${token}`,
        objectPath: `/objects/uploads/${objectId}`,
      };
    }
    // presigned_put_with_sse_kms
    const cmd = new PutObjectCommand({
      Bucket: this.bucket,
      Key: blobKey(objectId),
      ContentType: opts?.contentType,
      // Including these fields on the PutObjectCommand causes the
      // presigner to add `x-amz-server-side-encryption` and
      // `x-amz-server-side-encryption-aws-kms-key-id` to the signed
      // header set. The browser MUST send them verbatim or the
      // signature verification fails (HTTP 403).
      ServerSideEncryption: "aws:kms",
      SSEKMSKeyId: this.sseKmsKeyId ?? undefined,
    });
    const uploadURL = await getSignedUrl(this.client, cmd, { expiresIn: PRESIGN_TTL_SEC });
    return {
      uploadURL,
      objectPath: `/objects/uploads/${objectId}`,
      requiredHeaders: {
        "x-amz-server-side-encryption": "aws:kms",
        "x-amz-server-side-encryption-aws-kms-key-id": this.sseKmsKeyId!,
      },
    };
  }

  async putBuffer(buffer: Buffer, opts?: { contentType?: string }): Promise<UploadURLResult> {
    const objectId = randomUUID();
    let envelopeMetadata: EnvelopeMetadata | undefined;
    if (envelopeEncryptionEnabled()) {
      const { ciphertext, metadata } = await encryptBuffer(buffer);
      envelopeMetadata = metadata;
      // Sidecar first — see crash-safety note in the class header.
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: sidecarKey(objectId),
          Body: JSON.stringify(metadata),
          ContentType: "application/json",
        }),
      );
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: blobKey(objectId),
          Body: ciphertext,
          ContentType: opts?.contentType ?? "application/octet-stream",
        }),
      );
    } else {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: blobKey(objectId),
          Body: buffer,
          ContentType: opts?.contentType ?? "application/octet-stream",
        }),
      );
    }
    if (opts?.contentType) {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: metaKey(objectId),
          Body: JSON.stringify({ contentType: opts.contentType }),
          ContentType: "application/json",
        }),
      );
    }
    return { uploadURL: "", objectPath: `/objects/uploads/${objectId}`, envelopeMetadata };
  }

  async writeUpload(
    objectId: string,
    source: NodeJS.ReadableStream,
    contentType?: string,
  ): Promise<{ envelopeMetadata?: EnvelopeMetadata }> {
    let envelopeMetadata: EnvelopeMetadata | undefined;
    if (envelopeEncryptionEnabled()) {
      const { transform, metadata: metaPromise } = await createStreamingEncryptor(null);
      const passthrough = new PassThrough();
      const staging = stagingKey(objectId);
      // Crash-safety contract (mirrors the local adapter's
      // sidecar-tmp-before-blob-rename ordering). GCM only resolves the
      // auth tag at end-of-stream, so we cannot write the sidecar before
      // streaming the ciphertext. Instead we stream the ciphertext to a
      // STAGING key, then write the sidecar to its FINAL key, and only
      // THEN promote the staging object to the FINAL blob key via a
      // server-side CopyObject. The final (readable) blob therefore never
      // exists until its sidecar is already durable — closing the window
      // where a SIGKILL leaves a keyless, unrecoverable ciphertext blob
      // that the read path would misinterpret as legacy plaintext.
      const upload = new Upload({
        client: this.client,
        params: {
          Bucket: this.bucket,
          Key: staging,
          Body: passthrough,
          ContentType: contentType ?? "application/octet-stream",
        },
      });
      const pipePromise = pipeline(source, transform, passthrough);
      try {
        // 1. Stream ciphertext to the staging key.
        await Promise.all([pipePromise, upload.done()]);
        envelopeMetadata = await metaPromise;
        // 2. Sidecar (wrapped DEK) to the FINAL key — BEFORE the final blob.
        await this.client.send(
          new PutObjectCommand({
            Bucket: this.bucket,
            Key: sidecarKey(objectId),
            Body: JSON.stringify(envelopeMetadata),
            ContentType: "application/json",
          }),
        );
        // 3. Promote staging → final blob (atomic server-side copy;
        //    default COPY metadata directive preserves the ContentType).
        await this.client.send(
          new CopyObjectCommand({
            Bucket: this.bucket,
            CopySource: encodeURI(`${this.bucket}/${staging}`),
            Key: blobKey(objectId),
          }),
        );
        // 4. Drop the staging copy (best-effort; a leftover is harmless
        //    and never read — objectIdFromPath only matches the bare uuid).
        await this.client
          .send(new DeleteObjectCommand({ Bucket: this.bucket, Key: staging }))
          .catch(() => undefined);
      } catch (err) {
        // Roll back everything this call may have created so a failed
        // upload never leaves a readable-but-keyless final blob (or an
        // orphan sidecar a future same-uuid write could mismatch).
        await Promise.all([
          this.client
            .send(new DeleteObjectCommand({ Bucket: this.bucket, Key: staging }))
            .catch(() => undefined),
          this.client
            .send(new DeleteObjectCommand({ Bucket: this.bucket, Key: blobKey(objectId) }))
            .catch(() => undefined),
          this.client
            .send(new DeleteObjectCommand({ Bucket: this.bucket, Key: sidecarKey(objectId) }))
            .catch(() => undefined),
        ]);
        throw err;
      }
    } else {
      const upload = new Upload({
        client: this.client,
        params: {
          Bucket: this.bucket,
          Key: blobKey(objectId),
          Body: source as Readable,
          ContentType: contentType ?? "application/octet-stream",
        },
      });
      await upload.done();
    }
    if (contentType) {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: metaKey(objectId),
          Body: JSON.stringify({ contentType }),
          ContentType: "application/json",
        }),
      );
    }
    return { envelopeMetadata };
  }

  /**
   * Task #293 — retention purge. Deletes the blob plus every sidecar
   * artifact this adapter can create for it: envelope sidecar
   * (`.env.json`), content-type record (`.meta.json`), and the
   * crash-orphan `.staging` leftover of `writeUpload`. S3 DeleteObject
   * is idempotent (success on a missing key), so "already gone" needs
   * no special-casing; real failures (auth, network, bucket outage)
   * propagate so the caller never falsely records "purged".
   */
  async deleteObject(objectPath: string, opts?: { signal?: AbortSignal }): Promise<void> {
    const objectId = objectIdFromPath(objectPath);
    if (!objectId) return; // legacy /temp/... or /qlik-import/... marker — no managed blob
    const keys = [blobKey(objectId), sidecarKey(objectId), metaKey(objectId), stagingKey(objectId)];
    await Promise.all(
      keys.map((Key) =>
        this.client.send(
          new DeleteObjectCommand({ Bucket: this.bucket, Key }),
          { abortSignal: opts?.signal },
        ),
      ),
    );
  }

  async inspectPurgeObject(objectPath: string): Promise<"present" | "absent" | "unmanaged"> {
    const objectId = objectIdFromPath(objectPath);
    if (!objectId) return "unmanaged";
    const keys = [blobKey(objectId), sidecarKey(objectId), metaKey(objectId), stagingKey(objectId)];
    const results = await Promise.allSettled(
      keys.map((Key) => this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key }))),
    );
    if (results.some((result) => result.status === "fulfilled")) return "present";
    const isNotFound = (error: unknown): boolean => {
      const candidate = error as {
        name?: string;
        Code?: string;
        code?: string;
        $metadata?: { httpStatusCode?: number };
      };
      return candidate?.$metadata?.httpStatusCode === 404
        || candidate?.name === "NotFound"
        || candidate?.name === "NoSuchKey"
        || candidate?.Code === "NoSuchKey"
        || candidate?.code === "NoSuchKey";
    };
    if (results.every((result) =>
      result.status === "rejected" && isNotFound(result.reason))) {
      return "absent";
    }
    // Never classify authorization, transport, or an unknown provider shape
    // as absence.
    throw new Error("Storage inspection unavailable");
  }

  /**
   * Fail-closed guard for a blob that has no envelope sidecar. When
   * envelope encryption is ON, a missing sidecar means we cannot safely
   * return the blob — handing back its bytes would either leak
   * ciphertext as if it were plaintext, or serve a torn write from a
   * crashed upload. We refuse loudly instead. The only escape hatch is
   * the explicit `S3_ALLOW_LEGACY_PLAINTEXT` operator opt-in for a
   * pre-encryption backfill window. When envelope encryption is OFF this
   * is a no-op and reads pass through as legacy plaintext (unchanged).
   */
  private assertReadableWithoutSidecar(objectId: string): void {
    if (envelopeEncryptionEnabled() && !legacyPlaintextAllowed()) {
      throw new Error(
        `S3StorageAdapter: refusing to read object ${objectId} — envelope encryption is enabled ` +
          `but no sidecar was found (fail-closed). If this is a pre-encryption legacy blob, ` +
          `set S3_ALLOW_LEGACY_PLAINTEXT=true for the backfill window.`,
      );
    }
  }

  private async fetchSidecar(objectId: string): Promise<EnvelopeMetadata | null> {
    try {
      const out = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: sidecarKey(objectId) }),
      );
      const buf = await readBodyToBuffer(out.Body);
      const parsed = JSON.parse(buf.toString("utf8"));
      if (!isEnvelopeMetadata(parsed)) {
        throw new Error("envelope sidecar JSON failed shape check");
      }
      return parsed;
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  async readObject(objectPath: string): Promise<Buffer> {
    const objectId = objectIdFromPath(objectPath);
    if (!objectId) throw new ObjectNotFoundError();
    let raw: Buffer;
    try {
      const out = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: blobKey(objectId) }),
      );
      raw = await readBodyToBuffer(out.Body);
    } catch (err) {
      if (isNotFound(err)) throw new ObjectNotFoundError();
      throw err;
    }
    const sidecar = await this.fetchSidecar(objectId);
    if (!sidecar) {
      this.assertReadableWithoutSidecar(objectId);
      return raw;
    }
    return await decryptBuffer(raw, sidecar);
  }

  async readObjectStream(objectPath: string): Promise<Readable> {
    const objectId = objectIdFromPath(objectPath);
    if (!objectId) throw new ObjectNotFoundError();
    let body: Readable;
    try {
      const out = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: blobKey(objectId) }),
      );
      body = bodyToReadable(out.Body);
    } catch (err) {
      if (isNotFound(err)) throw new ObjectNotFoundError();
      throw err;
    }
    const sidecar = await this.fetchSidecar(objectId);
    if (!sidecar) {
      this.assertReadableWithoutSidecar(objectId);
      return body;
    }
    const decryptor = await createStreamingDecryptor(sidecar);
    return body.pipe(decryptor);
  }

  async getEnvelopeMetadata(objectPath: string): Promise<EnvelopeMetadata | null> {
    const objectId = objectIdFromPath(objectPath);
    if (!objectId) return null;
    return await this.fetchSidecar(objectId);
  }

  async serveObject(objectPath: string, res: Response, opts?: ServeOptions): Promise<void> {
    const objectId = objectIdFromPath(objectPath);
    if (!objectId) throw new ObjectNotFoundError();
    let head;
    try {
      head = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: blobKey(objectId) }),
      );
    } catch (err) {
      if (isNotFound(err)) throw new ObjectNotFoundError();
      throw err;
    }
    const sidecar = await this.fetchSidecar(objectId);
    // Fail closed BEFORE writing any headers or streaming bytes.
    if (!sidecar) this.assertReadableWithoutSidecar(objectId);
    const ttl = opts?.cacheTtlSec ?? 3600;
    const contentLength = sidecar ? sidecar.plainSize : head.ContentLength ?? 0;
    res.set({
      // Always octet-stream + force-download — never trust caller-provided
      // content-type for rendering (XSS hardening, mirrors local adapter).
      "Content-Type": "application/octet-stream",
      "Content-Length": String(contentLength),
      "Content-Disposition": `attachment; filename="${objectId}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": `${opts?.isPublic ? "public" : "private"}, max-age=${ttl}`,
    });
    const out = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: blobKey(objectId) }),
    );
    const body = bodyToReadable(out.Body);
    if (!sidecar) {
      await pipeline(body, res);
      return;
    }
    const decryptor = await createStreamingDecryptor(sidecar);
    await pipeline(body, decryptor, res);
  }

  normalizeObjectPath(rawPath: string): string {
    return rawPath;
  }
}
