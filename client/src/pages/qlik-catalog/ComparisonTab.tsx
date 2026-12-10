import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Progress } from "@/components/ui/progress";
import {
  Layers,
  BarChart3,
  Search,
  GitBranch,
  Shield,
  Tag,
  BookOpen,
  ArrowLeftRight,
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";
import { featureComparisons, entityMappings } from "./data";

interface ComparisonTabProps {
  getParityColor: (parity: number) => string;
  getComplexityBadge: (complexity: string) => JSX.Element;
}

export function ComparisonTab({ getParityColor, getComplexityBadge }: ComparisonTabProps) {
  const categories = Array.from(new Set(featureComparisons.map(f => f.category)));

  const calculateCategoryParity = (category: string) => {
    const categoryFeatures = featureComparisons.filter(f => f.category === category);
    const purviewAvg = Math.round(categoryFeatures.reduce((sum, f) => sum + f.purviewParity, 0) / categoryFeatures.length);
    const powerBIAvg = Math.round(categoryFeatures.reduce((sum, f) => sum + f.powerBIParity, 0) / categoryFeatures.length);
    return { purviewAvg, powerBIAvg };
  };

  const overallPurviewParity = Math.round(featureComparisons.reduce((sum, f) => sum + f.purviewParity, 0) / featureComparisons.length);
  const overallPowerBIParity = Math.round(featureComparisons.reduce((sum, f) => sum + f.powerBIParity, 0) / featureComparisons.length);

  return (
    <div className="space-y-6">
      <Card className="bg-violet-500/10 border-violet-500/20">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-violet-600 dark:text-violet-400">
            <Layers className="h-5 w-5" />
            Catalog Comparison
          </CardTitle>
          <CardDescription>
            Side-by-side comparison of Qlik Catalog, Microsoft Purview, and Power BI metadata capabilities with feature parity percentages
          </CardDescription>
        </CardHeader>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-violet-500" />
            Overall Feature Parity Summary
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="font-medium">Microsoft Purview</span>
                <span className={`font-bold ${getParityColor(overallPurviewParity)}`}>{overallPurviewParity}%</span>
              </div>
              <Progress value={overallPurviewParity} className="h-3" />
            </div>
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="font-medium">Power BI Metadata</span>
                <span className={`font-bold ${getParityColor(overallPowerBIParity)}`}>{overallPowerBIParity}%</span>
              </div>
              <Progress value={overallPowerBIParity} className="h-3" />
            </div>
          </div>
          <div className="mt-6 grid grid-cols-2 md:grid-cols-5 gap-4">
            {categories.map((category) => {
              const { purviewAvg, powerBIAvg } = calculateCategoryParity(category);
              return (
                <div key={category} className="text-center p-3 border rounded-lg" data-testid={`category-summary-${category.toLowerCase().replace(/\s+/g, '-')}`}>
                  <div className="text-sm font-medium mb-2">{category}</div>
                  <div className="flex justify-center gap-3 text-xs">
                    <div>
                      <div className={`font-bold ${getParityColor(purviewAvg)}`}>{purviewAvg}%</div>
                      <div className="text-muted-foreground">Purview</div>
                    </div>
                    <div>
                      <div className={`font-bold ${getParityColor(powerBIAvg)}`}>{powerBIAvg}%</div>
                      <div className="text-muted-foreground">Power BI</div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {categories.map((category) => (
        <Card key={category}>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              {category === "Data Discovery" && <Search className="h-5 w-5 text-violet-500" />}
              {category === "Lineage" && <GitBranch className="h-5 w-5 text-violet-500" />}
              {category === "Governance" && <Shield className="h-5 w-5 text-violet-500" />}
              {category === "Classification" && <Tag className="h-5 w-5 text-violet-500" />}
              {category === "Glossary" && <BookOpen className="h-5 w-5 text-violet-500" />}
              {category}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ScrollArea className="w-full">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[120px]">Feature</TableHead>
                    <TableHead>Qlik Catalog</TableHead>
                    <TableHead>Microsoft Purview</TableHead>
                    <TableHead>Power BI Metadata</TableHead>
                    <TableHead className="w-[80px] text-center">Purview %</TableHead>
                    <TableHead className="w-[80px] text-center">Power BI %</TableHead>
                    <TableHead className="w-[90px]">Complexity</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {featureComparisons
                    .filter(f => f.category === category)
                    .map((feature, idx) => (
                      <TableRow key={idx} data-testid={`row-feature-${feature.feature.toLowerCase().replace(/\s+/g, '-')}`}>
                        <TableCell className="font-medium">{feature.feature}</TableCell>
                        <TableCell className="text-sm">{feature.qlikCatalog}</TableCell>
                        <TableCell className="text-sm">{feature.purview}</TableCell>
                        <TableCell className="text-sm">{feature.powerBI}</TableCell>
                        <TableCell className="text-center">
                          <span className={`font-bold ${getParityColor(feature.purviewParity)}`}>
                            {feature.purviewParity}%
                          </span>
                        </TableCell>
                        <TableCell className="text-center">
                          <span className={`font-bold ${getParityColor(feature.powerBIParity)}`}>
                            {feature.powerBIParity}%
                          </span>
                        </TableCell>
                        <TableCell>{getComplexityBadge(feature.migrationComplexity)}</TableCell>
                      </TableRow>
                    ))}
                </TableBody>
              </Table>
            </ScrollArea>
          </CardContent>
        </Card>
      ))}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ArrowLeftRight className="h-5 w-5 text-violet-500" />
            Entity Type Mappings
          </CardTitle>
          <CardDescription>
            Mapping between Qlik Catalog entities and Microsoft Purview / Power BI types
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ScrollArea className="w-full">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Qlik Entity</TableHead>
                  <TableHead>Purview Type</TableHead>
                  <TableHead>Power BI Type</TableHead>
                  <TableHead>Description</TableHead>
                  <TableHead className="w-[100px]">Automatable</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {entityMappings.map((mapping, idx) => (
                  <TableRow key={idx} data-testid={`row-mapping-${mapping.qlikEntity.toLowerCase().replace(/\s+/g, '-')}`}>
                    <TableCell className="font-medium">{mapping.qlikEntity}</TableCell>
                    <TableCell>
                      <code className="px-2 py-1 bg-muted rounded text-sm">{mapping.purviewType}</code>
                    </TableCell>
                    <TableCell>
                      <code className="px-2 py-1 bg-muted rounded text-sm">{mapping.powerBIType}</code>
                    </TableCell>
                    <TableCell className="text-sm">{mapping.description}</TableCell>
                    <TableCell>
                      {mapping.automatable ? (
                        <Badge className="bg-green-500/10 text-green-600">
                          <CheckCircle2 className="h-3 w-3 mr-1" />
                          Yes
                        </Badge>
                      ) : (
                        <Badge className="bg-yellow-500/10 text-yellow-600">
                          <AlertTriangle className="h-3 w-3 mr-1" />
                          Manual
                        </Badge>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ScrollArea>
        </CardContent>
      </Card>
    </div>
  );
}
