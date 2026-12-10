import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Zap,
  Shield,
  CheckCircle,
  ArrowRight,
  Search,
  Target,
  Rocket,
  Lock,
  Clock,
  Users,
  Bot,
  Database,
  Building2,
  Trophy,
  Code2,
  Layers,
  LayoutGrid,
} from "lucide-react";

const valuePillars = [
  {
    icon: Search,
    title: "Discovery & Assessment",
    stat: "100%",
    statLabel: "visibility",
    description: "Automatically scan and catalog all Qlik assets, dependencies, and complexity scores.",
    link: "/command-center",
  },
  {
    icon: Zap,
    title: "Automated Conversion",
    stat: "70%+",
    statLabel: "automated",
    description: "AI-powered DAX translation with 200+ expression patterns and confidence scoring.",
    link: "/expressions",
  },
  {
    icon: Target,
    title: "Validation & Testing",
    stat: "Row-level",
    statLabel: "accuracy",
    description: "Row-count and KPI validation with automated regression testing.",
    link: "/validation",
  },
  {
    icon: Shield,
    title: "Governance & Compliance",
    stat: "7-year",
    statLabel: "audit trail",
    description: "Enterprise audit logging, Section Access to RLS conversion, and approval workflows.",
    link: "/audit",
  },
  {
    icon: Rocket,
    title: "Deployment & Adoption",
    stat: "1-click",
    statLabel: "deploy",
    description: "Deploy to Power BI Service or Microsoft Fabric with training and adoption tracking.",
    link: "/fabric-integration",
  },
];

const trustPoints = [
  { icon: Lock, label: "Self-Hosted", description: "Runs on your infrastructure" },
  { icon: Shield, label: "SOC2 Ready", description: "Enterprise security standards" },
  { icon: Clock, label: "7-Year Retention", description: "Regulatory audit logging" },
  { icon: Users, label: "Role-Based Access", description: "Granular permissions" },
];

const capabilities = [
  { value: "70%+", label: "Automated Conversion", sublabel: "target conversion rate" },
  { value: "200+", label: "Conversion Patterns", sublabel: "built-in DAX transformations" },
  { value: "60+", label: "Migration Tools", sublabel: "enterprise-grade features" },
  { value: "100%", label: "Self-Hosted", sublabel: "runs on your infrastructure" },
];

// VizShift key differentiators
const topDifferentiators = [
  { 
    icon: Bot,
    title: "6 AI Tools", 
    description: "Migration Advisor, Complexity Predictor, Risk Analyzer, and more",
  },
  { 
    icon: Code2,
    title: "200+ DAX Patterns", 
    description: "Categorized patterns with High/Medium/Low confidence scoring",
  },
  { 
    icon: Target,
    title: "Row-Level Validation", 
    description: "Pre/post-migration row-count and KPI comparisons",
  },
  { 
    icon: Layers,
    title: "130+ Migration Tools", 
    description: "Discovery, conversion, validation, governance, and deployment",
  },
  { 
    icon: LayoutGrid,
    title: "Extension Visual Mapper", 
    description: "Map 50+ Qlik extensions to Power BI alternatives",
  },
];

const steps = [
  {
    number: "01",
    title: "Discover",
    description: "Connect to Qlik Cloud or upload files. We scan your entire environment and map dependencies.",
    icon: Search,
  },
  {
    number: "02",
    title: "Convert",
    description: "AI translates expressions to DAX. Review confidence scores and handle edge cases with guidance.",
    icon: Zap,
  },
  {
    number: "03",
    title: "Validate & Deploy",
    description: "Run automated tests, reconcile data, get stakeholder sign-off, and deploy to Power BI.",
    icon: Rocket,
  },
];

export default function Landing() {
  return (
    <div className="space-y-20 pb-20">
      {/* Hero Section - Clean and focused */}
      <section className="relative overflow-hidden rounded-xl bg-gradient-to-br from-primary/10 via-primary/5 to-background border p-8 md:p-16" data-testid="hero-section">
        <div className="max-w-3xl">
          <Badge variant="secondary" className="mb-4" data-testid="badge-enterprise">
            Enterprise Migration Platform
          </Badge>
          <h1 className="text-4xl md:text-5xl lg:text-6xl font-bold tracking-tight mb-6" data-testid="text-headline">
            Migrate Qlik to Power BI at Scale
          </h1>
          <p className="text-xl text-muted-foreground mb-8 leading-relaxed">
            The only platform built for enterprise healthcare organizations managing 
            thousands of Qlik dashboards. Self-hosted. AI-powered. 70%+ automated.
          </p>
          
          {/* Key proof points */}
          <div className="flex flex-wrap gap-4 mb-8">
            <div className="flex items-center gap-2 text-sm">
              <CheckCircle className="h-5 w-5 text-green-600" />
              <span className="font-medium">130+ Migration Tools</span>
            </div>
            <div className="flex items-center gap-2 text-sm">
              <CheckCircle className="h-5 w-5 text-green-600" />
              <span className="font-medium">200+ DAX Patterns</span>
            </div>
            <div className="flex items-center gap-2 text-sm">
              <CheckCircle className="h-5 w-5 text-green-600" />
              <span className="font-medium">7-Year Audit Logs</span>
            </div>
          </div>

          <div className="flex flex-wrap gap-4">
            <Link href="/command-center">
              <Button size="lg" className="gap-2" data-testid="button-get-started">
                Get Started
                <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
            <Link href="/capabilities">
              <Button variant="outline" size="lg" data-testid="button-view-capabilities">
                View Full Platform
              </Button>
            </Link>
          </div>
        </div>

        {/* Background decoration */}
        <div className="absolute top-0 right-0 w-1/2 h-full opacity-10 pointer-events-none">
          <div className="absolute top-10 right-10 w-64 h-64 bg-primary rounded-full blur-3xl" />
          <div className="absolute bottom-10 right-40 w-48 h-48 bg-blue-500 rounded-full blur-3xl" />
        </div>
      </section>

      {/* Trust & Compliance - Critical for enterprise */}
      <section className="space-y-6" data-testid="trust-section">
        <div className="text-center">
          <h2 className="text-2xl font-bold mb-2">Enterprise-Grade Security & Compliance</h2>
          <p className="text-muted-foreground">Built for regulated industries from day one</p>
        </div>
        <div className="grid gap-4 grid-cols-2 md:grid-cols-4">
          {trustPoints.map((point) => (
            <Card key={point.label} className="text-center p-4">
              <CardContent className="p-0">
                <div className="flex justify-center mb-3">
                  <div className="p-3 rounded-full bg-primary/10">
                    <point.icon className="h-6 w-6 text-primary" />
                  </div>
                </div>
                <p className="font-semibold mb-1">{point.label}</p>
                <p className="text-xs text-muted-foreground">{point.description}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      {/* Core Value Pillars - 5 key capabilities */}
      <section className="space-y-8" data-testid="value-pillars">
        <div className="text-center max-w-2xl mx-auto">
          <h2 className="text-3xl font-bold mb-4">Complete Migration Lifecycle</h2>
          <p className="text-muted-foreground">
            From discovery to adoption, VizShift guides your entire migration journey 
            with purpose-built tools at every stage.
          </p>
        </div>

        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {valuePillars.map((pillar) => (
            <Link key={pillar.title} href={pillar.link}>
              <Card className="h-full hover-elevate cursor-pointer transition-all" data-testid={`card-pillar-${pillar.title.toLowerCase().replace(/\s+/g, '-')}`}>
                <CardContent className="p-6">
                  <div className="flex items-start gap-4 mb-4">
                    <div className="p-3 rounded-lg bg-primary/10 shrink-0">
                      <pillar.icon className="h-6 w-6 text-primary" />
                    </div>
                    <div>
                      <div className="flex items-baseline gap-2 mb-1">
                        <span className="text-2xl font-bold text-primary">{pillar.stat}</span>
                        <span className="text-sm text-muted-foreground">{pillar.statLabel}</span>
                      </div>
                      <h3 className="font-semibold">{pillar.title}</h3>
                    </div>
                  </div>
                  <p className="text-sm text-muted-foreground">{pillar.description}</p>
                </CardContent>
              </Card>
            </Link>
          ))}
          
          {/* AI Assistant card */}
          <Link href="/ai-assistant">
            <Card className="h-full hover-elevate cursor-pointer transition-all border-dashed bg-gradient-to-br from-violet-500/5 to-cyan-500/5" data-testid="card-pillar-ai">
              <CardContent className="p-6">
                <div className="flex items-start gap-4 mb-4">
                  <div className="p-3 rounded-lg bg-gradient-to-br from-violet-500/20 to-cyan-500/20 shrink-0">
                    <Bot className="h-6 w-6 text-violet-600" />
                  </div>
                  <div>
                    <Badge variant="secondary" className="mb-2 text-xs">AI-Powered</Badge>
                    <h3 className="font-semibold">Migration Assistant</h3>
                  </div>
                </div>
                <p className="text-sm text-muted-foreground">
                  Ask questions, get conversion recommendations, and receive intelligent guidance throughout your migration.
                </p>
              </CardContent>
            </Card>
          </Link>
        </div>

      </section>

      {/* Why VizShift - Key Differentiators */}
      <section data-testid="competitor-section">
        <Card className="p-6 md:p-8">
          <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-6">
            <div className="md:w-1/3">
              <div className="flex items-center gap-2 mb-2">
                <Trophy className="h-5 w-5 text-yellow-500" />
                <h2 className="text-xl font-bold">Why VizShift?</h2>
              </div>
              <p className="text-sm text-muted-foreground mb-4">
                Built for enterprise healthcare migrations
              </p>
              <Link href="/competitor-analysis">
                <Button variant="outline" size="sm" className="gap-2" data-testid="button-full-comparison">
                  See How We Compare
                  <ArrowRight className="h-3 w-3" />
                </Button>
              </Link>
            </div>
            <div className="md:w-2/3 grid gap-3">
              {topDifferentiators.map((item) => (
                <div key={item.title} className="flex items-start gap-3" data-testid={`diff-${item.title.toLowerCase().replace(/\s+/g, '-')}`}>
                  <div className="p-1.5 rounded bg-primary/10 shrink-0">
                    <item.icon className="h-4 w-4 text-primary" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="font-semibold text-sm">{item.title}</span>
                      <span className="text-xs text-muted-foreground">{item.description}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </Card>
      </section>

      {/* How It Works - 3 simple steps */}
      <section className="space-y-8 bg-muted/30 rounded-xl p-8 md:p-12" data-testid="how-it-works">
        <div className="text-center">
          <h2 className="text-3xl font-bold mb-4">How It Works</h2>
          <p className="text-muted-foreground">Three steps to migrate your Qlik environment</p>
        </div>

        <div className="grid gap-6 md:grid-cols-3">
          {steps.map((step, index) => (
            <div key={step.number} className="relative" data-testid={`step-${step.number}`}>
              <div className="flex flex-col items-center text-center">
                <div className="w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center mb-4">
                  <step.icon className="h-8 w-8 text-primary" />
                </div>
                <span className="text-xs font-mono text-primary mb-2">{step.number}</span>
                <h3 className="text-xl font-semibold mb-2">{step.title}</h3>
                <p className="text-sm text-muted-foreground">{step.description}</p>
              </div>
              {index < steps.length - 1 && (
                <div className="hidden md:block absolute top-8 left-[60%] w-[80%] border-t-2 border-dashed border-primary/20" />
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Platform Capabilities */}
      <section className="space-y-8" data-testid="capabilities-section">
        <div className="text-center">
          <h2 className="text-3xl font-bold mb-4">Platform Capabilities</h2>
          <p className="text-muted-foreground">Enterprise-grade tools for large-scale migrations</p>
        </div>

        <div className="grid gap-4 grid-cols-2 md:grid-cols-4">
          {capabilities.map((capability) => (
            <Card key={capability.label} className="text-center p-6" data-testid={`capability-${capability.label.toLowerCase().replace(/\s+/g, '-')}`}>
              <CardContent className="p-0">
                <p className="text-3xl md:text-4xl font-bold text-primary mb-1">{capability.value}</p>
                <p className="font-medium text-sm mb-1">{capability.label}</p>
                <p className="text-xs text-muted-foreground">{capability.sublabel}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      {/* Industry Focus */}
      <section className="space-y-6" data-testid="industry-section">
        <div className="text-center">
          <h2 className="text-2xl font-bold mb-2">Healthcare-Focused, Enterprise-Ready</h2>
          <p className="text-muted-foreground">Purpose-built for regulated industries with complex requirements</p>
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          <Card className="p-6">
            <CardContent className="p-0 flex gap-4">
              <div className="p-3 rounded-lg bg-red-500/10 shrink-0 h-fit">
                <Building2 className="h-6 w-6 text-red-600" />
              </div>
              <div>
                <h3 className="font-semibold mb-2">Healthcare Organizations</h3>
                <p className="text-sm text-muted-foreground mb-3">
                  Full audit logging with 7-year retention. Runs entirely on your infrastructure. 
                  Priority queuing for regulatory dashboards.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Badge variant="outline" className="text-xs">Self-Hosted</Badge>
                  <Badge variant="outline" className="text-xs">PHI Handling</Badge>
                  <Badge variant="outline" className="text-xs">Audit Logs</Badge>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="p-6">
            <CardContent className="p-0 flex gap-4">
              <div className="p-3 rounded-lg bg-blue-500/10 shrink-0 h-fit">
                <Database className="h-6 w-6 text-blue-600" />
              </div>
              <div>
                <h3 className="font-semibold mb-2">Enterprise Scale</h3>
                <p className="text-sm text-muted-foreground mb-3">
                  Handle thousands of dashboards with batch processing. Department-based organization. 
                  Executive reporting and ROI tracking.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Badge variant="outline" className="text-xs">Batch Processing</Badge>
                  <Badge variant="outline" className="text-xs">Priority Queues</Badge>
                  <Badge variant="outline" className="text-xs">Executive Reports</Badge>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </section>

      {/* Final CTA */}
      <section className="text-center bg-gradient-to-r from-primary/10 via-primary/5 to-blue-600/10 rounded-xl p-8 md:p-12" data-testid="final-cta">
        <h2 className="text-3xl font-bold mb-4">Ready to Migrate?</h2>
        <p className="text-muted-foreground mb-8 max-w-xl mx-auto">
          Start your Qlik to Power BI migration today. Upload your first dashboard 
          or explore the full platform capabilities.
        </p>
        <div className="flex flex-wrap justify-center gap-4">
          <Link href="/upload">
            <Button size="lg" className="gap-2" data-testid="button-start-migration">
              Start Migration
              <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
          <Link href="/command-center">
            <Button variant="outline" size="lg" data-testid="button-guided-workflow">
              View Guided Workflow
            </Button>
          </Link>
        </div>
      </section>
    </div>
  );
}
