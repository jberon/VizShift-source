import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { Readable, Writable } from "node:stream";
import { mockClient } from "aws-sdk-client-mock";
import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  CopyObjectCommand,
  DeleteObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
} from "@aws-sdk/client-s3";
import { sdkStreamMixin } from "@smithy/util-stream";
import { S3StorageAdapter } from "./s3";
import { ObjectNotFoundError } from "./types";

const BUCKET = "vizshift-test";

function makeAdapter(): { adapter: S3StorageAdapter; mock: ReturnType<typeof mockClient> } {
  const client = new S3Client({
    endpoint: "https://minio.example.com",
    region: "us-east-1",
    credentials: { accessKeyId: "AKIA", secretAccessKey: "secret" },
    forcePathStyle: true,
  });
  const mock = mockClient(client);
  const adapter = new S3StorageAdapter({
    endpoint: "https://minio.example.com",
    bucket: BUCKET,
    accessKeyId: "AKIA",
    secretAccessKey: "secret",
    region: "us-east-1",
    client,
  });
  return { adapter, mock };
}

function streamBody(buf: Buffer) {
  return sdkStreamMixin(Readable.from(buf));
}

// Task #130 — presigned-with-SSE-KMS adapter helper.
function makePresignedKmsAdapter(): {
  adapter: S3StorageAdapter;
  mock: ReturnType<typeof mockClient>;
} {
  const client = new S3Client({
    endpoint: "https://minio.example.com",
    region: "us-east-1",
    credentials: { accessKeyId: "AKIA", secretAccessKey: "secret" },
    forcePathStyle: true,
  });
  const mock = mockClient(client);
  const adapter = new S3StorageAdapter({
    endpoint: "https://minio.example.com",
    bucket: BUCKET,
    accessKeyId: "AKIA",
    secretAccessKey: "secret",
    region: "us-east-1",
    uploadMode: "presigned_put_with_sse_kms",
    sseKmsKeyId: "arn:aws:kms:us-east-1:123:key/test-key",
    client,
  });
  return { adapter, mock };
}

// Task #130 — server-mediated adapter helper.
function makeServerMediatedAdapter(): {
  adapter: S3StorageAdapter;
  mock: ReturnType<typeof mockClient>;
} {
  const client = new S3Client({
    endpoint: "https://minio.example.com",
    region: "us-east-1",
    credentials: { accessKeyId: "AKIA", secretAccessKey: "secret" },
    forcePathStyle: true,
  });
  const mock = mockClient(client);
  const adapter = new S3StorageAdapter({
    endpoint: "https://minio.example.com",
    bucket: BUCKET,
    accessKeyId: "AKIA",
    secretAccessKey: "secret",
    region: "us-east-1",
    uploadMode: "server_mediated",
    signingSecret: "test-signing-secret-test-signing-secret",
    publicBaseUrl: "https://vizshift.example.com",
    client,
  });
  return { adapter, mock };
}

describe("S3StorageAdapter", () => {
  let prevEnvelope: string | undefined;
  beforeEach(() => {
    prevEnvelope = process.env.ENVELOPE_ENCRYPTION_ENABLED;
    delete process.env.ENVELOPE_ENCRYPTION_ENABLED;
  });
  afterEach(() => {
    if (prevEnvelope === undefined) delete process.env.ENVELOPE_ENCRYPTION_ENABLED;
    else process.env.ENVELOPE_ENCRYPTION_ENABLED = prevEnvelope;
  });

  it("constructor no longer throws", () => {
    expect(
      () =>
        new S3StorageAdapter({
          endpoint: "https://minio.example.com",
          bucket: BUCKET,
          accessKeyId: "AKIA",
          secretAccessKey: "secret",
        }),
    ).not.toThrow();
  });

  it("ping returns ok when HeadBucket succeeds", async () => {
    const { adapter, mock } = makeAdapter();
    mock.on(HeadBucketCommand).resolves({});
    const r = await adapter.ping();
    expect(r.ok).toBe(true);
    expect(r.detail).toContain(BUCKET);
  });

  it("ping classifies auth failures as not-ok with HTTP 403", async () => {
    const { adapter, mock } = makeAdapter();
    mock.on(HeadBucketCommand).rejects(
      Object.assign(new Error("forbidden"), { $metadata: { httpStatusCode: 403 } }),
    );
    const r = await adapter.ping();
    expect(r.ok).toBe(false);
    expect(r.detail).toMatch(/auth failure/i);
  });

  it("ping classifies missing buckets distinctly", async () => {
    const { adapter, mock } = makeAdapter();
    mock.on(HeadBucketCommand).rejects(
      Object.assign(new Error("nope"), { $metadata: { httpStatusCode: 404 } }),
    );
    const r = await adapter.ping();
    expect(r.ok).toBe(false);
    expect(r.detail).toMatch(/bucket not found/i);
  });

  it("ping returns not-ok on transport errors with the message", async () => {
    const { adapter, mock } = makeAdapter();
    mock.on(HeadBucketCommand).rejects(new Error("ECONNREFUSED"));
    const r = await adapter.ping();
    expect(r.ok).toBe(false);
    expect(r.detail).toContain("ECONNREFUSED");
  });

  it("getUploadURL issues a 15-minute presigned PUT and a /objects/... path (presigned-with-SSE-KMS mode)", async () => {
    // Task #130: default UPLOAD_MODE is now `server_mediated` (HMAC-token URL).
    // This assertion specifically tests the `presigned_put_with_sse_kms` mode,
    // which is the only mode that produces a real S3-presigned URL.
    const { adapter } = makePresignedKmsAdapter();
    const result = await adapter.getUploadURL({ contentType: "application/octet-stream" });
    expect(result.objectPath).toMatch(/^\/objects\/uploads\/[a-f0-9-]{36}$/);
    expect(result.uploadURL).toContain("https://minio.example.com");
    expect(result.uploadURL).toContain("X-Amz-Expires=900");
  });

  it("putBuffer uploads to uploads/<uuid> and returns the canonical path", async () => {
    const { adapter, mock } = makeAdapter();
    mock.on(PutObjectCommand).resolves({});
    const result = await adapter.putBuffer(Buffer.from("hello world"));
    expect(result.objectPath).toMatch(/^\/objects\/uploads\/[a-f0-9-]{36}$/);
    expect(result.uploadURL).toBe("");
    const calls = mock.commandCalls(PutObjectCommand);
    expect(calls).toHaveLength(1);
    expect(calls[0].args[0].input.Bucket).toBe(BUCKET);
    expect(calls[0].args[0].input.Key).toMatch(/^uploads\/[a-f0-9-]{36}$/);
    expect(calls[0].args[0].input.Body).toEqual(Buffer.from("hello world"));
  });

  it("putBuffer with contentType also writes the .meta.json sidecar", async () => {
    const { adapter, mock } = makeAdapter();
    mock.on(PutObjectCommand).resolves({});
    await adapter.putBuffer(Buffer.from("x"), { contentType: "application/x-qvf" });
    const keys = mock.commandCalls(PutObjectCommand).map((c) => c.args[0].input.Key);
    expect(keys.some((k) => /\.meta\.json$/.test(k!))).toBe(true);
  });

  it("readObject round-trips a putBuffer-written blob via the mocked store", async () => {
    const { adapter, mock } = makeAdapter();
    const stored = new Map<string, Buffer>();
    mock.on(PutObjectCommand).callsFake((input: { Key: string; Body: Buffer | string }) => {
      stored.set(input.Key, Buffer.isBuffer(input.Body) ? input.Body : Buffer.from(input.Body));
      return {};
    });
    mock.on(GetObjectCommand).callsFake((input: { Key: string }) => {
      const buf = stored.get(input.Key);
      if (!buf) {
        const err = Object.assign(new Error("NoSuchKey"), {
          name: "NoSuchKey",
          $metadata: { httpStatusCode: 404 },
        });
        throw err;
      }
      return { Body: streamBody(buf) };
    });
    const { objectPath } = await adapter.putBuffer(Buffer.from("round-trip-bytes"));
    const read = await adapter.readObject(objectPath);
    expect(read.toString()).toBe("round-trip-bytes");
  });

  it("readObject throws ObjectNotFoundError on malformed paths", async () => {
    const { adapter } = makeAdapter();
    await expect(adapter.readObject("/objects/something-else")).rejects.toBeInstanceOf(
      ObjectNotFoundError,
    );
  });

  it("readObject maps S3 NoSuchKey to ObjectNotFoundError", async () => {
    const { adapter, mock } = makeAdapter();
    mock.on(GetObjectCommand).rejects(
      Object.assign(new Error("nope"), { name: "NoSuchKey", $metadata: { httpStatusCode: 404 } }),
    );
    await expect(
      adapter.readObject("/objects/uploads/00000000-0000-0000-0000-000000000000"),
    ).rejects.toBeInstanceOf(ObjectNotFoundError);
  });

  it("readObjectStream returns a Readable that emits the blob bytes", async () => {
    const { adapter, mock } = makeAdapter();
    mock.on(GetObjectCommand).callsFake((input: { Key: string }) => {
      if (input.Key.endsWith(".env.json")) {
        throw Object.assign(new Error("nope"), {
          name: "NoSuchKey",
          $metadata: { httpStatusCode: 404 },
        });
      }
      return { Body: streamBody(Buffer.from("stream-bytes")) };
    });
    const stream = await adapter.readObjectStream(
      "/objects/uploads/00000000-0000-0000-0000-000000000001",
    );
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe("stream-bytes");
  });

  it("envelope-encrypted putBuffer round-trips through readObject (decrypt path)", async () => {
    process.env.ENVELOPE_ENCRYPTION_ENABLED = "true";
    const { adapter, mock } = makeAdapter();
    const stored = new Map<string, Buffer>();
    mock.on(PutObjectCommand).callsFake((input: { Key: string; Body: Buffer | string }) => {
      stored.set(input.Key, Buffer.isBuffer(input.Body) ? input.Body : Buffer.from(input.Body));
      return {};
    });
    mock.on(GetObjectCommand).callsFake((input: { Key: string }) => {
      const buf = stored.get(input.Key);
      if (!buf) {
        throw Object.assign(new Error("NoSuchKey"), {
          name: "NoSuchKey",
          $metadata: { httpStatusCode: 404 },
        });
      }
      return { Body: streamBody(buf) };
    });
    const plain = Buffer.from("phi-payload-must-decrypt");
    const { objectPath, envelopeMetadata } = await adapter.putBuffer(plain);
    expect(envelopeMetadata).toBeDefined();
    expect(envelopeMetadata?.alg).toBe("AES-256-GCM");
    // Sidecar PUT must precede blob PUT (crash-safety contract)
    const putKeys = mock.commandCalls(PutObjectCommand).map((c) => c.args[0].input.Key as string);
    const sidecarIdx = putKeys.findIndex((k) => k.endsWith(".env.json"));
    const blobIdx = putKeys.findIndex((k) => /^uploads\/[a-f0-9-]{36}$/.test(k));
    expect(sidecarIdx).toBeGreaterThanOrEqual(0);
    expect(blobIdx).toBeGreaterThanOrEqual(0);
    expect(sidecarIdx).toBeLessThan(blobIdx);
    const decrypted = await adapter.readObject(objectPath);
    expect(decrypted.toString()).toBe("phi-payload-must-decrypt");
  });

  it("getEnvelopeMetadata returns null when no sidecar exists", async () => {
    const { adapter, mock } = makeAdapter();
    mock.on(GetObjectCommand).rejects(
      Object.assign(new Error("nope"), { name: "NoSuchKey", $metadata: { httpStatusCode: 404 } }),
    );
    const md = await adapter.getEnvelopeMetadata(
      "/objects/uploads/00000000-0000-0000-0000-000000000002",
    );
    expect(md).toBeNull();
  });

  it("getEnvelopeMetadata returns null for malformed object paths", async () => {
    const { adapter } = makeAdapter();
    expect(await adapter.getEnvelopeMetadata("/objects/garbage")).toBeNull();
  });

  it("serveObject sets octet-stream + nosniff and pipes the body", async () => {
    const { adapter, mock } = makeAdapter();
    mock.on(HeadObjectCommand).resolves({ ContentLength: 11 });
    mock.on(GetObjectCommand).callsFake((input: { Key: string }) => {
      if (input.Key.endsWith(".env.json")) {
        throw Object.assign(new Error("nope"), {
          name: "NoSuchKey",
          $metadata: { httpStatusCode: 404 },
        });
      }
      return { Body: streamBody(Buffer.from("hello world")) };
    });
    const headers: Record<string, string> = {};
    const written: Buffer[] = [];
    const sink = new Writable({
      write(chunk: Buffer, _enc, cb) {
        written.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        cb();
      },
    });
    (sink as unknown as { set: (h: Record<string, string>) => void }).set = (h) =>
      Object.assign(headers, h);
    await adapter.serveObject(
      "/objects/uploads/00000000-0000-0000-0000-000000000003",
      sink as never,
    );
    expect(headers["Content-Type"]).toBe("application/octet-stream");
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["Content-Length"]).toBe("11");
    expect(headers["Content-Disposition"]).toMatch(/^attachment; filename=/);
    expect(Buffer.concat(written).toString()).toBe("hello world");
  });

  it("serveObject throws ObjectNotFoundError when HeadObject 404s", async () => {
    const { adapter, mock } = makeAdapter();
    mock.on(HeadObjectCommand).rejects(
      Object.assign(new Error("nope"), { name: "NotFound", $metadata: { httpStatusCode: 404 } }),
    );
    await expect(
      adapter.serveObject(
        "/objects/uploads/00000000-0000-0000-0000-000000000004",
        {} as never,
      ),
    ).rejects.toBeInstanceOf(ObjectNotFoundError);
  });

  it("serveObject rejects malformed paths", async () => {
    const { adapter } = makeAdapter();
    await expect(adapter.serveObject("/objects/garbage", {} as never)).rejects.toBeInstanceOf(
      ObjectNotFoundError,
    );
  });

  it("normalizeObjectPath is a passthrough", () => {
    const { adapter } = makeAdapter();
    expect(adapter.normalizeObjectPath("/objects/uploads/abc")).toBe("/objects/uploads/abc");
    expect(adapter.normalizeObjectPath("https://minio.example.com/vizshift/uploads/foo?sig=x"))
      .toBe("https://minio.example.com/vizshift/uploads/foo?sig=x");
  });

  // ──────────────────────────────────────────────────────────────────
  // Task #249 — crash-safe streaming writeUpload + fail-closed reads
  // ──────────────────────────────────────────────────────────────────
  describe("Task #249 — crash-safe writeUpload + fail-closed reads", () => {
    const PFX = "uploads/";

    // In-memory S3 backed by a Map(Key→Buffer) plus an ordered call log so
    // we can assert the sidecar-before-blob crash-safety ordering and the
    // rollback behaviour. CopyObject promotes staging→final; Delete removes
    // keys; a Put with `failSidecarPut` simulates a SIGKILL between the
    // ciphertext stream and the sidecar write.
    function installKvStore(
      mock: ReturnType<typeof mockClient>,
      opts: { failSidecarPut?: boolean } = {},
    ) {
      const store = new Map<string, Buffer>();
      const order: string[] = [];
      // NOTE: the fakes are `async` on purpose. aws-sdk-client-mock returns
      // whatever `callsFake` returns straight from `client.send()`; a plain
      // (non-Promise) value would break the production code's legitimate
      // `.catch()` chaining on `send()` (real AWS SDK v3 `send()` returns a
      // Promise). Returning promises here mirrors the real client faithfully.
      mock.on(PutObjectCommand).callsFake(async (input: { Key: string; Body: Buffer | string }) => {
        order.push(`put:${input.Key}`);
        if (opts.failSidecarPut && input.Key.endsWith(".env.json")) {
          throw Object.assign(new Error("sidecar PUT failed (simulated SIGKILL)"), {
            name: "InternalError",
            $metadata: { httpStatusCode: 500 },
          });
        }
        store.set(input.Key, Buffer.isBuffer(input.Body) ? input.Body : Buffer.from(input.Body));
        return {};
      });
      mock.on(CopyObjectCommand).callsFake(async (input: { CopySource: string; Key: string }) => {
        order.push(`copy:${input.Key}`);
        const srcKey = decodeURI(input.CopySource).slice(BUCKET.length + 1);
        const buf = store.get(srcKey);
        if (!buf) {
          throw Object.assign(new Error("NoSuchKey"), {
            name: "NoSuchKey",
            $metadata: { httpStatusCode: 404 },
          });
        }
        store.set(input.Key, buf);
        return {};
      });
      mock.on(DeleteObjectCommand).callsFake(async (input: { Key: string }) => {
        order.push(`del:${input.Key}`);
        store.delete(input.Key);
        return {};
      });
      mock.on(GetObjectCommand).callsFake(async (input: { Key: string }) => {
        const buf = store.get(input.Key);
        if (!buf) {
          throw Object.assign(new Error("NoSuchKey"), {
            name: "NoSuchKey",
            $metadata: { httpStatusCode: 404 },
          });
        }
        return { Body: streamBody(buf) };
      });
      mock.on(HeadObjectCommand).callsFake(async (input: { Key: string }) => {
        const buf = store.get(input.Key);
        if (!buf) {
          throw Object.assign(new Error("NotFound"), {
            name: "NotFound",
            $metadata: { httpStatusCode: 404 },
          });
        }
        return { ContentLength: buf.length };
      });
      return { store, order };
    }

    let prevAllowLegacy: string | undefined;
    beforeEach(() => {
      prevAllowLegacy = process.env.S3_ALLOW_LEGACY_PLAINTEXT;
      delete process.env.S3_ALLOW_LEGACY_PLAINTEXT;
    });
    afterEach(() => {
      if (prevAllowLegacy === undefined) delete process.env.S3_ALLOW_LEGACY_PLAINTEXT;
      else process.env.S3_ALLOW_LEGACY_PLAINTEXT = prevAllowLegacy;
    });

    it("writeUpload (envelope ON) writes the sidecar BEFORE promoting staging→blob, cleans staging, and round-trips", async () => {
      process.env.ENVELOPE_ENCRYPTION_ENABLED = "true";
      const { adapter, mock } = makeAdapter();
      const { store, order } = installKvStore(mock);
      const objectId = "00000000-0000-0000-0000-0000000002a0";
      const plain = "streamed-phi-payload-must-round-trip";
      const { envelopeMetadata } = await adapter.writeUpload(
        objectId,
        Readable.from(Buffer.from(plain)),
      );
      expect(envelopeMetadata).toBeDefined();
      // Crash-safety ordering: the sidecar (wrapped DEK) must be durable
      // BEFORE the readable final blob is materialized by CopyObject.
      const sidecarPut = order.indexOf(`put:${PFX}${objectId}.env.json`);
      const copyBlob = order.indexOf(`copy:${PFX}${objectId}`);
      expect(sidecarPut).toBeGreaterThanOrEqual(0);
      expect(copyBlob).toBeGreaterThanOrEqual(0);
      expect(sidecarPut).toBeLessThan(copyBlob);
      // Final blob exists; staging copy cleaned up.
      expect(store.has(`${PFX}${objectId}`)).toBe(true);
      expect(store.has(`${PFX}${objectId}.staging`)).toBe(false);
      // Decrypts back to the original bytes.
      const read = await adapter.readObject(`/objects/uploads/${objectId}`);
      expect(read.toString()).toBe(plain);
    });

    it("writeUpload rolls back when the sidecar PUT dies mid-upload — no readable blob leaks", async () => {
      process.env.ENVELOPE_ENCRYPTION_ENABLED = "true";
      const { adapter, mock } = makeAdapter();
      const { store } = installKvStore(mock, { failSidecarPut: true });
      const objectId = "00000000-0000-0000-0000-0000000002a1";
      await expect(
        adapter.writeUpload(objectId, Readable.from(Buffer.from("doomed-payload"))),
      ).rejects.toThrow(/sidecar PUT failed/);
      // Nothing readable left behind: no final blob, no staging, no sidecar.
      expect(store.has(`${PFX}${objectId}`)).toBe(false);
      expect(store.has(`${PFX}${objectId}.staging`)).toBe(false);
      expect(store.has(`${PFX}${objectId}.env.json`)).toBe(false);
      // The read path 404s rather than serving a torn/keyless blob.
      await expect(
        adapter.readObject(`/objects/uploads/${objectId}`),
      ).rejects.toBeInstanceOf(ObjectNotFoundError);
    });

    it("readObject fails CLOSED when envelope is ON but the sidecar is missing", async () => {
      process.env.ENVELOPE_ENCRYPTION_ENABLED = "true";
      const { adapter, mock } = makeAdapter();
      const { store } = installKvStore(mock);
      const objectId = "00000000-0000-0000-0000-0000000002a2";
      store.set(`${PFX}${objectId}`, Buffer.from("keyless-ciphertext-or-torn-write"));
      await expect(
        adapter.readObject(`/objects/uploads/${objectId}`),
      ).rejects.toThrow(/fail-closed|refusing to read/i);
    });

    it("readObject serves a sidecar-less blob as legacy plaintext ONLY with the explicit opt-in", async () => {
      process.env.ENVELOPE_ENCRYPTION_ENABLED = "true";
      process.env.S3_ALLOW_LEGACY_PLAINTEXT = "true";
      const { adapter, mock } = makeAdapter();
      const { store } = installKvStore(mock);
      const objectId = "00000000-0000-0000-0000-0000000002a3";
      store.set(`${PFX}${objectId}`, Buffer.from("legacy-plaintext"));
      const read = await adapter.readObject(`/objects/uploads/${objectId}`);
      expect(read.toString()).toBe("legacy-plaintext");
    });

    it("serveObject fails CLOSED before any header is written when the sidecar is missing", async () => {
      process.env.ENVELOPE_ENCRYPTION_ENABLED = "true";
      const { adapter, mock } = makeAdapter();
      const { store } = installKvStore(mock);
      const objectId = "00000000-0000-0000-0000-0000000002a4";
      store.set(`${PFX}${objectId}`, Buffer.from("keyless"));
      const headers: Record<string, string> = {};
      const res = {
        set: (h: Record<string, string>) => Object.assign(headers, h),
      } as never;
      await expect(
        adapter.serveObject(`/objects/uploads/${objectId}`, res),
      ).rejects.toThrow(/fail-closed|refusing to read/i);
      // The guard fired before res.set(...), so no headers leaked.
      expect(Object.keys(headers)).toHaveLength(0);
    });

    it("writeUpload (envelope OFF) streams straight to the blob key — no staging, no copy", async () => {
      delete process.env.ENVELOPE_ENCRYPTION_ENABLED;
      const { adapter, mock } = makeAdapter();
      const { store, order } = installKvStore(mock);
      const objectId = "00000000-0000-0000-0000-0000000002a5";
      const { envelopeMetadata } = await adapter.writeUpload(
        objectId,
        Readable.from(Buffer.from("plain-stream")),
      );
      expect(envelopeMetadata).toBeUndefined();
      expect(store.has(`${PFX}${objectId}`)).toBe(true);
      expect(store.has(`${PFX}${objectId}.staging`)).toBe(false);
      expect(order.some((o) => o.startsWith("copy:"))).toBe(false);
      const read = await adapter.readObject(`/objects/uploads/${objectId}`);
      expect(read.toString()).toBe("plain-stream");
    });
  });

  // ──────────────────────────────────────────────────────────────────
  // Task #130 — UPLOAD_MODE branching (server_mediated vs presigned)
  // ──────────────────────────────────────────────────────────────────
  describe("Task #130 — upload modes", () => {
    it("constructor refuses presigned_put_with_sse_kms without sseKmsKeyId", () => {
      expect(
        () =>
          new S3StorageAdapter({
            endpoint: "https://minio.example.com",
            bucket: BUCKET,
            accessKeyId: "AKIA",
            secretAccessKey: "secret",
            uploadMode: "presigned_put_with_sse_kms",
          }),
      ).toThrow(/S3_SSE_KMS_KEY_ID/);
    });

    it("server_mediated returns a token URL pointing at the s3-uploads route", async () => {
      const { adapter } = makeServerMediatedAdapter();
      const r = await adapter.getUploadURL();
      expect(r.uploadURL).toMatch(/^https:\/\/vizshift\.example\.com\/api\/s3-uploads\/[A-Za-z0-9_-]+$/);
      expect(r.objectPath).toMatch(/^\/objects\/uploads\/[a-f0-9-]{36}$/);
      expect(r.requiredHeaders).toBeUndefined();
    });

    it("server_mediated tokens round-trip via verifyUploadToken", async () => {
      const { adapter } = makeServerMediatedAdapter();
      const r = await adapter.getUploadURL();
      const token = r.uploadURL.split("/").pop()!;
      const { objectId } = adapter.verifyUploadToken(token);
      expect(`/objects/uploads/${objectId}`).toBe(r.objectPath);
    });

    it("verifyUploadToken rejects a tampered signature", async () => {
      const { adapter } = makeServerMediatedAdapter();
      const r = await adapter.getUploadURL();
      const token = r.uploadURL.split("/").pop()!;
      // Flip a single byte in the base64url-encoded payload to break HMAC.
      const tampered = token.slice(0, -2) + (token.endsWith("AA") ? "BB" : "AA");
      expect(() => adapter.verifyUploadToken(tampered)).toThrow();
    });

    it("verifyUploadToken rejects garbage tokens", () => {
      const { adapter } = makeServerMediatedAdapter();
      expect(() => adapter.verifyUploadToken("not-a-token")).toThrow();
      expect(() => adapter.verifyUploadToken("")).toThrow();
    });

    it("presigned_put_with_sse_kms emits required SSE-KMS headers", async () => {
      const { adapter } = makePresignedKmsAdapter();
      const r = await adapter.getUploadURL({ contentType: "application/octet-stream" });
      expect(r.uploadURL).toMatch(/^https:\/\//);
      // The presigned URL itself bakes the SSE-KMS headers into the
      // signed-header set; the server returns them as
      // requiredHeaders so the browser forwards them on the PUT.
      expect(r.requiredHeaders).toEqual({
        "x-amz-server-side-encryption": "aws:kms",
        "x-amz-server-side-encryption-aws-kms-key-id": "arn:aws:kms:us-east-1:123:key/test-key",
      });
      // SSE-KMS metadata MUST be in the canonical signed query
      // (the presigner promotes the headers into the query for browser
      // PUTs that can't always set arbitrary headers via fetch).
      expect(r.uploadURL).toMatch(/X-Amz-SignedHeaders=[^&]*server-side-encryption/i);
    });

    it("getUploadMode reflects the configured mode", () => {
      expect(makeServerMediatedAdapter().adapter.getUploadMode()).toBe("server_mediated");
      expect(makePresignedKmsAdapter().adapter.getUploadMode()).toBe(
        "presigned_put_with_sse_kms",
      );
    });
  });

  describe("Task #293 — deleteObject (retention purge)", () => {
    const OBJECT_ID = "aaaabbbb-cccc-dddd-eeee-ffff00001111";

    it("deletes the blob plus sidecar, meta, and staging keys", async () => {
      const { adapter, mock } = makeAdapter();
      const deleted: string[] = [];
      // aws-sdk-client-mock returns callsFake results verbatim & sync — keep
      // the fake async so downstream .then/.catch chaining stays intact.
      mock.on(DeleteObjectCommand).callsFake(async (input: { Key: string }) => {
        deleted.push(input.Key);
        return {};
      });

      await adapter.deleteObject(`/objects/uploads/${OBJECT_ID}`);

      expect(deleted.sort()).toEqual(
        [
          `uploads/${OBJECT_ID}`,
          `uploads/${OBJECT_ID}.env.json`,
          `uploads/${OBJECT_ID}.meta.json`,
          `uploads/${OBJECT_ID}.staging`,
        ].sort(),
      );
    });

    it("silently no-ops on non-/objects/ paths (legacy markers)", async () => {
      const { adapter, mock } = makeAdapter();
      const deleted: string[] = [];
      mock.on(DeleteObjectCommand).callsFake(async (input: { Key: string }) => {
        deleted.push(input.Key);
        return {};
      });
      await expect(adapter.deleteObject("/temp/whatever.qvd")).resolves.toBeUndefined();
      await expect(adapter.deleteObject("/qlik-import/batch-1")).resolves.toBeUndefined();
      // Sidecar/staging suffixed forms must not match either — only the
      // bare uuid form is a managed blob path.
      await expect(
        adapter.deleteObject(`/objects/uploads/${OBJECT_ID}.staging`),
      ).resolves.toBeUndefined();
      expect(deleted).toEqual([]);
    });

    it("propagates delete failures so the caller never falsely records 'purged'", async () => {
      const { adapter, mock } = makeAdapter();
      mock.on(DeleteObjectCommand).callsFake(async (input: { Key: string }) => {
        if (input.Key === `uploads/${OBJECT_ID}.env.json`) {
          throw Object.assign(new Error("access denied"), {
            $metadata: { httpStatusCode: 403 },
          });
        }
        return {};
      });
      await expect(adapter.deleteObject(`/objects/uploads/${OBJECT_ID}`)).rejects.toThrow(
        /access denied/,
      );
    });

    it("passes AbortSignal to every provider delete", async () => {
      const { adapter, mock } = makeAdapter();
      mock.on(DeleteObjectCommand).resolves({});
      const controller = new AbortController();
      await adapter.deleteObject(`/objects/uploads/${OBJECT_ID}`, { signal: controller.signal });
      expect(mock.commandCalls(DeleteObjectCommand)).toHaveLength(4);
      for (const call of mock.commandCalls(DeleteObjectCommand)) {
        expect(call.args[1]).toMatchObject({ abortSignal: controller.signal });
      }
    });

    it("inspection distinguishes present, provider not-found, and unmanaged", async () => {
      const present = makeAdapter();
      present.mock.on(HeadObjectCommand).resolves({});
      expect(await present.adapter.inspectPurgeObject(`/objects/uploads/${OBJECT_ID}`)).toBe("present");

      const absent = makeAdapter();
      absent.mock.on(HeadObjectCommand).rejects(Object.assign(new Error("missing"), {
        name: "NotFound",
        $metadata: { httpStatusCode: 404 },
      }));
      expect(await absent.adapter.inspectPurgeObject(`/objects/uploads/${OBJECT_ID}`)).toBe("absent");
      expect(await absent.adapter.inspectPurgeObject("/temp/legacy")).toBe("unmanaged");
    });

    it("never treats auth or unknown HEAD failures as absence", async () => {
      for (const error of [
        Object.assign(new Error("denied"), { $metadata: { httpStatusCode: 403 } }),
        new Error("socket closed"),
      ]) {
        const { adapter, mock } = makeAdapter();
        mock.on(HeadObjectCommand).rejects(error);
        await expect(adapter.inspectPurgeObject(`/objects/uploads/${OBJECT_ID}`))
          .rejects.toThrow("Storage inspection unavailable");
      }
    });
  });
});
