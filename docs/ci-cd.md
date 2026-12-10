# CI/CD pipeline

VizShift uses GitHub Actions for continuous integration and tag-triggered
releases. The platform choice is documented in
[`./architecture/adr-001-ci-platform.md`](./architecture/adr-001-ci-platform.md).

This document is for operators and reviewers. Read it when:

- A PR check is red and you need to know which gate failed and why.
- You're cutting a release tag and want to know what gets published.
- A security team is asking how to verify the signed image
  and consume the SBOM.
- A Semgrep or Trivy finding is a false positive and you need to suppress
  it without weakening the gate.

## Pipeline layout

```
PR / push to main                    tag push (v*.*.*)
─────────────────                    ─────────────────
.github/workflows/ci.yml             .github/workflows/release.yml
  │                                    │
  ├─► quality (sequential, fail-fast)  ├── gate    (re-runs ci.yml end-to-end)
  │     1. tsc                         │
  │     2. vitest (full suite)         └── publish
  │        + coverage + JUnit                build + push container image
  │     3. build                             cosign keyless sign
  │     4. preflight (config)                syft SBOM (SPDX + CycloneDX)
  │     5. npm audit (--omit=dev)            cosign attest SBOM
  │                                          release-notes.ts
  ├─► semgrep    (needs: quality)            create GitHub Release
  │
  ├─► trivy-fs   (needs: semgrep)
  │
  └─► trivy-image (needs: trivy-fs)
```

Each security gate `needs:` the previous one, so a `tsc` failure
short-circuits the entire pipeline — Semgrep, Trivy filesystem, and
Trivy container scans never start. This minimizes wasted CI minutes
and keeps the failure signal at the *first* broken gate rather than
hiding it under downstream noise.

Every job that produces SARIF (Semgrep, both Trivy steps) uploads to
GitHub code scanning so findings appear inline in the PR Files Changed
view.

## Gate semantics

| Gate              | Runs on   | Blocks merge? | What it catches                                                                                       |
| ----------------- | --------- | :-----------: | ----------------------------------------------------------------------------------------------------- |
| `tsc`             | every PR  |       ✅       | Type errors, missing imports, schema↔code drift.                                                       |
| `vitest`          | every PR  |       ✅       | Unit + integration test regressions. Coverage + JUnit emitted as artifacts.                            |
| `build`           | every PR  |       ✅       | esbuild failures, server bundle import errors.                                                         |
| `preflight`       | every PR  |       ✅       | `SESSION_SECRET` weakness, OIDC partial config, env-var typos. (DB / network checks deferred to host.) |
| `npm audit`       | every PR  |       ✅       | Production-tree CVEs at HIGH+ severity. Enforces threat-model **G11**.                                 |
| `semgrep`         | every PR  |       ✅       | OWASP Top 10 and TypeScript-specific anti-patterns. Findings at severity ERROR block.                  |
| `trivy-fs`        | every PR  |       ✅       | Filesystem CVEs (HIGH+, fixed) and committed secrets.                                                  |
| `trivy-image`     | every PR  |       ✅       | Container-image CVEs (HIGH+, fixed) against the multi-stage runtime layer.                             |
| `gate` (release)  | tag push  |       ✅       | Re-runs the full PR gate before publishing bytes.                                                      |
| `publish`         | tag push  |       ✅       | Builds + signs + SBOMs + publishes. Failure here aborts the release.                                   |
| `live-portal-probe` | weekly cron + manual |   n/a (scheduled)   | Unlocked published portal / anonymous source-zip access (the 2026-08-14 leak class), even between publishes. |

## Scheduled live-portal probe

`.github/workflows/live-portal-probe.yml` re-runs the manual post-publish
probe (`scripts/probe-live-portal.ts`, see
[`./operator-handoff.md`](./operator-handoff.md) §3) on a weekly cron
(Mondays 06:47 UTC — same cadence as the ci.yml audit drift guard) plus
`workflow_dispatch` for ad-hoc runs. It performs the **anonymous** checks
only: `GET /api/gate/status` must report `{"unlocked":false}` and
`GET`/`HEAD /api/download/source` must return 401 `GATE_LOCKED`.
`SHARED_GATE_PASSWORD` is deliberately never given to CI, so the probe's
optional unlock + zip-entry scan self-skips — that deeper scan remains a
manual post-publish duty.

- **Configuration:** set the repository *variable* `PRODUCTION_PORTAL_URL`
  (Settings → Secrets and variables → Actions → Variables) to the published
  portal's https URL. When unset, the run skips gracefully with a notice
  (green) — forks and pre-go-live checkouts don't fail runs they can't act on.
- **Per-run URL override (`probe_url` dispatch input):** when triggering
  manually via `workflow_dispatch`, you can fill in the `probe_url` field to
  probe a specific URL for that run only — it takes precedence over
  `PRODUCTION_PORTAL_URL` without changing the permanent variable. This is the
  mechanism for pointing a run at a staging instance.
- **Failure semantics:** any failed check exits non-zero and the scheduled
  run goes red — treat it as an incident (the published portal is serving
  gated content anonymously), not a flaky check. Republish with the gate
  fix; the deployed build is frozen until you do.

### Verifying the fail path against a staging instance

The integration tests in `scripts/probe-live-portal.integration.test.ts`
prove that the probe exits non-zero for every failure class (gate unlocked,
anonymous zip access, wrong error code, unreachable host). To also confirm
the red path appears in the GitHub Actions UI, follow these steps once as a
one-time operator acceptance check.

**Green path (PRODUCTION_PORTAL_URL set, gate locked):**
1. Ensure `PRODUCTION_PORTAL_URL` is set in Settings → Secrets and variables →
   Actions → Variables (the live portal's https URL).
2. Actions → **live-portal-probe** → **Run workflow** → leave `probe_url` blank
   → Run.
3. The run should complete **green** with three `PASS` lines in the log.

**Skipped path (no URL configured):**
1. Trigger from a fork where the variable is absent, or temporarily unset
   `PRODUCTION_PORTAL_URL`.
2. The `check configuration` step emits a `::notice title=live-portal-probe
   skipped::…` annotation and all subsequent steps are skipped; the run exits
   **green**.

**Red path (staging instance with gate disabled by local-mode configuration):**

The gate is enforced per-session (`req.session.gatePassed`); there is no
server-wide unlock toggle. The only configuration that makes ALL anonymous
requests (including the probe's fresh-session requests) observe
`{"unlocked":true}` is the **local single-user mode bypass** in
`server/middleware/gate.ts` — active when the app runs with the SQLite
provider AND neither `REPLIT_DEPLOYMENT` nor `PORTAL_ONLY=true` is present in
the environment. This is the exact code path that caused the 2026-08-14
incident.

To create a deliberate staging instance for the red-path test:

1. Deploy (or run locally with a public URL via ngrok/tunnel) an instance with:
   - `DB_PROVIDER=sqlite` (or omit `MSSQL_CONNECTION_STRING`)
   - `REPLIT_DEPLOYMENT` **not set** and `PORTAL_ONLY` **not set** (omit or
     set to any value other than `true`)
   
   In this configuration `gateBypassedByLocalMode()` returns `true`, so
   `GET /api/gate/status` returns `{"unlocked":true}` to every anonymous
   visitor — including the Actions probe.

2. Actions → **live-portal-probe** → **Run workflow** → paste the staging URL
   into `probe_url` → Run. (Leave `probe_url` blank afterward; the permanent
   `PRODUCTION_PORTAL_URL` variable is untouched.)

3. The probe step should exit **red** with output like:
   ```
   FAIL  GET /api/gate/status expected 200 {"unlocked":false}, got 200 {"unlocked":true} — the gate is NOT enforcing for anonymous visitors. Republish with the gate fix; the deployed build is frozen until you do.
   1 check(s) FAILED — the published portal is not safe.
   ```

4. Tear down (or reconfigure) the staging instance. Trigger the dispatch again
   with the same URL pointed at a properly-configured instance → the run goes
   **green**, confirming the probe correctly signals recovery.

> **Note:** calling `POST /api/gate/unlock` does NOT make the probe see an
> unlocked gate. Unlock is session-scoped — it sets `gatePassed` only on the
> calling session's cookie. The probe's requests arrive with a fresh
> session and will always observe `{"unlocked":false}` regardless of prior
> unlock calls.

`ignore-unfixed: true` is set on both Trivy scans — we don't want red
builds from CVEs with no upstream fix available. When a fix lands, the
build will go red and force the upgrade.

## Debugging a failure

### `tsc`
Open the run, click **quality → typecheck**. The error tail is the last
40 lines of `tsc` output. Reproduce locally with:

```bash
npm run check
```

### `vitest`

> **Why two `vitest run` invocations instead of `npm test`?** The task
> language references `npm test`, but `package.json` is frozen by
> project convention (see the fullstack-js skill — agents may not edit
> it). The CI test gate is therefore implemented as the equivalent of
> `npm test`: two runs that together cover the FULL suite — server +
> shared via `vitest.config.ts`, client via `vitest.config.client.ts`,
> both invoked through the lockfile-pinned local binary
> (`./node_modules/.bin/vitest`) so there is no runtime npx
> resolution. `scripts/ci-local.sh` mirrors this exact pattern.
The JUnit XML and the lcov coverage report are uploaded as the
`vitest-reports` artifact. Download from the run summary, open
`reports/junit/vitest-server.xml` (or `vitest-client.xml`) for the failing test name, then locally:

```bash
npx vitest run path/to/file.test.ts -t 'matching test name'
```

Three pre-existing failures are tolerated (tracked in `replit.md`):
2 in `server/routes/index.test.ts` (adDomain mocking from Task #60) +
1 flaky `brandingTheme.test.ts`. If a new failure shows up, treat it as
a regression.

### `build`
Build errors usually mean a `.ts` file imports something that exists at
type-level but not runtime (e.g. a type-only export referenced as a value).
Reproduce with:

```bash
npm run build
```

### `preflight`
Either a required env var is missing in CI, or `SESSION_SECRET` looks
like a placeholder. CI uses synthetic values (see `ci.yml` env block),
so the only way to fail this in CI is to add a new required env var to
`preflight.ts` without updating the workflow. Reproduce with:

```bash
MSSQL_CONNECTION_STRING='sqlserver://x' SESSION_SECRET='32+chars-strong' \
  npx tsx scripts/preflight.ts \
  --skip=mssql-reachable-and-seeded,audit-chain-verify,metrics-endpoint,api-health-endpoint,anchor-cookie-readable,anchor-out-dir-writable
```

### `npm audit`
Read the run output for the package and CVE id. Three resolution paths:

1. **Direct dep** — bump the version in `package.json`, run `npm install`.
2. **Transitive dep with available fix** — add an `overrides` entry in
   `package.json` (we already pin `lodash`, `minimatch`,
   `path-to-regexp`, `picomatch`, `rollup`, `undici` this way).
3. **No fix available** — open a `docs/security-audit-*.md` entry
   documenting the accepted risk and add the advisory id to a new
   `npm audit --omit=dev` ignore mechanism (we currently have none — if
   you need one, prefer pinning an override to a future-known-good
   version range).

### `semgrep`
SARIF upload makes findings appear in the PR's **Files Changed** tab.
For each finding decide:

- **Real**: fix the code.
- **False positive (rule-wide)**: add the rule ID to `.semgrepignore`
  with a comment explaining why. PR review must approve any
  `.semgrepignore` edit.
- **False positive (single line)**: append `// nosemgrep: <rule-id>
  reason: <one-liner>` to the offending line.

### `trivy-fs` / `trivy-image`
Output lists the package, installed version, fixed version, and CVE id.
Bump the dep (or the base image, for `trivy-image`) and re-push. For
HIGH+ CVEs that are genuinely not exploitable in our context, suppress
via a `.trivyignore` file at the repo root (one CVE id per line). PR
review must approve any `.trivyignore` edit and a justification belongs
in the `docs/security-audit-*.md` running log.

## Local mirror

Run the same gates locally before pushing:

```bash
./scripts/ci-local.sh
```

Skip individual gates with env vars (see the script header) — useful
when you know one gate is irrelevant to your change:

```bash
SKIP_SEMGREP=1 SKIP_TRIVY=1 ./scripts/ci-local.sh
```

`semgrep` and `trivy` are auto-skipped if the binaries aren't installed
locally (CI is the authoritative gate for those).

## Tagged release

```bash
# 1. Land your changes on main, ensure docs/changelog.md has an entry
#    for the new release (see existing entries for tone & format).
# 2. Cut an annotated tag — semver MAJOR.MINOR.PATCH, prefixed with v.
git tag -a v1.4.2 -m "Release v1.4.2"
git push origin v1.4.2

# 3. Watch the release workflow. On success it produces:
#    - A signed multi-arch image whose production identity is
#      <REGISTRY>/<IMAGE_NAME>@sha256:<64 lowercase hex characters>
#    - A GitHub Release with auto-generated notes from docs/changelog.md
#    - SBOM artifacts attached to the release (SPDX + CycloneDX)
#    - release-identity.json (digest ref, full commit, source tag, provenance URL)
#    - A cosign-attested SBOM on the image itself
```

Pre-release tags (e.g. `v1.4.2-rc.1`, `v1.4.2-beta.2`) are auto-marked
as **Prerelease** on the GitHub Release.

## Container image consumption (security teams)

The image is signed with [cosign](https://docs.sigstore.dev/cosign/overview/)
using GitHub Actions OIDC (no long-lived signing keys). Verify before
deploy:

```bash
cosign verify \
  --certificate-identity-regexp '^https://github\.com/.+/.+/\.github/workflows/release\.yml@refs/tags/.+$' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  <REGISTRY>/<IMAGE_NAME>@sha256:<64 lowercase hex characters>
```

Pull the SBOM attestation (proves the SBOM was produced by the release
workflow that built the image):

```bash
cosign verify-attestation \
  --type spdxjson \
  --certificate-identity-regexp '^https://github\.com/.+/.+/\.github/workflows/release\.yml@refs/tags/.+$' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  <REGISTRY>/<IMAGE_NAME>@sha256:<64 lowercase hex characters> \
  | jq -r '.payload | @base64d | fromjson | .predicate' \
  > vizshift-sbom.spdx.json
```

Or download the SBOM directly from the GitHub Release page —
`vizshift-sbom.spdx.json` (SPDX 2.3) and `vizshift-sbom.cdx.json`
(CycloneDX 1.5). Feed into the SCA tool of choice
(Mend / Black Duck / Snyk / Dependency-Track all consume both formats).

`release-identity.json` on the GitHub Release is the machine-readable source
of truth. Production deploys and rollbacks use only its
`imageDigestReference`; semver and `sha-<full-github-sha>` tags are published
only for registry discovery. A tag, including a full-SHA tag, is never a
production identity or rollback target. Use `scripts/helm-release.sh` as
documented in `docs/operator-handoff.md`; it always supplies `image.digest`,
uses atomic wait semantics (default timeout 10 minutes), rejects live/state
drift, verifies the resulting web and worker Deployment image references, and
only then emits before/after identity evidence.

## When the EARB asks "is CI enforced?"

Point them at:

1. This document (gate semantics + signature verification).
2. The branch-protection rule on `main` (must be configured in the repo
   Settings → Branches → `main`: require status checks to pass, require
   `quality / quality gates`, `semgrep / semgrep SAST`, `trivy-fs`, and
   `trivy-image / trivy container scan` all green).
3. ADR-001 for the platform decision.
4. `threat_model.md` G11 — the production tree must remain at 0
   critical / 0 high.

The branch-protection rule is **operator-supplied** (GitHub repo admin)
because it can't be defined in YAML committed to the repo. Set it up
once per fork.

## Renovate (security-only PRs)

`renovate.json` at the repo root is configured for **security-only**
PRs (Task #160, 2026-05-12, supersedes operator-handoff §4.5 manual
recipe):

- `extends: ["config:recommended"]` for sensible Renovate defaults.
- `packageRules` disables every regular update channel
  (`matchDatasources: ["*"]` → `enabled: false`) so day-to-day
  version-bump PRs don't flood the queue.
- `vulnerabilityAlerts.enabled: true` and `osvVulnerabilityAlerts: true`
  bypass the disable rule and **still raise PRs for CVE-flagged
  upgrades** (this is Renovate's documented bypass behavior — see
  https://docs.renovatebot.com/configuration-options/#vulnerabilityalerts).
- PRs land with labels `dependencies`, `security`,
  `renovate-vulnerability`, `priority/high`.
- Schedule: Mondays before 06:00 America/New_York; concurrent-PR
  limit 10, hourly limit 4 — fits a quiet release window.

To bring in non-security version bumps later (e.g. quarterly minor /
patch sweeps), flip the `enabled: false` rule to a date-windowed
allowlist; the security bypass keeps working unchanged.
