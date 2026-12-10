# Developer guide

Read this if you're going to **change the VizShift code**. If you're only
deploying or operating it, [`/INSTALL.md`](../INSTALL.md) and the
[operations runbook](./operations.md) are what you want.

---

## TL;DR — the mental model

VizShift is a **modest-size Express + React app with one heavy specialty**:
turning Qlik artifacts into Power BI artifacts. Everything else
(authentication, audit, dashboards, governance) is "ordinary" full-stack
TypeScript built around that conversion core.

Three rules that hold across the codebase:

1. **The schema is the contract.** `shared/schema.ts` defines every table,
   enum, and `Insert*` / `Select*` Zod schema. Both the server and the React
   client import from `@shared/schema` for types.
2. **Routes are thin; storage is the seam.** Every route is a few lines of
   request validation + a call to `storage.<method>`. The storage layer
   (under `server/storage/`) is the only place that knows about Drizzle.
3. **The conversion engine is reusable.** It runs both inline in the worker
   and behind interactive endpoints — never duplicated.

---

## Repo layout

```
client/src/
  pages/                  React pages — one per route, ~150 of them
  components/             Shared UI components
    ui/                   shadcn/ui primitives (don't edit, regenerate)
  hooks/                  React hooks (useToast, useUserRole, …)
  lib/
    queryClient.ts        TanStack Query setup + 401 interceptor + apiRequest
  contexts/               Theme, demo-mode, user role
  App.tsx                 Wouter route table

server/
  index.ts                Express app bootstrap, /api/health, error wiring
  routes/                 Domain-split route modules (jobs, expressions, admin, …)
  storage/                Domain-split Drizzle queries (jobs, audit, users, …)
                          Composed via `Object.assign` in `storage/index.ts`
  services/               Pure business logic (conversionEngine, recommendations, …)
  middleware/             auth (Passport), csrf, validate, errorHandler
  auth/                   OIDC, SAML, samlCacheProvider
  worker/                 loop.ts, processor.ts, notifier.ts, reaper
  storage-adapter/        File storage backends (local, s3, replit) behind a common interface
  audit/                  chain.ts (hash chain, verify, anchor)
  conversion.ts           QVD binary parser
  expressionTranslator.ts Lightweight Qlik → DAX
  config.ts               Env var parsing + readiness checks
  metrics.ts              Prometheus registry

shared/
  schema.mssql.ts         Kysely table interfaces (typed) — THE contract

migrations/
  mssql/                  Hand-authored SQL Server DDL (split on `GO`)
                          Apply via `npm run db:push` (= `scripts/mssql-migrate.ts`)
db/
  worker.ts               Worker entrypoint (`node dist/worker.cjs`)

scripts/
  preflight.ts            Pre-deploy verification (DB, storage, env, audit chain)
  mssql-migrate.ts        Migration runner (walks migrations/mssql/, splits on GO)
  backup-db.sh            Nightly BACKUP DATABASE via sqlcmd
  restore-drill.ts        Weekly RESTORE DATABASE + chain-verify against a
                          temp DB (driven via sqlcmd; container + native
                          modes auto-detected). See docs/backup-restore.md.
  ...

docs/                     This documentation set
```

The biggest mistake new contributors make: **putting business logic in route
handlers.** Don't. Put it in `services/` (pure) or `storage/` (Kysely
queries). Routes orchestrate; they don't compute.

---

## Local setup for engineers

```bash
git clone <repo>
cd vizshift
npm run dev
# → http://localhost:5000
```

That's the whole setup — `npm run dev` auto-installs dependencies on first
run, and the default embedded SQLite database creates and migrates itself
(no `.env`, no `db:push`). To develop against SQL Server instead (the
enterprise provider):

```bash
cp .env.example .env
# Edit .env: set DB_PROVIDER=mssql, MSSQL_CONNECTION_STRING (ADO-style or sqlserver:// URL) and SESSION_SECRET
npm run db:push
npm run dev
```

The database starts empty — there is no auto-seed on boot. To give the UI
something to display, load the healthcare-themed sample jobs on demand with
the in-app sample-data loader (see `docs/pilot-walkthrough.md`); sample rows
are tagged in the database and removed just as cleanly.

---

## How to add a new feature, end to end

The repeatable pattern, using "add a `notes` column to conversion jobs" as
the example:

### 1. Schema first

VizShift uses [Kysely](https://kysely.dev) over SQL Server. The schema lives
in two places that must stay in sync:

1. **DDL** — hand-authored SQL in `migrations/mssql/`, split on `GO`. Add a
   new file (e.g. `0002_add_job_notes.sql`) with the `ALTER TABLE`:

   ```sql
   ALTER TABLE conversion_jobs ADD notes NVARCHAR(MAX) NULL;
   GO
   ```

2. **TypeScript types** — `shared/schema.mssql.ts`. Add the column to the
   row interface:

   ```ts
   export interface ConversionJobsTable {
     // ...existing columns...
     notes: ColumnType<string | null, string | null | undefined, string | null>;
   }
   ```

Then:

```bash
npm run db:push                # Walks migrations/mssql/, splits on GO, applies
npm run check                  # tsc — catches type drift between DDL & schema
```

There is no auto-migration generator on SQL Server; the DDL file is the
canonical schema and the TypeScript types describe how Kysely sees it. Keep
them in lockstep.

### 2. Storage method

Edit `server/storage/jobs.ts`:

```ts
async updateJobNotes(id: string, notes: string): Promise<ConversionJob | undefined> {
  const row = await db
    .updateTable("conversion_jobs")
    .set({ notes, updated_at: new Date() })
    .where("id", "=", id)
    .outputAll("inserted")          // SQL Server's RETURNING-equivalent
    .executeTakeFirst();
  return row ? toConversionJob(row) : undefined;
}
```

The `IStorage` interface in `server/storage/index.ts` is composed by
spreading per-domain modules; adding a method to a domain file is enough.

### 3. Route

Edit `server/routes/jobs.ts`:

```ts
app.patch("/api/jobs/:id/notes",
  requireAuth,
  validate(z.object({ notes: z.string().max(2000) })),
  asyncHandler(async (req, res) => {
    const updated = await storage.updateJobNotes(req.params.id, req.body.notes);
    if (!updated) return res.status(404).json({ error: "Job not found" });
    await storage.createAuditLog({
      jobId: req.params.id,
      action: "conversion_progress",  // closest existing audit_action
      details: { notes_updated: true },
      userId: req.user!.id,
      username: req.user!.username,
      ipAddress: req.ip,
      userAgent: req.headers["user-agent"] ?? "",
    });
    res.json(updated);
  })
);
```

Three reflexes: `requireAuth` / `requireMinRole`, `validate(...)`, audit log
on every mutation.

### 4. Frontend

Edit the relevant page in `client/src/pages/`:

```tsx
const updateNotes = useMutation({
  mutationFn: (notes: string) =>
    apiRequest(`/api/jobs/${job.id}/notes`, "PATCH", { notes }),
  onSuccess: () => {
    queryClient.invalidateQueries({ queryKey: ["/api/jobs", job.id] });
    toast({ title: "Notes saved" });
  },
});
```

Never define your own `queryFn` for `useQuery` — the default fetcher in
`lib/queryClient.ts` already calls `/api/...` correctly. Always invalidate by
the array form of the query key.

### 5. Tests

Add a route test in `server/routes/jobs.test.ts`:

```ts
it("rejects unauthenticated PATCH /api/jobs/:id/notes", async () => {
  const res = await request(app)
    .patch(`/api/jobs/${job.id}/notes`)
    .send({ notes: "test" });
  expect(res.status).toBe(401);
});
```

The repo already has the supertest harness, an in-memory storage mock for
fast tests, and Postgres-backed harnesses for integration tests. Match the
style of the file you're editing.

### 6. Docs

Add the new endpoint to [`api-reference.md`](./api-reference.md). If it's a
new schema column, mention it in [`data-model.md`](./data-model.md). This is
part of the merge gate — docs aren't optional.

---

## How tests are organized

Co-location, not a separate `__tests__` tree:

```
server/routes/jobs.ts
server/routes/jobs.test.ts        ← unit/integration with supertest

server/storage/jobs.ts
server/storage/jobs.test.ts       ← in-memory + Postgres-backed

server/services/conversionEngine.ts
server/services/conversionEngine.test.ts

server/auth/oidc.ts
server/auth/oidc.test.ts          ← unit
server/auth/oidc.integration.test.ts  ← drives the verify callback end-to-end
```

Two configs:
- `vitest.config.ts` — server + shared tests (1554 currently)
- `vitest.config.client.ts` — React component tests with jsdom (15 currently)

Run them:
```bash
npx vitest run server/ shared/                  # server suite
npx vitest run --config vitest.config.client.ts # client suite
npx vitest run --coverage                       # with v8 coverage
```

Coverage report lands at `coverage/server/index.html`. Critical-path
coverage targets: `server/audit` 100%, `server/auth` ≥90%, `server/routes`
≥90%. See [operator-handoff.md](./operator-handoff.md) for the
current numbers.

---

## Naming conventions

- **Routes** — kebab-case paths (`/api/data-sources`), HTTP semantics
  (`GET` lists, `POST` creates, `PATCH` partial-updates, `DELETE` removes).
- **Storage methods** — verb-noun (`createJob`, `getJobById`,
  `listJobsByStatus`, `updateOwnedJob`).
- **React components** — PascalCase, one per file, file matches name.
- **Hooks** — `useThing` in `client/src/hooks/`.
- **DB columns** — snake_case in SQL (`source_file_path`), camelCase in TS
  (`sourceFilePath`); Drizzle handles the mapping.
- **Test IDs** — `data-testid="{action}-{target}"` for interactive,
  `data-testid="{type}-{content}"` for display. See the
  [fullstack-js skill](../.local/skills/fullstack-js/SKILL.md) for the full rule.

---

## The dangerous places

These parts of the code reward extra care:

### `server/audit/chain.ts`
The hash chain is the security feature. **Never** insert into `audit_logs`
without going through `storage.createAuditLog` — that wrapper is what
serializes the transaction and computes `prev_hash` / `row_hash` correctly.
Bypassing it breaks the chain and triggers verification failure.

### `server/worker/processor.ts`
Every status transition uses the `phaseUpdate(...)` ownership-guarded
helper. Adding a new transition? Use the same guard, or you can silently
overwrite a force-fail / reaper requeue. See
[conversion-engine.md](./conversion-engine.md#the-state-machine-end-to-end).

### `server/auth/`
OIDC and SAML setup mock the dynamic import of `passport-openidconnect` /
`passport-saml` and drive the verify callback directly. **Don't** call the
real strategy in tests — the network roundtrip flake will eat you alive.

### `shared/schema.ts`
Adding a column to `conversion_jobs` is fine. Reordering existing columns
**isn't** — Drizzle's diff-based migration generator can produce a
destructive migration. If in doubt, generate the migration and read it
before applying.

### `client/src/lib/queryClient.ts`
The 401 interceptor here drives the global "redirect to /login" behavior.
If you change it, also re-read `Login.test.tsx` and `queryClient.test.ts` —
they cover the open-redirect protection.

---

## Reading the existing code

A few high-leverage entrypoints if you're new:

- **The whole HTTP surface** — start at
  [`server/routes/index.ts`](../server/routes/index.ts) and follow the
  `register*Routes(app)` calls.
- **The whole storage surface** — start at
  [`server/storage/index.ts`](../server/storage/index.ts) and follow the
  `Object.assign({}, ...)` composition.
- **The whole frontend surface** — start at
  [`client/src/App.tsx`](../client/src/App.tsx) and follow the `<Route />`
  declarations.
- **The whole worker** — start at
  [`server/worker/loop.ts`](../server/worker/loop.ts) and follow the
  `LISTEN vizshift_jobs` + claim CTE.

If you can read those four files, you can read the whole codebase.

---

## Forbidden changes

These are protected by repo policy and tested by CI:

- **Don't edit `package.json` directly.** Use the package manager. Adding a
  script needs a discussion.
- **Don't edit `vite.config.ts` or `server/vite.ts`** unless you are fixing
  a Vite bug. The middleware integration is delicate.
- **Don't add a Drizzle dependency back.** The persistence layer was
  re-platformed to Kysely + tedious + tarn against SQL Server 2016+ in
  May 2026 (see `docs/changelog.md`). All new query code goes through
  Kysely.
- **Don't add a Redis / Kafka / SQS dependency.** SQL Server is the queue,
  by design (claim CTE + lease + reaper). If you have a use case the DB
  can't handle, raise it as a proposal first.
- **Don't put secrets in the code.** Use `.env` and the
  [environment-secrets skill](../.local/skills/environment-secrets/SKILL.md)
  in this Replit workspace.

---

## Where to ask

| Topic | Best place |
| --- | --- |
| How does X work? | This guide → linked deep-dive (`data-model.md`, `conversion-engine.md`, `audit-integrity.md`) |
| What endpoints exist? | [api-reference.md](./api-reference.md) |
| What's a Qlik term? | [glossary.md](./glossary.md) |
| Production is broken | [troubleshooting.md](./troubleshooting.md), then deployment logs |
| Schema change | [data-model.md](./data-model.md), then `npm run generate:migrations` |
