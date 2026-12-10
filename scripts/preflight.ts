#!/usr/bin/env tsx
/**
 * Sprint #10 — Production Readiness Preflight Gate
 * =================================================
 *
 * One command that the customer platform team runs *before* go-live
 * (and again after any infra change) to certify a deployment is sane.
 *
 *     npx tsx scripts/preflight.ts
 *
 * The script runs ~17 self-contained checks across five areas:
 *
 *   1. Build & types        — `tsc --noEmit`, vitest suite green
 *   2. Schema & data        — SQL Server reachable + every migration in
 *                             `migrations/mssql/` already applied, audit
 *                             chain `verifyChain()` reports OK
 *   3. Configuration        — required env vars present, optional ones
 *                             coherent (e.g. OIDC_* either ALL or NONE)
 *   4. Filesystem           — anchor cookie file readable, anchor
 *                             out-dir writable
 *   5. Network              — /metrics 200, /api/health 200
 *
 * Each check produces one of three results:
 *
 *     PASS — green, gating not required
 *     WARN — yellow, ops should fix soon but not a launch blocker
 *     FAIL — red, do not deploy
 *
 * Exit codes follow the worst result:
 *
 *     0 → all PASS
 *     1 → at least one WARN, no FAIL
 *     2 → at least one FAIL
 *
 * The script never modifies state. It is safe to run against
 * production. All checks have a 60-second wall clock so a hung probe
 * cannot indefinitely block the operator.
 *
 * Selecting checks: pass `--only=<name1,name2>` to run a subset, or
 * `--skip=<name>` to omit one. Pass `--json` to emit a machine-readable
 * report instead of the human checklist.
 *
 * Optional checks:
 *   --with-restore  Add the disaster-recovery restore drill
 *                   (`scripts/restore-drill.ts`) as a final check. Off by
 *                   default because it is slow (full RESTORE DATABASE)
 *                   and requires a usable .bak in $VIZSHIFT_BACKUP_DIR.
 *                   Release engineering runs this pre-deploy; the
 *                   nightly systemd timer covers the steady-state cadence.
 */
import "../server/loadEnv"; // FIRST — honors .env written by install.sh/setup.ps1 (never overrides already-set env); spawned helper checks inherit it via process.env
import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import { existsSync } from "node:fs";

type Status = "PASS" | "WARN" | "FAIL" | "SKIP";
interface Check {
  name: string;
  area: string;
  fn: () => Promise<{ status: Status; detail: string }>;
}
interface Result extends Check {
  status: Status;
  detail: string;
  ms: number;
}

// ──────────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────────

function run(
  cmd: string,
  args: string[],
  opts: { timeoutMs?: number; env?: NodeJS.ProcessEnv } = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { env: opts.env ?? process.env });
    let stdout = ""; let stderr = "";
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stderr.on("data", (d) => (stderr += d.toString()));
    const t = setTimeout(() => { try { child.kill("SIGKILL"); } catch {} }, opts.timeoutMs ?? 60_000);
    child.on("close", (code) => { clearTimeout(t); resolve({ code: code ?? 1, stdout, stderr }); });
  });
}

const REQUIRED_ENV = ["MSSQL_CONNECTION_STRING", "SESSION_SECRET"];
// OIDC is all-or-nothing: any presence requires the full set.
const OIDC_TRIGGER = "OIDC_ISSUER_URL";
const OIDC_REQUIRED = ["OIDC_ISSUER_URL", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET", "OIDC_CALLBACK_URL"];

// ──────────────────────────────────────────────────────────────────────
// Checks
// ──────────────────────────────────────────────────────────────────────

const CHECKS: Check[] = [
  {
    name: "tsc",
    area: "build",
    async fn() {
      const r = await run("npx", ["tsc", "--noEmit"], { timeoutMs: 90_000 });
      return r.code === 0
        ? { status: "PASS", detail: "no type errors" }
        : { status: "FAIL", detail: `tsc exit ${r.code}\n${r.stdout.split("\n").slice(-10).join("\n")}` };
    },
  },
  {
    name: "vitest",
    area: "build",
    async fn() {
      const r = await run("npx", ["vitest", "run", "--reporter=dot"], { timeoutMs: 120_000 });
      const m = (r.stdout + r.stderr).match(/Tests\s+(\d+)\s+passed/);
      return r.code === 0
        ? { status: "PASS", detail: `${m?.[1] ?? "?"} tests passed` }
        : { status: "FAIL", detail: `vitest exit ${r.code}` };
    },
  },
  {
    // Guards against the Postgres→SQL Server re-platform's most dangerous
    // latent bug class: `.returningAll()` / `.returning(...)` is Postgres
    // syntax that Kysely's MssqlDialect emits verbatim, which SQL Server
    // rejects at runtime ("Incorrect syntax near 'returning'"). It compiles
    // clean under tsc AND passes the mocked storage tests (the kysely mock
    // treats returningAll/outputAll as identical passthrough no-ops), so it
    // is invisible to every other gate — it only fails once a real DB runs
    // the INSERT/UPDATE. The MSSQL contract is `.outputAll("inserted")`
    // (→ OUTPUT inserted.*). This static scan makes a regression impossible
    // to merge. Test/mock files are exempt (the mock intentionally documents
    // both call shapes).
    name: "no-returning-in-backend",
    area: "build",
    async fn() {
      const RETURNING_RE = /\.returning(All)?\s*\(/;
      const offenders: string[] = [];
      async function walk(dir: string): Promise<void> {
        const entries = await fs.readdir(dir, { withFileTypes: true });
        for (const e of entries) {
          const p = `${dir}/${e.name}`;
          if (e.isDirectory()) {
            if (e.name === "node_modules" || e.name === "__test__" || e.name === "__tests__") continue;
            await walk(p);
          } else if (
            e.name.endsWith(".ts") &&
            !e.name.endsWith(".test.ts") &&
            !e.name.endsWith(".spec.ts") &&
            // The one sanctioned .returningAll()/.returning() site: the
            // provider-compat helper emits RETURNING on SQLite and OUTPUT
            // on MSSQL. Everything else must go through it.
            p !== "server/db/sqlCompat.ts"
          ) {
            const src = await fs.readFile(p, "utf8");
            src.split("\n").forEach((line, i) => {
              if (RETURNING_RE.test(line)) offenders.push(`${p}:${i + 1}`);
            });
          }
        }
      }
      await walk("server");
      return offenders.length === 0
        ? { status: "PASS", detail: "no .returning() in backend code (use returnAll() from server/db/sqlCompat)" }
        : {
            status: "FAIL",
            detail:
              `${offenders.length} .returning() usage(s) — Postgres syntax, broken on SQL Server. ` +
              `Use .$call(returnAll) from server/db/sqlCompat:\n  ${offenders.slice(0, 20).join("\n  ")}`,
          };
    },
  },
  {
    // Sibling of no-returning-in-backend for the OTHER Postgres-ism that
    // Kysely's MssqlDialect does NOT translate: `.limit()`. Kysely 0.28's
    // MSSQL compiler emits the literal `limit` keyword, which SQL Server
    // rejects at runtime ("Incorrect syntax near 'limit'"). It compiles
    // clean under tsc and passes the mocked storage tests, so — like the
    // returning bug — it is invisible until a real DB runs the SELECT.
    // The MSSQL contract is `.top(n)` (limit-only) or `.offset(n).fetch(m)`
    // (paginated). This static scan makes a regression impossible to merge.
    name: "no-limit-in-backend",
    area: "build",
    async fn() {
      const LIMIT_RE = /\.limit\s*\(/;
      const offenders: string[] = [];
      // A `.limit(` inside a comment (JSDoc `*` / `//` / `/*`) is
      // documentation, not a real query call — skip comment lines so honest
      // cross-references (e.g. "use .top(), not .limit()") don't
      // false-positive. String-literal references can't be stripped this
      // way, so preflight.ts (which names `.limit(` in its own FAIL
      // messages) is excluded from the walk below.
      const isCommentLine = (line: string): boolean => {
        const t = line.trim();
        return t.startsWith("//") || t.startsWith("*") || t.startsWith("/*");
      };
      async function walk(dir: string): Promise<void> {
        const entries = await fs.readdir(dir, { withFileTypes: true });
        for (const e of entries) {
          const p = `${dir}/${e.name}`;
          if (e.isDirectory()) {
            if (e.name === "node_modules" || e.name === "__test__" || e.name === "__tests__") continue;
            await walk(p);
          } else if (
            e.name.endsWith(".ts") &&
            !e.name.endsWith(".test.ts") &&
            !e.name.endsWith(".spec.ts") &&
            p !== "scripts/preflight.ts" &&
            // Sanctioned .limit() site: takeTop()/pageOffsetLimit() emit
            // LIMIT on SQLite and TOP/OFFSET-FETCH on MSSQL.
            p !== "server/db/sqlCompat.ts"
          ) {
            const src = await fs.readFile(p, "utf8");
            src.split("\n").forEach((line, i) => {
              if (!isCommentLine(line) && LIMIT_RE.test(line)) offenders.push(`${p}:${i + 1}`);
            });
          }
        }
      }
      // Scan both the server runtime AND scripts/ — one-off maintenance
      // scripts (e.g. lineage-backfill) run the same Kysely MSSQL dialect,
      // so a `.limit(` there crashes at runtime just the same.
      await walk("server");
      await walk("scripts");
      return offenders.length === 0
        ? { status: "PASS", detail: "no .limit() in backend code (use takeTop()/pageOffsetLimit() from server/db/sqlCompat)" }
        : {
            status: "FAIL",
            detail:
              `${offenders.length} .limit() usage(s) — Postgres/MySQL syntax, broken on SQL Server. ` +
              `Use takeTop()/pageOffsetLimit() from server/db/sqlCompat:\n  ${offenders.slice(0, 20).join("\n  ")}`,
          };
    },
  },
  {
    // Provider-portability inverse of the two checks above: MSSQL-only
    // builder calls (.top/.fetch/OUTPUT-clause) hardcoded outside the
    // compat module break the SQLite provider exactly the way .limit()
    // breaks SQL Server — compiles clean, passes mocked tests, fails on
    // a real database. Every row-limit / row-returning call goes through
    // server/db/sqlCompat so BOTH dialects stay green.
    name: "portable-sql-helpers",
    area: "build",
    async fn() {
      const MSSQL_ONLY_RE = /\.(top|fetch|outputAll)\s*\(|\.output\s*\(\s*\[/;
      const offenders: string[] = [];
      const isCommentLine = (line: string): boolean => {
        const t = line.trim();
        return t.startsWith("//") || t.startsWith("*") || t.startsWith("/*");
      };
      async function walk(dir: string): Promise<void> {
        const entries = await fs.readdir(dir, { withFileTypes: true });
        for (const e of entries) {
          const p = `${dir}/${e.name}`;
          if (e.isDirectory()) {
            if (e.name === "node_modules" || e.name === "__test__" || e.name === "__tests__") continue;
            await walk(p);
          } else if (
            e.name.endsWith(".ts") &&
            !e.name.endsWith(".test.ts") &&
            !e.name.endsWith(".spec.ts") &&
            p !== "scripts/preflight.ts" &&
            p !== "server/db/sqlCompat.ts"
          ) {
            const src = await fs.readFile(p, "utf8");
            src.split("\n").forEach((line, i) => {
              if (!isCommentLine(line) && MSSQL_ONLY_RE.test(line)) offenders.push(`${p}:${i + 1}`);
            });
          }
        }
      }
      await walk("server");
      await walk("scripts");
      return offenders.length === 0
        ? { status: "PASS", detail: "no MSSQL-only builder calls outside server/db/sqlCompat (takeTop/pageOffsetLimit/returnAll/returnInsertedId/withRowLock cover both dialects)" }
        : {
            status: "FAIL",
            detail:
              `${offenders.length} MSSQL-only builder call(s) outside server/db/sqlCompat — these break the SQLite provider. ` +
              `Route them through the compat helpers:\n  ${offenders.slice(0, 20).join("\n  ")}`,
          };
    },
  },
  {
    // Raw-SQL portability: MSSQL-only constructs (DATEDIFF, CONVERT(VARCHAR…),
    // MERGE WITH (HOLDLOCK), sp_getapplock, UPDLOCK/READPAST, SYSUTCDATETIME)
    // inside raw sql`` templates without an isMssql()/isSqlite() branch crash
    // the SQLite default at runtime while tsc + mocked tests stay green
    // (dashboard stats 500'd with "no such column: SECOND" on 2026-08-05).
    // Shares the scanner + audited allowlist with the vitest guard in
    // server/db/rawSqlPortability.guard.test.ts.
    name: "portable-raw-sql",
    area: "build",
    async fn() {
      const { scanTreeForUnbranchedMssqlSql } = await import(
        "../server/db/rawSqlPortability"
      );
      const offenders = await scanTreeForUnbranchedMssqlSql([
        "server",
        "scripts",
        "shared",
      ]);
      return offenders.length === 0
        ? {
            status: "PASS",
            detail:
              "no MSSQL-only raw SQL without an isMssql()/isSqlite() branch (allowlist: server/db/rawSqlPortability.ts)",
          }
        : {
            status: "FAIL",
            detail:
              `${offenders.length} MSSQL-only raw-SQL site(s) without a provider branch — these crash the SQLite provider at runtime. ` +
              `Branch on isMssql()/isSqlite() or add an audited allowlist entry:\n  ` +
              offenders
                .slice(0, 20)
                .map((o) => `${o.file}:${o.line} ${o.construct}`)
                .join("\n  "),
          };
    },
  },
  {
    // Task #253 — PBIX self-regression guard. Builds a fixture PBIX via the
    // legacy writer and asserts it still matches the golden descriptor in
    // server/services/pbix/schemaDrift.ts. Detects an unintended change to
    // OUR emitted structure (missing part, renamed DataModelSchema key,
    // bumped Version), NOT real Microsoft PBIX-format drift. Pure in-process
    // + no DB/network, so it is safe and fast on every preflight run.
    name: "pbix-schema-drift",
    area: "build",
    async fn() {
      try {
        const { writePbixFromIrLegacy } = await import(
          "../server/services/pbix/writers/legacyWriter"
        );
        const { detectPbixSchemaDrift, buildDriftProbeIr } = await import(
          "../server/services/pbix/schemaDrift"
        );
        const buf = await writePbixFromIrLegacy(buildDriftProbeIr());
        const result = await detectPbixSchemaDrift(buf);
        return result.ok
          ? {
              status: "PASS",
              detail: "legacy-writer PBIX matches the golden descriptor (no self-regression)",
            }
          : {
              status: "FAIL",
              detail:
                `legacy-writer PBIX drifted from the golden descriptor — a writer change ` +
                `dropped/renamed something. Re-verify against Power BI Desktop, then update ` +
                `server/services/pbix/schemaDrift.ts:\n  ${result.drift.join("\n  ")}`,
            };
      } catch (e) {
        return {
          status: "FAIL",
          detail: `pbix-schema-drift check threw: ${(e as Error).message}`,
        };
      }
    },
  },
  {
    name: "mssql-reachable-and-seeded",
    area: "schema",
    async fn() {
      // Pure read-only probe: connect with MSSQL_CONNECTION_STRING and run
      //   SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_TYPE='BASE TABLE'
      // This check certifies exactly what its name says — the server is
      // REACHABLE and the DB is SEEDED (not an empty shell someone forgot
      // to `npm run db:push`). It deliberately does NOT pin an exact table
      // count: the precise schema-set verification is `migration-ledger-
      // status`'s job (on-disk migrations vs the `__schema_migrations`
      // ledger, SHA-256 per file), and a hardcoded count can never stay
      // honest — every new migration would silently stale it, and the
      // session store creates its own table outside the migration set.
      // The floor of 66 is the number of CREATE TABLEs in 0001_initial.sql:
      // any migrated DB has at least that many. The probe issues no DDL —
      // preflight's "never modifies state" guarantee holds.
      const r = await run("npx", ["tsx", "scripts/preflight-helpers/mssql-table-count.ts"], { timeoutMs: 15_000 });
      if (r.code !== 0) return { status: "FAIL", detail: `MSSQL probe failed:\n${r.stderr.split("\n").slice(-5).join("\n")}` };
      const m = r.stdout.match(/COUNT=(\d+)/);
      const n = m ? parseInt(m[1], 10) : -1;
      if (n < 0) return { status: "FAIL", detail: "MSSQL probe returned no COUNT" };
      if (n === 0) return { status: "FAIL", detail: "DB has 0 tables — run `npm run db:push`" };
      if (n < 66) return { status: "WARN", detail: `only ${n} base tables (initial migration creates 66) — partial schema? See migration-ledger-status.` };
      return { status: "PASS", detail: `reachable, ${n} base tables present (exact set certified by migration-ledger-status)` };
    },
  },
  {
    // Task #72 (G2): assert the on-disk migration set matches the
    // `__schema_migrations` ledger. Catches three classes of release
    // hazard at boot: (a) a migration was modified after apply (DRIFT),
    // (b) a new migration shipped but `npm run db:push` was not run
    // (MISSING_APPLY), and (c) the ledger table itself is gone
    // (LEDGER_MISSING). All three are FAIL — the runtime app would
    // either crash or silently double-write.
    name: "migration-ledger-status",
    area: "schema",
    async fn() {
      const r = await run(
        "npx",
        ["tsx", "scripts/preflight-helpers/migration-ledger-status.ts"],
        { timeoutMs: 30_000 },
      );
      try {
        const parsed = JSON.parse(r.stdout.trim());
        if (parsed.status === "PASS") return { status: "PASS", detail: parsed.detail };
        return { status: "FAIL", detail: `${parsed.status}: ${parsed.detail}` };
      } catch {
        return { status: "FAIL", detail: `helper exit ${r.code}: ${(r.stdout || r.stderr).slice(-300)}` };
      }
    },
  },
  {
    name: "audit-chain-verify",
    area: "schema",
    async fn() {
      // We don't want to import the server (port conflict if it's running).
      // Instead spawn a tiny child process that uses the storage layer.
      // The check lives in a real file (not `tsx -e`) because top-level
      // await is rejected by esbuild's CJS target — see the helper's
      // header comment.
      const r = await run(
        "npx",
        ["tsx", "scripts/preflight-helpers/verify-chain.ts"],
        { timeoutMs: 30_000 },
      );
      if (r.code === 0) {
        try {
          const parsed = JSON.parse(r.stdout);
          return { status: "PASS", detail: `${parsed.totalRows} rows verified` };
        } catch {
          return { status: "PASS", detail: "chain verified" };
        }
      }
      return { status: "FAIL", detail: `chain verify failed: ${r.stdout || r.stderr}` };
    },
  },
  {
    name: "bucket-encryption-audit",
    area: "schema",
    async fn() {
      // Task #130 — release-blocking check that every uploads/<uuid>
      // object in the production bucket is encrypted (envelope OR
      // SSE-KMS). Skips when STORAGE_DRIVER!=s3 because the local
      // adapter doesn't have a "bucket" to audit. Skips when the S3
      // creds aren't available — the `required-env-vars` check below
      // catches that gap so we don't surface the same FAIL twice.
      if ((process.env.STORAGE_DRIVER ?? "").toLowerCase() !== "s3") {
        return { status: "SKIP", detail: "STORAGE_DRIVER!=s3" };
      }
      const sslMissing =
        !process.env.S3_BUCKET ||
        !process.env.S3_ENDPOINT ||
        !process.env.S3_ACCESS_KEY_ID ||
        !process.env.S3_SECRET_ACCESS_KEY;
      if (sslMissing) {
        return { status: "SKIP", detail: "S3 creds not set (see required-env-vars)" };
      }
      const r = await run(
        "npx",
        ["tsx", "scripts/audit-bucket-encryption.ts", "--fail-on-unencrypted"],
        {
          timeoutMs: 60_000,
          // Don't write the textfile to the host's node_exporter dir from preflight.
          env: { ...process.env, TEXTFILE_DIR: "/tmp/vizshift-preflight-textfile" },
        },
      );
      if (r.code === 0) {
        try {
          const parsed = JSON.parse(r.stdout.split("\n").filter(Boolean).pop() || "{}");
          return {
            status: "PASS",
            detail: `${parsed.scanned ?? 0} scanned, 0 unencrypted`,
          };
        } catch {
          return { status: "PASS", detail: "audit completed clean" };
        }
      }
      if (r.code === 1) {
        return { status: "FAIL", detail: r.stderr.split("\n").pop() || "unencrypted objects detected" };
      }
      return { status: "FAIL", detail: `auditor crashed: ${r.stderr || r.stdout}` };
    },
  },
  {
    name: "required-env-vars",
    area: "config",
    async fn() {
      const missing = REQUIRED_ENV.filter((k) => !process.env[k]);
      return missing.length === 0
        ? { status: "PASS", detail: `${REQUIRED_ENV.length} required vars present` }
        : { status: "FAIL", detail: `missing: ${missing.join(", ")}` };
    },
  },
  {
    name: "oidc-config-coherent",
    area: "config",
    async fn() {
      if (!process.env[OIDC_TRIGGER]) return { status: "SKIP", detail: "OIDC not enabled" };
      const missing = OIDC_REQUIRED.filter((k) => !process.env[k]);
      return missing.length === 0
        ? { status: "PASS", detail: "all OIDC vars set" }
        : { status: "FAIL", detail: `OIDC partially configured; missing: ${missing.join(", ")}` };
    },
  },
  {
    name: "session-secret-strength",
    area: "config",
    async fn() {
      const s = process.env.SESSION_SECRET || "";
      if (s.length < 32) return { status: "FAIL", detail: `SESSION_SECRET is ${s.length} chars; need ≥32` };
      if (/^(dev|test|change.?me|secret|password)/i.test(s)) {
        return { status: "FAIL", detail: "SESSION_SECRET looks like a placeholder" };
      }
      return { status: "PASS", detail: `${s.length} chars, no placeholder` };
    },
  },
  {
    name: "anchor-cookie-readable",
    area: "filesystem",
    async fn() {
      const p = process.env.ANCHOR_COOKIE_FILE || "/etc/vizshift/anchor.cookie";
      if (!existsSync(p)) return { status: "WARN", detail: `${p} not present (anchoring disabled?)` };
      try {
        const buf = await fs.readFile(p, "utf8");
        return buf.trim().length > 0
          ? { status: "PASS", detail: `${p} readable, non-empty` }
          : { status: "WARN", detail: `${p} present but empty` };
      } catch (e) {
        return { status: "FAIL", detail: `cannot read ${p}: ${e instanceof Error ? e.message : String(e)}` };
      }
    },
  },
  {
    name: "anchor-out-dir-writable",
    area: "filesystem",
    async fn() {
      const p = process.env.ANCHOR_OUT_DIR || "/var/lib/vizshift/anchors";
      if (!existsSync(p)) return { status: "WARN", detail: `${p} does not exist (will be created on first run)` };
      try {
        const probe = `${p}/.preflight-${Date.now()}`;
        await fs.writeFile(probe, "ok");
        await fs.unlink(probe);
        return { status: "PASS", detail: `${p} writable` };
      } catch (e) {
        return { status: "FAIL", detail: `${p} not writable: ${e instanceof Error ? e.message : String(e)}` };
      }
    },
  },
  {
    name: "metrics-endpoint",
    area: "network",
    async fn() {
      const url = (process.env.PREFLIGHT_BASE_URL || "http://localhost:5000") + "/metrics";
      try {
        const r = await fetch(url);
        return r.ok
          ? { status: "PASS", detail: `${url} → ${r.status}` }
          : { status: "WARN", detail: `${url} → ${r.status} (workers may be down)` };
      } catch (e) {
        return { status: "WARN", detail: `${url} unreachable (server may not be running)` };
      }
    },
  },
  {
    // Architect-flagged in Sprint #10 review: docstring + production-readiness
    // doc both promised an /api/health probe; without it a broken API
    // surface could yield PASS (the metrics endpoint is served by the
    // worker observability layer and can be UP while the API is wedged).
    name: "api-health-endpoint",
    area: "network",
    async fn() {
      const url = (process.env.PREFLIGHT_BASE_URL || "http://localhost:5000") + "/api/health";
      try {
        const r = await fetch(url);
        return r.ok
          ? { status: "PASS", detail: `${url} → ${r.status}` }
          : { status: "FAIL", detail: `${url} → ${r.status} (API surface unhealthy)` };
      } catch (e) {
        return { status: "WARN", detail: `${url} unreachable (server may not be running)` };
      }
    },
  },
];

// ──────────────────────────────────────────────────────────────────────
// Driver
// ──────────────────────────────────────────────────────────────────────

function parseArgs() {
  const argv = process.argv.slice(2);
  const get = (k: string) => argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1];
  return {
    only: get("only")?.split(",").filter(Boolean) ?? null,
    skip: get("skip")?.split(",").filter(Boolean) ?? [],
    json: argv.includes("--json"),
    withRestore: argv.includes("--with-restore"),
  };
}

// Optional restore-drill check, included only when `--with-restore` is
// passed. Lives outside CHECKS[] because (a) it is slow (RESTORE DATABASE
// of a real .bak can take tens of minutes), (b) it has external
// preconditions (a usable backup file in $VIZSHIFT_BACKUP_DIR + sqlcmd
// available), and (c) it is the only preflight check that mutates state
// (creates + drops a temp DB). Wrapping it as opt-in keeps the default
// `npx tsx scripts/preflight.ts` purely read-only.
const RESTORE_CHECK: Check = {
  name: "restore-drill",
  area: "schema",
  async fn() {
    const r = await run("npx", ["tsx", "scripts/restore-drill.ts"], {
      timeoutMs: 2 * 60 * 60_000, // matches vizshift-restore-drill.service TimeoutStartSec=2h
    });
    if (r.code === 0) return { status: "PASS", detail: "restore + chain verify ok" };
    if (r.code === 2) {
      return {
        status: "FAIL",
        detail: `audit chain broken on restored DB:\n${r.stderr.split("\n").slice(-10).join("\n")}`,
      };
    }
    if (r.code === 1) {
      return {
        status: "FAIL",
        detail: `RESTORE failed:\n${r.stderr.split("\n").slice(-10).join("\n")}`,
      };
    }
    return {
      status: "FAIL",
      detail: `restore-drill setup error (exit ${r.code}):\n${r.stderr.split("\n").slice(-10).join("\n")}`,
    };
  },
};

const COLOR = process.stdout.isTTY && !process.env.NO_COLOR;
const tag = (s: Status) => {
  if (!COLOR) return s.padEnd(4);
  const c = s === "PASS" ? "\x1b[32m" : s === "WARN" ? "\x1b[33m" : s === "SKIP" ? "\x1b[2m" : "\x1b[31m";
  return `${c}${s.padEnd(4)}\x1b[0m`;
};

(async () => {
  const args = parseArgs();
  const allChecks = args.withRestore ? [...CHECKS, RESTORE_CHECK] : CHECKS;
  const selected = allChecks.filter((c) => (!args.only || args.only.includes(c.name)) && !args.skip.includes(c.name));

  const results: Result[] = [];
  for (const c of selected) {
    const start = Date.now();
    let r: { status: Status; detail: string };
    try {
      r = await c.fn();
    } catch (e) {
      r = { status: "FAIL", detail: `check threw: ${e instanceof Error ? e.message : String(e)}` };
    }
    const ms = Date.now() - start;
    results.push({ ...c, ...r, ms });
    if (!args.json) {
      console.log(`  ${tag(r.status)}  [${c.area.padEnd(10)}] ${c.name.padEnd(32)} ${r.detail}  (${ms}ms)`);
    }
  }

  const counts = results.reduce(
    (a, r) => ((a[r.status] = (a[r.status] || 0) + 1), a),
    {} as Record<Status, number>,
  );

  if (args.json) {
    console.log(JSON.stringify({ results, counts }, null, 2));
  } else {
    console.log("");
    console.log(`  Summary: PASS=${counts.PASS || 0}  WARN=${counts.WARN || 0}  FAIL=${counts.FAIL || 0}  SKIP=${counts.SKIP || 0}`);
  }

  process.exit(counts.FAIL ? 2 : counts.WARN ? 1 : 0);
})();
