import { useState } from "react";
import { Link } from "wouter";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  Upload,
  ListTodo,
  Database,
  Network,
  Code2,
  Calendar,
  History,
  FileText,
  Settings,
  AlertTriangle,
  CheckCircle,
  Info,
  BookOpen,
  Zap,
  Shield,
  ArrowRight,
  Bot,
  UserCheck,
  XCircle,
  Clock,
} from "lucide-react";

const sections = [
  { id: "getting-started", label: "Getting Started", icon: BookOpen },
  { id: "automation-scope", label: "Automation Scope", icon: Bot },
  { id: "features", label: "Features Guide", icon: Zap },
  { id: "api", label: "API Reference", icon: Code2 },
  { id: "best-practices", label: "Best Practices", icon: CheckCircle },
  { id: "compliance", label: "Compliance", icon: Shield },
  { id: "guides", label: "Guides & References", icon: BookOpen },
];

const referenceGuides = [
  { title: "Gateway Configuration", url: "/gateway-configuration", detail: "On-prem data gateway setup, clustering, and refresh scheduling." },
  { title: "XMLA / ALM", url: "/xmla-alm", detail: "XMLA endpoints and Application Lifecycle Management for Power BI." },
  { title: "Large Datasets", url: "/large-datasets", detail: "Large-model storage, aggregations, and hybrid tables." },
  { title: "Lakehouse Patterns", url: "/lakehouse-patterns", detail: "Microsoft Fabric Lakehouse / OneLake design patterns." },
  { title: "Data Movement to Fabric", url: "/data-movement-guide", detail: "Moving the data behind QVD mappings into Fabric with Copy jobs: setup, access checks, duplicate-safe creation, and failure recovery." },
  { title: "Real-Time Analytics", url: "/realtime-analytics", detail: "Streaming, Eventstream, and real-time dashboards in Fabric." },
  { title: "Copilot Integration", url: "/copilot-integration", detail: "Enabling and governing Copilot for Power BI and Fabric." },
  { title: "Qlik Catalog", url: "/qlik-catalog", detail: "Qlik Catalog vs Power BI governance and data-dictionary export." },
  { title: "How QVDs Convert", url: "/qvd-conversion-guide", detail: "Standalone vs in-app QVDs, the three conversion outcomes, and fixing placeholders." },
  { title: "External Tools", url: "/external-tools", detail: "Tabular Editor, DAX Studio, ALM Toolkit, and the external-tools workflow." },
  { title: "API Integration", url: "/api-integration", detail: "REST API patterns for automating VizShift and Power BI." },
];

const automatedItems = [
  { title: "Source parsing", detail: "QVD, QVW, QVF files: data model, fields, expressions, dependencies extracted." },
  { title: "Type mapping", detail: "Qlik types (Dual/Date/Money/Number/Text) deterministically mapped to Power BI types." },
  { title: "Dependency graph", detail: "Cross-app dependencies between QVDs, apps, and expressions computed and visualized." },
  { title: "Expression translation", detail: "Standard Set Analysis, AGGR, inter-record (Above/Below/Peek/Previous), script functions, master measures. Coverage is counted per app in the conversion report — there is deliberately no universal percentage." },
  { title: "Section Access → RLS", detail: "Qlik section access tables converted to Power BI RLS DAX rules per role." },
  { title: "PBIX generation", detail: ".pbix output validated structurally (archive layout, data model schema, report layout). Opening and refreshing in Power BI Desktop is a pilot verification step, not yet evidenced." },
  { title: "Confidence + complexity scoring", detail: "Every expression gets a 0-100 score and a complexity bucket so reviewers know where to focus." },
  { title: "Translation report", detail: "Per-job JSON/CSV report with every expression, translation, confidence, warnings." },
  { title: "Tamper-evident audit log", detail: "Every action hash-chained for compliance forensics." },
];

const flaggedItems = [
  { title: "P() and E() functions", detail: "Possible/excluded value sets — DAX has no direct analog, semantics need confirmation." },
  { title: "Alternate-state references", detail: "Power BI has no native alternate states; converted via calculation-group pattern that needs validation." },
  { title: "Wildcard search inside Set Analysis", detail: "DAX SEARCH() has different null behavior than Qlik wildcards." },
  { title: "Set algebra against state names", detail: "Same root cause as alternate states — needs a different modeling approach." },
  { title: "Variable expansion $(…)", detail: "Runtime-resolved; the engine cannot statically determine the substitution." },
  { title: "Anything scoring < 60/100", detail: "Flagged regardless of pattern, because either complexity is high or no strong pattern matched." },
];

const manualItems = [
  { title: "Visual layout & styling", detail: "Power BI charts have different libraries; every dashboard needs hands-on polish in Power BI Desktop — how much depends on the app and your team." },
  { title: "No-1:1 chart types", detail: "Combo charts, Mekko charts, custom-extension visuals need a substitute picked by hand." },
  { title: "Custom Qlik extensions", detail: "Third-party / in-house JS extensions — replace with native Power BI visuals or AppSource." },
  { title: "NPrinting reports", detail: "Migrate to Power BI Paginated Reports (Report Builder) as a separate workstream." },
  { title: "Mashup integrations", detail: "Re-implement against Power BI Embedded." },
  { title: "Star-schema redesign", detail: "Synthetic keys, circular refs, flat-file patterns — flagged in complexity score, but redesign is human." },
  { title: "User Acceptance Testing", detail: "Compare key numbers against the Qlik source for at least one full reporting period before sign-off." },
  { title: "Cutover communication", detail: "Notifying users, training, retiring the Qlik app, redirecting bookmarks — all human." },
];

export default function Documentation() {
  const initialSection = (() => {
    if (typeof window === "undefined") return "getting-started";
    const params = new URLSearchParams(window.location.search);
    return params.get("section") ?? "getting-started";
  })();
  const [activeSection, setActiveSection] = useState(initialSection);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Documentation</h1>
        <p className="text-muted-foreground">
          Comprehensive guide to using VizShift for enterprise Qlik to Power BI migrations
        </p>
      </div>

      <Tabs value={activeSection} onValueChange={setActiveSection}>
        <TabsList className="flex-wrap h-auto gap-1">
          {sections.map((section) => (
            <TabsTrigger
              key={section.id}
              value={section.id}
              className="gap-2"
              data-testid={`tab-${section.id}`}
            >
              <section.icon className="h-4 w-4" />
              {section.label}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="guides" className="space-y-6 mt-6">
          <Card data-testid="card-guides">
            <CardHeader>
              <CardTitle>Guides & References</CardTitle>
              <CardDescription>
                In-depth reference guides for Power BI and Microsoft Fabric migration
                patterns. These were previously scattered across the sidebar — they now
                live here, in one place.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                {referenceGuides.map((g) => (
                  <Link key={g.url} href={g.url} data-testid={`link-guide${g.url}`}>
                    <Card className="h-full hover-elevate cursor-pointer">
                      <CardContent className="p-4">
                        <div className="flex items-start justify-between gap-2">
                          <div className="font-medium text-sm">{g.title}</div>
                          <ArrowRight className="h-4 w-4 text-muted-foreground flex-shrink-0" />
                        </div>
                        <p className="text-sm text-muted-foreground mt-1">{g.detail}</p>
                      </CardContent>
                    </Card>
                  </Link>
                ))}
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="automation-scope" className="space-y-6 mt-6">
          <Card data-testid="card-automation-scope-overview">
            <CardHeader>
              <CardTitle>What's automated, what needs a human</CardTitle>
              <CardDescription>
                A reality check for stakeholders, project sponsors, and the migration team.
                Read this before committing a wave to production.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="rounded-lg border bg-muted/30 p-4">
                <p className="text-sm leading-relaxed">
                  VizShift converts the <strong>mechanical share</strong> of each Qlik
                  dashboard to Power BI automatically and gives your team a prioritized
                  review queue for the <strong>judgment calls</strong>. How big each share
                  is depends on the app — the conversion report counts it exactly, per app,
                  instead of quoting a universal percentage. It is not a one-click migration
                  tool, by design — silent guesses on revenue-impacting semantics are not
                  acceptable in a regulated healthcare environment.
                </p>
              </div>
              <div className="grid gap-4 md:grid-cols-3">
                <div className="rounded-lg border border-chart-2/30 bg-chart-2/5 p-4 text-center">
                  <Bot className="h-6 w-6 mx-auto text-chart-2 mb-2" />
                  <div className="text-lg font-bold">Counted per app</div>
                  <div className="text-sm text-muted-foreground">The automated share comes from your conversion report, not a brochure figure</div>
                </div>
                <div className="rounded-lg border border-chart-4/30 bg-chart-4/5 p-4 text-center">
                  <UserCheck className="h-6 w-6 mx-auto text-chart-4 mb-2" />
                  <div className="text-lg font-bold">Flagged, never silent</div>
                  <div className="text-sm text-muted-foreground">Anything below full confidence lands in the review queue as a named item</div>
                </div>
                <div className="rounded-lg border p-4 text-center">
                  <Clock className="h-6 w-6 mx-auto text-muted-foreground mb-2" />
                  <div className="text-lg font-bold">Measured, not asserted</div>
                  <div className="text-sm text-muted-foreground">Effort savings vs. manual rebuild are measured on your apps during the pilot</div>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card data-testid="card-automated">
            <CardHeader>
              <div className="flex items-center gap-2">
                <CheckCircle className="h-5 w-5 text-chart-2" />
                <CardTitle>Fully automated</CardTitle>
              </div>
              <CardDescription>
                These run with no human input required and you can trust the output.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid gap-3 md:grid-cols-2">
                {automatedItems.map((item) => (
                  <div
                    key={item.title}
                    className="flex items-start gap-3 p-3 rounded-lg border"
                    data-testid={`item-automated-${item.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
                  >
                    <CheckCircle className="h-5 w-5 text-chart-2 mt-0.5 flex-shrink-0" />
                    <div>
                      <div className="font-medium text-sm">{item.title}</div>
                      <p className="text-sm text-muted-foreground">{item.detail}</p>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card data-testid="card-flagged">
            <CardHeader>
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 text-chart-4" />
                <CardTitle>Translated but flagged for human review</CardTitle>
              </div>
              <CardDescription>
                The engine produces a best-effort DAX translation, but a reviewer must
                confirm the semantics before the dashboard is trusted in production.
                These show up in the Validation page as a queue.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid gap-3 md:grid-cols-2">
                {flaggedItems.map((item) => (
                  <div
                    key={item.title}
                    className="flex items-start gap-3 p-3 rounded-lg border border-chart-4/30 bg-chart-4/5"
                    data-testid={`item-flagged-${item.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
                  >
                    <AlertTriangle className="h-5 w-5 text-chart-4 mt-0.5 flex-shrink-0" />
                    <div>
                      <div className="font-medium text-sm">{item.title}</div>
                      <p className="text-sm text-muted-foreground">{item.detail}</p>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card data-testid="card-manual">
            <CardHeader>
              <div className="flex items-center gap-2">
                <XCircle className="h-5 w-5 text-destructive" />
                <CardTitle>Not automated — humans own these end-to-end</CardTitle>
              </div>
              <CardDescription>
                Intentionally outside the tool's scope. Plan for these as separate
                workstreams in your migration project.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid gap-3 md:grid-cols-2">
                {manualItems.map((item) => (
                  <div
                    key={item.title}
                    className="flex items-start gap-3 p-3 rounded-lg border"
                    data-testid={`item-manual-${item.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
                  >
                    <XCircle className="h-5 w-5 text-destructive mt-0.5 flex-shrink-0" />
                    <div>
                      <div className="font-medium text-sm">{item.title}</div>
                      <p className="text-sm text-muted-foreground">{item.detail}</p>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card data-testid="card-timeline">
            <CardHeader>
              <CardTitle>The shape of a single dashboard migration</CardTitle>
              <CardDescription>
                The steps are fixed; the hours are not — they scale with each app's flag count.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                {[
                  { step: "Upload + automated conversion", hours: "Machine time — not your team's" },
                  { step: "Review flagged expressions", hours: "Sized by your app's flag count" },
                  { step: "Visual polish in Power BI Desktop", hours: "Team-dependent" },
                  { step: "RLS validation with test users", hours: "Team-dependent" },
                  { step: "UAT with business owner", hours: "Scheduled with the business" },
                ].map((row) => (
                  <div
                    key={row.step}
                    className="flex items-center justify-between p-3 rounded-lg border"
                    data-testid={`row-timeline-${row.step.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
                  >
                    <span className="text-sm">{row.step}</span>
                    <Badge variant="secondary">{row.hours}</Badge>
                  </div>
                ))}
                <div className="flex items-center justify-between p-3 rounded-lg border-2 border-primary bg-primary/5 mt-2">
                  <span className="font-semibold">Where the hours go</span>
                  <Badge className="text-base">The review queue</Badge>
                </div>
              </div>
              <p className="text-sm text-muted-foreground mt-4 leading-relaxed">
                Per-dashboard effort is dominated by the flagged-expression review, and the
                conversion report sizes that queue exactly for each app. VizShift deliberately
                publishes no universal hours-saved or calendar figure — pinning those numbers
                down on your own apps is what the pilot is for.
              </p>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="getting-started" className="space-y-6 mt-6">
          <Card>
            <CardHeader>
              <CardTitle>Welcome to VizShift</CardTitle>
              <CardDescription>
                Get up and running with your first dashboard conversion
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-4">
                <h3 className="text-lg font-semibold">Quick Start Guide</h3>
                <div className="grid gap-4 md:grid-cols-3">
                  <Card className="bg-muted/50">
                    <CardHeader className="pb-2">
                      <Badge className="w-fit mb-2">Step 1</Badge>
                      <CardTitle className="text-base">Upload Files</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p className="text-sm text-muted-foreground">
                        Navigate to Upload Files and drag-and-drop your QVD, QVW, or QVF files.
                        Set priority, department, and category for organization.
                      </p>
                    </CardContent>
                  </Card>
                  <Card className="bg-muted/50">
                    <CardHeader className="pb-2">
                      <Badge className="w-fit mb-2">Step 2</Badge>
                      <CardTitle className="text-base">Monitor Queue</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p className="text-sm text-muted-foreground">
                        Watch the Conversion Queue for progress. Critical priority jobs
                        process first. View status and any conversion notes.
                      </p>
                    </CardContent>
                  </Card>
                  <Card className="bg-muted/50">
                    <CardHeader className="pb-2">
                      <Badge className="w-fit mb-2">Step 3</Badge>
                      <CardTitle className="text-base">Download Results</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p className="text-sm text-muted-foreground">
                        Download converted PBIX files and auto-generated README documentation.
                        Bulk download all completed jobs as ZIP.
                      </p>
                    </CardContent>
                  </Card>
                </div>
              </div>

              <div className="space-y-4">
                <h3 className="text-lg font-semibold">Supported File Types</h3>
                <div className="grid gap-4 md:grid-cols-3">
                  <div className="flex items-start gap-3 p-4 rounded-lg border">
                    <FileText className="h-5 w-5 text-primary mt-0.5" />
                    <div>
                      <p className="font-medium">QVD Files</p>
                      <p className="text-sm text-muted-foreground">Qlik data files with table data</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3 p-4 rounded-lg border">
                    <FileText className="h-5 w-5 text-primary mt-0.5" />
                    <div>
                      <p className="font-medium">QVW Files</p>
                      <p className="text-sm text-muted-foreground">QlikView documents</p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3 p-4 rounded-lg border">
                    <FileText className="h-5 w-5 text-primary mt-0.5" />
                    <div>
                      <p className="font-medium">QVF Files</p>
                      <p className="text-sm text-muted-foreground">Qlik Sense applications</p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                <h3 className="text-lg font-semibold">Priority Levels</h3>
                <div className="space-y-2">
                  <div className="flex items-center gap-3">
                    <Badge variant="destructive">Critical</Badge>
                    <span className="text-sm">Regulatory and compliance dashboards - processed first</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <Badge className="bg-orange-500">High</Badge>
                    <span className="text-sm">Executive and leadership dashboards</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <Badge variant="secondary">Normal</Badge>
                    <span className="text-sm">Standard business dashboards</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <Badge variant="outline">Low</Badge>
                    <span className="text-sm">Non-urgent or archival dashboards</span>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="features" className="space-y-6 mt-6">
          <Accordion type="single" collapsible className="space-y-4">
            <AccordionItem value="upload" className="border rounded-lg px-4">
              <AccordionTrigger className="hover:no-underline">
                <div className="flex items-center gap-3">
                  <Upload className="h-5 w-5 text-primary" />
                  <span className="font-semibold">File Upload & Batch Processing</span>
                </div>
              </AccordionTrigger>
              <AccordionContent className="pt-4 space-y-4">
                <p>Upload individual files or batch process thousands of dashboards at once.</p>
                <h4 className="font-medium">Features:</h4>
                <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
                  <li>Drag-and-drop file upload with progress tracking</li>
                  <li>Batch upload with shared metadata (priority, department, category)</li>
                  <li>Tag files with custom labels for organization</li>
                  <li>Real-time upload progress with batch progress tracking</li>
                  <li>Automatic file validation before processing</li>
                </ul>
              </AccordionContent>
            </AccordionItem>

            <AccordionItem value="queue" className="border rounded-lg px-4">
              <AccordionTrigger className="hover:no-underline">
                <div className="flex items-center gap-3">
                  <ListTodo className="h-5 w-5 text-primary" />
                  <span className="font-semibold">Conversion Queue</span>
                </div>
              </AccordionTrigger>
              <AccordionContent className="pt-4 space-y-4">
                <p>Monitor and manage all conversion jobs with priority-based processing.</p>
                <h4 className="font-medium">Features:</h4>
                <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
                  <li>Priority sorting (Critical, High, Normal, Low)</li>
                  <li>Filter by status, priority, category, and search</li>
                  <li>Group by category or project for organization</li>
                  <li>Bulk retry failed conversions</li>
                  <li>Download all completed as ZIP archive</li>
                  <li>Auto-generated README for each dashboard</li>
                </ul>
              </AccordionContent>
            </AccordionItem>

            <AccordionItem value="data-sources" className="border rounded-lg px-4">
              <AccordionTrigger className="hover:no-underline">
                <div className="flex items-center gap-3">
                  <Database className="h-5 w-5 text-primary" />
                  <span className="font-semibold">Data Source Inventory</span>
                </div>
              </AccordionTrigger>
              <AccordionContent className="pt-4 space-y-4">
                <p>Track all database connections, API endpoints, and file sources used by your dashboards.</p>
                <h4 className="font-medium">Source types you can track:</h4>
                <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
                  <li>SQL Server, Oracle, PostgreSQL, MySQL databases</li>
                  <li>REST API endpoints</li>
                  <li>ODBC connections</li>
                  <li>QVD file sources</li>
                  <li>Excel files and SharePoint</li>
                </ul>
                <h4 className="font-medium">Tracking Information:</h4>
                <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
                  <li>Connection details (host, port, database)</li>
                  <li>Credential status (configured, pending, expired)</li>
                  <li>Owner and description</li>
                  <li>Linked dashboard count</li>
                </ul>
              </AccordionContent>
            </AccordionItem>

            <AccordionItem value="dependencies" className="border rounded-lg px-4">
              <AccordionTrigger className="hover:no-underline">
                <div className="flex items-center gap-3">
                  <Network className="h-5 w-5 text-primary" />
                  <span className="font-semibold">Dependency Mapping & Impact Analysis</span>
                </div>
              </AccordionTrigger>
              <AccordionContent className="pt-4 space-y-4">
                <p>Visualize relationships between dashboards and data sources.</p>
                <h4 className="font-medium">Views:</h4>
                <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
                  <li><strong>By Dashboard:</strong> See all data sources a dashboard uses</li>
                  <li><strong>By Source:</strong> See all dashboards that use a data source</li>
                  <li><strong>Impact Analysis:</strong> Select any source or dashboard to see all affected items</li>
                </ul>
                <h4 className="font-medium">Use Cases:</h4>
                <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
                  <li>Plan database migrations by understanding impact</li>
                  <li>Identify critical data sources with many dependents</li>
                  <li>Group related dashboards for migration waves</li>
                </ul>
              </AccordionContent>
            </AccordionItem>

            <AccordionItem value="expressions" className="border rounded-lg px-4">
              <AccordionTrigger className="hover:no-underline">
                <div className="flex items-center gap-3">
                  <Code2 className="h-5 w-5 text-primary" />
                  <span className="font-semibold">Expression Library</span>
                </div>
              </AccordionTrigger>
              <AccordionContent className="pt-4 space-y-4">
                <p>Catalog Qlik expressions with their DAX equivalents for reuse across projects.</p>
                <h4 className="font-medium">Expression Types:</h4>
                <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
                  <li>Set Analysis expressions</li>
                  <li>Aggregations (Sum, Count, Avg, etc.)</li>
                  <li>Variables</li>
                  <li>Script expressions</li>
                  <li>Calculated fields</li>
                  <li>Master items</li>
                </ul>
                <h4 className="font-medium">Translation Status:</h4>
                <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
                  <li><strong>Translated:</strong> DAX equivalent generated at high confidence — validate before production use</li>
                  <li><strong>Needs Review:</strong> Translation exists but needs verification</li>
                  <li><strong>Manual Required:</strong> Cannot be auto-translated, requires manual work</li>
                  <li><strong>Not Translatable:</strong> No DAX equivalent exists</li>
                </ul>
              </AccordionContent>
            </AccordionItem>

            <AccordionItem value="roadmap" className="border rounded-lg px-4">
              <AccordionTrigger className="hover:no-underline">
                <div className="flex items-center gap-3">
                  <Calendar className="h-5 w-5 text-primary" />
                  <span className="font-semibold">Migration Roadmap</span>
                </div>
              </AccordionTrigger>
              <AccordionContent className="pt-4 space-y-4">
                <p>Plan multi-phase migrations with stakeholder sign-offs.</p>
                <h4 className="font-medium">Features:</h4>
                <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
                  <li>Create migration waves with target dates</li>
                  <li>Assign dashboards to phases</li>
                  <li>Track sign-off status per dashboard</li>
                  <li>Phase status (Planning, In Progress, Validation, Completed, On Hold)</li>
                  <li>Owner and stakeholder assignments</li>
                  <li>Progress visualization per phase</li>
                </ul>
              </AccordionContent>
            </AccordionItem>

            <AccordionItem value="audit" className="border rounded-lg px-4">
              <AccordionTrigger className="hover:no-underline">
                <div className="flex items-center gap-3">
                  <History className="h-5 w-5 text-primary" />
                  <span className="font-semibold">Audit Logs</span>
                </div>
              </AccordionTrigger>
              <AccordionContent className="pt-4 space-y-4">
                <p>Complete audit trail for regulatory compliance.</p>
                <h4 className="font-medium">Logged Actions:</h4>
                <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
                  <li>File uploads and conversions</li>
                  <li>Downloads and exports</li>
                  <li>Configuration changes</li>
                  <li>User actions with timestamps</li>
                </ul>
                <h4 className="font-medium">Filtering & Export:</h4>
                <ul className="list-disc pl-6 space-y-1 text-sm text-muted-foreground">
                  <li>Filter by date range</li>
                  <li>Filter by user</li>
                  <li>Filter by action type</li>
                  <li>Export to CSV for external review</li>
                </ul>
              </AccordionContent>
            </AccordionItem>
          </Accordion>
        </TabsContent>

        <TabsContent value="api" className="space-y-6 mt-6">
          <Card>
            <CardHeader>
              <CardTitle>API Reference</CardTitle>
              <CardDescription>
                REST API endpoints for programmatic access to VizShift functionality
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-4">
                <h3 className="text-lg font-semibold">Conversion Jobs</h3>
                <div className="space-y-2 font-mono text-sm">
                  <div className="p-3 bg-muted rounded-lg">
                    <span className="text-green-600">POST</span> /api/upload - Upload QVD files with metadata
                  </div>
                  <div className="p-3 bg-muted rounded-lg">
                    <span className="text-blue-600">GET</span> /api/jobs - List all conversion jobs
                  </div>
                  <div className="p-3 bg-muted rounded-lg">
                    <span className="text-green-600">POST</span> /api/jobs/:id/retry - Retry failed conversion
                  </div>
                  <div className="p-3 bg-muted rounded-lg">
                    <span className="text-blue-600">GET</span> /api/jobs/:id/readme - Download auto-generated README
                  </div>
                  <div className="p-3 bg-muted rounded-lg">
                    <span className="text-blue-600">GET</span> /api/download/:id - Download PBIX output
                  </div>
                  <div className="p-3 bg-muted rounded-lg">
                    <span className="text-green-600">POST</span> /api/jobs/bulk-retry - Retry all failed jobs
                  </div>
                  <div className="p-3 bg-muted rounded-lg">
                    <span className="text-blue-600">GET</span> /api/jobs/bulk-download - Download all completed as ZIP
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                <h3 className="text-lg font-semibold">Data Sources</h3>
                <div className="space-y-2 font-mono text-sm">
                  <div className="p-3 bg-muted rounded-lg">
                    <span className="text-blue-600">GET</span> /api/data-sources - List all data sources
                  </div>
                  <div className="p-3 bg-muted rounded-lg">
                    <span className="text-green-600">POST</span> /api/data-sources - Create new data source
                  </div>
                  <div className="p-3 bg-muted rounded-lg">
                    <span className="text-yellow-600">PATCH</span> /api/data-sources/:id - Update data source
                  </div>
                  <div className="p-3 bg-muted rounded-lg">
                    <span className="text-red-600">DELETE</span> /api/data-sources/:id - Delete data source
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                <h3 className="text-lg font-semibold">Dependencies</h3>
                <div className="space-y-2 font-mono text-sm">
                  <div className="p-3 bg-muted rounded-lg">
                    <span className="text-blue-600">GET</span> /api/dependencies - List all dependencies
                  </div>
                  <div className="p-3 bg-muted rounded-lg">
                    <span className="text-blue-600">GET</span> /api/dependencies/by-job/:jobId - Get dependencies for a dashboard
                  </div>
                  <div className="p-3 bg-muted rounded-lg">
                    <span className="text-blue-600">GET</span> /api/dependencies/by-source/:sourceId - Get dashboards using a source
                  </div>
                  <div className="p-3 bg-muted rounded-lg">
                    <span className="text-blue-600">GET</span> /api/impact-analysis/source/:sourceId - Impact analysis for a source
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                <h3 className="text-lg font-semibold">Expressions</h3>
                <div className="space-y-2 font-mono text-sm">
                  <div className="p-3 bg-muted rounded-lg">
                    <span className="text-blue-600">GET</span> /api/expressions - List all expressions
                  </div>
                  <div className="p-3 bg-muted rounded-lg">
                    <span className="text-green-600">POST</span> /api/expressions - Create expression
                  </div>
                  <div className="p-3 bg-muted rounded-lg">
                    <span className="text-yellow-600">PATCH</span> /api/expressions/:id - Update expression
                  </div>
                  <div className="p-3 bg-muted rounded-lg">
                    <span className="text-red-600">DELETE</span> /api/expressions/:id - Delete expression
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                <h3 className="text-lg font-semibold">Migration Phases</h3>
                <div className="space-y-2 font-mono text-sm">
                  <div className="p-3 bg-muted rounded-lg">
                    <span className="text-blue-600">GET</span> /api/migration-phases - List phases with counts
                  </div>
                  <div className="p-3 bg-muted rounded-lg">
                    <span className="text-green-600">POST</span> /api/migration-phases - Create migration phase
                  </div>
                  <div className="p-3 bg-muted rounded-lg">
                    <span className="text-yellow-600">PATCH</span> /api/migration-phases/:id - Update phase status
                  </div>
                  <div className="p-3 bg-muted rounded-lg">
                    <span className="text-green-600">POST</span> /api/phase-assignments - Assign dashboard to phase
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="best-practices" className="space-y-6 mt-6">
          <Card>
            <CardHeader>
              <CardTitle>Best Practices for Large-Scale Migrations</CardTitle>
              <CardDescription>
                Recommendations for successful enterprise Qlik to Power BI migrations
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-4">
                <h3 className="text-lg font-semibold flex items-center gap-2">
                  <Info className="h-5 w-5 text-blue-500" />
                  Planning Phase
                </h3>
                <ul className="list-disc pl-6 space-y-2 text-sm text-muted-foreground">
                  <li>Inventory all data sources before starting - use the Data Sources page to document connections</li>
                  <li>Map dependencies between dashboards - identify critical paths and shared data sources</li>
                  <li>Create migration waves based on priority and dependencies - don't migrate everything at once</li>
                  <li>Document all Qlik expressions that will need DAX equivalents</li>
                  <li>Identify stakeholders for each dashboard and get sign-off requirements</li>
                </ul>
              </div>

              <div className="space-y-4">
                <h3 className="text-lg font-semibold flex items-center gap-2">
                  <CheckCircle className="h-5 w-5 text-green-500" />
                  Execution Phase
                </h3>
                <ul className="list-disc pl-6 space-y-2 text-sm text-muted-foreground">
                  <li>Start with critical compliance dashboards - they have the strictest requirements</li>
                  <li>Use batch processing for related dashboards within the same department</li>
                  <li>Review auto-generated documentation for each conversion</li>
                  <li>Build your expression library as you encounter new patterns</li>
                  <li>Track progress using migration phases and phase assignments</li>
                </ul>
              </div>

              <div className="space-y-4">
                <h3 className="text-lg font-semibold flex items-center gap-2">
                  <AlertTriangle className="h-5 w-5 text-yellow-500" />
                  Common Pitfalls
                </h3>
                <ul className="list-disc pl-6 space-y-2 text-sm text-muted-foreground">
                  <li>Don't underestimate set analysis complexity - many expressions need manual review</li>
                  <li>Data type mappings may need adjustment for specific use cases</li>
                  <li>Some QlikView-specific features have no direct Power BI equivalent</li>
                  <li>Variable definitions and scope work differently in DAX</li>
                  <li>Test converted dashboards thoroughly before stakeholder sign-off</li>
                </ul>
              </div>

              <div className="space-y-4">
                <h3 className="text-lg font-semibold">Recommended Migration Wave Structure</h3>
                <div className="grid gap-4 md:grid-cols-2">
                  <Card className="bg-muted/50">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-base">Wave 1: Critical/Compliance</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p className="text-sm text-muted-foreground">
                        Regulatory and compliance dashboards. Highest scrutiny, most testing.
                        Typically 10-15% of total dashboards.
                      </p>
                    </CardContent>
                  </Card>
                  <Card className="bg-muted/50">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-base">Wave 2: Executive/Leadership</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p className="text-sm text-muted-foreground">
                        Executive reporting and KPI dashboards. High visibility, 
                        stakeholder sign-off required. 15-20% of total.
                      </p>
                    </CardContent>
                  </Card>
                  <Card className="bg-muted/50">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-base">Wave 3: Departmental</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p className="text-sm text-muted-foreground">
                        Department-specific operational dashboards. Batch by department
                        for efficiency. 40-50% of total.
                      </p>
                    </CardContent>
                  </Card>
                  <Card className="bg-muted/50">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-base">Wave 4: Archive/Low Priority</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p className="text-sm text-muted-foreground">
                        Historical and low-usage dashboards. May be retired rather than
                        migrated. Remaining 20-30%.
                      </p>
                    </CardContent>
                  </Card>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="compliance" className="space-y-6 mt-6">
          <Card>
            <CardHeader>
              <CardTitle>Compliance</CardTitle>
              <CardDescription>
                How VizShift supports healthcare regulatory requirements
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="p-4 bg-blue-50 dark:bg-blue-900/20 rounded-lg border border-blue-200 dark:border-blue-800">
                <div className="flex items-start gap-3">
                  <Shield className="h-5 w-5 text-blue-600 mt-0.5" />
                  <div>
                    <p className="font-medium text-blue-900 dark:text-blue-100">Enterprise Audit Logging</p>
                    <p className="text-sm text-blue-700 dark:text-blue-300">
                      VizShift maintains complete audit trails of all user actions, file accesses,
                      and system events for enterprise compliance.
                    </p>
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                <h3 className="text-lg font-semibold">Audit Trail Features</h3>
                <ul className="list-disc pl-6 space-y-2 text-sm text-muted-foreground">
                  <li>All file uploads and downloads are logged with user, timestamp, and file details</li>
                  <li>Conversion actions tracked with before/after states</li>
                  <li>Access to PHI-containing dashboards is recorded</li>
                  <li>Configuration changes are attributed to specific users</li>
                  <li>Logs are immutable and cannot be modified or deleted</li>
                  <li>Export to CSV for external compliance review</li>
                </ul>
              </div>

              <div className="space-y-4">
                <h3 className="text-lg font-semibold">Data Protection</h3>
                <ul className="list-disc pl-6 space-y-2 text-sm text-muted-foreground">
                  <li>Files are processed in isolated environments</li>
                  <li>Source files can be automatically purged after conversion</li>
                  <li>Credential storage uses secure encryption</li>
                  <li>Role-based access control for sensitive operations</li>
                  <li>All CSV exports neutralize spreadsheet formula injection — cells beginning with =, +, -, or @ open as literal text, never as executable formulas</li>
                </ul>
              </div>

              <div className="space-y-4">
                <h3 className="text-lg font-semibold">Compliance Reporting</h3>
                <ul className="list-disc pl-6 space-y-2 text-sm text-muted-foreground">
                  <li>Generate audit reports by date range for compliance reviews</li>
                  <li>Filter by user to track individual access patterns</li>
                  <li>Filter by action type to focus on specific operations</li>
                  <li>Export capabilities for external audit tools</li>
                </ul>
              </div>

              <div className="p-4 bg-muted rounded-lg">
                <h4 className="font-medium mb-2">Healthcare-Specific Considerations</h4>
                <p className="text-sm text-muted-foreground">
                  When migrating healthcare dashboards containing PHI, ensure that:
                </p>
                <ul className="list-disc pl-6 mt-2 space-y-1 text-sm text-muted-foreground">
                  <li>Data source credentials are properly secured</li>
                  <li>Conversion reports don't expose sensitive field names</li>
                  <li>Stakeholder sign-offs are documented for compliance</li>
                  <li>Migration phases are planned around data sensitivity levels</li>
                </ul>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
