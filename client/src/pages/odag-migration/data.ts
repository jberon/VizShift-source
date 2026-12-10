import {
  Zap,
  RefreshCw,
  FileSpreadsheet,
  Layers,
  Code,
} from "lucide-react";
import type { OdagConfig, MigrationRecommendation } from "./types";

export const dataSourceTypes = [
  { value: "sql_server", label: "SQL Server" },
  { value: "oracle", label: "Oracle" },
  { value: "snowflake", label: "Snowflake" },
  { value: "azure_sql", label: "Azure SQL Database" },
  { value: "azure_synapse", label: "Azure Synapse Analytics" },
  { value: "databricks", label: "Databricks" },
  { value: "teradata", label: "Teradata" },
  { value: "sap_hana", label: "SAP HANA" },
  { value: "qvd", label: "QVD Files" },
];

export const useCases = [
  { value: "large_dataset_exploration", label: "Large Dataset Exploration" },
  { value: "detail_drill_through", label: "Detail Drill-Through" },
  { value: "export_large_data", label: "Large Data Export" },
  { value: "dynamic_report_generation", label: "Dynamic Report Generation" },
  { value: "ad_hoc_analysis", label: "Ad-Hoc Analysis" },
];

export const refreshFrequencies = [
  { value: "real_time", label: "Real-time" },
  { value: "hourly", label: "Hourly" },
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "on_demand", label: "On-Demand Only" },
];

export const recordCounts = [
  { value: "under_100k", label: "Under 100K records" },
  { value: "100k_1m", label: "100K - 1M records" },
  { value: "1m_10m", label: "1M - 10M records" },
  { value: "10m_100m", label: "10M - 100M records" },
  { value: "over_100m", label: "Over 100M records" },
];

export const sampleOdagConfigs: OdagConfig[] = [
  {
    id: "1",
    selectionAppName: "Sales Dashboard",
    templateAppName: "Sales Detail Template",
    dataSourceType: "sql_server",
    rowEstimationFormula: "Count(DISTINCT CustomerID) * 50",
    minRowThreshold: 1000,
    maxRowThreshold: 500000,
    primaryUseCase: "large_dataset_exploration",
    refreshFrequency: "daily",
    averageRecordCount: "1m_10m",
  },
  {
    id: "2",
    selectionAppName: "Patient Summary",
    templateAppName: "Patient Records Detail",
    dataSourceType: "oracle",
    rowEstimationFormula: "Count(PatientID) * 120",
    minRowThreshold: 100,
    maxRowThreshold: 100000,
    primaryUseCase: "detail_drill_through",
    refreshFrequency: "real_time",
    averageRecordCount: "100k_1m",
  },
  {
    id: "3",
    selectionAppName: "Financial Overview",
    templateAppName: "Transaction Export Template",
    dataSourceType: "azure_synapse",
    rowEstimationFormula: "Sum(TransactionCount)",
    minRowThreshold: 10000,
    maxRowThreshold: 10000000,
    primaryUseCase: "export_large_data",
    refreshFrequency: "hourly",
    averageRecordCount: "10m_100m",
  },
  {
    id: "4",
    selectionAppName: "Product Catalog",
    templateAppName: "Custom Report Generator",
    dataSourceType: "snowflake",
    rowEstimationFormula: "Count(ProductID) * Count(Region)",
    minRowThreshold: 500,
    maxRowThreshold: 250000,
    primaryUseCase: "dynamic_report_generation",
    refreshFrequency: "weekly",
    averageRecordCount: "100k_1m",
  },
];

export const powerBiPatterns = [
  {
    id: "directquery_agg",
    name: "DirectQuery + Aggregations",
    icon: Zap,
    color: "bg-blue-500",
    description: "Real-time data access with pre-aggregated summaries for performance",
    bestFor: ["Large Dataset Exploration", "Real-time Requirements"],
    features: [
      "Live data without refresh delays",
      "Aggregation tables for common queries",
      "Automatic aggregation detection",
      "Reduced source system load",
    ],
    limitations: [
      "Requires Premium/Fabric capacity for aggregations",
      "Some DAX functions not supported",
      "Query performance depends on source",
    ],
  },
  {
    id: "composite_model",
    name: "Composite Models",
    icon: Layers,
    color: "bg-purple-500",
    description: "Mix of Import and DirectQuery for optimal balance of performance and freshness",
    bestFor: ["Mixed Workloads", "Flexible Analysis"],
    features: [
      "Import frequently accessed data",
      "DirectQuery for large/real-time tables",
      "Dual storage mode option",
      "Flexible refresh strategies",
    ],
    limitations: [
      "Complex relationship management",
      "Careful planning required",
      "Mixed performance characteristics",
    ],
  },
  {
    id: "paginated_reports",
    name: "Paginated Reports",
    icon: FileSpreadsheet,
    color: "bg-green-500",
    description: "Pixel-perfect reports designed for printing and large data exports",
    bestFor: ["Large Data Export", "Operational Reports"],
    features: [
      "Export millions of rows",
      "Pixel-perfect formatting",
      "Parameterized queries",
      "Scheduled delivery",
    ],
    limitations: [
      "Separate authoring tool (Report Builder)",
      "Less interactive than Power BI reports",
      "Different skill set required",
    ],
  },
  {
    id: "dataflows_incremental",
    name: "Dataflows + Incremental Refresh",
    icon: RefreshCw,
    color: "bg-orange-500",
    description: "Centralized data prep with efficient refresh for large datasets",
    bestFor: ["Large Dataset Management", "Data Reuse"],
    features: [
      "Centralized data preparation",
      "Incremental data refresh",
      "Shared across multiple reports",
      "Computed entities for efficiency",
    ],
    limitations: [
      "Requires Premium/PPU capacity",
      "Additional refresh orchestration",
      "Not real-time data",
    ],
  },
  {
    id: "pbi_embedded_api",
    name: "Power BI Embedded + REST API",
    icon: Code,
    color: "bg-pink-500",
    description: "Programmatic report generation for dynamic use cases",
    bestFor: ["Dynamic Report Generation", "Custom Applications"],
    features: [
      "Create reports programmatically",
      "Dynamic dataset creation",
      "Embed in custom applications",
      "Full automation capability",
    ],
    limitations: [
      "Requires development resources",
      "API rate limits apply",
      "Complex implementation",
    ],
  },
];

export const migrationStrategies = [
  {
    odagUseCase: "Large Dataset Exploration",
    primaryPattern: "DirectQuery + Aggregations",
    description: "Replace ODAG selection-based filtering with DirectQuery live connections. Use aggregation tables to handle summary views that users navigate before drilling.",
    steps: [
      "Analyze current selection patterns and identify common aggregation levels",
      "Create aggregation tables in the source or Power BI",
      "Configure DirectQuery connections to detail tables",
      "Build drill-through pages for detail access",
      "Implement row-level security if needed",
    ],
  },
  {
    odagUseCase: "Detail Drill-Through",
    primaryPattern: "Drill-Through Pages + DirectQuery",
    description: "Use Power BI native drill-through functionality with DirectQuery for real-time detail access based on user selections.",
    steps: [
      "Map ODAG template fields to Power BI report pages",
      "Configure DirectQuery for detail tables",
      "Create drill-through pages with proper field mappings",
      "Implement visual-level filters for context passing",
      "Add back button and navigation elements",
    ],
  },
  {
    odagUseCase: "Large Data Export",
    primaryPattern: "Paginated Reports",
    description: "Replace ODAG data export with Power BI Paginated Reports, which are designed for exporting large datasets in formatted layouts.",
    steps: [
      "Recreate ODAG template layout in Report Builder",
      "Configure parameterized queries matching ODAG filters",
      "Set up data sources with appropriate credentials",
      "Configure export formats (Excel, PDF, CSV)",
      "Implement scheduled delivery or on-demand access",
    ],
  },
  {
    odagUseCase: "Dynamic Report Generation",
    primaryPattern: "Power BI Embedded + REST API",
    description: "Use Power BI REST APIs and Embedded capabilities to programmatically generate reports based on user selections.",
    steps: [
      "Design report templates in Power BI Desktop",
      "Implement API-based dataset parameter updates",
      "Configure Power BI Embedded capacity",
      "Build custom application for report triggering",
      "Implement report caching and lifecycle management",
    ],
  },
];

export const effortColors: Record<string, string> = {
  "Low": "bg-green-500",
  "Medium": "bg-yellow-500",
  "High": "bg-orange-500",
  "Very High": "bg-red-500",
};

export function generateMigrationRecommendation(config: OdagConfig): MigrationRecommendation {
  let primaryStrategy = "";
  let secondaryStrategies: string[] = [];
  let effortEstimate: "Low" | "Medium" | "High" | "Very High" = "Medium";
  let effortDays = 5;
  let considerations: string[] = [];
  let implementationSteps: string[] = [];

  const isLargeData = config.averageRecordCount === "10m_100m" || config.averageRecordCount === "over_100m";
  const isRealTime = config.refreshFrequency === "real_time";
  const isExportUseCase = config.primaryUseCase === "export_large_data";
  const isDynamicGeneration = config.primaryUseCase === "dynamic_report_generation";

  if (config.primaryUseCase === "large_dataset_exploration") {
    primaryStrategy = "DirectQuery + Aggregations";
    secondaryStrategies = ["Composite Models", "Dataflows + Incremental Refresh"];
    effortEstimate = isLargeData ? "High" : "Medium";
    effortDays = isLargeData ? 15 : 8;
    considerations = [
      "Ensure source database can handle DirectQuery load",
      "Design aggregation tables for common selection patterns",
      "Plan for query folding optimization",
      isLargeData ? "Consider partitioning large tables at source" : "Monitor query performance post-migration",
    ];
    implementationSteps = [
      "Analyze ODAG selection patterns from usage logs",
      "Create aggregation tables matching common filter combinations",
      "Configure DirectQuery connections",
      "Build summary dashboards with drill-through to detail",
      "Implement row-level security matching Qlik Section Access",
      "Performance test with expected concurrent users",
    ];
  } else if (config.primaryUseCase === "detail_drill_through") {
    primaryStrategy = "Drill-Through Pages + DirectQuery";
    secondaryStrategies = ["Composite Models"];
    effortEstimate = isRealTime ? "Medium" : "Low";
    effortDays = isRealTime ? 6 : 4;
    considerations = [
      "Map ODAG template fields to drill-through target fields",
      "Ensure source supports real-time querying",
      "Plan gateway configuration for on-premises sources",
      "Consider caching for frequently accessed details",
    ];
    implementationSteps = [
      "Document ODAG template structure and fields",
      "Create master report with selection interface",
      "Configure DirectQuery to detail data source",
      "Build drill-through detail pages",
      "Test filter context passing between pages",
      "Validate data matches ODAG output",
    ];
  } else if (isExportUseCase) {
    primaryStrategy = "Paginated Reports";
    secondaryStrategies = ["Power BI Dataflows", "Azure Data Factory + Export"];
    effortEstimate = isLargeData ? "High" : "Medium";
    effortDays = isLargeData ? 12 : 7;
    considerations = [
      "Paginated Reports have different authoring experience",
      "Large exports may require scheduled jobs rather than interactive",
      "Consider data freshness requirements for export timing",
      "Plan for export format compatibility (Excel, CSV, PDF)",
    ];
    implementationSteps = [
      "Install Report Builder on developer machines",
      "Recreate ODAG template layout in Report Builder",
      "Configure parameterized data sources",
      "Set up export schedules matching business requirements",
      "Train users on new report access patterns",
      "Implement monitoring for export job success",
    ];
  } else if (isDynamicGeneration) {
    primaryStrategy = "Power BI Embedded + REST API";
    secondaryStrategies = ["Paginated Reports with Parameters", "Dataflows"];
    effortEstimate = "Very High";
    effortDays = 20;
    considerations = [
      "Requires development team with API experience",
      "Plan for Power BI Embedded capacity sizing",
      "Consider API rate limits and throttling",
      "Implement proper authentication and authorization",
    ];
    implementationSteps = [
      "Design report templates in Power BI Desktop",
      "Set up Power BI Embedded environment",
      "Develop API integration layer",
      "Implement dynamic dataset parameter updates",
      "Build report lifecycle management",
      "Create user interface for report triggering",
      "Test end-to-end generation workflow",
    ];
  } else {
    primaryStrategy = "Composite Models";
    secondaryStrategies = ["DirectQuery", "Dataflows"];
    effortEstimate = "Medium";
    effortDays = 6;
    considerations = [
      "Evaluate which tables need real-time vs cached data",
      "Plan storage mode for each table",
      "Consider memory requirements for imported data",
    ];
    implementationSteps = [
      "Categorize tables by update frequency",
      "Configure Import mode for dimensions and small tables",
      "Configure DirectQuery for large fact tables",
      "Test relationship behavior across storage modes",
      "Validate query performance",
    ];
  }

  if (config.dataSourceType === "qvd") {
    considerations.push("QVD files must be migrated to a supported data source first");
    effortDays += 5;
    if (effortEstimate === "Low") effortEstimate = "Medium";
    else if (effortEstimate === "Medium") effortEstimate = "High";
  }

  return {
    odagConfig: config,
    recommendedPattern: primaryStrategy,
    primaryStrategy,
    secondaryStrategies,
    effortEstimate,
    effortDays,
    considerations,
    implementationSteps,
  };
}
