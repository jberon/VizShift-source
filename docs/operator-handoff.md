# Operator handoff

> **Audience.** Customer platform engineering, DBAs, security operations,
> and the auditor signing off the production go-live. This is the single
> consolidated to-do list for everything VizShift the application **cannot
> do for itself** and that therefore lands on your team. Every item links
> to the deeper doc that explains it; this page is the index.
>
> **What this page is not.** It is not a re-statement of every operational
> duty (use [`./operations.md`](./operations.md) for that) and it is not
> the per-dashboard human work that analysts own (see
> [`./automation.md`](./automation.md)). It is specifically the
> list of things that require **customer-side** access — production
> hosts, your HSM, your DR rehearsal cluster, your CyberArk vault, your
> Windows tier — that the VizShift codebase is ready for but cannot
> perform on its own.
>
> **Scope — enterprise (`DB_PROVIDER=mssql`) go-live.** Every gate and
> task below assumes an enterprise deployment: an external SQL Server,
> Helm/systemd, real multi-user auth, HSM-backed KEK, and a DR cluster.
> The default embedded-SQLite single-user install is not a production
> go-live shape and does not require `MSSQL_CONNECTION_STRING`, the
> `/setup` bootstrap, per-user login, or the SQL-Server preflight checks.

---

## How to use this page

1. **Pre-go-live checklist** (§1) — must be green before the first
   production cutover. Block the cutover on any unchecked item.
2. **First-90-days operational tasks** (§2) — must be completed within
   90 days of go-live to satisfy the original security posture commitments
   (HSM-backed encryption, signed DR exercise, CyberArk migration).
3. **Ongoing operational duties** (§3) — recurring cadence (quarterly DR,
   90-day key rotation, annual policy review).
4. **Deferred / future-state items** (§4) — known gaps that have a
   working fallback today and a documented upgrade path.

Each row in every table includes:

- **What** — the action.
- **Why** — what breaks or is non-compliant if it's skipped.
- **Where** — the doc + script + config artifact that's already in the
  repo waiting for you.
- **Owner** — the customer-side role that owns the action.

---

## 0. Go / No-Go decision

**Top-line verdict (2026-07-03): _conditionally ready_ — the codebase is
feature-complete and every security guarantee is enforced in code; go-live is
gated on the customer-side operator actions below.** None of these rows is a
code change; each is verified by an *executable* truth source, not by
self-report. The full detail lives in §1–§2 — this table is the decision-level
index.

| Gate | How to verify (executable) | Blocks go-live? | Owner | Detail |
|---|---|---|---|---|
| Production secrets + boot guards | App boots in `NODE_ENV=production` (it fails fast otherwise — `validateProductionSecrets()` enforces `SESSION_SECRET` ≥32, `SHARED_GATE_PASSWORD` ≥12 & ≠ default, non-empty `MSSQL_CONNECTION_STRING`, `WORKER_MODE=external`). | **Yes** | Platform | §1.1, §1.8a |
| TLS at the proxy | Session cookie persists through the F5/nginx front door (`Secure:true` in prod). | **Yes** | Network | §1.2 |
| Preflight all-green | `npx tsx scripts/preflight.ts` on the prod host exits 0 with no `FAIL`. | **Yes** | Platform | §1.8 |
| Readiness attestation green | `GET /api/admin/readiness/attestation` returns **200** — it **409 `NOT_READY`s** while any critical check blocks, and never fabricates state. | **Yes** | Platform + Auditor | `server/routes/readiness.ts` |
| Secrets provider wired | `SECRETS_PROVIDER=vault` (via ESO) or `=cyberark`; the chart-managed Secret is dev/CI only. | **Yes** | Security | §1.5, §2.4 |
| Signed pilot sign-off | Four signatures archived per the pilot proposal (EARB will not accept self-reported readiness). | **Yes** | CoE + Auditor + Privacy | §1.15 |
| HSM KEK · signed DR exercise · PHI-policy commissioning | First-90-days posture commitments (HSM §2.1, DR §2.3, PHI policy §2.5); file an auditor exception if not met within 90 days. | No (90-day) | Security + DR + Compliance | §2 |
| Measured measure-fidelity (vs heuristic) | `/admin/measure-fidelity` shows a live density + resolved endpoints; conversions then carry a "Measured: X% data" badge instead of "Heuristic estimate". | No (optional) | Platform | §2.7, [`./measured-fidelity.md`](./measured-fidelity.md) |

> **The attestation endpoint is the single source of truth for the four
> critical technical gates.** It refuses to emit a "ready" artifact while any
> critical check is blocking — so "the API returned 200" is the go signal, not
> any prose on this page.

---

## 1. Pre-go-live checklist

Block production cutover on any unchecked row.

| # | What | Why | Where | Owner |
|---|---|---|---|---|
| 1.1 | Set `MSSQL_CONNECTION_STRING`, `SESSION_SECRET` (≥32 chars), and `SHARED_GATE_PASSWORD` (≥12 chars, **not** the default `"vizshift"`) in production. | App refuses to boot otherwise — `validateProductionSecrets()` in `server/services/secrets/provider.ts` enforces all three (G7, G9). | [`./configuration.md`](./configuration.md), [`./secrets.md`](./secrets.md) | Platform |
| 1.2 | Front the app with HTTPS at nginx/F5; the session cookie is `Secure: true` in production and will not persist over plain HTTP (G8). | Login + gate cookie silently drop on plain HTTP, breaking 100% of users. | [`./security.md`](./security.md) §TLS | Network / Platform |
| 1.3 | Configure the customer-controlled OpenAI tenant (`OPENAI_API_KEY` + optional `OPENAI_BASE_URL`) **or** intentionally leave AI off. | Production refuses to fall back to Replit-managed AI keys (`server/services/openaiClient.ts`); without a key, all AI endpoints return `503 AI_NOT_CONFIGURED`. | [`./ai-governance.md`](./ai-governance.md), `replit.md` §AI integration | Security + Platform |
| 1.3a | **If using Azure OpenAI instead of OpenAI direct (Task #127):** set `AI_PROVIDER=azure_openai` and either (a) `AZURE_OPENAI_ENDPOINT` + `AZURE_OPENAI_DEPLOYMENT` + `AZURE_OPENAI_API_KEY` (+ optional `AZURE_OPENAI_API_VERSION`, default `2024-10-21`), or (b) `AZURE_OPENAI_USE_MANAGED_IDENTITY=true` with workload-identity / pod-identity bound to a service principal that has `Cognitive Services OpenAI User` role on the AOAI resource. Verify via `POST /api/admin/ai-credentials/test` (returns the deployment name as `sampleModel` on success). The PHI gate (Task #75) and 429 `Retry-After` backoff apply identically — provider choice is invisible to the rest of the platform. | The provider abstraction is plumbed through every callsite, but the Azure-side IAM and BAA wiring are the customer's responsibility. Managed identity is strongly preferred over an API key for production. | [`./ai-governance.md`](./ai-governance.md), `replit.md` §AI integration | Security + Platform |
| 1.4 | If AI is enabled: confirm OpenAI **or Azure OpenAI** agreement covers the data class (job names, expression text, audit summaries) and choose the PHI policy mode (`block` / `redact_then_send` / `allow_with_consent`, default `block`). For Azure: confirm the BAA covers the chosen deployment + region. The Go-Live `phi-policy` check verifies itself from the persisted policy row — it turns green on its own once a policy is saved via `/admin/phi-policy`, and warns (outbound AI failing closed to block) if a saved row becomes unreadable after a `SESSION_SECRET` rotation (Task #546). | Outbound PHI gate is documented as a customer-policy decision; `block` is safe-default but may surprise users. | [`./ai-governance.md`](./ai-governance.md) §Outbound PHI policy | Compliance |
| 1.5 | Wire HashiCorp Vault via External-Secrets-Operator (chart-managed Secret is dev/CI only — the template hard-fails if both are enabled at once). Once wired, the Go-Live `kek-provider` / `secrets-provider` checks verify themselves — a live wrap→unwrap round-trip against the KEK provider and a live presence-read of `SESSION_SECRET` through the secrets provider (Task #546); probe failures degrade to a warn, never a fabricated pass. | Closes G12 trust boundary; chart-managed Secrets bypass your existing rotation policy. | [`../deploy/helm/vizshift/README.md`](../deploy/helm/vizshift/README.md), [`./secrets.md`](./secrets.md) §Vault | Security + Platform |
| 1.6 | Pick a Helm tier and install: pilot (~50 analysts) / departmental (~200) / enterprise (~1000). | Without an explicit overlay, defaults are sized for pilot. | [`../deploy/helm/vizshift/README.md`](../deploy/helm/vizshift/README.md) | Platform |
| 1.6a | Download and archive the GitHub Release's `release-identity.json`, then deploy through `scripts/helm-release.sh deploy --identity release-identity.json --release vizshift --namespace vizshift --values values-prod-ha.yaml --evidence-dir /var/log/vizshift/deployment-evidence`. | Production identity is the exact `repository@sha256:…` bytes plus full commit/source identity. Tags are mutable discovery aliases and are prohibited as deploy or rollback targets. | [`./ci-cd.md`](./ci-cd.md) §Container image consumption, [`../scripts/helm-release.sh`](../scripts/helm-release.sh) | Platform |
| 1.7 | Enable network egress allowlist on the app pods: MSSQL, OpenAI (if used), KEK provider, S3, sidecar VMs, cluster DNS — plus, **only if the Fabric features are configured**: Entra ID (`login.microsoftonline.com:443`) and the Fabric API (`api.fabric.microsoft.com:443`) for `fabric_warehouse` registry probes (Task #418) and Fabric data movement (Task #469), and the customer's `*.datawarehouse.fabric.microsoft.com:1433` TDS endpoint for warehouse probes — and nothing else. **Vault is deliberately excluded** from app-pod egress when secrets come via External-Secrets-Operator (only ESO talks to Vault). If you instead choose `SECRETS_PROVIDER=vault` (the in-process VaultProvider in `server/services/secrets/provider.ts` makes direct HTTPS calls to Vault), you MUST add Vault to the app-pod egress allowlist — pick one path and align your NetworkPolicy with it, never both. | Default-deny + per-egress allowlist is required by G12. Adding Vault to the app egress in the ESO path would let a compromised app pod exfiltrate every secret; omitting it in the in-process path will silently break boot. | [`./security.md`](./security.md), [`../deploy/helm/vizshift/README.md`](../deploy/helm/vizshift/README.md), [`./secrets.md`](./secrets.md) | Network + Security |
| 1.8 | Run `npx tsx scripts/preflight.ts` against the production host. Address every `FAIL`, track every `WARN` as a 30-day ticket. | The preflight is the canonical go-live gate and is wired into the change-management runbook. | [`./operator-handoff.md`](./operator-handoff.md) §4 | Platform |
| 1.8a | Set `WORKER_MODE=external` on every production deployment shape (the Helm chart already pins this on both `web` and `worker` pods; only relevant for non-Helm rollouts or `--set` overrides). | Task #124: the app refuses to boot in production with `WORKER_MODE` unset or `inline` — the inline worker saturates the web tier at enterprise scale. The boot exit is fatal with a log line pointing at `docs/operations.md` § Scaling out. | [`./operations.md`](./operations.md) § Scaling out, [`../deploy/helm/vizshift/values.yaml`](../deploy/helm/vizshift/values.yaml) | Platform |
| 1.9 | Set the three service tokens that gate the on-prem ingestion + sidecar APIs and store them in your secret store (≥32 chars each, constant-time compared server-side): `WATCHER_SERVICE_TOKEN`, `POSTPROCESS_SERVICE_TOKEN`, `VISUAL_FIDELITY_SERVICE_TOKEN`. If `STORAGE_DRIVER=s3`, also set `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` per [`./configuration.md`](./configuration.md). | Without these, the watcher won't ingest, sidecars won't claim work, and uploads fail. | [`./configuration.md`](./configuration.md), [`./sidecars.md`](./sidecars.md) | Platform |
| 1.10 | Provision the Windows sidecar tier from the Packer gold image (air-gapped install instructions if your Windows tier has no internet egress). | Postprocess + visual-fidelity sidecars require Power BI Desktop + pbi-tools + Tabular Editor 2 on Windows; conversion still works without them but PBIX-Desktop validation and per-page visual fidelity scoring are silently skipped. | [`./sidecars.md`](./sidecars.md), [`./sidecars.md`](./sidecars.md), [`./sidecars.md`](./sidecars.md), [`../deploy/sidecar-vm/README.md`](../deploy/sidecar-vm/README.md) | Windows admins |
| 1.11 | Enable the three systemd timers on the Linux DB host (the unit + timer files are in the repo, ready for `systemctl enable --now`): `vizshift-backup.timer`, `vizshift-restore-drill.timer`, `vizshift-audit-anchor.timer`. | The repo cannot enable systemd units from a sandbox; without enabling, nightly backup, weekly restore drill, and WORM anchor never run. | [`../deploy/systemd/`](../deploy/systemd/) (each .service file has the `systemctl` command in its header), [`./backup-restore.md`](./backup-restore.md), [`./audit-integrity.md`](./audit-integrity.md) | DBA / Platform |
| 1.12 | Configure the WORM target for the audit-anchor timer (S3 Object Lock, Azure Blob immutability, NetApp SnapLock, or MinIO retention — pick the one your platform team has standardized) and edit the `[Service]` block accordingly. | The systemd unit ships with an example AWS S3 Object Lock command; uploading to a non-immutable bucket defeats the tamper-evident purpose. | [`./audit-integrity.md`](./audit-integrity.md), [`../deploy/systemd/vizshift-audit-anchor.service`](../deploy/systemd/vizshift-audit-anchor.service) | Security + Platform |
| 1.13 | WAF rules in front of the ingress (the in-app rate limiters are belt-and-suspenders, not a replacement for an enterprise WAF). | Application-layer limiters protect against runaway clients but not against a coordinated attack. | [`./operator-handoff.md`](./operator-handoff.md) §6 | Network / SecOps |
| 1.14 | OS-level patching, file-integrity monitoring, EDR on every host (web/worker/DB/sidecar). | Outside the application's scope by design. | [`./security.md`](./security.md), [`./operations.md`](./operations.md) | SecOps |
| 1.15 | **Run a structured pilot** before committing the wave-1 (200–500 dashboard) cutover: follow the pilot proposal — scope, dashboard cohort, pilot-analyst roster, isolated environment, week-8 go/no-go meeting, and four signatures (CoE sponsor / platform owner / auditor / Privacy Office). | EARB will not accept self-reported wave-1 readiness — the signed pilot artifacts ARE the evidence. | [`./pilot-proposal.md`](./pilot-proposal.md) | CoE sponsor + platform owner + auditor + Privacy Office |
| 1.16 | **Confirm real multi-user auth is on** (enterprise `DB_PROVIDER=mssql` — the local/sqlite default has auth disabled by design and never presents `/setup` or per-user login): `AUTH_DISABLED` and `PORTAL_ONLY` must be **unset** (or `false`) in production. First visit on an empty DB redirects to `/setup` (first-run admin bootstrap); every additional account comes from an admin invite link (`/admin/users`) or SSO JIT — there is no open self-registration. Verify per-user sessions on the shared VM: two people in two browsers see their own username + role in the header, and **Sign out** ends only that person's session (back to `/login`; signing in again is required). | `AUTH_DISABLED` / `PORTAL_ONLY` are bypass modes for dev and the hosted demo/download portal: every visitor silently shares one built-in anonymous admin, audit rows all attribute to it, and logout cannot work (the next request signs the visitor straight back in — the header shows a "Sign-in off" badge instead of a Sign out button in these modes). On a multi-user shared server that is an access-control and audit-attribution failure. | [`./sso.md`](./sso.md), [`./api-reference.md`](./api-reference.md) §auth, `replit.md` §Gotchas (first-admin bootstrap) | Platform + Security |
| 1.17 | **Review the session lifetime policy** (Task #292). Defaults ship HIPAA-sensible: 30-min idle timeout + 12-h absolute cap, enforced server-side (`SESSION_IDLE_TIMEOUT_MS` / `SESSION_ABSOLUTE_TIMEOUT_MS`, `0` opts a check out — document any opt-out as a risk acceptance). Users get a "still there?" warning ~2 min before idle expiry; background polling does NOT keep sessions alive. The warning is cross-tab aware (Task #298): activity in any tab of the same browser session keeps every tab signed in, an open warning dismisses itself when another tab is active, and idle sign-out fires only once ALL tabs are idle past the limit (the absolute cap still ends every tab at once). **After SSO is proven live**, disable the local password form from `/admin/users` → Auth settings (the disabling admin must be SSO-signed-in; every change is audit-chained). Record `LOCAL_AUTH_ENABLED=true` in the incident runbook as the break-glass re-enable path. | Idle workstations in shared clinical spaces are a walk-up PHI exposure; a live local password form after SSO cutover is a standing credential-stuffing surface. | [`./sso.md`](./sso.md) §Break-glass, [`./api-reference.md`](./api-reference.md) §Auth settings, `threat_model.md` §Sessions | Security + Platform |
| 1.18 | **Acknowledge the data-platform stability check** (Go-Live Readiness → "Data platform stability reviewed", category *Data*). Before cutover the data-platform owner confirms: upstream endpoints behind re-bound QVD registry mappings are stable (or the move date is sequenced into the wave plan), QVDs with no live upstream have a bulk-export/snapshot plan for history, and the placeholder burn-down list has a named owner. Manual-ack by design — VizShift can verify its own conversions, not your warehouse roadmap. | A cutover executed while the data platform underneath is still moving re-opens every "done" dashboard; the check cannot auto-pass and the attestation endpoint counts it like any other manual gate. | [`./pilot-brief-data-layer.md`](./pilot-brief-data-layer.md) §6 | Data-platform owner + CoE sponsor |

### 1.8b — Host-only preflight checks (run at cutover on the live host)

Row 1.8's `npx tsx scripts/preflight.ts` runs ~16 checks. The **code-only**
subset — `tsc`, `vitest`, `no-returning-in-backend`, `no-limit-in-backend`,
`pbix-schema-drift`, `session-secret-strength`, and `oidc-config-coherent` — is
already certified green in CI **before** cutover and needs no live host. The
checks below are the subset that can **only** pass against the live production
install (a real SQL Server, the configured storage bucket, the running server,
the on-host anchor paths), so they are the operator's to run **on the target
host at cutover**. Running the single aggregate command in row 1.8 exercises all
of them together and exits `0` only when every one is green; the per-check
`--only=` commands below let you re-run one in isolation after fixing a `FAIL`.
Every check is **read-only** except `restore-drill` (which creates and drops a
temp DB). Add `--json` to any command for a machine-readable report.

| Check | What it certifies (host-only because…) | Exact command |
|---|---|---|
| `required-env-vars` | `MSSQL_CONNECTION_STRING` + `SESSION_SECRET` are actually present in the production environment. | `npx tsx scripts/preflight.ts --only=required-env-vars` |
| `mssql-reachable-and-seeded` | SQL Server is reachable via `MSSQL_CONNECTION_STRING` and the DB is seeded (`0` tables ⇒ you forgot `npm run db:push`; fewer than the 66 the initial migration creates ⇒ partial schema). The exact schema set is certified by `migration-ledger-status` below, not by a table count. | `npx tsx scripts/preflight.ts --only=mssql-reachable-and-seeded` |
| `migration-ledger-status` | The on-disk `migrations/mssql/` set matches the `__schema_migrations` ledger — catches drift, an un-applied migration, or a missing ledger table. | `npx tsx scripts/preflight.ts --only=migration-ledger-status` |
| `audit-chain-verify` | The `audit_log` SHA-256 hash chain verifies end-to-end (G5) against the live DB. | `npx tsx scripts/preflight.ts --only=audit-chain-verify` |
| `bucket-encryption-audit` | Every `uploads/<uuid>` object in the production S3 bucket is encrypted (envelope or SSE-KMS). Auto-`SKIP` unless `STORAGE_DRIVER=s3` with S3 creds set. | `npx tsx scripts/preflight.ts --only=bucket-encryption-audit` |
| `anchor-cookie-readable` | The WORM anchor cookie file is readable (`ANCHOR_COOKIE_FILE`, default `/etc/vizshift/anchor.cookie`). | `npx tsx scripts/preflight.ts --only=anchor-cookie-readable` |
| `anchor-out-dir-writable` | The anchor output dir is writable (`ANCHOR_OUT_DIR`, default `/var/lib/vizshift/anchors`). | `npx tsx scripts/preflight.ts --only=anchor-out-dir-writable` |
| `metrics-endpoint` | `/metrics` returns 200 on the running server (`PREFLIGHT_BASE_URL`, default `http://localhost:5000`). | `npx tsx scripts/preflight.ts --only=metrics-endpoint` |
| `api-health-endpoint` | `/api/health` returns 200 — the API surface is up with its DB + storage probes green. | `npx tsx scripts/preflight.ts --only=api-health-endpoint` |
| `restore-drill` (opt-in) | A full `RESTORE DATABASE` of a real `.bak` (`$VIZSHIFT_BACKUP_DIR`, needs `sqlcmd`) succeeds **and** the audit chain verifies on the restored copy. Slow; mutates a temp DB. | `npx tsx scripts/preflight.ts --with-restore --only=restore-drill` |

---

## 2. First-90-days operational tasks

These commitments were made in the security posture; complete within 90
days of cutover or file an exception with the auditor.

| # | What | Why | Where | Owner |
|---|---|---|---|---|
| 2.1 | **Wire the customer's HSM** to the KEK provider (`KEK_PROVIDER=azure` for Azure Key Vault, or `=thales` for Thales CipherTrust). The `LocalKekProvider` is **dev/CI only** and must not be left in production. **One-time install step:** for the Azure path, run `npm install @azure/keyvault-keys` (the SDK is dynamic-imported so non-Azure installs don't pay the cost — `@azure/identity` is already in `package.json`). For the Thales path, run the one-time install `npm install @thalesgroup/ciphertrust` (the SDK is dynamic-imported so non-Thales installs pay zero startup cost) — see `docs/encryption.md` §"Thales CipherTrust" for the env-var surface. | Closes G3 properly; without an HSM, KEK material lives derived from `SESSION_SECRET` and a session-secret rotation costs you all blob plaintext. | [`./encryption.md`](./encryption.md) §Operator runbook + §"Azure Key Vault" (project task #88 tracks) | Security + Platform |
| 2.2 | **Backfill envelope-encrypt every pre-existing PHI blob.** Run `scripts/encrypt-existing-blobs.ts` in dry-run, then in 500-blob batches until `remainingUnencrypted: 0`. Then set `ENVELOPE_ENCRYPTION_ENABLED=true` and restart so new uploads also encrypt. | Without backfill, every blob written before envelope encryption was enabled remains plaintext on the storage substrate; G3 only protects new writes. | [`./encryption.md`](./encryption.md) §Enabling on an existing install (project task #89) | Platform |
| 2.3 | **Run the first signed end-to-end DR exercise** on the customer's rehearsal host: execute `scripts/dr-exercise.sh` against a real backup set, capture the resulting `evidence/dr-YYYY-MM-DDTHHMMSSZ.md`, collect the three sign-off signatures (Operator / DR Lead / Audit), archive to the WORM bucket, and add the link to the run-notes table. | Closes G5/G12 with audit evidence. The exercise is the audit evidence — its value is precisely that it ran against production-shaped backups and a real DR-cluster Helm install; no synthetic substitute is acceptable. | [`./dr-runbook.md`](./dr-runbook.md) §5, [`../evidence/README.md`](../evidence/README.md), [`../scripts/dr-exercise.sh`](../scripts/dr-exercise.sh) (project task #141) | DR Lead + Auditor |
| 2.4 | If CyberArk is the customer's primary vault: set `SECRETS_PROVIDER=cyberark` + `CYBERARK_MODE=ccp` (or `=conjur`) and provision the credentials per `server/services/secrets/provider.ts → CyberArkProvider`. **CCP mode** needs `CYBERARK_CCP_URL`, `CYBERARK_CCP_APP_ID`, `CYBERARK_CCP_SAFE`, and the mTLS client cert/key file paths (`CYBERARK_CCP_CLIENT_CERT_PATH`, `CYBERARK_CCP_CLIENT_KEY_PATH`, optional `CYBERARK_CCP_CA_PATH`). **Conjur mode** needs `CYBERARK_CONJUR_URL`, `CYBERARK_CONJUR_ACCOUNT`, `CYBERARK_CONJUR_HOST_ID`, `CYBERARK_CONJUR_API_KEY`. The provider is fail-closed in production — boot will throw if config is incomplete. | Closes G-ENT-04. Vault remains the documented default if the customer hasn't standardized on CyberArk. | [`./secrets.md`](./secrets.md) §CyberArk (project task #92, closed by Task #160) | Security |
| 2.5 | Commission the AI PHI-policy via the admin UI at **`/admin/phi-policy`** (form ships in-app, wired in `client/src/App.tsx`). Pick the mode (`block` / `redact_then_send` / `allow_with_consent`), tune MRN regex patterns, set the INLINE LOAD row threshold, upload the names allowlist (Bloom-filter hashed server-side; raw list discarded). Default is `block`. | Closes G-ENT-05. Default `block` mode mitigates the gap pre-commissioning. | [`./ai-governance.md`](./ai-governance.md) + admin UI at `/admin/phi-policy` (project task #94) | Frontend + Compliance |
| 2.6 | Capture the published 72-hour soak result and three sizing anchor points (pilot / departmental / enterprise) in `docs/performance-baseline.md`. The performance scenarios run today; what's missing is the published numbers from your hardware. | The baseline numbers in the doc are the developer's reference rig; your real numbers belong there. | [`./performance-baseline.md`](./performance-baseline.md) (project task #98) | Platform + Performance |
| 2.7 | **(Optional) Enable measured measure-fidelity** by pointing VizShift at your Qlik Engine + Power BI XMLA endpoints. Set `QLIK_BASELINE_BASE_URL` + `QLIK_BASELINE_TOKEN` (the client rewrites the URL to `wss://` for the Engine API) and the XMLA endpoint / dataset ID / token via **`/admin/measure-fidelity`** (or `XMLA_ENDPOINT` / `XMLA_DATASET_ID` / `XMLA_TOKEN`), then pick a sampling density (default `medium`, N=1000). **Verify + prove it:** run `measure-fidelity status` (confirms the resolved endpoints + whether the comparator would run; exit 1 while a blocker remains) then `measure-fidelity run --job <id>` against several representative migrated dashboards to produce real evaluated `dataMatchPct` badges — record the data % + any mismatches for go/no-go sign-off (`--json` for evidence capture). | Until both endpoints resolve, the runner returns a typed `no_xmla_endpoint` / `no_qlik_app` outcome and every conversion's fidelity badge honestly reads **"Heuristic estimate"** instead of "Measured: X% data". **Not a go-live blocker** — it is the switch from estimated to measured fidelity. | [`./measured-fidelity.md`](./measured-fidelity.md) §"Operator self-test", admin UI `/admin/measure-fidelity` | Platform |

---

## 3. Ongoing operational duties

| Cadence | What | Where | Owner |
|---|---|---|---|
| Hourly (automated) | SQL Server transaction-log backup → `$VIZSHIFT_BACKUP_DIR`. RPO commitment is ≤ 1h; if log shipping pauses for >1h, alert. | [`./backup-restore.md`](./backup-restore.md), [`./dr-runbook.md`](./dr-runbook.md) §1 | DBA |
| Nightly (automated by `vizshift-backup.timer`) | Full DB backup + storage rsync. | [`./backup-restore.md`](./backup-restore.md) | DBA |
| Nightly (automated by `vizshift-audit-anchor.timer`) | Capture audit-chain anchor → upload to WORM bucket. Alert if `systemctl is-failed vizshift-audit-anchor.service` ≠ `inactive`. | [`./audit-integrity.md`](./audit-integrity.md) | SecOps |
| Weekly (automated by `vizshift-restore-drill.timer`) | `restore-drill.ts` against the latest `.bak` — restore to scratch DB, verify audit chain, drop. | [`./backup-restore.md`](./backup-restore.md) | DBA |
| Quarterly Q1/Q2/Q3 | Shorthand DR exercise via `scripts/dr-exercise.sh` against a scratch namespace; sign + archive evidence. | [`./dr-runbook.md`](./dr-runbook.md) §5 | DR Lead |
| Quarterly Q4 | Full DR exercise — same script with a real DNS cut-over to the DR-region cluster, hold for 1 hour, cut back. Evidence includes cut-over latency. | [`./dr-runbook.md`](./dr-runbook.md) §5.Cadence | DR Lead + Network |
| Every 90 days (automated by `vizshift-kek-rotation.timer`) | KEK rotation runs automatically on the quarterly cadence (`OnCalendar=*-01,04,07,10-01 03:30 UTC`, outside the backup + restore-drill windows). The unit + timer files ship at [`../deploy/systemd/vizshift-kek-rotation.{service,timer}`](../deploy/systemd/) — enable once on the app host with `systemctl enable --now vizshift-kek-rotation.timer`. Operator quarterly steps: (a) verify the previous run succeeded (`systemctl status vizshift-kek-rotation.service` + `journalctl -u vizshift-kek-rotation.service`); (b) provision the new KEK version in the HSM (Azure: new key version; Thales: rotate key in CipherTrust); (c) restart the app so the provider picks up the new active version (the timer's next firing re-wraps every existing DEK). Retain old version 90 days for read-only break-glass. **Manual break-glass:** `npx tsx scripts/rotate-kek.ts` is preserved for ad-hoc / out-of-band rotations. | [`./encryption.md`](./encryption.md) §KEK rotation (Task #160 closed the engineering half of project task #90) | Security |
| Every 90 days | `SHARED_GATE_PASSWORD` rotation; bounce sessions per [`./secrets.md`](./secrets.md) §Operational addendum (express-session captures the secret at middleware setup). | [`./secrets.md`](./secrets.md) | SecOps |
| On every dependency change **+ weekly (automated)** | `npm audit --omit=dev` in CI must remain `0 critical, 0 high` (G11). CI also re-runs the gate on a weekly schedule, and the Go-Live Readiness `dependency-audit` check measures it live on the host, re-measured daily by an in-app scheduler (Task #546; `DEP_AUDIT_SCHEDULER=off` to disable, `DEP_AUDIT_INTERVAL_MS` / `DEP_AUDIT_INITIAL_DELAY_MS` to tune) — advisories published against an idle tree surface within a day on a running host instead of silently going stale. | [`./security.md`](./security.md), [`./ci-cd.md`](./ci-cd.md) | Engineering |
| On every release | Re-run `npx tsx scripts/preflight.ts` on the production host. | [`./operator-handoff.md`](./operator-handoff.md) §4 | Platform |
| On every production deploy or rollback | Use `scripts/helm-release.sh`; archive its JSON evidence with change-control records. It waits atomically (default `--timeout 10m`) and verifies live web/worker digest refs before committing evidence. Roll back with `rollback --from-evidence <prior-successful-deployment-evidence.json>` so the exact prior digest bytes are restored. Failed Helm operations emit no evidence. Never type a tag as a rollback target. | [`./ci-cd.md`](./ci-cd.md), `evidence/deployment-template.json` | Platform |
| **After every publish/republish of the public download portal + weekly (automated)** | `npx tsx scripts/probe-live-portal.ts https://<production-host>` — anonymous probe that asserts the shared-password gate is enforcing (`/api/gate/status` → `{"unlocked":false}`, `/api/download/source` → 401 GATE_LOCKED for GET and HEAD). With `SHARED_GATE_PASSWORD` set in the local env it additionally unlocks (CSRF-header POST) and scans every zip entry for instance-data leaks (`.data/`, `data/`, `.agents/`, `test-results/`, `playwright-report/`, `*.db`/`*.sqlite*`/WAL/SHM, `.env*`). Non-zero exit = the published portal is not safe. Motivated by the 2026-08-14 incident: the gate was silently disabled on the live portal and the source zip (including the live SQLite DB) was served to anonymous visitors — dev behavior proves nothing about the published instance, because the build **and** secrets freeze at publish time. The **anonymous** checks also run automatically every week via `.github/workflows/live-portal-probe.yml` (configured by the repo variable `PRODUCTION_PORTAL_URL`; skips with a notice when unset) so a between-publish regression surfaces as a red scheduled CI run — see [`./ci-cd.md`](./ci-cd.md) §Scheduled live-portal probe. CI never holds `SHARED_GATE_PASSWORD`, so the zip-entry scan stays a manual post-publish duty. | `scripts/probe-live-portal.ts`, `.github/workflows/live-portal-probe.yml` | Platform |
| Policy decision (once) + annual review | **PHI retention/purge policy** — retention ships DEFAULT OFF (`RETENTION_PURGE_AFTER_DAYS=0`). Decide the blob-retention window with Compliance, set `RETENTION_PURGE_AFTER_DAYS` (plus optional `RETENTION_SWEEP_INTERVAL_MS` / `RETENTION_PURGE_BATCH_SIZE`) in the deployment env, and review annually. Enabling requires deployment access by design — there is deliberately no in-app write toggle. Verify sweeps via the read-only Retention card on `/admin/phi-policy` (last-run outcome + eligible counts) and the `retention_purged` audit rows. Audit rows are never purged (7-year retention duty unchanged). | `replit.md` Task #293, [`./data-model.md`](./data-model.md) §conversion_jobs | Compliance + Platform |
| Annually | Review the AI PHI policy thresholds + name allowlist (Bloom filter) against current PHI patterns. | [`./ai-governance.md`](./ai-governance.md) | Compliance |
| Annually | Audit-chain end-to-end re-verification across all archived WORM anchors (sample-based for >7-year-old material). | [`./audit-integrity.md`](./audit-integrity.md) | Auditor |

---

## 4. Deferred / future-state items

These have a working fallback today; the upgrade path is documented and
the project task is filed for when the customer chooses to invest.

| # | Item | Today's behavior | Upgrade path | Project task |
|---|---|---|---|---|
| 4.1 | Multi-field cross-product measured-fidelity tuples | **Per-tuple drilldown landed.** The comparator now samples the grand-total tuple PLUS per-cell single-field slices (dimension field × real value) via a Qlik-field → DAX `'Table'[Column]` resolver (`measureFidelityFieldResolver.ts`) sourced from the IR's `model.tablesByField` or reconstructed from `data_mappings`; per-tuple mismatches surface in the "Per-value measure fidelity" table. Still single-field slices, not full multi-field cross-products. | Enumerate real co-occurring multi-field tuples from a Qlik hypercube for full cross-product sampling. | [`./measured-fidelity.md`](./measured-fidelity.md) §"Per-dimension-tuple sampling" |
| 4.2 | Per-translator IR-emission migration | Translators emit legacy shape; `legacyWriter` consumes it | Migrate translator-by-translator to emit IR directly so `pbiToolsWriter` becomes the default | `docs/architecture/adr-002-pbix-writer.md` |
| 4.3 | Streaming GCM decrypt on `serveObject` | Buffers full blob (bounded by 500 MB upload cap) | AES-GCM-SIV chunked decrypt | `docs/encryption.md` §Out of scope |
| 4.4 | Browser-direct presigned-PUT envelope encryption | **Closed by Task #130.** Two operator-chosen modes: `UPLOAD_MODE=server_mediated` keeps app-layer envelope encryption (2× bandwidth through the web pod) OR `UPLOAD_MODE=presigned_put_with_sse_kms` swaps it for SSE-KMS pinned in both the presigned signed headers AND the bucket policy at `deploy/aws/sse-kms-required-bucket-policy.json`. Periodic auditor (`scripts/audit-bucket-encryption.ts`, hourly CronJob) emits the `vizshift_bucket_unencrypted_objects` gauge as a safety net. **Operator must:** (a) pick a mode, (b) for the SSE-KMS path, apply the bucket policy with your own KMS key ARN substituted, (c) enable `bucketAudit.enabled=true` in Helm values. See pre-go-live row 1.10 below. | `docs/encryption.md` §Browser-direct uploads, `replit.md` Task #130 |
| 4.5 | Auto-PR for new dependency security fixes | `npm audit` runs in CI; PRs are manual | Renovate / Dependabot config | project task #87 |
| 4.6 | Email/Teams alerting on registry drift / mapping breaks | Drift detected, written to audit, surfaced in admin UI | Wire to your enterprise alerting (Teams webhook / SMTP) | project tasks #47, #51 |
| 4.7 | ~~Native Tableau ingestion~~ — **out of scope as of 2026-05-12 (Task #147).** | VizShift is Qlik-only by design. The upload form, AI sizing assistant, and conversion endpoint all reject non-Qlik extensions. All marketing references to Tableau have been removed from the platform. | Not planned. If a customer needs Tableau → Power BI migration, recommend Vortex (Axis Group) or Microsoft's first-party Tableau migration tooling — those are the right tools for that job. | n/a — not a future VizShift feature |

---

## 5. What VizShift fundamentally cannot do for any customer

Cross-reference to [`./automation.md`](./automation.md) §❌:
visual layout/styling polish in Power BI Desktop, custom Qlik extension
replacement, NPrinting → Paginated Reports migration, mashup integration
re-implementation, star-schema redesign decisions, UAT, cutover
communication. These are owned by the migration team end-to-end and are
documented separately because they apply per-dashboard, not as a one-time
platform task.

---

## 6. Where to file questions

| Question type | Who owns it | Doc |
|---|---|---|
| "Is the app misbehaving?" | Platform | [`./troubleshooting.md`](./troubleshooting.md), [`./operations.md`](./operations.md) |
| "Is a dashboard converting wrong?" | Migration team → Engineering | [`./conversion-engine.md`](./conversion-engine.md), [`./translation-fidelity.md`](./translation-fidelity.md) |
| "Did this user actually do this thing?" | Compliance | [`./audit-integrity.md`](./audit-integrity.md) |
| "Can we recover from a disaster?" | DR Lead | [`./dr-runbook.md`](./dr-runbook.md) |
| "Is PHI safe at rest / in transit / on egress?" | Security | [`./encryption.md`](./encryption.md), [`./security.md`](./security.md), [`./ai-governance.md`](./ai-governance.md) |
| "Can we add another customer / org?" | Engineering | [`./architecture.md`](./architecture.md), [`./access-management.md`](./access-management.md) |
