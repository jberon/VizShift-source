# Testing — local + CI playbook

VizShift's test pyramid:

| Layer | Runner | Count | Where |
|-------|--------|-------|-------|
| Server unit + integration | vitest | ~2,650 | `server/**/*.test.ts`, `shared/**/*.test.ts`, `tests/**/*.test.ts` |
| Client component | vitest | varies | `client/src/**/*.test.{ts,tsx}` |
| Conversion-corpus golden | vitest | per-app | `tests/e2e/conversion-corpus.test.ts` |
| MSSQL-gated integration | vitest | 14 across 3 suites | `RUN_MSSQL_INTEGRATION=1` |
| **Browser e2e** (Playwright) | `@playwright/test` | 8 specs | `e2e/` |

## Running locally

### Unit + integration (vitest)

```bash
npm run check                                # tsc --noEmit
./node_modules/.bin/vitest run               # full suite
./node_modules/.bin/vitest run server/x.test # one file
```

The 14 MSSQL-gated tests (samlCacheProvider, storage/analytics,
storage/jobs.integration) auto-skip without `RUN_MSSQL_INTEGRATION=1`.
To run them locally, point at any reachable SQL Server:

```bash
RUN_MSSQL_INTEGRATION=1 \
  MSSQL_CONNECTION_STRING='Server=localhost,1433;Database=vizshift_dev;User Id=sa;Password=...;Encrypt=true;TrustServerCertificate=true' \
  ./node_modules/.bin/vitest run \
    server/auth/samlCacheProvider.test.ts \
    server/storage/analytics.test.ts \
    server/storage/jobs.integration.test.ts
```

The DB must already have the migration set applied
(`npm run db:push`).

### Browser e2e (Playwright)

One-time:

```bash
npx playwright install --with-deps chromium
```

On NixOS-style hosts (including Replit workspaces) the bundled Chromium can
fail with missing system libraries (`libglib` etc.). Install a system
chromium instead and point the suite at it:

```bash
export E2E_CHROMIUM_PATH="$(command -v chromium)"
npx playwright test
```

Run:

```bash
npx playwright test                          # all specs, chromium only locally
npx playwright test e2e/auth.spec.ts         # one file
npx playwright test --headed --project=chromium auth.spec.ts -g "lockout"
npx playwright show-report                   # open the HTML report
```

The `webServer` block in `playwright.config.ts` boots `npm run dev` on
port 5000 and waits on `/api/health` before any spec runs. To point at
an already-running instance:

```bash
E2E_BASE_URL=http://localhost:5000 npx playwright test
```

#### Spec gates

Two specs are opt-in because they touch real conversion + DB state:

- `conversion-happy-path.spec.ts` and `admin-actions.spec.ts` and
  `report-tabs.spec.ts` are gated by `E2E_RUN_CONVERSION=1`. Without
  it they `test.skip` cleanly.
- `visual-baselines.spec.ts` is not opt-in: standard CI runs the
  `visual-chromium` project in the same browser-test job as functional
  Chromium and Firefox. The functional projects exclude this file at
  discovery time and retain normal coverage for every nonvisual spec.
  `visual-chromium` uses a separate app process with a new temporary SQLite
  data directory, authentication bypassed, and no MSSQL connection, so
  immutable audit rows from mutating functional specs cannot affect it.
  Baselines live under
  `e2e/visual-baselines.spec.ts-snapshots/` and represent that freshly
  migrated, empty estate.

#### Reviewing and updating visual baselines

Visual diffs are sensitive to OS / font-renderer / browser-binary
versions. The canonical renderer is the pinned CI `ubuntu-24.04` runner with
Playwright 1.59.1 and Chrome for Testing 140.0.7339.16. The CI workflow
downloads that exact browser and passes its path through `E2E_CHROMIUM_PATH`;
the browser version and PNGs move together in a reviewed baseline change.
A local Nix render is useful for inspection, but CI's Ubuntu output remains
authoritative.
Baseline updates are an intentional review operation, never a normal-CI mode.
CI caches only the exact versioned browser archive, verifies its pinned
SHA-256 after every cache restore/download and again immediately before the
browser run, and extracts a fresh executable tree under `RUNNER_TEMP`.
The visual spec also waits for and hard-checks the bundled Inter Variable and
JetBrains Mono Variable fonts; a missing webfont fails rather than silently
falling back to a system font.

1. Use the same fresh isolated SQLite/auth-bypassed posture as the
   `visual-chromium` project. For an equivalent container environment use the
   package's exact Playwright version and the Chrome-for-Testing version pinned
   by `VISUAL_CHROMIUM_VERSION` in `.github/workflows/ci.yml`:
   ```bash
   docker run --rm -it -v "$PWD:/w" -w /w \
     mcr.microsoft.com/playwright:v1.59.1-noble bash
   export VISUAL_CHROMIUM_VERSION=140.0.7339.16
   export VISUAL_CHROMIUM_SHA256=ced1841af7400a153e23cef3e39a7f9247034a0f1ce845b36b22904920db63e2
   curl -fsSL --retry 5 \
     "https://storage.googleapis.com/chrome-for-testing-public/$VISUAL_CHROMIUM_VERSION/linux64/chrome-linux64.zip" \
     -o /tmp/chrome-linux64.zip
   echo "$VISUAL_CHROMIUM_SHA256  /tmp/chrome-linux64.zip" | sha256sum -c -
   unzip -q /tmp/chrome-linux64.zip -d /tmp/chrome-for-testing
   export E2E_CHROMIUM_PATH=/tmp/chrome-for-testing/chrome-linux64/chrome
   ```
2. Generate candidates only in this explicit review workflow:
   ```bash
   E2E_BASE_URL=http://127.0.0.1:9 \
     npx playwright test e2e/visual-baselines.spec.ts \
     --project=visual-chromium --update-snapshots
   ```
   The deliberately unused `E2E_BASE_URL` suppresses the functional server
   during a visual-only refresh; the managed visual server still starts on
   its distinct port and cannot touch functional or committed app data.
3. Inspect every old, new, and diff image artifact for redirects, overlays,
   loading states, errors, clipping, and unintended data. All three reviewed
   baseline PNGs must be committed, and review of all three diffs must be
   recorded in the change/PR evidence; never edit PNGs by hand.

Normal CI must never pass `--update-snapshots`: it compares against committed
baselines and fails on drift. A browser-version bump without regenerated,
reviewed PNGs is intentionally rejected by the same gate.

#### Adding a new spec

1. Create `e2e/<feature>.spec.ts`. Files under `e2e/` are automatically
   discovered by `playwright.config.ts` (`testDir: './e2e'`).
2. Use `data-testid` selectors over text/CSS — the conventions are
   pinned in the `fullstack-js` skill.
3. For anything that needs a logged-in session use the
   `loginViaApi` / `loginAsAdmin` helpers from
   `e2e/fixtures/auth.ts` — never type credentials in a spec other
   than `auth.spec.ts` itself.
4. If the spec needs server state (a job, an audit row, a setting),
   gate it with `test.skip(!process.env.E2E_RUN_CONVERSION, ...)` —
   keep the default-on suite hermetic.

#### Trace + report debugging

On CI failure two artifacts are uploaded:

- `playwright-report/` — HTML report, always uploaded (reviewers can
  see passing runs too).
- `test-results/` — traces / screenshots / videos, uploaded only on
  failure (cost control).

Locally:

```bash
npx playwright test --trace=on               # force trace for every test
npx playwright show-trace test-results/<spec>-<browser>/trace.zip
```

## CI

`.github/workflows/ci.yml`:

| Job | Runs | Gates |
|-----|------|-------|
| `quality` | tsc → vitest (server + client) → build → preflight → npm audit | every PR |
| `e2e` | `npx playwright test` (chromium + firefox) | `needs: [quality]` |
| `semgrep` | OWASP Top 10 + TypeScript SAST | `needs: [quality]` |
| `trivy-fs` | filesystem vuln + secret scan | `needs: [semgrep]` |
| `trivy-image` | container scan | `needs: [trivy-fs]` |

Both `quality` and `e2e` provision a fresh `vizshift_ci` /
`vizshift_e2e` database against the MSSQL 2022 service container and
run `scripts/mssql-migrate.ts` before tests.

Before bootstrapping either database, CI uses `scripts/wait-for-mssql.sh`.
For the equivalent local readiness check (with the host `sqlcmd` installed):

```bash
MSSQL_READY_PASSWORD='your-sa-password' bash scripts/wait-for-mssql.sh 2>&1 |
  tee mssql-readiness.log
```

The defaults are `localhost,1433`, user `sa`, 40 attempts, and a three-second
delay. `MSSQL_READY_ENDPOINT`, `MSSQL_READY_USER`, `MSSQL_READY_PASSWORD`,
`MSSQL_READY_QUERY`, `MSSQL_READY_ATTEMPTS`, and
`MSSQL_READY_DELAY_SECONDS` override them. The password is never printed.
On timeout, the helper preserves the final `sqlcmd` diagnostic; when
`MSSQL_CONTAINER_ID` is set it also prints container status/health and the
last 100 Docker log lines on a best-effort basis. Its combined stdout/stderr
is intentionally tee-friendly for a CI diagnostic artifact. A successful
probe is followed by a visible `SELECT @@VERSION` assertion.

The `quality` job also runs `scripts/mssql-smoke.ts` — a real-SQL-Server
drift guard for the enterprise-only branches (MERGE upserts,
`sp_getapplock`, DATEDIFF stats, the UPDLOCK/READPAST job-claim CTE) that
daily SQLite development never exercises. It re-runs on the weekly cron so
drift surfaces even when nothing is pushed. Local runbook:
`docs/mssql-smoke.md`.

## Fixture provenance

| Fixture | Source | Used by |
|---------|--------|---------|
| `tests/fixtures/qlik-corpus/*` | hand-built synthetic apps; manifest documents each | `conversion-corpus.test.ts` |
| `e2e/fixtures/tiny.qvf` | synthetic minimal placeholder | `conversion-happy-path.spec.ts` |

Real customer dashboards are NEVER checked into fixtures — see the
`docs/operations.md` PHI handling section.
