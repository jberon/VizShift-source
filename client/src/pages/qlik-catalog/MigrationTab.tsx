import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  ArrowRight,
  Database,
  GitBranch,
  Tag,
  CheckCircle2,
  Link2,
  Server,
  Lightbulb,
} from "lucide-react";
import { purviewMigrationSteps, classificationMappings, bestPractices } from "./data";

export function MigrationTab() {
  return (
    <div className="space-y-6">
      <Card className="bg-violet-500/10 border-violet-500/20">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-violet-600 dark:text-violet-400">
            <ArrowRight className="h-5 w-5" />
            Purview Migration Guide
          </CardTitle>
          <CardDescription>
            Step-by-step guide for importing Qlik Catalog metadata into Microsoft Purview with Power BI integration
          </CardDescription>
        </CardHeader>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {purviewMigrationSteps.map((phase, idx) => (
          <Card key={idx}>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <div className="flex items-center justify-center w-8 h-8 rounded-full bg-violet-500/10 text-violet-500 font-bold text-sm">
                  {idx + 1}
                </div>
                {phase.phase}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="space-y-2">
                {phase.steps.map((step, stepIdx) => (
                  <li key={stepIdx} className="flex items-start gap-2">
                    <CheckCircle2 className="h-4 w-4 text-violet-500 mt-0.5 shrink-0" />
                    <span className="text-sm">{step}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Tag className="h-5 w-5 text-violet-500" />
            Classification Mapping
          </CardTitle>
          <CardDescription>
            Map Qlik Catalog classifications to Microsoft Purview and Power BI sensitivity labels
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Qlik Classification</TableHead>
                <TableHead>
                  <ArrowRight className="h-4 w-4 inline mr-2" />
                  Purview Label
                </TableHead>
                <TableHead>
                  <ArrowRight className="h-4 w-4 inline mr-2" />
                  Power BI Label
                </TableHead>
                <TableHead>Sensitivity Level</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {classificationMappings.map((mapping, idx) => (
                <TableRow key={idx} data-testid={`row-classification-${mapping.qlik.toLowerCase()}`}>
                  <TableCell>
                    <Badge variant="outline">{mapping.qlik}</Badge>
                  </TableCell>
                  <TableCell>
                    <Badge className="bg-violet-500/10 text-violet-500">{mapping.purview}</Badge>
                  </TableCell>
                  <TableCell>
                    <Badge className="bg-blue-500/10 text-blue-500">{mapping.powerBI}</Badge>
                  </TableCell>
                  <TableCell className="text-sm">{mapping.sensitivityLevel}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <GitBranch className="h-5 w-5 text-violet-500" />
            Lineage Preservation Strategies
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 border rounded-lg">
              <div className="flex items-center gap-2 mb-2">
                <Database className="h-5 w-5 text-violet-500" />
                <span className="font-medium">Process Entities</span>
              </div>
              <p className="text-sm text-muted-foreground">
                Create Purview Process entities to represent ETL transformations and data flows from Qlik.
              </p>
            </div>
            <div className="p-4 border rounded-lg">
              <div className="flex items-center gap-2 mb-2">
                <Link2 className="h-5 w-5 text-violet-500" />
                <span className="font-medium">Column-Level Mapping</span>
              </div>
              <p className="text-sm text-muted-foreground">
                Preserve column-to-column lineage relationships using Purview's column lineage API.
              </p>
            </div>
            <div className="p-4 border rounded-lg">
              <div className="flex items-center gap-2 mb-2">
                <Server className="h-5 w-5 text-violet-500" />
                <span className="font-medium">Power BI Integration</span>
              </div>
              <p className="text-sm text-muted-foreground">
                Connect Power BI datasets to Purview for unified lineage view from source to report.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Lightbulb className="h-5 w-5 text-violet-500" />
            Best Practices
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {bestPractices.map((section, idx) => (
              <div key={idx} className="space-y-3">
                <h4 className="font-medium flex items-center gap-2">
                  <Badge variant="outline" className="bg-violet-500/10 text-violet-500 border-violet-500/20">
                    {section.category}
                  </Badge>
                </h4>
                <ul className="space-y-2">
                  {section.practices.map((practice, practiceIdx) => (
                    <li key={practiceIdx} className="flex items-start gap-2 text-sm">
                      <CheckCircle2 className="h-4 w-4 text-green-500 mt-0.5 shrink-0" />
                      <span>{practice}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
