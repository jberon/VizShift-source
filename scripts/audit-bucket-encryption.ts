/**
 * Task #130 — Periodic bucket-encryption auditor.
 *
 * Walks every `uploads/<uuid>` object in the configured S3 bucket and
 * verifies it is encrypted by EITHER:
 *
 *   1. application-layer envelope encryption (a sibling
 *      `<uuid>.env.json` sidecar exists with a valid `EnvelopeMetadata`
 *      shape), OR
 *   2. AWS server-side encryption with a customer-managed KMS key
 *      (HeadObject reports `ServerSideEncryption=aws:kms` AND, when
 *      `S3_SSE_KMS_KEY_ID` is set, the `SSEKMSKeyId` matches).
 *
 * Anything else is reported as `unencrypted` — a bucket-policy
 * misconfiguration, a write bypassing the app, or an artifact left
 * over from before Task #130. The script:
 *
 *   - Emits a Prometheus textfile to
 *     `${TEXTFILE_DIR}/vizshift_bucket_audit.prom` (default
 *     `/var/lib/node_exporter/textfile_collector`) so the
 *     node_exporter textfile collector exposes the
 *     `vizshift_bucket_unencrypted_objects` gauge.
 *   - Appends a single `bucket_encryption_audit` audit row capturing
 *     the scan totals + the first 50 offending keys (capped to keep
 *     the row size sane).
 *   - Exits 0 always — failure exits would crash the CronJob and we
 *     prefer the alert to fire on the gauge value.
 *
 * Designed to run as a k8s CronJob; see
 * `deploy/helm/vizshift/templates/cronjob-bucket-audit.yaml`.
 */

import {
  S3Client,
  ListObjectsV2Command,
  HeadObjectCommand,
} from "@aws-sdk/client-s3";
import { promises as fsp } from "fs";
import path from "path";
import { isEnvelopeMetadata } from "../server/services/envelopeCrypto";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { Readable } from "node:stream";

interface AuditTotals {
  scanned: number;
  envelopeEncrypted: number;
  sseKmsEncrypted: number;
  unencrypted: number;
  unencryptedKeys: string[];
}

const KEY_PREFIX = "uploads/";
const BLOB_KEY_RE = /^uploads\/[a-f0-9-]{36}$/;
const SIDECAR_KEY_RE = /^uploads\/[a-f0-9-]{36}\.env\.json$/;
const META_KEY_RE = /^uploads\/[a-f0-9-]{36}\.meta\.json$/;
const MAX_OFFENDING_KEYS_IN_AUDIT = 50;

export interface AuditOptions {
  bucket: string;
  client: S3Client;
  /** Optional pin: when set, sidecar-less objects must be SSE-KMS with this key id. */
  expectedSseKmsKeyId?: string;
  /** Page size for ListObjectsV2 (max 1000). */
  pageSize?: number;
  /** Cap so a misconfigured bucket can't run for hours; default 1M. */
  maxObjects?: number;
}

async function streamToBuffer(body: unknown): Promise<Buffer> {
  if (!body) return Buffer.alloc(0);
  const b = body as { transformToByteArray?: () => Promise<Uint8Array> };
  if (typeof b.transformToByteArray === "function") {
    return Buffer.from(await b.transformToByteArray());
  }
  if (body instanceof Readable) {
    const chunks: Buffer[] = [];
    for await (const chunk of body) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    return Buffer.concat(chunks);
  }
  throw new Error("audit-bucket-encryption: unrecognized GetObject body shape");
}

/**
 * Pure auditor — exported so the unit test can drive it against a
 * mocked S3 client without touching the filesystem or the audit log.
 */
export async function auditBucket(opts: AuditOptions): Promise<AuditTotals> {
  const { bucket, client, expectedSseKmsKeyId, pageSize = 1000, maxObjects = 1_000_000 } = opts;
  const totals: AuditTotals = {
    scanned: 0,
    envelopeEncrypted: 0,
    sseKmsEncrypted: 0,
    unencrypted: 0,
    unencryptedKeys: [],
  };
  // First pass: enumerate sidecars so we can answer "does this blob
  // have a sidecar?" without a per-object HeadObject for the sidecar
  // (S3 LIST is ~1000 keys per call, vs N HEADs).
  const sidecarOwners = new Set<string>();
  let continuationToken: string | undefined;
  let totalListed = 0;
  do {
    const out = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: KEY_PREFIX,
        MaxKeys: pageSize,
        ContinuationToken: continuationToken,
      }),
    );
    for (const obj of out.Contents ?? []) {
      const key = obj.Key ?? "";
      if (SIDECAR_KEY_RE.test(key)) {
        sidecarOwners.add(key.slice(0, -".env.json".length));
      }
    }
    totalListed += out.Contents?.length ?? 0;
    continuationToken = out.NextContinuationToken;
    if (totalListed >= maxObjects) break;
  } while (continuationToken);

  // Second pass: walk again and audit each blob key. We re-LIST rather
  // than caching the whole first pass in memory (could be hundreds of
  // thousands of entries; LIST is cheap).
  continuationToken = undefined;
  let totalAudited = 0;
  do {
    const out = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: KEY_PREFIX,
        MaxKeys: pageSize,
        ContinuationToken: continuationToken,
      }),
    );
    for (const obj of out.Contents ?? []) {
      const key = obj.Key ?? "";
      // Skip sidecars + meta files; only audit blob keys.
      if (!BLOB_KEY_RE.test(key)) continue;
      totals.scanned++;
      totalAudited++;
      if (totalAudited > maxObjects) break;
      // Has-sidecar fast path. We still need to validate the sidecar
      // is well-formed JSON of the expected shape — a junk sibling
      // file would lull a reader into thinking the blob is encrypted
      // when in fact it's plaintext.
      if (sidecarOwners.has(key)) {
        try {
          const sc = await client.send(
            new GetObjectCommand({ Bucket: bucket, Key: `${key}.env.json` }),
          );
          const buf = await streamToBuffer(sc.Body);
          const parsed = JSON.parse(buf.toString("utf8"));
          if (isEnvelopeMetadata(parsed)) {
            totals.envelopeEncrypted++;
            continue;
          }
        } catch {
          // fallthrough to the SSE-KMS check
        }
      }
      // SSE-KMS fallback.
      try {
        const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        const sse = head.ServerSideEncryption;
        if (sse === "aws:kms") {
          // Normalized exact match: trim + case-insensitive (KMS key ARNs
          // / aliases are case-insensitive on the AWS side, but we want
          // to reject substring matches like "key/abc" matching
          // "key/abc-extra"). `includes()` was too permissive.
          //
          // When pinning is enabled but HeadObject doesn't return a
          // SSEKMSKeyId at all, treat as non-compliant — we can't
          // prove the object was encrypted under the expected key.
          // (The S3 control plane normally returns it, but a future
          // SDK / endpoint variant that omits the field MUST NOT
          // silently pass our check.)
          const norm = (s: string) => s.trim().toLowerCase();
          if (
            expectedSseKmsKeyId &&
            (!head.SSEKMSKeyId || norm(head.SSEKMSKeyId) !== norm(expectedSseKmsKeyId))
          ) {
            totals.unencrypted++;
            if (totals.unencryptedKeys.length < MAX_OFFENDING_KEYS_IN_AUDIT) {
              const tag = head.SSEKMSKeyId
                ? `wrong-kms-key:${head.SSEKMSKeyId}`
                : "missing-kms-key-id";
              totals.unencryptedKeys.push(`${key} [${tag}]`);
            }
            continue;
          }
          totals.sseKmsEncrypted++;
          continue;
        }
      } catch {
        // HEAD failure → treat as unencrypted (we couldn't prove it).
      }
      totals.unencrypted++;
      if (totals.unencryptedKeys.length < MAX_OFFENDING_KEYS_IN_AUDIT) {
        totals.unencryptedKeys.push(key);
      }
    }
    if (totalAudited >= maxObjects) break;
    continuationToken = out.NextContinuationToken;
  } while (continuationToken);

  return totals;
}

/**
 * Render the textfile-collector exposition for the gauge.
 */
export function renderTextfile(totals: AuditTotals, scanTimestampMs: number): string {
  return [
    "# HELP vizshift_bucket_unencrypted_objects Objects in the VizShift bucket that are neither envelope-wrapped nor SSE-KMS encrypted (Task #130).",
    "# TYPE vizshift_bucket_unencrypted_objects gauge",
    `vizshift_bucket_unencrypted_objects ${totals.unencrypted}`,
    "# HELP vizshift_bucket_objects_scanned Total objects scanned by the most recent bucket-encryption audit (Task #130).",
    "# TYPE vizshift_bucket_objects_scanned gauge",
    `vizshift_bucket_objects_scanned ${totals.scanned}`,
    "# HELP vizshift_bucket_audit_timestamp_seconds Unix timestamp of the most recent bucket-encryption audit (Task #130).",
    "# TYPE vizshift_bucket_audit_timestamp_seconds gauge",
    `vizshift_bucket_audit_timestamp_seconds ${Math.floor(scanTimestampMs / 1000)}`,
    "",
  ].join("\n");
}

async function writeTextfile(content: string, dir: string): Promise<string> {
  await fsp.mkdir(dir, { recursive: true });
  // node_exporter textfile collector reads atomically — write to .tmp
  // first then rename, so a crashed mid-write doesn't expose a half-
  // file (which Prometheus parses as garbage and drops the metric).
  const target = path.join(dir, "vizshift_bucket_audit.prom");
  const tmp = `${target}.tmp`;
  await fsp.writeFile(tmp, content, "utf8");
  await fsp.rename(tmp, target);
  return target;
}

/**
 * CI-fail mode: when `--fail-on-unencrypted` (or `FAIL_ON_UNENCRYPTED=true`)
 * is set AND `totals.unencrypted > 0`, exit 1 instead of 0. This is the
 * mode used by `npx tsx scripts/preflight.ts` and the CI pipeline so
 * that a release fails closed when a plaintext object slips into the
 * bucket. The hourly Helm CronJob does NOT pass the flag — it is
 * detection-only there (the alert + audit row are the response surface).
 *
 * Exit codes:
 *   0  — scan completed (no unencrypted, OR ci-fail not requested)
 *   1  — scan completed AND unencrypted>0 AND ci-fail requested
 *   2  — fatal error (missing env, etc.)
 */
function shouldFailOnUnencrypted(): boolean {
  if (process.argv.includes("--fail-on-unencrypted")) return true;
  const env = (process.env.FAIL_ON_UNENCRYPTED ?? "").trim().toLowerCase();
  return env === "1" || env === "true" || env === "yes";
}

async function main(): Promise<void> {
  const bucket = process.env.S3_BUCKET;
  const endpoint = process.env.S3_ENDPOINT;
  const accessKeyId = process.env.S3_ACCESS_KEY_ID;
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY;
  if (!bucket || !endpoint || !accessKeyId || !secretAccessKey) {
    console.error(
      "audit-bucket-encryption: missing required env (S3_BUCKET, S3_ENDPOINT, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY)",
    );
    process.exit(2);
  }
  const failOnUnencrypted = shouldFailOnUnencrypted();
  const client = new S3Client({
    endpoint,
    region: process.env.S3_REGION ?? "us-east-1",
    credentials: { accessKeyId, secretAccessKey },
    forcePathStyle: (process.env.S3_FORCE_PATH_STYLE ?? "true").toLowerCase() !== "false",
  });
  const totals = await auditBucket({
    bucket,
    client,
    expectedSseKmsKeyId: process.env.S3_SSE_KMS_KEY_ID || undefined,
  });
  const ts = Date.now();
  const textfileDir = process.env.TEXTFILE_DIR ?? "/var/lib/node_exporter/textfile_collector";
  let textfilePath = "<not-written>";
  try {
    textfilePath = await writeTextfile(renderTextfile(totals, ts), textfileDir);
  } catch (err) {
    console.error("audit-bucket-encryption: failed to write Prometheus textfile", err);
  }
  console.log(
    JSON.stringify({
      scanned: totals.scanned,
      envelopeEncrypted: totals.envelopeEncrypted,
      sseKmsEncrypted: totals.sseKmsEncrypted,
      unencrypted: totals.unencrypted,
      unencryptedSample: totals.unencryptedKeys.slice(0, 10),
      textfile: textfilePath,
    }),
  );
  // Append an audit-log row. Imported lazily so unit tests can drive
  // the auditor without bringing up the SQL Server connection.
  if (process.env.SKIP_AUDIT_LOG_WRITE !== "true") {
    try {
      const { appendAuditLog } = await import("../server/audit/chain");
      await appendAuditLog({
        jobId: null,
        action: "bucket_encryption_audit",
        details: {
          bucket,
          scanned: totals.scanned,
          envelopeEncrypted: totals.envelopeEncrypted,
          sseKmsEncrypted: totals.sseKmsEncrypted,
          unencrypted: totals.unencrypted,
          unencryptedKeys: totals.unencryptedKeys,
          scanTimestamp: new Date(ts).toISOString(),
        },
        ipAddress: null,
        userAgent: "vizshift-bucket-encryption-audit/1.0",
        userId: null,
        username: "system",
      });
    } catch (err) {
      // Intentional: the audit row is best-effort (so the textfile +
      // metric still update if the DB is briefly unavailable). The
      // CronJob's exit code reflects the SCAN, not the audit-row write.
      console.error("audit-bucket-encryption: failed to write audit row", err);
    }
  }
  if (failOnUnencrypted && totals.unencrypted > 0) {
    console.error(
      `audit-bucket-encryption: FAIL — ${totals.unencrypted} object(s) lack envelope or SSE-KMS encryption. ` +
        `First offenders: ${totals.unencryptedKeys.slice(0, 5).join(", ")}`,
    );
    process.exit(1);
  }
  process.exit(0);
}

// Run when invoked directly. Match both the source path (tsx/dev) and the
// bundled artifact paths (`dist/scripts/audit-bucket-encryption.cjs`,
// or any `.mjs`/`.js` variant a future build might emit). Importing this
// module from a test (`scripts/audit-bucket-encryption.test.ts`) does
// NOT trip this guard because the test imports `auditBucket` by name —
// `process.argv[1]` is the test runner, not this file.
const entryPath = process.argv[1] ?? "";
const entryBasename = entryPath.split(/[\\/]/).pop() ?? "";
if (/^audit-bucket-encryption\.(ts|cjs|mjs|js)$/.test(entryBasename)) {
  void main();
}
