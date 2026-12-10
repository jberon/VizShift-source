import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Link2,
  Zap,
  Copy,
  Webhook,
} from "lucide-react";
import { integrationPatterns } from "./data";

interface IntegrationTabProps {
  copyToClipboard: (text: string, description: string) => void;
  getComplexityBadge: (complexity: string) => JSX.Element;
}

export function IntegrationTab({ copyToClipboard, getComplexityBadge }: IntegrationTabProps) {
  return (
    <div className="space-y-6">
      <Card className="bg-violet-500/10 border-violet-500/20">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-violet-600 dark:text-violet-400">
            <Link2 className="h-5 w-5" />
            Integration Patterns
          </CardTitle>
          <CardDescription>
            Synchronization patterns for maintaining consistency between Qlik Catalog and Microsoft Purview during migration
          </CardDescription>
        </CardHeader>
      </Card>

      <div className="space-y-6">
        {integrationPatterns.map((pattern, idx) => (
          <Card key={idx}>
            <CardHeader>
              <div className="flex items-center justify-between flex-wrap gap-2">
                <CardTitle className="flex items-center gap-2">
                  <Zap className="h-5 w-5 text-violet-500" />
                  {pattern.name}
                </CardTitle>
                {getComplexityBadge(pattern.complexity)}
              </div>
              <CardDescription>{pattern.description}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center gap-2">
                <Badge variant="secondary">Use Case</Badge>
                <span className="text-sm">{pattern.useCase}</span>
              </div>
              <div className="relative">
                <div className="flex items-center justify-between mb-2">
                  <Badge className="bg-violet-500/10 text-violet-500">Python Example</Badge>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => copyToClipboard(pattern.codeExample, "Code copied")}
                    data-testid={`button-copy-pattern-${idx}`}
                  >
                    <Copy className="h-4 w-4 mr-2" />
                    Copy
                  </Button>
                </div>
                <ScrollArea className="h-[350px]">
                  <pre className="p-4 bg-muted rounded-lg text-sm overflow-x-auto">
                    <code>{pattern.codeExample}</code>
                  </pre>
                </ScrollArea>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Webhook className="h-5 w-5 text-violet-500" />
            Webhook Events
          </CardTitle>
          <CardDescription>
            Available webhook events from Qlik Catalog for real-time synchronization
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 border rounded-lg">
              <div className="flex items-center gap-2 mb-2">
                <Badge className="bg-green-500/10 text-green-500">asset.created</Badge>
              </div>
              <p className="text-sm text-muted-foreground">
                Triggered when new data asset is cataloged. Use to create corresponding entity in Purview.
              </p>
            </div>
            <div className="p-4 border rounded-lg">
              <div className="flex items-center gap-2 mb-2">
                <Badge className="bg-blue-500/10 text-blue-500">asset.updated</Badge>
              </div>
              <p className="text-sm text-muted-foreground">
                Fired on metadata changes. Sync updated properties to Purview entity attributes.
              </p>
            </div>
            <div className="p-4 border rounded-lg">
              <div className="flex items-center gap-2 mb-2">
                <Badge className="bg-yellow-500/10 text-yellow-500">classification.assigned</Badge>
              </div>
              <p className="text-sm text-muted-foreground">
                Triggered when classification is applied. Map to Purview classification or sensitivity label.
              </p>
            </div>
            <div className="p-4 border rounded-lg">
              <div className="flex items-center gap-2 mb-2">
                <Badge className="bg-violet-500/10 text-violet-500">lineage.updated</Badge>
              </div>
              <p className="text-sm text-muted-foreground">
                Fired on lineage changes. Update Process entities and relationships in Purview.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
