// Read-only probe used by `scripts/preflight.ts` to verify the SQL Server
// target is reachable and seeded with the expected schema. Issues only
// SELECTs against INFORMATION_SCHEMA — preflight's "never modifies state"
// guarantee holds.
//
// Lives in its own file (not inline in preflight.ts) because preflight
// shells out to spawn a child process; running this in-process would
// pull in the whole server bundle just for one query.
//
// Output contract: prints `COUNT=<n>` on success, exit 0. On failure,
// writes the error to stderr and exits 1.
import "../../server/loadEnv"; // FIRST — no-op when spawned by preflight.ts (env inherited), needed when run standalone against a .env install
import { sql } from "kysely";
import { db } from "../../server/db.mssql";

async function main(): Promise<void> {
  const row = await sql<{ n: number }>`
    SELECT COUNT(*) AS n
    FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_TYPE = 'BASE TABLE'
  `.execute(db);
  const n = (row.rows[0] as { n: number } | undefined)?.n ?? 0;
  process.stdout.write(`COUNT=${n}\n`);
  await db.destroy();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
