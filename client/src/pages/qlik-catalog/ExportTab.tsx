import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import {
  Download,
  FileText,
  Copy,
} from "lucide-react";
import { exportSteps } from "./data";

interface ExportTabProps {
  copyToClipboard: (text: string, description: string) => void;
  downloadTemplate: () => void;
}

export function ExportTab({ copyToClipboard, downloadTemplate }: ExportTabProps) {
  return (
    <div className="space-y-6">
      <Card className="bg-violet-500/10 border-violet-500/20">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-violet-600 dark:text-violet-400">
            <Download className="h-5 w-5" />
            Metadata Export Guide
          </CardTitle>
          <p className="text-sm text-muted-foreground">
            Steps to export metadata from Qlik Catalog with API endpoints and sample scripts
          </p>
        </CardHeader>
      </Card>

      <div className="flex gap-4 mb-4 flex-wrap">
        <Button onClick={downloadTemplate} data-testid="button-download-template">
          <FileText className="h-4 w-4 mr-2" />
          Download Data Dictionary Template
        </Button>
      </div>

      <Accordion type="single" collapsible className="space-y-4">
        {exportSteps.map((step) => (
          <AccordionItem key={step.step} value={`step-${step.step}`} className="border rounded-lg px-4">
            <AccordionTrigger data-testid={`accordion-export-step-${step.step}`} className="hover:no-underline">
              <div className="flex items-center gap-4">
                <div className="flex items-center justify-center w-8 h-8 rounded-full bg-violet-500/10 text-violet-500 font-bold">
                  {step.step}
                </div>
                <div className="text-left">
                  <div className="font-medium">{step.title}</div>
                  <div className="text-sm text-muted-foreground">{step.description}</div>
                </div>
              </div>
            </AccordionTrigger>
            <AccordionContent className="pt-4 space-y-4">
              {step.endpoint && (
                <div className="flex items-center gap-2">
                  <Badge variant="secondary">Endpoint</Badge>
                  <code className="px-2 py-1 bg-muted rounded text-sm">{step.endpoint}</code>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => copyToClipboard(step.endpoint!, "Endpoint copied")}
                    data-testid={`button-copy-endpoint-${step.step}`}
                  >
                    <Copy className="h-4 w-4" />
                  </Button>
                </div>
              )}
              {step.format && (
                <div className="flex items-center gap-2">
                  <Badge variant="secondary">Format</Badge>
                  <span className="text-sm">{step.format}</span>
                </div>
              )}
              {step.codeExample && (
                <div className="relative">
                  <div className="flex items-center justify-between mb-2">
                    <Badge className="bg-violet-500/10 text-violet-500">Python Example</Badge>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => copyToClipboard(step.codeExample!, "Code copied")}
                      data-testid={`button-copy-code-${step.step}`}
                    >
                      <Copy className="h-4 w-4 mr-2" />
                      Copy
                    </Button>
                  </div>
                  <ScrollArea className="h-[300px]">
                    <pre className="p-4 bg-muted rounded-lg text-sm overflow-x-auto">
                      <code>{step.codeExample}</code>
                    </pre>
                  </ScrollArea>
                </div>
              )}
            </AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileText className="h-5 w-5 text-violet-500" />
            Export Formats
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 border rounded-lg">
              <div className="flex items-center gap-2 mb-2">
                <Badge className="bg-blue-500/10 text-blue-500">JSON</Badge>
                <span className="font-medium">Recommended</span>
              </div>
              <p className="text-sm text-muted-foreground">
                Full fidelity export with nested relationships, lineage, and all metadata attributes. Best for API-based migration.
              </p>
            </div>
            <div className="p-4 border rounded-lg">
              <div className="flex items-center gap-2 mb-2">
                <Badge className="bg-green-500/10 text-green-500">CSV</Badge>
                <span className="font-medium">Tabular Data</span>
              </div>
              <p className="text-sm text-muted-foreground">
                Flat file export for simple datasets. Useful for manual review and Excel-based validation.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
