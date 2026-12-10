/**
 * Task #130 — Browser-upload mode selector + production boot guard.
 *
 * Two modes:
 *
 *   - `server_mediated` — the browser PUTs to a Node-tier route
 *     (`/api/s3-uploads/:token` for S3, `/api/local-uploads/:token`
 *     for local). Bytes flow through the app process, so envelope
 *     encryption (`server/services/envelopeCrypto.ts`) is applied
 *     inline before the object is written to storage. Default in
 *     production for `STORAGE_DRIVER=s3` because it preserves the
 *     same crypto contract as `STORAGE_DRIVER=local`. The cost is
 *     2× the bytes through the web pod (browser → web → S3).
 *
 *   - `presigned_put_with_sse_kms` — the browser PUTs **directly**
 *     to S3 using a 15-minute presigned URL. The presigner pins
 *     `x-amz-server-side-encryption=aws:kms` +
 *     `x-amz-server-side-encryption-aws-kms-key-id=<key>` as
 *     **required signed headers**, so:
 *       1. The browser MUST forward those headers on the PUT (the
 *          server returns them via `UploadURLResult.requiredHeaders`
 *          and the upload hook applies them).
 *       2. The bucket policy at
 *          `deploy/aws/sse-kms-required-bucket-policy.json` denies
 *          any PutObject that lacks them.
 *     Combined, an attacker who replays the URL with the headers
 *     stripped gets a 403 (signature mismatch); one who picks an
 *     unauthorized KEK gets a 403 (bucket policy). Envelope
 *     encryption does NOT run on this path — operators trade the
 *     application-layer DEK for an HSM-rooted KMS key. The
 *     periodic auditor (`scripts/audit-bucket-encryption.ts`,
 *     deployed as a CronJob) walks the bucket and pages on any
 *     object that is neither envelope-wrapped nor SSE-KMS-encrypted,
 *     so a misconfigured uploader cannot silently land plaintext.
 *
 * Production boot guard (in `validateProductionSecrets()` —
 * `server/services/secrets/provider.ts`): when
 * `STORAGE_DRIVER=s3` AND `NODE_ENV=production`, `UPLOAD_MODE` MUST
 * be set explicitly. There is no implicit production default
 * because each mode has a fundamentally different threat model and
 * we want operators to make the choice on the record.
 */

export type UploadMode = "server_mediated" | "presigned_put_with_sse_kms";

export const UPLOAD_MODES: readonly UploadMode[] = [
  "server_mediated",
  "presigned_put_with_sse_kms",
] as const;

/**
 * Resolve the active mode from env. Returns `null` when unset OR
 * set to an unrecognized value — the caller decides whether that
 * should hard-fail (production boot guard) or soft-default
 * (`server_mediated` for dev/local).
 */
export function resolveUploadMode(): UploadMode | null {
  const raw = (process.env.UPLOAD_MODE ?? "").trim().toLowerCase();
  if (raw === "") return null;
  if ((UPLOAD_MODES as readonly string[]).includes(raw)) {
    return raw as UploadMode;
  }
  return null;
}

/**
 * Same as `resolveUploadMode()` but with a non-null fallback for
 * non-production / non-S3 callers. `server_mediated` is the safe
 * fallback because it preserves envelope encryption (matches the
 * local-storage default).
 */
export function resolveUploadModeOrDefault(): UploadMode {
  return resolveUploadMode() ?? "server_mediated";
}
