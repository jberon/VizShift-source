#!/usr/bin/env tsx
/**
 * Task #416 — SESSION_SECRET rotation for `app_settings` ciphertext.
 *
 * `secretCrypto` derives its AES-256-GCM key from SESSION_SECRET, so
 * rotating the secret used to silently strand every encrypted
 * `app_settings` row (OpenAI API key, probe credentials, readiness
 * snapshot, …): decryption would fail until an admin re-entered each
 * value by hand. This script re-wraps them in place:
 *
 *   SESSION_SECRET_OLD=<previous> SESSION_SECRET=<new> \
 *     npx tsx scripts/rotate-app-secret.ts [--dry-run] [--limit=N]
 *
 * Per-row classification (GCM auth tags make key tests exact — a wrong
 * key throws, it can never yield garbage plaintext):
 *   - decrypts under the NEW key   → already current (skip; idempotent)
 *   - decrypts under the OLD key   → decrypt + re-encrypt + save
 *   - neither, looks like GCM blob → "unreadable ciphertext": left
 *     UNTOUCHED and reported loudly (encrypted under some third secret —
 *     exit 1 so the operator investigates before proceeding)
 *   - neither, not ciphertext      → plaintext row (several settings are
 *     stored unencrypted by design, e.g. measure-fidelity toggles): left
 *     untouched, counted for the report.
 *
 * Failure-safe: rows are re-written one at a time and the classification
 * is idempotent, so a crash mid-run is fixed by simply re-running with
 * the same env (already-rewrapped rows classify as "already current").
 *
 * Every REAL (non-dry-run) run appends a tamper-evident `secret_rotated`
 * audit row (details.op = "app_settings_rewrap") with counts — and the
 * append is REQUIRED: if the audit chain write fails the script exits
 * non-zero so a rotation can never happen off the record. Dry runs write
 * no audit row (they change nothing).
 *
 * Full runbook: docs/secrets.md § "Rotating SESSION_SECRET".
 */
import "../server/loadEnv.js";
import { storage } from "../server/storage/index.js";
import { appendAuditLog } from "../server/audit/chain.js";
import {
  deriveKeyFromSecret,
  encryptSecretWithKey,
  decryptSecretWithKey,
} from "../server/services/secretCrypto.js";

interface Args {
  dryRun: boolean;
  limit: number | null;
}

function parseArgs(argv: string[]): Args {
  const out: Args = { dryRun: false, limit: null };
  for (const a of argv.slice(2)) {
    if (a === "--dry-run") out.dryRun = true;
    else if (a.startsWith("--limit=")) out.limit = parseInt(a.split("=")[1], 10);
    else if (a === "--help" || a === "-h") {
      console.log(
        "Usage: SESSION_SECRET_OLD=<previous> SESSION_SECRET=<new> npx tsx scripts/rotate-app-secret.ts [--dry-run] [--limit=N]",
      );
      process.exit(0);
    } else {
      console.error(`Unknown arg: ${a}`);
      process.exit(5);
    }
  }
  return out;
}

/** GCM payload sniff: base64 decoding to at least iv(12)+tag(16)+1 bytes. */
function looksLikeCiphertext(value: string): boolean {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 !== 0) {
    return false;
  }
  return Buffer.from(value, "base64").length >= 29;
}

export interface RewrapResult {
  dryRun: boolean;
  scanned: number;
  rewrapped: number;
  alreadyCurrent: number;
  plaintextOrForeign: number;
  /** Keys whose value looks like a GCM blob but neither secret opens it. */
  unreadableCiphertext: string[];
}

export async function rewrapAppSettings(opts: {
  oldSecret: string;
  newSecret: string;
  dryRun: boolean;
  limit?: number | null;
  log?: (line: string) => void;
}): Promise<RewrapResult> {
  const log = opts.log ?? ((line: string) => console.log(line));
  if (opts.oldSecret === opts.newSecret) {
    throw new Error(
      "SESSION_SECRET_OLD and SESSION_SECRET are identical — nothing to rotate.",
    );
  }
  // Derive each key ONCE (scrypt is deliberately slow).
  const oldKey = deriveKeyFromSecret(opts.oldSecret);
  const newKey = deriveKeyFromSecret(opts.newSecret);

  const all = await storage.listAppSettingsWithPrefix("");
  const rows = opts.limit != null ? all.slice(0, opts.limit) : all;

  const result: RewrapResult = {
    dryRun: opts.dryRun,
    scanned: rows.length,
    rewrapped: 0,
    alreadyCurrent: 0,
    plaintextOrForeign: 0,
    unreadableCiphertext: [],
  };

  for (const row of rows) {
    let plaintext: string | null = null;
    try {
      decryptSecretWithKey(newKey, row.value);
      result.alreadyCurrent += 1;
      continue;
    } catch {
      /* not under the new key — try the old one */
    }
    try {
      plaintext = decryptSecretWithKey(oldKey, row.value);
    } catch {
      if (looksLikeCiphertext(row.value)) {
        result.unreadableCiphertext.push(row.key);
        log(
          `!! ${row.key}: looks encrypted but neither secret opens it — LEFT UNTOUCHED (investigate before relying on this setting)`,
        );
      } else {
        result.plaintextOrForeign += 1;
      }
      continue;
    }
    if (opts.dryRun) {
      log(`(dry-run) would re-wrap ${row.key}`);
      result.rewrapped += 1;
      continue;
    }
    await storage.setAppSetting(
      row.key,
      encryptSecretWithKey(newKey, plaintext),
      "rotate-app-secret",
    );
    result.rewrapped += 1;
    log(`re-wrapped ${row.key}`);
  }

  if (!opts.dryRun) {
    // REQUIRED audit append: a real rotation must never happen off the
    // record. If this throws, the rewrapped rows are already saved and a
    // re-run (all "already current") retries the audit write.
    await appendAuditLog({
      action: "secret_rotated",
      jobId: null,
      userId: null,
      username: "rotate-app-secret",
      ipAddress: null,
      userAgent: null,
      details: {
        op: "app_settings_rewrap",
        scanned: result.scanned,
        rewrapped: result.rewrapped,
        alreadyCurrent: result.alreadyCurrent,
        plaintextOrForeign: result.plaintextOrForeign,
        unreadableCiphertext: result.unreadableCiphertext.length,
        unreadableKeys: result.unreadableCiphertext.slice(0, 25),
      },
    });
  }

  return result;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv);
  const oldSecret = process.env.SESSION_SECRET_OLD ?? "";
  const newSecret = process.env.SESSION_SECRET ?? "";
  if (!oldSecret) {
    console.error(
      "SESSION_SECRET_OLD is required (the PREVIOUS secret). Pass it via env — never as a CLI arg (args land in shell history / process listings).",
    );
    process.exit(5);
  }
  if (!newSecret) {
    console.error("SESSION_SECRET (the NEW secret) is required via env.");
    process.exit(5);
  }
  const result = await rewrapAppSettings({
    oldSecret,
    newSecret,
    dryRun: args.dryRun,
    limit: args.limit,
  });
  console.log(JSON.stringify(result, null, 2));
  if (result.unreadableCiphertext.length > 0) process.exit(1);
}

if (process.argv[1] && process.argv[1].endsWith("rotate-app-secret.ts")) {
  main().catch((err) => {
    console.error("rotation failed:", (err as Error).message);
    process.exit(1);
  });
}
