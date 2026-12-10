import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Separator } from "@/components/ui/separator";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  CircleDashed,
  Copy,
  ExternalLink,
  Sparkles,
  PlayCircle,
  ArrowRight,
  ShieldCheck,
  Lock,
  Users,
  Rocket,
  FileDown,
  ChevronDown,
  ChevronRight,
  RefreshCw,
} from "lucide-react";
import { Link } from "wouter";
import { apiRequest, queryClient, pollingInterval } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useSessionAdminState } from "@/hooks/use-is-admin";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { exportAttestationCertificatePdf } from "@/lib/exportUtils";

type CheckStatus = "pass" | "warn" | "fail" | "manual";
type CheckSeverity = "critical" | "operational" | "optional";

interface AckRecord {
  ackedBy: string | null;
  ackedAt: string;
  note: string | null;
}

interface CheckResult {
  id: string;
  title: string;
  category: string;
  severity: CheckSeverity;
  description: string;
  helpMarkdown: string;
  docHref?: string;
  status: CheckStatus;
  detail: string;
  acked: AckRecord | null;
  effectiveStatus: CheckStatus;
  /** When the evidence behind the status was measured (ISO), when known. */
  verifiedAt?: string;
}

interface MeasuredFidelitySignal {
  configResolved: boolean;
  measured: boolean;
  verdictLabel: string;
  dataPct: number | null;
  samplingDensity: "off" | "low" | "medium" | "high";
  xmlaEndpointResolved: boolean;
  qlikUrlResolved: boolean;
  qlikUrlSource: "admin-ui" | "env" | null;
  blockers: string[];
  warnings: string[];
  lastRun: {
    jobId: string;
    capturedAt: string;
    matched: number;
    mismatched: number;
    qlikErrors: number;
    pbixErrors: number;
  } | null;
}

interface ReadinessSnapshot {
  total: number;
  ready: number;
  blocking: number;
  acknowledged: number;
  environment: "production" | "development";
  checks: CheckResult[];
  measuredFidelity?: MeasuredFidelitySignal;
  /** ISO timestamp the server computed this snapshot (additive; may be absent). */
  computedAt?: string;
}

/**
 * Runtime shape guard for the `/api/admin/readiness` payload. Only the fields
 * actually dereferenced by the render (checks array + the numeric summary
 * counts) are checked. A malformed/unexpected response (e.g. an array instead
 * of the object shape) falls through to the graceful "could not load" alert
 * rather than crashing on `data.checks.filter` / `data.blocking`.
 */
function isReadinessSnapshot(d: unknown): d is ReadinessSnapshot {
  if (!d || typeof d !== "object") return false;
  const p = d as Partial<ReadinessSnapshot>;
  return (
    Array.isArray(p.checks) &&
    typeof p.total === "number" &&
    typeof p.ready === "number" &&
    typeof p.blocking === "number"
  );
}

const SEVERITY_LABEL: Record<CheckSeverity, string> = {
  critical: "Pre-go-live (must be done before first cutover)",
  operational: "First 90 days (security-posture commitments)",
  optional: "Optional",
};

const SEVERITY_ORDER: CheckSeverity[] = ["critical", "operational", "optional"];

/**
 * Human "verified N ago" stamp for a check's evidence timestamp. Returns null
 * for absent/unparseable input so callers can simply omit the stamp.
 */
function timeAgo(iso: string | undefined | null): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const s = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (s < 45) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h ago`;
  const d = Math.floor(h / 24);
  return `${d} days ago`;
}

function StatusIcon({ status }: { status: CheckStatus }) {
  if (status === "pass")
    return <CheckCircle2 className="h-5 w-5 text-emerald-500" data-testid="icon-pass" />;
  if (status === "fail")
    return <XCircle className="h-5 w-5 text-rose-500" data-testid="icon-fail" />;
  if (status === "warn")
    return <AlertTriangle className="h-5 w-5 text-amber-500" data-testid="icon-warn" />;
  return <CircleDashed className="h-5 w-5 text-muted-foreground" data-testid="icon-manual" />;
}

const STATUS_LABEL: Record<CheckStatus, string> = {
  pass: "Ready",
  fail: "Action required",
  warn: "Warning",
  manual: "Awaiting confirmation",
};

function StatusBadge({ status }: { status: CheckStatus }) {
  const classNameMap: Record<CheckStatus, string> = {
    pass: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
    fail: "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30",
    warn: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30",
    manual: "bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30",
  };
  return (
    <Badge variant="outline" className={classNameMap[status]} data-testid={`badge-status-${status}`}>
      {STATUS_LABEL[status]}
    </Badge>
  );
}

/**
 * Lightweight markdown rendering that supports headings, paragraphs,
 * fenced code blocks (```...```), and inline `code` and [links](url).
 * No external dep — keeps the bundle tight.
 */
function HelpMarkdown({ src }: { src: string }) {
  const blocks = useMemo(() => {
    const parts: Array<{ kind: "code" | "text"; content: string }> = [];
    const re = /```([\s\S]*?)```/g;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src)) !== null) {
      if (m.index > last) parts.push({ kind: "text", content: src.slice(last, m.index) });
      parts.push({ kind: "code", content: m[1].replace(/^\w+\n/, "") });
      last = re.lastIndex;
    }
    if (last < src.length) parts.push({ kind: "text", content: src.slice(last) });
    return parts;
  }, [src]);

  return (
    <div className="space-y-3 text-sm">
      {blocks.map((b, i) =>
        b.kind === "code" ? <CodeBlock key={i} code={b.content.trim()} /> : <TextBlock key={i} text={b.content} />,
      )}
    </div>
  );
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  // Tokenize inline `code`, **bold**, and [label](href) into real React nodes.
  // Plain text is pushed as-is — React escapes it, so there is no HTML string
  // and no dangerouslySetInnerHTML anywhere in this path.
  const nodes: ReactNode[] = [];
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith("`")) {
      nodes.push(
        <code key={`${keyPrefix}-${k++}`} className="rounded bg-muted px-1 py-0.5 text-xs">
          {tok.slice(1, -1)}
        </code>,
      );
    } else if (tok.startsWith("**")) {
      nodes.push(<strong key={`${keyPrefix}-${k++}`}>{tok.slice(2, -2)}</strong>);
    } else {
      const lm = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(tok);
      const href = lm ? sanitizeHref(lm[2]) : null;
      if (lm && href) {
        nodes.push(
          <a
            key={`${keyPrefix}-${k++}`}
            href={href}
            className="underline text-primary"
            target="_blank"
            rel="noreferrer"
          >
            {lm[1]}
          </a>,
        );
      } else {
        nodes.push(lm ? lm[1] : tok);
      }
    }
    last = re.lastIndex;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function TextBlock({ text }: { text: string }) {
  // Render paragraphs split by blank lines; within a paragraph, support
  // **bold**, `inline`, and [link](url) — all as React nodes (no innerHTML).
  const paragraphs = text.split(/\n\n+/).map((p) => p.trim()).filter(Boolean);
  return (
    <>
      {paragraphs.map((p, i) => {
        const lines = p.split(/\n/);
        return (
          <p key={i} className="leading-relaxed text-muted-foreground">
            {/* span (not Fragment): the dev-time JSX metadata plugin injects a
                data-replit-metadata prop onto named <Fragment> elements, which
                React rejects with a console warning. */}
            {lines.map((line, li) => (
              <span key={li}>
                {renderInline(line, `${i}-${li}`)}
                {li < lines.length - 1 && <br />}
              </span>
            ))}
          </p>
        );
      })}
    </>
  );
}

function sanitizeHref(raw: string): string | null {
  // Restrict the scheme so a `javascript:` / `data:` / `vbscript:` URL can
  // never reach the DOM even if helpMarkdown ever becomes user-controlled.
  // Only same-origin paths, in-page anchors, http(s), and mailto: are allowed.
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/") || trimmed.startsWith("#")) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^mailto:/i.test(trimmed)) return trimmed;
  return null;
}

function CodeBlock({ code }: { code: string }) {
  const { toast } = useToast();
  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      toast({ description: "Copied to clipboard." });
    } catch {
      toast({ description: "Copy failed — select and copy manually.", variant: "destructive" });
    }
  };
  return (
    <div className="relative rounded-md border bg-muted/40">
      <pre className="overflow-x-auto p-3 text-xs font-mono text-foreground">{code}</pre>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="absolute right-1 top-1 h-7 w-7 p-0"
        onClick={onCopy}
        data-testid="button-copy-code"
        aria-label="Copy"
      >
        <Copy className="h-3.5 w-3.5" />
      </Button>
    </div>
  );
}

type Owner = "vizshift" | "customer";

/**
 * Honest owner derivation from the real check data — there is no `owner` field
 * on the server. VizShift's job is the automated verification it can actually
 * do (any check it auto-detects); the operator's job is the confirmations only
 * a human can make (`status === "manual"`). This never overclaims: an
 * auto-detected check that is failing is still "VizShift verifies" because the
 * platform is the one watching it — it just isn't green until the config lands.
 */
function ownerOf(check: { status: CheckStatus }): Owner {
  return check.status === "manual" ? "customer" : "vizshift";
}

const OWNER_META: Record<
  Owner,
  { label: string; className: string; title: string }
> = {
  vizshift: {
    label: "VizShift verifies",
    className:
      "bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30",
    title:
      "VizShift checks this automatically and turns it green the moment your configuration is correct.",
  },
  customer: {
    label: "Your team confirms",
    className:
      "bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30",
    title:
      "VizShift can't detect this from inside the app — an operator must complete it and confirm.",
  },
};

function OwnerBadge({ owner }: { owner: Owner }) {
  const m = OWNER_META[owner];
  return (
    <Badge
      variant="outline"
      className={m.className}
      title={m.title}
      data-testid={`badge-owner-${owner}`}
    >
      {m.label}
    </Badge>
  );
}

/**
 * The issuing platform / deployment identity shown on the certificate. Sourced
 * from the app's own product identity (the same "VizShift" name stamped on the
 * PDF title/footer and in `client/index.html`) — a real, trusted client-side
 * value, not PHI and not derived from readiness data.
 */
const PLATFORM_ORGANIZATION = "VizShift";

/**
 * The server-issued attestation payload (`GET /api/admin/readiness/attestation`).
 * The certificate is a pure presentation of THIS — it invents nothing. Note the
 * per-check shape carries `effectiveStatus` + `acked` but NOT the raw `status`
 * that `ownerOf()` needs, so owner is cross-referenced from the live snapshot.
 */
interface AttestationPayload {
  attestedAt: string;
  environment: "production" | "development";
  total: number;
  ready: number;
  acknowledged: number;
  checks: Array<{
    id: string;
    title: string;
    severity: CheckSeverity;
    effectiveStatus: CheckStatus;
    acked: AckRecord | null;
  }>;
  measuredFidelity: MeasuredFidelitySignal | null;
  attestedBy: string | null;
}

interface CertState {
  payload: AttestationPayload;
  /** The EXACT server-issued bytes — hashed for the checksum and offered as the
   * raw-JSON download, so an auditor's recompute over the bundle matches. */
  rawText: string;
  checksum: string | null;
  /** Per-check rows FROZEN at attestation issuance. Captured once here so the
   * certificate always reflects the moment it was issued and never re-derives
   * owner from the live (still-polling) readiness snapshot. */
  rows: CertRow[];
}

interface CertRow {
  id: string;
  title: string;
  ownerLabel: string;
  statusLabel: string;
  signedOffBy: string | null;
  signedOffAt: string | null;
  note: string | null;
}

/** Cross-reference each attested check against the live snapshot to recover its
 * owner (the attestation payload omits the raw status `ownerOf()` reads). Falls
 * back to "—" for any id not present in the snapshot — never inferred from acks. */
function buildCertRows(payload: AttestationPayload, snapshotChecks: CheckResult[]): CertRow[] {
  const checks = Array.isArray(payload?.checks) ? payload.checks : [];
  return checks.map((c) => {
    const raw = snapshotChecks.find((s) => s.id === c.id);
    return {
      id: c.id,
      title: c.title,
      ownerLabel: raw ? OWNER_META[ownerOf(raw)].label : "—",
      statusLabel: STATUS_LABEL[c.effectiveStatus],
      signedOffBy: c.acked?.ackedBy ?? null,
      signedOffAt: c.acked ? new Date(c.acked.ackedAt).toLocaleString() : null,
      note: c.acked?.note ?? null,
    };
  });
}

/** SHA-256 hex of the exact server-issued payload bytes, or null when the Web
 * Crypto API is unavailable. Never fabricated — the certificate shows an honest
 * "unavailable" instead. */
async function sha256Hex(text: string): Promise<string | null> {
  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return null;
    const digest = await subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return null;
  }
}

function CheckCard({
  check,
  highlight,
  idPrefix = "",
}: {
  check: CheckResult;
  highlight?: boolean;
  /**
   * Prefixes DOM ids/testids when the same check renders more than once on
   * the page (hero "do this next" uses `hero-`, expanded verified rows use
   * `verified-`) so the checklist copy keeps the canonical `check-<id>`
   * anchor that focusCheck() scrolls to.
   */
  idPrefix?: string;
}) {
  const [note, setNote] = useState("");
  const [showHelp, setShowHelp] = useState(check.effectiveStatus !== "pass");
  const { toast } = useToast();

  const ackMutation = useMutation({
    mutationFn: () =>
      apiRequest("POST", `/api/admin/readiness/${check.id}/ack`, { note }),
    onSuccess: () => {
      toast({ description: `Marked “${check.title}” complete.` });
      setNote("");
      queryClient.invalidateQueries({ queryKey: ["/api/admin/readiness"] });
    },
    onError: (e: Error) => toast({ description: e.message, variant: "destructive" }),
  });

  const unackMutation = useMutation({
    mutationFn: () => apiRequest("POST", `/api/admin/readiness/${check.id}/unack`),
    onSuccess: () => {
      toast({ description: `Reopened “${check.title}”.` });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/readiness"] });
    },
    onError: (e: Error) => toast({ description: e.message, variant: "destructive" }),
  });

  // Inline evidence refresh for the connection check (Task #546): one click
  // re-runs the real registry sweep from the cockpit instead of sending the
  // operator to another page. Invalidates both surfaces that show the result.
  const sweepMutation = useMutation({
    mutationFn: () => apiRequest("POST", "/api/admin/connection-readiness/sweep"),
    onSuccess: () => {
      toast({ description: "Connection sweep finished — evidence refreshed." });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/readiness"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/connection-readiness"] });
    },
    onError: (e: Error) => toast({ description: e.message, variant: "destructive" }),
  });

  const isPassing = check.effectiveStatus === "pass";
  const isAuto = check.status !== "manual";
  const verifiedAgo = timeAgo(check.verifiedAt);

  return (
    <Card
      id={`${idPrefix}check-${check.id}`}
      data-testid={`${idPrefix}card-readiness-${check.id}`}
      tabIndex={-1}
      aria-label={`Readiness check: ${check.title}`}
      className={
        highlight
          ? "scroll-mt-24 ring-2 ring-primary ring-offset-2 transition-shadow focus-visible:outline-none"
          : "scroll-mt-24 transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
      }
    >
      <CardHeader className="pb-3">
        <div className="flex items-start gap-3">
          <StatusIcon status={check.effectiveStatus} />
          <div className="flex-1 space-y-1">
            <CardTitle className="text-base font-medium" data-testid={`${idPrefix}text-readiness-title-${check.id}`}>
              {check.title}
            </CardTitle>
            <CardDescription>{check.description}</CardDescription>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <StatusBadge status={check.effectiveStatus} />
            <OwnerBadge owner={ownerOf(check)} />
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 pb-4">
        <div className="text-xs text-muted-foreground" data-testid={`${idPrefix}text-readiness-detail-${check.id}`}>
          {isAuto ? <span className="font-medium">Auto-detected:</span> : <span className="font-medium">Manual check:</span>} {check.detail}
          {isPassing && verifiedAgo && (
            <span
              className="ml-1 whitespace-nowrap"
              title={check.verifiedAt}
              data-testid={`${idPrefix}text-verified-at-${check.id}`}
            >
              · verified {verifiedAgo}
            </span>
          )}
        </div>

        {check.id === "connection-readiness" && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => sweepMutation.mutate()}
            disabled={sweepMutation.isPending}
            data-testid={`${idPrefix}button-resweep-connections`}
          >
            <RefreshCw
              className={`mr-1 h-3.5 w-3.5${sweepMutation.isPending ? " animate-spin" : ""}`}
              aria-hidden
            />
            {sweepMutation.isPending ? "Sweeping all connections…" : "Re-run sweep now"}
          </Button>
        )}

        {check.acked && (
          <Alert>
            <CheckCircle2 className="h-4 w-4" />
            <AlertTitle className="text-sm">
              Acknowledged by {check.acked.ackedBy ?? "unknown"} on {new Date(check.acked.ackedAt).toLocaleString()}
            </AlertTitle>
            {check.acked.note && <AlertDescription className="text-xs">{check.acked.note}</AlertDescription>}
          </Alert>
        )}

        {!isPassing || showHelp ? (
          <>
            <Separator />
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold">How to complete this</h4>
                {check.docHref && (
                  <a
                    href={check.docHref}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-primary underline"
                    data-testid={`${idPrefix}link-docs-${check.id}`}
                  >
                    Open docs <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
              <HelpMarkdown src={check.helpMarkdown} />
              {!isPassing && (
                <div className="space-y-2">
                  <Textarea
                    placeholder="Optional note (audited): who confirmed, ticket #, etc."
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    rows={2}
                    data-testid={`${idPrefix}input-ack-note-${check.id}`}
                  />
                  <Button
                    onClick={() => ackMutation.mutate()}
                    disabled={ackMutation.isPending}
                    size="sm"
                    data-testid={`${idPrefix}button-ack-${check.id}`}
                  >
                    {ackMutation.isPending ? "Saving…" : "Mark complete"}
                  </Button>
                </div>
              )}
              {isPassing && check.acked && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => unackMutation.mutate()}
                  disabled={unackMutation.isPending}
                  data-testid={`${idPrefix}button-unack-${check.id}`}
                >
                  Reopen
                </Button>
              )}
            </div>
          </>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setShowHelp(true)}
            data-testid={`${idPrefix}button-show-help-${check.id}`}
          >
            Show details
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Compact one-line rendering of a verified (green) check inside the folded
 * "N verified" ledger — title, sign-off badge when acked, verified-ago stamp.
 * Expands in place to the full CheckCard (with a `verified-` id prefix so it
 * never collides with the hero or checklist copies).
 */
function VerifiedRow({ check }: { check: CheckResult }) {
  const [expanded, setExpanded] = useState(false);
  const verifiedAgo = timeAgo(check.verifiedAt);
  if (expanded) {
    return (
      <div className="space-y-1">
        <CheckCard check={check} idPrefix="verified-" />
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setExpanded(false)}
          data-testid={`button-collapse-${check.id}`}
        >
          Collapse
        </Button>
      </div>
    );
  }
  return (
    <button
      type="button"
      id={`check-${check.id}`}
      tabIndex={-1}
      onClick={() => setExpanded(true)}
      className="flex w-full scroll-mt-24 items-center gap-2 rounded-md border px-3 py-2 text-left text-sm hover:bg-muted/50"
      data-testid={`row-verified-${check.id}`}
    >
      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" aria-hidden />
      <span className="min-w-0 flex-1 truncate font-medium">{check.title}</span>
      {check.acked && (
        <Badge variant="outline" className="shrink-0 text-[10px]">
          signed off{check.acked.ackedBy ? ` · ${check.acked.ackedBy}` : ""}
        </Badge>
      )}
      <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
        {verifiedAgo && <span title={check.verifiedAt}>verified {verifiedAgo}</span>}
        <ChevronRight className="h-4 w-4" aria-hidden />
      </span>
    </button>
  );
}

interface EligibleJob {
  id: string;
  name: string;
  status: string;
}

interface RunProofResult {
  ok: boolean;
  outcome: {
    status: string;
    insertedSamples: number;
    comparedMeasures: number;
    message?: string | null;
  };
  verdict: { measured: boolean; dataPct: number | null; label: string };
}

function MeasuredProofRunner({ signal }: { signal: MeasuredFidelitySignal }) {
  const { toast } = useToast();
  const [selectedJobId, setSelectedJobId] = useState<string>("");

  // Only completed conversions make sense to prove — they have the
  // DAX-translated expressions + persisted data_mappings the comparator
  // reconstructs the Qlik-field → DAX column resolver from.
  const { data: jobs, isLoading: jobsLoading } = useQuery<EligibleJob[]>({
    queryKey: ["/api/jobs"],
    select: (rows) =>
      (Array.isArray(rows) ? (rows as EligibleJob[]) : []).filter(
        (j) => j.status === "completed",
      ),
  });

  const runMutation = useMutation<RunProofResult>({
    mutationFn: async () => {
      const res = await apiRequest(
        "POST",
        "/api/admin/readiness/measure-fidelity/run",
        { jobId: selectedJobId },
      );
      return (await res.json()) as RunProofResult;
    },
    onSuccess: (res) => {
      if (res.verdict.measured) {
        toast({
          title: "Measured proof produced",
          description: `${res.verdict.label} across ${res.outcome.comparedMeasures} measure(s).`,
        });
      } else {
        toast({
          title: "Run finished — no measured numbers",
          description:
            res.outcome.message ??
            `Runner status: ${res.outcome.status}. Badge stays a heuristic estimate.`,
          variant: "destructive",
        });
      }
      queryClient.invalidateQueries({ queryKey: ["/api/admin/readiness"] });
    },
    onError: (e: Error) =>
      toast({ description: e.message, variant: "destructive" }),
  });

  const canRun = signal.configResolved;
  const eligible = jobs ?? [];

  return (
    <div className="space-y-2 rounded-md border bg-muted/30 px-3 py-3" data-testid="section-run-measured-proof">
      <div className="flex items-center gap-2 text-sm font-medium">
        <PlayCircle className="h-4 w-4" />
        Run a measured proof
      </div>
      {canRun ? (
        <>
          <p className="text-xs text-muted-foreground">
            Pick a representative completed migration and run the live
            Qlik-vs-Power BI comparison to turn the badge into a measured verdict.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Select
              value={selectedJobId}
              onValueChange={setSelectedJobId}
              disabled={jobsLoading || eligible.length === 0 || runMutation.isPending}
            >
              <SelectTrigger className="sm:flex-1" data-testid="select-proof-job">
                <SelectValue
                  placeholder={
                    jobsLoading
                      ? "Loading jobs…"
                      : eligible.length === 0
                        ? "No completed migrations yet"
                        : "Select a migrated dashboard…"
                  }
                />
              </SelectTrigger>
              <SelectContent>
                {eligible.map((j) => (
                  <SelectItem key={j.id} value={j.id} data-testid={`option-proof-job-${j.id}`}>
                    {j.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              onClick={() => runMutation.mutate()}
              disabled={!selectedJobId || runMutation.isPending}
              data-testid="button-run-measured-proof"
            >
              {runMutation.isPending ? "Running…" : "Run measured proof"}
            </Button>
          </div>
        </>
      ) : (
        <p className="text-xs text-muted-foreground" data-testid="text-run-disabled-guidance">
          Configure the Qlik Engine + Power BI XMLA endpoints (and set sampling
          density above &ldquo;off&rdquo;) on the{" "}
          <a href="/admin/measure-fidelity" className="underline text-primary">
            measure-fidelity settings
          </a>{" "}
          page before you can run a proof. Resolve the blockers listed below first.
        </p>
      )}
    </div>
  );
}

function MeasuredFidelityCard({ signal }: { signal: MeasuredFidelitySignal }) {
  const status: CheckStatus = signal.measured
    ? "pass"
    : signal.configResolved
      ? "warn"
      : "manual";
  const densityOff = signal.samplingDensity === "off";
  // Defensive coalescing for the deep optional arrays — a malformed
  // measuredFidelity object (non-array blockers/warnings) would otherwise crash
  // at .length/.map even after the top-level payload guard passes.
  const blockers = Array.isArray(signal.blockers) ? signal.blockers : [];
  const warnings = Array.isArray(signal.warnings) ? signal.warnings : [];

  return (
    <Card
      id="card-measured-fidelity"
      tabIndex={-1}
      className="scroll-mt-24 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
      data-testid="card-measured-fidelity"
    >
      <CardHeader className="pb-3">
        <div className="flex items-start gap-3">
          <StatusIcon status={status} />
          <div className="flex-1 space-y-1">
            <CardTitle className="text-base font-medium">
              Measured migration fidelity proven
            </CardTitle>
            <CardDescription>
              Optional go-live proof: whether a real Qlik-vs-Power BI comparison
              has actually run and produced measured (non-heuristic) numbers.
            </CardDescription>
          </div>
          <Badge
            variant="outline"
            className={
              signal.measured
                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                : "bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30"
            }
            data-testid="badge-measured-verdict"
          >
            {signal.verdictLabel}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 pb-4">
        {/* Once fidelity is PROVEN the config plumbing is history — fold it
            away (still one click from an auditor). While unproven it stays
            open because it is exactly what the operator must fix. */}
        <Collapsible defaultOpen={!signal.measured}>
          <CollapsibleTrigger asChild>
            <button
              type="button"
              className="group flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
              data-testid="button-toggle-fidelity-config"
            >
              <ChevronDown
                className="h-3.5 w-3.5 transition-transform group-data-[state=closed]:-rotate-90"
                aria-hidden
              />
              Comparator configuration
            </button>
          </CollapsibleTrigger>
          <CollapsibleContent>
        <div className="mt-2 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
          <div className="flex items-center justify-between rounded-md border bg-muted/30 px-3 py-2">
            <span className="text-muted-foreground">Sampling density</span>
            <span className="font-medium" data-testid="text-measured-density">
              {signal.samplingDensity}
              {densityOff ? " (comparator disabled)" : ""}
            </span>
          </div>
          <div className="flex items-center justify-between rounded-md border bg-muted/30 px-3 py-2">
            <span className="text-muted-foreground">Comparator would run</span>
            <span className="font-medium" data-testid="text-measured-would-run">
              {signal.configResolved ? "yes" : "no"}
            </span>
          </div>
          <div className="flex items-center justify-between rounded-md border bg-muted/30 px-3 py-2">
            <span className="text-muted-foreground">Power BI XMLA endpoint</span>
            <span className="font-medium">
              {signal.xmlaEndpointResolved ? "resolved" : "not set"}
            </span>
          </div>
          <div className="flex items-center justify-between rounded-md border bg-muted/30 px-3 py-2">
            <span className="text-muted-foreground">Qlik Engine URL</span>
            <span className="font-medium">
              {signal.qlikUrlResolved
                ? `resolved${signal.qlikUrlSource ? ` (${signal.qlikUrlSource})` : ""}`
                : "not set"}
            </span>
          </div>
        </div>
          </CollapsibleContent>
        </Collapsible>

        {signal.lastRun ? (
          <div className="rounded-md border px-3 py-2 text-xs" data-testid="text-measured-last-run">
            <div className="font-medium">Last measured run</div>
            <div className="mt-1 text-muted-foreground">
              Job <code className="rounded bg-muted px-1 py-0.5">{signal.lastRun.jobId}</code> ·{" "}
              {new Date(signal.lastRun.capturedAt).toLocaleString()}
            </div>
            <div className="mt-1 text-muted-foreground">
              matched {signal.lastRun.matched} · mismatched {signal.lastRun.mismatched} · qlik errors{" "}
              {signal.lastRun.qlikErrors} · pbix errors {signal.lastRun.pbixErrors}
            </div>
          </div>
        ) : (
          <Alert>
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle className="text-sm">Not yet proven</AlertTitle>
            <AlertDescription className="text-xs">
              No measured comparison has been run yet, so every fidelity badge stays
              a heuristic estimate.{" "}
              {signal.configResolved
                ? "Config resolves — run a representative dashboard: "
                : "Configure the endpoints, then run: "}
              <code className="rounded bg-muted px-1 py-0.5">
                measure-fidelity run --job &lt;id&gt;
              </code>
            </AlertDescription>
          </Alert>
        )}

        <MeasuredProofRunner signal={signal} />

        {blockers.length > 0 && (
          <div className="space-y-1 text-xs" data-testid="text-measured-blockers">
            <div className="font-medium text-rose-700 dark:text-rose-300">Blockers</div>
            <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
              {blockers.map((b, i) => (
                <li key={i}>{b}</li>
              ))}
            </ul>
          </div>
        )}
        {warnings.length > 0 && (
          <div className="space-y-1 text-xs" data-testid="text-measured-warnings">
            <div className="font-medium text-amber-700 dark:text-amber-300">Warnings</div>
            <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
              {warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function ProgressRing({ ready, total }: { ready: number; total: number }) {
  const pct = total > 0 ? (ready / total) * 100 : 0;
  const radius = 38;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (pct / 100) * circumference;
  const stroke = pct === 100 ? "stroke-emerald-500" : pct >= 60 ? "stroke-amber-500" : "stroke-rose-500";
  return (
    <svg width="100" height="100" viewBox="0 0 100 100" className="shrink-0" aria-hidden>
      <circle cx="50" cy="50" r={radius} className="stroke-muted" strokeWidth="8" fill="none" />
      <circle
        cx="50"
        cy="50"
        r={radius}
        className={stroke}
        strokeWidth="8"
        fill="none"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        strokeLinecap="round"
        transform="rotate(-90 50 50)"
        style={{ transition: "stroke-dashoffset 400ms ease" }}
      />
      <text
        x="50"
        y="55"
        textAnchor="middle"
        className="fill-foreground text-xl font-semibold"
      >
        {Math.round(pct)}%
      </text>
    </svg>
  );
}

export default function Readiness() {
  const { toast } = useToast();
  // Real-session admin gate (Task #516 pattern): non-admins get a clear
  // read-only explanation and the admin-only poller never fires for them.
  // requireMinRole on the server remains the security boundary.
  const { isAdmin, isPending: adminPending } = useSessionAdminState();
  const { data, isLoading, isError, error } = useQuery<ReadinessSnapshot>({
    queryKey: ["/api/admin/readiness"],
    refetchInterval: pollingInterval(15_000),
    refetchOnWindowFocus: true,
    enabled: isAdmin,
  });

  // Which check the "do this next" / blocker links most recently pointed at, so
  // we can briefly ring it after scrolling. Declared before any early return to
  // keep hook ordering stable.
  const [focusedId, setFocusedId] = useState<string | null>(null);

  // The issued attestation certificate (null until the server issues one). Declared
  // before any early return to keep hook ordering stable.
  const [cert, setCert] = useState<CertState | null>(null);

  // Celebrate the moment the last blocker clears — Apple-style "you're done" beat.
  const prevBlocking = useRef<number | null>(null);
  useEffect(() => {
    if (!data) return;
    const prev = prevBlocking.current;
    if (prev !== null && prev > 0 && data.blocking === 0) {
      toast({
        title: "All blockers cleared",
        description: "VizShift is ready for production cutover.",
      });
    }
    prevBlocking.current = data.blocking;
  }, [data, toast]);

  if (adminPending || isLoading) {
    return (
      <div className="space-y-4 p-6">
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-48 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="mx-auto max-w-3xl p-6" data-testid="readiness-admin-required">
        <Card>
          <CardContent className="flex flex-col items-center gap-3 p-8 text-center">
            <Lock className="h-8 w-8 text-muted-foreground" aria-hidden />
            <h1 className="text-lg font-semibold">The Go-Live Cockpit is an admin surface</h1>
            <p className="max-w-md text-sm text-muted-foreground">
              Readiness checks, acknowledgements, and the cutover attestation are
              managed by administrators. Sign in with an admin account to open the
              cockpit.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (isError || !isReadinessSnapshot(data)) {
    return (
      <div className="p-6" data-testid="readiness-unavailable">
        <Alert variant="destructive">
          <XCircle className="h-4 w-4" />
          <AlertTitle>Could not load readiness</AlertTitle>
          <AlertDescription>{(error as Error)?.message ?? "Unknown error."}</AlertDescription>
        </Alert>
      </div>
    );
  }

  const grouped = SEVERITY_ORDER.map((sev) => ({
    severity: sev,
    items: data.checks.filter((c) => c.severity === sev),
  })).filter((g) => g.items.length > 0);

  const allReady = data.ready === data.total;
  const noBlockers = data.blocking === 0;
  const followUps = data.total - data.ready;

  // Honest owner split — derived from real check data (see `ownerOf`). No owner
  // field is invented; VizShift "automates" the checks it can auto-detect and
  // the operator "confirms" the manual ones.
  const autoChecks = data.checks.filter((c) => ownerOf(c) === "vizshift");
  const manualChecks = data.checks.filter((c) => ownerOf(c) === "customer");
  const autoGreen = autoChecks.filter((c) => c.effectiveStatus === "pass").length;
  const manualGreen = manualChecks.filter((c) => c.effectiveStatus === "pass").length;

  // Blocking = the critical checks that aren't green yet (mirrors what the
  // attestation endpoint gates on; we still trust the server's `data.blocking`
  // count for the headline number).
  const blockingChecks = data.checks.filter(
    (c) => c.severity === "critical" && c.effectiveStatus !== "pass",
  );

  // Exactly one next step, in strict priority order: unblock critical → clear
  // operational → prove (optional) fidelity → generate the attestation.
  const firstUnmet =
    data.checks.find((c) => c.severity === "critical" && c.effectiveStatus !== "pass") ??
    data.checks.find((c) => c.severity === "operational" && c.effectiveStatus !== "pass") ??
    data.checks.find((c) => c.severity === "optional" && c.effectiveStatus !== "pass") ??
    null;
  const fidelityUnproven = !!data.measuredFidelity && !data.measuredFidelity.measured;

  const scrollToId = (elId: string) => {
    requestAnimationFrame(() => {
      const el = document.getElementById(elId);
      if (!el) return;
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      // Move real keyboard focus (not just a visual ring) so keyboard and
      // screen-reader users land on the same card a mouse user does, and the
      // card is announced — WCAG 2.4.3 (Focus Order) / Section 508. The target
      // cards carry tabIndex={-1} so they can receive programmatic focus;
      // preventScroll keeps the smooth scroll above from being cancelled.
      el.focus({ preventScroll: true });
    });
  };
  const focusCheck = (id: string) => {
    setFocusedId(id);
    scrollToId(`check-${id}`);
    window.setTimeout(() => setFocusedId((cur) => (cur === id ? null : cur)), 2500);
  };

  // Ask the server to issue the attestation. The server is the sole authority:
  // it returns 409 until zero blocking checks remain, so this button can never
  // fabricate a "cleared" artifact. On success we open a human-readable
  // certificate built entirely from the returned payload.
  const generateAttestation = async () => {
    try {
      const res = await fetch("/api/admin/readiness/attestation", {
        credentials: "include",
      });
      if (res.status === 409) {
        let blocking: unknown = "Some";
        try {
          blocking = JSON.parse(await res.text())?.blocking ?? "Some";
        } catch {
          /* keep the default label */
        }
        toast({
          title: "Attestation refused",
          description: `${blocking} blocking check(s) must be cleared first.`,
          variant: "destructive",
        });
        return;
      }
      if (!res.ok) {
        toast({ description: `Attestation failed (${res.status}).`, variant: "destructive" });
        return;
      }
      // Hash the EXACT bytes we also let the user download, so an auditor's
      // recompute over the JSON bundle matches this certificate's checksum.
      const rawText = await res.text();
      let payload: AttestationPayload;
      try {
        payload = JSON.parse(rawText) as AttestationPayload;
      } catch {
        toast({ description: "Attestation response was not valid JSON.", variant: "destructive" });
        return;
      }
      const checksum = await sha256Hex(rawText);
      // Freeze the per-check rows at issuance (owner is derived from the live
      // snapshot's static manual/auto classification exactly once here) so the
      // certificate can never drift as the readiness poll keeps refetching.
      const rows = buildCertRows(payload, data.checks);
      setCert({ payload, rawText, checksum, rows });
    } catch (e) {
      toast({ description: (e as Error).message, variant: "destructive" });
    }
  };

  // Secondary "download raw JSON" — writes the EXACT server-issued bytes (the
  // same bytes the checksum was computed over), never a re-serialization.
  const downloadRawJson = (c: CertState) => {
    const blob = new Blob([c.rawText], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `vizshift-readiness-attestation-${c.payload.attestedAt.slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast({ description: "Raw JSON attestation downloaded." });
  };

  const downloadCertPdf = (c: CertState) => {
    try {
      exportAttestationCertificatePdf({
        organization: PLATFORM_ORGANIZATION,
        environment: c.payload.environment,
        verdict: "Cleared to cut over",
        attestedAt: c.payload.attestedAt,
        attestedBy: c.payload.attestedBy,
        total: c.payload.total,
        ready: c.payload.ready,
        acknowledged: c.payload.acknowledged,
        checksum: c.checksum,
        measuredFidelityLabel: c.payload.measuredFidelity?.verdictLabel ?? null,
        measuredFidelityProven: c.payload.measuredFidelity?.measured ?? false,
        checks: c.rows,
      });
      toast({ description: "PDF certificate downloaded." });
    } catch (e) {
      toast({
        description: `Could not generate the PDF certificate: ${(e as Error).message}`,
        variant: "destructive",
      });
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6" data-testid="page-readiness">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Rocket className="h-6 w-6 text-primary" aria-hidden />
            <h1 className="text-2xl font-semibold tracking-tight">Go-Live Cockpit</h1>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            One verdict, one next step. VizShift verifies everything it can reach — live
            probes, real sweeps, measured audits — and your team signs only what software
            can&apos;t see.
          </p>
        </div>
        {/* Support export: one JSON with versions, config presence (names
            only), health probes, queue counts, and security posture — safe to
            attach to a ticket (no secrets, no PHI). */}
        <Button variant="outline" size="sm" asChild data-testid="button-diagnostic-bundle">
          <a href="/api/admin/diagnostics" download>
            <FileDown className="mr-1 h-4 w-4" aria-hidden />
            Diagnostic bundle
          </a>
        </Button>
      </div>

      {/* ONE verdict. Everything on the page hangs off this card: the ring,
          the headline, the attestation (when earned), the locked list (when
          not), and the single next step. */}
      <Card
        data-testid="card-verdict"
        className={
          data.blocking > 0
            ? "border-rose-300 dark:border-rose-800"
            : "border-emerald-300 dark:border-emerald-800"
        }
      >
        <CardContent className="flex flex-col gap-6 p-6 sm:flex-row sm:items-center">
          <ProgressRing ready={data.ready} total={data.total} />
          <div className="flex-1 space-y-3">
            <div>
              <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Go-live verdict
              </div>
              <div
                className={
                  noBlockers
                    ? "flex items-center gap-2 text-3xl font-semibold tracking-tight text-emerald-700 dark:text-emerald-300"
                    : "flex items-center gap-2 text-3xl font-semibold tracking-tight"
                }
                data-testid="text-hero-headline"
              >
                {noBlockers ? (
                  <Sparkles className="h-6 w-6 shrink-0" aria-hidden />
                ) : (
                  <Lock className="h-6 w-6 shrink-0 text-rose-500" aria-hidden />
                )}
                {noBlockers ? "Cleared to cut over" : "Not cleared to cut over"}
              </div>
              <p className="mt-1 text-sm text-muted-foreground" data-testid="text-readiness-summary">
                {data.ready} / {data.total} checks passing
                {noBlockers
                  ? allReady
                    ? " — everything green."
                    : ` — ${followUps} non-blocking follow-up${followUps === 1 ? "" : "s"} tracked below.`
                  : ` — ${data.blocking} blocking ${data.blocking === 1 ? "check stands" : "checks stand"} between you and production.`}
              </p>
            </div>

            {noBlockers && (
              <Button
                size="lg"
                onClick={generateAttestation}
                data-testid="button-download-attestation"
                title="Open a signed-off readiness attestation certificate"
              >
                <Rocket className="mr-1 h-4 w-4" aria-hidden />
                Generate &ldquo;Cleared to cut over&rdquo; attestation
              </Button>
            )}

            <div className="flex flex-wrap items-center gap-2 text-xs">
              {data.blocking > 0 ? (
                <Badge variant="destructive" data-testid="badge-blocking">
                  {data.blocking} blocking production
                </Badge>
              ) : (
                <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30" variant="outline" data-testid="badge-no-blockers">
                  No production blockers
                </Badge>
              )}
              {data.acknowledged > 0 && (
                <Badge variant="outline">{data.acknowledged} manually acknowledged</Badge>
              )}
              <Badge variant="outline" data-testid="badge-environment">
                {data.environment === "production" ? "Production" : "Development"} environment
              </Badge>
              <Badge variant="outline" className="gap-1" data-testid="text-owner-vizshift-count">
                <ShieldCheck className="h-3 w-3 text-blue-600 dark:text-blue-400" aria-hidden />
                VizShift automates {autoGreen}/{autoChecks.length}
              </Badge>
              <Badge variant="outline" className="gap-1" data-testid="text-owner-customer-count">
                <Users className="h-3 w-3 text-violet-600 dark:text-violet-400" aria-hidden />
                Your team confirms {manualGreen}/{manualChecks.length}
              </Badge>
            </div>
          </div>
        </CardContent>

        {!noBlockers && (
          <div className="border-t px-6 py-3" data-testid="list-blocking-checks">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>
                The signed attestation stays locked (the server refuses it, 409) until:
              </span>
              {blockingChecks.map((c, i) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => focusCheck(c.id)}
                  className="underline underline-offset-2 hover:text-foreground"
                  data-testid={`link-blocking-${c.id}`}
                >
                  {c.title}
                  {i < blockingChecks.length - 1 ? "," : ""}
                </button>
              ))}
            </div>
          </div>
        )}

        {!noBlockers && firstUnmet && (
          <div className="space-y-3 border-t bg-primary/5 px-6 py-4" data-testid="card-next-action">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-primary">
              <ArrowRight className="h-4 w-4" aria-hidden />
              Do this next — the one step that matters right now
            </div>
            <CheckCard check={firstUnmet} idPrefix="hero-" />
            {data.blocking > 1 && (
              <p className="text-xs text-muted-foreground">
                Then {data.blocking - 1} more blocking{" "}
                {data.blocking - 1 === 1 ? "check" : "checks"} — the next one rotates in
                here as each clears.
              </p>
            )}
          </div>
        )}

        {noBlockers && (firstUnmet || fidelityUnproven) && (
          <div className="flex flex-wrap items-center gap-2 border-t px-6 py-3 text-sm">
            <ArrowRight className="h-4 w-4 shrink-0 text-primary" aria-hidden />
            <span className="text-muted-foreground">
              Next (nothing here blocks the cutover):
            </span>
            {firstUnmet ? (
              <button
                type="button"
                onClick={() => focusCheck(firstUnmet.id)}
                className="font-medium underline underline-offset-2"
                data-testid="button-next-action"
              >
                {firstUnmet.title}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => scrollToId("card-measured-fidelity")}
                className="font-medium underline underline-offset-2"
                data-testid="button-next-action"
              >
                Prove measured fidelity (optional)
              </button>
            )}
          </div>
        )}
      </Card>

      {/* The full, honest ledger — unmet checks expanded and workable, verified
          ones folded into a one-line receipt (each still one click from its
          full evidence card). */}
      {grouped.map((group) => {
        const unmet = group.items.filter((c) => c.effectiveStatus !== "pass");
        const met = group.items.filter((c) => c.effectiveStatus === "pass");
        return (
          <section key={group.severity} className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                {SEVERITY_LABEL[group.severity]}
              </h2>
              <span
                className="text-xs text-muted-foreground"
                data-testid={`text-group-count-${group.severity}`}
              >
                {met.length}/{group.items.length} verified
              </span>
            </div>
            {unmet.length > 0 && (
              <div className="space-y-3">
                {unmet.map((c) => (
                  <CheckCard key={c.id} check={c} highlight={focusedId === c.id} />
                ))}
              </div>
            )}
            {met.length > 0 && (
              <Collapsible>
                <CollapsibleTrigger asChild>
                  <button
                    type="button"
                    className="group flex w-full items-center gap-2 rounded-md border bg-muted/30 px-3 py-2 text-left text-sm hover:bg-muted/60"
                    data-testid={`button-verified-${group.severity}`}
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" aria-hidden />
                    <span className="font-medium">
                      {unmet.length === 0
                        ? `All ${met.length} verified`
                        : `${met.length} verified`}
                    </span>
                    <span className="hidden text-xs text-muted-foreground sm:inline">
                      — each backed by live detection or a signed acknowledgement
                    </span>
                    <ChevronDown
                      className="ml-auto h-4 w-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180"
                      aria-hidden
                    />
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent className="space-y-2 pt-2">
                  {met.map((c) => (
                    <VerifiedRow key={c.id} check={c} />
                  ))}
                </CollapsibleContent>
              </Collapsible>
            )}
          </section>
        );
      })}

      {data.measuredFidelity && <MeasuredFidelityCard signal={data.measuredFidelity} />}

      {/* Single front door: hand off the dashboard-migration work to the Command Center. */}
      <div className="flex flex-col gap-2 rounded-md border bg-muted/30 px-4 py-3 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
        <span>
          The migration work itself — upload → convert → validate → deploy — lives in
          the Command Center.
        </span>
        <Button asChild variant="ghost" size="sm" data-testid="link-command-center">
          <Link href="/command-center">
            Open Command Center
            <ArrowRight className="ml-1 h-4 w-4" aria-hidden />
          </Link>
        </Button>
      </div>

      {/* The auditor-grade attestation certificate — a human-readable presentation
          of the EXACT server-issued, 409-gated payload. Opens only after the
          server issues one (see generateAttestation). */}
      <Dialog open={cert !== null} onOpenChange={(open) => { if (!open) setCert(null); }}>
        <DialogContent
          className="max-w-3xl max-h-[90vh] overflow-y-auto"
          data-testid="dialog-attestation-certificate"
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-emerald-500" aria-hidden />
              Go-Live Readiness Attestation
            </DialogTitle>
            <DialogDescription>
              A signed, dated snapshot of every readiness check at attestation time. VizShift's
              server issued this only because zero blocking checks remained — the artifact cannot
              overclaim.
            </DialogDescription>
          </DialogHeader>

          {cert && (
            <div className="space-y-5">
              {/* Verdict banner */}
              <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-4 dark:border-emerald-800 dark:bg-emerald-950/40">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300">
                    <ShieldCheck className="h-5 w-5" aria-hidden />
                    <span className="text-lg font-semibold" data-testid="text-cert-verdict">
                      Cleared to cut over
                    </span>
                  </div>
                  <Badge
                    variant="outline"
                    className="border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                    data-testid="badge-cert-environment"
                  >
                    {cert.payload.environment === "production" ? "Production" : "Development"}
                  </Badge>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">
                  {cert.payload.ready} of {cert.payload.total} checks verified · 0 blocking.
                </p>
              </div>

              {/* Meta grid */}
              <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                <div className="rounded-md border bg-muted/30 px-3 py-2">
                  <div className="text-xs uppercase tracking-wide text-muted-foreground">
                    Organization
                  </div>
                  <div className="font-medium" data-testid="text-cert-organization">
                    {PLATFORM_ORGANIZATION}
                  </div>
                </div>
                <div className="rounded-md border bg-muted/30 px-3 py-2">
                  <div className="text-xs uppercase tracking-wide text-muted-foreground">
                    Environment
                  </div>
                  <div className="font-medium" data-testid="text-cert-environment">
                    {cert.payload.environment === "production" ? "Production" : "Development"}
                  </div>
                </div>
                <div className="rounded-md border bg-muted/30 px-3 py-2">
                  <div className="text-xs uppercase tracking-wide text-muted-foreground">
                    Attested at
                  </div>
                  <div className="font-medium" data-testid="text-cert-attested-at">
                    {new Date(cert.payload.attestedAt).toLocaleString()}
                  </div>
                </div>
                <div className="rounded-md border bg-muted/30 px-3 py-2">
                  <div className="text-xs uppercase tracking-wide text-muted-foreground">
                    Attested by
                  </div>
                  <div className="font-medium" data-testid="text-cert-attested-by">
                    {cert.payload.attestedBy ?? "—"}
                  </div>
                </div>
                <div className="rounded-md border bg-muted/30 px-3 py-2">
                  <div className="text-xs uppercase tracking-wide text-muted-foreground">
                    Checks verified
                  </div>
                  <div className="font-medium" data-testid="text-cert-ready">
                    {cert.payload.ready} / {cert.payload.total}
                  </div>
                </div>
                <div className="rounded-md border bg-muted/30 px-3 py-2">
                  <div className="text-xs uppercase tracking-wide text-muted-foreground">
                    Manually acknowledged
                  </div>
                  <div className="font-medium" data-testid="text-cert-acknowledged">
                    {cert.payload.acknowledged}
                  </div>
                </div>
              </div>

              {/* Integrity checksum */}
              <div className="rounded-md border bg-muted/30 p-3">
                <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Integrity checksum (SHA-256)
                </div>
                <div className="mt-1 break-all font-mono text-xs" data-testid="text-cert-checksum">
                  {cert.checksum ?? "Checksum unavailable in this browser."}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  Computed over the server-issued attestation payload. Recompute it over the
                  downloaded JSON bundle to verify this certificate is unaltered — a content
                  checksum, not a server cryptographic signature.
                </p>
              </div>

              {/* Measured-fidelity honesty note (verbatim server label) */}
              {cert.payload.measuredFidelity && (
                <div
                  className="rounded-md border bg-muted/30 p-3 text-sm"
                  data-testid="text-cert-measured"
                >
                  <span className="font-medium">Measured migration fidelity: </span>
                  <span>{cert.payload.measuredFidelity.verdictLabel}</span>
                  {!cert.payload.measuredFidelity.measured && (
                    <span className="text-muted-foreground">
                      {" "}
                      — heuristic estimate, not a measured proof.
                    </span>
                  )}
                </div>
              )}

              {/* Per-check table with derived owner + verified status + sign-off */}
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs uppercase text-muted-foreground">
                      <th className="py-2 pr-3 font-medium">Check</th>
                      <th className="py-2 pr-3 font-medium">Owner</th>
                      <th className="py-2 pr-3 font-medium">Verified status</th>
                      <th className="py-2 font-medium">Sign-off</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cert.rows.map((row) => (
                      <tr
                        key={row.id}
                        className="border-b align-top"
                        data-testid={`row-cert-check-${row.id}`}
                      >
                        <td className="py-2 pr-3">{row.title}</td>
                        <td className="py-2 pr-3 text-muted-foreground">{row.ownerLabel}</td>
                        <td className="py-2 pr-3">{row.statusLabel}</td>
                        <td className="py-2">
                          {row.signedOffBy ? (
                            <span>
                              {row.signedOffBy}
                              {row.signedOffAt ? ` · ${row.signedOffAt}` : ""}
                              {row.note ? (
                                <span className="block text-xs text-muted-foreground">
                                  {row.note}
                                </span>
                              ) : null}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <DialogFooter className="gap-2 sm:justify-between">
            <Button variant="ghost" onClick={() => setCert(null)} data-testid="button-cert-close">
              Close
            </Button>
            <div className="flex gap-2">
              <Button
                variant="outline"
                onClick={() => cert && downloadRawJson(cert)}
                data-testid="button-cert-download-json"
              >
                Download raw JSON
              </Button>
              <Button
                onClick={() => cert && downloadCertPdf(cert)}
                data-testid="button-cert-download-pdf"
              >
                <Rocket className="mr-1 h-4 w-4" aria-hidden />
                Download PDF certificate
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
