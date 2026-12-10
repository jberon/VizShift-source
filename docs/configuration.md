# Configuration reference

Every VizShift setting is read from an environment variable at process start.
Source of truth: [`server/config.ts`](../server/config.ts) for worker tuning,
[`.env.example`](../.env.example) for the operator template.

Variables are grouped by concern. **Required** means the process will refuse
to start (or will start in an unsafe state with a loud warning) without it.
**Default** is what you get if you omit it.

## Production boot guard

When `NODE_ENV=production` (and `PORTAL_ONLY` is unset — see the bypass note
below), the app calls `validateProductionSecrets()` at boot and **refuses to
start** unless every row below holds. This is the authoritative refuse-to-boot
list — nothing outside it blocks boot — and each row is enforced in
[`server/services/secrets/provider.ts`](../server/services/secrets/provider.ts).
Fill these in first and a fresh production install boots on the first try —
or run `npm run go-live`, which generates the generatable rows
(`SESSION_SECRET`, `SHARED_GATE_PASSWORD`), sets `WORKER_MODE=supervised`,
flips `NODE_ENV=production`, and prints exactly what remains manual.

| Variable                      | Refuses boot unless                                                        | Applies when                                                                 |
| ----------------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `SESSION_SECRET`              | set **and** ≥ 32 characters                                               | always (local SQLite installs auto-mint one before this gate — see below)   |
| `SHARED_GATE_PASSWORD`        | set, **not** the default `vizshift`, **and** ≥ 12 characters             | enterprise (`DB_PROVIDER=mssql`) only — skipped for the default local SQLite install |
| `MSSQL_CONNECTION_STRING`     | non-empty                                                                 | enterprise (`DB_PROVIDER=mssql`) only — the default local SQLite install has no SQL Server |
| `WORKER_MODE`                 | equals `supervised` or `external`                                         | enterprise (`DB_PROVIDER=mssql`) only — the local SQLite install runs the inline worker |
| `UPLOAD_MODE`                 | equals `server_mediated` or `presigned_put_with_sse_kms`                  | `STORAGE_DRIVER=s3`                                                          |
| `S3_SSE_KMS_KEY_ID`           | non-empty                                                                 | `STORAGE_DRIVER=s3` **and** `UPLOAD_MODE=presigned_put_with_sse_kms`         |
| `ENVELOPE_ENCRYPTION_ENABLED` | truthy (`true` / `1` / `yes`)                                             | `STORAGE_DRIVER=s3` **and** `UPLOAD_MODE=server_mediated`                    |

**`PORTAL_ONLY=true` bypass.** The Replit download-portal deployment shape
sets `PORTAL_ONLY=true`; it has no database and no worker, so the
`SHARED_GATE_PASSWORD`, `MSSQL_CONNECTION_STRING`, `WORKER_MODE`, and S3 checks
are skipped entirely at boot. The download gate itself still ENFORCES at
runtime on portal surfaces — set a real `SHARED_GATE_PASSWORD` in the portal
environment; the default is acceptable only for throwaway previews.
`SESSION_SECRET` is only *relaxed*, not skipped — it is auto-generated when
unset (the portal uses an ephemeral in-memory session store), but a value that
**is** set must still be ≥ 32 characters or boot still fails.
**On-prem installs MUST leave `PORTAL_ONLY` unset** so the full guard fires
(threat-model G7/G9).

**Local SQLite install (default provider, `DB_PROVIDER` unset).** When the
resolved provider is embedded SQLite, `validateProductionSecrets()` treats the
install as single-user and skips the enterprise-shape rows entirely:
`SHARED_GATE_PASSWORD` (nothing is shared), `MSSQL_CONNECTION_STRING` (there is
no SQL Server), and the `WORKER_MODE` requirement (the inline worker
is the correct topology for one analyst on one machine). `SESSION_SECRET` is
the one row that still applies — but local boots auto-mint a persistent secret
into the data directory (`server/db/sqliteBoot.ts`) *before* this gate runs, so
no operator action is required. The enterprise rows fire only under
`DB_PROVIDER=mssql`.

Beyond this hard guard, the in-app Go-Live Cockpit (`/go-live`) flags
three more groups as **critical**/**operational** for a production go-live —
the app still boots without them, but they should be set before serving real
traffic: the three [service tokens](#service-tokens-ingestion-watcher--sidecars),
[`KEK_PROVIDER`](#encryption-at-rest-kek-provider), and
[`SECRETS_PROVIDER`](#secrets-provider-vault--cyberark).

## Server

| Variable          | Required | Default                  | Notes                                                                     |
| ----------------- | -------- | ------------------------ | ------------------------------------------------------------------------- |
| `NODE_ENV`        | yes      | —                        | Always `production` on-prem.                                              |
| `PORT`            | no       | `5000`                   | The Node process binds here. The reverse proxy forwards to it.            |
| `APP_PORT`        | no       | `5000`                   | Host port published by Docker Compose (`docker-compose.yml`).             |
| `PUBLIC_BASE_URL` | yes      | `http://localhost:5000`  | Used to build absolute upload URLs; **must match** the proxy hostname.    |

## Outbound proxy (corporate networks)

Hospital networks commonly force all outbound HTTPS through a corporate
proxy. VizShift honors the standard proxy environment variables in both the
web process and the conversion worker — at boot, when one of them is set,
undici's `EnvHttpProxyAgent` is installed as Node's global fetch dispatcher
(`server/proxySupport.ts`), so AI calls (OpenAI / Azure OpenAI / compatible
gateways) and Fabric data-movement API calls (Task #469 —
`login.microsoftonline.com` for Entra tokens, `api.fabric.microsoft.com` for
Copy-job create/run/poll) route through the proxy. Without this wiring
Node's `fetch` ignores these variables entirely.

| Variable      | Required | Default | Notes                                                                                      |
| ------------- | -------- | ------- | ------------------------------------------------------------------------------------------ |
| `HTTP_PROXY`  | no       | —       | Proxy URL for plain-HTTP requests. Lowercase `http_proxy` also works.                      |
| `HTTPS_PROXY` | no       | —       | Proxy URL for HTTPS requests (the common one). Lowercase `https_proxy` also works.         |
| `NO_PROXY`    | no       | —       | Comma-separated hosts/suffixes that bypass the proxy (internal AI gateways, vaults, etc.). |

SQL Server traffic is raw TCP (the `tedious` driver), not HTTP — it never
routes through the proxy, so the database needs no `NO_PROXY` entry.

**Verifying:** `GET /api/health` reports `checks.ai.proxy` as
`configured`/`not_configured`, and the admin diagnostics bundle
(`Go-Live Cockpit → Diagnostics`) includes the same signal plus set/unset
presence for all three variables.

## Database

VizShift ships two database providers, selected by `DB_PROVIDER`:

| Variable      | Required | Default    | Notes                                                                                              |
| ------------- | -------- | ---------- | -------------------------------------------------------------------------------------------------- |
| `DB_PROVIDER` | no       | `sqlite`   | `sqlite` (embedded, the default when unset) \| `mssql` (enterprise SQL Server). Setting `mssql` is the explicit enterprise opt-in. |

**Embedded SQLite (default, `DB_PROVIDER` unset).** Zero-configuration: the
app auto-creates the database file and auto-applies the `migrations/sqlite/`
migrations at boot (see [migrations.md](./migrations.md) and
`server/db/sqliteBoot.ts`) — no `db:push`, no connection string. The file lives
at `<data dir>/vizshift.db` (the data dir is resolved by `resolveDataDir()`).

**Windows desktop package.** The native launcher supplies
`DB_PROVIDER=sqlite`, `SQLITE_DB_PATH=%APPDATA%\VizShift\vizshift.db`, and
local storage under `%APPDATA%\VizShift\storage`; backups are under
`%APPDATA%\VizShift\backups`. These are launcher-managed values, not settings
to place in a deployment `.env`. The packaged child starts with a restricted
environment and does not inherit credentials from the launching shell.

| Variable         | Required | Default                        | Notes                                                                       |
| ---------------- | -------- | ------------------------------ | --------------------------------------------------------------------------- |
| `SQLITE_DB_PATH` | no       | `<data dir>/vizshift.db`      | Override the database file location. Omit to use the resolved data directory. |

**Enterprise SQL Server (`DB_PROVIDER=mssql`).** Runs against **SQL Server
2016 or later** (Standard, Enterprise, or Express edition). The connection
string is read from `MSSQL_CONNECTION_STRING` in either of two formats — the
parser in [`server/db.mssql.ts`](../server/db.mssql.ts) accepts both:

| Variable                   | Required | Default | Notes                                                                                                  |
| -------------------------- | -------- | ------- | ------------------------------------------------------------------------------------------------------ |
| `MSSQL_CONNECTION_STRING`  | yes (when `DB_PROVIDER=mssql`) | — | ADO-style key/value pairs **or** a `sqlserver://` URL. See examples below.                  |

**ADO-style** (the format SQL Server tooling emits):

```
Server=db.internal,1433;Database=vizshift;User Id=vizshift_app;Password=...;Encrypt=true;TrustServerCertificate=false
```

**URL-style** (mirrors how other DB drivers consume `DATABASE_URL`):

```
sqlserver://vizshift_app:...@db.internal:1433/vizshift?encrypt=true&trustServerCertificate=false
```

Notes:
- `Encrypt=true` is required for any non-loopback target. Set
  `TrustServerCertificate=true` only when pointing at a dev container with a
  self-signed cert.
- The login (`User Id` / URL userinfo) needs `db_owner` on the target database
  for `npm run db:push`; in production it can be downgraded to
  `db_datareader + db_datawriter + EXECUTE` once the schema is applied.
- Migrations live in `migrations/mssql/` and are applied by
  `scripts/mssql-migrate.ts` (which `npm run db:push` calls). Each file is
  split on `GO` and executed via Kysely.

## Sessions / auth

| Variable               | Required   | Default | Notes                                                                       |
| ---------------------- | ---------- | ------- | --------------------------------------------------------------------------- |
| `SESSION_SECRET`       | enterprise (`DB_PROVIDER=mssql`) | — | ≥32 random bytes. `openssl rand -hex 32`. Rotating it logs everyone out. **Local SQLite installs need not set this** — the app auto-mints a persistent secret into the data directory on first boot (`server/db/sqliteBoot.ts`) and reuses it, so sessions survive restarts. An explicitly configured value always wins. |
| `SHARED_GATE_PASSWORD` | enterprise (`DB_PROVIDER=mssql`), prod | — | Shared password for the source-zip download (`GET /api/download/source`). Production refuses the default `vizshift` or any value < 12 chars. Distribute out-of-band. Not required for a genuine local SQLite install; on shared portal surfaces (`REPLIT_DEPLOYMENT` set or `PORTAL_ONLY=true`) the gate enforces even under sqlite — set a real value there. |

## File storage

| Variable                | Required when            | Default          | Notes                                                                          |
| ----------------------- | ------------------------ | ---------------- | ------------------------------------------------------------------------------ |
| `STORAGE_DRIVER`        | always                   | `local`          | `local` \| `s3`. (No cloud-vendor SaaS driver — on-prem only.)                  |
| `LOCAL_STORAGE_DIR`     | `STORAGE_DRIVER=local`   | `/data/storage`  | Must be writable by UID 1001 (the container's `vizshift` user).               |
| `S3_ENDPOINT`           | `STORAGE_DRIVER=s3`      | —                | Full URL incl. scheme, e.g. `https://minio.example.internal`.                  |
| `S3_BUCKET`             | `STORAGE_DRIVER=s3`      | —                | Pre-create the bucket; VizShift will not create it.                           |
| `S3_REGION`             | `STORAGE_DRIVER=s3`      | `us-east-1`      | Set to whatever the S3-compatible endpoint expects.                            |
| `S3_ACCESS_KEY_ID`      | `STORAGE_DRIVER=s3`      | —                | Use a service account scoped to this bucket only.                              |
| `S3_SECRET_ACCESS_KEY`  | `STORAGE_DRIVER=s3`      | —                | Same scoping. Rotate per your secret-rotation policy.                          |
| `UPLOAD_MODE`           | `STORAGE_DRIVER=s3` (prod) | —              | `server_mediated` \| `presigned_put_with_sse_kms`. No implicit production default — boot refuses until it is set (see prose below). |
| `S3_SSE_KMS_KEY_ID`     | `UPLOAD_MODE=presigned_put_with_sse_kms` | —  | KMS key ARN/id baked into the presigned PUT's required signed headers and enforced by the bucket policy at `deploy/aws/sse-kms-required-bucket-policy.json`. |
| `ENVELOPE_ENCRYPTION_ENABLED` | `UPLOAD_MODE=server_mediated` (prod) | `false` | Truthy (`true`/`1`/`yes`). Enables app-layer envelope encryption on the streaming upload path; also governs server-side `putBuffer`/`writeUpload` writes regardless of `UPLOAD_MODE`. |

The S3 adapter uses path-style addressing (required for MinIO and NetApp
StorageGRID); AWS S3 also accepts it. How **browser uploads** are encrypted
depends on `UPLOAD_MODE` (boot-required in production when `STORAGE_DRIVER=s3`,
because the two modes have fundamentally different threat models):

- `server_mediated` — the browser PUTs to a Node-tier route, so bytes flow
  through the app process and application-layer **envelope encryption is
  applied inline**. Requires `ENVELOPE_ENCRYPTION_ENABLED=true` (the boot
  guard refuses this mode without it). Default-safe; costs 2× the bytes
  through the web pod (browser → web → S3).
- `presigned_put_with_sse_kms` — the browser PUTs **directly** to S3 via a
  15-minute presigned URL that pins SSE-KMS in required signed headers, which
  the bucket policy also enforces. Envelope encryption does **not** run on this
  path; it requires `S3_SSE_KMS_KEY_ID`.

Server-side writes (external worker mode, internal `putBuffer` / `writeUpload`
paths) apply envelope encryption whenever `ENVELOPE_ENCRYPTION_ENABLED=true`,
independent of `UPLOAD_MODE`. See [`./encryption.md`](./encryption.md) for the
full breakdown and the KEK provider table below.

## Encryption at rest (KEK provider)

Application-layer envelope encryption wraps every stored blob's
data-encryption-key (DEK) with a key-encryption-key (KEK) from the selected
provider. Turned on by `ENVELOPE_ENCRYPTION_ENABLED` (above); the KEK backend
is chosen by `KEK_PROVIDER`. Full design + rotation runbook:
[`./encryption.md`](./encryption.md).

| Variable                      | Required when                      | Default | Notes                                                                                                                     |
| ----------------------------- | ---------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------- |
| `KEK_PROVIDER`                | no                                 | `local` | `local` \| `azure` \| `thales`. `local` derives the KEK from `SESSION_SECRET` and is dev/CI/single-node only — the Go-Live Cockpit warns to move to `azure`/`thales` within 90 days of go-live. |
| `KEK_LOCAL_VERSION`           | no (`KEK_PROVIDER=local`)          | `v1`    | Version tag for local-KEK rotation via `scripts/rotate-kek.ts`.                                                          |

**Azure Key Vault** (`KEK_PROVIDER=azure`; auth via `DefaultAzureCredential` —
managed identity in production, `az` CLI in dev). One-time:
`npm install @azure/keyvault-keys`.

| Variable               | Required | Default  | Notes                                                                 |
| ---------------------- | -------- | -------- | --------------------------------------------------------------------- |
| `AZURE_KEY_VAULT_URL`  | yes      | —        | e.g. `https://kv-example.vault.azure.net`.                           |
| `AZURE_KEY_NAME`       | yes      | —        | Key identifier (no version suffix).                                  |
| `AZURE_KEY_VERSION`    | no       | (latest) | Pin a version; omit to track the current one (rotation-friendly).    |
| `AZURE_KEY_WRAP_ALGO`  | no       | `A256KW` | Set `RSA-OAEP-256` only when wrapping with an RSA key.               |

**Thales CipherTrust** (`KEK_PROVIDER=thales`; REST `wrap`/`unwrap`). See
[`./encryption.md`](./encryption.md) § Thales for the full runbook.

| Variable                 | Required | Default   | Notes                                                       |
| ------------------------ | -------- | --------- | ----------------------------------------------------------- |
| `THALES_CIPHERTRUST_URL` | yes      | —         | Base URL, e.g. `https://ct.example.local`.                  |
| `THALES_KEY_NAME`        | yes      | —         | Key name in the CipherTrust vault.                          |
| `THALES_API_TOKEN`       | yes      | —         | Bearer token — source from the secrets provider where possible. |
| `THALES_KEY_VERSION`     | no       | (current) | Pin a version; omit to track the current one.               |

## Service tokens (ingestion watcher + sidecars)

The file-drop watcher and the two Windows sidecar tiers (post-process,
visual-fidelity) authenticate to the API with bearer tokens instead of a
browser session. Each MUST be **≥ 32 characters** and identical on both the
API and the sidecar's environment. The readiness wizard marks all three
**critical** for production; the watcher process itself refuses to start
without `WATCHER_SERVICE_TOKEN`. Generate with `openssl rand -hex 32`.

| Variable                        | Required when                  | Default | Notes                                                            |
| ------------------------------- | ------------------------------ | ------- | --------------------------------------------------------------- |
| `WATCHER_SERVICE_TOKEN`         | file-drop watcher in use       | —       | Guards `POST /api/uploads/from-watcher`. The watcher exits if unset or < 32 chars. |
| `POSTPROCESS_SERVICE_TOKEN`     | post-process sidecar in use    | —       | Guards the PBIX post-process claim/result endpoints.            |
| `VISUAL_FIDELITY_SERVICE_TOKEN` | visual-fidelity sidecar in use | —       | Guards `POST /api/visual-fidelity/jobs/*`.                      |

## Secrets provider (Vault / CyberArk)

By default every secret is read from the environment (`.env` / process env).
For production, read them from HashiCorp Vault or CyberArk instead,
selected by `SECRETS_PROVIDER`. In production with a non-`env` provider the
loader is **fail-closed**: if the backend is unreachable or a secret is
missing, the app refuses to boot rather than silently falling back to `.env`.
Full runbook: [`./secrets.md`](./secrets.md).

| Variable           | Required | Default | Notes                                                                                     |
| ------------------ | -------- | ------- | ---------------------------------------------------------------------------------------- |
| `SECRETS_PROVIDER` | no       | `env`   | `env` \| `vault` \| `cyberark`. The readiness wizard warns to move off `env` for production. |

**HashiCorp Vault** (`SECRETS_PROVIDER=vault`; KV-v2 + AppRole). Usually wired
via External-Secrets-Operator in Kubernetes — see [`./secrets.md`](./secrets.md).

| Variable                  | Required | Default     | Notes                                          |
| ------------------------- | -------- | ----------- | ---------------------------------------------- |
| `VAULT_ADDR`              | yes      | —           | e.g. `https://vault.example.internal:8200`.    |
| `VAULT_APPROLE_ROLE_ID`   | yes      | —           | AppRole role id.                               |
| `VAULT_APPROLE_SECRET_ID` | yes      | —           | AppRole secret id.                             |
| `VAULT_KV_MOUNT`          | no       | `secret`    | KV-v2 mount path.                              |
| `VAULT_KV_PREFIX`         | no       | `vizshift` | Path prefix under the mount.                   |
| `VAULT_POLL_MS`           | no       | `60000`     | KV-version refresh poll interval (ms).         |

**CyberArk** (`SECRETS_PROVIDER=cyberark`), mode selected by `CYBERARK_MODE`
(`ccp` default, or `conjur`).

CCP mode (`CYBERARK_MODE=ccp`, mTLS):

| Variable                        | Required | Notes                                              |
| ------------------------------- | -------- | -------------------------------------------------- |
| `CYBERARK_CCP_URL`              | yes      | e.g. `https://ccp.example.internal`.               |
| `CYBERARK_CCP_APP_ID`           | yes      | Registered application id.                          |
| `CYBERARK_CCP_SAFE`             | yes      | Safe containing the VizShift secrets.             |
| `CYBERARK_CCP_CLIENT_CERT_PATH` | yes      | Client certificate for mTLS.                        |
| `CYBERARK_CCP_CLIENT_KEY_PATH`  | yes      | Client key for mTLS.                               |
| `CYBERARK_CCP_CA_PATH`          | no       | CA bundle to verify the CCP server cert.           |
| `CYBERARK_CCP_OBJECT_PREFIX`    | no       | Optional object-name prefix within the safe.       |

Conjur mode (`CYBERARK_MODE=conjur`, API key):

| Variable                          | Required | Notes                                    |
| --------------------------------- | -------- | ---------------------------------------- |
| `CYBERARK_CONJUR_URL`             | yes      | Conjur appliance URL.                    |
| `CYBERARK_CONJUR_ACCOUNT`         | yes      | Conjur account name.                     |
| `CYBERARK_CONJUR_HOST_ID`         | yes      | Conjur host identity.                    |
| `CYBERARK_CONJUR_API_KEY`         | yes      | API key for the host identity.           |
| `CYBERARK_CONJUR_VARIABLE_PREFIX` | no       | Optional variable-name prefix.           |

(`CYBERARK_POLL_MS` — optional, KV/secret refresh poll interval in ms — applies
to either mode.)

## Worker / queue tuning

All of these are documented in [`server/config.ts`](../server/config.ts) and
exposed at runtime via `GET /api/config` (consumed by the queue UI's
`Stalled` and `Attempt N/M` badges so server + UI stay in sync).

| Variable                 | Default      | Effect                                                                                                                            |
| ------------------------ | ------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `WORKER_MODE`            | `inline`     | `inline` runs jobs in the web process; `supervised` makes the app spawn and supervise its own worker child process (single-host production; `npm run go-live` sets it); `external` requires the `worker` compose profile or your own worker processes. **Production under `DB_PROVIDER=mssql` refuses to boot unless `supervised` or `external`** — the inline worker saturates the web tier at scale. Local SQLite installs run the inline worker by design (single user; the guard does not apply). |
| `STALE_MS`               | `900000`     | A job whose `claimed_at` is older than this is considered stalled. Set above your longest expected conversion + safety margin.    |
| `REAP_INTERVAL_MS`       | `60000`      | How often each worker scans for stalled jobs.                                                                                     |
| `REAP_ACTION`            | `requeue`    | `requeue` (default; respects retry budget) \| `fail` (terminal-fail with `terminal_reason='crashed'`).                            |
| `POLL_INTERVAL_MS`       | `1000`       | Cadence at which the worker polls `conversion_jobs` for newly-`pending` rows. SQL Server has no `LISTEN/NOTIFY`; this is the sole pickup signal. Raise to reduce DB load on idle clusters; lower for snappier pickup.                                                 |
| `MAX_CLAIM_ATTEMPTS`     | `3`          | After this many failed claims, the reaper terminal-fails with `terminal_reason='exhausted'`. Admin force-requeue resets to 0.    |
| `RETRY_BASE_MS`          | `5000`       | Base of the exponential-backoff schedule for reaper requeues. attempt N gets `RETRY_BASE_MS * 2^(N-1) * (0.5..1.5 jitter)`.       |
| `HEARTBEAT_INTERVAL_MS`  | `30000`      | Cadence at which the processor refreshes `claimed_at` inside a long phase. Must be < `STALE_MS / 3`.                              |
| `JOB_WATCHDOG_MS`        | `1800000`    | Budget for the post-admission conversion phases (source load → parse → convert → generate). A hung-but-alive phase keeps the heartbeat fresh (the reaper never fires), so the watchdog fails the job loudly instead of letting one stuck conversion stall the worker's claim loop. Admission-queue wait is not counted. `0` disables. |
| `ADMISSION_WAIT_CEILING_MS` | `2700000` | Ceiling on memory-admission *queue* wait — the phase `JOB_WATCHDOG_MS` deliberately excludes. A job not admitted within the ceiling is removed from the FIFO (followers proceed) and terminal-fails as a **permanent** error naming this knob, so it is never auto-retried into the same starved queue. Default 45 min. `0` disables. |
| `WORKER_UNKNOWN_SIZE_COST_BYTES` | `536870912` | Parse-memory admission charge for a full-read job whose recorded size is unknown (local paths are stat-ed exactly first). Default 512 MB ≈ the upload cap. Prevents unknown-size blobs from being admitted at cost 0 and bypassing `WORKER_MEMORY_BUDGET_BYTES`. `0` is invalid and clamps to the default. |

### Tuning rules of thumb

- **Slow conversions (multi-GB QVD)**: raise `STALE_MS` first, not
  `MAX_CLAIM_ATTEMPTS`. The retry budget protects against deterministic
  poison input — extending it hides bugs.
- **Bursty intake (10k upload at 8 AM)**: leave `STALE_MS` alone; scale out
  `worker` replicas. A worker that's not picking up jobs fast enough is a
  capacity problem, not a queue-tuning problem.
- **Flaky workers (OOM kills)**: lower `STALE_MS` so reaping is fast, and
  fix the OOM (raise the worker container memory limit, or split the input).

## AI features (optional)

The packaged child does not inherit credentials from the parent process.
Optional AI and connector integrations still make external network requests
when configured in the app and may send relevant data to those providers;
review egress and data-handling policy before enabling them.

| Variable          | Required when         | Default | Notes                                                                                  |
| ----------------- | --------------------- | ------- | -------------------------------------------------------------------------------------- |
| `OPENAI_API_KEY`  | AI features in use    | —       | Leave blank to disable Migration Advisor, AI Risk Analyzer, AI Assistant chat cleanly. |

## Notifications (optional)

| Variable             | Notes                                                                  |
| -------------------- | ---------------------------------------------------------------------- |
| `SLACK_WEBHOOK_URL`  | If set, completion/failure notifications are POSTed here.              |
| `SMTP_HOST` etc.     | Email notifications. See `server/services/notifications.ts` for full set. |

## Variables you should *not* set

- `REPL_ID`, `REPLIT_DOMAINS`, `DEFAULT_OBJECT_STORAGE_BUCKET_ID`,
  `PRIVATE_OBJECT_DIR`, `PUBLIC_OBJECT_SEARCH_PATHS` — these are Replit-only.
  On-prem they should be unset; the storage adapter falls back to
  `STORAGE_DRIVER=local` cleanly.

## Single Sign-On (OIDC + SAML)

Both protocols are **opt-in** and **independent** — enable either, both,
or neither. Local username/password always remains as the break-glass
path. Full setup with worked examples (Entra ID, ADFS, Cerner, Epic):
[`./sso.md`](./sso.md).

The `/login` page calls `GET /api/auth/sso-providers` to decide which
SSO buttons to render. The endpoint reports `oidc: true` / `saml: true`
**only when all required vars for that protocol are present** (gated by
`isOidcReady()` / `isSamlReady()`). Partial configuration → the
endpoint reports `false` and the button is hidden, so a half-configured
deployment never shows a broken button. If `OIDC_ISSUER_URL` is set but
the rest is missing, the boot log emits `OIDC setup skipped: …` (same
contract for `SAML_ENTRY_POINT`).

### OIDC (Sprint #9)

| Variable                  | Required when SSO is enabled | Default                                       | Notes                                                                                              |
| ------------------------- | ---------------------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `OIDC_ISSUER_URL`         | enables SSO                  | —                                             | Standards-compliant IdP URL. Setting this turns SSO on.                                            |
| `OIDC_CLIENT_ID`          | yes                          | —                                             | Application/client ID registered with the IdP.                                                     |
| `OIDC_CLIENT_SECRET`      | yes                          | —                                             | Confidential-client secret. Inject via vault / Docker secret; never commit.                        |
| `OIDC_CALLBACK_URL`       | yes                          | —                                             | Public absolute URL of the VizShift callback. Must be byte-for-byte registered in the IdP.        |
| `OIDC_SCOPE`              | no                           | `openid profile email`                        | Space-separated.                                                                                   |
| `OIDC_AUTHORIZATION_URL`  | no                           | `${issuer}/authorize`                         | Override only when the IdP doesn't follow the standard discovery layout.                           |
| `OIDC_TOKEN_URL`          | no                           | `${issuer}/token`                             | Same.                                                                                              |
| `OIDC_USERINFO_URL`       | no                           | `${issuer}/userinfo`                          | Same.                                                                                              |
| `OIDC_ROLES_CLAIM`        | no                           | `groups`                                      | Claim name carrying group / role membership.                                                       |
| `OIDC_ROLE_MAP_<group>`   | no                           | —                                             | One per group. Value is `admin` \| `analyst` \| `viewer`. Highest-privilege wins on multi-match.   |
| `OIDC_DEFAULT_ROLE`       | no                           | `viewer`                                      | Assigned when no mapped group matches.                                                             |

### SAML 2.0 (Sprint #11)

| Variable                       | Required when SSO is enabled | Default        | Notes                                                                                              |
| ------------------------------ | ---------------------------- | -------------- | -------------------------------------------------------------------------------------------------- |
| `SAML_ENTRY_POINT`             | enables SAML                 | —              | IdP single sign-on URL. Setting this turns SAML on.                                                |
| `SAML_ISSUER`                  | yes                          | —              | SP entity ID. Must match the IdP-side registration byte-for-byte.                                  |
| `SAML_CALLBACK_URL`            | yes                          | —              | ACS URL. The IdP form-POSTs the SAMLResponse here. TLS required in prod.                           |
| `SAML_IDP_CERT`                | yes                          | —              | IdP signing certificate (PEM). Public cert only — never the key.                                   |
| `SAML_PRIVATE_KEY`             | no                           | —              | SP private key for signed AuthnRequests / encrypted assertions.                                    |
| `SAML_DECRYPTION_PVK`          | no                           | —              | SP decryption key for encrypted assertions.                                                        |
| `SAML_ROLES_ATTRIBUTE`         | no                           | `groups`       | Attribute carrying group membership (often a long URI for ADFS/Entra).                             |
| `SAML_ROLE_MAP_<group>`        | no                           | —              | Same shape as OIDC. Highest-privilege wins on multi-match.                                         |
| `SAML_DEFAULT_ROLE`            | no                           | `viewer`       | Role when no mapped group matches.                                                                 |
| `SAML_SIGNATURE_ALGORITHM`     | no                           | `sha256`       | `sha1` is silently upgraded to `sha256`. Set explicitly only to choose `sha512`.                   |
| `SAML_WANT_ASSERTIONS_SIGNED`  | no                           | `true`         | Don't disable for ADFS or Entra ID.                                                                |

Multi-instance deployments use the SQL Server-backed
`@node-saml/passport-saml` `CacheProvider` (`saml_cache` table, created in
`migrations/mssql/0001_initial.sql`) — sticky sessions are **no longer
required**. See [`./sso.md`](./sso.md#multi-instance-deployments).

## Audit log integrity (Sprint #9)

Tamper-evident hash chaining is **always on**; there are no toggles. The
chain is exposed via two admin-only endpoints:

| Endpoint                          | Purpose                                                        |
| --------------------------------- | -------------------------------------------------------------- |
| `GET /api/admin/audit/verify`     | Walk the chain (optionally `?since=ISO&until=ISO`) and report. |
| `GET /api/admin/audit/tail?limit=N` | Return the most recent N rows incl. `row_hash`/`prev_hash`.  |

Operational guidance — verification cadence, WORM anchoring, what to do on
verification failure — lives in [`./audit-integrity.md`](./audit-integrity.md).

## Production hardening (Sprint #10)

Hardening middleware, structured logging, and the preflight gate are
documented in detail in [`./operator-handoff.md`](./operator-handoff.md).
Tunables added in Sprint #10:

| Variable                         | Default                        | Purpose                                                |
| -------------------------------- | ------------------------------ | ------------------------------------------------------ |
| `LOG_LEVEL`                      | `info` (prod) / `debug` (dev)  | pino severity floor                                    |
| `JSON_BODY_LIMIT`                | `2mb`                          | Hard cap on `express.json` body size                   |
| `REQUEST_TIMEOUT_MS`             | `30000`                        | Per-request timeout (uploads bypass)                   |
| `RATE_LIMIT_GLOBAL_WINDOW_MS`    | `60000`                        | Global limiter window                                  |
| `RATE_LIMIT_GLOBAL_MAX`          | `600`                          | Global limiter cap per IP per window                   |
| `RATE_LIMIT_AUTH_WINDOW_MS`      | `900000`                       | Auth limiter window (15 min)                           |
| `RATE_LIMIT_AUTH_MAX`            | `20`                           | Failed logins per IP per window before 429             |
| `RATE_LIMIT_ADMIN_WINDOW_MS`     | `60000`                        | Admin limiter window                                   |
| `RATE_LIMIT_ADMIN_MAX`           | `60`                           | Admin requests per IP per window                       |
| `PREFLIGHT_BASE_URL`             | `http://localhost:5000`        | Base URL the preflight script probes                   |
| `ANCHOR_COOKIE_FILE`             | `/etc/vizshift/anchor.cookie` | Path checked by the preflight script                   |
| `ANCHOR_OUT_DIR`                 | `/var/lib/vizshift/anchors`   | Path checked by the preflight script                   |
