/**
 * scripts/go-live.ts — one-command production cutover for on-prem installs.
 *
 * Usage:
 *   npm run go-live               # patch .env for production + print next steps
 *   npm run go-live -- --dry-run  # print the plan without writing anything
 *
 * VizShift's production boot guard (validateProductionSecrets) refuses to
 * start until a handful of env vars are production-shaped. Historically
 * operators hand-edited .env to satisfy it. This script automates every item
 * the machine can decide, and prints precise instructions for the
 * (deliberately) manual rest:
 *
 *   automated: NODE_ENV=production
 *              WORKER_MODE=supervised (kept if already external)
 *              SESSION_SECRET generated when missing/too short
 *              SHARED_GATE_PASSWORD generated when missing/default/too short
 *   manual:    MSSQL_CONNECTION_STRING (points at YOUR SQL Server)
 *              UPLOAD_MODE choice when STORAGE_DRIVER=s3 (a documented
 *              security decision — see docs/encryption.md)
 *              HTTPS termination in front (the Secure session cookie)
 *
 * Local (embedded-database) installs never need this: `npm start` already
 * boots production-shaped with zero configuration. The script detects that
 * shape and says so instead of writing anything.
 *
 * Blockers are all-or-nothing: when any blocker exists NOTHING is written,
 * so a half-configured .env can never flip to production by accident.
 *
 * The deep compliance audit (Vault/KEK/SSO/sidecar posture) remains in
 * scripts/preflight-go-live.sh and the in-app Go-Live Readiness wizard —
 * this script only automates the boot-guard basics.
 */
import { randomBytes } from "crypto";
import {
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "fs";
import path from "path";
import { pathToFileURL } from "url";

// Kept in lock-step with server/services/secrets/provider.ts. Deliberately
// NOT imported: pulling server modules into a CLI boots the whole server
// (see .agents/memory/cli-server-import-boundary.md).
const DEFAULT_GATE = "vizshift";
const MIN_SESSION_SECRET_LEN = 32;
const MIN_GATE_LEN = 12;

/**
 * Atomic .env replacement: write the full content to a same-directory temp
 * file (0600 — it holds live secrets), fsync, then rename over the target.
 * A crash, ENOSPC, or interruption mid-write must leave the original .env
 * untouched: a truncated .env would fail the production boot guard on the
 * next `npm start` with no automatic way back.
 */
export function writeEnvAtomic(targetPath: string, content: string): void {
  const tmpPath = path.join(
    path.dirname(targetPath),
    `.env.go-live-tmp-${process.pid}-${randomBytes(4).toString("hex")}`,
  );
  let fd: number | undefined;
  try {
    fd = openSync(tmpPath, "w", 0o600);
    writeSync(fd, content, null, "utf8");
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    renameSync(tmpPath, targetPath);
  } catch (err) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        /* already closed */
      }
    }
    try {
      unlinkSync(tmpPath);
    } catch {
      /* nothing to clean up */
    }
    throw err;
  }
}

export interface GoLiveGenerators {
  sessionSecret: () => string;
  gatePassword: () => string;
}

const defaultGenerators: GoLiveGenerators = {
  sessionSecret: () => randomBytes(32).toString("hex"),
  // base64url → .env-safe and shell-safe; no quoting needed anywhere.
  gatePassword: () => randomBytes(24).toString("base64url").slice(0, 20),
};

export interface GoLivePlan {
  /** The patched .env text (equals the input when nothing changed). */
  text: string;
  changed: boolean;
  /** Human-readable list of what changed (secret values redacted). */
  changes: string[];
  /** Unmet requirements the script refuses to guess. Non-empty ⇒ nothing written. */
  blockers: string[];
  /** Post-run reminders that are always true for enterprise installs. */
  notes: string[];
  /** Set ONLY when a new gate password was generated — printed once. */
  generatedGatePassword?: string;
  /** True for the local/embedded-database shape that needs no go-live. */
  localMode: boolean;
}

function stripQuotes(v: string): string {
  const t = v.trim();
  if (
    t.length >= 2 &&
    ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))
  ) {
    return t.slice(1, -1);
  }
  return t;
}

/** Last assignment wins — matches dotenv's parse semantics. */
export function readEnvValue(text: string, key: string): string | undefined {
  const re = new RegExp(`^[ \\t]*(?:export[ \\t]+)?${key}[ \\t]*=(.*)$`, "gm");
  let value: string | undefined;
  for (let m = re.exec(text); m !== null; m = re.exec(text)) value = m[1];
  return value === undefined ? undefined : stripQuotes(value);
}

/** Replace every assignment of `key` (deterministic even with dupes) or append. */
export function upsertEnvValue(text: string, key: string, value: string): string {
  const re = new RegExp(`^([ \\t]*(?:export[ \\t]+)?${key}[ \\t]*=).*$`, "gm");
  if (re.test(text)) {
    return text.replace(re, `$1${value}`);
  }
  const sep = text.length === 0 || text.endsWith("\n") ? "" : "\n";
  return `${text}${sep}${key}=${value}\n`;
}

export function planGoLive(
  envText: string | null,
  gen: GoLiveGenerators = defaultGenerators,
): GoLivePlan {
  const original = envText ?? "";
  const changes: string[] = [];
  const blockers: string[] = [];
  const notes: string[] = [];

  const dbProvider = (readEnvValue(original, "DB_PROVIDER") ?? "").toLowerCase();
  const connStr = readEnvValue(original, "MSSQL_CONNECTION_STRING") ?? "";

  // ── Shape detection ─────────────────────────────────────────────────
  if (dbProvider === "" || dbProvider === "sqlite") {
    if (connStr) {
      // The server's own resolveDbProvider() refuses this ambiguity too.
      blockers.push(
        "MSSQL_CONNECTION_STRING is set but DB_PROVIDER is not 'mssql'. Enterprise mode is explicit — " +
          "add DB_PROVIDER=mssql to .env (or remove the connection string for a local install).",
      );
      return { text: original, changed: false, changes, blockers, notes, localMode: false };
    }
    return {
      text: original,
      changed: false,
      changes,
      blockers,
      notes: [
        "Local (embedded database) install detected — go-live is not needed.",
        "`npm start` already runs production-shaped with zero configuration.",
      ],
      localMode: true,
    };
  }

  if (dbProvider !== "mssql") {
    blockers.push(
      `DB_PROVIDER='${dbProvider}' is not a recognized provider (expected 'mssql' for enterprise installs, or unset/'sqlite' for local).`,
    );
    return { text: original, changed: false, changes, blockers, notes, localMode: false };
  }

  // ── Blockers the machine must not guess ─────────────────────────────
  if (!connStr) {
    blockers.push(
      "MSSQL_CONNECTION_STRING is missing. Point it at your SQL Server, e.g.\n" +
        "      MSSQL_CONNECTION_STRING=Server=sqlsrv01.example.internal,1433;Database=vizshift;User Id=vizshift;Password=...;Encrypt=true\n" +
        "    (./install.sh and setup.ps1 collect this interactively.)",
    );
  }

  const storageDriver = (readEnvValue(original, "STORAGE_DRIVER") ?? "").toLowerCase();
  if (storageDriver === "s3") {
    const uploadMode = (readEnvValue(original, "UPLOAD_MODE") ?? "").toLowerCase();
    const allowed = ["server_mediated", "presigned_put_with_sse_kms"];
    if (!allowed.includes(uploadMode)) {
      blockers.push(
        "STORAGE_DRIVER=s3 requires an explicit UPLOAD_MODE choice in production (Task #130 — a recorded security decision):\n" +
          "      UPLOAD_MODE=server_mediated              # app-layer envelope encryption (also set ENVELOPE_ENCRYPTION_ENABLED=true)\n" +
          "      UPLOAD_MODE=presigned_put_with_sse_kms   # bucket-side SSE-KMS (also set S3_SSE_KMS_KEY_ID)\n" +
          "    See docs/encryption.md § Browser-direct uploads.",
      );
    } else if (
      uploadMode === "presigned_put_with_sse_kms" &&
      !(readEnvValue(original, "S3_SSE_KMS_KEY_ID") ?? "").trim()
    ) {
      blockers.push(
        "UPLOAD_MODE=presigned_put_with_sse_kms requires S3_SSE_KMS_KEY_ID (the key id is pinned in the signed headers and referenced by the bucket policy).",
      );
    } else if (uploadMode === "server_mediated") {
      const flag = (readEnvValue(original, "ENVELOPE_ENCRYPTION_ENABLED") ?? "").toLowerCase();
      if (!["true", "1", "yes"].includes(flag)) {
        blockers.push(
          "UPLOAD_MODE=server_mediated requires ENVELOPE_ENCRYPTION_ENABLED=true — without it uploads would land in S3 as plaintext.",
        );
      }
    }
  }

  if (blockers.length > 0) {
    return { text: original, changed: false, changes, blockers, notes, localMode: false };
  }

  // ── Automated fixes ─────────────────────────────────────────────────
  let text = original;
  let generatedGatePassword: string | undefined;

  const sessionSecret = readEnvValue(text, "SESSION_SECRET") ?? "";
  if (sessionSecret.length < MIN_SESSION_SECRET_LEN) {
    text = upsertEnvValue(text, "SESSION_SECRET", gen.sessionSecret());
    changes.push(
      sessionSecret
        ? `SESSION_SECRET regenerated (was ${sessionSecret.length} chars; production requires ≥${MIN_SESSION_SECRET_LEN}) — existing sessions will be signed out`
        : "SESSION_SECRET generated (64 hex chars)",
    );
  }

  const gate = readEnvValue(text, "SHARED_GATE_PASSWORD") ?? "";
  if (gate.length < MIN_GATE_LEN || gate === DEFAULT_GATE) {
    generatedGatePassword = gen.gatePassword();
    text = upsertEnvValue(text, "SHARED_GATE_PASSWORD", generatedGatePassword);
    changes.push(
      gate
        ? "SHARED_GATE_PASSWORD replaced (was the default or too short for production)"
        : "SHARED_GATE_PASSWORD generated",
    );
  }

  const workerMode = (readEnvValue(text, "WORKER_MODE") ?? "").toLowerCase();
  if (workerMode !== "external" && workerMode !== "supervised") {
    text = upsertEnvValue(text, "WORKER_MODE", "supervised");
    changes.push(
      "WORKER_MODE=supervised — the app now runs and supervises its own conversion-worker child process (Task #124 satisfied; no second service to manage)",
    );
  } else if (workerMode === "external") {
    notes.push(
      "WORKER_MODE=external kept — remember to run your worker process(es): node dist/worker.cjs",
    );
  }

  const nodeEnv = (readEnvValue(text, "NODE_ENV") ?? "").toLowerCase();
  if (nodeEnv !== "production") {
    text = upsertEnvValue(text, "NODE_ENV", "production");
    changes.push("NODE_ENV=production");
  }

  notes.push(
    "Start with: npm start   (builds automatically on first run; keep it running under systemd, NSSM, or pm2)",
    "HTTPS: production marks the session cookie Secure — put your TLS-terminating reverse proxy (nginx/F5/IIS ARR) in front of port 5000, or sign-in will not persist.",
    "First run on an empty database shows a one-time admin-setup screen in the browser.",
    "Deeper audit any time: npx tsx scripts/doctor.ts, bash scripts/preflight-go-live.sh, and the in-app Go-Live page.",
  );

  return {
    text,
    changed: text !== original,
    changes,
    blockers,
    notes,
    generatedGatePassword,
    localMode: false,
  };
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const envPath = path.join(process.cwd(), ".env");
  const exists = existsSync(envPath);
  const original = exists ? readFileSync(envPath, "utf8") : null;

  const plan = planGoLive(original);

  const P = (s = "") => console.log(s);
  P();
  P("VizShift go-live — production boot-guard setup");
  P("================================================");

  if (plan.localMode) {
    P();
    for (const n of plan.notes) P(`  ${n}`);
    P();
    return;
  }

  if (plan.blockers.length > 0) {
    P();
    P("  Cannot go live yet — fix these first (nothing was changed):");
    P();
    for (const b of plan.blockers) P(`  ✗ ${b}`);
    P();
    P("  Then re-run: npm run go-live");
    process.exitCode = 1;
    return;
  }

  P();
  if (plan.changes.length === 0) {
    P("  .env is already production-shaped — nothing to change.");
  } else {
    for (const c of plan.changes) P(`  ✓ ${c}`);
    P();
    if (dryRun) {
      P("  DRY RUN — nothing written.");
    } else {
      if (exists) {
        const bakPath = `${envPath}.bak-go-live`;
        copyFileSync(envPath, bakPath);
        chmodSync(bakPath, 0o600); // the backup holds live secrets too
      }
      writeEnvAtomic(envPath, plan.text);
      P(`  Wrote .env${exists ? " (backup: .env.bak-go-live)" : ""}`);
    }
  }

  if (plan.generatedGatePassword && !dryRun) {
    P();
    P("  ── Download gate password (shown ONCE — store it in your password manager) ──");
    P(`       ${plan.generatedGatePassword}`);
    P("     Users enter it to download the source bundle; it lives in .env as SHARED_GATE_PASSWORD.");
  }

  P();
  P("  Next steps:");
  for (const n of plan.notes) P(`  • ${n}`);
  P();
}

const isDirectRun = (() => {
  const argv1 = process.argv[1];
  if (!argv1) return false;
  try {
    return (
      import.meta.url.toLowerCase() ===
      pathToFileURL(path.resolve(argv1)).href.toLowerCase()
    );
  } catch {
    return false;
  }
})();

if (isDirectRun) {
  main().catch((err) => {
    console.error(`go-live failed: ${(err as Error).message}`);
    process.exit(1);
  });
}
