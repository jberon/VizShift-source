import { PageHeader } from "@/components/PageHeader";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  Code2,
  Database,
  Server,
  Sparkles,
  Shield,
  Cloud,
  GitBranch,
  Layers,
  FileCode,
  TestTube,
  BookOpen,
  Coffee,
  Cpu,
  Boxes,
  Workflow,
  Hammer,
  Info,
  ExternalLink,
} from "lucide-react";

interface StatCard {
  label: string;
  value: string;
  sublabel?: string;
  icon: React.ElementType;
}

const stats: StatCard[] = [
  { label: "Lines of code", value: "258K+", sublabel: "TypeScript + TSX across client, server, shared", icon: Code2 },
  { label: "Source files", value: "850+", sublabel: "350 client, 364 server, plus shared schemas", icon: FileCode },
  { label: "App pages", value: "157", sublabel: "Every step of a Qlik → Power BI migration", icon: Layers },
  { label: "UI components", value: "141", sublabel: "Built on shadcn/ui + Radix primitives", icon: Boxes },
  { label: "API routes", value: "40", sublabel: "Express handlers, all Zod-validated", icon: Server },
  { label: "Test files", value: "314", sublabel: "Vitest + Testing Library + Playwright", icon: TestTube },
  { label: "SQL migrations", value: "4.9K lines", sublabel: "SQL Server 2016+ schema, idempotent", icon: Database },
  { label: "Documentation", value: "13K lines", sublabel: "Architecture, ops handoff, threat model, API ref", icon: BookOpen },
];

const languages = [
  { name: "TypeScript", percent: 95, note: "End-to-end type safety, client + server + shared" },
  { name: "SQL (T-SQL)", percent: 3, note: "SQL Server migrations + tamper-evident audit chain" },
  { name: "Shell / Bash", percent: 1, note: "Install, deploy, DR exercise, post-merge scripts" },
  { name: "CSS", percent: 1, note: "Tailwind + a few hand-written tokens for theming" },
];

const stackGroups = [
  {
    title: "Frontend",
    icon: Sparkles,
    items: [
      "React 18 + Vite",
      "TypeScript (strict)",
      "TanStack Query v5",
      "Tailwind CSS + shadcn/ui",
      "Radix UI primitives",
      "wouter (routing)",
      "react-hook-form + Zod",
      "Framer Motion",
    ],
  },
  {
    title: "Backend",
    icon: Server,
    items: [
      "Express 5 + TypeScript",
      "Kysely (typed query builder)",
      "tedious + tarn (SQL Server driver)",
      "Passport.js (Local + OIDC + SAML)",
      "Zod validation everywhere",
      "Pino structured logging",
      "Helmet + rate limiting",
      "Multer + signed S3 uploads",
    ],
  },
  {
    title: "Persistence & storage",
    icon: Database,
    items: [
      "SQL Server 2016+ (sole production target)",
      "connect-mssql-v2 session store",
      "Object storage adapter (local / S3 / Replit)",
      "AES-256-GCM envelope encryption (per-blob DEK)",
      "SHA-256 hash-chained audit log",
    ],
  },
  {
    title: "Integrations",
    icon: Cloud,
    items: [
      "OpenAI + Azure OpenAI (managed identity)",
      "HashiCorp Vault (KV-v2 + AppRole)",
      "CyberArk (CCP + Conjur)",
      "Azure Key Vault (KEK provider)",
      "Thales CipherTrust (HSM)",
      "Power BI XMLA endpoints",
      "Microsoft Fabric / OneLake patterns",
      "OIDC + SAML 2.0 SSO",
    ],
  },
  {
    title: "Workers & jobs",
    icon: Workflow,
    items: [
      "Inline + external worker modes",
      "Lease-based crash recovery",
      "Batch claim CTE (UPDLOCK + READPAST)",
      "Bounded auto-retry with jitter",
      "Drop-folder watcher (docker compose)",
      "PHI policy chokepoint for AI calls",
    ],
  },
  {
    title: "Quality & ops",
    icon: Shield,
    items: [
      "Vitest + Testing Library (314 tests)",
      "Playwright e2e",
      "TypeScript --noEmit on every push",
      "npm audit (0 critical / 0 high)",
      "Helm chart + ESO+Vault",
      "Renovate (security-only)",
      "Quarterly DR exercise script",
    ],
  },
];

const milestones = [
  {
    title: "Late nights & weekends",
    body: "Built outside of a day job — designed, scoped, and shipped entirely in personal time.",
  },
  {
    title: "Re-platformed Postgres → SQL Server",
    body: "Full storage layer rewrite (Kysely + tedious), audit-chain re-implementation with sp_getapplock, session store swap — zero Postgres in the dependency tree.",
  },
  {
    title: "Atlassian-level documentation",
    body: "13K+ lines of docs: architecture, data model, conversion engine, API reference, threat model, operator handoff, governance, secrets runbook, DR runbook.",
  },
  {
    title: "Enterprise-grade from day one",
    body: "RBAC, tamper-evident audit log, application-layer envelope encryption, PHI classifier on every outbound AI call, SSO with JIT provisioning, Helm + NetworkPolicy + PDBs.",
  },
];

export default function About() {
  return (
    <div className="container mx-auto px-6 py-8 max-w-6xl">
      <PageHeader
        icon={Info}
        title="About VizShift"
        description="An enterprise-grade Qlik → Power BI migration platform — architected, built, and documented by one person."
      />

      {/* Personal note */}
      <Card className="mb-8 border-primary/30 bg-gradient-to-br from-primary/5 via-transparent to-transparent" data-testid="card-personal-note">
        <CardHeader>
          <div className="flex items-center gap-3">
            <div className="p-3 rounded-full bg-primary/15">
              <Coffee className="h-6 w-6 text-primary" />
            </div>
            <div>
              <CardTitle className="text-2xl" data-testid="text-author-name">Built by Josh Beron</CardTitle>
              <CardDescription className="text-base">A side project, taken seriously.</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 text-sm leading-relaxed text-muted-foreground">
          <p>
            Qlik and BI migrations are notoriously expensive. They run over time, over budget, and often disappear into months of meetings, handoffs, and consulting layers — all to solve what is ultimately a technical problem.
          </p>
          <p>
            I built VizShift because I believed the process could be faster, cleaner, and far less painful.
          </p>
          <p>
            The platform was designed and shipped nights and weekends alongside a full-time role, with AI coding agents handling implementation under my direction. The architecture, threat model, product decisions, and technical tradeoffs were all intentional and personally owned.
          </p>
          <p>
            The goal was never to build a demo. It was to build something operationally credible — complete on download, secure by design, and capable of standing on its own without dependency on me.
          </p>
          <p>
            VizShift includes enterprise-grade capabilities like RBAC, tamper-evident auditing, envelope encryption, SSO, Helm deployment support, and a full migration pipeline designed for real organizational environments.
          </p>
          <div className="flex items-center gap-3 pt-2 flex-wrap">
            <Badge variant="secondary" className="gap-1.5"><Hammer className="h-3 w-3" /> Made with care</Badge>
            <Badge variant="outline" className="gap-1.5"><Coffee className="h-3 w-3" /> &amp; a lot of coffee</Badge>
            <a
              href="https://www.joshuaberon.com"
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
              data-testid="link-author-website"
            >
              joshuaberon.com <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        </CardContent>
      </Card>

      {/* Stats grid */}
      <h2 className="text-xl font-semibold tracking-tight mb-4 flex items-center gap-2">
        <Cpu className="h-5 w-5 text-primary" /> By the numbers
      </h2>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-10">
        {stats.map((s) => {
          const Icon = s.icon;
          return (
            <Card key={s.label} data-testid={`stat-${s.label.toLowerCase().replace(/\s+/g, "-")}`} className="hover-elevate">
              <CardContent className="pt-6">
                <Icon className="h-5 w-5 text-primary mb-3" />
                <div className="text-2xl font-bold tracking-tight" data-testid={`stat-value-${s.label.toLowerCase().replace(/\s+/g, "-")}`}>{s.value}</div>
                <div className="text-sm font-medium mt-1">{s.label}</div>
                {s.sublabel && <div className="text-xs text-muted-foreground mt-1">{s.sublabel}</div>}
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Languages */}
      <h2 className="text-xl font-semibold tracking-tight mb-4 flex items-center gap-2">
        <Code2 className="h-5 w-5 text-primary" /> Languages
      </h2>
      <Card className="mb-10">
        <CardContent className="pt-6 space-y-4">
          {languages.map((lang) => (
            <div key={lang.name} data-testid={`lang-${lang.name.toLowerCase().replace(/[^a-z]/g, "-")}`}>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-sm font-medium">{lang.name}</span>
                <span className="text-sm text-muted-foreground tabular-nums">{lang.percent}%</span>
              </div>
              <div className="h-2 bg-muted rounded-full overflow-hidden">
                <div
                  className="h-full bg-primary rounded-full transition-all"
                  style={{ width: `${lang.percent}%` }}
                />
              </div>
              <div className="text-xs text-muted-foreground mt-1.5">{lang.note}</div>
            </div>
          ))}
        </CardContent>
      </Card>

      {/* Tech stack */}
      <h2 className="text-xl font-semibold tracking-tight mb-4 flex items-center gap-2">
        <Boxes className="h-5 w-5 text-primary" /> What it's made of
      </h2>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 mb-10">
        {stackGroups.map((g) => {
          const Icon = g.icon;
          return (
            <Card key={g.title} data-testid={`stack-${g.title.toLowerCase().replace(/\s+/g, "-")}`} className="hover-elevate">
              <CardHeader className="pb-3">
                <div className="flex items-center gap-2">
                  <Icon className="h-5 w-5 text-primary" />
                  <CardTitle className="text-base">{g.title}</CardTitle>
                </div>
              </CardHeader>
              <CardContent>
                <ul className="space-y-1.5 text-sm text-muted-foreground">
                  {g.items.map((item) => (
                    <li key={item} className="flex items-start gap-2">
                      <span className="text-primary mt-1">·</span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Milestones */}
      <h2 className="text-xl font-semibold tracking-tight mb-4 flex items-center gap-2">
        <GitBranch className="h-5 w-5 text-primary" /> The story behind it
      </h2>
      <Card className="mb-10">
        <CardContent className="pt-6 space-y-5">
          {milestones.map((m, i) => (
            <div key={m.title} data-testid={`milestone-${i}`}>
              <div className="flex items-baseline gap-3">
                <span className="text-xs font-mono text-muted-foreground tabular-nums">0{i + 1}</span>
                <h3 className="font-semibold">{m.title}</h3>
              </div>
              <p className="text-sm text-muted-foreground mt-1 ml-7 leading-relaxed">{m.body}</p>
              {i < milestones.length - 1 && <Separator className="mt-5" />}
            </div>
          ))}
        </CardContent>
      </Card>

      {/* Footer */}
      <Card className="mb-8 bg-muted/30">
        <CardContent className="pt-6 text-center space-y-3">
          <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground flex-wrap">
            <Sparkles className="h-4 w-4 text-primary" />
            <span>Designed &amp; built by</span>
            <a
              href="https://www.joshuaberon.com"
              target="_blank"
              rel="noreferrer noopener"
              className="font-medium text-primary hover:underline"
              data-testid="link-footer-website"
            >
              Josh Beron
            </a>
            <span>· 2026</span>
          </div>
          <p className="text-xs text-muted-foreground max-w-xl mx-auto">
            VizShift is an independent personal project. It is not affiliated with, endorsed by, or sponsored by Qlik, Microsoft, Power BI, or any employer.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
