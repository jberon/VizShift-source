-- Down for 0026. Refuses to run if any rows already use 'actionButton'
-- so a careless rollback can't orphan visual_mappings rows that the chk
-- would then reject on next INSERT.

IF EXISTS (SELECT 1 FROM [visual_mappings] WHERE [powerbi_visual_type] = 'actionButton')
BEGIN
  RAISERROR(N'Cannot down-migrate 0026: visual_mappings rows with powerbi_visual_type=actionButton exist. Translate or delete them first.', 16, 1);
  RETURN;
END;
GO

ALTER TABLE [visual_mappings] DROP CONSTRAINT [visual_mappings_pbi_type_chk];
GO

ALTER TABLE [visual_mappings] ADD CONSTRAINT [visual_mappings_pbi_type_chk] CHECK ([powerbi_visual_type] IN
  ('clusteredBarChart','clusteredColumnChart','stackedBarChart','stackedColumnChart','lineChart','areaChart',
   'lineStackedColumnComboChart','pieChart','donutChart','scatterChart','treemap','matrix','table','card',
   'multiRowCard','gauge','textbox','slicer','shape','azureMap','filledMap','waterfallChart','boxWhisker',
   'ribbon','funnel','decompositionTree','keyInfluencers','customVisual'));
GO
