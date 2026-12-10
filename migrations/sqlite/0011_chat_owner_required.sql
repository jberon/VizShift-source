-- 0011 — Task #534: delete ownerless legacy chat conversations and make the
-- owner mandatory. SQLite counterpart of mssql/0058_chat_owner_required.sql —
-- both must stay in lock-step.
--
-- WHY: conversations created before ownership was enforced could carry a
-- NULL user_id. Since the strict owner compare (Task #246) a NULL-owner
-- conversation matches no user: invisible to every regular user, reachable
-- only through audited admin moderation — zombie rows that may hold old chat
-- content in a healthcare deployment. Decision (docs/changelog.md,
-- 2026-08-24): DELETE under the chat retention policy rather than resurface
-- them under an archive account. Operators who need a record run
-- `npx tsx scripts/report-ownerless-chats.ts` BEFORE upgrading (sqlite
-- auto-migrates at boot, so the report must precede the first new-version
-- boot; `npm run db:backup` preserves a full copy).
--
-- FORWARD-ONLY (MIGRATIONS_POLICY.md, approver on file): the deletion has
-- no inverse, so on any non-fresh database the boot auto-migrate path (and
-- the CLI) refuses to apply this file until MIGRATION_FORWARD_ONLY_APPROVER
-- is set — an upgrade that deletes data does not happen silently at boot.
-- Fresh installs (empty ledger, no application tables) are exempt as usual.
--
-- The DELETE cascades by design: chat_messages, shared_conversations and
-- chat_wizards all reference chat_conversations with ON DELETE CASCADE, so
-- an ownerless conversation's content, share links and wizard state leave
-- with it. The runner applies this file in ONE transaction with
-- foreign_keys=ON.
--
-- GUARD SHAPE: SQLite cannot ADD a CHECK constraint to an existing table —
-- that needs a full rebuild (create-new → copy → drop-old → rename), and
-- dropping chat_conversations with foreign_keys=ON implicitly DELETEs its
-- rows first, cascading into THREE child tables (the 0008 snapshot/restore
-- trap, times three). A pair of BEFORE INSERT / BEFORE UPDATE triggers
-- enforces the same predicate with none of that risk; the mssql twin uses a
-- real CHECK constraint. The storage layer (`createChatConversation`)
-- asserts the same rule so callers get a clear error before the driver does.

DELETE FROM chat_conversations WHERE user_id IS NULL;

CREATE TRIGGER chat_conversations_owner_required_ins
BEFORE INSERT ON chat_conversations
WHEN NEW.user_id IS NULL
BEGIN
  SELECT RAISE(ABORT, 'chat_conversations.user_id is required: an ownerless conversation would be invisible to every user (Task #534)');
END;

-- `updateChatConversation` already refuses ownership changes (Task #246);
-- this catches any future raw-SQL path that tries to NULL an owner out.
CREATE TRIGGER chat_conversations_owner_required_upd
BEFORE UPDATE OF user_id ON chat_conversations
WHEN NEW.user_id IS NULL
BEGIN
  SELECT RAISE(ABORT, 'chat_conversations.user_id is required: an ownerless conversation would be invisible to every user (Task #534)');
END;
