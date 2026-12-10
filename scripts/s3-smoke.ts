#!/usr/bin/env tsx
/**
 * S3 storage adapter smoke test — opt-in.
 *
 * Hits a real S3-compatible endpoint (MinIO container, NetApp StorageGRID
 * dev tier, or AWS S3) and round-trips a putBuffer + readObject through
 * the adapter. Skipped from CI by default; enable with:
 *
 *   S3_SMOKE_ENDPOINT=http://localhost:9000 \
 *   S3_SMOKE_BUCKET=vizshift-smoke \
 *   S3_SMOKE_ACCESS_KEY_ID=minio \
 *   S3_SMOKE_SECRET_ACCESS_KEY=minio12345 \
 *   npx tsx scripts/s3-smoke.ts
 *
 * Optional:
 *   S3_SMOKE_REGION (default us-east-1)
 *   S3_SMOKE_ENVELOPE=true   — also exercise the envelope-encrypt path
 *
 * Bucket must be pre-created. The script writes one blob, reads it back,
 * verifies bytes, then deletes the blob (and sidecar / meta if present).
 */
import { S3StorageAdapter } from "../server/storage-adapter/s3";
import {
  S3Client,
  DeleteObjectCommand,
  ListObjectsV2Command,
} from "@aws-sdk/client-s3";

function need(key: string): string {
  const v = process.env[key];
  if (!v) {
    console.error(`[s3-smoke] ${key} not set — exiting (this script is opt-in)`);
    process.exit(0);
  }
  return v;
}

async function main(): Promise<void> {
  const endpoint = need("S3_SMOKE_ENDPOINT");
  const bucket = need("S3_SMOKE_BUCKET");
  const accessKeyId = need("S3_SMOKE_ACCESS_KEY_ID");
  const secretAccessKey = need("S3_SMOKE_SECRET_ACCESS_KEY");
  const region = process.env.S3_SMOKE_REGION ?? "us-east-1";

  if (process.env.S3_SMOKE_ENVELOPE === "true") {
    process.env.ENVELOPE_ENCRYPTION_ENABLED = "true";
  }

  const adapter = new S3StorageAdapter({
    endpoint,
    bucket,
    accessKeyId,
    secretAccessKey,
    region,
  });

  console.log(`[s3-smoke] ping ${endpoint}/${bucket}…`);
  const ping = await adapter.ping();
  if (!ping.ok) {
    console.error(`[s3-smoke] ping failed: ${ping.detail}`);
    process.exit(1);
  }
  console.log(`[s3-smoke] ping ok: ${ping.detail}`);

  const payload = Buffer.from(`smoke-test-${Date.now()}-${Math.random()}`);
  console.log(`[s3-smoke] putBuffer (${payload.length} bytes)…`);
  const { objectPath, envelopeMetadata } = await adapter.putBuffer(payload, {
    contentType: "application/octet-stream",
  });
  console.log(`[s3-smoke] wrote ${objectPath}${envelopeMetadata ? " (envelope-encrypted)" : ""}`);

  console.log(`[s3-smoke] readObject…`);
  const read = await adapter.readObject(objectPath);
  if (!read.equals(payload)) {
    console.error(`[s3-smoke] FAIL: round-trip bytes differ`);
    console.error(`  expected: ${payload.toString()}`);
    console.error(`  actual:   ${read.toString()}`);
    process.exit(1);
  }
  console.log(`[s3-smoke] readObject round-trip ok`);

  // Best-effort cleanup of all keys we created (blob, sidecar, meta).
  const objectId = objectPath.split("/").pop()!;
  const client = new S3Client({
    endpoint,
    region,
    credentials: { accessKeyId, secretAccessKey },
    forcePathStyle: true,
  });
  const list = await client.send(
    new ListObjectsV2Command({ Bucket: bucket, Prefix: `uploads/${objectId}` }),
  );
  for (const obj of list.Contents ?? []) {
    if (obj.Key) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: obj.Key }));
      console.log(`[s3-smoke] cleaned ${obj.Key}`);
    }
  }
  console.log(`[s3-smoke] PASS`);
}

main().catch((err) => {
  console.error(`[s3-smoke] error:`, err);
  process.exit(1);
});
