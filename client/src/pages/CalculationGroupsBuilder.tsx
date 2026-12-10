import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import type { CalculationGroupsBuildResult } from "@shared/analytics";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import {
  Layers,
  Copy,
  Download,
  Plus,
  Trash2,
  ChevronUp,
  ChevronDown,
  Clock,
  DollarSign,
  BarChart3,
  Hash,
  Code2,
  Play,
  CheckCircle2,
  AlertTriangle,
  Info,
  Settings,
  FileJson,
  Lightbulb
} from "lucide-react";

interface CalculationItem {
  id: string;
  name: string;
  ordinal: number;
  expression: string;
  description: string;
  enabled: boolean;
}

interface CalculationGroup {
  id: string;
  name: string;
  description: string;
  precedence: number;
  items: CalculationItem[];
}

interface Template {
  id: string;
  name: string;
  category: string;
  description: string;
  icon: typeof Clock;
  colorClass: string;
  group: CalculationGroup;
}

const calculationTemplates: Template[] = [
  {
    id: "time-intelligence",
    name: "Time Intelligence",
    category: "Time Calculations",
    description: "YTD, QTD, MTD, PY, YoY%, MoM% calculations",
    icon: Clock,
    colorClass: "text-orange-500",
    group: {
      id: "time-intelligence",
      name: "Time Intelligence",
      description: "Standard time-based calculations for period comparisons",
      precedence: 10,
      items: [
        {
          id: "current",
          name: "Current",
          ordinal: 0,
          expression: "SELECTEDMEASURE()",
          description: "Returns the measure without modification",
          enabled: true
        },
        {
          id: "ytd",
          name: "YTD",
          ordinal: 1,
          expression: `CALCULATE(
    SELECTEDMEASURE(),
    DATESYTD('Date'[Date])
)`,
          description: "Year-to-date calculation",
          enabled: true
        },
        {
          id: "qtd",
          name: "QTD",
          ordinal: 2,
          expression: `CALCULATE(
    SELECTEDMEASURE(),
    DATESQTD('Date'[Date])
)`,
          description: "Quarter-to-date calculation",
          enabled: true
        },
        {
          id: "mtd",
          name: "MTD",
          ordinal: 3,
          expression: `CALCULATE(
    SELECTEDMEASURE(),
    DATESMTD('Date'[Date])
)`,
          description: "Month-to-date calculation",
          enabled: true
        },
        {
          id: "py",
          name: "PY",
          ordinal: 4,
          expression: `CALCULATE(
    SELECTEDMEASURE(),
    SAMEPERIODLASTYEAR('Date'[Date])
)`,
          description: "Prior year same period",
          enabled: true
        },
        {
          id: "yoy",
          name: "YoY %",
          ordinal: 5,
          expression: `VAR CurrentValue = SELECTEDMEASURE()
VAR PriorYearValue = CALCULATE(
    SELECTEDMEASURE(),
    SAMEPERIODLASTYEAR('Date'[Date])
)
RETURN
IF(
    NOT ISBLANK(PriorYearValue) && PriorYearValue <> 0,
    DIVIDE(CurrentValue - PriorYearValue, PriorYearValue),
    BLANK()
)`,
          description: "Year-over-year percentage change",
          enabled: true
        },
        {
          id: "mom",
          name: "MoM %",
          ordinal: 6,
          expression: `VAR CurrentValue = SELECTEDMEASURE()
VAR PriorMonthValue = CALCULATE(
    SELECTEDMEASURE(),
    DATEADD('Date'[Date], -1, MONTH)
)
RETURN
IF(
    NOT ISBLANK(PriorMonthValue) && PriorMonthValue <> 0,
    DIVIDE(CurrentValue - PriorMonthValue, PriorMonthValue),
    BLANK()
)`,
          description: "Month-over-month percentage change",
          enabled: true
        }
      ]
    }
  },
  {
    id: "currency-conversion",
    name: "Currency Conversion",
    category: "Financial",
    description: "Multi-currency support with exchange rates",
    icon: DollarSign,
    colorClass: "text-orange-500",
    group: {
      id: "currency-conversion",
      name: "Currency Conversion",
      description: "Convert measures to different currencies using exchange rate table",
      precedence: 20,
      items: [
        {
          id: "local",
          name: "Local Currency",
          ordinal: 0,
          expression: "SELECTEDMEASURE()",
          description: "Original currency (no conversion)",
          enabled: true
        },
        {
          id: "usd",
          name: "USD",
          ordinal: 1,
          expression: `SUMX(
    VALUES('Date'[Date]),
    SELECTEDMEASURE() * 
    LOOKUPVALUE(
        'ExchangeRates'[Rate],
        'ExchangeRates'[Date], 'Date'[Date],
        'ExchangeRates'[ToCurrency], "USD"
    )
)`,
          description: "Convert to US Dollars",
          enabled: true
        },
        {
          id: "eur",
          name: "EUR",
          ordinal: 2,
          expression: `SUMX(
    VALUES('Date'[Date]),
    SELECTEDMEASURE() * 
    LOOKUPVALUE(
        'ExchangeRates'[Rate],
        'ExchangeRates'[Date], 'Date'[Date],
        'ExchangeRates'[ToCurrency], "EUR"
    )
)`,
          description: "Convert to Euros",
          enabled: true
        },
        {
          id: "gbp",
          name: "GBP",
          ordinal: 3,
          expression: `SUMX(
    VALUES('Date'[Date]),
    SELECTEDMEASURE() * 
    LOOKUPVALUE(
        'ExchangeRates'[Rate],
        'ExchangeRates'[Date], 'Date'[Date],
        'ExchangeRates'[ToCurrency], "GBP"
    )
)`,
          description: "Convert to British Pounds",
          enabled: true
        }
      ]
    }
  },
  {
    id: "scenario-analysis",
    name: "Scenario Analysis",
    category: "Planning",
    description: "Budget, Forecast, and Actual comparisons",
    icon: BarChart3,
    colorClass: "text-orange-500",
    group: {
      id: "scenario-analysis",
      name: "Scenario Analysis",
      description: "Compare actual values against budget and forecast",
      precedence: 30,
      items: [
        {
          id: "actual",
          name: "Actual",
          ordinal: 0,
          expression: "SELECTEDMEASURE()",
          description: "Actual values from transactions",
          enabled: true
        },
        {
          id: "budget",
          name: "Budget",
          ordinal: 1,
          expression: `CALCULATE(
    SELECTEDMEASURE(),
    'Scenario'[Scenario] = "Budget"
)`,
          description: "Budgeted values",
          enabled: true
        },
        {
          id: "forecast",
          name: "Forecast",
          ordinal: 2,
          expression: `CALCULATE(
    SELECTEDMEASURE(),
    'Scenario'[Scenario] = "Forecast"
)`,
          description: "Forecasted values",
          enabled: true
        },
        {
          id: "variance-budget",
          name: "Variance to Budget",
          ordinal: 3,
          expression: `VAR Actual = SELECTEDMEASURE()
VAR Budget = CALCULATE(
    SELECTEDMEASURE(),
    'Scenario'[Scenario] = "Budget"
)
RETURN
Actual - Budget`,
          description: "Difference between actual and budget",
          enabled: true
        },
        {
          id: "variance-pct",
          name: "Variance %",
          ordinal: 4,
          expression: `VAR Actual = SELECTEDMEASURE()
VAR Budget = CALCULATE(
    SELECTEDMEASURE(),
    'Scenario'[Scenario] = "Budget"
)
RETURN
IF(
    NOT ISBLANK(Budget) && Budget <> 0,
    DIVIDE(Actual - Budget, Budget),
    BLANK()
)`,
          description: "Percentage variance from budget",
          enabled: true
        }
      ]
    }
  },
  {
    id: "format-strings",
    name: "Format Strings",
    category: "Display",
    description: "Millions, Thousands, Percentages formatting",
    icon: Hash,
    colorClass: "text-orange-500",
    group: {
      id: "format-strings",
      name: "Format Strings",
      description: "Apply different number formats to measures",
      precedence: 40,
      items: [
        {
          id: "default",
          name: "Default",
          ordinal: 0,
          expression: "SELECTEDMEASURE()",
          description: "Original format",
          enabled: true
        },
        {
          id: "millions",
          name: "Millions (M)",
          ordinal: 1,
          expression: `DIVIDE(SELECTEDMEASURE(), 1000000)`,
          description: "Display in millions",
          enabled: true
        },
        {
          id: "thousands",
          name: "Thousands (K)",
          ordinal: 2,
          expression: `DIVIDE(SELECTEDMEASURE(), 1000)`,
          description: "Display in thousands",
          enabled: true
        },
        {
          id: "percentage",
          name: "Percentage",
          ordinal: 3,
          expression: `SELECTEDMEASURE() * 100`,
          description: "Convert to percentage (multiply by 100)",
          enabled: true
        },
        {
          id: "per-capita",
          name: "Per Capita",
          ordinal: 4,
          expression: `DIVIDE(
    SELECTEDMEASURE(),
    [Total Population],
    BLANK()
)`,
          description: "Divide by population measure",
          enabled: true
        }
      ]
    }
  }
];

const exampleUsages = [
  {
    title: "Using Time Intelligence with Sales",
    measure: "[Total Sales]",
    description: "Apply YTD calculation to Total Sales measure",
    example: `-- In a matrix or chart, select:
-- Rows: Date[Month]
-- Values: [Total Sales]
-- Apply Calculation: YTD

-- The calculation group automatically transforms:
-- [Total Sales] → CALCULATE([Total Sales], DATESYTD('Date'[Date]))`
  },
  {
    title: "Combining Multiple Groups",
    measure: "[Revenue]",
    description: "Apply both Currency and Time Intelligence",
    example: `-- With precedence, groups apply in order:
-- 1. Currency Conversion (Precedence: 20) - converts to USD
-- 2. Time Intelligence (Precedence: 10) - applies YTD

-- Result: YTD Revenue in USD
-- CALCULATE(
--     [Revenue] * ExchangeRate,
--     DATESYTD('Date'[Date])
-- )`
  },
  {
    title: "Budget Variance Analysis",
    measure: "[Expenses]",
    description: "Compare actual expenses to budget with formatting",
    example: `-- Select Variance % from Scenario Analysis
-- Combined with Millions format:

-- Shows variance percentage in a readable format
-- Great for executive dashboards`
  }
];

function generateDaxCode(group: CalculationGroup): string {
  const enabledItems = group.items.filter(item => item.enabled);
  
  let dax = `-- Calculation Group: ${group.name}
-- Description: ${group.description}
-- Precedence: ${group.precedence}

CALCULATIONGROUP '${group.name}'
    PRECEDENCE = ${group.precedence}

`;

  enabledItems.forEach((item, index) => {
    dax += `CALCULATIONITEM '${item.name}'
    ORDINAL = ${item.ordinal}
    EXPRESSION = 
${item.expression.split('\n').map(line => '        ' + line).join('\n')}

`;
  });

  return dax;
}

function generateBimJson(groups: CalculationGroup[]): object {
  const calculationGroups = groups.map(group => ({
    name: group.name,
    description: group.description,
    precedence: group.precedence,
    calculationItems: group.items.filter(item => item.enabled).map(item => ({
      name: item.name,
      ordinal: item.ordinal,
      expression: item.expression,
      annotations: [
        {
          name: "Description",
          value: item.description
        }
      ]
    }))
  }));

  return {
    name: "CalculationGroups",
    compatibilityLevel: 1600,
    model: {
      calculationGroups
    }
  };
}

export default function CalculationGroupsBuilder() {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState("templates");
  const [selectedGroups, setSelectedGroups] = useState<CalculationGroup[]>([]);
  const [customGroupName, setCustomGroupName] = useState("");
  const [customGroupPrecedence, setCustomGroupPrecedence] = useState(50);

  const addTemplateGroup = (template: Template) => {
    if (selectedGroups.find(g => g.id === template.group.id)) {
      toast({
        title: "Group already added",
        description: `${template.name} is already in your builder`,
        variant: "destructive"
      });
      return;
    }
    setSelectedGroups([...selectedGroups, { ...template.group }]);
    toast({
      title: "Template added",
      description: `${template.name} calculation group added to builder`
    });
  };

  const removeGroup = (groupId: string) => {
    setSelectedGroups(selectedGroups.filter(g => g.id !== groupId));
    toast({
      title: "Group removed",
      description: "Calculation group removed from builder"
    });
  };

  const updateGroupPrecedence = (groupId: string, precedence: number) => {
    setSelectedGroups(selectedGroups.map(g => 
      g.id === groupId ? { ...g, precedence } : g
    ));
  };

  const toggleCalculationItem = (groupId: string, itemId: string) => {
    setSelectedGroups(selectedGroups.map(g => {
      if (g.id !== groupId) return g;
      return {
        ...g,
        items: g.items.map(item => 
          item.id === itemId ? { ...item, enabled: !item.enabled } : item
        )
      };
    }));
  };

  const moveGroupUp = (index: number) => {
    if (index === 0) return;
    const newGroups = [...selectedGroups];
    [newGroups[index - 1], newGroups[index]] = [newGroups[index], newGroups[index - 1]];
    setSelectedGroups(newGroups);
  };

  const moveGroupDown = (index: number) => {
    if (index === selectedGroups.length - 1) return;
    const newGroups = [...selectedGroups];
    [newGroups[index], newGroups[index + 1]] = [newGroups[index + 1], newGroups[index]];
    setSelectedGroups(newGroups);
  };

  const buildMutation = useMutation<CalculationGroupsBuildResult, Error, "copy" | "dax" | "bim">({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/analytics/calculation-groups-build", { groups: selectedGroups });
      return (await res.json()) as CalculationGroupsBuildResult;
    },
    onSuccess: (result, action) => {
      if (result.warnings.length > 0) {
        toast({ title: `${result.warnings.length} warning(s)`, description: result.warnings.slice(0, 2).join("; ") });
      }
      if (action === "copy") {
        navigator.clipboard.writeText(result.dax);
        toast({ title: "Copied to clipboard", description: `${result.summary.enabledItems} item(s) across ${result.summary.totalGroups} group(s)` });
      } else if (action === "dax") {
        const blob = new Blob([result.dax], { type: "text/plain" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "calculation_groups.dax";
        a.click();
        URL.revokeObjectURL(url);
        toast({ title: "Downloaded", description: "DAX file saved successfully" });
      } else {
        const blob = new Blob([JSON.stringify(result.bim, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "calculation_groups.bim";
        a.click();
        URL.revokeObjectURL(url);
        toast({ title: "Downloaded", description: "Tabular Editor .bim file saved successfully" });
      }
    },
    onError: (e: Error) => toast({ title: "Build failed", description: e.message, variant: "destructive" }),
  });

  const copyDaxCode = () => buildMutation.mutate("copy");
  const downloadDax = () => buildMutation.mutate("dax");
  const downloadBim = () => buildMutation.mutate("bim");

  const addCustomGroup = () => {
    if (!customGroupName.trim()) {
      toast({
        title: "Name required",
        description: "Please enter a name for the custom calculation group",
        variant: "destructive"
      });
      return;
    }

    const newGroup: CalculationGroup = {
      id: `custom-${Date.now()}`,
      name: customGroupName,
      description: "Custom calculation group",
      precedence: customGroupPrecedence,
      items: [
        {
          id: `item-${Date.now()}`,
          name: "Default",
          ordinal: 0,
          expression: "SELECTEDMEASURE()",
          description: "Returns the measure without modification",
          enabled: true
        }
      ]
    };

    setSelectedGroups([...selectedGroups, newGroup]);
    setCustomGroupName("");
    toast({
      title: "Custom group added",
      description: `${customGroupName} added to builder`
    });
  };

  const addItemToGroup = (groupId: string) => {
    setSelectedGroups(selectedGroups.map(g => {
      if (g.id !== groupId) return g;
      const maxOrdinal = Math.max(...g.items.map(i => i.ordinal), -1);
      return {
        ...g,
        items: [...g.items, {
          id: `item-${Date.now()}`,
          name: `New Item ${maxOrdinal + 2}`,
          ordinal: maxOrdinal + 1,
          expression: "SELECTEDMEASURE()",
          description: "New calculation item",
          enabled: true
        }]
      };
    }));
  };

  const removeItemFromGroup = (groupId: string, itemId: string) => {
    setSelectedGroups(selectedGroups.map(g => {
      if (g.id !== groupId) return g;
      return {
        ...g,
        items: g.items.filter(item => item.id !== itemId)
      };
    }));
  };

  const updateItemExpression = (groupId: string, itemId: string, expression: string) => {
    setSelectedGroups(selectedGroups.map(g => {
      if (g.id !== groupId) return g;
      return {
        ...g,
        items: g.items.map(item => 
          item.id === itemId ? { ...item, expression } : item
        )
      };
    }));
  };

  const updateItemName = (groupId: string, itemId: string, name: string) => {
    setSelectedGroups(selectedGroups.map(g => {
      if (g.id !== groupId) return g;
      return {
        ...g,
        items: g.items.map(item => 
          item.id === itemId ? { ...item, name } : item
        )
      };
    }));
  };

  return (
    <div className="container mx-auto p-6 max-w-7xl">
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <Layers className="h-8 w-8 text-orange-500" />
          <h1 className="text-3xl font-bold" data-testid="text-page-title">Calculation Groups Builder</h1>
          <Badge className="bg-orange-500/10 text-orange-500 border-orange-500/20">Power BI Enterprise</Badge>
        </div>
        <p className="text-muted-foreground text-lg">
          Build reusable calculation groups with DAX for time intelligence, currency conversion, and more
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-1">
          <Card className="mb-6">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-orange-500">
                <Lightbulb className="h-5 w-5" />
                Template Library
              </CardTitle>
              <CardDescription>
                Pre-built calculation group patterns
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                {calculationTemplates.map(template => (
                  <div
                    key={template.id}
                    className="p-3 border rounded-lg bg-orange-500/5 hover-elevate cursor-pointer"
                    onClick={() => addTemplateGroup(template)}
                    data-testid={`template-${template.id}`}
                  >
                    <div className="flex items-center gap-2 mb-1">
                      <template.icon className={`h-4 w-4 ${template.colorClass}`} />
                      <span className="font-medium">{template.name}</span>
                      <Badge variant="outline" className="text-xs ml-auto">{template.category}</Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">{template.description}</p>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {template.group.items.slice(0, 4).map(item => (
                        <Badge key={item.id} variant="secondary" className="text-[10px]">{item.name}</Badge>
                      ))}
                      {template.group.items.length > 4 && (
                        <Badge variant="secondary" className="text-[10px]">+{template.group.items.length - 4}</Badge>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-6 pt-4 border-t">
                <Label className="text-sm font-medium">Create Custom Group</Label>
                <div className="mt-2 space-y-2">
                  <Input
                    placeholder="Group name..."
                    value={customGroupName}
                    onChange={(e) => setCustomGroupName(e.target.value)}
                    data-testid="input-custom-group-name"
                  />
                  <div className="flex gap-2">
                    <div className="flex-1">
                      <Label className="text-xs text-muted-foreground">Precedence</Label>
                      <Input
                        type="number"
                        value={customGroupPrecedence}
                        onChange={(e) => setCustomGroupPrecedence(parseInt(e.target.value) || 50)}
                        data-testid="input-custom-group-precedence"
                      />
                    </div>
                    <Button
                      className="mt-5 bg-orange-500 hover:bg-orange-600"
                      onClick={addCustomGroup}
                      data-testid="button-add-custom-group"
                    >
                      <Plus className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2">
                <Info className="h-5 w-5 text-orange-500" />
                About Calculation Groups
              </CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground space-y-2">
              <p>
                Calculation Groups are a Power BI enterprise feature that allows you to define 
                reusable calculation patterns that can be applied to any measure.
              </p>
              <p>
                Key concepts:
              </p>
              <ul className="list-disc pl-4 space-y-1">
                <li><strong>SELECTEDMEASURE()</strong> - References the measure being modified</li>
                <li><strong>Precedence</strong> - Controls order when multiple groups are used</li>
                <li><strong>Ordinal</strong> - Sort order of items within a group</li>
              </ul>
            </CardContent>
          </Card>
        </div>

        <div className="lg:col-span-2">
          <Card className="mb-6">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Settings className="h-5 w-5 text-orange-500" />
                    Builder
                  </CardTitle>
                  <CardDescription>
                    {selectedGroups.length} calculation group{selectedGroups.length !== 1 ? 's' : ''} configured
                  </CardDescription>
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={copyDaxCode}
                    disabled={selectedGroups.length === 0}
                    data-testid="button-copy-dax"
                  >
                    <Copy className="h-4 w-4 mr-1" />
                    Copy DAX
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={downloadDax}
                    disabled={selectedGroups.length === 0}
                    data-testid="button-download-dax"
                  >
                    <Download className="h-4 w-4 mr-1" />
                    DAX
                  </Button>
                  <Button
                    size="sm"
                    className="bg-orange-500 hover:bg-orange-600"
                    onClick={downloadBim}
                    disabled={selectedGroups.length === 0}
                    data-testid="button-download-bim"
                  >
                    <FileJson className="h-4 w-4 mr-1" />
                    Export .bim
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {selectedGroups.length === 0 ? (
                <div className="text-center py-12 text-muted-foreground">
                  <Layers className="h-12 w-12 mx-auto mb-4 opacity-50" />
                  <p>No calculation groups added yet</p>
                  <p className="text-sm">Select a template from the library to get started</p>
                </div>
              ) : (
                <ScrollArea className="h-[400px]">
                  <div className="space-y-4">
                    {selectedGroups.map((group, groupIndex) => (
                      <div key={group.id} className="border rounded-lg p-4 bg-orange-500/5" data-testid={`builder-group-${group.id}`}>
                        <div className="flex items-center justify-between mb-3">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-orange-600 dark:text-orange-400">{group.name}</span>
                            <Badge variant="outline" className="text-xs">
                              Precedence: {group.precedence}
                            </Badge>
                          </div>
                          <div className="flex items-center gap-1">
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => moveGroupUp(groupIndex)}
                              disabled={groupIndex === 0}
                              data-testid={`button-move-up-${group.id}`}
                            >
                              <ChevronUp className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => moveGroupDown(groupIndex)}
                              disabled={groupIndex === selectedGroups.length - 1}
                              data-testid={`button-move-down-${group.id}`}
                            >
                              <ChevronDown className="h-4 w-4" />
                            </Button>
                            <div className="w-20">
                              <Input
                                type="number"
                                value={group.precedence}
                                onChange={(e) => updateGroupPrecedence(group.id, parseInt(e.target.value) || 0)}
                                className="h-8 text-xs"
                                data-testid={`input-precedence-${group.id}`}
                              />
                            </div>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="text-red-500 hover:text-red-600"
                              onClick={() => removeGroup(group.id)}
                              data-testid={`button-remove-group-${group.id}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </div>

                        <div className="space-y-2">
                          {group.items.map((item, itemIndex) => (
                            <div key={item.id} className="flex items-start gap-2 p-2 bg-background rounded border" data-testid={`item-${group.id}-${item.id}`}>
                              <Switch
                                checked={item.enabled}
                                onCheckedChange={() => toggleCalculationItem(group.id, item.id)}
                                data-testid={`switch-enable-${group.id}-${item.id}`}
                              />
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-2 mb-1">
                                  <Input
                                    value={item.name}
                                    onChange={(e) => updateItemName(group.id, item.id, e.target.value)}
                                    className="h-6 text-sm font-medium w-32"
                                    data-testid={`input-item-name-${group.id}-${item.id}`}
                                  />
                                  <Badge variant="secondary" className="text-[10px]">Ordinal: {item.ordinal}</Badge>
                                  {!item.enabled && (
                                    <Badge variant="outline" className="text-[10px] text-muted-foreground">Disabled</Badge>
                                  )}
                                </div>
                                <textarea
                                  value={item.expression}
                                  onChange={(e) => updateItemExpression(group.id, item.id, e.target.value)}
                                  className="w-full text-xs font-mono bg-muted/50 p-2 rounded border resize-none"
                                  rows={3}
                                  disabled={!item.enabled}
                                  data-testid={`textarea-expression-${group.id}-${item.id}`}
                                />
                              </div>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="text-red-500 hover:text-red-600 shrink-0"
                                onClick={() => removeItemFromGroup(group.id, item.id)}
                                data-testid={`button-remove-item-${group.id}-${item.id}`}
                              >
                                <Trash2 className="h-3 w-3" />
                              </Button>
                            </div>
                          ))}
                        </div>

                        <Button
                          variant="outline"
                          size="sm"
                          className="mt-2"
                          onClick={() => addItemToGroup(group.id)}
                          data-testid={`button-add-item-${group.id}`}
                        >
                          <Plus className="h-3 w-3 mr-1" />
                          Add Item
                        </Button>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              )}
            </CardContent>
          </Card>

          <Tabs value={activeTab} onValueChange={setActiveTab}>
            <TabsList className="mb-4" data-testid="tabs-output">
              <TabsTrigger value="templates" data-testid="tab-preview">Preview DAX</TabsTrigger>
              <TabsTrigger value="examples" data-testid="tab-examples">Usage Examples</TabsTrigger>
              <TabsTrigger value="bim" data-testid="tab-bim">BIM Preview</TabsTrigger>
            </TabsList>

            <TabsContent value="templates">
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2">
                    <Code2 className="h-5 w-5 text-orange-500" />
                    Generated DAX Code
                  </CardTitle>
                  <CardDescription>
                    Copy this DAX to use in Tabular Editor or Power BI
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <ScrollArea className="h-80">
                    {selectedGroups.length === 0 ? (
                      <div className="text-center py-8 text-muted-foreground">
                        <p>Add calculation groups to see generated DAX</p>
                      </div>
                    ) : (
                      <pre className="text-xs font-mono bg-muted/50 p-4 rounded-lg overflow-x-auto" data-testid="output-dax-code">
                        {selectedGroups.map(g => generateDaxCode(g)).join('\n\n')}
                      </pre>
                    )}
                  </ScrollArea>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="examples">
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2">
                    <Lightbulb className="h-5 w-5 text-orange-500" />
                    Example Usage
                  </CardTitle>
                  <CardDescription>
                    How measures inherit calculations from groups
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-4">
                    {exampleUsages.map((example, idx) => (
                      <div key={idx} className="p-4 border rounded-lg bg-orange-500/5" data-testid={`example-usage-${idx}`}>
                        <div className="flex items-center gap-2 mb-2">
                          <CheckCircle2 className="h-4 w-4 text-orange-500" />
                          <span className="font-medium">{example.title}</span>
                          <Badge variant="outline" className="text-xs">{example.measure}</Badge>
                        </div>
                        <p className="text-sm text-muted-foreground mb-2">{example.description}</p>
                        <pre className="text-xs font-mono bg-muted/50 p-3 rounded overflow-x-auto whitespace-pre-wrap">
                          {example.example}
                        </pre>
                      </div>
                    ))}
                  </div>

                  <div className="mt-6 p-4 border rounded-lg bg-amber-500/10 border-amber-500/20">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 text-amber-500 mt-0.5" />
                      <div>
                        <p className="font-medium text-amber-600 dark:text-amber-400">Precedence Matters</p>
                        <p className="text-sm text-muted-foreground mt-1">
                          When using multiple calculation groups together, the precedence value determines 
                          the order of evaluation. Lower precedence values are evaluated first. Plan your 
                          precedence values carefully to achieve the desired calculation behavior.
                        </p>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="bim">
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2">
                    <FileJson className="h-5 w-5 text-orange-500" />
                    Tabular Editor .bim Format
                  </CardTitle>
                  <CardDescription>
                    JSON structure for importing into Tabular Editor
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <ScrollArea className="h-80">
                    {selectedGroups.length === 0 ? (
                      <div className="text-center py-8 text-muted-foreground">
                        <p>Add calculation groups to see .bim JSON</p>
                      </div>
                    ) : (
                      <pre className="text-xs font-mono bg-muted/50 p-4 rounded-lg overflow-x-auto" data-testid="output-bim-json">
                        {JSON.stringify(generateBimJson(selectedGroups), null, 2)}
                      </pre>
                    )}
                  </ScrollArea>
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </div>
      </div>
    </div>
  );
}
