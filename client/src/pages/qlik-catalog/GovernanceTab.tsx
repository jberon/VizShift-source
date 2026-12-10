import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import {
  Shield,
  ClipboardCheck,
  Users,
  UserCheck,
  Award,
  Scale,
  Lock,
  FileCheck,
  Info,
  CheckCircle2,
  ArrowRight,
  Workflow,
} from "lucide-react";
import { governancePolicies, stewardshipRoles, certificationWorkflows, complianceItems } from "./data";

interface GovernanceTabProps {
  getComplexityBadge: (complexity: string) => JSX.Element;
  getPriorityBadge: (priority: string) => JSX.Element;
}

export function GovernanceTab({ getComplexityBadge, getPriorityBadge }: GovernanceTabProps) {
  return (
    <div className="space-y-6">
      <Card className="bg-violet-500/10 border-violet-500/20">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-violet-600 dark:text-violet-400">
            <Shield className="h-5 w-5" />
            Governance Alignment
          </CardTitle>
          <CardDescription>
            Data governance policy mapping, stewardship roles, certification workflows, and compliance considerations
          </CardDescription>
        </CardHeader>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ClipboardCheck className="h-5 w-5 text-violet-500" />
            Data Governance Policy Mapping
          </CardTitle>
          <CardDescription>
            Map Qlik Catalog governance policies to Microsoft Purview and Power BI equivalents
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ScrollArea className="w-full">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Qlik Policy</TableHead>
                  <TableHead>Purview Equivalent</TableHead>
                  <TableHead>Power BI Equivalent</TableHead>
                  <TableHead>Migration Path</TableHead>
                  <TableHead className="w-[100px]">Complexity</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {governancePolicies.map((policy, idx) => (
                  <TableRow key={idx} data-testid={`row-policy-${idx}`}>
                    <TableCell className="font-medium">{policy.qlikPolicy}</TableCell>
                    <TableCell className="text-sm">{policy.purviewEquivalent}</TableCell>
                    <TableCell className="text-sm">{policy.powerBIEquivalent}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">{policy.migrationPath}</TableCell>
                    <TableCell>{getComplexityBadge(policy.complexity)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ScrollArea>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users className="h-5 w-5 text-violet-500" />
            Stewardship Role Mapping
          </CardTitle>
          <CardDescription>
            Map Qlik data stewardship roles to Microsoft Purview and Power BI governance roles
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            {stewardshipRoles.map((role, idx) => (
              <div key={idx} className="border rounded-lg p-4" data-testid={`card-role-${role.qlikRole.toLowerCase().replace(/\s+/g, '-')}`}>
                <div className="flex items-start justify-between mb-3 flex-wrap gap-2">
                  <div className="flex items-center gap-2">
                    <UserCheck className="h-5 w-5 text-violet-500" />
                    <span className="font-medium">{role.qlikRole}</span>
                  </div>
                  <div className="flex gap-2 flex-wrap">
                    <Badge className="bg-violet-500/10 text-violet-500">Purview: {role.purviewRole}</Badge>
                    <Badge className="bg-blue-500/10 text-blue-500">Power BI: {role.powerBIRole}</Badge>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <h5 className="text-sm font-medium mb-2">Responsibilities</h5>
                    <ul className="space-y-1">
                      {role.responsibilities.map((resp, respIdx) => (
                        <li key={respIdx} className="flex items-center gap-2 text-sm text-muted-foreground">
                          <CheckCircle2 className="h-3 w-3 text-green-500 shrink-0" />
                          {resp}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <h5 className="text-sm font-medium mb-2">Migration Notes</h5>
                    <p className="text-sm text-muted-foreground">{role.migrationNotes}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Award className="h-5 w-5 text-violet-500" />
            Certification Workflows
          </CardTitle>
          <CardDescription>
            Data certification and approval workflow mappings across platforms
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Accordion type="single" collapsible className="space-y-4">
            {certificationWorkflows.map((workflow, idx) => (
              <AccordionItem key={idx} value={`workflow-${idx}`} className="border rounded-lg px-4">
                <AccordionTrigger data-testid={`accordion-workflow-${idx}`} className="hover:no-underline">
                  <div className="flex items-center gap-3">
                    <Workflow className="h-5 w-5 text-violet-500" />
                    <div className="text-left">
                      <div className="font-medium">{workflow.name}</div>
                      <div className="text-sm text-muted-foreground">{workflow.description}</div>
                    </div>
                  </div>
                </AccordionTrigger>
                <AccordionContent className="pt-4 space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="p-3 bg-muted/50 rounded-lg">
                      <h5 className="text-sm font-medium mb-1">Qlik Process</h5>
                      <p className="text-sm text-muted-foreground">{workflow.qlikProcess}</p>
                    </div>
                    <div className="p-3 bg-violet-500/10 rounded-lg">
                      <h5 className="text-sm font-medium mb-1">Purview Process</h5>
                      <p className="text-sm text-muted-foreground">{workflow.purviewProcess}</p>
                    </div>
                    <div className="p-3 bg-blue-500/10 rounded-lg">
                      <h5 className="text-sm font-medium mb-1">Power BI Process</h5>
                      <p className="text-sm text-muted-foreground">{workflow.powerBIProcess}</p>
                    </div>
                  </div>
                  <div>
                    <h5 className="text-sm font-medium mb-2">Workflow Steps</h5>
                    <div className="flex flex-wrap gap-2">
                      {workflow.steps.map((step, stepIdx) => (
                        <div key={stepIdx} className="flex items-center gap-2">
                          <div className="flex items-center justify-center w-6 h-6 rounded-full bg-violet-500/10 text-violet-500 text-xs font-bold">
                            {stepIdx + 1}
                          </div>
                          <span className="text-sm">{step}</span>
                          {stepIdx < workflow.steps.length - 1 && (
                            <ArrowRight className="h-4 w-4 text-muted-foreground" />
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Scale className="h-5 w-5 text-violet-500" />
            Compliance Considerations
          </CardTitle>
          <CardDescription>
            Regulatory compliance feature mapping and gap analysis
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            {complianceItems.map((item, idx) => (
              <div key={idx} className="border rounded-lg p-4" data-testid={`card-compliance-${item.regulation.toLowerCase()}`}>
                <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
                  <div className="flex items-center gap-2">
                    <Lock className="h-5 w-5 text-violet-500" />
                    <span className="font-medium text-lg">{item.regulation}</span>
                  </div>
                  {getPriorityBadge(item.priority)}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
                  <div>
                    <h5 className="text-sm font-medium mb-2 flex items-center gap-2">
                      <Badge variant="outline">Qlik Catalog</Badge>
                    </h5>
                    <ul className="space-y-1">
                      {item.qlikFeatures.map((feature, fIdx) => (
                        <li key={fIdx} className="flex items-center gap-2 text-sm text-muted-foreground">
                          <FileCheck className="h-3 w-3 text-green-500 shrink-0" />
                          {feature}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <h5 className="text-sm font-medium mb-2 flex items-center gap-2">
                      <Badge className="bg-violet-500/10 text-violet-500 border-violet-500/20">Purview</Badge>
                    </h5>
                    <ul className="space-y-1">
                      {item.purviewFeatures.map((feature, fIdx) => (
                        <li key={fIdx} className="flex items-center gap-2 text-sm text-muted-foreground">
                          <FileCheck className="h-3 w-3 text-violet-500 shrink-0" />
                          {feature}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <h5 className="text-sm font-medium mb-2 flex items-center gap-2">
                      <Badge className="bg-blue-500/10 text-blue-500 border-blue-500/20">Power BI</Badge>
                    </h5>
                    <ul className="space-y-1">
                      {item.powerBIFeatures.map((feature, fIdx) => (
                        <li key={fIdx} className="flex items-center gap-2 text-sm text-muted-foreground">
                          <FileCheck className="h-3 w-3 text-blue-500 shrink-0" />
                          {feature}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
                <div className="p-3 bg-muted/50 rounded-lg">
                  <h5 className="text-sm font-medium mb-1 flex items-center gap-2">
                    <Info className="h-4 w-4 text-violet-500" />
                    Gap Analysis
                  </h5>
                  <p className="text-sm text-muted-foreground">{item.gapAnalysis}</p>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
