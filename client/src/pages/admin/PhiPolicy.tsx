import { useEffect, useMemo, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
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
  ShieldAlert,
  ShieldCheck,
  Save,
  Trash2,
  Upload,
  PlayCircle,
  AlertTriangle,
  Plus,
  X,
} from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import type { MovementPhiPolicy } from "@shared/fabricMovement";

type PolicyMode = "block" | "redact_then_send" | "allow_with_consent";

interface PolicySnapshot {
  mode: PolicyMode;
  classes: Record<string, boolean>;
  mrnPatterns: string[];
  inlineLoadMaxRows: number;
  nameAllowlistConfigured: boolean;
  nameAllowlistBits: number | null;
  nameAllowlistHashes: number | null;
}

interface PolicyResponse extends PolicySnapshot {
  defaults: PolicySnapshot;
  classes_meta: string[];
  /** Task #493 — movement-gate consequence policy (detectors are shared). */
  movement?: MovementPhiPolicy;
  movement_defaults?: MovementPhiPolicy;
}

interface TestResponse {
  action: "pass" | "block" | "redact";
  matches: { class: string; count: number }[];
  reason: string;
  wouldHaveRedacted: boolean;
}

type PurgeState = "pending" | "running" | "succeeded" | "retryable_failed" | "terminal_failed";

interface PurgeSweep {
  id: string;
  startedAt: string;
  completedAt: string | null;
  status: "running" | "succeeded" | "failed";
  discoveredJobs: number;
  claimedJobs: number;
  deletedObjects: number;
  retryableFailures: number;
  terminalFailures: number;
  reconciliationDrift: number;
  reconciliationUnknown: number;
  lastError: string | null;
}

interface PurgeOperatorItem {
  jobId: string;
  jobName: string;
  objectKind: string;
  state: PurgeState;
  attempts: number;
  nextAttemptAt: string | null;
  leaseExpiresAt: string | null;
  reconciliationState: "unchecked" | "confirmed_absent" | "drift_present" | "unknown";
  lastError: string | null;
}

export interface RetentionResponse {
  policy: {
    enabled: boolean;
    purgeAfterDays: number;
    sweepIntervalMs: number;
    batchSize: number;
    leaseMs: number;
    deleteTimeoutMs: number;
    retryBaseMs: number;
    retryCapMs: number;
    maxAttempts: number;
    reconciliationBatchSize: number;
  };
  counts: {
    terminalJobs: number;
    purgedJobs: number;
    eligibleJobs: number;
  };
  purge: {
    parentsByState: Record<PurgeState, number>;
    objectsByState: Record<PurgeState, number>;
    oldestUnfinishedEligibleAt: string | null;
    nextAttemptAt: string | null;
    lastSuccessfulAt: string | null;
    driftCount: number;
    unknownCount: number;
    latestSweepAt: string | null;
    latestSuccessfulSweepAt: string | null;
    latestSweep: PurgeSweep | null;
    operatorItems: PurgeOperatorItem[];
  };
  /** DB-backed alias of purge.latestSweep retained for older clients. */
  lastRun: PurgeSweep | null;
}

/**
 * Runtime shape guard for the `/api/admin/phi-policy` payload. Only the fields
 * the editable draft actually reads are checked. A malformed/unexpected
 * response (e.g. an array instead of the object shape) is NOT hydrated into the
 * draft, so the page shows an explicit "policy unavailable" message rather than
 * crashing at `MODE_DESCRIPTIONS[draft.mode]` / `draft.mrnPatterns.map`.
 */
/**
 * Runtime shape guard for the `/api/admin/retention` payload. Guards the nested
 * `policy`/`counts` objects the read-only card dereferences so a malformed
 * response (e.g. an empty array) collapses to the "unavailable" branch instead
 * of crashing at `retention.data.policy.enabled`.
 */
function isRetentionResponse(d: unknown): d is RetentionResponse {
  if (!d || typeof d !== "object" || Array.isArray(d)) return false;
  const p = d as Partial<RetentionResponse>;
  return (
    typeof p.policy === "object" &&
    p.policy !== null &&
    typeof p.counts === "object" &&
    p.counts !== null &&
    typeof p.purge === "object" &&
    p.purge !== null &&
    Array.isArray(p.purge.operatorItems)
  );
}

function displayTime(value: string | null): string {
  return value ? new Date(value).toLocaleString() : "Never";
}

function displayAge(value: string | null): string {
  if (!value) return "None";
  const milliseconds = Math.max(0, Date.now() - new Date(value).getTime());
  const hours = Math.floor(milliseconds / 3_600_000);
  return hours < 48 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

export function RetentionOperations({ data }: { data: RetentionResponse }) {
  const { purge } = data;
  const parent = purge.parentsByState;
  const attentionCount =
    parent.running + parent.retryable_failed + parent.terminal_failed +
    purge.driftCount + purge.unknownCount;
  const healthySweep = purge.latestSweep?.status === "succeeded" && attentionCount === 0;

  return (
    <div className="space-y-4" data-testid="retention-operations">
      <section aria-labelledby="purge-job-status-heading" className="space-y-3">
        <h3 id="purge-job-status-heading" className="font-medium">Purge-job backlog</h3>
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          {[
            ["Backlog", parent.pending + parent.retryable_failed, "pending or retryable"],
            ["Currently running", parent.running, "leased jobs"],
            ["Retryable failures", parent.retryable_failed, "will retry with backoff"],
            ["Terminal failures", parent.terminal_failed, "operator action required"],
            ["Oldest unfinished", displayAge(purge.oldestUnfinishedEligibleAt), displayTime(purge.oldestUnfinishedEligibleAt)],
          ].map(([label, value, help]) => (
            <div className="rounded-md border p-3" key={label}>
              <p className="text-xs text-muted-foreground">{label}</p>
              <p className="text-xl font-semibold">{value}</p>
              <p className="text-xs text-muted-foreground mt-1">{help}</p>
            </div>
          ))}
        </div>
        <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
          <div><dt className="text-muted-foreground">Next retry</dt><dd>{displayTime(purge.nextAttemptAt)}</dd></div>
          <div><dt className="text-muted-foreground">Last sweep</dt><dd>{displayTime(purge.latestSweepAt)}</dd></div>
          <div><dt className="text-muted-foreground">Last successful sweep</dt><dd>{displayTime(purge.latestSuccessfulSweepAt)}</dd></div>
          <div><dt className="text-muted-foreground">Last object completion</dt><dd>{displayTime(purge.lastSuccessfulAt)}</dd></div>
        </dl>
      </section>

      <section aria-labelledby="purge-reconciliation-heading" className="space-y-2">
        <h3 id="purge-reconciliation-heading" className="font-medium">Reconciliation inspection</h3>
        <div className="flex flex-wrap gap-2">
          <Badge variant={purge.driftCount > 0 ? "destructive" : "secondary"}>
            Drift: {purge.driftCount}
          </Badge>
          <Badge variant={purge.unknownCount > 0 ? "destructive" : "secondary"}>
            Unknown: {purge.unknownCount}
          </Badge>
        </div>
      </section>

      {!purge.latestSweep ? (
        <Alert>
          <AlertTitle>No durable sweep has run</AlertTitle>
          <AlertDescription>
            {data.policy.enabled
              ? "The policy is enabled, but no worker sweep is recorded yet."
              : "Retention is disabled and no worker sweep is recorded."}
          </AlertDescription>
        </Alert>
      ) : healthySweep ? (
        <Alert>
          <ShieldCheck className="h-4 w-4" />
          <AlertTitle>Latest sweep completed successfully</AlertTitle>
          <AlertDescription>
            This confirms a healthy sweep, not that every retained object has been purged.
            Pending objects may still be outside this sweep's bounded batch.
          </AlertDescription>
        </Alert>
      ) : (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Purge operation needs attention</AlertTitle>
          <AlertDescription>
            Latest sweep: {purge.latestSweep.status}. Running work, retries, terminal failures,
            drift, or unknown inspections require monitoring or operator action.
          </AlertDescription>
        </Alert>
      )}

      <section aria-labelledby="purge-attention-heading" className="space-y-2">
        <h3 id="purge-attention-heading" className="font-medium">Items needing attention</h3>
        {purge.operatorItems.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="retention-attention-empty">
            No running, failed, or drifted items are in the bounded operator view.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full min-w-[760px] text-sm">
              <caption className="sr-only">Bounded purge items requiring operator attention</caption>
              <thead className="bg-muted/50 text-left">
                <tr>
                  <th className="p-2">Job</th><th className="p-2">Object kind</th>
                  <th className="p-2">State</th><th className="p-2">Attempts</th>
                  <th className="p-2">Next attempt / lease expiry</th>
                  <th className="p-2">Reconciliation</th><th className="p-2">Sanitized error</th>
                </tr>
              </thead>
              <tbody>
                {purge.operatorItems.map((item, index) => (
                  <tr className="border-t align-top" key={`${item.jobId}-${item.objectKind}-${index}`}>
                    <td className="p-2"><div>{item.jobName}</div><div className="text-xs text-muted-foreground">{item.jobId}</div></td>
                    <td className="p-2">{item.objectKind}</td>
                    <td className="p-2">{item.state.replaceAll("_", " ")}</td>
                    <td className="p-2">{item.attempts}</td>
                    <td className="p-2">{displayTime(item.nextAttemptAt ?? item.leaseExpiresAt)}</td>
                    <td className="p-2">{item.reconciliationState.replaceAll("_", " ")}</td>
                    <td className="p-2 max-w-xs break-words">{item.lastError ?? "None"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function isPolicyResponse(d: unknown): d is PolicyResponse {
  if (!d || typeof d !== "object" || Array.isArray(d)) return false;
  const p = d as Partial<PolicyResponse>;
  return (
    typeof p.mode === "string" &&
    typeof p.classes === "object" &&
    p.classes !== null &&
    !Array.isArray(p.classes) &&
    Array.isArray(p.mrnPatterns)
  );
}

/** Shape guard for the nested movement-gate policy (absent on older payloads
 *  and on malformed mocks — the card then shows an explicit unavailable line
 *  instead of crashing). */
function isMovementPolicy(d: unknown): d is MovementPhiPolicy {
  if (!d || typeof d !== "object" || Array.isArray(d)) return false;
  const p = d as Partial<MovementPhiPolicy>;
  return (
    (p.mode === "warn_and_acknowledge" || p.mode === "block") &&
    (p.ackMinRole === "admin" || p.ackMinRole === "analyst")
  );
}

const MODE_DESCRIPTIONS: Record<PolicyMode, { label: string; tone: "destructive" | "default" | "secondary"; help: string }> = {
  block: {
    label: "Block",
    tone: "destructive",
    help: "Refuse the OpenAI call when PHI is detected. Recommended for any tenant subject to HIPAA review.",
  },
  redact_then_send: {
    label: "Redact then send",
    tone: "default",
    help: "Replace matched spans with <PHI:CLASS> placeholders before forwarding to OpenAI.",
  },
  allow_with_consent: {
    label: "Allow with consent",
    tone: "secondary",
    help: "Pass PHI through unchanged. Each individual call still requires the caller to assert consent — calls without attestation are blocked.",
  },
};

const CLASS_LABELS: Record<string, string> = {
  mrn: "Medical Record Number (MRN)",
  ssn: "Social Security Number (SSN)",
  dob: "Date of Birth (in identifying context)",
  us_phone: "US phone number",
  email: "Email address",
  name_allowlist: "Name allowlist (Bloom filter)",
  inline_load_rows: "INLINE LOAD blocks > N rows",
};

export default function PhiPolicyAdmin() {
  const { toast } = useToast();
  const status = useQuery<PolicyResponse>({ queryKey: ["/api/admin/phi-policy"] });
  const retention = useQuery<RetentionResponse>({ queryKey: ["/api/admin/retention"] });

  const [draft, setDraft] = useState<PolicySnapshot | null>(null);
  const [movementDraft, setMovementDraft] = useState<MovementPhiPolicy | null>(null);
  const [namesText, setNamesText] = useState("");
  const [testInput, setTestInput] = useState(
    "Translate SUM(Sales) to DAX. Patient MRN: 1234567 needs review.",
  );
  const [testResult, setTestResult] = useState<TestResponse | null>(null);
  const [newPattern, setNewPattern] = useState("");

  // Always re-hydrate the editable draft when fresh server data arrives
  // (after a save/upload invalidation). Keying on dataUpdatedAt ensures
  // we pick up server-normalized values instead of holding the previous
  // draft after a successful mutation.
  useEffect(() => {
    // Only hydrate the editable draft from a well-shaped object payload. A
    // malformed response (e.g. an empty array) leaves draft null and surfaces
    // the "policy unavailable" message below instead of crashing on draft.*.
    if (!isPolicyResponse(status.data)) return;
    const { defaults: _d, classes_meta: _cm, movement, movement_defaults: _md, ...snap } = status.data;
    setDraft(snap);
    setMovementDraft(isMovementPolicy(movement) ? { ...movement } : null);
  }, [status.dataUpdatedAt]);

  // Validated retention payload — null unless it matches the expected nested
  // object shape, so the read-only card never dereferences policy/counts on a
  // malformed (e.g. array) response.
  const retentionData = isRetentionResponse(retention.data) ? retention.data : null;

  const dirty = useMemo(() => {
    if (!status.data || !draft) return false;
    return JSON.stringify(draft) !== JSON.stringify({
      mode: status.data.mode,
      classes: status.data.classes,
      mrnPatterns: status.data.mrnPatterns,
      inlineLoadMaxRows: status.data.inlineLoadMaxRows,
      nameAllowlistConfigured: status.data.nameAllowlistConfigured,
      nameAllowlistBits: status.data.nameAllowlistBits,
      nameAllowlistHashes: status.data.nameAllowlistHashes,
    });
  }, [status.data, draft]);

  const saveMutation = useMutation({
    mutationFn: async (body: {
      mode: PolicyMode;
      classes: Record<string, boolean>;
      mrnPatterns: string[];
      inlineLoadMaxRows: number;
    }) => apiRequest("PUT", "/api/admin/phi-policy", body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/phi-policy"] });
      toast({ title: "PHI policy saved", description: "Policy change recorded in the audit chain." });
    },
    onError: (err: any) =>
      toast({ variant: "destructive", title: "Save failed", description: err?.message ?? "Unknown error" }),
  });

  const movementDirty = useMemo(() => {
    if (!movementDraft || !isPolicyResponse(status.data) || !isMovementPolicy(status.data.movement)) {
      return false;
    }
    return (
      movementDraft.mode !== status.data.movement.mode ||
      movementDraft.ackMinRole !== status.data.movement.ackMinRole
    );
  }, [status.data, movementDraft]);

  const movementSaveMutation = useMutation({
    mutationFn: async (body: MovementPhiPolicy) =>
      apiRequest("PUT", "/api/admin/phi-policy/movement", body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/phi-policy"] });
      toast({
        title: "Movement gate saved",
        description: "Policy change recorded in the audit chain.",
      });
    },
    onError: (err: any) =>
      toast({ variant: "destructive", title: "Save failed", description: err?.message ?? "Unknown error" }),
  });

  const namesUploadMutation = useMutation({
    mutationFn: async (names: string[]) =>
      apiRequest("PUT", "/api/admin/phi-policy/names", { names }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/phi-policy"] });
      setNamesText("");
      toast({ title: "Name allowlist hashed", description: "Bloom filter persisted; raw names discarded." });
    },
    onError: (err: any) =>
      toast({ variant: "destructive", title: "Upload failed", description: err?.message ?? "Unknown error" }),
  });

  const namesClearMutation = useMutation({
    mutationFn: async () => apiRequest("DELETE", "/api/admin/phi-policy/names"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/phi-policy"] });
      toast({ title: "Name allowlist cleared" });
    },
  });

  const testMutation = useMutation({
    mutationFn: async (text: string) => {
      const res = await apiRequest("POST", "/api/admin/phi-policy/test", {
        messages: [{ role: "user", content: text }],
      });
      return (await res.json()) as TestResponse;
    },
    onSuccess: (r) => setTestResult(r),
    onError: (err: any) =>
      toast({ variant: "destructive", title: "Dry-run failed", description: err?.message ?? "Unknown error" }),
  });

  if (status.isError) {
    return (
      <div className="container mx-auto p-6">
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Could not load PHI policy</AlertTitle>
          <AlertDescription>{(status.error as Error)?.message}</AlertDescription>
        </Alert>
      </div>
    );
  }

  if (status.isLoading) {
    return (
      <div className="container mx-auto p-6 space-y-4">
        <Skeleton className="h-12 w-1/2" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  // Loading finished but the payload was missing or malformed (draft was never
  // hydrated). Show an explicit, non-crashing message rather than spinning
  // forever or dereferencing a null draft.
  if (!draft) {
    return (
      <div className="container mx-auto p-6" data-testid="phi-policy-unavailable">
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>PHI policy unavailable</AlertTitle>
          <AlertDescription>
            The policy service returned an unexpected or malformed response. Reload the page; if
            this persists, check your permissions or the server logs.
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="container mx-auto p-6 space-y-6" data-testid="page-phi-policy">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <ShieldCheck className="h-6 w-6 text-primary" />
            Outbound PHI Policy
          </h1>
          <p className="text-muted-foreground mt-1 max-w-2xl">
            Controls every outbound OpenAI call. Every block, redact, consent, and policy edit
            is recorded in the SHA-256 audit chain. Default mode is <strong>block</strong>.
          </p>
        </div>
        <Badge variant={MODE_DESCRIPTIONS[draft.mode].tone} className="text-sm" data-testid="badge-current-mode">
          {MODE_DESCRIPTIONS[draft.mode].label}
        </Badge>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Enforcement mode</CardTitle>
          <CardDescription>How the chokepoint reacts when PHI is detected.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <Label htmlFor="mode">Mode</Label>
            <Select
              value={draft.mode}
              onValueChange={(v) => setDraft({ ...draft, mode: v as PolicyMode })}
            >
              <SelectTrigger id="mode" className="w-full mt-2" data-testid="select-mode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="block">Block (recommended)</SelectItem>
                <SelectItem value="redact_then_send">Redact then send</SelectItem>
                <SelectItem value="allow_with_consent">Allow with consent</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-sm text-muted-foreground mt-2">{MODE_DESCRIPTIONS[draft.mode].help}</p>
          </div>
        </CardContent>
      </Card>

      {/* Task #493 — movement-gate consequence policy. Shares the detector
          definitions above; only what HAPPENS on a hit differs. */}
      <Card data-testid="card-movement-gate">
        <CardHeader>
          <CardTitle>Data movement gate</CardTitle>
          <CardDescription>
            Separate from the outbound-AI policy above: this controls what happens when a QVD
            mapping's stored field names, load script, or source metadata show PHI indicators
            and someone tries to move that data into Fabric. The check reads stored names,
            scripts, and metadata — never the data itself — so a clear result is not a
            guarantee the data is PHI-free.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {movementDraft ? (
            <>
              <div>
                <Label htmlFor="movement-mode">When indicators are found</Label>
                <Select
                  value={movementDraft.mode}
                  onValueChange={(v) =>
                    setMovementDraft({ ...movementDraft, mode: v as MovementPhiPolicy["mode"] })
                  }
                >
                  <SelectTrigger id="movement-mode" className="w-full mt-2" data-testid="select-movement-mode">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="warn_and_acknowledge">Warn and require acknowledgment</SelectItem>
                    <SelectItem value="block">Block movement outright</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-sm text-muted-foreground mt-2">
                  {movementDraft.mode === "block"
                    ? "Flagged mappings cannot be moved at all until an admin relaxes this policy."
                    : "Flagged mappings need a recorded acknowledgment before Copy jobs can be created or run. The acknowledgment is invalidated automatically when the mapping's fields, script, or metadata change."}
                </p>
              </div>
              <div>
                <Label htmlFor="movement-ack-role">Who may acknowledge</Label>
                <Select
                  value={movementDraft.ackMinRole}
                  onValueChange={(v) =>
                    setMovementDraft({
                      ...movementDraft,
                      ackMinRole: v as MovementPhiPolicy["ackMinRole"],
                    })
                  }
                >
                  <SelectTrigger id="movement-ack-role" className="w-full mt-2" data-testid="select-movement-ack-role">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="admin">Admins only</SelectItem>
                    <SelectItem value="analyst">Analysts and admins</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <p className="text-xs text-muted-foreground">
                A failed check always refuses movement regardless of these settings — the gate
                fails closed, and acknowledgment never overrides an error.
              </p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground" data-testid="text-movement-unavailable">
              Movement-gate policy was missing from the server response.
            </p>
          )}
        </CardContent>
        <CardFooter>
          <Button
            onClick={() => movementDraft && movementSaveMutation.mutate(movementDraft)}
            disabled={!movementDraft || !movementDirty || movementSaveMutation.isPending}
            data-testid="button-save-movement"
          >
            <Save className="mr-2 h-4 w-4" />
            {movementSaveMutation.isPending ? "Saving…" : "Save movement gate"}
          </Button>
        </CardFooter>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Detector classes</CardTitle>
          <CardDescription>Toggle individual detectors. All seven are enabled by default.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {(status.data?.classes_meta ?? []).map((cls) => (
            <div key={cls} className="flex items-center justify-between" data-testid={`row-class-${cls}`}>
              <div>
                <Label htmlFor={`class-${cls}`} className="font-medium">{CLASS_LABELS[cls] ?? cls}</Label>
                <p className="text-xs text-muted-foreground font-mono">{cls}</p>
              </div>
              <Switch
                id={`class-${cls}`}
                checked={!!draft.classes[cls]}
                onCheckedChange={(v) =>
                  setDraft({ ...draft, classes: { ...draft.classes, [cls]: v } })
                }
                data-testid={`switch-class-${cls}`}
              />
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>MRN patterns</CardTitle>
          <CardDescription>JavaScript regular expressions. Patterns are case-insensitive.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {draft.mrnPatterns.map((p, i) => (
            <div key={i} className="flex items-center gap-2" data-testid={`row-mrn-pattern-${i}`}>
              <Input
                value={p}
                onChange={(e) => {
                  const next = [...draft.mrnPatterns];
                  next[i] = e.target.value;
                  setDraft({ ...draft, mrnPatterns: next });
                }}
                className="font-mono text-xs"
                data-testid={`input-mrn-pattern-${i}`}
              />
              <Button
                size="icon"
                variant="ghost"
                onClick={() => setDraft({ ...draft, mrnPatterns: draft.mrnPatterns.filter((_, j) => j !== i) })}
                data-testid={`button-remove-pattern-${i}`}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          ))}
          <div className="flex items-center gap-2">
            <Input
              placeholder="\\bE\\d{7}\\b"
              value={newPattern}
              onChange={(e) => setNewPattern(e.target.value)}
              className="font-mono text-xs"
              data-testid="input-new-pattern"
            />
            <Button
              variant="outline"
              size="sm"
              disabled={!newPattern.trim()}
              onClick={() => {
                try { new RegExp(newPattern); } catch {
                  toast({ variant: "destructive", title: "Invalid regex" });
                  return;
                }
                setDraft({ ...draft, mrnPatterns: [...draft.mrnPatterns, newPattern.trim()] });
                setNewPattern("");
              }}
              data-testid="button-add-pattern"
            >
              <Plus className="h-4 w-4 mr-1" /> Add
            </Button>
          </div>
          <Separator />
          <div>
            <Label htmlFor="inline-rows">INLINE LOAD row threshold</Label>
            <Input
              id="inline-rows"
              type="number"
              min={0}
              max={10000}
              value={draft.inlineLoadMaxRows}
              onChange={(e) => setDraft({ ...draft, inlineLoadMaxRows: Number(e.target.value) || 0 })}
              className="w-32 mt-2"
              data-testid="input-inline-rows"
            />
            <p className="text-xs text-muted-foreground mt-1">
              INLINE LOAD blocks with more than this many data rows are flagged as PHI.
            </p>
          </div>
        </CardContent>
        <CardFooter className="justify-end">
          <Button
            disabled={!dirty || saveMutation.isPending}
            onClick={() =>
              saveMutation.mutate({
                mode: draft.mode,
                classes: draft.classes,
                mrnPatterns: draft.mrnPatterns,
                inlineLoadMaxRows: draft.inlineLoadMaxRows,
              })
            }
            data-testid="button-save-policy"
          >
            <Save className="h-4 w-4 mr-2" />
            {saveMutation.isPending ? "Saving..." : "Save policy"}
          </Button>
        </CardFooter>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Name allowlist (Bloom filter)</CardTitle>
          <CardDescription>
            Paste one name per line. Names are hashed into a Bloom filter on the server; the
            raw list is never persisted.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="text-sm">
            Status:{" "}
            {draft.nameAllowlistConfigured ? (
              <Badge variant="default" data-testid="badge-bloom-status">
                Configured ({draft.nameAllowlistBits} bits, k={draft.nameAllowlistHashes})
              </Badge>
            ) : (
              <Badge variant="outline" data-testid="badge-bloom-status">Not configured</Badge>
            )}
          </div>
          <Textarea
            rows={6}
            value={namesText}
            placeholder={"Smith\nJohnson\nWilliams\n..."}
            onChange={(e) => setNamesText(e.target.value)}
            data-testid="textarea-names"
          />
          <div className="flex gap-2">
            <Button
              variant="outline"
              disabled={!namesText.trim() || namesUploadMutation.isPending}
              onClick={() => {
                const names = namesText.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
                if (names.length === 0) return;
                namesUploadMutation.mutate(names);
              }}
              data-testid="button-upload-names"
            >
              <Upload className="h-4 w-4 mr-2" />
              Hash &amp; upload {namesText.split(/\r?\n/).filter((s) => s.trim()).length} names
            </Button>
            {draft.nameAllowlistConfigured && (
              <Button
                variant="ghost"
                onClick={() => namesClearMutation.mutate()}
                disabled={namesClearMutation.isPending}
                data-testid="button-clear-names"
              >
                <Trash2 className="h-4 w-4 mr-2" />
                Clear allowlist
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Dry-run test</CardTitle>
          <CardDescription>
            Classify a sample message against the currently saved policy. No OpenAI call is made.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Textarea
            rows={4}
            value={testInput}
            onChange={(e) => setTestInput(e.target.value)}
            data-testid="textarea-test-input"
          />
          <Button
            variant="outline"
            disabled={!testInput.trim() || testMutation.isPending}
            onClick={() => testMutation.mutate(testInput)}
            data-testid="button-run-test"
          >
            <PlayCircle className="h-4 w-4 mr-2" />
            Run test
          </Button>
          {testResult && (
            <Alert
              variant={testResult.action === "block" ? "destructive" : "default"}
              data-testid="alert-test-result"
            >
              {testResult.action === "block" ? (
                <ShieldAlert className="h-4 w-4" />
              ) : (
                <ShieldCheck className="h-4 w-4" />
              )}
              <AlertTitle>
                Verdict: {testResult.action.toUpperCase()} — {testResult.reason}
              </AlertTitle>
              <AlertDescription>
                {!Array.isArray(testResult.matches) || testResult.matches.length === 0
                  ? "No PHI detected."
                  : "Matched: " +
                    testResult.matches.map((m) => `${m.class}×${m.count}`).join(", ")}
              </AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>

      <Card data-testid="card-classifier-limitations">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-500" />
            Known limitations
          </CardTitle>
          <CardDescription>
            What this classifier does <strong>not</strong> guarantee. Read this before you rely on
            it as your only PHI control.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          <ul className="space-y-3">
            <li className="flex gap-2" data-testid="limitation-patterns">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-500" />
              <span>
                <strong className="text-foreground">Pattern-based detection.</strong> It matches
                known shapes — MRN patterns you configure, SSN, US phone, email, and
                DOB-near-identifier. Free-text PHI (clinical notes, diagnoses, addresses),
                obfuscated identifiers, and non-US formats can pass undetected.
              </span>
            </li>
            <li className="flex gap-2" data-testid="limitation-names">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-500" />
              <span>
                <strong className="text-foreground">Name matching is probabilistic.</strong> Names
                are checked against a Bloom filter of the list you upload — so names outside that
                list are not caught, and the filter can occasionally flag a non-name (false
                positive). It is a hint, not an exhaustive name detector.
              </span>
            </li>
            <li className="flex gap-2" data-testid="limitation-scope">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-500" />
              <span>
                <strong className="text-foreground">Outbound text only.</strong> It inspects the
                text of the OpenAI request. File attachments, binary content, and anything the
                model itself infers from context are out of scope.
              </span>
            </li>
            <li className="flex gap-2" data-testid="limitation-redact">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-500" />
              <span>
                <strong className="text-foreground">Redaction only covers matches.</strong> In{" "}
                <code>redact_then_send</code> mode, only spans the detectors matched are removed —
                any PHI they miss is still sent.
              </span>
            </li>
            <li className="flex gap-2" data-testid="limitation-compliance">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-500" />
              <span>
                <strong className="text-foreground">Not a compliance control on its own.</strong>{" "}
                It reduces accidental exposure but does not replace your OpenAI data-processing
                agreement / BAA review. Confirm your agreement covers this data class before
                enabling AI features in production.
              </span>
            </li>
          </ul>
        </CardContent>
      </Card>

      <Card data-testid="card-retention-policy">
        <CardHeader>
          <div className="flex items-start justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Trash2 className="h-5 w-5 text-primary" />
                PHI retention &amp; purge
              </CardTitle>
              <CardDescription>
                The worker sweep deletes source, output, and derived blobs for jobs that have been
                in a terminal state longer than the retention window, then records one{" "}
                <code>retention_purged</code> row in the SHA-256 audit chain per batch. Audit rows
                are never purged. Read-only here — the policy is set by environment variables
                (<code>RETENTION_PURGE_AFTER_DAYS</code>), so enabling PHI destruction requires
                deployment access, not just an admin session.
              </CardDescription>
            </div>
            {retentionData && (
              <Badge
                variant={retentionData.policy.enabled ? "default" : "secondary"}
                className="text-sm shrink-0"
                data-testid="badge-retention-enabled"
              >
                {retentionData.policy.enabled
                  ? `Purging after ${retentionData.policy.purgeAfterDays} day${retentionData.policy.purgeAfterDays === 1 ? "" : "s"}`
                  : "Disabled (default)"}
              </Badge>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {retention.isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : retention.isError ? (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle>Could not load retention status</AlertTitle>
              <AlertDescription>{(retention.error as Error)?.message}</AlertDescription>
            </Alert>
          ) : retentionData ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="rounded-md border p-3">
                  <p className="text-sm text-muted-foreground">Terminal jobs</p>
                  <p className="text-2xl font-semibold" data-testid="text-retention-terminal">
                    {retentionData.counts.terminalJobs}
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">completed or failed</p>
                </div>
                <div className="rounded-md border p-3">
                  <p className="text-sm text-muted-foreground">Blobs purged</p>
                  <p className="text-2xl font-semibold" data-testid="text-retention-purged">
                    {retentionData.counts.purgedJobs}
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">jobs with all files deleted</p>
                </div>
                <div className="rounded-md border p-3">
                  <p className="text-sm text-muted-foreground">Eligible now</p>
                  <p className="text-2xl font-semibold" data-testid="text-retention-eligible">
                    {retentionData.counts.eligibleJobs}
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">
                    {retentionData.policy.enabled
                      ? "will be purged by upcoming sweeps"
                      : "0 while retention is disabled"}
                  </p>
                </div>
              </div>
              {retentionData.policy.enabled && (
                <p className="text-sm text-muted-foreground">
                  Sweep runs every{" "}
                  {Math.round(retentionData.policy.sweepIntervalMs / 3_600_000 * 10) / 10}h,
                  up to {retentionData.policy.batchSize} jobs per pass. Claims use a{" "}
                  {Math.round(retentionData.policy.leaseMs / 1000)}s lease, at most{" "}
                  {retentionData.policy.maxAttempts} attempts, and inspect up to{" "}
                  {" "}{retentionData.policy.reconciliationBatchSize} objects for reconciliation.
                </p>
              )}
              <Separator />
              <RetentionOperations data={retentionData} />
            </>
          ) : null}
        </CardContent>
      </Card>

      <Alert>
        <ShieldCheck className="h-4 w-4" />
        <AlertTitle>Audit trail</AlertTitle>
        <AlertDescription>
          Every block, redact, consent, and policy change is appended to the SHA-256 audit chain
          (<code>ai_outbound_blocked</code>, <code>ai_outbound_redacted</code>,
          {" "}<code>ai_outbound_consented</code>, <code>phi_outbound_policy_changed</code>).
          Review them on the <a href="/audit" className="underline">Audit Logs</a> page.
        </AlertDescription>
      </Alert>
    </div>
  );
}
