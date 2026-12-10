-- Rollback for 0042_user_tool_state.sql
IF EXISTS (SELECT 1 FROM sys.tables WHERE name = 'user_tool_state')
BEGIN
  DROP TABLE [user_tool_state];
END
GO
