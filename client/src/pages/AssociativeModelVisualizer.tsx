import { useState, useMemo } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { HelpTooltip } from "@/components/HelpTooltip";
import { useDemoMode } from "@/contexts/DemoModeContext";
import {
  Database,
  Table2,
  Link2,
  AlertTriangle,
  CheckCircle2,
  Download,
  Upload,
  RefreshCw,
  ArrowRight,
  ArrowLeftRight,
  Layers,
  Star,
  Calendar,
  MapPin,
  FileText,
  Network,
  GitBranch,
  Zap,
  Info,
  CircleDot,
  Box,
  Lightbulb,
  Key,
  Hash,
  Plus,
  X,
  Eye,
  ChevronRight,
  Sparkles,
} from "lucide-react";

interface TableDefinition {
  id: string;
  name: string;
  fields: FieldDefinition[];
  type?: "fact" | "dimension" | "bridge" | "unknown";
  recordCount?: number;
}

interface FieldDefinition {
  name: string;
  dataType: string;
  isKey?: boolean;
  isPrimaryKey?: boolean;
  isForeignKey?: boolean;
  referencesTable?: string;
}

interface Association {
  id: string;
  table1: string;
  table2: string;
  keyField: string;
  type: "automatic" | "explicit" | "synthetic";
  cardinality: "one-to-one" | "one-to-many" | "many-to-many";
}

interface Warning {
  id: string;
  type: "circular" | "synthetic" | "many-to-many" | "snowflake" | "missing-date";
  severity: "high" | "medium" | "low";
  tables: string[];
  message: string;
  recommendation: string;
}

interface Recommendation {
  id: string;
  type: "fact" | "dimension" | "bridge" | "calendar" | "geo" | "flatten";
  tableName: string;
  description: string;
  action: string;
}

const sampleTables: TableDefinition[] = [
  {
    id: "orders",
    name: "Orders",
    type: "fact",
    recordCount: 1500000,
    fields: [
      { name: "OrderID", dataType: "integer", isPrimaryKey: true },
      { name: "OrderDate", dataType: "date", isKey: true },
      { name: "CustomerID", dataType: "integer", isKey: true, isForeignKey: true, referencesTable: "Customers" },
      { name: "ProductID", dataType: "integer", isKey: true, isForeignKey: true, referencesTable: "Products" },
      { name: "EmployeeID", dataType: "integer", isKey: true, isForeignKey: true, referencesTable: "Employees" },
      { name: "Quantity", dataType: "integer" },
      { name: "UnitPrice", dataType: "decimal" },
      { name: "Discount", dataType: "decimal" },
    ],
  },
  {
    id: "customers",
    name: "Customers",
    type: "dimension",
    recordCount: 25000,
    fields: [
      { name: "CustomerID", dataType: "integer", isPrimaryKey: true },
      { name: "CustomerName", dataType: "string" },
      { name: "ContactName", dataType: "string" },
      { name: "City", dataType: "string", isKey: true },
      { name: "Country", dataType: "string", isKey: true },
      { name: "Region", dataType: "string" },
    ],
  },
  {
    id: "products",
    name: "Products",
    type: "dimension",
    recordCount: 500,
    fields: [
      { name: "ProductID", dataType: "integer", isPrimaryKey: true },
      { name: "ProductName", dataType: "string" },
      { name: "CategoryID", dataType: "integer", isKey: true, isForeignKey: true, referencesTable: "Categories" },
      { name: "SupplierID", dataType: "integer", isKey: true, isForeignKey: true, referencesTable: "Suppliers" },
      { name: "UnitPrice", dataType: "decimal" },
      { name: "UnitsInStock", dataType: "integer" },
    ],
  },
  {
    id: "categories",
    name: "Categories",
    type: "dimension",
    recordCount: 8,
    fields: [
      { name: "CategoryID", dataType: "integer", isPrimaryKey: true },
      { name: "CategoryName", dataType: "string" },
      { name: "Description", dataType: "string" },
    ],
  },
  {
    id: "suppliers",
    name: "Suppliers",
    type: "dimension",
    recordCount: 150,
    fields: [
      { name: "SupplierID", dataType: "integer", isPrimaryKey: true },
      { name: "SupplierName", dataType: "string" },
      { name: "City", dataType: "string", isKey: true },
      { name: "Country", dataType: "string", isKey: true },
      { name: "Region", dataType: "string" },
    ],
  },
  {
    id: "employees",
    name: "Employees",
    type: "dimension",
    recordCount: 50,
    fields: [
      { name: "EmployeeID", dataType: "integer", isPrimaryKey: true },
      { name: "EmployeeName", dataType: "string" },
      { name: "Title", dataType: "string" },
      { name: "ReportsTo", dataType: "integer", isKey: true, isForeignKey: true, referencesTable: "Employees" },
      { name: "HireDate", dataType: "date" },
      { name: "City", dataType: "string", isKey: true },
      { name: "Country", dataType: "string", isKey: true },
    ],
  },
  {
    id: "promotions",
    name: "Promotions",
    type: "bridge",
    recordCount: 1000,
    fields: [
      { name: "PromotionID", dataType: "integer", isPrimaryKey: true },
      { name: "ProductID", dataType: "integer", isKey: true, isForeignKey: true, referencesTable: "Products" },
      { name: "CustomerID", dataType: "integer", isKey: true, isForeignKey: true, referencesTable: "Customers" },
      { name: "StartDate", dataType: "date" },
      { name: "EndDate", dataType: "date" },
      { name: "DiscountPercent", dataType: "decimal" },
    ],
  },
];

const sampleAssociations: Association[] = [
  { id: "a1", table1: "Orders", table2: "Customers", keyField: "CustomerID", type: "explicit", cardinality: "many-to-many" },
  { id: "a2", table1: "Orders", table2: "Products", keyField: "ProductID", type: "explicit", cardinality: "many-to-many" },
  { id: "a3", table1: "Orders", table2: "Employees", keyField: "EmployeeID", type: "explicit", cardinality: "many-to-many" },
  { id: "a4", table1: "Products", table2: "Categories", keyField: "CategoryID", type: "explicit", cardinality: "one-to-many" },
  { id: "a5", table1: "Products", table2: "Suppliers", keyField: "SupplierID", type: "explicit", cardinality: "one-to-many" },
  { id: "a6", table1: "Customers", table2: "Suppliers", keyField: "City", type: "automatic", cardinality: "many-to-many" },
  { id: "a7", table1: "Customers", table2: "Employees", keyField: "City", type: "automatic", cardinality: "many-to-many" },
  { id: "a8", table1: "Suppliers", table2: "Employees", keyField: "Country", type: "automatic", cardinality: "many-to-many" },
  { id: "a9", table1: "Employees", table2: "Employees", keyField: "ReportsTo", type: "explicit", cardinality: "one-to-many" },
  { id: "a10", table1: "Promotions", table2: "Products", keyField: "ProductID", type: "explicit", cardinality: "many-to-many" },
  { id: "a11", table1: "Promotions", table2: "Customers", keyField: "CustomerID", type: "explicit", cardinality: "many-to-many" },
];

const sampleWarnings: Warning[] = [
  {
    id: "w1",
    type: "synthetic",
    severity: "high",
    tables: ["Customers", "Suppliers", "Employees"],
    message: "Synthetic key detected on City + Country fields across 3 tables",
    recommendation: "Create a Geography dimension table and link tables through a surrogate key",
  },
  {
    id: "w2",
    type: "circular",
    severity: "high",
    tables: ["Customers", "Suppliers", "Employees"],
    message: "Circular reference detected through City and Country fields",
    recommendation: "Break the circle by using link tables or renaming fields to be unique per context",
  },
  {
    id: "w3",
    type: "many-to-many",
    severity: "medium",
    tables: ["Promotions", "Products", "Customers"],
    message: "Many-to-many relationship creates ambiguous filter context",
    recommendation: "Create a bridge table or use bidirectional filtering with caution",
  },
  {
    id: "w4",
    type: "missing-date",
    severity: "medium",
    tables: ["Orders"],
    message: "OrderDate field would benefit from a dedicated Date dimension",
    recommendation: "Create a Calendar/Date dimension table for time intelligence",
  },
  {
    id: "w5",
    type: "snowflake",
    severity: "low",
    tables: ["Products", "Categories", "Suppliers"],
    message: "Snowflake schema detected: Products -> Categories, Products -> Suppliers",
    recommendation: "Consider flattening into Products dimension for simpler star schema",
  },
];

const sampleRecommendations: Recommendation[] = [
  {
    id: "r1",
    type: "fact",
    tableName: "Orders",
    description: "Large transactional table with multiple foreign keys",
    action: "Designate as primary fact table. Ensure all dimension keys are properly connected.",
  },
  {
    id: "r2",
    type: "dimension",
    tableName: "Customers",
    description: "Master data table with descriptive attributes",
    action: "Keep as dimension. Remove automatic associations on City/Country.",
  },
  {
    id: "r3",
    type: "dimension",
    tableName: "Products",
    description: "Product master data with category/supplier snowflake",
    action: "Flatten Categories and Suppliers into Products dimension or maintain as separate dims.",
  },
  {
    id: "r4",
    type: "bridge",
    tableName: "Promotions",
    description: "Junction table connecting Products and Customers",
    action: "Model as bridge table with proper bidirectional filtering configuration.",
  },
  {
    id: "r5",
    type: "calendar",
    tableName: "Date",
    description: "Missing date dimension for time intelligence",
    action: "Create Date dimension table with fiscal periods, week numbers, and holiday flags.",
  },
  {
    id: "r6",
    type: "geo",
    tableName: "Geography",
    description: "City, Country, Region fields scattered across tables",
    action: "Create Geography dimension and use GeoKey surrogate key to prevent synthetic keys.",
  },
  {
    id: "r7",
    type: "flatten",
    tableName: "Categories",
    description: "Small lookup table (8 records)",
    action: "Consider flattening into Products table to simplify model and improve query performance.",
  },
];

const tableTypeColors = {
  fact: { bg: "bg-blue-100 dark:bg-blue-900/30", border: "border-blue-400", text: "text-blue-700 dark:text-blue-300", icon: Star },
  dimension: { bg: "bg-green-100 dark:bg-green-900/30", border: "border-green-400", text: "text-green-700 dark:text-green-300", icon: Table2 },
  bridge: { bg: "bg-purple-100 dark:bg-purple-900/30", border: "border-purple-400", text: "text-purple-700 dark:text-purple-300", icon: GitBranch },
  unknown: { bg: "bg-gray-100 dark:bg-gray-900/30", border: "border-gray-400", text: "text-gray-700 dark:text-gray-300", icon: Box },
};

const associationTypeColors = {
  automatic: "stroke-orange-500",
  explicit: "stroke-blue-500",
  synthetic: "stroke-red-500",
};

const severityColors = {
  high: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300 border-red-300",
  medium: "bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-300 border-yellow-300",
  low: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 border-blue-300",
};

export default function AssociativeModelVisualizer() {
  const { isDemoMode } = useDemoMode();
  const [viewMode, setViewMode] = useState<"side-by-side" | "qlik" | "powerbi">("side-by-side");
  const [selectedTable, setSelectedTable] = useState<TableDefinition | null>(null);
  const [showAutomaticLinks, setShowAutomaticLinks] = useState(true);
  const [showSyntheticKeys, setShowSyntheticKeys] = useState(true);
  const [schemaInput, setSchemaInput] = useState("");
  const [activeTab, setActiveTab] = useState("visualization");

  const tables = isDemoMode ? sampleTables : [];
  const associations = isDemoMode ? sampleAssociations : [];
  const warnings = isDemoMode ? sampleWarnings : [];
  const recommendations = isDemoMode ? sampleRecommendations : [];

  const filteredAssociations = useMemo(() => {
    let filtered = associations;
    if (!showAutomaticLinks) {
      filtered = filtered.filter((a) => a.type !== "automatic");
    }
    if (!showSyntheticKeys) {
      filtered = filtered.filter((a) => a.type !== "synthetic");
    }
    return filtered;
  }, [associations, showAutomaticLinks, showSyntheticKeys]);

  const stats = useMemo(() => ({
    tables: tables.length,
    facts: tables.filter((t) => t.type === "fact").length,
    dimensions: tables.filter((t) => t.type === "dimension").length,
    bridges: tables.filter((t) => t.type === "bridge").length,
    associations: associations.length,
    automaticLinks: associations.filter((a) => a.type === "automatic").length,
    syntheticKeys: warnings.filter((w) => w.type === "synthetic").length,
    circularRefs: warnings.filter((w) => w.type === "circular").length,
    highSeverity: warnings.filter((w) => w.severity === "high").length,
  }), [tables, associations, warnings]);

  const handleExportSchema = () => {
    const schema = {
      tables: tables.map((t) => ({
        name: t.name,
        type: t.type,
        fields: t.fields,
        recordCount: t.recordCount,
      })),
      associations: associations.map((a) => ({
        from: a.table1,
        to: a.table2,
        key: a.keyField,
        type: a.type,
        cardinality: a.cardinality,
      })),
      warnings: warnings.map((w) => ({
        type: w.type,
        severity: w.severity,
        tables: w.tables,
        message: w.message,
      })),
      recommendations: recommendations.map((r) => ({
        type: r.type,
        table: r.tableName,
        action: r.action,
      })),
    };
    const blob = new Blob([JSON.stringify(schema, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `schema-definition-${new Date().toISOString().split("T")[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const getTablePosition = (tableId: string, modelType: "qlik" | "powerbi", index: number) => {
    const table = tables.find((t) => t.id === tableId);
    if (!table) return { x: 0, y: 0 };

    if (modelType === "qlik") {
      const cols = 3;
      const spacing = { x: 200, y: 140 };
      const col = index % cols;
      const row = Math.floor(index / cols);
      return { x: 50 + col * spacing.x, y: 50 + row * spacing.y };
    } else {
      const factIndex = tables.findIndex((t) => t.type === "fact");
      const factTable = tables.find((t) => t.type === "fact");
      
      if (table.type === "fact") {
        return { x: 250, y: 200 };
      } else if (table.type === "dimension") {
        const dimTables = tables.filter((t) => t.type === "dimension");
        const dimIndex = dimTables.findIndex((t) => t.id === tableId);
        const angle = (dimIndex / dimTables.length) * Math.PI * 2 - Math.PI / 2;
        const radius = 180;
        return {
          x: 250 + Math.cos(angle) * radius,
          y: 200 + Math.sin(angle) * radius,
        };
      } else {
        const bridgeTables = tables.filter((t) => t.type === "bridge");
        const bridgeIndex = bridgeTables.findIndex((t) => t.id === tableId);
        return { x: 450, y: 100 + bridgeIndex * 100 };
      }
    }
  };

  const renderTableNode = (table: TableDefinition, x: number, y: number, modelType: "qlik" | "powerbi") => {
    const colors = tableTypeColors[table.type || "unknown"];
    const Icon = colors.icon;
    const isSelected = selectedTable?.id === table.id;
    const relatedWarnings = warnings.filter((w) => w.tables.includes(table.name));
    const hasHighSeverity = relatedWarnings.some((w) => w.severity === "high");

    return (
      <g
        key={`${modelType}-${table.id}`}
        transform={`translate(${x}, ${y})`}
        onClick={() => setSelectedTable(isSelected ? null : table)}
        className="cursor-pointer"
        data-testid={`node-${modelType}-${table.id}`}
      >
        <rect
          x="-70"
          y="-35"
          width="140"
          height="70"
          rx="8"
          className={`${isSelected ? "stroke-primary stroke-2" : ""} ${colors.border} fill-background`}
          strokeWidth={isSelected ? 2 : 1}
          stroke="currentColor"
        />
        <rect
          x="-70"
          y="-35"
          width="140"
          height="70"
          rx="8"
          className={`${colors.bg} opacity-50`}
          fill="currentColor"
        />
        {hasHighSeverity && (
          <circle cx="60" cy="-25" r="8" className="fill-red-500" />
        )}
        <foreignObject x="-60" y="-30" width="120" height="60">
          <div className="flex flex-col items-center justify-center h-full">
            <div className="flex items-center gap-1">
              <Icon className={`h-4 w-4 ${colors.text}`} />
              <span className="text-sm font-medium truncate max-w-[80px]">{table.name}</span>
            </div>
            <Badge variant="outline" className={`text-xs mt-1 ${colors.text}`}>
              {table.type}
            </Badge>
            {table.recordCount && (
              <span className="text-xs text-muted-foreground mt-0.5">
                {table.recordCount.toLocaleString()} rows
              </span>
            )}
          </div>
        </foreignObject>
      </g>
    );
  };

  const renderAssociationLine = (assoc: Association, modelType: "qlik" | "powerbi") => {
    const table1Index = tables.findIndex((t) => t.name === assoc.table1);
    const table2Index = tables.findIndex((t) => t.name === assoc.table2);
    if (table1Index === -1 || table2Index === -1) return null;

    const table1 = tables[table1Index];
    const table2 = tables[table2Index];
    const pos1 = getTablePosition(table1.id, modelType, table1Index);
    const pos2 = getTablePosition(table2.id, modelType, table2Index);

    const isSelfRef = table1.id === table2.id;
    const strokeColor = associationTypeColors[assoc.type];
    const strokeDash = assoc.type === "automatic" ? "5,5" : assoc.type === "synthetic" ? "3,3" : "none";

    if (isSelfRef) {
      return (
        <path
          key={`${modelType}-${assoc.id}`}
          d={`M ${pos1.x + 70} ${pos1.y - 20} C ${pos1.x + 120} ${pos1.y - 60}, ${pos1.x + 120} ${pos1.y + 60}, ${pos1.x + 70} ${pos1.y + 20}`}
          fill="none"
          className={strokeColor}
          strokeWidth={2}
          strokeDasharray={strokeDash}
        />
      );
    }

    const midX = (pos1.x + pos2.x) / 2;
    const midY = (pos1.y + pos2.y) / 2;

    return (
      <g key={`${modelType}-${assoc.id}`}>
        <line
          x1={pos1.x}
          y1={pos1.y}
          x2={pos2.x}
          y2={pos2.y}
          className={strokeColor}
          strokeWidth={2}
          strokeDasharray={strokeDash}
        />
        <rect
          x={midX - 25}
          y={midY - 10}
          width="50"
          height="20"
          rx="4"
          className="fill-background stroke-muted-foreground"
          strokeWidth={1}
        />
        <text
          x={midX}
          y={midY + 4}
          textAnchor="middle"
          className="text-xs fill-muted-foreground"
        >
          {assoc.keyField}
        </text>
        {assoc.cardinality === "many-to-many" && (
          <>
            <circle cx={pos1.x} cy={pos1.y} r="4" className="fill-orange-500" />
            <circle cx={pos2.x} cy={pos2.y} r="4" className="fill-orange-500" />
          </>
        )}
      </g>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Network className="h-6 w-6 text-primary" />
            Associative Model Visualizer
          </h1>
          <p className="text-muted-foreground mt-1">
            Understand Qlik's associative model and plan Power BI star schema transformation
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" data-testid="button-refresh-model">
            <RefreshCw className="h-4 w-4 mr-2" />
            Refresh
          </Button>
          <Button variant="outline" size="sm" onClick={handleExportSchema} data-testid="button-export-schema">
            <Download className="h-4 w-4 mr-2" />
            Export Schema
          </Button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-4 lg:grid-cols-8">
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-lg bg-blue-100 dark:bg-blue-900/30">
                <Table2 className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              </div>
              <div>
                <div className="text-xl font-bold" data-testid="stat-tables">{stats.tables}</div>
                <div className="text-xs text-muted-foreground">Tables</div>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-lg bg-blue-100 dark:bg-blue-900/30">
                <Star className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              </div>
              <div>
                <div className="text-xl font-bold" data-testid="stat-facts">{stats.facts}</div>
                <div className="text-xs text-muted-foreground">Facts</div>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-lg bg-green-100 dark:bg-green-900/30">
                <Table2 className="h-4 w-4 text-green-600 dark:text-green-400" />
              </div>
              <div>
                <div className="text-xl font-bold" data-testid="stat-dimensions">{stats.dimensions}</div>
                <div className="text-xs text-muted-foreground">Dimensions</div>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-lg bg-purple-100 dark:bg-purple-900/30">
                <GitBranch className="h-4 w-4 text-purple-600 dark:text-purple-400" />
              </div>
              <div>
                <div className="text-xl font-bold" data-testid="stat-bridges">{stats.bridges}</div>
                <div className="text-xs text-muted-foreground">Bridges</div>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-lg bg-cyan-100 dark:bg-cyan-900/30">
                <Link2 className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
              </div>
              <div>
                <div className="text-xl font-bold" data-testid="stat-associations">{stats.associations}</div>
                <div className="text-xs text-muted-foreground">Links</div>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-lg bg-orange-100 dark:bg-orange-900/30">
                <Zap className="h-4 w-4 text-orange-600 dark:text-orange-400" />
              </div>
              <div>
                <div className="text-xl font-bold" data-testid="stat-auto-links">{stats.automaticLinks}</div>
                <div className="text-xs text-muted-foreground">Auto Links</div>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className={stats.syntheticKeys > 0 ? "border-red-300" : ""}>
          <CardContent className="pt-4">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-lg bg-red-100 dark:bg-red-900/30">
                <Key className="h-4 w-4 text-red-600 dark:text-red-400" />
              </div>
              <div>
                <div className="text-xl font-bold text-red-600" data-testid="stat-synthetic">{stats.syntheticKeys}</div>
                <div className="text-xs text-muted-foreground">Synthetic</div>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className={stats.circularRefs > 0 ? "border-yellow-300" : ""}>
          <CardContent className="pt-4">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-lg bg-yellow-100 dark:bg-yellow-900/30">
                <CircleDot className="h-4 w-4 text-yellow-600 dark:text-yellow-400" />
              </div>
              <div>
                <div className="text-xl font-bold text-yellow-600" data-testid="stat-circular">{stats.circularRefs}</div>
                <div className="text-xs text-muted-foreground">Circular</div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList>
          <TabsTrigger value="visualization" data-testid="tab-visualization">
            <Network className="h-4 w-4 mr-2" />
            Model Visualization
          </TabsTrigger>
          <TabsTrigger value="warnings" data-testid="tab-warnings">
            <AlertTriangle className="h-4 w-4 mr-2" />
            Warnings ({warnings.length})
          </TabsTrigger>
          <TabsTrigger value="recommendations" data-testid="tab-recommendations">
            <Lightbulb className="h-4 w-4 mr-2" />
            Recommendations ({recommendations.length})
          </TabsTrigger>
          <TabsTrigger value="input" data-testid="tab-input">
            <Upload className="h-4 w-4 mr-2" />
            Schema Input
          </TabsTrigger>
        </TabsList>

        <TabsContent value="visualization" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    Data Model Comparison
                    <HelpTooltip content="Compare Qlik's associative model with recommended Power BI star schema. Qlik automatically links tables by matching field names, while Power BI uses explicit relationships." />
                  </CardTitle>
                  <CardDescription>
                    Side-by-side view of Qlik associative linking vs Power BI star schema
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-4">
                  <Select value={viewMode} onValueChange={(v) => setViewMode(v as typeof viewMode)}>
                    <SelectTrigger className="w-40" data-testid="select-view-mode">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="side-by-side">Side by Side</SelectItem>
                      <SelectItem value="qlik">Qlik Only</SelectItem>
                      <SelectItem value="powerbi">Power BI Only</SelectItem>
                    </SelectContent>
                  </Select>
                  <div className="flex items-center gap-2">
                    <Switch
                      id="show-auto"
                      checked={showAutomaticLinks}
                      onCheckedChange={setShowAutomaticLinks}
                      data-testid="switch-auto-links"
                    />
                    <Label htmlFor="show-auto" className="text-sm">Auto Links</Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <Switch
                      id="show-synthetic"
                      checked={showSyntheticKeys}
                      onCheckedChange={setShowSyntheticKeys}
                      data-testid="switch-synthetic"
                    />
                    <Label htmlFor="show-synthetic" className="text-sm">Synthetic Keys</Label>
                  </div>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className={`grid gap-4 ${viewMode === "side-by-side" ? "grid-cols-2" : "grid-cols-1"}`}>
                {(viewMode === "side-by-side" || viewMode === "qlik") && (
                  <div className="border rounded-lg p-4 bg-muted/20">
                    <div className="flex items-center justify-between mb-4">
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-300">
                          <Zap className="h-3 w-3 mr-1" />
                          Qlik Associative Model
                        </Badge>
                      </div>
                      <div className="flex gap-2 text-xs text-muted-foreground">
                        <span className="flex items-center gap-1">
                          <div className="w-4 h-0.5 bg-blue-500" />
                          Explicit
                        </span>
                        <span className="flex items-center gap-1">
                          <div className="w-4 h-0.5 bg-orange-500 border-dashed border-t-2 border-orange-500" />
                          Automatic
                        </span>
                        <span className="flex items-center gap-1">
                          <div className="w-4 h-0.5 bg-red-500" />
                          Synthetic
                        </span>
                      </div>
                    </div>
                    <ScrollArea className="h-[450px]">
                      <svg width="100%" height="450" viewBox="0 0 600 450" className="overflow-visible">
                        {filteredAssociations.map((assoc) => renderAssociationLine(assoc, "qlik"))}
                        {tables.map((table, index) => {
                          const pos = getTablePosition(table.id, "qlik", index);
                          return renderTableNode(table, pos.x, pos.y, "qlik");
                        })}
                      </svg>
                    </ScrollArea>
                  </div>
                )}

                {(viewMode === "side-by-side" || viewMode === "powerbi") && (
                  <div className="border rounded-lg p-4 bg-muted/20">
                    <div className="flex items-center justify-between mb-4">
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300">
                          <Star className="h-3 w-3 mr-1" />
                          Power BI Star Schema
                        </Badge>
                        <Badge variant="secondary" className="text-xs">Recommended</Badge>
                      </div>
                    </div>
                    <ScrollArea className="h-[450px]">
                      <svg width="100%" height="450" viewBox="0 0 600 450" className="overflow-visible">
                        {associations
                          .filter((a) => a.type === "explicit")
                          .map((assoc) => renderAssociationLine(assoc, "powerbi"))}
                        {tables.map((table, index) => {
                          const pos = getTablePosition(table.id, "powerbi", index);
                          return renderTableNode(table, pos.x, pos.y, "powerbi");
                        })}
                      </svg>
                    </ScrollArea>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-4 mt-4 p-3 bg-muted/30 rounded-lg">
                <div className="flex items-center gap-2">
                  <div className="w-4 h-4 rounded bg-blue-100 border border-blue-400 dark:bg-blue-900/30" />
                  <span className="text-sm">Fact Table</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-4 h-4 rounded bg-green-100 border border-green-400 dark:bg-green-900/30" />
                  <span className="text-sm">Dimension Table</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-4 h-4 rounded bg-purple-100 border border-purple-400 dark:bg-purple-900/30" />
                  <span className="text-sm">Bridge Table</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-3 h-3 rounded-full bg-orange-500" />
                  <span className="text-sm">Many-to-Many</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-3 h-3 rounded-full bg-red-500" />
                  <span className="text-sm">Warning</span>
                </div>
              </div>
            </CardContent>
          </Card>

          {selectedTable && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Table2 className="h-5 w-5" />
                  {selectedTable.name} Details
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid gap-4 md:grid-cols-2">
                  <div>
                    <h4 className="font-medium mb-2">Table Information</h4>
                    <div className="space-y-2 text-sm">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Type:</span>
                        <Badge variant="outline">{selectedTable.type}</Badge>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Record Count:</span>
                        <span>{selectedTable.recordCount?.toLocaleString() || "N/A"}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Fields:</span>
                        <span>{selectedTable.fields.length}</span>
                      </div>
                    </div>
                  </div>
                  <div>
                    <h4 className="font-medium mb-2">Fields</h4>
                    <ScrollArea className="h-32">
                      <div className="space-y-1">
                        {selectedTable.fields.map((field) => (
                          <div key={field.name} className="flex items-center justify-between text-sm p-1 rounded hover-elevate">
                            <div className="flex items-center gap-2">
                              {field.isPrimaryKey && <Key className="h-3 w-3 text-yellow-500" />}
                              {field.isForeignKey && <ArrowRight className="h-3 w-3 text-blue-500" />}
                              {field.isKey && !field.isPrimaryKey && !field.isForeignKey && <Hash className="h-3 w-3 text-orange-500" />}
                              <span>{field.name}</span>
                            </div>
                            <Badge variant="secondary" className="text-xs">{field.dataType}</Badge>
                          </div>
                        ))}
                      </div>
                    </ScrollArea>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="warnings" className="space-y-4">
          <div className="grid gap-4">
            {warnings.length === 0 ? (
              <Card>
                <CardContent className="flex flex-col items-center justify-center py-12">
                  <CheckCircle2 className="h-12 w-12 text-green-500 mb-4" />
                  <h3 className="text-lg font-semibold">No Warnings</h3>
                  <p className="text-muted-foreground">Your data model looks good!</p>
                </CardContent>
              </Card>
            ) : (
              warnings.map((warning) => (
                <Card key={warning.id} className={`border-l-4 ${severityColors[warning.severity].split(" ")[3]}`} data-testid={`warning-${warning.id}`}>
                  <CardHeader className="pb-2">
                    <div className="flex items-start justify-between">
                      <div className="flex items-center gap-2">
                        <AlertTriangle className={`h-5 w-5 ${warning.severity === "high" ? "text-red-500" : warning.severity === "medium" ? "text-yellow-500" : "text-blue-500"}`} />
                        <CardTitle className="text-base">
                          {warning.type === "circular" && "Circular Reference"}
                          {warning.type === "synthetic" && "Synthetic Key"}
                          {warning.type === "many-to-many" && "Many-to-Many Relationship"}
                          {warning.type === "snowflake" && "Snowflake Schema"}
                          {warning.type === "missing-date" && "Missing Date Dimension"}
                        </CardTitle>
                        <Badge variant="outline" className={severityColors[warning.severity]}>
                          {warning.severity}
                        </Badge>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="flex flex-wrap gap-1">
                      {warning.tables.map((table) => (
                        <Badge key={table} variant="secondary">{table}</Badge>
                      ))}
                    </div>
                    <p className="text-sm text-muted-foreground">{warning.message}</p>
                    <div className="flex items-start gap-2 p-3 bg-muted/50 rounded-lg">
                      <Lightbulb className="h-4 w-4 text-yellow-500 mt-0.5 shrink-0" />
                      <p className="text-sm">{warning.recommendation}</p>
                    </div>
                  </CardContent>
                </Card>
              ))
            )}
          </div>
        </TabsContent>

        <TabsContent value="recommendations" className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            {recommendations.map((rec) => (
              <Card key={rec.id} data-testid={`recommendation-${rec.id}`}>
                <CardHeader className="pb-2">
                  <div className="flex items-center gap-2">
                    {rec.type === "fact" && <Star className="h-5 w-5 text-blue-500" />}
                    {rec.type === "dimension" && <Table2 className="h-5 w-5 text-green-500" />}
                    {rec.type === "bridge" && <GitBranch className="h-5 w-5 text-purple-500" />}
                    {rec.type === "calendar" && <Calendar className="h-5 w-5 text-orange-500" />}
                    {rec.type === "geo" && <MapPin className="h-5 w-5 text-cyan-500" />}
                    {rec.type === "flatten" && <Layers className="h-5 w-5 text-pink-500" />}
                    <CardTitle className="text-base">{rec.tableName}</CardTitle>
                    <Badge variant="outline">
                      {rec.type === "calendar" ? "Create" : rec.type === "geo" ? "Create" : rec.type === "flatten" ? "Flatten" : rec.type}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-2">
                  <p className="text-sm text-muted-foreground">{rec.description}</p>
                  <div className="flex items-start gap-2 p-3 bg-primary/5 rounded-lg">
                    <Sparkles className="h-4 w-4 text-primary mt-0.5 shrink-0" />
                    <p className="text-sm">{rec.action}</p>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </TabsContent>

        <TabsContent value="input" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Upload className="h-5 w-5" />
                Schema Input
              </CardTitle>
              <CardDescription>
                Paste your schema definition or upload a JSON file to analyze your data model
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <Label htmlFor="schema-input">Schema Definition (JSON)</Label>
                <Textarea
                  id="schema-input"
                  placeholder={`{
  "tables": [
    {
      "name": "Orders",
      "type": "fact",
      "fields": [
        { "name": "OrderID", "dataType": "integer", "isPrimaryKey": true },
        { "name": "CustomerID", "dataType": "integer", "isForeignKey": true }
      ]
    }
  ]
}`}
                  value={schemaInput}
                  onChange={(e) => setSchemaInput(e.target.value)}
                  className="min-h-[300px] font-mono text-sm"
                  data-testid="textarea-schema-input"
                />
              </div>
              <div className="flex gap-2">
                <Button data-testid="button-analyze-schema">
                  <Eye className="h-4 w-4 mr-2" />
                  Analyze Schema
                </Button>
                <Button variant="outline" data-testid="button-upload-file">
                  <Upload className="h-4 w-4 mr-2" />
                  Upload JSON File
                </Button>
                <Button variant="outline" onClick={() => setSchemaInput("")} data-testid="button-clear-input">
                  <X className="h-4 w-4 mr-2" />
                  Clear
                </Button>
              </div>
              <div className="p-4 bg-muted/50 rounded-lg">
                <h4 className="font-medium flex items-center gap-2 mb-2">
                  <Info className="h-4 w-4" />
                  Sample Data Model Available
                </h4>
                <p className="text-sm text-muted-foreground mb-3">
                  Enable Demo Mode to explore a sample e-commerce data model with Orders, Customers, Products, and more.
                </p>
                <Button variant="secondary" size="sm" data-testid="button-load-sample">
                  <Plus className="h-4 w-4 mr-2" />
                  Load Sample Model
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
