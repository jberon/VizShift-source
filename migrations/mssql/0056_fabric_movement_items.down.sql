-- 0056 down: drop the movement-state table. Live-mode state (Copy job
-- item ids, binding read-back results, last-run evidence) is lost; the
-- audit chain retains the durable movement history, and the Fabric items
-- themselves are customer-owned and unaffected.
IF OBJECT_ID('fabric_movement_items', 'U') IS NOT NULL
BEGIN
  DROP TABLE [fabric_movement_items];
END
GO
