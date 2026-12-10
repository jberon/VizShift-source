import path from "path";
import { LocalFilesystemAdapter } from "./local";
import { S3StorageAdapter } from "./s3";
import type { StorageAdapter } from "./types";
import { getSecretSync } from "../services/secrets/provider";
import { resolveUploadModeOrDefault } from "../services/uploadMode";
import { resolveDataDir } from "../db/dataDir";

export type { StorageAdapter, UploadURLResult, ServeOptions } from "./types";
export { ObjectNotFoundError } from "./types";
export { LocalFilesystemAdapter } from "./local";
export { S3StorageAdapter } from "./s3";

let cached: StorageAdapter | null = null;

export function getStorageAdapter(): StorageAdapter {
  if (cached) return cached;
  cached = createStorageAdapter();
  return cached;
}

export function resetStorageAdapterForTests(): void {
  cached = null;
}

function createStorageAdapter(): StorageAdapter {
  const driver = (process.env.STORAGE_DRIVER || "local").toLowerCase();

  if (driver === "s3") {
    // Task #130 — production boot guard in `validateProductionSecrets()`
    // requires UPLOAD_MODE be explicitly set when STORAGE_DRIVER=s3
    // in production. Outside production we fall back to
    // server_mediated (the safe option that preserves envelope
    // encryption). resolveUploadModeOrDefault() handles both.
    const uploadMode = resolveUploadModeOrDefault();
    return new S3StorageAdapter({
      endpoint: required("S3_ENDPOINT"),
      bucket: required("S3_BUCKET"),
      accessKeyId: required("S3_ACCESS_KEY_ID"),
      secretAccessKey: required("S3_SECRET_ACCESS_KEY"),
      region: process.env.S3_REGION,
      uploadMode,
      sseKmsKeyId: process.env.S3_SSE_KMS_KEY_ID,
      signingSecret: getSecretSync("SESSION_SECRET") || "dev-only-storage-signing-secret",
      publicBaseUrl: process.env.PUBLIC_BASE_URL || "",
    });
  }

  if (driver === "local") {
    const storageDir = process.env.LOCAL_STORAGE_DIR ||
      (process.env.VIZSHIFT_DESKTOP === "1"
        ? path.join(resolveDataDir(), "storage")
        : path.resolve(process.cwd(), "data/storage"));
    return new LocalFilesystemAdapter({
      storageDir,
      signingSecret: getSecretSync("SESSION_SECRET") || "dev-only-storage-signing-secret",
      publicBaseUrl: process.env.PUBLIC_BASE_URL || "",
    });
  }

  throw new Error(`Unknown STORAGE_DRIVER: ${driver}. Expected 'local' | 's3'.`);
}

function required(key: string): string {
  // Routes through the SecretsProvider sync cache so S3 credentials
  // can be sourced from Vault / CyberArk and honor live rotation.
  // Falls through to env on cache miss (handled inside getSecretSync).
  const v = getSecretSync(key);
  if (!v) throw new Error(`${key} is required when STORAGE_DRIVER=s3`);
  return v;
}
