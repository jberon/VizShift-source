-- 0058 — Task #534: delete ownerless legacy chat conversations and make the
-- owner mandatory. MSSQL counterpart of sqlite/0011_chat_owner_required.sql —
-- both must stay in lock-step.
--
-- WHY: conversations created before ownership was enforced could carry a
-- NULL user_id. Since the strict owner compare (Task #246) a NULL-owner
-- conversation matches no user: invisible to every regular user, reachable
-- only through audited admin moderation — zombie rows that may hold old chat
-- content in a healthcare deployment. Decision (docs/changelog.md,
-- 2026-08-24): DELETE under the chat retention policy rather than resurface
-- them under an archive account. Operators who need a record run
-- `npx tsx scripts/report-ownerless-chats.ts` BEFORE `npm run db:push`.
--
-- The DELETE cascades by design: chat_messages, shared_conversations and
-- chat_wizards all reference chat_conversations with ON DELETE CASCADE, so
-- an ownerless conversation's content, share links and wizard state leave
-- with it.
--
-- The column stays declared NULL-able; the named CHECK carries the rule.
-- WITH CHECK validates existing rows, which is exactly why the DELETE must
-- run first — and why this migration is self-verifying: it cannot commit
-- while an ownerless row survives.
--
-- FORWARD-ONLY (MIGRATIONS_POLICY.md, approver on file): the row deletion
-- has no SQL inverse, so no `.down.sql` ships — a down file that only
-- dropped the CHECK would let `db:rollback` report success while the data
-- loss silently stood. Applying this on any non-fresh database requires
-- MIGRATION_FORWARD_ONLY_APPROVER (runner refuses otherwise and records
-- the approval on the audit chain); rollback hard-floors here, and restore
-- of deleted rows is from a pre-upgrade backup only.

DELETE FROM [chat_conversations] WHERE [user_id] IS NULL;
GO

IF NOT EXISTS (
  SELECT 1 FROM sys.check_constraints
  WHERE name = 'chat_conversations_owner_chk'
    AND parent_object_id = OBJECT_ID('chat_conversations')
)
BEGIN
  ALTER TABLE [chat_conversations] WITH CHECK
    ADD CONSTRAINT [chat_conversations_owner_chk] CHECK ([user_id] IS NOT NULL);
END
GO
