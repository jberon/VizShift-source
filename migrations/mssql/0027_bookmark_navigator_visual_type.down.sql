-- Down migration for 0027 (Task #83 review). Removes 'bookmarkNavigator'
-- from the visual_mappings.powerbi_visual_type allow-list. Existing rows
-- carrying 'bookmarkNavigator' (V2-emitted multi-child container outputs)
-- MUST be migrated back to 'textbox' (the V1 placeholder type) BEFORE
-- this down migration runs, otherwise the new CHECK constraint will
-- reject them. This is the same pattern 0026's down migration uses for
-- 'actionButton'.

UPDATE [visual_mappings] SET [powerbi_visual_type] = 'textbox' WHERE [powerbi_visual_type] = 'bookmarkNavigator';
GO

ALTER TABLE [visual_mappings] DROP CONSTRAINT [visual_mappings_pbi_type_chk];
GO

ALTER TABLE [visual_mappings] ADD CONSTRAINT [visual_mappings_pbi_type_chk] CHECK ([powerbi_visual_type] IN
  ('clusteredBarChart','clusteredColumnChart','stackedBarChart','stackedColumnChart','lineChart','areaChart',
   'lineStackedColumnComboChart','pieChart','donutChart','scatterChart','treemap','matrix','table','card',
   'multiRowCard','gauge','textbox','slicer','shape','azureMap','filledMap','waterfallChart','boxWhisker',
   'ribbon','funnel','decompositionTree','keyInfluencers','customVisual','actionButton'));
GO
