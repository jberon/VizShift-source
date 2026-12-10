/**
 * Live-portal security probe — run after EVERY republish.
 *
 *   npx tsx scripts/probe-live-portal.ts https://<production-host>
 *
 * Why this exists: the 2026-08-14 incident (shared-password gate silently
 * disabled on the published portal, source zip with the live SQLite DB
 * served to anonymous visitors) was only found by a manual curl probe.
 * Dev behavior proves NOTHING about the published instance — the build
 * AND the secrets freeze at publish time — so the only trustworthy check
 * is an anonymous probe against the LIVE production URL.
 *
 * What it checks (read-only; never weakens anything server-side):
 *   1. Anonymous GET  /api/gate/status      → { "unlocked": false }
 *   2. Anonymous GET  /api/download/source  → 401 with code GATE_LOCKED
 *   3. Anonymous HEAD /api/download/source  → 401
 *   4. (optional) When SHARED_GATE_PASSWORD is set in the environment:
 *      unlocks the gate (POST /api/gate/unlock with the
 *      X-Requested-With: XMLHttpRequest header — CSRF 403s it otherwise),
 *      downloads the source zip with the session cookie, and scans EVERY
 *      entry name for instance-data leaks (.data/, data/, .agents/,
 *      test-results/, playwright-report/, *.db / *.sqlite* / -wal / -shm /
 *      -journal, .env*). Checking zip magic bytes is NOT enough — the
 *      leak class lives in the entry list.
 *
 * Exit code 0 = all checks passed. Non-zero = violation or probe error,
 * with a clear message naming the failing check.
 */
import "../server/loadEnv";
import {
  RUNTIME_STATE_DIRS,
  RUNTIME_STATE_TOP_LEVEL_DIRS,
  RUNTIME_STATE_FILE_PATTERNS,
} from "../shared/sourceZipExclusions";

/**
 * Zero-dependency zip entry listing: walk the central directory (found via
 * the End Of Central Directory record). We only need entry NAMES, so a full
 * unzip library would be overkill — and the only one in node_modules is a
 * transitive dep we shouldn't rely on.
 */
function listZipEntries(buf: Buffer): string[] {
  // Find EOCD (signature 0x06054b50) scanning backwards; the record is at
  // least 22 bytes and the comment can be up to 65535 bytes long.
  const minEocd = 22;
  const scanStart = Math.max(0, buf.length - minEocd - 65535);
  let eocd = -1;
  for (let i = buf.length - minEocd; i >= scanStart; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("zip: End Of Central Directory record not found");
  const count = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error(`zip: bad central directory entry signature at ${offset}`);
    }
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    names.push(buf.subarray(offset + 46, offset + 46 + nameLen).toString("utf8"));
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

const RED = "\x1b[31m";
const GREEN = "\x1b[32m";
const YELLOW = "\x1b[33m";
const RESET = "\x1b[0m";

let failures = 0;

function pass(msg: string): void {
  console.log(`${GREEN}PASS${RESET}  ${msg}`);
}

function fail(msg: string): void {
  failures++;
  console.error(`${RED}FAIL${RESET}  ${msg}`);
}

function info(msg: string): void {
  console.log(`${YELLOW}info${RESET}  ${msg}`);
}

/**
 * Zip entry names that must NEVER appear in the public source download.
 * The forbidden lists are IMPORTED from shared/sourceZipExclusions.ts —
 * the same module server/routes/download.ts builds its EXCLUDE lists
 * from — so the probe can never silently drift behind the server. The
 * shared module is pure (no server imports), so importing it here does
 * not boot the server (see .agents/memory/cli-server-import-boundary.md).
 */
export const FORBIDDEN_SEGMENTS = new Set<string>(RUNTIME_STATE_DIRS);

export const FORBIDDEN_TOP_LEVEL_DIRS = new Set<string>(RUNTIME_STATE_TOP_LEVEL_DIRS);

export const FORBIDDEN_BASENAME_PATTERNS: readonly RegExp[] = RUNTIME_STATE_FILE_PATTERNS;

export function entryViolations(entryPath: string): string | null {
  const normalized = entryPath.replace(/\\/g, "/").replace(/^\/+/, "");
  const segments = normalized.split("/").filter((s) => s.length > 0);
  if (segments.length > 0 && FORBIDDEN_TOP_LEVEL_DIRS.has(segments[0])) {
    return `forbidden top-level directory ${segments[0]}/`;
  }
  for (const seg of segments) {
    if (FORBIDDEN_SEGMENTS.has(seg)) {
      return `forbidden directory segment ${seg}/`;
    }
  }
  const base = segments[segments.length - 1] ?? normalized;
  for (const pat of FORBIDDEN_BASENAME_PATTERNS) {
    if (pat.test(base)) return `forbidden file pattern ${pat}`;
  }
  return null;
}

async function fetchOrDie(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { redirect: "manual", ...init });
  } catch (err) {
    fail(`request to ${url} failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

async function main(): Promise<void> {
  const rawUrl = process.argv[2];
  if (!rawUrl) {
    console.error(
      "Usage: npx tsx scripts/probe-live-portal.ts https://<production-host>\n" +
        "Set SHARED_GATE_PASSWORD in the environment to also verify the zip contents.",
    );
    process.exit(2);
  }
  const base = rawUrl.replace(/\/+$/, "");
  info(`probing ${base} (anonymous)`);

  // 1. Gate must report locked to an anonymous visitor.
  const statusRes = await fetchOrDie(`${base}/api/gate/status`);
  let statusBody: unknown = null;
  try {
    statusBody = await statusRes.json();
  } catch {
    /* handled below */
  }
  if (
    statusRes.status === 200 &&
    statusBody !== null &&
    typeof statusBody === "object" &&
    (statusBody as { unlocked?: unknown }).unlocked === false
  ) {
    pass("GET /api/gate/status → 200 {\"unlocked\":false}");
  } else {
    fail(
      `GET /api/gate/status expected 200 {"unlocked":false}, got ${statusRes.status} ` +
        `${JSON.stringify(statusBody)} — the gate is NOT enforcing for anonymous visitors. ` +
        `Republish with the gate fix; the deployed build is frozen until you do.`,
    );
  }

  // 2/3. Source download must be 401 GATE_LOCKED anonymously (GET and HEAD).
  const getRes = await fetchOrDie(`${base}/api/download/source`);
  if (getRes.status === 401) {
    let code: string | undefined;
    try {
      code = ((await getRes.json()) as { code?: string }).code;
    } catch {
      /* body optional */
    }
    if (code === "GATE_LOCKED") {
      pass("GET /api/download/source → 401 GATE_LOCKED");
    } else {
      fail(`GET /api/download/source → 401 but code=${code ?? "<none>"}, expected GATE_LOCKED`);
    }
  } else {
    fail(
      `GET /api/download/source expected 401, got ${getRes.status} — anonymous visitors can ` +
        `reach the source zip. This is the 2026-08-14 leak class; treat as an incident.`,
    );
  }

  const headRes = await fetchOrDie(`${base}/api/download/source`, { method: "HEAD" });
  if (headRes.status === 401) {
    pass("HEAD /api/download/source → 401");
  } else {
    fail(`HEAD /api/download/source expected 401, got ${headRes.status}`);
  }

  // 4. Optional: unlock and scan zip entries for instance-data leaks.
  const gatePassword = process.env.SHARED_GATE_PASSWORD;
  let zipScanRan = false;
  if (!gatePassword) {
    info(
      "SHARED_GATE_PASSWORD not set — skipping zip-content scan. Set it to also verify " +
        "the downloaded source zip contains no instance data.",
    );
  } else {
    const unlockRes = await fetchOrDie(`${base}/api/gate/unlock`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        // CSRF middleware rejects state-changing requests without this.
        "X-Requested-With": "XMLHttpRequest",
      },
      body: JSON.stringify({ password: gatePassword }),
    });
    if (unlockRes.status !== 200) {
      fail(
        `POST /api/gate/unlock → ${unlockRes.status}; cannot scan zip. If 401, the local ` +
          `SHARED_GATE_PASSWORD does not match the DEPLOYED one (secrets freeze at publish ` +
          `time — a rotated secret needs a republish). If 403, the CSRF header was rejected.`,
      );
    } else {
      const cookies = unlockRes.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .join("; ");
      if (!cookies) {
        fail("unlock succeeded but no session cookie was returned; cannot scan zip");
      } else {
        info("gate unlocked for this session — downloading source zip for entry scan");
        const zipRes = await fetchOrDie(`${base}/api/download/source`, {
          headers: { Cookie: cookies },
        });
        if (zipRes.status !== 200) {
          fail(`unlocked GET /api/download/source expected 200, got ${zipRes.status}`);
        } else {
          const buf = Buffer.from(await zipRes.arrayBuffer());
          if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
            fail(`downloaded body is not a zip (${buf.length} bytes)`);
          } else {
            zipScanRan = true;
            const entries = listZipEntries(buf);
            const violations: string[] = [];
            for (const entryPath of entries) {
              const violation = entryViolations(entryPath);
              if (violation) violations.push(`${entryPath} (${violation})`);
            }
            if (violations.length === 0) {
              pass(
                `source zip clean — ${entries.length} entries, no .data/, data/, .agents/, ` +
                  `test-results/, playwright-report/, *.db/*.sqlite*, or .env entries`,
              );
            } else {
              fail(
                `source zip LEAKS instance data (${violations.length} entr${
                  violations.length === 1 ? "y" : "ies"
                }):\n        ` + violations.slice(0, 50).join("\n        "),
              );
            }
          }
        }
      }
    }
  }

  if (failures > 0) {
    console.error(`\n${RED}${failures} check(s) FAILED${RESET} — the published portal is not safe.`);
    process.exit(1);
  }
  if (zipScanRan) {
    console.log(`\n${GREEN}All live-portal checks passed (gate enforcement + zip-content scan).${RESET}`);
  } else {
    console.log(
      `\n${GREEN}Gate-enforcement checks passed.${RESET} ${YELLOW}Zip-content scan was SKIPPED${RESET} ` +
        `(no SHARED_GATE_PASSWORD) — this run does NOT vouch for the source zip's contents.`,
    );
  }
}

// Only run when executed directly (tests import the pure helpers above).
const invokedDirectly = process.argv[1]?.endsWith("probe-live-portal.ts");
if (invokedDirectly) {
  main().catch((err) => {
    console.error(`${RED}probe crashed:${RESET}`, err);
    process.exit(1);
  });
}
