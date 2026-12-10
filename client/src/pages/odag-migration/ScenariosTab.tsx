import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  CheckCircle,
  ArrowRight,
  Lightbulb,
  FileSpreadsheet,
  Users,
  TrendingUp,
  Code,
} from "lucide-react";

export function ScenariosTab() {
  return (
    <div className="space-y-6">
      <div className="grid gap-6 md:grid-cols-2">
        <Card data-testid="card-scenario-sales">
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-md bg-blue-500">
                <TrendingUp className="h-5 w-5 text-white" />
              </div>
              <div>
                <CardTitle className="text-base">Sales Detail On-Demand</CardTitle>
                <CardDescription>Large retail sales analysis scenario</CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <h4 className="text-sm font-semibold">Current Qlik ODAG Setup</h4>
              <ul className="text-sm text-muted-foreground space-y-1">
                <li>Selection App shows sales summaries by region, product, time</li>
                <li>Template App loads individual transactions for selected filters</li>
                <li>500M+ total records, typically 50K-500K per generation</li>
                <li>Users need ad-hoc transaction-level analysis</li>
              </ul>
            </div>
            <Separator />
            <div className="space-y-2">
              <h4 className="text-sm font-semibold flex items-center gap-2">
                <ArrowRight className="h-4 w-4" />
                Power BI Migration Approach
              </h4>
              <Badge className="mb-2">DirectQuery + Aggregations</Badge>
              <ul className="text-sm text-muted-foreground space-y-1">
                <li>Create aggregation tables for Region, Product, Month levels</li>
                <li>DirectQuery connection to transaction detail</li>
                <li>Drill-through pages for transaction exploration</li>
                <li>Estimated effort: 10-12 days</li>
              </ul>
            </div>
          </CardContent>
        </Card>

        <Card data-testid="card-scenario-patient">
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-md bg-green-500">
                <Users className="h-5 w-5 text-white" />
              </div>
              <div>
                <CardTitle className="text-base">Patient Records Drill-Down</CardTitle>
                <CardDescription>Healthcare analytics scenario</CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <h4 className="text-sm font-semibold">Current Qlik ODAG Setup</h4>
              <ul className="text-sm text-muted-foreground space-y-1">
                <li>Selection App provides patient cohort filtering</li>
                <li>Template App shows detailed patient encounter history</li>
                <li>Enterprise compliance requires strict data access controls</li>
                <li>Real-time data needed for clinical decisions</li>
              </ul>
            </div>
            <Separator />
            <div className="space-y-2">
              <h4 className="text-sm font-semibold flex items-center gap-2">
                <ArrowRight className="h-4 w-4" />
                Power BI Migration Approach
              </h4>
              <Badge className="mb-2">Drill-Through + DirectQuery + RLS</Badge>
              <ul className="text-sm text-muted-foreground space-y-1">
                <li>DirectQuery to EHR database with row-level security</li>
                <li>Cohort summary page with patient drill-through</li>
                <li>Implement role-based access matching Qlik Section Access</li>
                <li>Estimated effort: 8-10 days</li>
              </ul>
            </div>
          </CardContent>
        </Card>

        <Card data-testid="card-scenario-financial">
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-md bg-purple-500">
                <FileSpreadsheet className="h-5 w-5 text-white" />
              </div>
              <div>
                <CardTitle className="text-base">Financial Transaction Detail</CardTitle>
                <CardDescription>Banking/Finance export scenario</CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <h4 className="text-sm font-semibold">Current Qlik ODAG Setup</h4>
              <ul className="text-sm text-muted-foreground space-y-1">
                <li>Users select date range, accounts, transaction types</li>
                <li>Template App exports transaction details to Excel</li>
                <li>Often generates 1M+ row exports for reconciliation</li>
                <li>Monthly close process requires formatted reports</li>
              </ul>
            </div>
            <Separator />
            <div className="space-y-2">
              <h4 className="text-sm font-semibold flex items-center gap-2">
                <ArrowRight className="h-4 w-4" />
                Power BI Migration Approach
              </h4>
              <Badge className="mb-2">Paginated Reports</Badge>
              <ul className="text-sm text-muted-foreground space-y-1">
                <li>Create Paginated Report matching ODAG template layout</li>
                <li>Parameterized queries for date/account selection</li>
                <li>Configure scheduled delivery for monthly reports</li>
                <li>Estimated effort: 7-9 days</li>
              </ul>
            </div>
          </CardContent>
        </Card>

        <Card data-testid="card-scenario-dynamic">
          <CardHeader>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-md bg-orange-500">
                <Code className="h-5 w-5 text-white" />
              </div>
              <div>
                <CardTitle className="text-base">Dynamic Report Generation</CardTitle>
                <CardDescription>Multi-tenant SaaS scenario</CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <h4 className="text-sm font-semibold">Current Qlik ODAG Setup</h4>
              <ul className="text-sm text-muted-foreground space-y-1">
                <li>Each client triggers custom report generation</li>
                <li>Template App customized per client data scope</li>
                <li>Hundreds of apps generated dynamically</li>
                <li>Integration with custom portal application</li>
              </ul>
            </div>
            <Separator />
            <div className="space-y-2">
              <h4 className="text-sm font-semibold flex items-center gap-2">
                <ArrowRight className="h-4 w-4" />
                Power BI Migration Approach
              </h4>
              <Badge className="mb-2">Power BI Embedded + REST API</Badge>
              <ul className="text-sm text-muted-foreground space-y-1">
                <li>Power BI Embedded for custom app integration</li>
                <li>REST API for programmatic dataset/report creation</li>
                <li>Row-level security for multi-tenant data isolation</li>
                <li>Estimated effort: 15-20 days</li>
              </ul>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Lightbulb className="h-5 w-5 text-primary" />
            Best Practices for ODAG Migration
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-6 md:grid-cols-2">
            <div className="space-y-3">
              <h4 className="font-semibold">Before Migration</h4>
              <ul className="space-y-2 text-sm text-muted-foreground">
                <li className="flex items-start gap-2">
                  <CheckCircle className="h-4 w-4 mt-0.5 text-green-500 shrink-0" />
                  Document all ODAG configurations and usage patterns
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle className="h-4 w-4 mt-0.5 text-green-500 shrink-0" />
                  Analyze row estimation formulas and actual generation volumes
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle className="h-4 w-4 mt-0.5 text-green-500 shrink-0" />
                  Identify common selection patterns from usage logs
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle className="h-4 w-4 mt-0.5 text-green-500 shrink-0" />
                  Assess source database capacity for DirectQuery load
                </li>
              </ul>
            </div>
            <div className="space-y-3">
              <h4 className="font-semibold">During Migration</h4>
              <ul className="space-y-2 text-sm text-muted-foreground">
                <li className="flex items-start gap-2">
                  <CheckCircle className="h-4 w-4 mt-0.5 text-green-500 shrink-0" />
                  Start with lower-risk, simpler ODAG configurations
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle className="h-4 w-4 mt-0.5 text-green-500 shrink-0" />
                  Validate data accuracy between Qlik and Power BI outputs
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle className="h-4 w-4 mt-0.5 text-green-500 shrink-0" />
                  Performance test with expected concurrent user load
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle className="h-4 w-4 mt-0.5 text-green-500 shrink-0" />
                  Run parallel operations during transition period
                </li>
              </ul>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
