// Provider-dispatching database barrel.
//
// Every module imports `db` / `withTx` / `ping` from here; which engine
// actually serves them is decided by `resolveDbProvider()`:
//
//   * sqlite (DEFAULT) — embedded better-sqlite3 file, zero configuration.
//   * mssql            — enterprise SQL Server, explicit DB_PROVIDER=mssql.
//
// Resolution is LAZY (first property access / first call), mirroring the
// long-standing contract that the server can BOOT with a broken or absent
// DB config and only the first query throws the clear, actionable error.
// A misconfigured install (MSSQL connection string present but no explicit
// DB_PROVIDER) therefore still serves its app shell while every DB-backed
// endpoint surfaces the refusing-to-guess message via the standard
// DB-unreachable handling.

import type { Kysely } from "kysely";
import type { Database } from "@shared/schema.mssql";
import { resolveDbProvider, type DbProvider } from "./db/provider";
import { db as mssqlDb, withTx as mssqlWithTx, ping as mssqlPing } from "./db.mssql";
import { db as sqliteDb, withTx as sqliteWithTx, ping as sqlitePing } from "./db.sqlite";

/** Resolves (and caches) the active provider. Throws the refusing-to-guess
 *  error on ambiguous config — callers hitting this via a query get it
 *  routed through the DB-error handling like any connection failure. */
export function getDbProvider(): DbProvider {
  return resolveDbProvider();
}

function active(): Kysely<Database> {
  return getDbProvider() === "mssql" ? mssqlDb : sqliteDb;
}

export const db: Kysely<Database> = new Proxy({} as Kysely<Database>, {
  get(_t, prop) {
    // Same private-field-safe forwarding as the underlying clients (which
    // are themselves lazy proxies — their own handlers rebind to the real
    // Kysely instance, so this outer hop stays transparent).
    const real = active();
    const value = Reflect.get(real, prop, real);
    return typeof value === "function" ? value.bind(real) : value;
  },
});

export async function withTx<T>(
  fn: (trx: Kysely<Database>) => Promise<T>,
): Promise<T> {
  return getDbProvider() === "mssql" ? mssqlWithTx(fn) : sqliteWithTx(fn);
}

export async function ping(): Promise<void> {
  return getDbProvider() === "mssql" ? mssqlPing() : sqlitePing();
}

export type AppDatabase = typeof db;
