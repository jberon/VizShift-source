-- Migration 0027 (Task #83 review): widen visual_mappings.powerbi_visual_type
-- to include 'bookmarkNavigator'. The V2 visual translator
-- (PBIX_VISUALS_V2=on) emits this type when it expands a multi-child Qlik
-- container as a Power BI tab pattern: a bookmarkNavigator visual placed
-- where the container was, plus the children spliced at the same position
-- with one bookmark per tab. Down migration restricts back to the prior
-- allow-list. Existing rows are unaffected (we only widen).

ALTER TABLE [visual_mappings] DROP CONSTRAINT [visual_mappings_pbi_type_chk];
GO

ALTER TABLE [visual_mappings] ADD CONSTRAINT [visual_mappings_pbi_type_chk] CHECK ([powerbi_visual_type] IN
  ('clusteredBarChart','clusteredColumnChart','stackedBarChart','stackedColumnChart','lineChart','areaChart',
   'lineStackedColumnComboChart','pieChart','donutChart','scatterChart','treemap','matrix','table','card',
   'multiRowCard','gauge','textbox','slicer','shape','azureMap','filledMap','waterfallChart','boxWhisker',
   'ribbon','funnel','decompositionTree','keyInfluencers','customVisual','actionButton','bookmarkNavigator'));
GO
