import { useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import {
  BookOpen,
  Download,
  ArrowRight,
  Shield,
  Layers,
  FileCode,
  Link2,
  Zap,
  BarChart3,
} from "lucide-react";
import { featureComparisons, integrationPatterns, dataDictionaryTemplate } from "./qlik-catalog/data";
import { ComparisonTab } from "./qlik-catalog/ComparisonTab";
import { ExportTab } from "./qlik-catalog/ExportTab";
import { MigrationTab } from "./qlik-catalog/MigrationTab";
import { GovernanceTab } from "./qlik-catalog/GovernanceTab";
import { IntegrationTab } from "./qlik-catalog/IntegrationTab";

export default function QlikCatalogGuide() {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState("comparison");

  const copyToClipboard = (text: string, description: string) => {
    navigator.clipboard.writeText(text);
    toast({
      title: "Copied to clipboard",
      description: description
    });
  };

  const downloadTemplate = () => {
    const blob = new Blob([dataDictionaryTemplate], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "data-dictionary-template.md";
    a.click();
    URL.revokeObjectURL(url);
    toast({
      title: "Template Downloaded",
      description: "Data dictionary template saved to downloads"
    });
  };

  const getParityColor = (parity: number) => {
    if (parity >= 90) return "text-green-600 dark:text-green-400";
    if (parity >= 70) return "text-yellow-600 dark:text-yellow-400";
    return "text-red-600 dark:text-red-400";
  };

  const getComplexityBadge = (complexity: string) => {
    switch (complexity) {
      case "low":
        return <Badge className="bg-green-500/10 text-green-600 dark:text-green-400">Low</Badge>;
      case "medium":
        return <Badge className="bg-yellow-500/10 text-yellow-600 dark:text-yellow-400">Medium</Badge>;
      case "high":
        return <Badge className="bg-red-500/10 text-red-600 dark:text-red-400">High</Badge>;
      default:
        return <Badge variant="secondary">{complexity}</Badge>;
    }
  };

  const getPriorityBadge = (priority: string) => {
    switch (priority) {
      case "critical":
        return <Badge className="bg-red-500/10 text-red-600 dark:text-red-400">Critical</Badge>;
      case "high":
        return <Badge className="bg-orange-500/10 text-orange-600 dark:text-orange-400">High</Badge>;
      case "medium":
        return <Badge className="bg-yellow-500/10 text-yellow-600 dark:text-yellow-400">Medium</Badge>;
      case "low":
        return <Badge className="bg-green-500/10 text-green-600 dark:text-green-400">Low</Badge>;
      default:
        return <Badge variant="secondary">{priority}</Badge>;
    }
  };

  const overallPurviewParity = Math.round(featureComparisons.reduce((sum, f) => sum + f.purviewParity, 0) / featureComparisons.length);
  const overallPowerBIParity = Math.round(featureComparisons.reduce((sum, f) => sum + f.powerBIParity, 0) / featureComparisons.length);

  return (
    <div className="container mx-auto py-6 px-4 max-w-7xl">
      <div className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <div className="p-2 bg-violet-500/10 rounded-lg">
            <BookOpen className="h-6 w-6 text-violet-500" />
          </div>
          <h1 className="text-3xl font-bold" data-testid="text-page-title">Qlik Catalog Integration Guide</h1>
          <Badge className="bg-violet-500/10 text-violet-500 border-violet-500/20">Metadata Migration</Badge>
        </div>
        <p className="text-muted-foreground text-lg">
          Comprehensive guide for migrating Qlik Catalog metadata management to Microsoft Purview and Power BI governance
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
        <Card className="bg-violet-500/10 border-violet-500/20">
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <Layers className="h-8 w-8 text-violet-500" />
              <div>
                <div className="text-2xl font-bold">{featureComparisons.length}</div>
                <div className="text-sm text-muted-foreground">Features Compared</div>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <BarChart3 className="h-8 w-8 text-violet-500" />
              <div>
                <div className="text-2xl font-bold">{overallPurviewParity}%</div>
                <div className="text-sm text-muted-foreground">Purview Parity</div>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <FileCode className="h-8 w-8 text-violet-500" />
              <div>
                <div className="text-2xl font-bold">{overallPowerBIParity}%</div>
                <div className="text-sm text-muted-foreground">Power BI Parity</div>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <Zap className="h-8 w-8 text-violet-500" />
              <div>
                <div className="text-2xl font-bold">{integrationPatterns.length}</div>
                <div className="text-sm text-muted-foreground">Integration Patterns</div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
        <TabsList className="grid w-full grid-cols-5 max-w-3xl">
          <TabsTrigger value="comparison" data-testid="tab-comparison" className="gap-2">
            <Layers className="h-4 w-4" />
            <span className="hidden sm:inline">Comparison</span>
          </TabsTrigger>
          <TabsTrigger value="export" data-testid="tab-export" className="gap-2">
            <Download className="h-4 w-4" />
            <span className="hidden sm:inline">Export</span>
          </TabsTrigger>
          <TabsTrigger value="migration" data-testid="tab-migration" className="gap-2">
            <ArrowRight className="h-4 w-4" />
            <span className="hidden sm:inline">Migration</span>
          </TabsTrigger>
          <TabsTrigger value="governance" data-testid="tab-governance" className="gap-2">
            <Shield className="h-4 w-4" />
            <span className="hidden sm:inline">Governance</span>
          </TabsTrigger>
          <TabsTrigger value="integration" data-testid="tab-integration" className="gap-2">
            <Link2 className="h-4 w-4" />
            <span className="hidden sm:inline">Integration</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="comparison">
          <ComparisonTab getParityColor={getParityColor} getComplexityBadge={getComplexityBadge} />
        </TabsContent>

        <TabsContent value="export">
          <ExportTab copyToClipboard={copyToClipboard} downloadTemplate={downloadTemplate} />
        </TabsContent>

        <TabsContent value="migration">
          <MigrationTab />
        </TabsContent>

        <TabsContent value="governance">
          <GovernanceTab getComplexityBadge={getComplexityBadge} getPriorityBadge={getPriorityBadge} />
        </TabsContent>

        <TabsContent value="integration">
          <IntegrationTab copyToClipboard={copyToClipboard} getComplexityBadge={getComplexityBadge} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
