IF COL_LENGTH('user_tool_state', 'revision') IS NOT NULL
BEGIN
  ALTER TABLE [user_tool_state]
    DROP CONSTRAINT [user_tool_state_revision_df];
  ALTER TABLE [user_tool_state]
    DROP COLUMN [revision];
END
GO