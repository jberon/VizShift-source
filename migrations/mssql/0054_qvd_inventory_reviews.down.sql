-- Down for 0054 — Task #449 confirmed QVD inventories.
IF OBJECT_ID('qvd_inventory_reviews', 'U') IS NOT NULL
BEGIN
  DROP TABLE [qvd_inventory_reviews];
END
GO
