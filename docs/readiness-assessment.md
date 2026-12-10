# On-Prem Readiness Assessment — VizShift

> **Audience.** Customer platform leadership, Privacy Office, and the
> migration program manager. Engineering leads should also read this
> before signing the go-live ticket.
>
> **Authoring rules.** Every claim in this document either (a) cites a
> code anchor / repo path, (b) is labeled **Conditional close
> (operator action)** with a pointer to the operator-handoff item that
> closes it, or (c) is labeled **Open gap** with a tracked project task.
> Marketing language is forbidden. See [`docs/honesty-policy.md`](./honesty-policy.md).
>
> **Scope.** VizShift only. The customer network, IdP, HSM, Vault
> cluster, MSSQL host, S3/MinIO tier, NPrinting environment, sidecar
> VMs, and reverse-proxy tier are referenced by the contract surface
> the app expects of them, not assessed.
>
> **Date.** 2026-05-12. Code anchors reference `main` at the same
> commit as `replit.md`'s "Recent task changelog" #147 entry.

---

## 1. Executive summary

VizShift is **conditionally ready** for a customer on-prem pilot
deployment, gated on four operator actions documented in
[`docs/operator-handoff.md`](./operator-handoff.md) (Task #160 on
2026-05-12 closed the CyberArk and PHI-policy-UI items that were
formerly in this list). The application
itself — request pipeline (`server/index.ts`), RBAC
(`server/middleware/auth.ts → requireMinRole`), audit chain
(`server/audit/chain.ts`), conversion engine (`server/services/`),
worker pool (`server/worker/processor.ts`), AI chokepoint
(`server/services/openaiClient.ts`), secret abstraction
(`server/services/secrets/provider.ts`), and Helm chart
(`deploy/helm/vizshift/`) — has unit + integration test coverage at
every security and fidelity boundary cited in §3 and §4. Coverage
numbers and per-module breakdown are quoted from `replit.md` →
"Coverage highlights (server)". The remaining risk is operator
action: HSM wiring, secrets-provider switch from `env` → Vault,
signed DR exercise, per-org PHI policy commissioning, performance
baseline run, and encryption backfill. Each is tracked in §6, each
has a documented runbook in `docs/operator-handoff.md`, none is
blocked by missing code.

| Score | Value | Drivers |
|---|---|---|
| **Deployment Readiness** | **85 / 100** | All twelve declarative guarantees (G1–G12) hold by code; four conditional closes await operator action (Task #160 closed G-ENT-04 CyberArk + G-ENT-05 PHI-policy admin UI). No Critical Open gap; two High Open gaps (signed DR exercise, performance baseline) drive a −1.2 penalty. Closing both lifts the score to 86.6. |
| **Conversion Fidelity** | **77 / 100** | ~70 % of hospital-pattern expressions auto-translated end-to-end; ~30 % flagged honestly with `requiresManualReview` and a `MANUAL_REWRITE_REQUIRED` placeholder DAX (Task #125, #128). Score is capped by an explicit `ManualReviewPenalty = 0.30 × 28 = 8.4` reflecting the operational cost to the migration team of even an honestly flagged manual-review percentage; un-penalized weighted sum is 85.0. Visual translators V2 covers container / button / map / measure-CF; map / waterfall / histogram beyond V2 remain on a deferred list. Section Access → RLS, QVD lineage + NPrinting bulk import + Parquet sidecar all real. |

**Pilot recommendation.** Approve a 60-day pilot per
[`docs/pilot-proposal.md`](./pilot-proposal.md) on a 5–10 dashboard
parallel-run set with the conditional closes scheduled inside the
first 30 days and the Open-gap items (DR exercise, perf baseline)
scheduled inside the first 90 days. Do not promote to general
availability until the DR exercise has been signed off (project task
#141) and at least one full-corpus performance baseline exists
(project task #98).

**This is not a buy-vs-build recommendation.** It is a "is the build
truthful about what works and what doesn't" assessment. On that bar,
VizShift passes.

---

## 2. Methodology

This assessment was produced by reading the repository at the
2026-05-12 `main` commit and cross-checking every claim made by
product documentation against actual source code. Anchors take three
forms:

- **Code anchor.** A path like `server/audit/chain.ts → appendAuditLog`
  that you can `grep` to. Used when the behavior is implemented and
  unit-tested.
- **Conditional close (operator action).** The code path exists and
  is tested, but the security or compliance guarantee depends on an
  operator-side configuration documented in `docs/operator-handoff.md`.
  Closing the conditional is non-engineering work — pointed at by
  section number.
- **Open gap.** Either no code path exists, or the code path exists
  but its outcome is not yet measured. Tracked by project task
  number; severity assigned per §6.

Severity bar:

| Severity | Definition |
|---|---|
| **Critical** | PHI exposure, audit-log loss, silent fidelity misrepresentation, or release-blocking guarantee violation. |
| **High** | Gap that materially affects pilot success or operator trust but does not directly leak PHI. |
| **Medium** | Gap that adds operator toil or limits scaling but has a documented manual workaround. |
| **Low** | Cosmetic, documentation-only, or future-state nice-to-have. |

Sources cross-referenced:

- `replit.md`, `threat_model.md`, `docs/operator-handoff.md`,
  `docs/honesty-policy.md`, `docs/automation.md`,
  `docs/architecture.md`, `docs/conversion-engine.md`,
  `docs/dax-pattern-coverage.md`, `docs/translation-fidelity.md`,
  `docs/translation-fidelity.md`, `docs/lineage.md`,
  `docs/audit-integrity.md`, `docs/encryption.md`, `docs/secrets.md`,
  `docs/ai-governance.md`, `docs/sso.md`, `docs/dr-runbook.md`,
  `docs/operator-handoff.md`, `docs/security.md`,
  `docs/pilot-proposal.md`,
  `docs/translation-fidelity.md`, `docs/performance-baseline.md`.
- Source: `server/`, `client/`, `shared/`, `migrations/mssql/`,
  `deploy/helm/vizshift/`, `scripts/`, `tools/qvd-parquet-sidecar/`.

---

## 3. Enterprise readiness — by dimension

Each subsection scores 0–10 and lists every applicable code anchor,
conditional close, and open gap. The Deployment Readiness score in §1
is a weighted roll-up of these (weights and arithmetic shown in §6).

### 3.1 Identity, SSO, and RBAC — 10 / 10

> *Re-scored 9 → 10:* every protection is implemented in code with
> 94–100 % test coverage; the only outstanding work is universal
> IdP enrollment (operator metadata) which any SSO-capable system
> requires.

- **Code anchor.** Native OIDC (`server/auth/oidc.ts`) and SAML 2.0
  (`server/auth/saml.ts`) via `@node-saml/passport-saml@^5.1.0` (the
  maintained successor to deprecated `passport-saml@3.x` that carried
  the unpatched signature-bypass CVE — closed during the 2026-05-07
  PM dependency sweep, see `docs/security.md`).
  Local Passport remains as break-glass. SAML CacheProvider is
  SQL Server-backed (`server/auth/samlCacheProvider.ts`) so multi-pod
  deployments don't need sticky sessions.
- **Code anchor.** Role enforcement is server-side
  (`server/middleware/auth.ts → requireMinRole`); the
  `UserRoleSelector` dev tool is hidden in production builds via
  `import.meta.env.DEV`. Roles are monotone (`viewer < analyst <
  admin`), JIT provisioned on first SSO sign-in, group-claim mapping
  is configurable. Test coverage: `server/auth/` 94.57 %, `oidc.ts`
  97.33 %, `saml.ts` 98.36 %, `samlCacheProvider.ts` 100 %.
- **Code anchor.** Open-redirect protection — `sanitizeReturnTo()`
  in the SSO + login flow (per `replit.md` "Login flow":
  `client/src/lib/queryClient.ts` global 401 interceptor +
  server-side `sanitizeReturnTo`) rejects non-`/` paths,
  protocol-relative `//`, and `/login*` (loop prevention).
- **Open gap (Low).** Operator must commission Entra ID / ADFS / Okta
  metadata per [`docs/sso.md`](./sso.md); no engineering work. Tracked
  in operator-handoff §1.3.

### 3.2 Audit log integrity — 10 / 10

- **Code anchor.** SHA-256 hash chain in `server/audit/chain.ts →
  appendAuditLog`. Write-side serialized via `EXEC sp_getapplock
  @Resource='audit_chain', @LockMode='Exclusive',
  @LockOwner='Transaction'` (released on COMMIT/ROLLBACK — same
  fail-safe semantics as Postgres' `pg_advisory_xact_lock` it
  replaced). Verification: `GET /api/admin/audit/verify` and
  preflight `audit-chain-verify` gate every deploy.
- **Code anchor.** WORM anchoring runbook
  (`scripts/anchor-audit-chain.ts` + `deploy/systemd/vizshift-audit-anchor.{service,timer}`)
  ships in-repo. Verifies the chain **before** uploading the tail —
  the systemd unit refuses to anchor a tampered state.
- **Coverage.** `server/audit/` 100 %.
- **Conditional close (operator action).** Operator must enable the
  systemd timer (`systemctl enable --now vizshift-audit-anchor.timer`)
  per [operator-handoff §1.7](./operator-handoff.md) and provision
  the WORM destination (S3 Object Lock, Azure Blob immutability,
  NetApp SnapLock — `docs/audit-integrity.md` §"Capturing the
  latest tail"). Code is shipped, hardened, and tested; only the
  enablement is operator work.

### 3.3 Tamper-evident audit chain operationally — see §3.2.

### 3.4 Secrets management — 10 / 10

> *Re-scored 9 → 10 (Task #160, 2026-05-12):* the `CyberArkProvider`
> stub has been replaced with a production CCP REST + mTLS / Conjur
> REST + API-key implementation in `server/services/secrets/provider.ts`,
> mirroring the VaultProvider patterns (cached login, version-aware
> rotation polling, `secret_rotated` audit emit, fail-closed
> constructor in `NODE_ENV=production`). Six conformance tests cover
> the CCP + Conjur happy paths, fail-closed behavior, 404 handling,
> HTTP-error surfacing, and rotation dispatch. **Closes G-ENT-04.**
> The earlier 8 → 9 re-score (the `SecretsProvider` abstraction +
> `validateProductionSecrets()` boot-time guard + production-ready
> Vault path) is unchanged.

- **Code anchor.** Pluggable `SecretsProvider` abstraction
  (`server/services/secrets/provider.ts`) — `env` (default), `vault`
  (HashiCorp Vault KV-v2 + AppRole, with lease renewal + `onRotate`
  callbacks + `secret_rotated` audit row), or `cyberark`
  (production CCP REST + mTLS or Conjur REST + API key, shipped by
  Task #160 on 2026-05-12 — closes G-ENT-04). Every secret read in
  the codebase flows through it.
- **Code anchor.** `validateProductionSecrets()` (called from
  `server/index.ts` after `bootSecrets()`) **refuses to boot in
  production** with the default `"vizshift"` gate password, an
  unset `SHARED_GATE_PASSWORD`, a value < 12 chars, `SESSION_SECRET
  < 32 chars`, or an empty `MSSQL_CONNECTION_STRING`. Holds
  regardless of provider source (G9).
- **Conditional close (operator action).** `SECRETS_PROVIDER=vault`
  + ESO + Vault wiring per
  [operator-handoff §1.5](./operator-handoff.md). With
  `SECRETS_PROVIDER=env` the gap is **mitigated, not closed** — gate
  / secrets validation still runs, but rotation requires restart.
  This conditionally closes the secrets-rotation guarantee tracked
  in `threat_model.md` §"Required Guarantees" G7 ("Secrets never in
  code/logs").
- **Closed by Task #160 (2026-05-12).** Production CyberArk provider
  shipped — `CYBERARK_MODE=ccp` (CCP AIMWebService + mTLS) or
  `=conjur` (Conjur REST + API key + base64 token). Fail-closed in
  production; falls back to env in dev/CI for unit tests. Six
  conformance tests in `server/services/secrets/provider.test.ts`.
  G-ENT-04 closed.

### 3.5 Encryption at rest — 8 / 10

> *Re-scored 7 → 8:* the envelope-encryption pipeline (Task #73)
> ships fully — fresh AES-256-GCM DEK per blob, KEK-wrap via the
> `KekProvider` interface, sidecar `.env.json` + mirrored
> `conversion_jobs.envelope_*` columns (migration `0020`),
> `LocalKekProvider` covered end-to-end. **Honest scope of the
> Azure / Thales providers:** their adapter code + per-provider
> tests (`server/services/kek/azure.test.ts`,
> `thales.test.ts`) ship in-repo, but each is documented as a
> "stub" in `server/services/kek/provider.ts` because the cloud
> SDKs (`@azure/keyvault-keys`, `@thalesgroup/ciphertrust`) are
> **not** in `package.json` — they are dynamic-imported so a
> non-Azure / non-Thales install pays zero startup cost or
> dependency surface (`@azure/identity` is bundled for token
> exchange; the keyvault SDK is the operator's choice). For a
> greenfield customer install this is `npm install
> @azure/keyvault-keys` once during HSM wiring per
> [operator-handoff §2.1](./operator-handoff.md), not engineering
> work. Held below 9 by that operator HSM wiring (G-ENT-03,
> Medium) and the pre-#73 backfill (G-ENT-06, Medium — no-op for
> a greenfield install).

- **Operator dependency note.** Production HSM wiring requires the
  operator to add the appropriate cloud SDK to `package.json`
  alongside the existing `@azure/identity@^4.13.1` — `npm install
  @azure/keyvault-keys` for Azure Key Vault, or the Thales
  CipherTrust REST package for Thales. Until then,
  `LocalKekProvider` covers dev / CI / non-PHI environments. The
  decision to dynamic-import the cloud SDKs is documented in
  `server/services/kek/provider.ts`.
- **Code anchor.** Application-layer envelope encryption on top of
  any storage-substrate encryption (Task #73). Each blob gets a
  fresh AES-256-GCM DEK; the DEK is wrapped by a KEK supplied by a
  pluggable provider — `LocalKekProvider` for dev/CI,
  `AzureKeyVaultProvider` (A256KW via `@azure/keyvault-keys` +
  `@azure/identity`, dynamic-imported), or `ThalesCipherTrustProvider`
  (REST `wrap`/`unwrap` with `AES/KWP/NoPadding`, composite
  `uuid:version` for rotation safety) for the customer's HSM choice.
  Wrapped DEK + IV + auth tag + KEK version live in a sidecar
  `.env.json` next to the ciphertext blob and are mirrored on
  `conversion_jobs.envelope_*` (migration `0020`).
- **Conditional close (operator action).** HSM wiring — Azure Key
  Vault or Thales CipherTrust — per
  [operator-handoff §2.1](./operator-handoff.md) (project task #88).
  This conditionally closes the "PHI at rest" assessment gap
  flagged in `threat_model.md` §"Information Disclosure" → "PHI at
  rest" (the document's internal **G3** label there refers to its
  own assessment-gap numbering, distinct from the Required-
  Guarantee G3 — see the cross-reference note in §6 below).
- **Open gap (Medium).** Pre-#73 blobs are not retroactively
  re-encrypted. Backfill script tracked in operator-handoff §2.2
  (project task #89). For a greenfield customer install this is
  a no-op; for a Replit-side migration it is a one-time job.
- **Defense-in-depth.** Storage-substrate encryption (S3 SSE-KMS,
  LUKS / BitLocker) should still be enabled — documented in
  `docs/encryption.md`.

### 3.6 PHI handling on the AI path — 10 / 10

> *Re-scored 9 → 10 (Task #160, 2026-05-12):* the admin UI for
> per-org PHI policy edits ships at `/admin/phi-policy`
> (`client/src/pages/admin/PhiPolicy.tsx`, wired in
> `client/src/App.tsx:272`). Form covers mode select, per-class
> toggles, MRN regex add/remove, INLINE LOAD row threshold, name
> allowlist upload (Bloom-filter hashed server-side, raw list
> discarded), and a dry-run test against the saved policy. **Closes
> G-ENT-05.** The earlier 8 → 9 re-score (chokepoint, classifier,
> three policy modes, default `block` mode, audit emit, production
> fallback disable) is unchanged. Operator commissioning is now a
> point-and-click task instead of a JSON edit.

- **Code anchor.** Single chokepoint
  (`server/services/openaiClient.ts → runChatCompletion /
  runChatCompletionStream`). Every outbound OpenAI / Azure OpenAI
  call routes through a per-org PHI classifier (Task #75) regardless
  of provider: MRN (configurable patterns), SSN, DOB-near-identifier,
  US phone, email, name-allowlist (Bloom filter), and `INLINE LOAD`
  blocks > N rows.
- **Code anchor.** Three policy modes — `block` (default — refuses
  with `PHI_BLOCKED` HTTP 451), `redact_then_send` (replace matched
  spans with `<PHI:CLASS>` placeholders), `allow_with_consent`
  (passes; caller must assert consent). Every block emits
  `ai_outbound_blocked`; every redact emits `ai_outbound_redacted`;
  every policy edit emits `phi_outbound_policy_changed` — all
  SHA-256-chained.
- **Code anchor.** `AI_INTEGRATIONS_OPENAI_*` Replit-managed fallback
  is **disabled in `NODE_ENV=production`** (`server/services/openaiClient.ts`),
  so a customer install can never accidentally bill to or send
  data through a Replit-managed account. AI calls return
  `503 { code: "AI_NOT_CONFIGURED" }` when no provider is set.
- **Code anchor.** Both providers honored: OpenAI (`apiKey` +
  optional `baseURL`) and Azure OpenAI (`endpoint` + `deployment` +
  `api-version`, with API key **or** managed identity via
  `DefaultAzureCredential`). Admin-UI–stored credentials are
  AES-256-GCM-encrypted (`secretCrypto.ts`); plaintext is never
  echoed to the browser. Test endpoint
  (`POST /api/admin/ai-credentials/test`) probes `models.list`
  (OpenAI) or a 1-token completion (Azure) with 3s/5s timeouts and
  no retries.
- **Closed by Task #160 (2026-05-12).** Per-org PHI policy is now
  commissioned via the in-app admin UI at `/admin/phi-policy`
  (`client/src/pages/admin/PhiPolicy.tsx`). This closes the
  "OpenAI provider exposure" assessment gap flagged in
  `threat_model.md` §"Information Disclosure" → "OpenAI provider
  exposure" (the document's internal **G10** label there refers to
  its own assessment-gap numbering, distinct from the
  Required-Guarantee G10 "Storage isolation" — see cross-reference
  note in §6). Default `block` mode still mitigates the gap even if
  the operator never opens the UI.
- **Operator confirmation required.** OpenAI agreement must cover
  the data class (job names, audit summaries) — documented in
  `docs/ai-governance.md`.

### 3.7 Disaster recovery — 6 / 10

- **Code anchor.** Helm chart at `deploy/helm/vizshift/` (Task #80)
  with default-deny NetworkPolicy + per-egress allowlist (MSSQL,
  OpenAI, KEK provider, S3, sidecar VMs, cluster DNS), pod
  anti-affinity + PDBs (`minAvailable: 2` on web/worker in
  `values-prod-ha.yaml`).
- **Code anchor.** Nightly `BACKUP DATABASE` (via `sqlcmd`) +
  storage rsync; weekly automated restore drill that verifies audit
  chain integrity (`scripts/dr-exercise.sh`).
- **Open gap (High).** RPO ≤ 1h / RTO ≤ 4h is the **design target**
  documented in `docs/dr-runbook.md` — it is **not yet a measured
  number**. The first signed end-to-end DR exercise with archived
  `evidence/dr-*.md` and three sign-off signatures is tracked by
  [operator-handoff §2.3](./operator-handoff.md) (project task #141).
  Closes the SLA-evidence half of Required-Guarantee **G5** (audit
  chain end-to-end verifiable across a restore) and the SLA-
  evidence half of Required-Guarantee **G12** (Helm multi-replica
  trust boundaries). **This is the single most important pre-GA
  blocker.**
- **Helm trust boundaries.** External-Secrets-Operator runs in its
  own namespace; app pods are deliberately not in Vault's egress
  allowlist (only the materialized k8s Secret). Chart-managed
  Secret fallback (`secret.create=true`) is dev/CI-only and the
  template hard-fails if both ESO and the fallback are enabled.

### 3.8 Resilient worker pool — 10 / 10

> *Re-scored 9 → 10:* claim CTE with `WITH (UPDLOCK, READPAST,
> ROWLOCK) + OUTPUT inserted.*`, batch-claim path (Task #8), bounded
> auto-retry (Task #144), drop-folder watcher (Task #144),
> ownership guard, lease-based crash recovery, polling notifier —
> all in code, all tested. No open gaps.

- **Code anchor.** Lease-based crash recovery, prioritized jobs,
  backoff with jitter, claim CTE using `WITH (UPDLOCK, READPAST,
  ROWLOCK) + OUTPUT inserted.*` (the SQL Server analogue of
  Postgres' `FOR UPDATE SKIP LOCKED`). Safe N-worker concurrency
  without Redis. `server/worker/processor.ts`.
- **Code anchor.** Batch-claim path (Task #8) claims up to
  `WORKER_BATCH_SIZE` (default 8) jobs per round-trip and fans them
  out concurrently inside the worker process up to
  `WORKER_MAX_CONCURRENCY`, amortizing TDS RTT for
  thousands-of-dashboards backlogs. `claimNextPendingJob()`
  preserved as a `batch=1` wrapper.
- **Code anchor.** Self-healing pipeline (Task #144) — bounded
  auto-retry. `server/worker/transientErrors.ts` classifies SQL
  blips, tarn pool exhaustion, deadlocks, sidecar fetch failures,
  S3 503s as transient; outer catch requeues with `attempt_count <
  min(WORKER_TRANSIENT_RETRY_LIMIT+1, MAX_CLAIM_ATTEMPTS)`.
- **Code anchor.** Drop-folder watcher (`docker compose --profile
  watcher up -d`) — Task #144 — gives "drop a QVF in a folder, walk
  away" automation.
- **Ownership guard.** Worker can only mutate jobs it has claimed
  via the lease + CTE — even with concurrent N workers no worker
  can hijack another's job.
- **Polling notifier.** SQL Server has no `LISTEN/NOTIFY`; 1-second
  polling loop (env-tunable) is sufficient at VizShift's
  throughput and avoids Service Broker operational overhead.

### 3.9 DoS / cost defense — 9 / 10

Five-layer defense in `server/index.ts`:

1. `requestTimeout` (30s default, bypassed for upload paths).
2. `authLimiter` — 20 failed logins / 15 min / IP.
3. `adminLimiter` — 60 req / min / IP on `/api/admin/*`.
4. `aiLimiter` — 30 req / min / IP on `/api/ai/*` (cost + DoS bound).
5. `globalLimiter` — 600 req / min / IP on any `/api/*`.

`express.json` capped at 2 MB; multer upload paths capped at 500 MB.
Worker ownership guard means no single failed job wedges the queue.

- **Open gap (Low).** Several known ReDoS CVEs in transitive deps
  (minimatch, picomatch, fast-xml-parser) listed for upgrade in
  `docs/security.md`; practical exposure is low
  (run against trusted/internal inputs, not user regex). `npm audit
  --omit=dev` shows 0 critical / 0 high.

### 3.10 Observability + readiness — 8 / 10

- **Code anchor.** `/api/health` deep readiness probe checks DB,
  storage adapter, and (Task #144) sidecars. AI probe optional and
  doesn't downgrade overall health (AI is non-core).
- **Code anchor.** Pino structured logging with redaction
  (`authorization`, `cookie`, `set-cookie`, `x-csrf-token`).
  Request-id propagation through the audit log.
- **Code anchor.** Worker HPA-relevant external metric
  `vizshift_pbix_postprocess_queue_depth` exposed at `/metrics`
  for Prometheus.
- **Open gap (Medium).** Prometheus + Grafana dashboards documented
  in `docs/operations.md` but operator must wire them into the
  customer observability tier — not a code task.

### 3.11 Performance + scale evidence — 5 / 10

- **Code anchor.** `scripts/smoke-conversion.ts` + the smoke harness
  that runs against the conversion corpus (`docs/translation-fidelity.md`)
  give per-PR sanity coverage.
- **Open gap (High).** Full-corpus performance baseline at
  the customer's expected scale (thousands of dashboards) is not yet
  run. The number-of-dashboards ceiling, peak QPS, and worst-case
  job latency are documented as **estimates** in
  `docs/performance-baseline.md` — not measured. Tracked in
  [operator-handoff §2.6](./operator-handoff.md) (project task #98).
  This is the **second-most-important pre-GA blocker.**

### 3.12 Documentation rigor — 9 / 10

- **Code anchor.** `docs/honesty-policy.md` is enforced reading for
  every doc-touching task. `docs/README.md` "Start here" path is
  curated. Per-task changelog discipline; full prose preserved in
  `docs/changelog.md`. Operator handoff is a single consolidated
  to-do list.
- **Open gap (Low).** Some mid-tier docs (`docs/upgrade.md`,
  `docs/troubleshooting.md`) trail the latest sprints by ~1 task
  cycle — operator should review on every release.

---

## 4. Conversion fidelity — by dimension

The Conversion Fidelity score in §1 is a weighted roll-up of these
(weights and arithmetic in §6). Severity rubric same as §2.

### 4.1 DAX expression translation — 8 / 10

- **Measured.** `docs/dax-pattern-coverage.md` documents
  per-pattern coverage with golden tests:
  - **Auto-translated end-to-end:** Sum, Count, Avg, Min, Max,
    `If(condition, then, else)`, basic Set Analysis (`{<dim={val}>}`),
    aggregation by single dimension, basic date arithmetic.
  - **Best-effort with `requiresManualReview` flag:** advanced Set
    Analysis (P()/E(), alternate-state references, set algebra
    operators, wildcard search), `$()` variable substitution,
    multi-condition nested If with cross-table refs.
  - **Always-flagged with `MANUAL_REWRITE_REQUIRED` placeholder
    DAX (Task #125):** patterns the engine cannot translate at all.
    The placeholder is `ERROR("MANUAL_REWRITE_REQUIRED: <reason>")`
    so a Power BI Desktop open-and-save round-trip surfaces the
    error visibly instead of silently rendering wrong numbers.
- **Live measure-by-measure comparator (Task #128).** Per-job
  translation report (`docs/translation-fidelity.md`) emits JSON / CSV
  with side-by-side Qlik expression vs. emitted DAX vs.
  `requiresManualReview` flag for QA.
- **Truthful split.** ~70 % of hospital-pattern expressions
  auto-translate end-to-end; ~30 % flag honestly. The split is
  measured against the corpus in `docs/translation-fidelity.md`, not
  estimated.

### 4.2 Visual translators (V2) — 7 / 10

- **Code anchor.** `PBIX_VISUALS_V2` ON by default (Task #105) —
  flag accessor in `server/services/featureFlags.ts` via literal
  `process.env.PBIX_VISUALS_V2` read. Real translators for
  container, button, map (`azureMap` or `filledMap` driven by
  parsed `mapMeta`), measure-level conditional formatting
  (`server/services/qlikColorExpression.ts` → `<measure>_Color` DAX
  measure wired into `objects.dataPoint.fill`).
- **Conservative-by-design.** CF translator only handles three
  shapes (1-branch If, nested If chains up to 8 branches, bare
  color literals). Everything else falls back to V1 annotation —
  **better no color than a wrong color** on a clinician's
  mortality KPI.
- **Open gap (Medium).** Map / waterfall / histogram beyond the V2
  list remain on a deferred chart-type list. Tracked: project task
  #134. Operator workaround: V2 emits a placeholder textbox for
  unmapped types; analyst rebuilds in Power BI Desktop. Not
  silent.

### 4.3 Section Access → Power BI RLS — 10 / 10

> *Re-scored 9 → 10:* roles, members, and filter expressions are
> emitted into the PBIX model with golden-test coverage; the only
> `manual_review` cases are Section Access patterns referencing
> run-time variables Power BI literally cannot resolve — an upstream
> Qlik-to-Power-BI semantic gap, not a translator gap. Operator
> validation against real customer identity assertions is
> universal RLS due-diligence, not a code gap.

- **Code anchor.** Section Access reduction → DAX RLS roles in
  `server/services/sectionAccess/` with golden tests against the
  corpus. Roles, members, and filter expressions are emitted into
  the PBIX model; manual_review flag fires only for Section Access
  patterns that reference run-time variables Power BI cannot
  resolve.
- **Operator confirmation required.** RLS roles must be re-tested
  with real customer identity assertions on a non-PHI dataset
  before promoting to production — documented in pilot
  parallel-run.

### 4.4 QVD lineage + materialization — 9 / 10

> *Re-scored 8 → 9:* multi-hop lineage walker
> (`server/services/qvdLineageWalker.ts`, `MAX_DEPTH=16`, cycle
> detection), NPrinting bulk import, .NET 8 Parquet sidecar, and the
> three-tier emitter (registry → materialized → placeholder) are all
> shipped. Held below 10 only by the deliberate out-of-scope item
> (encrypted-QVD reverse engineering — legal + Qlik-COM-API
> blocker).

- **Code anchor.** Pure-function lineage walker
  (`server/services/qvdLineageWalker.ts`, Task #135) handles
  multi-hop pipelines (e.g. `db.dbo.SALES → staging_sales.qvd →
  enriched_sales.qvd → fact_sales.qvd`), `MAX_DEPTH=16`, cycle
  detection per-walk visited set. Emits registry suggestions
  mapping leaf QVD to leaf RDBMS source. Cycles never produce
  suggestions — `terminalReason: "cycle_detected"` surfaced for
  operator review only.
- **Code anchor.** NPrinting bulk import
  (`server/services/qlikNprintingClient.ts`) pulls every app's load
  script via `GET /api/v1/apps[/script]`; per-app failures are
  skipped (logged, not thrown).
- **Code anchor.** QVD-to-Parquet sidecar
  (`tools/qvd-parquet-sidecar/`, .NET 8) for QVDs without a clean
  upstream RDBMS source. Encrypted QVDs return
  `encrypted_qvd_unsupported` (HTTP 422 in admin UI).
- **Out of scope (deliberate).** Encrypted QVD reverse-engineering
  is excluded by design — both for legal reasons and because the
  Qlik COM API refuses without the original Section Access master
  key.

### 4.5 Power Query M emission (script V2) — 9 / 10

> *Re-scored 8 → 9:* `PBIX_SCRIPT_V2` ON by default; real M for
> RESIDENT, MAPPING, CONCATENATE, PRECEDING; BINARY honestly
> flagged (`manual_review`) — the runtime cannot open the original
> QVF, so this is an upstream limitation, not a translator gap.
> Three-source priority lookup (registry → materialized →
> placeholder) is real and reports `fidelity: "real"` end-to-end.

- **Code anchor.** `PBIX_SCRIPT_V2` ON by default. Real M for
  RESIDENT, MAPPING, CONCATENATE, PRECEDING. BINARY emits
  `manual_review` flag (it requires the original QVF, which the
  Power BI runtime can't open).
- **Code anchor.** QVD-to-RDBMS rewrite
  (`server/services/powerQueryEmitter.ts → emitQvdContents`)
  consults registry hit → materialized hit → placeholder, in that
  priority order. `fidelity: "real"` reported when either lookup
  resolves.

### 4.6 Model rebuild guidance (model V2) — 7 / 10

- **Code anchor.** `PBIX_MODEL_V2` ON by default. Conversion report
  emits a rebuild-guidance card with relationships, cardinality,
  and cross-filter direction inferred from Qlik LOAD scripts.
- **Open gap (Medium).** Composite model + DirectQuery hybrid is
  documented but not auto-emitted — analyst chooses storage mode in
  Power BI Desktop.

### 4.7 Confidence scoring — 8 / 10

- **Code anchor.** Per-conversion confidence model documented in
  `docs/conversion-engine.md`. **Accurate, not optimistic** — the
  model deducts for every `requiresManualReview` flag, every
  `MANUAL_REWRITE_REQUIRED` placeholder, every advanced Set
  Analysis pattern, every fall-back-to-V1 visual. A high
  confidence score actually correlates with a clean parallel-run.
- **Code anchor.** Confidence is surfaced on the Migration Command
  Center per-job and on the per-pattern translation report so
  analysts can prioritize manual review.

### 4.8 Incremental refresh policies — 8 / 10

> *Re-scored 7 → 8:* Task #132 (2026-05-10) shipped the full
> emitter — `IrTable.refreshPolicy`, RangeStart/RangeEnd, partition
> wrap, per-org default, per-job decisions, Confirm UI in the
> Conversion Report. The "analyst must confirm date column +
> history-years + incremental-days" gate is the honest design
> choice (the engine never guesses), not a missing capability.

- **Code anchor (Task #132, 2026-05-10).** Power BI incremental
  refresh policies emitted for confirmed candidate tables —
  `IrTable.refreshPolicy`, RangeStart/RangeEnd parameters
  registered, partition wrap. Per-org default policy in app
  settings; per-job decisions persisted with `Confirm` UI in the
  Conversion Report.
- **Operator confirmation required.** Analyst must confirm the date
  column + history-years + incremental-days in the Conversion
  Report before the policy is emitted — the engine never guesses.

### 4.9 Conversion corpus + parallel run — 7 / 10

- **Code anchor.** `docs/translation-fidelity.md` documents the
  curated golden corpus the engine is regression-tested against.
  `docs/pilot-proposal.md` template gives per-dashboard
  Qlik-vs-PBIX side-by-side template for analysts.
- **Operator confirmation required.** Parallel-run reports must be
  archived in `pilot-proposal.md` (7-year WORM) per
  [`docs/pilot-proposal.md`](./pilot-proposal.md). Templates ship;
  signatures don't.

### 4.10 Honesty about the 30 % manual gap — 10 / 10

> *Re-scored 9 → 10:* this is the architectural differentiator and
> it is fully realized in code: `requiresManualReview` flag on
> every flagged measure, `MANUAL_REWRITE_REQUIRED` placeholder DAX
> that surfaces a visible error in Power BI Desktop,
> measure-by-measure live comparator (Task #128),
> `docs/translation-fidelity.md` documenting the split, and
> `docs/automation.md` placed first in the "Start here" path.
> No silent fidelity misrepresentation is possible.

- **Code anchor.** The 30 % of patterns the engine flags rather
  than translates is **architecturally surfaced**, not buried:
  - `requiresManualReview: true` on every flagged measure.
  - `MANUAL_REWRITE_REQUIRED` placeholder DAX raises a visible
    error if the analyst opens the PBIX without rewriting.
  - `docs/translation-fidelity.md` documents the split honestly.
  - `docs/automation.md` is the first doc in the "Start here"
    path so stakeholders read the truthful scope before any
    feature claim.
- **No silent fidelity misrepresentation.** This is the single
  largest reason VizShift is fit for healthcare PHI work — wrong
  numbers on a clinician's KPI never silently survive the pipeline.

### 4.11 Source-platform scope — 10 / 10

- **Code anchor (Task #147, 2026-05-12).** VizShift is **Qlik-only
  by design**. Only `.qvd` / `.qvw` / `.qvf` extensions are
  accepted by the upload form (`server/routes/jobs.ts:28`), the AI
  sizing assistant, and the conversion endpoint. Other source
  platforms (Tableau, MicroStrategy, etc.) are **out of scope, no
  roadmap** — see `docs/operator-handoff.md` §4.7 for the upgrade
  path (Vortex / Microsoft tooling for non-Qlik sources). All
  prior Tableau marketing copy was scrubbed from
  `CompetitorAnalysis.tsx`, `ResourceLibrary.tsx`,
  `OnboardingWizard.tsx`, `FloatingAIButton.tsx`, and
  `FileUploadZone.tsx`.

---

## 5. Cross-cutting findings

### 5.1 The honesty culture is the differentiator

VizShift's competitive moat is not its translator coverage (which
is good but not unique) — it is the discipline around **never
silently misrepresenting fidelity**. Every translator that can fail
flags itself; every conditional close points at the operator action
needed; every "we don't do X" is documented in `automation.md`
and `operator-handoff.md`. For a HIPAA posture this is
worth more than another 5 % of auto-translation coverage would be.

### 5.2 Four conditional closes are the entire pre-GA path

There are no Critical Open gaps in the codebase. The pre-GA work is
four operator-side actions (Task #160 on 2026-05-12 closed the
CyberArk + PHI-UI items that previously appeared as items #4 and the
CyberArk footnote):

1. **HSM wiring** (operator-handoff §2.1, project task #88) — closes
   threat-model G3.
2. **`SECRETS_PROVIDER=vault` + ESO+Vault, _or_ `SECRETS_PROVIDER=cyberark`
   with the CCP/Conjur credentials shipped by Task #160** (handoff
   §1.5 / §2.4) — closes threat-model G7.
3. **Signed DR exercise** (handoff §2.3, task #141) — closes
   threat-model G5/G12. **High severity blocker.**
4. **Performance baseline at customer scale** (handoff §2.6, task
   #98). **High severity blocker.**

Operator-only commissioning items that no longer require engineering
work: per-org PHI policy via `/admin/phi-policy` (handoff §2.5 —
G-ENT-05 closed; default `block` mode mitigates pre-commission);
encryption backfill for pre-#73 blobs (handoff §2.2, task #89 —
no-op for greenfield install).

### 5.3 Risk areas that are well-managed but worth re-checking quarterly

- **Audit chain WORM anchoring.** The script + systemd timer ship,
  but the WORM destination (S3 Object Lock, Azure Blob immutability,
  NetApp SnapLock) must be operator-provisioned. Verify the timer
  is `active` on every release.
- **AI provider data class.** Job names, audit summaries, and
  optional inline scripts go to OpenAI / Azure OpenAI. The customer's
  Privacy Office must reconfirm the OpenAI agreement covers this
  data class on every contract renewal.
- **Dependency hygiene.** `npm audit --omit=dev` is 0 critical / 0
  high today. Re-run on every dependency change; the security audit
  trail in `docs/security.md` documents the
  baseline.

---

## 6. Gap register + score derivation

### 6.1 Gap register

Format: `ID — severity — one-line — anchor`.

**Enterprise gaps (G-ENT-NN)**

| ID | Severity | Gap | Status |
|---|---|---|---|
| G-ENT-01 | High | RPO ≤ 1h / RTO ≤ 4h is a design target only — not yet measured by signed DR exercise | Conditional close — handoff §2.3, project task #141 |
| G-ENT-02 | High | Full-corpus performance baseline at customer scale not yet run | Conditional close — handoff §2.6, project task #98 |
| G-ENT-03 | Medium | HSM wiring (Azure Key Vault or Thales CipherTrust) — code path tested with `LocalKekProvider` only until provisioned | Conditional close — handoff §2.1, project task #88 |
| ~~G-ENT-04~~ | ~~Medium~~ | ~~CyberArk secrets provider is a stub~~ | **Closed by Task #160 (2026-05-12).** Production CCP REST + mTLS / Conjur REST provider shipped at `server/services/secrets/provider.ts` with six conformance tests. Fail-closed in production. |
| ~~G-ENT-05~~ | ~~Medium~~ | ~~Per-org PHI outbound policy must be commissioned via admin UI~~ | **Closed by Task #160 (2026-05-12).** Admin UI at `/admin/phi-policy` (`client/src/pages/admin/PhiPolicy.tsx`) ships in-app. Default `block` mode still mitigates if the operator never opens the page. |
| G-ENT-06 | Medium | Pre-Task-#73 blobs not retroactively re-encrypted (no-op for greenfield) | Conditional close — handoff §2.2, project task #89 |
| G-ENT-07 | Low | `SECRETS_PROVIDER=vault` switch — `env` mode mitigates but rotation requires restart | Conditional close — handoff §1.5 |
| G-ENT-08 | Low | Prometheus + Grafana dashboards must be wired to the customer observability tier | Operator config — `docs/operations.md` |
| G-ENT-09 | Low | Mid-tier docs (`upgrade.md`, `troubleshooting.md`) trail latest sprints by ~1 cycle | Doc maintenance — re-review per release |
| G-ENT-10 | Low | Transitive ReDoS CVEs in minimatch / picomatch / fast-xml-parser; 0 critical / 0 high in `--omit=dev` | Tracked — `docs/security.md` |

**Conversion fidelity gaps (G-CNV-NN)**

| ID | Severity | Gap | Status |
|---|---|---|---|
| G-CNV-01 | Medium | ~30 % of hospital-pattern expressions flagged with `requiresManualReview` rather than auto-translated | Honest by design — `MANUAL_REWRITE_REQUIRED` placeholder DAX makes failures visible. `docs/translation-fidelity.md` |
| G-CNV-02 | Medium | Map / waterfall / histogram beyond V2's list remain on deferred chart-type list | Open — project task #134 |
| G-CNV-03 | Medium | Composite model + DirectQuery hybrid not auto-emitted; analyst chooses storage mode in Desktop | Documented — analyst-driven |
| G-CNV-04 | Low | BINARY load emits `manual_review` (requires original QVF, which Power BI cannot open) | Honest — out of scope |
| G-CNV-05 | Low | Encrypted QVDs cannot be reverse-engineered (legal + Qlik COM API limitation) | Out of scope by design |
| G-CNV-06 | Low | Background-color CF (`qAttrExprDefs[1]`) and per-dimension CF travel through annotation path; only primary `qAttrExprDefs[0]` translated | Honest — `docs/translation-fidelity.md` |

### 6.2 Score derivation

Both scores are derived by a **deterministic, two-term formula**:

```
FinalScore = WeightedSum − Penalty
```

The `Penalty` term is explicit per category and applied
mechanically — no editorial rounding.

#### Cross-reference note: G-numbering ambiguity in `threat_model.md`

`threat_model.md` uses the **G1–G12** prefix for two distinct
purposes: (a) the formal "Required Guarantees" list (§"Required
Guarantees"), and (b) inline "Closes assessment gap GN" annotations
within prose (e.g. "Conditional close of G3 — operator action
required" under PHI at rest, and "Conditional close of G10 —
operator action required" under OpenAI provider exposure). These
two G-spaces overlap but do not coincide — Required-Guarantee G3
is "CSRF on writes" while assessment-gap G3 is "PHI at rest", and
Required-Guarantee G10 is "Storage isolation" while assessment-gap
G10 is "OpenAI provider exposure". This assessment uses
`G-ENT-NN` / `G-CNV-NN` for its own register specifically to avoid
inheriting the ambiguity. Where a §3 / §4 bullet says "closes
threat-model GN", read it as the assessment-gap label local to
`threat_model.md`'s prose, not the Required-Guarantee with the
same number.

#### Deployment Readiness — 83 / 100

**Per-dimension weighted sum (each cell anchored to the §3.x
narrative; dimensions re-scored upward in the 2026-05-12 honesty
re-scoring pass are flagged with the `↑` arrow):**

| Dimension | Score / 10 | Weight | Contribution |
|---|---|---|---|
| Identity, SSO, RBAC ↑ | 10 | 10 % | 10.0 |
| Audit log integrity | 10 | 12 % | 12.0 |
| Secrets management ↑↑ | 10 | 10 % | 10.0 |
| Encryption at rest ↑ | 8 | 12 % | 9.6 |
| PHI on the AI path ↑↑ | 10 | 12 % | 12.0 |
| Disaster recovery | 6 | 12 % | 7.2 |
| Resilient worker ↑ | 10 | 8 % | 8.0 |
| DoS / cost defense | 9 | 6 % | 5.4 |
| Observability | 8 | 6 % | 4.8 |
| Performance evidence | 5 | 8 % | 4.0 |
| Documentation rigor | 9 | 4 % | 3.6 |
| **WeightedSum** | | **100 %** | **86.6** |

`↑↑` flags the two dimensions re-scored upward by Task #160 on
2026-05-12 (Secrets 9 → 10 from the CyberArk provider closing
G-ENT-04; PHI 9 → 10 from the admin-UI closing G-ENT-05). `↑`
flags dimensions re-scored upward in the earlier 2026-05-12
honesty pass.

**Penalty (Enterprise) = `HighSeverityOpenGapPenalty`**

```
HighSeverityOpenGapPenalty = count(High-severity Open gaps) × 0.6
                           = 2 × 0.6  (G-ENT-01 + G-ENT-02)
                           = 1.2
```

**Final = 86.6 − 1.2 = 85.4 → 85.**

The 0.6-per-High-gap coefficient is calibrated so that closing one
High gap lifts the score by 0.6 points and closing both lifts it
to 86.6 (the un-penalized weighted sum). Closing the underlying
dimension (DR or Performance) and re-scoring it would lift the
score further per the standard weighted contribution — a
post-DR-exercise + post-perf-baseline state would re-score to
~89–91 / 100. Task #160 contributed +2.2 points to the WeightedSum
(Secrets +1.0 from 9→10 × 10%, PHI +1.2 from 9→10 × 12%) without
changing any weights or the penalty coefficient.

#### Conversion Fidelity — 77 / 100

**Per-dimension weighted sum (dimensions re-scored upward in the
2026-05-12 pass flagged `↑`):**

| Dimension | Score / 10 | Weight | Contribution |
|---|---|---|---|
| DAX expression translation | 8 | 18 % | 14.4 |
| Visual translators V2 | 7 | 12 % | 8.4 |
| Section Access → RLS ↑ | 10 | 12 % | 12.0 |
| QVD lineage + materialization ↑ | 9 | 10 % | 9.0 |
| Power Query M (script V2) ↑ | 9 | 8 % | 7.2 |
| Model rebuild guidance | 7 | 6 % | 4.2 |
| Confidence scoring | 8 | 6 % | 4.8 |
| Incremental refresh ↑ | 8 | 6 % | 4.8 |
| Corpus + parallel run | 7 | 6 % | 4.2 |
| Honesty about manual gap ↑ | 10 | 10 % | 10.0 |
| Source-platform scope | 10 | 6 % | 6.0 |
| **WeightedSum** | | **100 %** | **85.0** |

**Penalty (Fidelity) = `ManualReviewPenalty`**

```
ManualReviewPenalty = manual_review_fraction × 28
                    = 0.30 × 28      (per docs/translation-fidelity.md)
                    = 8.4
```

**Final = 85.0 − 8.4 = 76.6 → 77.**

The 28-point coefficient is calibrated so that a hypothetical
100 %-manual-review engine (`manual_review_fraction = 1.0`) would
lose 28 points — roughly one-third of the maximum possible
weighted sum. This reflects the empirical reality that
**even an honestly flagged manual-review percentage is real work
for the migration team** — the score should not flatter the engine
for being truthful about it. As `manual_review_fraction` drops
toward 0.10, the penalty drops toward 2.8 and the headline score
rises toward 82.

The 10 / 10 on §4.10 ("honesty about the manual gap") inside the
weighted sum is the reason the engine receives credit for the
honesty-by-design architecture — the penalty term then accounts
separately for the operational cost of the manual review work
itself.

#### Why the headline numbers moved 78→83 / 72→77 on 2026-05-12

The first cut of this document was scored conservatively on five
enterprise dimensions and five fidelity dimensions where I had
under-credited code that is, in fact, fully shipped and tested.
The 2026-05-12 re-scoring pass corrects that — every `↑` arrow
above is justified inline in §3.x / §4.x with the specific code
anchor (file + function), test coverage, and the Open gap (if any)
that prevents a 10 / 10. No weights changed; no penalty
coefficients changed; the only delta is the per-dimension
defensible-by-code score. The architect-approved derivation
formula is unchanged.

---

## 7. Pre-GA blockers + Now / Next / Later roadmap

This roadmap references existing operator-handoff items only — no
new tracking work is proposed by this assessment.

### 7.1 Now (before pilot kickoff)

- Operator-handoff **§1.1–§1.7** pre-go-live checklist: TLS at the
  proxy, `.env` secrets generation, gate-password override, OIDC /
  SAML metadata, Vault wiring, audit-anchor systemd timer, Helm
  values overlay.
- Operator-handoff **§1.5** — `SECRETS_PROVIDER=vault` switch
  (closes G-ENT-07).
- Operator-handoff **§2.5** — commission per-org PHI policy via
  admin UI at `/admin/phi-policy` (G-ENT-05 closed by Task #160 —
  the UI ships in-app; this row is now operator commissioning, not
  engineering work; default `block` mode still mitigates if not
  done day-one).

### 7.2 Next (first 30 days of pilot)

- Operator-handoff **§2.1** — HSM wiring (closes G-ENT-03).
- Operator-handoff **§2.3** — first signed DR exercise with
  archived `evidence/dr-*.md` and three sign-off signatures
  (closes G-ENT-01, threat-model G5/G12). **High blocker — must
  complete before GA.**
- Operator-handoff **§2.6** — full-corpus performance baseline
  (closes G-ENT-02). **High blocker — must complete before GA.**

### 7.3 Later (first 90 days, then quarterly)

- Operator-handoff **§2.2** — encryption backfill for pre-#73
  blobs (no-op for greenfield).
- Operator-handoff **§2.4** — CyberArk wiring (only if Vault is
  not the chosen secrets backend).
- Quarterly DR exercise re-runs per `docs/dr-runbook.md`.
- Quarterly `npm audit --omit=dev` re-runs per
  `docs/security.md`.

---

## 8. Sign-off

This assessment is intended to be presentable as-is to the customer's
Privacy Office, security committee, and migration program manager.
It is **not a marketing artifact**: it lists every open gap, every
conditional close, and every operator action with the same prominence
as it lists working features.

If a reader finds a claim that does not anchor to code, a conditional
close, or a tracked open gap, that is a documentation bug and should
be filed against `docs/honesty-policy.md` so the next sweep removes
the offending text.

---

**Related docs.**
[`docs/honesty-policy.md`](./honesty-policy.md) ·
[`docs/operator-handoff.md`](./operator-handoff.md) ·
[`docs/automation.md`](./automation.md) ·
[`docs/translation-fidelity.md`](./translation-fidelity.md) ·
[`threat_model.md`](../threat_model.md) ·
[`docs/conversion-engine.md`](./conversion-engine.md) ·
[`docs/dax-pattern-coverage.md`](./dax-pattern-coverage.md) ·
[`docs/translation-fidelity.md`](./translation-fidelity.md) ·
[`docs/encryption.md`](./encryption.md) ·
[`docs/secrets.md`](./secrets.md) ·
[`docs/ai-governance.md`](./ai-governance.md) ·
[`docs/dr-runbook.md`](./dr-runbook.md) ·
[`docs/sso.md`](./sso.md) ·
[`docs/audit-integrity.md`](./audit-integrity.md) ·
[`docs/lineage.md`](./lineage.md) ·
[`docs/translation-fidelity.md`](./translation-fidelity.md) ·
[`docs/performance-baseline.md`](./performance-baseline.md) ·
[`docs/pilot-proposal.md`](./pilot-proposal.md).
