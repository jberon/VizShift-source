-- Down migration for 0034 (Task #134 follow-up). Refuse to drop if any
-- visual_mappings row uses 'arcgisMap' — the operator must translate or
-- delete those rows first so the narrower constraint can re-apply.

IF EXISTS (SELECT 1 FROM [visual_mappings] WHERE [powerbi_visual_type] = 'arcgisMap')
BEGIN
  RAISERROR(N'Cannot down-migrate 0034: visual_mappings rows with powerbi_visual_type=arcgisMap exist. Translate or delete them first.', 16, 1);
  RETURN;
END;
GO

ALTER TABLE [visual_mappings] DROP CONSTRAINT [visual_mappings_pbi_type_chk];
GO

ALTER TABLE [visual_mappings] ADD CONSTRAINT [visual_mappings_pbi_type_chk] CHECK ([powerbi_visual_type] IN
  ('clusteredBarChart','clusteredColumnChart','stackedBarChart','stackedColumnChart','lineChart','areaChart',
   'lineStackedColumnComboChart','pieChart','donutChart','scatterChart','treemap','matrix','table','card',
   'multiRowCard','gauge','textbox','slicer','shape','azureMap','filledMap','waterfallChart','boxWhisker',
   'ribbon','funnel','decompositionTree','keyInfluencers','customVisual','actionButton','bookmarkNavigator'));
GO
