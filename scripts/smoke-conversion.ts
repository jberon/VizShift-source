#!/usr/bin/env tsx
/**
 * End-to-end conversion smoke test — Task #143.
 *
 * Uploads `e2e/fixtures/tiny.qvf` to a running VizShift instance, polls
 * `/api/jobs/:id` until the job reaches a terminal state, then asserts:
 *
 *   1. status is `completed` (or `completed_unverified` when sidecars
 *      are down — both prove the conversion engine itself is healthy);
 *   2. `GET /api/download/:id` returns a non-empty buffer whose first
 *      4 bytes are the ZIP magic `PK\x03\x04` (PBIX is a ZIP container).
 *
 * Usage:
 *
 *   SMOKE_BASE_URL=http://localhost:5000 \
 *   SMOKE_USERNAME=smoke-user \
 *   SMOKE_PASSWORD='Smoke!Test1234' \
 *   npx tsx scripts/smoke-conversion.ts
 *
 * Defaults: base URL `http://localhost:5000`. The account must ALREADY
 * exist — open self-registration was removed in Task #279, so provision
 * the smoke user first (e.g. `npx tsx scripts/e2e-bootstrap.ts`, or an
 * admin invite link) and pass its credentials via SMOKE_USERNAME /
 * SMOKE_PASSWORD.
 *
 * Exit code 0 = pass. Non-zero with a clear stderr line = fail.
 *
 * Designed to run against `npm run dev` for pre-deploy gating; the
 * preflight script (`scripts/preflight-go-live.sh`) calls this when
 * `SMOKE_BASE_URL` is set in the environment.
 */
import { readFileSync, existsSync } from "fs";
import { resolve } from "path";

const BASE_URL = (process.env.SMOKE_BASE_URL ?? "http://localhost:5000").replace(/\/$/, "");
const USERNAME = process.env.SMOKE_USERNAME ?? "smoke-user";
const PASSWORD = process.env.SMOKE_PASSWORD ?? "Smoke!Test1234";
const FIXTURE = resolve(process.cwd(), "e2e/fixtures/tiny.qvf");
const POLL_INTERVAL_MS = 2_000;
const POLL_TIMEOUT_MS = 5 * 60_000; // 5 min

function log(msg: string): void {
  console.log(`[smoke] ${msg}`);
}

function fail(msg: string, extra?: unknown): never {
  console.error(`[smoke] FAIL — ${msg}`);
  if (extra !== undefined) console.error(extra);
  process.exit(1);
}

interface Cookies {
  cookie: string;
}

function captureCookies(res: Response, prior: Cookies | null): Cookies {
  // Node's fetch exposes `set-cookie` via getSetCookie() (undici).
  type SetCookieResponse = Response & { headers: Headers & { getSetCookie?: () => string[] } };
  const setCookies = (res as SetCookieResponse).headers.getSetCookie?.() ?? [];
  if (setCookies.length === 0) return prior ?? { cookie: "" };
  const jar = new Map<string, string>();
  if (prior) {
    for (const part of prior.cookie.split(";").map((s) => s.trim()).filter(Boolean)) {
      const eq = part.indexOf("=");
      if (eq > 0) jar.set(part.slice(0, eq), part.slice(eq + 1));
    }
  }
  for (const sc of setCookies) {
    const first = sc.split(";")[0];
    const eq = first.indexOf("=");
    if (eq > 0) jar.set(first.slice(0, eq).trim(), first.slice(eq + 1).trim());
  }
  return {
    cookie: Array.from(jar.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join("; "),
  };
}

async function main(): Promise<void> {
  if (!existsSync(FIXTURE)) {
    fail(`fixture not found at ${FIXTURE} — is e2e/fixtures/tiny.qvf checked in?`);
  }
  const fixtureBytes = readFileSync(FIXTURE);
  log(`base=${BASE_URL} fixture=${FIXTURE} size=${fixtureBytes.length}B`);

  // 1. Health probe before we do anything destructive.
  const healthRes = await fetch(`${BASE_URL}/api/health`);
  if (!healthRes.ok && healthRes.status !== 503) {
    fail(`/api/health unreachable: HTTP ${healthRes.status}`);
  }
  const health = (await healthRes.json()) as { status: string };
  log(`health.status=${health.status}`);

  // 2. Login with an EXISTING local user. Open self-registration was removed
  //    in Task #279 (accounts come from first-run bootstrap, admin invite
  //    links, or SSO JIT), so the smoke account must be pre-provisioned —
  //    e.g. via `npx tsx scripts/e2e-bootstrap.ts` or an admin invite —
  //    and passed in via SMOKE_USERNAME / SMOKE_PASSWORD.
  let cookies: Cookies = { cookie: "" };
  const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Requested-With": "XMLHttpRequest",
      Cookie: cookies.cookie,
    },
    body: JSON.stringify({ username: USERNAME, password: PASSWORD }),
  });
  if (!loginRes.ok) {
    const t = await loginRes.text();
    fail(`login failed: HTTP ${loginRes.status}`, t);
  }
  cookies = captureCookies(loginRes, cookies);
  log(`logged in as ${USERNAME}`);

  // 4. Upload fixture via multipart/form-data.
  const form = new FormData();
  form.append(
    "file",
    new Blob([new Uint8Array(fixtureBytes)], { type: "application/octet-stream" }),
    "tiny.qvf",
  );
  const upRes = await fetch(`${BASE_URL}/api/upload`, {
    method: "POST",
    headers: {
      "X-Requested-With": "XMLHttpRequest",
      Cookie: cookies.cookie,
    },
    body: form,
  });
  if (!upRes.ok) {
    const t = await upRes.text();
    fail(`upload failed: HTTP ${upRes.status}`, t);
  }
  const upBody = (await upRes.json()) as { id?: string; jobId?: string };
  const jobId = upBody.id ?? upBody.jobId;
  if (!jobId) fail(`upload returned no job id`, upBody);
  log(`upload accepted, jobId=${jobId}`);

  // 5. Poll until terminal.
  const start = Date.now();
  let lastStatus = "";
  for (;;) {
    if (Date.now() - start > POLL_TIMEOUT_MS) {
      fail(`timed out after ${POLL_TIMEOUT_MS / 1000}s; last status=${lastStatus}`);
    }
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
    const r = await fetch(`${BASE_URL}/api/jobs/${jobId}`, {
      headers: { Cookie: cookies.cookie },
    });
    if (!r.ok) {
      log(`poll non-2xx: HTTP ${r.status} (will retry)`);
      continue;
    }
    const j = (await r.json()) as { status: string; errorMessage?: string };
    if (j.status !== lastStatus) {
      log(`status: ${j.status}`);
      lastStatus = j.status;
    }
    if (j.status === "failed") fail(`job failed: ${j.errorMessage ?? "(no message)"}`);
    if (j.status === "completed" || j.status === "completed_unverified") break;
  }

  // 6. Download PBIX, verify ZIP magic.
  const dlRes = await fetch(`${BASE_URL}/api/download/${jobId}`, {
    headers: { Cookie: cookies.cookie },
  });
  if (!dlRes.ok) fail(`download failed: HTTP ${dlRes.status}`);
  const buf = Buffer.from(await dlRes.arrayBuffer());
  if (buf.length < 4) fail(`download body too short: ${buf.length}B`);
  if (buf[0] !== 0x50 || buf[1] !== 0x4b || buf[2] !== 0x03 || buf[3] !== 0x04) {
    fail(
      `download body is not a ZIP — first 4 bytes 0x${buf
        .subarray(0, 4)
        .toString("hex")} (PBIX should start with 504b0304)`,
    );
  }
  log(`PBIX downloaded, size=${buf.length}B, ZIP magic OK`);
  log(`PASS — end-to-end conversion smoke succeeded in ${Math.round((Date.now() - start) / 1000)}s`);
}

main().catch((e) => fail((e as Error).message, e));
