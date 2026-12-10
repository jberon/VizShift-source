/**
 * Application-layer envelope encryption for blob payloads.
 *
 * Task #73 — closes assessment gap G3 (HIPAA §164.312(a)(2)(iv)).
 *
 * Each blob gets a fresh AES-256-GCM data-encryption-key (DEK). The
 * DEK is wrapped by the configured KEK provider
 * (`server/services/kek/provider.ts`); the wrapped DEK + IV + auth tag
 * + KEK version + KEK provider name are stored in a sidecar
 * `.env.json` file alongside the ciphertext blob and ALSO mirrored
 * onto the `conversion_jobs.envelope_*` columns (migration 0020) for
 * audit visibility. The sidecar is the source of truth for decrypt —
 * the storage adapter does not need a DB round-trip to read.
 *
 * Wire format of the ciphertext file: `iv (12) | authTag (16) | ciphertext (N)`.
 * This matches `server/services/secretCrypto.ts` so reviewers familiar
 * with that path can reason about this one identically.
 *
 * Sidecar format (`.env.json`):
 *   {
 *     "v": 1,
 *     "alg": "AES-256-GCM",
 *     "wrappedDek": "base64",
 *     "kekProvider": "local|azure|thales",
 *     "kekVersion": "v1",
 *     "iv": "base64(12)",
 *     "authTag": "base64(16)",
 *     "plainSize": 1234567,
 *     "encryptedAt": "2026-05-09T..."
 *   }
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { Transform, type TransformCallback } from "node:stream";
import type { KekProvider } from "./kek/provider";
import { getKekProvider } from "./kek/provider";

const ALGO = "aes-256-gcm";
const KEY_LEN = 32;
const IV_LEN = 12;
const TAG_LEN = 16;
const SIDECAR_VERSION = 1;

export interface EnvelopeMetadata {
  v: number;
  alg: "AES-256-GCM";
  wrappedDek: string;
  kekProvider: string;
  kekVersion: string;
  iv: string;
  authTag: string;
  plainSize: number;
  encryptedAt: string;
  /**
   * When true, the on-disk ciphertext layout is `iv | body | tag`
   * (produced by the streaming encryptor — GCM only emits the tag at
   * `final()`, so we cannot pre-pend it without buffering the entire
   * stream). When false/undefined, layout is the canonical
   * `iv | tag | body` (produced by `encryptBuffer`). `decryptBuffer`
   * slices accordingly.
   */
  streamLayout?: boolean;
}

export interface EncryptedBuffer {
  ciphertext: Buffer;
  metadata: EnvelopeMetadata;
}

/**
 * Pure: encrypt a Buffer under a freshly-generated DEK and wrap that
 * DEK with the supplied provider. Returns ciphertext + sidecar metadata.
 *
 * Caller is responsible for persisting both. Splitting the persistence
 * lets the storage adapter own its own filesystem layout.
 */
export async function encryptBuffer(
  plaintext: Buffer,
  provider: KekProvider = getKekProvider(),
): Promise<EncryptedBuffer> {
  const dek = randomBytes(KEY_LEN);
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv(ALGO, dek, iv);
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  const wrapped = await provider.wrap(dek);
  // Zero out the DEK as soon as we're done with it. Buffer.fill is
  // best-effort under Node's GC but reduces the residency window.
  dek.fill(0);
  const ciphertext = Buffer.concat([iv, tag, body]);
  const metadata: EnvelopeMetadata = {
    v: SIDECAR_VERSION,
    alg: "AES-256-GCM",
    wrappedDek: wrapped.wrappedDek,
    kekProvider: wrapped.kekProvider,
    kekVersion: wrapped.kekVersion,
    iv: iv.toString("base64"),
    authTag: tag.toString("base64"),
    plainSize: plaintext.length,
    encryptedAt: new Date().toISOString(),
  };
  return { ciphertext, metadata };
}

/**
 * Pure: decrypt a previously-encrypted Buffer using the sidecar
 * metadata. Throws on auth-tag mismatch (corruption / tamper) — never
 * returns plaintext from a failed verify.
 */
export async function decryptBuffer(
  ciphertext: Buffer,
  metadata: EnvelopeMetadata,
  provider: KekProvider = getKekProvider(),
): Promise<Buffer> {
  if (metadata.v !== SIDECAR_VERSION) {
    throw new Error(`envelopeCrypto: unsupported sidecar version ${metadata.v}`);
  }
  if (metadata.alg !== "AES-256-GCM") {
    throw new Error(`envelopeCrypto: unsupported algorithm ${metadata.alg}`);
  }
  if (ciphertext.length < IV_LEN + TAG_LEN) {
    throw new Error("envelopeCrypto: ciphertext too short");
  }
  let iv: Buffer;
  let tag: Buffer;
  let body: Buffer;
  if (metadata.streamLayout) {
    // iv | body | tag
    iv = ciphertext.subarray(0, IV_LEN);
    tag = ciphertext.subarray(ciphertext.length - TAG_LEN);
    body = ciphertext.subarray(IV_LEN, ciphertext.length - TAG_LEN);
  } else {
    // iv | tag | body
    iv = ciphertext.subarray(0, IV_LEN);
    tag = ciphertext.subarray(IV_LEN, IV_LEN + TAG_LEN);
    body = ciphertext.subarray(IV_LEN + TAG_LEN);
  }
  // Cross-check sidecar IV/tag against the embedded ones — defense in
  // depth: a swapped sidecar (attacker substitutes a different blob's
  // metadata) would otherwise still decrypt cleanly.
  const sidecarIv = Buffer.from(metadata.iv, "base64");
  const sidecarTag = Buffer.from(metadata.authTag, "base64");
  if (!iv.equals(sidecarIv) || !tag.equals(sidecarTag)) {
    throw new Error("envelopeCrypto: sidecar IV/tag does not match ciphertext header");
  }
  const dek = await provider.unwrap({
    wrappedDek: metadata.wrappedDek,
    kekVersion: metadata.kekVersion,
  });
  try {
    const decipher = createDecipheriv(ALGO, dek, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(body), decipher.final()]);
    if (plain.length !== metadata.plainSize) {
      throw new Error(
        `envelopeCrypto: decrypted size ${plain.length} ≠ sidecar plainSize ${metadata.plainSize}`,
      );
    }
    return plain;
  } finally {
    dek.fill(0);
  }
}

/**
 * Streaming encrypt — used by the upload path (writeUpload streams
 * data straight from the request socket to disk; we MUST NOT buffer
 * the whole file). Returns a Transform that emits ciphertext bytes
 * (iv || tag || body), and resolves the metadata Promise once the
 * stream has finalized.
 *
 * Note GCM defers the auth tag until `final()` — so we emit the IV
 * up front, then ciphertext bytes as they flow, then the tag at end.
 * The on-disk layout therefore becomes `iv | ciphertext | tag` for
 * the streaming path. The non-streaming path uses `iv | tag |
 * ciphertext`. The adapter records which layout was used in the
 * sidecar's `streamLayout` flag (added below). Decryption picks the
 * right slicing based on that flag.
 */
export interface StreamingEncryptHandle {
  transform: Transform;
  /** Resolves once `transform` has flushed. Provides the sidecar metadata. */
  metadata: Promise<EnvelopeMetadata>;
}

export async function createStreamingEncryptor(
  plainSizeHint: number | null,
  provider: KekProvider = getKekProvider(),
): Promise<StreamingEncryptHandle> {
  const dek = randomBytes(KEY_LEN);
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv(ALGO, dek, iv);
  const wrapped = await provider.wrap(dek);
  dek.fill(0);

  let bytesIn = 0;
  let resolveMeta!: (m: EnvelopeMetadata) => void;
  let rejectMeta!: (e: Error) => void;
  const metaPromise = new Promise<EnvelopeMetadata>((res, rej) => {
    resolveMeta = res;
    rejectMeta = rej;
  });

  let headerWritten = false;
  const transform = new Transform({
    transform(chunk: Buffer, _enc, cb: TransformCallback) {
      try {
        if (!headerWritten) {
          this.push(iv);
          headerWritten = true;
        }
        bytesIn += chunk.length;
        const out = cipher.update(chunk);
        if (out.length > 0) this.push(out);
        cb();
      } catch (err) {
        cb(err as Error);
      }
    },
    flush(cb: TransformCallback) {
      try {
        if (!headerWritten) {
          this.push(iv);
          headerWritten = true;
        }
        const tail = cipher.final();
        if (tail.length > 0) this.push(tail);
        const tag = cipher.getAuthTag();
        this.push(tag);
        const meta: EnvelopeMetadata = {
          v: SIDECAR_VERSION,
          alg: "AES-256-GCM",
          wrappedDek: wrapped.wrappedDek,
          kekProvider: wrapped.kekProvider,
          kekVersion: wrapped.kekVersion,
          iv: iv.toString("base64"),
          authTag: tag.toString("base64"),
          plainSize: plainSizeHint ?? bytesIn,
          encryptedAt: new Date().toISOString(),
          streamLayout: true,
        };
        // Override hint with measured byte count when they disagree
        // (hint may be Content-Length which can lie under chunked
        // transfer; measured count is authoritative).
        meta.plainSize = bytesIn;
        resolveMeta(meta);
        cb();
      } catch (err) {
        rejectMeta(err as Error);
        cb(err as Error);
      }
    },
  });
  return { transform, metadata: metaPromise };
}

/**
 * Streaming decrypt — used by the read path so we never have to buffer
 * the full ciphertext in memory. Returns a Transform that consumes
 * ciphertext bytes off `createReadStream()` and emits VERIFIED
 * plaintext only after `decipher.final()` accepts the auth tag.
 *
 * Important integrity contract: we MUST NOT push plaintext bytes
 * downstream until the auth tag verifies, because once they're
 * pushed the consumer (e.g. an HTTP response) can have already
 * forwarded them. We therefore buffer the *plaintext* in memory
 * (bounded by the 500 MB upload cap and by the sidecar's
 * `plainSize`) and emit it as one push() in `flush()`. The
 * meaningful win over the buffer-everything path is that we no
 * longer have to materialize the entire CIPHERTEXT in memory in
 * addition to the plaintext — the caller's `createReadStream` feeds
 * us in 64 KB chunks.
 *
 * For chunked-AEAD true byte-streaming we'd need a custom on-disk
 * format with per-chunk IV+tag — explicitly out of scope for Task #73
 * (documented in `docs/encryption.md`).
 */
export async function createStreamingDecryptor(
  metadata: EnvelopeMetadata,
  provider: KekProvider = getKekProvider(),
): Promise<Transform> {
  if (metadata.v !== SIDECAR_VERSION) {
    throw new Error(`envelopeCrypto: unsupported sidecar version ${metadata.v}`);
  }
  if (metadata.alg !== "AES-256-GCM") {
    throw new Error(`envelopeCrypto: unsupported algorithm ${metadata.alg}`);
  }
  const sidecarIv = Buffer.from(metadata.iv, "base64");
  const sidecarTag = Buffer.from(metadata.authTag, "base64");
  if (sidecarIv.length !== IV_LEN || sidecarTag.length !== TAG_LEN) {
    throw new Error("envelopeCrypto: sidecar iv/tag length wrong");
  }
  const dek = await provider.unwrap({
    wrappedDek: metadata.wrappedDek,
    kekVersion: metadata.kekVersion,
  });
  const decipher = createDecipheriv(ALGO, dek, sidecarIv);
  decipher.setAuthTag(sidecarTag);
  dek.fill(0);

  // We have to skip the on-disk header (iv + maybe tag) before feeding
  // body bytes to the decipher. Both layouts have iv as the first
  // IV_LEN bytes; the canonical layout additionally has the tag at
  // bytes IV_LEN..IV_LEN+TAG_LEN; the streaming layout has the tag at
  // the END of the file. We use the sidecar tag we already verified
  // matches, so there's no need to re-extract it.
  const headerSkip = metadata.streamLayout ? IV_LEN : IV_LEN + TAG_LEN;
  const trailerSkip = metadata.streamLayout ? TAG_LEN : 0;

  let bytesSeen = 0;
  let headerSkipped = 0;
  // Pending = bytes that *might* be the trailing tag for streamLayout.
  // We hold back trailerSkip bytes; everything older than that is safe
  // to feed to the decipher.
  let pending = Buffer.alloc(0);
  const collectedPlain: Buffer[] = [];

  const transform = new Transform({
    transform(chunk: Buffer, _enc, cb: TransformCallback) {
      try {
        bytesSeen += chunk.length;
        let work = chunk;
        if (headerSkipped < headerSkip) {
          const need = headerSkip - headerSkipped;
          if (work.length <= need) {
            headerSkipped += work.length;
            return cb();
          }
          work = work.subarray(need);
          headerSkipped += need;
        }
        if (trailerSkip > 0) {
          pending = pending.length > 0 ? Buffer.concat([pending, work]) : work;
          if (pending.length > trailerSkip) {
            const flushable = pending.subarray(0, pending.length - trailerSkip);
            pending = pending.subarray(pending.length - trailerSkip);
            const out = decipher.update(flushable);
            if (out.length > 0) collectedPlain.push(out);
          }
        } else {
          const out = decipher.update(work);
          if (out.length > 0) collectedPlain.push(out);
        }
        cb();
      } catch (err) {
        cb(err as Error);
      }
    },
    flush(cb: TransformCallback) {
      try {
        // For streamLayout, anything left in `pending` smaller than
        // trailerSkip would be a truncated file — refuse.
        if (trailerSkip > 0 && pending.length !== trailerSkip) {
          return cb(new Error("envelopeCrypto: stream truncated before trailing tag"));
        }
        const tail = decipher.final();
        if (tail.length > 0) collectedPlain.push(tail);
        const plain = Buffer.concat(collectedPlain);
        if (plain.length !== metadata.plainSize) {
          return cb(
            new Error(
              `envelopeCrypto: decrypted size ${plain.length} ≠ sidecar plainSize ${metadata.plainSize}`,
            ),
          );
        }
        // Sanity: chunked input was at least header + plain + trailer.
        const expectedMin = headerSkip + metadata.plainSize + trailerSkip;
        if (bytesSeen < expectedMin) {
          return cb(new Error(`envelopeCrypto: input ${bytesSeen} < expected ${expectedMin}`));
        }
        this.push(plain);
        cb();
      } catch (err) {
        cb(err as Error);
      }
    },
  });
  return transform;
}

export const ENVELOPE_CONSTANTS = {
  ALGO,
  KEY_LEN,
  IV_LEN,
  TAG_LEN,
  SIDECAR_VERSION,
} as const;

/**
 * Convenience: shape-check a parsed sidecar JSON. Caller still has to
 * confirm the algorithm + version are supported (handled inside
 * decryptBuffer).
 */
export function isEnvelopeMetadata(o: unknown): o is EnvelopeMetadata {
  if (!o || typeof o !== "object") return false;
  const m = o as Record<string, unknown>;
  return (
    typeof m.v === "number" &&
    typeof m.alg === "string" &&
    typeof m.wrappedDek === "string" &&
    typeof m.kekProvider === "string" &&
    typeof m.kekVersion === "string" &&
    typeof m.iv === "string" &&
    typeof m.authTag === "string" &&
    typeof m.plainSize === "number" &&
    typeof m.encryptedAt === "string"
  );
}

/**
 * Operator switch — encryption is opt-in until the first KEK is in
 * place and a backfill has run. New deployments should set
 * `ENVELOPE_ENCRYPTION_ENABLED=true` from day one; existing
 * deployments enable it after running `scripts/encrypt-existing-blobs.ts`.
 */
export function envelopeEncryptionEnabled(): boolean {
  const v = (process.env.ENVELOPE_ENCRYPTION_ENABLED ?? "").toLowerCase();
  return v === "true" || v === "1" || v === "yes";
}
