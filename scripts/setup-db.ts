// Database bootstrap + connectivity validator for on-prem installs.
//
// What it does (in order):
//   1. Loads .env (via server/loadEnv — never overrides already-set env).
//   2. Parses MSSQL_CONNECTION_STRING with the same parser the app uses.
//   3. Connects to the server's `master` database to prove the host, port,
//      credentials, and TLS settings are right — with FRIENDLY, actionable
//      error messages instead of a raw tedious stack trace.
//   4. Creates the target database if it doesn't exist yet.
//   5. Re-connects to the target database itself to prove the login can
//      actually use it.
//
// Used by install.sh (external SQL Server mode) and the generated setup.ps1
// so a typo'd connection string fails fast and clearly, BEFORE npm install
// output scrolls the prompt away — and so Windows installs no longer need
// sqlcmd/SSMS on the host just to run CREATE DATABASE.
//
// Usage:
//   npx tsx scripts/setup-db.ts            # validate + create DB if missing
//
// Exit codes:
//   0  connectivity verified, database exists (or was created)
//   1  configuration or connectivity failure (message explains what to fix)

import "../server/loadEnv";
import * as Tedious from "tedious";
import { loadMssqlConfig } from "../server/db.mssql";

type Cfg = ReturnType<typeof loadMssqlConfig>;

export function connect(cfg: Cfg, database: string): Promise<Tedious.Connection> {
  return new Promise((resolve, reject) => {
    const conn = new Tedious.Connection({
      server: cfg.server,
      authentication: {
        type: "default",
        options: { userName: cfg.user, password: cfg.password },
      },
      options: {
        database,
        port: cfg.port,
        encrypt: cfg.encrypt,
        trustServerCertificate: cfg.trustServerCertificate,
        connectTimeout: 10_000,
        rowCollectionOnRequestCompletion: true,
      },
    });
    conn.on("connect", (err) => (err ? reject(err) : resolve(conn)));
    conn.connect();
  });
}

export function execSql(conn: Tedious.Connection, sqlText: string): Promise<unknown[][]> {
  return new Promise((resolve, reject) => {
    const rows: unknown[][] = [];
    const req = new Tedious.Request(sqlText, (err) =>
      err ? reject(err) : resolve(rows),
    );
    req.on("row", (columns: { value: unknown }[]) =>
      rows.push(columns.map((c) => c.value)),
    );
    conn.execSql(req);
  });
}

/** Translates the most common tedious connection errors into operator-
 *  actionable guidance. Falls back to the raw message for anything else. */
export function explainConnectError(err: unknown, cfg: Cfg): string {
  const msg = err instanceof Error ? err.message : String(err);
  const code = (err as { code?: string })?.code ?? "";
  if (code === "ELOGIN" || /login failed/i.test(msg)) {
    return (
      `SQL Server rejected the login for user "${cfg.user}".\n` +
      `  • Check the User Id / Password in MSSQL_CONNECTION_STRING.\n` +
      `  • Confirm SQL Server authentication (mixed mode) is enabled — ` +
      `Windows-only auth mode rejects SQL logins.`
    );
  }
  if (/self.signed|certificate|SSL|TLS|EPROTO/i.test(msg)) {
    return (
      `TLS handshake with ${cfg.server}:${cfg.port} failed.\n` +
      `  • For servers with self-signed certs (the default SQL Server setup), ` +
      `add TrustServerCertificate=true to MSSQL_CONNECTION_STRING.\n` +
      `  • Raw error: ${msg}`
    );
  }
  if (code === "ESOCKET" || /ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EHOSTUNREACH|timeout/i.test(msg)) {
    return (
      `Could not reach SQL Server at ${cfg.server}:${cfg.port}.\n` +
      `  • Is the hostname/port right? (ADO format: Server=host,port)\n` +
      `  • Is SQL Server running, and is TCP/IP enabled in SQL Server ` +
      `Configuration Manager?\n` +
      `  • Is a firewall blocking port ${cfg.port}?\n` +
      `  • Raw error: ${msg}`
    );
  }
  return `Connection failed: ${msg}`;
}

/** Escapes a database name for use inside [brackets] (]] doubling). */
export function escapeIdentifier(name: string): string {
  return name.replace(/]/g, "]]");
}

/** Escapes a string for use inside an N'...' literal ('' doubling). */
export function escapeStringLiteral(s: string): string {
  return s.replace(/'/g, "''");
}

async function main(): Promise<void> {
  let cfg: Cfg;
  try {
    cfg = loadMssqlConfig();
  } catch (err) {
    console.error(`✖ ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  }

  console.log(`Checking SQL Server at ${cfg.server}:${cfg.port} (user: ${cfg.user})…`);

  // 1. Prove server/credentials/TLS by connecting to master (the target
  //    database may not exist yet, so we can't connect to it first).
  let master: Tedious.Connection;
  try {
    master = await connect(cfg, "master");
  } catch (err) {
    console.error(`✖ ${explainConnectError(err, cfg)}`);
    process.exit(1);
  }
  console.log(`✓ Connected to SQL Server (master)`);

  // 2. Create the target database if missing.
  try {
    const dbLiteral = escapeStringLiteral(cfg.database);
    const dbIdent = escapeIdentifier(cfg.database);
    const existing = await execSql(
      master,
      `SELECT DB_ID(N'${dbLiteral}') AS id`,
    );
    const exists = existing[0]?.[0] != null;
    if (exists) {
      console.log(`✓ Database [${cfg.database}] already exists`);
    } else {
      await execSql(master, `CREATE DATABASE [${dbIdent}]`);
      console.log(`✓ Created database [${cfg.database}]`);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(
      `✖ Could not create database [${cfg.database}]: ${msg}\n` +
        `  • The login "${cfg.user}" may lack CREATE DATABASE rights. ` +
        `Either grant them, or have a DBA create the database and re-run.`,
    );
    master.close();
    process.exit(1);
  }
  master.close();

  // 3. Prove the login can actually USE the target database.
  try {
    const target = await connect(cfg, cfg.database);
    await execSql(target, "SELECT 1");
    target.close();
  } catch (err) {
    console.error(
      `✖ Connected to the server, but could not use database [${cfg.database}]: ` +
        `${err instanceof Error ? err.message : err}\n` +
        `  • The login "${cfg.user}" may need a user mapping / db_owner role ` +
        `on [${cfg.database}].`,
    );
    process.exit(1);
  }

  console.log(`✓ Database [${cfg.database}] is ready — connection string verified`);
}

// Only run when executed directly (not when imported by tests).
const invokedDirectly = process.argv[1]?.endsWith("setup-db.ts");
if (invokedDirectly) {
  main().catch((err) => {
    console.error(`✖ Unexpected failure: ${err instanceof Error ? err.stack : err}`);
    process.exit(1);
  });
}
