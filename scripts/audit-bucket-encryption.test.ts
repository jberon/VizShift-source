import { describe, it, expect } from "vitest";
import { mockClient } from "aws-sdk-client-mock";
import { Readable } from "node:stream";
import { sdkStreamMixin } from "@smithy/util-stream";
import {
  S3Client,
  ListObjectsV2Command,
  HeadObjectCommand,
  GetObjectCommand,
} from "@aws-sdk/client-s3";
import { auditBucket, renderTextfile } from "./audit-bucket-encryption";

/**
 * Task #130 — auditor tests. We drive `auditBucket()` against a
 * mocked S3 client and assert the classifier handles each flavor:
 *
 *   - blob with valid envelope sidecar  → envelopeEncrypted
 *   - blob with SSE-KMS HEAD            → sseKmsEncrypted
 *   - blob with neither                 → unencrypted (key reported)
 *   - blob with SSE-KMS but wrong key id (when expectedSseKmsKeyId
 *     is pinned) → unencrypted with `[wrong-kms-key:<id>]` annotation
 *   - blob with sidecar that is malformed JSON → falls back to SSE-KMS
 *     check (and reports unencrypted if that also fails)
 *   - non-blob keys (sidecars, meta, junk) are skipped silently
 */

const BUCKET = "vizshift-audit-test";

function makeMock() {
  const client = new S3Client({
    endpoint: "https://minio.example.com",
    region: "us-east-1",
    credentials: { accessKeyId: "k", secretAccessKey: "s" },
  });
  return { client, mock: mockClient(client) };
}

function streamBody(buf: Buffer) {
  return sdkStreamMixin(Readable.from(buf));
}

const VALID_SIDECAR = JSON.stringify({
  v: 1,
  alg: "AES-256-GCM",
  iv: Buffer.alloc(12).toString("base64"),
  authTag: Buffer.alloc(16).toString("base64"),
  wrappedDek: Buffer.alloc(40).toString("base64"),
  kekProvider: "local",
  kekVersion: "v1",
  plainSize: 1024,
  cipherSize: 1024,
  encryptedAt: new Date().toISOString(),
});

describe("audit-bucket-encryption (Task #130)", () => {
  it("classifies envelope-wrapped, SSE-KMS, and unencrypted objects", async () => {
    const { client, mock } = makeMock();
    const envBlob = "uploads/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    const kmsBlob = "uploads/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
    const plainBlob = "uploads/cccccccc-cccc-cccc-cccc-cccccccccccc";
    mock.on(ListObjectsV2Command).resolves({
      Contents: [
        { Key: envBlob },
        { Key: `${envBlob}.env.json` },
        { Key: kmsBlob },
        { Key: plainBlob },
        { Key: `${plainBlob}.meta.json` },
        { Key: "uploads/garbage-not-a-uuid" },
      ],
    });
    mock
      .on(GetObjectCommand, { Key: `${envBlob}.env.json` })
      .resolves({ Body: streamBody(Buffer.from(VALID_SIDECAR)) as never });
    mock.on(HeadObjectCommand, { Key: kmsBlob }).resolves({
      ServerSideEncryption: "aws:kms",
      SSEKMSKeyId: "arn:aws:kms:us-east-1:123:key/abc",
    } as never);
    mock.on(HeadObjectCommand, { Key: plainBlob }).resolves({
      ServerSideEncryption: undefined,
    } as never);
    const totals = await auditBucket({ bucket: BUCKET, client });
    expect(totals.scanned).toBe(3);
    expect(totals.envelopeEncrypted).toBe(1);
    expect(totals.sseKmsEncrypted).toBe(1);
    expect(totals.unencrypted).toBe(1);
    expect(totals.unencryptedKeys).toEqual([plainBlob]);
  });

  it("flags wrong-KMS-key as unencrypted when expectedSseKmsKeyId is pinned", async () => {
    const { client, mock } = makeMock();
    const blob = "uploads/dddddddd-dddd-dddd-dddd-dddddddddddd";
    mock.on(ListObjectsV2Command).resolves({ Contents: [{ Key: blob }] });
    mock.on(HeadObjectCommand, { Key: blob }).resolves({
      ServerSideEncryption: "aws:kms",
      SSEKMSKeyId: "arn:aws:kms:us-east-1:123:key/wrong-key",
    } as never);
    const totals = await auditBucket({
      bucket: BUCKET,
      client,
      expectedSseKmsKeyId: "expected-key",
    });
    expect(totals.unencrypted).toBe(1);
    expect(totals.unencryptedKeys[0]).toMatch(/wrong-kms-key/);
  });

  it("flags near-match KMS key id (substring overlap) as unencrypted (Task #130 review)", async () => {
    // Regression test: an earlier `head.SSEKMSKeyId.includes(expected)`
    // implementation would let "key/abc" satisfy a pin of "key/abc-x".
    // Normalized exact equality must reject this.
    const { client, mock } = makeMock();
    const blob = "uploads/ffffffff-ffff-ffff-ffff-ffffffffffff";
    mock.on(ListObjectsV2Command).resolves({ Contents: [{ Key: blob }] });
    mock.on(HeadObjectCommand, { Key: blob }).resolves({
      ServerSideEncryption: "aws:kms",
      SSEKMSKeyId: "arn:aws:kms:us-east-1:123:key/abc",
    } as never);
    const totals = await auditBucket({
      bucket: BUCKET,
      client,
      expectedSseKmsKeyId: "arn:aws:kms:us-east-1:123:key/abc-extra",
    });
    expect(totals.unencrypted).toBe(1);
    expect(totals.unencryptedKeys[0]).toMatch(/wrong-kms-key/);
  });

  it("flags missing SSEKMSKeyId as unencrypted when pinning is enabled", async () => {
    // Defense-in-depth: if pinning is on and HeadObject returns
    // ServerSideEncryption=aws:kms but no SSEKMSKeyId, we can't prove
    // the object is encrypted under the expected key — fail closed.
    const { client, mock } = makeMock();
    const blob = "uploads/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1";
    mock.on(ListObjectsV2Command).resolves({ Contents: [{ Key: blob }] });
    mock.on(HeadObjectCommand, { Key: blob }).resolves({
      ServerSideEncryption: "aws:kms",
    } as never);
    const totals = await auditBucket({
      bucket: BUCKET,
      client,
      expectedSseKmsKeyId: "expected-key",
    });
    expect(totals.unencrypted).toBe(1);
    expect(totals.unencryptedKeys[0]).toMatch(/missing-kms-key-id/);
  });

  it("accepts case/whitespace variants of the pinned KMS key id", async () => {
    const { client, mock } = makeMock();
    const blob = "uploads/cccccccc-cccc-cccc-cccc-cccccccccccc";
    mock.on(ListObjectsV2Command).resolves({ Contents: [{ Key: blob }] });
    mock.on(HeadObjectCommand, { Key: blob }).resolves({
      ServerSideEncryption: "aws:kms",
      SSEKMSKeyId: "ARN:aws:KMS:us-east-1:123:key/Match",
    } as never);
    const totals = await auditBucket({
      bucket: BUCKET,
      client,
      expectedSseKmsKeyId: "  arn:aws:kms:us-east-1:123:key/match  ",
    });
    expect(totals.unencrypted).toBe(0);
  });

  it("treats a malformed sidecar JSON as unencrypted (falls through to SSE-KMS check)", async () => {
    const { client, mock } = makeMock();
    const blob = "uploads/eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee";
    mock.on(ListObjectsV2Command).resolves({
      Contents: [{ Key: blob }, { Key: `${blob}.env.json` }],
    });
    mock
      .on(GetObjectCommand, { Key: `${blob}.env.json` })
      .resolves({ Body: streamBody(Buffer.from("not-json")) as never });
    mock.on(HeadObjectCommand, { Key: blob }).resolves({} as never);
    const totals = await auditBucket({ bucket: BUCKET, client });
    expect(totals.envelopeEncrypted).toBe(0);
    expect(totals.unencrypted).toBe(1);
  });

  it("renderTextfile emits the documented Prometheus exposition", () => {
    const out = renderTextfile(
      {
        scanned: 5,
        envelopeEncrypted: 3,
        sseKmsEncrypted: 1,
        unencrypted: 1,
        unencryptedKeys: ["uploads/x"],
      },
      1_700_000_000_000,
    );
    expect(out).toMatch(/vizshift_bucket_unencrypted_objects 1/);
    expect(out).toMatch(/vizshift_bucket_objects_scanned 5/);
    expect(out).toMatch(/vizshift_bucket_audit_timestamp_seconds 1700000000/);
    expect(out).toMatch(/# TYPE vizshift_bucket_unencrypted_objects gauge/);
  });
});
