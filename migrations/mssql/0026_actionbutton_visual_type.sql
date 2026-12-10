-- Migration 0026 (Task #83): widen visual_mappings.powerbi_visual_type to
-- include 'actionButton'. Real Power BI button visuals use this internal
-- type; the V2 visual translator (PBIX_VISUALS_V2=on) emits them when
-- it translates Qlik buttons end-to-end (bookmark navigation, sheet
-- navigation, clear-selections). Down migration restricts back to the
-- prior allow-list. Existing rows are unaffected (we only widen).

ALTER TABLE [visual_mappings] DROP CONSTRAINT [visual_mappings_pbi_type_chk];
GO

ALTER TABLE [visual_mappings] ADD CONSTRAINT [visual_mappings_pbi_type_chk] CHECK ([powerbi_visual_type] IN
  ('clusteredBarChart','clusteredColumnChart','stackedBarChart','stackedColumnChart','lineChart','areaChart',
   'lineStackedColumnComboChart','pieChart','donutChart','scatterChart','treemap','matrix','table','card',
   'multiRowCard','gauge','textbox','slicer','shape','azureMap','filledMap','waterfallChart','boxWhisker',
   'ribbon','funnel','decompositionTree','keyInfluencers','customVisual','actionButton'));
GO
