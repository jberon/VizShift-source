# Data model

> **Database providers.** The same logical schema is served by two providers.
> Embedded **SQLite** is the **default** (`DB_PROVIDER` unset); **SQL Server
> 2016+** is the explicit enterprise opt-in (`DB_PROVIDER=mssql`). Postgres is
> **not** a provider. This page is written against the SQL Server DDL because
> the typed `shared/schema.mssql.ts` interface is shared across both providers;
> where an application step differs (how DDL is applied, where sessions live),
> the local SQLite reality is noted inline.

VizShift's system of record is its **app database** — embedded SQLite by
default, or **SQL Server 2016 or later** under `DB_PROVIDER=mssql`. The typed
schema is defined in [`shared/schema.mssql.ts`](../shared/schema.mssql.ts)
(Kysely interface, shared by both providers). Under `DB_PROVIDER=mssql` the DDL
lives in [`migrations/mssql/`](../migrations/mssql/) and is applied with
`npm run db:push` (which calls `scripts/mssql-migrate.ts`, splitting each file
on `GO` and executing via Kysely); the default SQLite provider auto-applies the
migrations in [`migrations/sqlite/`](../migrations/sqlite/) at boot, with no
`db:push` step. In both providers there are **no stored procedures, no
triggers, and no DB-side functions** — all behavior is in TypeScript.

This page is the human-readable map of the schema: what each table holds, why
it exists, and how it connects to the others. For exact column types, defaults,
and indexes, the migration files are the source of truth.

---

## Type translation cheat sheet

The DDL is the literal contract; this table is just the rosetta stone for
readers fluent in the previous Postgres types:

| Logical column                        | SQL Server type                                                |
| ------------------------------------- | -------------------------------------------------------------- |
| Primary key UUID (was `varchar` + `gen_random_uuid()`) | `UNIQUEIDENTIFIER NOT NULL DEFAULT NEWID()`            |
| Foreign-key UUID                      | `UNIQUEIDENTIFIER`                                             |
| Free text                             | `NVARCHAR(MAX)`                                                |
| Bounded string (username, role tag)   | `NVARCHAR(n)` (n sized to the constraint)                      |
| Integer                               | `INT`                                                          |
| Auto-increment integer                | `INT IDENTITY(1,1)`                                            |
| Naive timestamp (was `timestamp`)     | `DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()`               |
| Timezone-aware timestamp              | `DATETIMEOFFSET(3) NOT NULL DEFAULT SYSDATETIMEOFFSET()`       |
| JSON document (was `jsonb`)           | `NVARCHAR(MAX) CHECK (ISJSON(col) = 1)`                        |
| String array (was `text[]`)           | `NVARCHAR(MAX)` storing a JSON array (helpers in storage layer) |
| Postgres enum (`pgEnum`)              | `NVARCHAR(n)` + `CHECK (col IN ('a','b',…))` constraint        |

`ISJSON(col) = 1` is the SQL Server idiom for "this string is well-formed
JSON"; it is enforced at write time the same way `jsonb` rejected
malformed payloads in Postgres.

## FK cascade demotions

SQL Server refuses to compile a schema with **multiple cascade paths** that
converge on the same child row. Where Postgres happily accepted two
`ON DELETE CASCADE` FKs from the same logical root (e.g. `validation_results`
→ `validation_rules` → `conversion_jobs` AND `validation_results` →
`conversion_jobs`), the secondary FK is demoted to `ON DELETE NO ACTION`
in the SQL Server schema. The storage layer compensates by deleting those
rows explicitly inside the same transaction as the parent delete.

Affected tables (see inline annotations in
`migrations/mssql/0001_initial.sql`): `validation_results`, `rls_mappings`,
`data_lineage`, `optimization_recommendations`, `test_runs`,
`data_lineage_edges`, `chat_wizards`, `shared_conversations`,
`task_assignments`. In every case the *primary* parent FK still cascades —
only the secondary path is demoted.

---

## Why the database is the only stateful service

Every other process — web tier, worker tier, reverse proxy — is stateless and
horizontally scalable. The app database stores:

- Domain data (jobs, dashboards, expressions, mappings)
- The job queue (`conversion_jobs.status` + `available_at`)
- User accounts and sessions (`sessions` table — SqliteSessionStore locally,
  managed by `connect-mssql-v2` under `DB_PROVIDER=mssql`)
- The tamper-evident audit chain (`audit_logs.prev_hash` / `row_hash`)
- The SAML response cache (`samlCacheProvider`, enterprise SSO — see [sso.md](./sso.md))

This is a deliberate trade — no Redis, no Kafka, no leader election. In the
enterprise (`DB_PROVIDER=mssql`) topology the queue claim primitive is SQL
Server's `WITH (UPDLOCK, READPAST, ROWLOCK)` table hint plus `OUTPUT
inserted.*`, and the worker notifier is a 1-second polling loop (SQL Server has
no `LISTEN/NOTIFY`); the default local SQLite install collapses to a single
process with an inline worker over the embedded file. See
[architecture.md](./architecture.md#data-flow-a-typical-conversion).

---

## Table groups at a glance

| Group | Tables | Purpose |
| --- | --- | --- |
| **Identity** | `users`, `user_invitations`, `notification_preferences`, `user_tool_state` | Local accounts, invite links, per-user notification settings + per-user saved tool state |
| **Job queue** | `conversion_jobs` | The core work unit: one row per Qlik file being converted |
| **Conversion outputs** | `data_mappings`, `expressions` | Field- and expression-level results produced during conversion |
| **Audit** | `audit_logs` | Tamper-evident hash-chained log of every mutating action |
| **Discovery** | `data_sources`, `dependencies`, `source_systems`, `data_lineage_nodes`, `data_lineage_edges`, `data_lineage` | What feeds what — captured before conversion starts |
| **Migration workflow** | `migration_phases`, `phase_assignments`, `checklist_items` | The 7-stage Command Center workflow state |
| **Integration** | `integration_connections`, `qlik_apps`, `powerbi_workspaces`, `deployments` | Live connections to Qlik Cloud and Power BI |
| **Validation** | `validation_rules`, `validation_results`, `regression_tests`, `test_runs`, `test_schedules` | Pre- and post-deployment checks |
| **Security** | `section_access_rules`, `rls_mappings` | Qlik Section Access → Power BI RLS conversion |
| **Script transformation** | `load_scripts`, `script_transformations` | Qlik load script → Power Query M / dataflow |
| **Visuals & themes** | `visual_mappings`, `theme_definitions` | Qlik chart type → Power BI visual + brand theming |
| **Analysis & ROI** | `model_analysis`, `optimization_recommendations`, `migration_metrics`, `roi_tracking`, `adoption_analytics`, `risk_scores` | Post-deploy intelligence |
| **Compliance** | `compliance_certifications`, `communications`, `training_schedules`, `export_history` | Governance, audit-export trail, change comms |

Sixty-plus tables in total. The rest of this page walks the most important
ones in detail.

---

## Identity

### `users`
Local accounts created by first-run bootstrap, an admin invite link
(`user_invitations` below — open self-registration was removed in Task #279),
or just-in-time by an SSO assertion. The schema is intentionally minimal:

- `id` — UUID
- `username` — unique, 3–50 chars, `[a-zA-Z0-9_.-]`
- `password` — scrypt hash (salt-prepended hex). For SSO-provisioned users a
  hash of a random secret is stored — they authenticate via the IdP, never
  by entering this password.
- `role` — one of `admin | analyst | viewer` (`userRoleEnum`)
- `email`, `department` — optional profile fields
- `createdAt` — provisioning timestamp

Note: SSO identity tracking (which IdP provisioned the user, the IdP's
stable subject id) is intentionally **not** stored in this table — the SSO
strategies in `server/auth/` look up users by username on each assertion
and create-or-update as needed. If you need stable IdP-id tracking, that's
a future schema addition.

### `user_invitations` (migration 0041, Task #279)
One row per admin-issued one-time invite link. The raw token never touches
the database:

- `id` — UUID
- `token_hash` — SHA-256 hex of the raw 64-hex token, **unique index**. The
  raw token appears exactly once, in the create response's `inviteUrl`; a DB
  leak cannot resurrect live links.
- `role` — the role the account will be created with (`admin | analyst | viewer`)
- `email`, `department` — optional prefill metadata for the new account
- `invited_by_user_id` (`UNIQUEIDENTIFIER NULL`, no FK cascade) /
  `invited_by_username` — who minted the link. The id is NULL under the
  `AUTH_DISABLED` synthetic user; the username string is always recorded.
- `created_at`, `expires_at` — 7-day TTL, enforced at read time (an unexpired
  row flips to derived status `expired` once `expires_at` passes; no cron)
- `accepted_at`, `accepted_by_user_id` — set atomically at accept
- `revoked_at` — set by the admin revoke action

Status is **derived**, not stored: `revoked_at → revoked`, else
`accepted_at → accepted`, else `expires_at < now → expired`, else `pending`.
Acceptance is atomic — transaction + `sp_getapplock` exclusive lock (same
pattern as `bootstrapFirstAdmin`) re-checks the row, creates the user, and
stamps `accepted_*` in one unit, so a double-submit or an accept racing a
revoke can never mint two accounts from one link.

### `notification_preferences`
One row per user. Per-event opt-ins, not per-channel:

- `emailEnabled`, `emailAddress`
- `slackEnabled`, `slackWebhook`
- Per-event flags: `notifyOnComplete`, `notifyOnFailed`, `notifyOnRiskAlert`,
  `notifyOnCertification`

(Booleans are stored as `NVARCHAR(10)` `"true"` / `"false"` for
migration-friendliness across older deployments — same shape as the prior
Postgres schema.) Consumed by `server/worker/notifier.ts` after a job
terminates.

### `user_tool_state` (migration 0042, Task #286)
One row per **(user, tool)** — the per-user autosave store behind the
planners, calculators, and wizards (Deployment Pipeline Planner, ODAG
Migration Planner, Gateway Configuration Guide, Migration/TCO/Capacity
calculators, Guided Migration progress):

- `id` — UUID
- `user_key` — `NVARCHAR(64)`, the raw session user id string. Deliberately
  **not** a `UNIQUEIDENTIFIER` FK to `users`: under the
  `AUTH_DISABLED`/`PORTAL_ONLY` bypass the synthetic id is the string
  `"anonymous"` (not a GUID), and a scratchpad table should add no new
  cascade path (SQL Server multiple-cascade-path discipline). Always derived
  server-side from the session, never from client input.
- `tool_key` — `NVARCHAR(64)`, stable per-tool identifier
  (e.g. `deployment-pipeline-planner`), validated against
  `TOOL_KEY_PATTERN` in `shared/schema.ts`
- `state` — `NVARCHAR(MAX)` opaque JSON owned by the client tool; the server
  validates only that it is JSON and ≤ 256 KB (`TOOL_STATE_MAX_BYTES`).
  Demo-mode fixture rows are stripped client-side before save (honesty
  policy) and gateway data-source passwords are never persisted.
- `updated_at` — `DATETIME2(3)`, bumped on every upsert
- **Unique index** on `(user_key, tool_key)` — the upsert target
  (update-first with insert-retry in `server/storage/toolState.ts`)

Per-user isolation is structural: every read/write is keyed by the session's
`user_key`, so one user can never read another's saved work. Rows are not
audited (scratchpad, not business data) and there is no version history.

---

## Job queue (the heart of the app)

### `conversion_jobs` — the most-touched table in the system
One row per Qlik file (QVD/QVW/QVF) being converted. Lifecycle is governed by
the `jobStatusEnum`:

```
pending  →  claimed  →  parsing  →  converting  →  generating  →  completed
                                                                ↘
                                                                  failed (terminal_reason)
```

Lease and retry columns work together:

| Column | Set when | Cleared when | Read by |
| --- | --- | --- | --- |
| `worker_id` | claim | success / fail / requeue | reaper, ownership-guard |
| `claimed_at` | claim, every phase, heartbeat | success / fail / requeue | reaper |
| `attempt_count` | claim (incremented) | force-requeue (admin) | reaper (terminal-fail at MAX) |
| `available_at` | reaper requeue with backoff | next claim | claim filter |
| `terminal_reason` | failure | next claim if requeued | UI badge, audit |

`terminal_reason` is the **why** of a failure — see
[user-guide.md §Read the conversion queue](./user-guide.md#read-the-conversion-queue):

- `error` — the conversion code threw (bad input, parser bug)
- `crashed` — reaper marked it failed because the worker lease expired
- `exhausted` — hit `MAX_CLAIM_ATTEMPTS` (repeatedly crashed a worker)
- `cancelled` — an admin clicked Force Fail

Indexes are tuned for the four hot queries: list-by-recent (`createdAt desc`),
queue-by-priority (`priority, createdAt desc`), reaper scan (`claimedAt`), and
claim filter (`availableAt`).

**Retention (Task #293):** `blobs_purged_at` (migration 0045, nullable
DATETIME2) is the authoritative "blobs gone" marker. When the retention sweep
(default OFF — `RETENTION_PURGE_AFTER_DAYS=0`) purges a terminal job's
object-storage blobs, it stamps this column, nulls `output_file_path` +
`envelope_*`, and writes one SHA-256-chained `retention_purged` audit row per
batch. `source_file_path` is NOT nulled (NOT NULL column) — `blobs_purged_at`
is what says the blob behind it no longer exists. The job row itself is never
deleted in v1; audit rows are never purged.

### `scheduled_conversions` (removed — Task #550)
Dropped by migrations `mssql/0059` + `sqlite/0012`. The table backed a dead
surface: no client page called its routes and no scheduler/executor ever
promoted schedule rows to `conversion_jobs` (the promotion described in
earlier revisions of this document was never built). Its client-supplied
`source_file_path` was poisoned evidence for the `GET /objects/*` download
entitlement, which had to special-case the table away; removing the surface
makes the "server-derived paths only" rule hold by construction.

---

## Conversion outputs

### `data_mappings`
One row per source field. Records the Qlik type → Power BI type translation
plus any per-field warning the conversion engine raised. Cascade-deleted if
the parent job is deleted.

### `expressions`
One row per Qlik expression encountered (chart measures, KPIs, calculated
columns, variables, master items). Tracks:

- `name` — human-readable label
- `qlikExpression` — original text
- `daxExpression` — generated DAX (may be NULL for `manual_required` /
  `not_translatable`)
- `expressionType` — `expressionTypeEnum`:
  `set_analysis | aggregation | variable | script | calculated_field | master_item`
- `translationStatus` — `translationStatusEnum`:
  `translated | needs_review | manual_required | not_translatable`
- `complexity` — `"simple" | "moderate" | "complex"` (text)
- `notes` — free-text reviewer notes
- `usageCount` — how many places in the source app reference this expression
- `isReusable` — flag for the reusable-expression library

The conversion-engine response carries a numeric confidence score (see
[conversion-engine.md](./conversion-engine.md#confidence-scoring--what-the-numbers-mean))
but it is **not persisted on this row** — it lives in the
`conversion_jobs.conversion_report` JSON column (`NVARCHAR(MAX)` + `ISJSON` check) and the
[translation report](./translation-fidelity.md). The persisted
`translationStatus` is the gate the UI uses for "needs human review."

---

## Audit (tamper-evident)

### `audit_logs`
One row per mutating action. The chain is the security feature: every row
includes both its own SHA-256 (`row_hash`) and the previous row's hash
(`prev_hash`). Verification walks the table in insertion order and recomputes
each hash — any mismatch proves a row was added, deleted, or modified
out-of-band.

```
row_hash  = sha256( prev_hash || canonical_json(row_payload) )
prev_hash = the row_hash of the immediately preceding audit row (NULL for genesis)
```

The `auditActionEnum` started with 7 core UI activity values (below) and has
grown action-by-action as new governed surfaces shipped (AI credentials, QVD
registry, KEK rotation, governance records, auth settings, retention, …). The
canonical list is the `action` union in `shared/schema.mssql.ts` + the CHECK
constraint re-added in full by the latest migration touching it; every UI
activity event maps onto it via `server/routes/admin.ts` ActivityFeed mapping:

```
file_uploaded         conversion_started       conversion_progress
conversion_completed  conversion_failed
file_downloaded       file_deleted
```

Retention note (Task #293): `retention_purged` records each retention-sweep
batch (one row per batch, `username = "retention-sweep[:workerId]"`). Audit
rows themselves are **never** purged by retention — they are the HIPAA
forensic record, and `job_id` participates in the hash chain (see the
migration 0040 rationale in [audit-integrity.md](./audit-integrity.md)).

Worker-originated rows (processor, reaper) write `userId = NULL`,
`username = NULL`, `userAgent = "vizshift-worker"`. Audit-chain mechanics,
the verification API, and external WORM anchoring are documented in detail in
[audit-integrity.md](./audit-integrity.md).

---

## Discovery (what feeds what)

These tables are populated **before** a conversion job runs — typically by
the Discovery wizard or the Qlik Cloud importer. They're how VizShift answers
"if I retire this QVD, what dashboards break?"

| Table | Holds |
| --- | --- |
| `data_sources` | Connection records: ODBC string, OAuth profile, SQL host, file mount |
| `source_systems` | Higher-level grouping (Cerner, Epic, Workday) — categorized for prioritization |
| `dependencies` | `(source_id, job_id)` join — many-to-many between data sources and jobs |
| `data_lineage_nodes` / `data_lineage_edges` | Graph form for the Lineage Explorer page |
| `data_lineage` | Older flat-form lineage retained for backward compat |
| `fabric_movement_items` | One row per registry mapping that has (or is getting) a Fabric Copy-job item: `state` JSON (`NULL` = create in flight), `version` for compare-and-swap, `claimed_at` lease. The PK on `mapping_id` is the duplicate-create guard — DB-enforced, so it holds across replicas; FK CASCADE to `qvd_source_registry` |

---

## Migration workflow

The Command Center surfaces project progress in **migration waves**:

- **`migration_phases`** — one row per wave, with `waveNumber`, `name`,
  `description`, `targetStartDate`/`targetEndDate`,
  `actualStartDate`/`actualEndDate`, `owner`, and `stakeholders[]`.
  `phaseStatusEnum` is `planning | in_progress | validation | completed |
  on_hold`.
- **`phase_assignments`** — who owns the wave, with sign-off status and
  approver. Used for the "stakeholder sign-off" gate.
- **`checklist_items`** — per-wave subtasks; granular tracking inside a wave.

The 7-stage *visual* in the Command Center UI (Discovery → Assessment →
Planning → Conversion → Validation → Deployment → Adoption) is a
presentation overlay derived from the underlying job/expression/deployment
state — it is not directly persisted as 7 phase rows. See
[user-guide.md](./user-guide.md).

---

## Integrations + deployment

| Table | Holds |
| --- | --- |
| `integration_connections` | Live connections to Qlik Cloud / Power BI / ServiceNow / etc. — credentials encrypted at rest |
| `qlik_apps` | Imported app catalog from a Qlik Cloud connection |
| `powerbi_workspaces` | Target workspace catalog from a Power BI connection |
| `deployments` | A successful PBIX → Power BI workspace publish (status, target workspace, dataset id, refresh schedule) |

A `deployments` row with `status='completed'` is the real definition of
"migrated" — used by the Adoption Dashboard to compute progress.

---

## Validation

Two layers of validation, both hang off `conversion_jobs`:

- **`validation_rules` / `validation_results`** — declarative rules
  (row-count match, schema match, sum-of-measure tolerance) and their per-job
  outcome. See [translation-fidelity.md](./translation-fidelity.md).
- **`regression_tests` / `test_runs` / `test_schedules`** — repeatable test
  packs that compare Qlik output vs. Power BI output on a recurring schedule.

---

## Security translation

Qlik **Section Access** restricts row visibility per user/group. Power BI does
the equivalent with **Row-Level Security (RLS) roles + DAX filters**.
VizShift converts one to the other:

- `section_access_rules` — original Qlik rules parsed from the load script
- `rls_mappings` — generated Power BI role + DAX filter, with
  `rls_conversion_status` of `pending | translated | needs_review | failed`

Anything that doesn't translate cleanly (e.g. dynamic group resolution
against a non-AD source) lands in `needs_review` and surfaces in the
Validation page.

---

## Script + transformation

Qlik load scripts become Power Query M (or, for large stores, a Fabric
Lakehouse dataflow). Capture and translation:

- `load_scripts` — the original Qlik script segment, classified by
  `script_type` (`load | resident | concatenate | mapping | binary | …`).
- `script_transformations` — the generated M/dataflow, classified by
  `transformation_type`, with `transformation_conversion_status`.

---

## Analysis, ROI, adoption

The post-deployment intelligence layer — populated by background analyzers:

| Table | Populated by | Read by |
| --- | --- | --- |
| `model_analysis` | analysis routes (model analyzer) | Optimization recommendations page, validation rule generator |
| `optimization_recommendations` | `recommendationService` | Migration Command Center |
| `migration_metrics` | nightly aggregator | Executive dashboard |
| `roi_tracking` | per-job analyzer | TCO calculator, ROI report |
| `adoption_analytics` | weekly Power BI usage pull | Adoption dashboard |
| `risk_scores` | AI Risk Analyzer | Risk heatmap |

---

## Compliance, comms, exports

| Table | Holds |
| --- | --- |
| `compliance_certifications` | HIPAA / SOC2 / internal-policy attestations attached to a job or project |
| `communications` | Outbound stakeholder updates — tracked for audit |
| `training_schedules` | End-user training cohorts and completion status |
| `export_history` | Every CSV/PDF export of audit data — itself audited |

`export_history` exists so an auditor can ask "who exported what audit data,
when?" and get a deterministic answer — a subtle but important control.

---

## Sessions

The `sessions` table is created up-front by the initial migration (in both
`migrations/mssql/` and `migrations/sqlite/`) so the app does not need elevated
DDL permissions at runtime. The store backing it depends on the provider:
`SqliteSessionStore` for the default local SQLite install, and `connect-mssql-v2`
under `DB_PROVIDER=mssql` (see `server/middleware/auth.ts`). To purge old
sessions on SQL Server:

```sql
DELETE FROM dbo.sessions WHERE expires < SYSUTCDATETIME();
```

The `samlCacheProvider` table (`saml_cache`) backs enterprise SAML SSO — it is
created by the initial migration and consumed at runtime by
`server/auth/samlCacheProvider.ts` — see
[sso.md §Multi-instance SAML](./sso.md) for why it exists.

---

## Migration discipline

- **Schema changes go through Kysely + a new migration file.** Update the
  typed interface in `shared/schema.mssql.ts`, then add a new file under
  `migrations/mssql/` (e.g. `0002_<change>.sql`) using the same
  `IF NOT EXISTS` / `GO`-separated batch style as `0001_initial.sql`.
  `npm run db:push` walks the directory in lexical order, splits on `GO`,
  and applies each batch via Kysely.
- **Write migrations by hand, but additively.** The hash-chained audit log
  is sensitive to column-order changes; never reorder columns on
  `audit_logs`. Add columns at the end only.
- **Never `DROP` audit-related tables in production.** The chain is meant to
  be append-only. If you need to truncate for a test environment, do it on a
  fresh DB.
- **Mind the FK-cascade rule.** SQL Server will reject a migration that
  introduces a second cascade path to an existing child. Demote the
  secondary FK to `ON DELETE NO ACTION` and clean those rows up in the
  storage layer (see "FK cascade demotions" above for the existing
  precedents).

For the upgrade procedure across versions, see [upgrade.md](./upgrade.md).
