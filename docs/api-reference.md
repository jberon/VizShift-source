# API reference

> **Database providers.** VizShift runs on an **embedded SQLite** database
> by default (local, zero-config) and on **SQL Server 2016+** as the explicit
> enterprise opt-in (`DB_PROVIDER=mssql`). The HTTP API surface is identical
> across both providers; where a section shows raw SQL it is labelled by
> dialect.

VizShift exposes a single HTTP API on port 5000 (or whatever `PORT` is set
to). All routes are mounted under `/api/*` and registered from
[`server/routes/index.ts`](../server/routes/index.ts) with one exception:
`GET /metrics`, which is intentionally unauthenticated for Prometheus.

This reference is **organized by domain**, the same way the source is split
under `server/routes/`. For request/response bodies, the source of truth is
the Zod schema next to the route — links per section.

## Conventions

- **Auth** — Cookie-based session (`connect.sid`). Local login at
  `POST /api/auth/login` or via OIDC/SAML (see [sso.md](./sso.md)) —
  **enterprise (`DB_PROVIDER=mssql`) mode only**. In the default local/sqlite
  mode auth is disabled: there is no sign-in, and every request runs as a
  synthetic local admin (equivalent to the `AUTH_DISABLED` bypass below), so
  the role tiers are not enforced.
  - **Public** — anyone can call, any method (catalog/list reads in demo mode)
  - **Auth** — requires a logged-in session, any role
  - **Analyst+** — requires role ≥ `analyst`
  - **Admin** — requires role = `admin`
- **Global auth gate (2026-07-04, threat_model G1).** A single fail-closed
  middleware (`server/middleware/apiAuthGate.ts`, mounted in
  `server/routes/index.ts` after the public auth routes) now requires a valid
  session for **every** `/api` request whose method+path is NOT on
  `PUBLIC_API_ALLOWLIST`. The allowlist is exactly (`server/middleware/apiAuthGate.ts`):
  the public auth / first-run routes (`bootstrap-status`, `bootstrap`, `login`,
  `logout`, `sso-providers`, `me`, the one-time invite probes
  `invitations/:token/status` + `invitations/:token/accept`, and all `oidc/*` +
  `saml/*`), the no-secret status probes (`health`, `portal-status`, `config`,
  `ai/status`, `gate/{status,unlock,lock}`), and the token-authed machine
  endpoints (`uploads/from-watcher`, `postprocess/jobs/*`,
  `visual-fidelity/jobs/*`, `s3-uploads/:token`, `local-uploads/:token`).
  There is **no** `register` entry — open self-registration was removed
  (Task #279). **Consequence:** any row below labelled **Public**
  that is not in that allowlist is now effectively **Auth** — the "Public"
  label is legacy and reflects only the absence of an *additional* per-route
  guard, not reachability without a session. `AUTH_DISABLED` / `PORTAL_ONLY`
  still bypass **authentication** (dev + public download portal). The
  shared-password download gate is separate and is NOT bypassed by
  `PORTAL_ONLY` — on shared portal surfaces (`REPLIT_DEPLOYMENT` or
  `PORTAL_ONLY=true`) it enforces even under the sqlite provider
  (`server/middleware/gate.ts`).
- **CSRF** — All mutating requests (`POST/PUT/PATCH/DELETE`) must include the
  header `X-Requested-With: XMLHttpRequest`. The frontend's
  `apiRequest` helper does this automatically.
- **Validation** — Routes annotated `validate(schema)` reject the request
  with `400 { error, issues }` if the body fails the Zod schema.
- **Errors** — All routes return `{ error: string }` on failure with the
  appropriate HTTP status. The global error handler is in
  [`server/middleware/errorHandler.ts`](../server/middleware/errorHandler.ts).
  The error envelope is provider-independent — Kysely's driver-level errors
  (SQLite or SQL Server) are caught by the global handler and surfaced as
  `{ error }` strings, never as raw driver payloads.
- **AI endpoints** — `POST /api/ai/chat`, `POST /api/conversations/:id/messages`
  (chat + audio variants), and `POST /api/generate-image` return
  `503 { code: "AI_NOT_CONFIGURED" }` when no OpenAI key has been provided
  via the admin UI, `OPENAI_API_KEY`, or (non-prod only) `AI_INTEGRATIONS_*`.
  See [configuration.md §AI](./configuration.md) for the resolution order.

---

## Authentication — `server/routes/auth.ts`

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| POST | `/api/auth/login` | Public | Local username/password login. **403 `LOCAL_LOGIN_DISABLED`** when the local form is turned off (Task #292) — SSO is then the only path. |
| POST | `/api/auth/logout` | Auth | Destroy session |
| GET | `/api/auth/me` | Auth | Returns the current user `{ id, username, role, email, department }` plus `sessionPolicy: { idleMs, absoluteMs }` and `lastSeenAt` / `loginAt` stamps (Task #292 — drives the client idle-warning dialog and its pre-logout multi-tab resync; being a GET it never refreshes the idle clock; `0` = that check disabled). **Returns 401** when no session — used by the global 401 interceptor to detect unauthenticated state. |
| POST | `/api/auth/heartbeat` | Auth | Task #292 — explicit keep-alive. The idle check deliberately ignores background query polling; the client sends this only after real user activity (or "Stay signed in"). Returns `{ ok, idleMs, absoluteMs, lastSeenAt, loginAt }` so the client can resync its countdown. **Not** on the public allowlist. |
| GET | `/api/auth/sso-providers` | Public | Returns `{ local, oidc, saml }` booleans — drives Login page button visibility. `local` is now dynamic (Task #292): `false` when the local-login toggle is off (with SSO ready), so the password form hides. |
| GET | `/api/auth/users` | Admin | List all users (id/username/role/email/department/createdAt) |
| GET | `/api/auth/oidc/login` | Public | Begin OIDC auth flow (only when configured) |
| GET | `/api/auth/oidc/callback` | Public | OIDC redirect target |
| GET | `/api/auth/saml/login` | Public | Begin SAML auth flow (only when configured) |
| POST | `/api/auth/saml/callback` | Public | SAML assertion consumer service |

> **Self-registration removed (Task #279).** `POST /api/auth/register` no
> longer exists. On an **enterprise (`DB_PROVIDER=mssql`)** install, local
> accounts are created only by first-run bootstrap (`POST /api/auth/bootstrap`,
> while zero users exist), an admin invite link (below), or SSO JIT
> provisioning. The default local/sqlite mode has auth disabled and no
> accounts, so none of these apply there.

## User invitations — `server/routes/invitations.ts`

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| POST | `/api/admin/invitations` | Admin | Create a one-time invite link. Body: `{ role: viewer\|analyst\|admin, email?, department? }`. Returns the invite record plus `inviteUrl` containing the raw 64-hex token — **shown exactly once**; only the SHA-256 hash is persisted. Links expire after 7 days. Audited as `user_invited`. |
| GET | `/api/admin/invitations` | Admin | List all invitations (newest first) with derived `status`: `pending \| accepted \| revoked \| expired`. Token hashes are never returned. |
| POST | `/api/admin/invitations/:id/revoke` | Admin | Revoke a pending invitation. 404 unknown id; 409 if not pending. Audited as `user_invite_revoked`. |
| GET | `/api/invitations/:token/status` | Public | Minimal probe for the accept page: `{ status, role, email, department, expiresAt }`. Malformed/unknown tokens return an identical 404 — existence is never confirmed, and the inviter's identity is never disclosed. |
| POST | `/api/invitations/:token/accept` | Public | Accept an invite: `{ username, password }` (same rules as bootstrap). Atomic single-use enforcement (transaction + exclusive applock): 404 unknown, 410 expired/revoked/already-used, 409 username taken. On success creates the user with the invited role, logs them in, returns 201. Audited as `user_invite_accepted`. |

Notes:
- `/api/auth/sso-providers` reports `oidc:true` / `saml:true` only when **all**
  required env vars are present (`isOidcReady()` / `isSamlReady()`). Partial
  config never advertises a broken button.
- All SSO flows propagate a sanitized `returnTo` (rejects open-redirects, `/login*`
  loops, `//` protocol-relative). See [sso.md](./sso.md).

---

## Tool state — `server/routes/toolState.ts`

Per-user autosave store for the planners, calculators, and wizards
(Task #286). State is an opaque JSON document owned by the client tool; the
server derives the user from the session (never from the request), so one
user can never read or write another's saved work.

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/tool-state/:toolKey` | Session | Return `{ toolKey, state, updatedAt }` for the calling user. `state` is `null` when nothing is saved yet (or if a stored document is corrupt — never a 500). 400 on a `toolKey` failing `TOOL_KEY_PATTERN`. |
| PUT | `/api/tool-state/:toolKey` | Session + CSRF | Upsert the calling user's state for this tool. Body: `{ state: <any JSON object> }`. 400 invalid key/body, 413 when the serialized state exceeds 256 KB (`TOOL_STATE_MAX_BYTES`). Not audited (per-user scratchpad, not business data). |

Notes:
- Not on `PUBLIC_API_ALLOWLIST` — fails closed behind the global auth gate
  (G1); works under `AUTH_DISABLED`/`PORTAL_ONLY` where the synthetic
  `"anonymous"` id becomes the user key.
- Table + isolation details: [data-model.md](./data-model.md#user_tool_state-migration-0042-task-286).

---

## Conversion jobs — `server/routes/jobs.ts`

The most-used surface in the system. One row per Qlik file.

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/jobs` | Public | List jobs with `status`, `priority`, `tag`, `category`, `q` filters + pagination |
| GET | `/api/jobs/:id` | Public | Single job detail (status, progress, mappings, conversionReport) |
| POST | `/api/upload` | Auth | Upload + enqueue a `.qvd` / `.qvw` / `.qvf` (multipart, ≤ 500 MB) |
| PATCH | `/api/jobs/:id` | Auth | Update `tags` and/or `category` only — other fields are immutable on a created job |
| DELETE | `/api/jobs/:id` | Analyst+ | Delete a job (cascades to `data_mappings`, `audit_logs`) |
| POST | `/api/jobs/:id/retry` | Auth | Re-enqueue a failed job (resets `attempt_count`) |
| POST | `/api/jobs/bulk-retry` | Analyst+ | Re-enqueue many jobs |
| GET | `/api/jobs/bulk-download` | Public | Stream a `.zip` of multiple completed PBIX outputs |
| GET | `/api/jobs/bulk-reports` | Public | CSV of conversion reports across many jobs |
| GET | `/api/download/:id` | Public | Download the generated PBIX (writes `file_downloaded` audit row) |
| GET | `/api/jobs/:id/mappings` | Public | Per-field source→target type mapping |
| GET | `/api/jobs/:id/readme` | Public | Auto-generated README explaining the converted PBIX |
| GET | `/api/audit-logs` | Public | Paginated audit log filtered by job, user, action |
| GET | `/api/categories` | Public | Distinct list of categories used across jobs |

---

## Uploads — `server/routes/uploads.ts`

The chunked / signed-URL upload path used by the modern uploader UI. The
legacy multipart path is still in `jobs.ts` (`POST /api/upload`).

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| POST | `/api/uploads/request-url` | Auth | Issue a 15-min-TTL signed token for a single upload |
| PUT | `/api/local-uploads/:token` | Public (token-gated) | PUT the bytes |

---

## Workers + admin job control — `server/routes/workers.ts`

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/config` | Public | Returns runtime config (`workerMode`, `version`, etc.) |
| GET | `/api/workers/health` | Analyst+ | Live worker leases and reaper status |
| GET | `/metrics` | **Unauthenticated** | Prometheus exposition format. Firewall to your scraper subnet. |
| POST | `/api/jobs/:id/force-requeue` | Admin | Reset `attempt_count`, push back to `pending`, clear lease |
| POST | `/api/jobs/:id/force-fail` | Admin | Mark job `failed` with `terminal_reason='cancelled'` |

---

## Expressions + DAX translation — `server/routes/expressions.ts`

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/expressions` | Public | List expressions across jobs (filter by status, type) |
| GET | `/api/expressions/:id` | Public | Single expression with translation, confidence, reviewer |
| GET | `/api/expressions/patterns` | Public | The 200+ named patterns — returns `id`, `category`, `description`, `confidence` (no example payloads — the UI fetches per-pattern detail separately) |
| GET | `/api/expressions/pattern-stats` | Public | Counts per category |
| POST | `/api/expressions` | Auth | Create an expression record (manual entry) |
| PATCH | `/api/expressions/:id` | Auth | Update — typically a reviewer marking it `reviewed` |
| DELETE | `/api/expressions/:id` | Analyst+ | Delete |
| POST | `/api/expressions/translate` | Auth | Lightweight inline translator — fastest, no pattern lookup |
| POST | `/api/expressions/convert` | Auth | Full engine: pattern match, confidence factors, alternatives |
| POST | `/api/expressions/batch-convert` | Auth | `convert` over an array of expressions |
| POST | `/api/expressions/optimize-dax` | Auth | DAX optimization pass (collapse nested CALCULATEs, etc.) |

For how the engine works internally, see
[conversion-engine.md](./conversion-engine.md).

---

## Translation report — `server/routes/translationReport.ts`

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/jobs/:jobId/translation-report` | Public | Per-job DAX translation report. `Accept: application/json` (default) or `text/csv` |

Documented in detail in [translation-fidelity.md](./translation-fidelity.md).

---

## Data sources + dependencies — `server/routes/dataSources.ts`

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/data-sources` | Auth | List (per-route `requireAuth` + global gate) |
| GET | `/api/data-sources/:id` | Auth | Detail (per-route `requireAuth` + global gate) |
| POST | `/api/data-sources` | Analyst+ | Create (audited — Task #291) |
| PATCH | `/api/data-sources/:id` | Analyst+ | Update (audited — Task #291) |
| DELETE | `/api/data-sources/:id` | Analyst+ | Delete (audited — Task #291) |
| POST | `/api/data-sources/:id/test-connection` | Auth | Probe the source — returns latency + status. Deliberate read-only exception (Task #291): mutates nothing, so it stays at `requireAuth` with no audit row |
| GET | `/api/dependencies` | Public | All dependency edges |
| GET | `/api/dependencies/by-job/:jobId` | Public | Sources feeding a specific job |
| GET | `/api/dependencies/by-source/:sourceId` | Public | Jobs depending on a specific source |
| POST | `/api/dependencies` | Analyst+ | Create dependency edge (audited — Task #291) |
| DELETE | `/api/dependencies/:id` | Analyst+ | Delete edge (audited — Task #291) |

---

## Migration workflow — `server/routes/migration.ts`

The 7-stage Command Center workflow.

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/migration-phases` | Public | List phases (filter by `projectId`) |
| GET | `/api/migration-phases/:id` | Public | Detail |
| POST | `/api/migration-phases` | Auth | Create |
| PATCH | `/api/migration-phases/:id` | Auth | Update status, owner, deadline |
| DELETE | `/api/migration-phases/:id` | Analyst+ | Delete |
| POST | `/api/phase-assignments` | Auth | Assign a user as owner / approver |
| PATCH | `/api/phase-assignments/:id` | Auth | Update sign-off status |
| DELETE | `/api/phase-assignments/:id` | Analyst+ | Remove |
| GET | `/api/integrations` | Public | Live Qlik / Power BI / ServiceNow connections |
| GET | `/api/integrations/:id` | Public | Detail (credentials redacted) |
| POST | `/api/integrations` | Auth | Create |
| PATCH | `/api/integrations/:id` | Auth | Update |
| DELETE | `/api/integrations/:id` | Analyst+ | Delete |
| POST | `/api/integrations/:id/test` | Auth | Test reach + auth |
| POST | `/api/integrations/:id/sync` | Auth | Pull catalog (Qlik apps / PBI workspaces) |
| POST | `/api/jobs/import-qlik` | Auth | Bulk-import a Qlik Cloud space as `pending` jobs |
| GET | `/api/qlik-apps/:connectionId` | Public | Imported app catalog |
| GET | `/api/powerbi-workspaces/:connectionId` | Public | Target workspace catalog |
| GET | `/api/deployments` | Public | Successful publishes |
| GET | `/api/deployments/job/:jobId` | Public | Deployments per job |
| POST | `/api/deployments` | Auth | Record a publish |
| GET | `/api/impact-analysis/source/:sourceId` | Public | "If I retire this source, what breaks?" |
| GET | `/api/impact-analysis/dashboard/:jobId` | Public | "What breaks if I retire this dashboard?" |

---

## Governance — `server/routes/governance.ts`

The compliance, ROI, and adoption surfaces.

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/migration-metrics` | Public | Time-series project KPIs |
| GET | `/api/migration-metrics/latest` | Public | Most recent snapshot |
| POST | `/api/migration-metrics/calculate` | Auth | Trigger a recompute |
| GET | `/api/roi-tracking` | Public | List |
| GET | `/api/roi-tracking/summary` | Public | Aggregate dollars saved / hours reclaimed |
| GET | `/api/roi-tracking/job/:jobId` | Public | Per-job ROI |
| POST | `/api/roi-tracking` | Auth | Create |
| PATCH | `/api/roi-tracking/:id` | Auth | Update |
| DELETE | `/api/roi-tracking/:id` | Analyst+ | Delete |
| GET | `/api/adoption-analytics` | Public | Power BI usage pulls |
| GET | `/api/adoption-analytics/summary` | Public | Aggregate adoption |
| GET | `/api/adoption-analytics/job/:jobId` | Public | Per-dashboard adoption |
| POST | `/api/adoption-analytics` | Auth | Create |
| PATCH | `/api/adoption-analytics/:id` | Auth | Update |
| DELETE | `/api/adoption-analytics/:id` | Analyst+ | Delete |
| GET | `/api/compliance-certifications` | Public | List |
| POST | `/api/compliance-certifications` | Auth | Attach certification to job/project |
| PATCH | `/api/compliance-certifications/:id` | Auth | Update |
| DELETE | `/api/compliance-certifications/:id` | Analyst+ | Delete |
| GET | `/api/risk-scores` | Public | List |
| GET | `/api/risk-scores/job/:jobId` | Public | Per-job |
| POST | `/api/risk-scores/calculate-all` | Auth | Recompute every job |
| POST | `/api/risk-scores/calculate/:jobId` | Auth | Recompute one job |
| POST | `/api/risk-scores` | Auth | Manual entry |
| DELETE | `/api/risk-scores/:id` | Analyst+ | Delete |
| GET | `/api/communications` | Public | Stakeholder updates |
| POST | `/api/communications` | Auth | Create |
| PATCH | `/api/communications/:id` | Auth | Update |
| DELETE | `/api/communications/:id` | Analyst+ | Delete |
| GET | `/api/checklist-items` | Public | Per-phase checklist |
| POST | `/api/checklist-items` | Auth | Create |

---

## Analysis — `server/routes/analysis.ts`

Validation rules, regression tests, model + RLS analysis.

See `server/routes/analysis.ts` for the complete list — endpoints under
`/api/validation-rules`, `/api/validation-results`, `/api/regression-tests`,
`/api/test-runs`, `/api/test-schedules`, `/api/section-access-rules`,
`/api/rls-mappings`, `/api/load-scripts`, `/api/script-transformations`,
`/api/visual-mappings`, `/api/theme-definitions`, `/api/model-analysis`,
`/api/optimization-recommendations`, `/api/source-systems`, and
`/api/data-lineage`.

All follow the same shape: `GET` (list), `GET /:id` (detail), `POST`
(analyst+), `PATCH` (analyst+), `DELETE` (analyst+). As of 2026-07-04 the
list/detail GETs require a session via the global auth gate;
`validation-results/:ruleId`, `load-scripts/job/:jobId`, `load-scripts/:id`,
and `data-lineage/:jobId` also carry an explicit per-route `requireAuth`
(defense-in-depth).

As of Task #291 (2026-07-08) **every mutation in this file requires
`requireMinRole("analyst")` and writes a tamper-evident audit row**
(`governance_record_created/updated/deleted` with record type + id in
`details`) via the fail-closed helper `server/routes/governanceAudit.ts` —
if the audit write fails, the request fails. This covers create/update/delete
plus the persisting "run" endpoints (`validation-rules/:id/run`,
`regression-tests/:id/run`), the bulk parse/generate endpoints
(`section-access/parse`, `load-scripts/parse`, `rls-mappings/generate*` —
one summary row listing created ids; parses that persist nothing audit
nothing), and `transformations/:scriptId/convert`. The single deliberate
read-only exception here is `POST /api/themes/:id/export` (computes an
export payload, mutates nothing): it stays at `requireAuth` with no audit
row. Guard matrix + audit coverage are locked in by
`server/routes/governanceRbac.test.ts` (threat model **G2**).

---

## AI chat — `server/routes/aiChat.ts`

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| POST | `/api/ai/chat` | Auth | Streaming chat endpoint backed by OpenAI. Requires an OpenAI key resolved by `server/services/openaiClient.ts`. (No longer behind the shared-password gate as of 2026-05-08; the gate is download-only.) |
| POST | `/api/ai/risk-analysis` | Auth | AI risk analyzer over a job |
| POST | `/api/ai/migration-advisor` | Auth | Project-level recommendation pass |
| GET | `/api/chat/insights/predictions` | Auth | AI insight/prediction reads (per-route `requireAuth` + global gate) |
| GET | `/api/chat/conversations` | Auth | List conversations. **Owner-scoped:** non-admins only ever see their own (any `?userId=` is ignored for non-admins); admins may list all. |
| GET | `/api/chat/conversations/:id` | Auth | Conversation detail — **404 for non-owners** (never confirms existence); admins may read any. |
| GET | `/api/chat/conversations/:conversationId/messages` | Auth | Messages — same owner scoping; 404 for non-owners before any message read. |

When no OpenAI key is configured (admin UI, `OPENAI_API_KEY`, or — non-prod
only — `AI_INTEGRATIONS_*`), all AI endpoints return
`503 { code: "AI_NOT_CONFIGURED" }`. Operators wire up the key via
`/settings/ai-credentials` (admin-only) or the env var; see
[configuration.md §AI](./configuration.md) for the resolution order.
The rest of the platform works unchanged when AI is not configured.

---

## Admin — `server/routes/admin.ts`

User management + Command Center stat endpoints.

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/admin/users` | Admin | List all users |
| POST | `/api/admin/users` | Admin | Create local user |
| PATCH | `/api/admin/users/:id` | Admin | Change role, reset password |
| DELETE | `/api/admin/users/:id` | Admin | Delete |
| GET | `/api/migration-projects/stats` | Public | Aggregate counts for the Command Center |
| GET | `/api/recommendations` | Public | Derived recommendations (risk_mitigation, next_step, …) |
| GET | `/api/activity-feed` | Public | Audit-derived activity, `limit` ≤ 50 |

## QVD source registry — `server/routes/qvdRegistry.ts`

Admin-maintained QVD-basename → upstream mappings that the Power Query
emitter uses to re-bind QVD loads to real sources (see
[`./conversion-engine.md`](./conversion-engine.md) § "QVD source registry").
All endpoints are Admin-only; mutations write `qvd_registry_changed` audit
rows. Upstream `kind` is one of `sql_server`, `fabric_warehouse`, `postgres`,
`mysql`, `oracle`, `odbc`, `parquet`, `csv`, `rest` — config requirements are
per-kind (the SQL-shaped kinds require `server` + `database` + `table` or
`query`; `rest` requires a parseable http(s) `url`, accepts only `method`
"GET" — anything else is rejected because a non-GET can't be safely
re-issued on scheduled refresh — and optional `headerNames`, header **names
only**: entries containing `:` or `=` are rejected so a pasted name/value
pair can never smuggle a secret into the registry, and values are re-entered
in Power BI, never stored).

Probe outcomes are described everywhere in the five-word connection
vocabulary (Task #413): **Not tested / Reachable only / Signed in / Failed /
Not supported**. Servers compute the words (`shared/connectionStatus.ts`)
and embed them as `display` / `statusDisplay` objects
(`{ key, label, severity, detail }`); clients render those strings verbatim.
"Signed in" is the only green — it requires a verified credentialed sign-in
(`verification: "signed_in"`). A TCP-only or file-access success is
"Reachable only" and is never summed together with signed-in counts.

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/admin/qvd-registry` | Admin | List registry entries with latest probe status; each entry carries `lastVerification` plus a server-computed `statusDisplay` (five-word vocabulary) |
| POST | `/api/admin/qvd-registry` | Admin | Create a mapping (per-kind config validation) |
| PUT | `/api/admin/qvd-registry/:id` | Admin | Update a mapping (a kind flip is audited with a `retarget: {from, to}` detail) |
| DELETE | `/api/admin/qvd-registry/:id` | Admin | Delete a mapping |
| POST | `/api/admin/qvd-registry/:id/preview-retarget` | Admin | Real before/after M preview for a proposed kind/config move (production emitter; 422 on emission failure — never a guessed preview) |
| POST | `/api/admin/qvd-registry/:id/preflight` | Admin | One-click preflight ladder for the saved entry — DNS → TCP → TLS → sign-in → zero-row query, stops at the first failure. Fixes name the exact setting + owner in the counterpart's language (bare error codes only, never raw driver text); `report.overall` is the five-word `display`. Read-only (never stamps validate status); each run audited (`details.op: preflight_run`) |
| POST | `/api/admin/qvd-registry/bulk-retarget` | Admin | Move every entry on one server to a new SQL endpoint (dry-run by default; `confirm: true` applies; optional `databaseMap` renames databases; SQL-endpoint kinds only; cap 200) |
| POST | `/api/admin/qvd-registry/validate` | Admin | Probe every entry; stamps `ok` / `unreachable` / `table_missing` / `not_supported` / `error` plus a `verification` level (`signed_in` / `file_accessible` / `reachability_only` / `none`). Response includes `verificationSummary` (`signedIn` / `reachableOnly` / `failed` / `notSupported` — signed-in is never summed with reachable-only) and a five-word `display` per result. `fabric_warehouse` verifies with stored Entra credentials — `authMode` `client_secret` (default), `certificate`, or `default_azure` (managed identity/environment; host must run in Azure); without any it stamps "Reachable only". `rest` probes TCP reachability of the endpoint host only (explicit port, else 443/80 by scheme) and stamps `reachability_only` — deliberately no HTTP request (no stored header values exist, so an authed feed would 401 as a fake "broken"; a 200 would over-claim); Power BI authenticates at refresh time |
| GET | `/api/admin/qvd-registry/health-trend` | Admin | Aggregate probe-status counts over time; `ok` buckets are split into `signedIn` + `reachableOnly` (invariant: they sum to `ok`; legacy rows without a recorded verification count as `reachableOnly`) |
| GET | `/api/admin/qvd-registry/:id/history` | Admin | Per-entry change + probe history; each probe row carries its `verification` level and a five-word `display` |
| GET | `/api/admin/qvd-registry/:id/affected-jobs` | Admin | Jobs whose conversion used this mapping |
| POST | `/api/admin/qvd-registry/:id/requeue-affected` | Admin | Re-queue affected jobs after a mapping change |
| GET | `/api/admin/qvd-registry/suggestions` | Admin | Pending lineage-walker mapping suggestions |
| POST | `/api/admin/qvd-registry/suggestions/:id/accept` | Admin | Accept a suggestion → registry entry |
| POST | `/api/admin/qvd-registry/suggestions/:id/dismiss` | Admin | Dismiss a suggestion |
| GET | `/api/admin/qvd-registry/rebind-suggestions` | Admin | Pending "rebind to \<candidate table\>" suggestions |
| POST | `/api/admin/qvd-registry/rebind-suggestions/:id/accept` | Admin | Apply the candidate to the entry (`409 ALREADY_RESOLVED` on concurrent resolution) |
| POST | `/api/admin/qvd-registry/rebind-suggestions/:id/dismiss` | Admin | Dismiss (audited) |
| GET | `/api/admin/qvd-registry/template.csv` | Admin | CSV bulk-import template |
| POST | `/api/admin/qvd-registry/import` | Admin | Bulk import mappings from CSV. `rest` rows are deliberately not importable (the format has no url/header columns) — they skip with an actionable reason; create rest mappings in the UI or API |
| GET | `/api/admin/qvd-registry/catalog-credentials` | Admin | Stored warehouse-catalog credentials (never echoes secrets) |
| PUT | `/api/admin/qvd-registry/catalog-credentials` | Admin | Set catalog credentials |
| DELETE | `/api/admin/qvd-registry/catalog-credentials` | Admin | Delete catalog credentials |
| POST | `/api/admin/qvd-registry/import-from-catalog` | Admin | Import mappings by reading the warehouse catalog |
| GET | `/api/admin/qvd-registry/probe-credentials` | Admin | Stored probe credentials, fingerprint + coverage counts (never echoes secrets). Fabric rows include `authMode` + `hasCertificate` (the PEM itself is never returned). Each row carries `lastProbe` — the most recent probed covered registry row's five-word `display` + `checkedAt` — because coverage is a count, not a health signal |
| PUT | `/api/admin/qvd-registry/probe-credentials` | Admin | Set probe credentials. `fabric_warehouse`: `authMode` picks `client_secret` (default; requires `tenantId` + user/password as client ID/secret), `certificate` (requires `tenantId` + `certificatePem` PEM bundle, rejects a stray `password`), or `default_azure` (no material at all; optional user-assigned managed-identity client ID in `user`) |
| POST | `/api/admin/qvd-registry/probe-credentials/test` | Admin | Test a probe credential against its upstream (fabric honors `authMode`/`certificatePem` like PUT). Response carries the five-word `display` — a passing test is a verified "Signed in" (the only green); unverifiable kinds/drivers classify "Not supported", other failures "Failed" |
| DELETE | `/api/admin/qvd-registry/probe-credentials/:fingerprint` | Admin | Delete one stored probe credential |

## Fabric data movement — `server/routes/fabricMovement.ts` (Task #469)

Drives Microsoft's own Copy jobs to move the data behind QVD mappings.
The definition export is the always-available floor; live actions need an
admin-saved workspace config + Entra credential. Created items carry only
Microsoft's minimal **documented** Copy-job definition — the one-time source
binding happens in the Fabric UI, and VizShift's `getDefinition` read-back
stores only what a read proves: still-minimal (`unbound`) or changed
(`unknown` — per-connector payload schemas are undocumented, so a *source*
binding is never claimed from a read). Nothing is
reported as moved without a job-instance id + `Completed` read back from
Microsoft's API. Mutations audit as `qvd_registry_changed` with
`movement_*` ops; the export audits as `file_downloaded` /
`movement_definitions_json`.

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/admin/fabric-movement` | Admin | Status snapshot: config, credential summary (never echoes secret material; flags an undecryptable row instead of hiding it), one row per registry mapping with support verdict + item/binding/run state |
| GET | `/api/admin/fabric-movement/summary` | Admin | Estate-level movement health: disjoint counts (landed & verified / stale / landed-unverified / not assessed / failed / in-flight / not moved) plus freshness-filter counts, derived from the same persisted verdicts as the snapshot; capped attention lists for stale landings and failed runs (single-sourced sentences, no raw Microsoft error text); a failed landing-facts read reports not-assessed, never staleness |
| GET | `/api/admin/fabric-movement/throttle-observations` | Admin | Pilot evidence for REAL Microsoft throttling (Task #513): raw wire form of every throttle signal the live client observed (verbatim `Retry-After` + `errorCode`, untruncated) with a mechanical comparison against what the retry path parses (`FABRIC_THROTTLE_ERROR_CODES`, `parseRetryAfterMs`) — the verdict comes from eviction-proof aggregates covering every observation since server start (the bounded newest-50 ring + pinned first-25 mismatch store are illustrative), a mismatch is named with the fix, never buried; each observation also logged |
| GET | `/api/admin/fabric-movement/export` | Auth | Download the movement-definition bundle — per-mapping JSON with source identity (never credentials; REST header names only), support verdict against Microsoft's published Copy-job connector list, suggested Lakehouse table when the landing spec has an honest naming basis, exact manual steps, and doc citations; unsupported mappings are listed honestly, never glossed |
| PUT | `/api/admin/fabric-movement/config` | Admin | Set workspace GUID, optional destination Lakehouse GUID (informational), and the enabled flag |
| PUT | `/api/admin/fabric-movement/credential` | Admin | Store the Entra service principal for the Fabric API — `authMode` `client_secret` / `certificate` (PEM; expiry extracted at save) / `default_azure`; encrypted at rest; response is a summary only |
| DELETE | `/api/admin/fabric-movement/credential` | Admin | Remove the stored credential |
| POST | `/api/admin/fabric-movement/items` | Admin | Create the Copy job item for a supported mapping (`409` when unsupported / live mode off / credential missing / item already exists; `502` carries the Fabric or Entra error verbatim, PEM-scrubbed) |
| POST | `/api/admin/fabric-movement/items/:mappingId/run` | Admin | Run on demand — `202` + job-instance id; a Fabric `202` without a trackable instance URL is an error, never a silent success |
| POST | `/api/admin/fabric-movement/items/:mappingId/status` | Admin | Poll the run + re-read the item definition (a read proves still-minimal vs changed only — never "source bound"); a status transition audits once (`movement_run_status_changed`); a failed read is surfaced without downgrading the stored state |

## QVD collision warnings — `server/routes/qvdCollisions.ts` (Task #412)

Same-basename evidence conflicts (different script directories, upload content
hashes, or QVD header table names) — warnings only; nothing is merged, split,
or blocked. Dismissals are audited as `qvd_registry_changed` with
`details.op: "collision_dismissed"` / `"collision_undismissed"`.

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/qvd-collisions` | Auth | All collision groups (evidence, dismissal state, evidence signature, matching registry entry ids) |
| POST | `/api/admin/qvd-collisions/dismiss` | Admin | Dismiss one basename's warning; optional `signature` concurrency token (`409` + `currentSignature` when evidence changed), optional note ≤ 1000 chars |
| DELETE | `/api/admin/qvd-collisions/dismiss/:basenameLower` | Admin | Undo a dismissal (`404` when none exists) |

## Auth settings — `server/routes/authSettings.ts` (Task #292)

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/admin/auth-settings` | Admin | Snapshot: `{ localLoginDisabled, effectiveLocalLoginEnabled, envOverride, ssoReady: { oidc, saml }, updatedAt, updatedBy }`. `envOverride` reflects `LOCAL_AUTH_ENABLED` (`"enabled"` / `"disabled"` / `null`). |
| PUT | `/api/admin/auth-settings` | Admin | Body `{ localLoginDisabled: boolean }` (strict). Disabling requires: no env override (409 `ENV_OVERRIDE_ACTIVE`), at least one SSO provider ready (409 `NO_SSO_READY`), and the calling admin signed in via SSO (409 `SSO_SIGN_IN_REQUIRED`). Enabling is always allowed (recovery direction). Every change writes an `auth_settings_changed` audit row — fail-closed (audit failure fails the request). |

## Retention — `server/routes/retention.ts` (Task #293)

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/admin/retention` | Admin | Read-only PHI retention visibility: `{ policy: { enabled, purgeAfterDays, sweepIntervalMs, batchSize }, counts: { terminalJobs, purgedJobs, eligibleJobs }, lastRun }`. `lastRun` is the persisted outcome of the most recent sweep (or `null`). Deliberately **no write endpoint** — the policy is env-configured (`RETENTION_PURGE_AFTER_DAYS` etc., default 0 = off), so enabling PHI destruction requires shell/deployment access, never just an app-level admin session. |

---

## Audit — `server/routes/audit.ts`

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/audit/verify` | Admin | Recompute the hash chain and report any mismatch |
| GET | `/api/audit/anchor` | Admin | Current chain head (rowHash) for external WORM anchoring |
| POST | `/api/audit/export` | Admin | Generate a CSV/JSON export — itself audited via `export_history` |

Detailed semantics in [audit-integrity.md](./audit-integrity.md).

---

## Health + ops — mounted in `server/index.ts`

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/health` | Public | Deep readiness probe — DB query + storage adapter ping |
| GET | `/metrics` | Public | Prometheus exposition (see [operations.md](./operations.md)) |

---

## Windows and source downloads — `server/routes/download.ts`

Run Locally offers a Windows package only when an installed release has complete
Windows verification evidence and its archive matches the recorded checksum.
The separate Developer / IT source ZIP includes generated setup instructions
(`Setup VizShift.cmd`, `Start VizShift.cmd`, `setup.ps1`, `LOCAL_SETUP.md`);
it is not a self-contained application.

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/download/windows-info` | Auth | Availability, unsigned status, version, size and SHA-256; no artifact bytes, filesystem paths, or download-gate bypass |
| GET | `/api/download/windows` | Auth + download gate | Verified Windows x64 ZIP; 503 if absent, unverified or changed; best-effort `file_downloaded` / `windows_package` audit |
| GET | `/api/download/source` | Auth + download gate | Developer / IT source ZIP with setup files; 503 / `SOURCE_EXPORT_UNAVAILABLE` if executable source is absent (including compiled-only packages); best-effort `file_downloaded` / `source_zip` audit |
| GET | `/api/download/env` | Global API auth gate | Generated enterprise `.env` template with a new random secret, never the running instance's configuration |

Existing local/portal authentication conventions still apply. On a shared portal,
anonymous browsing does not unlock either ZIP: both retain `requireGate`.

## Private desktop status — `server/desktop/routes.ts`

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/desktop/status` | Auth + private desktop transport | Readiness, version/revision, instance/workspace identity and workspace paths. 404 outside explicit packaged desktop mode; no download gate |

All packaged requests must originate from an actual loopback peer and use the
launcher's exact loopback Host/Origin. SQLite alone does not activate desktop
mode. This endpoint adds no wildcard CORS, and workspace paths are not added to
the public health response. Quit uses the launcher's private stdin channel,
not an HTTP shutdown endpoint. See [windows-desktop.md](./windows-desktop.md).

---

## Adding a new route

1. Edit the appropriate file in `server/routes/`
2. Use `requireAuth` / `requireMinRole("analyst" | "admin")` for guards
3. Use `validate(zodSchema)` for the body
4. Use `asyncHandler(async (req, res) => …)` so errors propagate to the
   global handler
5. Add tests next to the route in a `*.test.ts` file
6. **Update this page** with the new entry — that's part of the merge gate

For the route-by-route source-of-truth, every `app.<verb>(` line in
`server/routes/*.ts` corresponds to exactly one row above.
