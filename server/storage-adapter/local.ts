import { createHmac, randomUUID, timingSafeEqual } from "crypto";
import { createReadStream, createWriteStream, promises as fsp } from "fs";
import path from "path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Response } from "express";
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

const TOKEN_TTL_SEC = 900;

export interface LocalAdapterConfig {
  storageDir: string;
  signingSecret: string;
  publicBaseUrl?: string;
}

export class LocalFilesystemAdapter implements StorageAdapter {
  readonly driver = "local" as const;
  private readonly storageDir: string;
  private readonly signingSecret: string;
  private readonly publicBaseUrl: string;

  constructor(cfg: LocalAdapterConfig) {
    this.storageDir = path.resolve(cfg.storageDir);
    this.signingSecret = cfg.signingSecret;
    this.publicBaseUrl = (cfg.publicBaseUrl ?? "").replace(/\/$/, "");
  }

  private uploadsDir(): string {
    return path.join(this.storageDir, "uploads");
  }

  async ping(): Promise<{ ok: boolean; detail?: string }> {
    // Verify the storage dir exists and we can write to it. Use a tiny
    // probe file under uploads/ since that's the path we actually need
    // writable in production.
    try {
      await fsp.mkdir(this.uploadsDir(), { recursive: true });
      // randomUUID() to avoid same-millisecond probe collisions under
      // concurrent LB health checks (architect-flagged in Sprint #13).
      const probe = path.join(this.uploadsDir(), `.health-${randomUUID()}`);
      await fsp.writeFile(probe, "ok");
      await fsp.unlink(probe);
      return { ok: true, detail: this.storageDir };
    } catch (e) {
      return { ok: false, detail: e instanceof Error ? e.message : String(e) };
    }
  }

  private objectFilePath(objectId: string): string {
    if (!/^[a-f0-9-]{36}$/.test(objectId)) {
      throw new ObjectNotFoundError();
    }
    return path.join(this.uploadsDir(), objectId);
  }

  private metaFilePath(objectId: string): string {
    return `${this.objectFilePath(objectId)}.meta.json`;
  }

  private envelopeSidecarPath(objectId: string): string {
    return `${this.objectFilePath(objectId)}.env.json`;
  }

  /**
   * Returns the envelope metadata if a sidecar exists for this object,
   * or null when the blob is stored in the legacy unencrypted layout
   * (pre-Task #73). This dual-mode read keeps existing deployments
   * functional through the backfill window.
   *
   * Crash-recovery: if the final `.env.json` is missing but a
   * `.env.json.tmp` exists, we promote it via atomic rename before
   * reading. This corresponds to a crash between the blob-rename and
   * sidecar-rename steps in `commitEncryptedBlob` / the backfill
   * script. Without this promotion the encrypted blob would look
   * "legacy unencrypted" to the read path and decrypt would never
   * be attempted (the validator-flagged silent-corruption window).
   */
  private async readEnvelopeSidecar(objectId: string): Promise<EnvelopeMetadata | null> {
    const finalPath = this.envelopeSidecarPath(objectId);
    const tmpPath = `${finalPath}.tmp`;
    const tryRead = async (): Promise<EnvelopeMetadata | null> => {
      try {
        const raw = await fsp.readFile(finalPath, "utf8");
        const parsed = JSON.parse(raw);
        if (!isEnvelopeMetadata(parsed)) {
          throw new Error("envelope sidecar JSON failed shape check");
        }
        return parsed;
      } catch (err: unknown) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === "ENOENT") return null;
        throw err;
      }
    };
    const first = await tryRead();
    if (first) return first;
    // Final missing. Try to promote a crash-orphan sidecar.tmp.
    try {
      await fsp.rename(tmpPath, finalPath);
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT") return null; // genuine legacy blob
      throw err;
    }
    return await tryRead();
  }

  /**
   * Atomic-commit helper used by both `putBuffer` and `writeUpload`.
   * Order is intentional and addresses the validator-flagged
   * sidecar-before-blob-rename hazard:
   *
   *   1. caller writes ciphertext to `<blob>.tmp`
   *   2. we write sidecar to `<blob>.env.json.tmp` (NOT final name)
   *   3. atomic rename `<blob>.tmp` → final blob
   *   4. atomic rename `<blob>.env.json.tmp` → `<blob>.env.json`
   *
   * Crashes:
   *   - between (1) and (2): orphan blob.tmp; cleaned by next backfill sweep
   *   - between (2) and (3): orphan blob.tmp + sidecar.tmp; original
   *     (if any, e.g. backfill) is still plaintext → reader unaffected
   *   - between (3) and (4): final blob is ciphertext, sidecar.tmp
   *     exists → reader's `readEnvelopeSidecar` auto-promotes the
   *     sidecar.tmp before treating the blob as legacy
   *
   * The outcome: there is NO crash window in which the reader will
   * silently treat an encrypted blob as plaintext.
   */
  private async commitEncryptedBlob(
    objectId: string,
    writeTmpBlob: (tmpBlobPath: string) => Promise<void>,
    metadataOrFn: EnvelopeMetadata | (() => EnvelopeMetadata),
  ): Promise<void> {
    const finalBlob = this.objectFilePath(objectId);
    const tmpBlob = `${finalBlob}.tmp`;
    const finalSidecar = this.envelopeSidecarPath(objectId);
    const tmpSidecar = `${finalSidecar}.tmp`;
    try {
      await writeTmpBlob(tmpBlob);
      const meta = typeof metadataOrFn === "function" ? metadataOrFn() : metadataOrFn;
      await fsp.writeFile(tmpSidecar, JSON.stringify(meta), "utf8");
      await fsp.rename(tmpBlob, finalBlob);
      await fsp.rename(tmpSidecar, finalSidecar);
    } catch (err) {
      await fsp.rm(tmpBlob, { force: true }).catch(() => undefined);
      await fsp.rm(tmpSidecar, { force: true }).catch(() => undefined);
      throw err;
    }
  }

  private signToken(payload: { objectId: string; exp: number }): string {
    const data = `${payload.objectId}.${payload.exp}`;
    const sig = createHmac("sha256", this.signingSecret).update(data).digest("hex");
    return Buffer.from(`${data}.${sig}`).toString("base64url");
  }

  verifyToken(token: string): { objectId: string } {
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

  async getUploadURL(_opts?: { contentType?: string }): Promise<UploadURLResult> {
    await fsp.mkdir(this.uploadsDir(), { recursive: true });
    const objectId = randomUUID();
    const exp = Math.floor(Date.now() / 1000) + TOKEN_TTL_SEC;
    const token = this.signToken({ objectId, exp });
    const uploadURL = `${this.publicBaseUrl}/api/local-uploads/${token}`;
    return { uploadURL, objectPath: `/objects/uploads/${objectId}` };
  }

  async putBuffer(buffer: Buffer, opts?: { contentType?: string }): Promise<UploadURLResult> {
    await fsp.mkdir(this.uploadsDir(), { recursive: true });
    const objectId = randomUUID();
    let envelopeMetadata: EnvelopeMetadata | undefined;
    if (envelopeEncryptionEnabled()) {
      const { ciphertext, metadata } = await encryptBuffer(buffer);
      envelopeMetadata = metadata;
      await this.commitEncryptedBlob(objectId, async (tmpPath) => {
        await fsp.writeFile(tmpPath, ciphertext);
      }, metadata);
    } else {
      await fsp.writeFile(this.objectFilePath(objectId), buffer);
    }
    if (opts?.contentType) {
      await fsp.writeFile(this.metaFilePath(objectId), JSON.stringify({ contentType: opts.contentType }), "utf8");
    }
    return { uploadURL: "", objectPath: `/objects/uploads/${objectId}`, envelopeMetadata };
  }

  async readObject(objectPath: string): Promise<Buffer> {
    const match = objectPath.match(/^\/objects\/uploads\/([a-f0-9-]{36})$/);
    if (!match) throw new ObjectNotFoundError();
    const objectId = match[1];
    let raw: Buffer;
    try {
      raw = await fsp.readFile(this.objectFilePath(objectId));
    } catch {
      throw new ObjectNotFoundError();
    }
    const sidecar = await this.readEnvelopeSidecar(objectId);
    if (!sidecar) return raw; // legacy unencrypted blob
    return await decryptBuffer(raw, sidecar);
  }

  async writeUpload(
    objectId: string,
    source: NodeJS.ReadableStream,
    contentType?: string,
  ): Promise<{ envelopeMetadata?: EnvelopeMetadata }> {
    await fsp.mkdir(this.uploadsDir(), { recursive: true });
    const dest = this.objectFilePath(objectId);
    let envelopeMetadata: EnvelopeMetadata | undefined;
    if (envelopeEncryptionEnabled()) {
      const { transform, metadata: metaPromise } = await createStreamingEncryptor(null);
      let metadata!: EnvelopeMetadata;
      await this.commitEncryptedBlob(objectId, async (tmpPath) => {
        await pipeline(source, transform, createWriteStream(tmpPath));
        metadata = await metaPromise;
      }, () => metadata);
      envelopeMetadata = metadata;
    } else {
      await new Promise<void>((resolve, reject) => {
        const out = createWriteStream(dest);
        source.on("error", reject);
        out.on("error", reject);
        out.on("finish", () => resolve());
        source.pipe(out);
      });
    }
    if (contentType) {
      await fsp.writeFile(this.metaFilePath(objectId), JSON.stringify({ contentType }), "utf8");
    }
    return { envelopeMetadata };
  }

  /**
   * Streaming plaintext read. Encrypted blobs are decrypted via an
   * incremental Transform: ciphertext is consumed from
   * `createReadStream()` in 64 KB chunks (NOT buffered whole-file in
   * memory), fed through the AES-GCM decipher in
   * `decipher.update()` calls, and the resulting plaintext is
   * collected and only emitted in `flush()` once `decipher.final()`
   * has verified the auth tag. This preserves the integrity
   * guarantee (no unauthenticated bytes downstream) while removing
   * the previous "load entire ciphertext into memory" hop. True
   * byte-streaming would require a chunked-AEAD on-disk format —
   * deferred per `docs/encryption.md`.
   *
   * For legacy unencrypted blobs we hand back a real
   * `createReadStream` so the worker / download path doesn't pay
   * the buffer cost.
   */
  async readObjectStream(objectPath: string): Promise<Readable> {
    const match = objectPath.match(/^\/objects\/uploads\/([a-f0-9-]{36})$/);
    if (!match) throw new ObjectNotFoundError();
    const objectId = match[1];
    const filePath = this.objectFilePath(objectId);
    try {
      await fsp.stat(filePath);
    } catch {
      throw new ObjectNotFoundError();
    }
    const sidecar = await this.readEnvelopeSidecar(objectId);
    if (!sidecar) {
      return createReadStream(filePath);
    }
    const decryptor = await createStreamingDecryptor(sidecar);
    return createReadStream(filePath).pipe(decryptor);
  }

  /**
   * Fetch the envelope sidecar metadata for an object. Returns null
   * for legacy unencrypted blobs so callers can branch on "DB
   * envelope columns should be NULL" without a sentinel exception.
   */
  async getEnvelopeMetadata(objectPath: string): Promise<EnvelopeMetadata | null> {
    const match = objectPath.match(/^\/objects\/uploads\/([a-f0-9-]{36})$/);
    if (!match) return null;
    return await this.readEnvelopeSidecar(match[1]);
  }

  async serveObject(objectPath: string, res: Response, opts?: ServeOptions): Promise<void> {
    const match = objectPath.match(/^\/objects\/uploads\/([a-f0-9-]{36})$/);
    if (!match) {
      throw new ObjectNotFoundError();
    }
    const objectId = match[1];
    const filePath = this.objectFilePath(objectId);
    let stat;
    try {
      stat = await fsp.stat(filePath);
    } catch {
      throw new ObjectNotFoundError();
    }

    const sidecar = await this.readEnvelopeSidecar(objectId);
    // Always serve as octet-stream + force download. We never trust the
    // caller-provided content-type for rendering — that would let a user
    // upload HTML/SVG/JS and have it executed in the app origin (XSS).
    const contentType = "application/octet-stream";
    const ttl = opts?.cacheTtlSec ?? 3600;
    // Encrypted blobs have a known plaintext length in the sidecar; on
    // disk they are larger by IV+TAG (28 bytes). Use the plaintext
    // size on the wire so clients see the real file length.
    const contentLength = sidecar ? sidecar.plainSize : stat.size;
    res.set({
      "Content-Type": contentType,
      "Content-Length": String(contentLength),
      "Content-Disposition": `attachment; filename="${objectId}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": `${opts?.isPublic ? "public" : "private"}, max-age=${ttl}`,
    });

    if (!sidecar) {
      // Legacy unencrypted path — direct stream as before.
      await new Promise<void>((resolve, reject) => {
        const stream = createReadStream(filePath);
        stream.on("error", reject);
        stream.on("end", () => resolve());
        stream.pipe(res);
      });
      return;
    }

    // Encrypted path. We use an incremental decryptor so the
    // ciphertext is consumed from disk in 64 KB chunks rather than
    // buffered whole-file. The decryptor still has to materialize
    // the verified plaintext in memory before pushing it (AES-GCM
    // integrity requirement: no plaintext byte may be emitted
    // before the auth tag verifies); the 500 MB upload cap bounds
    // that buffered footprint. True byte-streaming would require a
    // chunked-AEAD on-disk format — deferred per docs/encryption.md.
    const decryptor = await createStreamingDecryptor(sidecar);
    await pipeline(createReadStream(filePath), decryptor, res);
  }

  /**
   * Task #293 — retention purge. Removes the blob plus every sidecar
   * artifact this adapter can create for it: `.meta.json`,
   * `.env.json`, and the crash-orphan `.tmp` / `.env.json.tmp`
   * leftovers of `commitEncryptedBlob`. Missing files are fine
   * (idempotent); non-object paths are a silent no-op; any other
   * fs error propagates so the caller never falsely records "purged".
   */
  async deleteObject(objectPath: string, opts?: { signal?: AbortSignal }): Promise<void> {
    const match = objectPath.match(/^\/objects\/uploads\/([a-f0-9-]{36})$/);
    if (!match) return; // legacy /temp/... or /qlik-import/... marker — no managed blob
    const objectId = match[1];
    const blob = this.objectFilePath(objectId);
    const targets = [
      blob,
      `${blob}.tmp`,
      this.metaFilePath(objectId),
      this.envelopeSidecarPath(objectId),
      `${this.envelopeSidecarPath(objectId)}.tmp`,
    ];
    // fsp.rm(force: true) is ENOENT-tolerant but still rejects on real
    // failures (EACCES, EIO, ...), which is exactly the contract.
    for (const target of targets) {
      if (opts?.signal?.aborted) {
        throw Object.assign(new Error("Operation aborted"), { name: "AbortError" });
      }
      await fsp.rm(target, { force: true });
    }
  }

  async inspectPurgeObject(objectPath: string): Promise<"present" | "absent" | "unmanaged"> {
    const match = objectPath.match(/^\/objects\/uploads\/([a-f0-9-]{36})$/);
    if (!match) return "unmanaged";
    const objectId = match[1];
    const blob = this.objectFilePath(objectId);
    const targets = [
      blob,
      `${blob}.tmp`,
      this.metaFilePath(objectId),
      this.envelopeSidecarPath(objectId),
      `${this.envelopeSidecarPath(objectId)}.tmp`,
    ];
    let present = false;
    for (const target of targets) {
      try {
        await fsp.access(target);
        present = true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    return present ? "present" : "absent";
  }

  normalizeObjectPath(rawPath: string): string {
    if (rawPath.startsWith("/objects/")) return rawPath;
    const tokenMatch = rawPath.match(/\/api\/local-uploads\/([^/?#]+)/);
    if (tokenMatch) {
      try {
        const { objectId } = this.verifyToken(tokenMatch[1]);
        return `/objects/uploads/${objectId}`;
      } catch {
        return rawPath;
      }
    }
    return rawPath;
  }
}
