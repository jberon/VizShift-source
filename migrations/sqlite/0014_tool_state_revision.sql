-- Task #568 — optimistic CAS token for tool autosaves.
ALTER TABLE user_tool_state
  ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;