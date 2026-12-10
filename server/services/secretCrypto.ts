/**
 * Symmetric encryption for operator-set secrets persisted in the DB
 * (e.g. the customer's OpenAI API key in `app_settings`).
 *
 * Algorithm: AES-256-GCM. Key is derived from SESSION_SECRET via
 * scrypt with a fixed application salt — this couples secret rotation
 * to SESSION_SECRET rotation, which is the operator's existing
 * "rotate everything" lever and matches our threat model.
 *
 * On-disk format (base64 of `iv | authTag | ciphertext`):
 *   - 12 bytes nonce (recommended for GCM)
 *   - 16 bytes auth tag
 *   - N bytes ciphertext
 *
 * Tampering is detected by GCM auth-tag verification — `decryptSecret`
 * throws if the value was modified out-of-band. Callers MUST treat
 * decryption failure as "secret unavailable", never as "use empty string".
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { getSecretSync } from "./secrets/provider";

const ALGO = "aes-256-gcm";
const KEY_LEN = 32;
const IV_LEN = 12;
const TAG_LEN = 16;
const SALT = Buffer.from("vizshift.app_settings.v1");

/**
 * Derive the AES-256 key for an EXPLICIT secret value. Exists so the
 * SESSION_SECRET rotation CLI (`scripts/rotate-app-secret.ts`) can derive
 * both the old and the new key side by side; runtime code paths should
 * keep using `encryptSecret`/`decryptSecret`, which read the live
 * SESSION_SECRET (Task #416).
 */
export function deriveKeyFromSecret(secret: string): Buffer {
  if (!secret || secret.length < 16) {
    throw new Error(
      "SESSION_SECRET must be set and at least 16 chars to encrypt app_settings.",
    );
  }
  return scryptSync(secret, SALT, KEY_LEN);
}

function deriveKey(): Buffer {
  return deriveKeyFromSecret(getSecretSync("SESSION_SECRET") ?? "");
}

/** Encrypt with a pre-derived key (see `deriveKeyFromSecret`). */
export function encryptSecretWithKey(key: Buffer, plaintext: string): string {
  if (typeof plaintext !== "string") {
    throw new Error("encryptSecret expects a string");
  }
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv(ALGO, key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ct]).toString("base64");
}

/**
 * Decrypt with a pre-derived key. GCM auth-tag verification makes this a
 * reliable "was it encrypted under THIS key?" oracle: a wrong key throws,
 * it can never return garbage plaintext.
 */
export function decryptSecretWithKey(key: Buffer, payload: string): string {
  const buf = Buffer.from(payload, "base64");
  if (buf.length < IV_LEN + TAG_LEN + 1) {
    throw new Error("decryptSecret: payload too short");
  }
  const iv = buf.subarray(0, IV_LEN);
  const tag = buf.subarray(IV_LEN, IV_LEN + TAG_LEN);
  const ct = buf.subarray(IV_LEN + TAG_LEN);
  const decipher = createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
}

export function encryptSecret(plaintext: string): string {
  return encryptSecretWithKey(deriveKey(), plaintext);
}

export function decryptSecret(payload: string): string {
  return decryptSecretWithKey(deriveKey(), payload);
}

/** Mask a secret for display: show last 4 chars only. */
export function maskSecret(plaintext: string): string {
  if (!plaintext) return "";
  if (plaintext.length <= 8) return "••••" + plaintext.slice(-2);
  return "••••••••" + plaintext.slice(-4);
}
