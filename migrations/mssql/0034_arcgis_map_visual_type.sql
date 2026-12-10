-- Migration 0034 (Task #134 follow-up): widen visual_mappings.powerbi_visual_type
-- to include 'arcgisMap'. Task #134 added Qlik map → Power BI map translation;
-- this widens the allow-list so the Qlik map provider switch ('azure' vs
-- 'arcgis', detected from the Qlik object's `provider` / `mapProvider` props
-- or an "arcgis"/"esri" rawType marker) can persist `arcgisMap` rows alongside
-- the existing `azureMap` / `filledMap` choices. Down migration restricts back
-- to the 0027 allow-list.

ALTER TABLE [visual_mappings] DROP CONSTRAINT [visual_mappings_pbi_type_chk];
GO

ALTER TABLE [visual_mappings] ADD CONSTRAINT [visual_mappings_pbi_type_chk] CHECK ([powerbi_visual_type] IN
  ('clusteredBarChart','clusteredColumnChart','stackedBarChart','stackedColumnChart','lineChart','areaChart',
   'lineStackedColumnComboChart','pieChart','donutChart','scatterChart','treemap','matrix','table','card',
   'multiRowCard','gauge','textbox','slicer','shape','azureMap','filledMap','arcgisMap','waterfallChart','boxWhisker',
   'ribbon','funnel','decompositionTree','keyInfluencers','customVisual','actionButton','bookmarkNavigator'));
GO
