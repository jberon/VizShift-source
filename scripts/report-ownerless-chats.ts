#!/usr/bin/env tsx
/**
 * Task #534 — one-time report of ownerless (NULL user_id) chat conversations.
 *
 * Conversations created before ownership was enforced can carry a NULL
 * owner. Since the strict owner compare (Task #246) those rows match no
 * user: invisible to every regular user, reachable only through audited
 * admin moderation. Migration sqlite/0011 + mssql/0058 DELETEs them under
 * the chat retention decision (docs/changelog.md, 2026-08-24) and blocks
 * new ones — so run THIS report first if you need a record:
 *
 *   * sqlite (default provider): run BEFORE booting the upgraded version —
 *     sqlite migrations auto-apply at boot. This script only reads; it
 *     never applies migrations.
 *   * mssql (DB_PROVIDER=mssql): run BEFORE `npm run db:push`.
 *   * A full copy, if retention requires one, is `npm run db:backup`
 *     (sqlite) / your SQL Server backup routine — not this report.
 *
 * Prints count + ids + created dates (+ per-row message counts). It NEVER
 * prints titles or message content — in a healthcare deployment those may
 * brush against PHI; ids and dates are enough to identify the rows.
 *
 * Usage:
 *   npx tsx scripts/report-ownerless-chats.ts [--json]
 *
 * Exit codes: 0 report printed (even when 0 rows), 1 failure.
 */
import "../server/loadEnv"; // FIRST — standalone script must see .env before any env-reading import
import { sql } from "kysely";
import { db, getDbProvider } from "../server/db";

function fmtDate(v: unknown): string {
  if (v instanceof Date) return v.toISOString();
  return String(v ?? "");
}

async function main(): Promise<void> {
  const asJson = process.argv.includes("--json");
  const provider = getDbProvider();

  const totalRow = await db
    .selectFrom("chat_conversations")
    .select(sql<number>`count(*)`.as("n"))
    .executeTakeFirstOrThrow();

  const ownerless = await db
    .selectFrom("chat_conversations")
    .select(["id", "created_at", "message_count", "is_active"])
    .where("user_id", "is", null)
    .orderBy("created_at", "asc")
    .execute();

  // True stored-message tally under ownerless conversations — the
  // denormalized per-row message_count can drift on very old rows.
  const msgRow = await db
    .selectFrom("chat_messages")
    .innerJoin(
      "chat_conversations",
      "chat_conversations.id",
      "chat_messages.conversation_id",
    )
    .select(sql<number>`count(*)`.as("n"))
    .where("chat_conversations.user_id", "is", null)
    .executeTakeFirstOrThrow();

  const report = {
    generatedAt: new Date().toISOString(),
    provider,
    totalConversations: Number(totalRow.n),
    ownerlessConversations: ownerless.length,
    ownerlessMessageRows: Number(msgRow.n),
    rows: ownerless.map((r) => ({
      id: r.id,
      createdAt: fmtDate(r.created_at),
      messageCount: Number(r.message_count),
      isActive: Number(r.is_active),
    })),
  };

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`[report-ownerless-chats] provider=${provider} generated=${report.generatedAt}`);
    console.log(
      `Ownerless (NULL user_id) chat conversations: ${report.ownerlessConversations} of ${report.totalConversations} total`,
    );
    for (const r of report.rows) {
      console.log(
        `  id=${r.id}  created=${r.createdAt}  messages=${r.messageCount}  active=${r.isActive}`,
      );
    }
    console.log(`Stored message rows under ownerless conversations: ${report.ownerlessMessageRows}`);
    if (report.ownerlessConversations > 0) {
      console.log("");
      console.log(
        "These rows are invisible to every regular user and will be DELETED (with",
      );
      console.log(
        "their messages, share links and wizard state) by migration sqlite/0011 /",
      );
      console.log(
        "mssql/0058 on the next boot (sqlite) or db:push (mssql). Keep this output",
      );
      console.log(
        "— and a database backup if retention requires a full copy — before upgrading.",
      );
    }
  }
  process.exit(0);
}

main().catch((err) => {
  console.error("[report-ownerless-chats] failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
