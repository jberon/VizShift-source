import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  CheckCircle,
  AlertTriangle,
  Server,
  Shield,
  Copy,
  FileJson,
  FileText,
  Layers,
  AlertCircle,
  Monitor,
} from "lucide-react";
import { GatewayConfig } from "./types";
import { DATA_SOURCE_TYPES, TROUBLESHOOTING_GUIDE } from "./constants";

interface ReviewStepProps {
  config: GatewayConfig;
  exportConfig: (format: "json" | "markdown") => void;
  copyToClipboard: () => void;
}

export function ReviewStep({ config, exportConfig, copyToClipboard }: ReviewStepProps) {
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold mb-2" data-testid="heading-review">Review & Export Configuration</h2>
        <p className="text-muted-foreground">
          Review your gateway configuration and export for deployment
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card data-testid="card-gateway-overview">
          <CardHeader>
            <CardTitle className="text-lg">Gateway Overview</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex justify-between" data-testid="value-gateway-name">
              <span className="text-muted-foreground">Name</span>
              <span className="font-medium">{config.gatewayName || "Not specified"}</span>
            </div>
            <div className="flex justify-between" data-testid="value-gateway-type">
              <span className="text-muted-foreground">Type</span>
              <Badge>{config.gatewayType === "standard" ? "Standard" : "Personal"}</Badge>
            </div>
            <div className="flex justify-between" data-testid="value-datasources-count">
              <span className="text-muted-foreground">Data Sources</span>
              <span className="font-medium">{config.dataSources.length}</span>
            </div>
            <div className="flex justify-between" data-testid="value-ha-status">
              <span className="text-muted-foreground">High Availability</span>
              <Badge variant={config.haEnabled ? "default" : "secondary"}>
                {config.haEnabled ? "Enabled" : "Disabled"}
              </Badge>
            </div>
          </CardContent>
        </Card>

        <Card data-testid="card-security-performance">
          <CardHeader>
            <CardTitle className="text-lg">Security & Performance</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex justify-between" data-testid="value-security-protocol">
              <span className="text-muted-foreground">Security Protocol</span>
              <Badge variant="outline">{config.securityProtocol.toUpperCase()}</Badge>
            </div>
            <div className="flex justify-between" data-testid="value-refresh-schedule">
              <span className="text-muted-foreground">Refresh Schedule</span>
              <span className="font-medium capitalize">{config.refreshSchedule}</span>
            </div>
            <div className="flex justify-between" data-testid="value-refresh-timeout">
              <span className="text-muted-foreground">Timeout</span>
              <span className="font-medium">{config.refreshTimeout} min</span>
            </div>
            <div className="flex justify-between" data-testid="value-memory-limit">
              <span className="text-muted-foreground">Memory Limit</span>
              <span className="font-medium">{config.memoryLimit} MB</span>
            </div>
          </CardContent>
        </Card>
      </div>

      {config.dataSources.length > 0 && (
        <Card data-testid="card-datasources-summary">
          <CardHeader>
            <CardTitle className="text-lg">Data Sources Summary</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Credential</TableHead>
                  <TableHead>Privacy</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {config.dataSources.map((ds) => (
                  <TableRow key={ds.id} data-testid={`row-datasource-summary-${ds.id}`}>
                    <TableCell className="font-medium">{ds.name}</TableCell>
                    <TableCell>{DATA_SOURCE_TYPES.find(t => t.value === ds.type)?.label}</TableCell>
                    <TableCell>{ds.credentialType}</TableCell>
                    <TableCell><Badge variant="outline">{ds.privacyLevel}</Badge></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Card data-testid="card-best-practices">
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Shield className="h-5 w-5 text-primary" />
            Enterprise Gateway Best Practices Checklist
          </CardTitle>
          <CardDescription>Review these recommendations before deploying your gateway</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-2">
              <h5 className="font-medium flex items-center gap-2">
                <Server className="h-4 w-4 text-blue-500" />
                Infrastructure
              </h5>
              <div className="space-y-1 text-sm">
                <div className="flex items-center gap-2 p-2 rounded bg-muted/50">
                  <Checkbox id="bp-1" data-testid="checkbox-bp-1" />
                  <Label htmlFor="bp-1" className="text-sm cursor-pointer">Use dedicated server (not shared with other apps)</Label>
                </div>
                <div className="flex items-center gap-2 p-2 rounded bg-muted/50">
                  <Checkbox id="bp-2" data-testid="checkbox-bp-2" />
                  <Label htmlFor="bp-2" className="text-sm cursor-pointer">Minimum 8GB RAM for production workloads</Label>
                </div>
                <div className="flex items-center gap-2 p-2 rounded bg-muted/50">
                  <Checkbox id="bp-3" data-testid="checkbox-bp-3" />
                  <Label htmlFor="bp-3" className="text-sm cursor-pointer">SSD storage for optimal performance</Label>
                </div>
              </div>
            </div>
            <div className="space-y-2">
              <h5 className="font-medium flex items-center gap-2">
                <Shield className="h-4 w-4 text-green-500" />
                Security
              </h5>
              <div className="space-y-1 text-sm">
                <div className="flex items-center gap-2 p-2 rounded bg-muted/50">
                  <Checkbox id="bp-4" data-testid="checkbox-bp-4" />
                  <Label htmlFor="bp-4" className="text-sm cursor-pointer">Use service account with minimal permissions</Label>
                </div>
                <div className="flex items-center gap-2 p-2 rounded bg-muted/50">
                  <Checkbox id="bp-5" data-testid="checkbox-bp-5" />
                  <Label htmlFor="bp-5" className="text-sm cursor-pointer">Enable Kerberos SSO for data sources</Label>
                </div>
                <div className="flex items-center gap-2 p-2 rounded bg-muted/50">
                  <Checkbox id="bp-6" data-testid="checkbox-bp-6" />
                  <Label htmlFor="bp-6" className="text-sm cursor-pointer">Store credentials in Azure Key Vault</Label>
                </div>
              </div>
            </div>
            <div className="space-y-2">
              <h5 className="font-medium flex items-center gap-2">
                <Layers className="h-4 w-4 text-purple-500" />
                High Availability
              </h5>
              <div className="space-y-1 text-sm">
                <div className="flex items-center gap-2 p-2 rounded bg-muted/50">
                  <Checkbox id="bp-7" data-testid="checkbox-bp-7" />
                  <Label htmlFor="bp-7" className="text-sm cursor-pointer">Deploy minimum 3 cluster members</Label>
                </div>
                <div className="flex items-center gap-2 p-2 rounded bg-muted/50">
                  <Checkbox id="bp-8" data-testid="checkbox-bp-8" />
                  <Label htmlFor="bp-8" className="text-sm cursor-pointer">Distribute across failure domains</Label>
                </div>
                <div className="flex items-center gap-2 p-2 rounded bg-muted/50">
                  <Checkbox id="bp-9" data-testid="checkbox-bp-9" />
                  <Label htmlFor="bp-9" className="text-sm cursor-pointer">Test failover scenarios quarterly</Label>
                </div>
              </div>
            </div>
            <div className="space-y-2">
              <h5 className="font-medium flex items-center gap-2">
                <Monitor className="h-4 w-4 text-orange-500" />
                Operations
              </h5>
              <div className="space-y-1 text-sm">
                <div className="flex items-center gap-2 p-2 rounded bg-muted/50">
                  <Checkbox id="bp-10" data-testid="checkbox-bp-10" />
                  <Label htmlFor="bp-10" className="text-sm cursor-pointer">Configure alerting for all failure types</Label>
                </div>
                <div className="flex items-center gap-2 p-2 rounded bg-muted/50">
                  <Checkbox id="bp-11" data-testid="checkbox-bp-11" />
                  <Label htmlFor="bp-11" className="text-sm cursor-pointer">Stagger refresh schedules to avoid peak</Label>
                </div>
                <div className="flex items-center gap-2 p-2 rounded bg-muted/50">
                  <Checkbox id="bp-12" data-testid="checkbox-bp-12" />
                  <Label htmlFor="bp-12" className="text-sm cursor-pointer">Document recovery procedures</Label>
                </div>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Export Options</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-3">
            <Button onClick={() => exportConfig("json")} data-testid="button-export-json">
              <FileJson className="h-4 w-4 mr-2" />
              Export as JSON
            </Button>
            <Button onClick={() => exportConfig("markdown")} variant="outline" data-testid="button-export-markdown">
              <FileText className="h-4 w-4 mr-2" />
              Export as Documentation
            </Button>
            <Button onClick={copyToClipboard} variant="outline" data-testid="button-copy-config">
              <Copy className="h-4 w-4 mr-2" />
              Copy to Clipboard
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-yellow-500" />
            Troubleshooting Guide
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Accordion type="single" collapsible className="w-full">
            {TROUBLESHOOTING_GUIDE.map((item, index) => (
              <AccordionItem key={index} value={`item-${index}`}>
                <AccordionTrigger className="text-left" data-testid={`accordion-trouble-${index}`}>
                  <span className="flex items-center gap-2">
                    <AlertCircle className="h-4 w-4 text-destructive" />
                    {item.error}
                  </span>
                </AccordionTrigger>
                <AccordionContent>
                  <div className="space-y-4 pt-2">
                    <div>
                      <h5 className="font-medium mb-2">Possible Causes:</h5>
                      <ul className="space-y-1 text-sm text-muted-foreground">
                        {item.causes.map((cause, i) => (
                          <li key={i} className="flex items-center gap-2">
                            <span className="h-1.5 w-1.5 rounded-full bg-destructive" />
                            {cause}
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <h5 className="font-medium mb-2">Solutions:</h5>
                      <ul className="space-y-1 text-sm text-muted-foreground">
                        {item.solutions.map((solution, i) => (
                          <li key={i} className="flex items-center gap-2">
                            <CheckCircle className="h-4 w-4 text-green-500 flex-shrink-0" />
                            {solution}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </CardContent>
      </Card>
    </div>
  );
}
