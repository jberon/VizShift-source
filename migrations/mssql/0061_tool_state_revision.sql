-- Task #568 — optimistic CAS token for tool autosaves.
IF COL_LENGTH('user_tool_state', 'revision') IS NULL
BEGIN
  ALTER TABLE [user_tool_state]
    ADD [revision] BIGINT NOT NULL
      CONSTRAINT [user_tool_state_revision_df] DEFAULT 0;
END
GO