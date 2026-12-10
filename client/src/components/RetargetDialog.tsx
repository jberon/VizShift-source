import { useEffect, useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ArrowRight, Eye, Loader2 } from "lucide-react";
import type {
  QvdRegistryEntry,
  QvdUpstreamConfig,
  QvdUpstreamKind,
} from "@shared/schema";
import { fingerprintForEntry } from "@/lib/probeFingerprint";

/** Kinds a server-level retarget can move between — one SQL endpoint to
 *  another. `rest` stays out (Task #468): its identity is the full URL,
 *  which has no server-level move — edit the entry or the shared URL
 *  parameter in Power BI instead. */
export const SQL_ENDPOINT_KINDS: QvdUpstreamKind[] = [
  "sql_server",
  "fabric_warehouse",
  "postgres",
  "mysql",
];

const KIND_LABELS: Record<string, string> = {
  sql_server: "SQL Server (on-prem)",
  fabric_warehouse: "Microsoft Fabric Warehouse",
  postgres: "PostgreSQL",
  mysql: "MySQL",
};

interface PreviewSide {
  upstreamKind: string;
  m: string;
  fidelity: string;
  parametersUsed: string[];
}

interface PreviewResponse {
  sampleFile: string;
  before: PreviewSide;
  after: PreviewSide;
}

interface BulkChange {
  id: string;
  pattern: string;
  before: { server?: string; database?: string };
  after: { server?: string; database?: string };
  valid: boolean;
  error?: string;
}

interface BulkDryRun {
  dryRun: true;
  matched: number;
  distinctDatabases: string[];
  changes: BulkChange[];
}

/** Inline probe-test result (Task #365) — mirrors the test endpoint's response. */
interface SpTestResult {
  ok: boolean;
  message: string;
  durationMs: number;
}

/**
 * Task #365 — tag an error as "the credential store failed" so the apply
 * handlers can distinguish it from a retarget failure: the retarget is
 * aborted before any write and the dialog stays open with nothing changed.
 */
function tagCredStoreError(e: Error): Error {
  (e as Error & { credStoreFailed?: boolean }).credStoreFailed = true;
  return e;
}
const isCredStoreError = (e: unknown): boolean =>
  typeof e === "object" &&
  e !== null &&
  (e as { credStoreFailed?: boolean }).credStoreFailed === true;

/**
 * Retarget a registry entry's upstream between SQL endpoints (the
 * on-prem ⇄ Fabric move) while keeping schema/table/query intact.
 * Shows the REAL before/after M from the production emitter, and can
 * apply the same server move to every sibling entry on that server
 * (dry-run → confirm, with per-database renaming for Fabric warehouse
 * names). For Fabric targets, an inline Entra credentials section lets
 * the admin test + store the probe's service principal without leaving
 * the dialog (Task #365).
 */
export function RetargetDialog({
  entry,
  allEntries,
  onClose,
  storedCredentialFingerprints,
  onAddCredentials,
  onOpenPreflight,
}: {
  entry: QvdRegistryEntry | null;
  allEntries: QvdRegistryEntry[];
  onClose: () => void;
  /** Fingerprints that currently have a stored probe credential (page's credentials query). */
  storedCredentialFingerprints: ReadonlySet<string>;
  /** Open the page-level Add-credentials dialog pre-filled with this fingerprint. */
  onAddCredentials: (fingerprint: string) => void;
  /**
   * Task #414 — open the full preflight ladder (DNS → TCP → TLS →
   * sign-in → query) for the SAVED entry. The inline Test sign-in above
   * checks the credentials being typed; the ladder diagnoses the whole
   * path stage by stage.
   */
  onOpenPreflight?: () => void;
}) {
  const { toast } = useToast();
  const cfg = (entry?.upstreamConfig ?? {}) as QvdUpstreamConfig;

  const [targetKind, setTargetKind] = useState<QvdUpstreamKind>("fabric_warehouse");
  const [server, setServer] = useState("");
  const [database, setDatabase] = useState("");
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [bulk, setBulk] = useState(false);
  const [dbMap, setDbMap] = useState<Record<string, string>>({});
  const [bulkDryRun, setBulkDryRun] = useState<BulkDryRun | null>(null);
  // Task #361: carry the stored probe sign-in over to the new endpoint
  // (offered for same-kind moves only — see `carryOffered`).
  const [carryCred, setCarryCred] = useState(true);
  // Task #365: inline Entra service-principal capture for Fabric targets
  // — collect tenant/client/secret in the dialog, Test via the real
  // probe-test endpoint (nothing persisted), and store on confirm so the
  // admin never leaves the retarget flow to cover the new endpoint.
  const [credOpen, setCredOpen] = useState(false);
  const [spTenantId, setSpTenantId] = useState("");
  const [spClientId, setSpClientId] = useState("");
  const [spClientSecret, setSpClientSecret] = useState("");
  const [spTestResult, setSpTestResult] = useState<SpTestResult | null>(null);

  // Reset per entry.
  useEffect(() => {
    if (!entry) return;
    const c = (entry.upstreamConfig ?? {}) as QvdUpstreamConfig;
    setTargetKind(
      entry.upstreamKind === "fabric_warehouse" ? "sql_server" : "fabric_warehouse",
    );
    setServer("");
    setDatabase(c.database ?? "");
    setPreview(null);
    setBulk(false);
    setDbMap({});
    setBulkDryRun(null);
    setCarryCred(true);
    setCredOpen(false);
    setSpTenantId("");
    setSpClientId("");
    setSpClientSecret("");
    setSpTestResult(null);
  }, [entry?.id]);

  const siblings = useMemo(() => {
    if (!entry) return [];
    const srv = (cfg.server ?? "").toLowerCase();
    if (!srv) return [];
    return allEntries.filter(
      (e) =>
        e.id !== entry.id &&
        e.upstreamKind === entry.upstreamKind &&
        (((e.upstreamConfig ?? {}) as QvdUpstreamConfig).server ?? "").toLowerCase() === srv,
    );
  }, [entry, allEntries]);

  const distinctDatabases = useMemo(() => {
    if (!entry) return [];
    const dbs = new Set<string>();
    for (const e of [entry, ...siblings]) {
      const d = ((e.upstreamConfig ?? {}) as QvdUpstreamConfig).database;
      if (d) dbs.add(d);
    }
    return Array.from(dbs).sort();
  }, [entry, siblings]);

  const targetConfig = (): QvdUpstreamConfig => ({
    server: server.trim(),
    database: database.trim(),
    ...(cfg.schema ? { schema: cfg.schema } : {}),
    ...(cfg.table ? { table: cfg.table } : {}),
    ...(cfg.query ? { query: cfg.query } : {}),
  });

  const canSubmit = server.trim().length > 0 && database.trim().length > 0;

  // ─── Task #361: probe-credential continuity ─────────────────────────
  // Stored probe credentials are keyed to `<kind>:<host>:<port>` of the
  // OLD endpoint. Derive both fingerprints client-side (same mirror the
  // page's table uses) so the dialog can offer carry-over / warn BEFORE
  // the admin applies the move; the server's write response remains the
  // authority for what actually happened.
  const {
    oldFingerprint,
    oldHasCredential,
    newFingerprint,
    newHasCredential,
    fingerprintMoves,
    carryOffered,
  } = computeCredentialPlan({
    entryKind: entry?.upstreamKind ?? null,
    entryConfig: cfg,
    targetKind,
    targetServer: server,
    storedCredentialFingerprints,
  });

  // ─── Task #365: inline Entra service-principal capture ─────────────
  const isFabricTarget = targetKind === "fabric_warehouse";
  const spEntered =
    spTenantId.trim().length > 0 && spClientId.trim().length > 0 && spClientSecret.length > 0;
  const spPartial =
    !spEntered &&
    (spTenantId.trim().length > 0 || spClientId.trim().length > 0 || spClientSecret.length > 0);
  // Half-typed credentials must never be silently dropped OR half-stored:
  // block Apply until the triplet is complete or cleared.
  const spBlocksApply = isFabricTarget && spPartial;

  const resetSpCredentials = () => {
    setCredOpen(false);
    setSpTenantId("");
    setSpClientId("");
    setSpClientSecret("");
    setSpTestResult(null);
  };

  const spTestMut = useMutation({
    mutationFn: async () => {
      const res = await apiRequest(
        "POST",
        "/api/admin/qvd-registry/probe-credentials/test",
        {
          fingerprint: newFingerprint!,
          user: spClientId.trim(),
          password: spClientSecret,
          tenantId: spTenantId.trim(),
          // Aim the SELECT 1 at the warehouse this row is moving to — it
          // catches a principal that authenticates but can't reach the
          // target database. Nothing is persisted by the test endpoint.
          ...(database.trim() ? { database: database.trim() } : {}),
        },
      );
      return (await res.json()) as SpTestResult;
    },
    onSuccess: setSpTestResult,
    onError: (e: Error) =>
      setSpTestResult({ ok: false, message: e.message || "Test failed", durationMs: 0 }),
  });

  /**
   * Store the inline service principal (if fully entered) BEFORE the
   * retarget write, so the server's credential-impact report comes back
   * "covered" and the admin is never bounced to the separate
   * Add-credentials dialog for creds they just typed. Throws a
   * `credStoreFailed`-tagged error on failure — the retarget must NOT
   * proceed (the whole point of entering creds here is verified coverage
   * of the new endpoint).
   */
  const storeSpCredentialIfEntered = async (): Promise<boolean> => {
    if (!isFabricTarget || !spEntered) return false;
    if (!newFingerprint) {
      throw tagCredStoreError(
        new Error("Enter the workspace SQL endpoint first — the credential is keyed to it."),
      );
    }
    try {
      await apiRequest("PUT", "/api/admin/qvd-registry/probe-credentials", {
        fingerprint: newFingerprint,
        user: spClientId.trim(),
        password: spClientSecret,
        tenantId: spTenantId.trim(),
      });
    } catch (e) {
      throw tagCredStoreError(e as Error);
    }
    queryClient.invalidateQueries({
      queryKey: ["/api/admin/qvd-registry/probe-credentials"],
    });
    return true;
  };

  /**
   * Shared success path: act on the server-reported credential impact so
   * a retarget never silently downgrades validation from "ok (signed
   * in)" to "reachable (sign-in not verified)". Same-kind moves can
   * carry the stored login to the new fingerprint (server-side copy —
   * the secret never reaches the browser); otherwise the admin is
   * prompted with the Add-credentials dialog pre-filled for the new
   * endpoint. `credsStored` = the inline Entra triplet was persisted
   * just before this retarget (Task #365) — reword the "covered" toast
   * so the admin knows their new creds are what covers the endpoint.
   */
  const finishRetarget = async (
    impact: ProbeCredentialImpact | null | undefined,
    movedCount: number,
    credsStored = false,
  ) => {
    queryClient.invalidateQueries({ queryKey: ["/api/admin/qvd-registry"] });
    const moved = `${movedCount} entr${movedCount === 1 ? "y" : "ies"}`;
    const requeueHint =
      "Use the entry's affected-jobs flow to requeue conversions that used the old binding.";
    onClose();
    if (!impact || !impact.newFingerprint) {
      toast({
        title: `Retargeted ${moved}`,
        description: credsStored
          ? `Entra service-principal credentials stored — the next Validate run performs a real sign-in check. ${requeueHint}`
          : requeueHint,
      });
      return;
    }
    if (impact.newHasCredential) {
      toast({
        title: `Retargeted ${moved}`,
        description: credsStored
          ? `Entra service-principal credentials stored for ${impact.newFingerprint} — the next Validate run performs a real sign-in check. ${requeueHint}`
          : `Stored probe credentials already cover ${impact.newFingerprint} — signed-in validation keeps working. ${requeueHint}`,
      });
      return;
    }
    if (carryCred && impact.carryEligible && impact.previousFingerprint) {
      try {
        const res = await apiRequest(
          "POST",
          "/api/admin/qvd-registry/probe-credentials/carry-over",
          {
            fromFingerprint: impact.previousFingerprint,
            toFingerprint: impact.newFingerprint,
          },
        );
        const carry = (await res.json()) as {
          ok: boolean;
          fingerprint: string;
          verification?: CarryOverVerification;
        };
        queryClient.invalidateQueries({
          queryKey: ["/api/admin/qvd-registry/probe-credentials"],
        });
        // Task #369: the server runs the real sign-in check against the
        // new endpoint immediately after the copy — act on the outcome
        // here so a dead login is caught the moment it's created, not
        // on some future Validate run.
        const v = carry.verification;
        if (v?.status === "verified") {
          toast({
            title: `Retargeted ${moved} — sign-in verified`,
            description: `Probe credentials re-keyed to ${impact.newFingerprint} and verified with a real sign-in against the new endpoint. ${requeueHint}`,
          });
          return;
        }
        if (v?.status === "failed") {
          // The copy is kept (never silently deleted) — the admin
          // re-enters working credentials via the pre-filled dialog,
          // which overwrites the dead login on save.
          toast({
            title: `Retargeted ${moved} — carried-over sign-in FAILED on the new endpoint`,
            description: `${v.message} — the copied credential was kept at ${impact.newFingerprint}. Re-enter working credentials (saving replaces the failing sign-in).`,
            variant: "destructive",
          });
          onAddCredentials(impact.newFingerprint);
          return;
        }
        // "unverified" (e.g. probe driver unavailable in this build):
        // the copy succeeded but no real sign-in attempt was possible —
        // fall back to the honest next-Validate guidance.
        toast({
          title: `Retargeted ${moved} — sign-in carried over`,
          description: `Probe credentials re-keyed to ${impact.newFingerprint}${v ? `, but the sign-in couldn't be verified from here (${v.message})` : ""}; the next Validate run verifies the sign-in against the new endpoint. ${requeueHint}`,
        });
        return;
      } catch (e) {
        toast({
          title: "Retargeted, but the sign-in couldn't be carried over",
          description: `${(e as Error).message} — add credentials for the new endpoint instead.`,
          variant: "destructive",
        });
        onAddCredentials(impact.newFingerprint);
        return;
      }
    }
    // New endpoint has no stored sign-in: prompt now instead of letting
    // the next Validate run silently degrade to reachability-only.
    toast({
      title: `Retargeted ${moved}`,
      description: impact.credentialLost
        ? `The stored sign-in for ${impact.previousFingerprint} does not cover the new endpoint — add credentials for ${impact.newFingerprint} or validation drops to "Reachable only" (sign-in not verified).`
        : `The new endpoint has no stored probe sign-in — add credentials for ${impact.newFingerprint} to enable signed-in validation, or close the dialog to skip.`,
      ...(impact.credentialLost ? { variant: "destructive" as const } : {}),
    });
    onAddCredentials(impact.newFingerprint);
  };

  const previewMut = useMutation({
    mutationFn: async () => {
      const res = await apiRequest(
        "POST",
        `/api/admin/qvd-registry/${entry!.id}/preview-retarget`,
        { upstreamKind: targetKind, upstreamConfig: targetConfig() },
      );
      return (await res.json()) as PreviewResponse;
    },
    onSuccess: setPreview,
    onError: (e: Error) =>
      toast({ title: "Preview failed", description: e.message, variant: "destructive" }),
  });

  const applyMut = useMutation({
    mutationFn: async () => {
      // Task #365: persist inline Entra creds BEFORE the retarget so the
      // write's credential-impact report sees the new endpoint covered.
      // A failed store aborts — nothing has been retargeted yet.
      const credsStored = await storeSpCredentialIfEntered();
      const res = await apiRequest("PUT", `/api/admin/qvd-registry/${entry!.id}`, {
        upstreamKind: targetKind,
        upstreamConfig: targetConfig(),
      });
      const data = (await res.json()) as {
        entry: QvdRegistryEntry;
        probeCredential?: ProbeCredentialImpact;
      };
      return { ...data, credsStored };
    },
    // Returned promise is awaited by react-query, so the Apply button
    // keeps its spinner while a credential carry-over is in flight.
    onSuccess: (data) => finishRetarget(data.probeCredential ?? null, 1, data.credsStored),
    onError: (e: Error) => {
      if (isCredStoreError(e)) {
        toast({
          title: "Credentials not stored — retarget not applied",
          description: e.message,
          variant: "destructive",
        });
        return;
      }
      toast({ title: "Retarget failed", description: e.message, variant: "destructive" });
    },
  });

  const bulkDryRunMut = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/admin/qvd-registry/bulk-retarget`, {
        fromKind: entry!.upstreamKind,
        fromServer: cfg.server,
        target: {
          upstreamKind: targetKind,
          server: server.trim(),
          databaseMap: dbMap,
        },
      });
      return (await res.json()) as BulkDryRun;
    },
    onSuccess: setBulkDryRun,
    onError: (e: Error) =>
      toast({ title: "Bulk preview failed", description: e.message, variant: "destructive" }),
  });

  const bulkApplyMut = useMutation({
    mutationFn: async () => {
      // Task #365: same store-first ordering as the single apply — the
      // bulk move shares one server, so one credential covers all rows.
      const credsStored = await storeSpCredentialIfEntered();
      const res = await apiRequest("POST", `/api/admin/qvd-registry/bulk-retarget`, {
        fromKind: entry!.upstreamKind,
        fromServer: cfg.server,
        target: {
          upstreamKind: targetKind,
          server: server.trim(),
          databaseMap: dbMap,
        },
        confirm: true,
        // Bind the confirm to the reviewed plan: the server 409s if the
        // matched set changed since this dry run.
        expectedIds: (bulkDryRun?.changes ?? []).map((c) => c.id),
      });
      const data = (await res.json()) as {
        updated: number;
        probeCredential?: ProbeCredentialImpact;
      };
      return { ...data, credsStored };
    },
    onSuccess: (data) =>
      finishRetarget(data.probeCredential ?? null, data.updated, data.credsStored),
    onError: (e: Error) => {
      if (isCredStoreError(e)) {
        // The credential PUT failed before the bulk write started —
        // nothing moved.
        toast({
          title: "Credentials not stored — bulk retarget not applied",
          description: e.message,
          variant: "destructive",
        });
        return;
      }
      const code = (e as { code?: string }).code;
      if (code === "BULK_RETARGET_PARTIAL") {
        // Some rows DID move before the failure — refresh the table so the
        // admin sees reality instead of a stale "nothing happened" view. The
        // server message explains the safe recovery (re-run the bulk
        // preview; already-moved rows drop out of the match).
        queryClient.invalidateQueries({ queryKey: ["/api/admin/qvd-registry"] });
        let detail: { applied?: number; planned?: number; error?: string } = {};
        try {
          detail = JSON.parse(e.message.slice(e.message.indexOf("{"))) as typeof detail;
        } catch {
          // non-JSON body — fall through to the raw message
        }
        toast({
          title:
            typeof detail.applied === "number" && typeof detail.planned === "number"
              ? `Bulk retarget stopped: ${detail.applied} of ${detail.planned} moved`
              : "Bulk retarget stopped partway",
          description: detail.error ?? e.message,
          variant: "destructive",
        });
        return;
      }
      toast({ title: "Bulk retarget failed", description: e.message, variant: "destructive" });
    },
  });

  if (!entry) return null;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto" data-testid="dialog-retarget">
        <DialogHeader>
          <DialogTitle>Retarget data source</DialogTitle>
          <DialogDescription>
            Move <span className="font-mono">{entry.filenamePattern}</span> to a different
            SQL endpoint — schema, table, and query stay exactly as they are.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 p-2.5 text-sm">
          <Badge variant="secondary">{KIND_LABELS[entry.upstreamKind] ?? entry.upstreamKind}</Badge>
          <span className="font-mono text-xs">
            {cfg.server}
            {cfg.database ? ` · ${cfg.database}` : ""}
            {cfg.table ? ` · ${cfg.schema ? `${cfg.schema}.` : ""}${cfg.table}` : ""}
          </span>
          <ArrowRight className="h-4 w-4 text-muted-foreground" />
          <Badge>{KIND_LABELS[targetKind]}</Badge>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <Label htmlFor="retarget-kind">Target platform</Label>
            <Select
              value={targetKind}
              onValueChange={(v) => {
                setTargetKind(v as QvdUpstreamKind);
                // Both receipts are for the OLD target — a stale bulk
                // dry-run must never be appliable after the kind changes.
                setPreview(null);
                setBulkDryRun(null);
                // Entered service-principal values are Fabric-specific.
                resetSpCredentials();
              }}
            >
              <SelectTrigger id="retarget-kind" data-testid="select-retarget-kind">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SQL_ENDPOINT_KINDS.map((k) => (
                  <SelectItem key={k} value={k}>
                    {KIND_LABELS[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="retarget-server">
              {targetKind === "fabric_warehouse" ? "Workspace SQL endpoint" : "Server"}
            </Label>
            <Input
              id="retarget-server"
              value={server}
              placeholder={
                targetKind === "fabric_warehouse"
                  ? "xxxx.datawarehouse.fabric.microsoft.com"
                  : "sql-host.corp.example.org"
              }
              onChange={(e) => { setServer(e.target.value); setPreview(null); setBulkDryRun(null); setSpTestResult(null); }}
              data-testid="input-retarget-server"
            />
          </div>
          <div>
            <Label htmlFor="retarget-database">
              {targetKind === "fabric_warehouse" ? "Warehouse" : "Database"}
            </Label>
            <Input
              id="retarget-database"
              value={database}
              onChange={(e) => { setDatabase(e.target.value); setPreview(null); setSpTestResult(null); }}
              data-testid="input-retarget-database"
            />
          </div>
        </div>

        {targetKind === "fabric_warehouse" && !(oldHasCredential && fingerprintMoves) && (
          <p className="text-xs text-muted-foreground">
            Fabric refresh authenticates with Microsoft Entra ID — no gateway. Store the
            probe's service principal in the Entra credentials section below so registry
            validation keeps working after the move.
          </p>
        )}

        {fingerprintMoves && oldHasCredential && entry && (
          <div
            className="space-y-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs"
            data-testid="box-credential-continuity"
          >
            {carryOffered ? (
              <>
                <label className="flex items-start gap-2">
                  <Checkbox
                    checked={carryCred}
                    onCheckedChange={(v) => setCarryCred(v === true)}
                    data-testid="checkbox-carry-credential"
                  />
                  <span>
                    Carry the stored probe sign-in over to the new endpoint
                    <span className="mt-0.5 block font-mono text-[11px] text-muted-foreground">
                      {oldFingerprint} → {newFingerprint}
                    </span>
                  </span>
                </label>
                <p className="text-muted-foreground">
                  Same secret, re-keyed to the new host — the copy happens server-side, and
                  the sign-in is verified against the new endpoint immediately, so a login
                  that doesn't exist there shows up as a failure the moment it's carried
                  over, never a silent downgrade.
                </p>
              </>
            ) : newHasCredential ? (
              <p data-testid="text-credential-covered">
                Stored probe credentials already cover the new endpoint (
                <span className="font-mono">{newFingerprint}</span>) — signed-in validation
                keeps working after the move.
              </p>
            ) : (
              <p data-testid="text-credential-warning">
                This host's stored probe sign-in (
                <span className="font-mono">{oldFingerprint}</span>) can't carry over —{" "}
                {KIND_LABELS[entry.upstreamKind] ?? entry.upstreamKind} and{" "}
                {KIND_LABELS[targetKind]} authenticate differently.{" "}
                {targetKind === "fabric_warehouse"
                  ? "Store the Entra service principal in the section below to keep signed-in validation, or you'll be prompted to add credentials after the retarget."
                  : "After the retarget you'll be prompted to add credentials for the new endpoint so validation doesn't drop to reachability-only."}
              </p>
            )}
          </div>
        )}

        {isFabricTarget && (
          <div className="space-y-2 rounded-md border p-3" data-testid="box-entra-credentials">
            <label className="flex items-start gap-2 text-sm">
              <Checkbox
                checked={credOpen}
                onCheckedChange={(v) => {
                  // Collapsing clears the fields — a hidden half-filled
                  // form must never silently store (or block) the apply.
                  if (v === true) setCredOpen(true);
                  else resetSpCredentials();
                }}
                data-testid="checkbox-entra-credentials"
              />
              <span>
                Entra credentials — store the probe's service principal now
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {newHasCredential ? (
                    <>
                      Stored credentials already cover{" "}
                      <span className="font-mono">{newFingerprint}</span> — enter new values
                      only to replace them.
                    </>
                  ) : (
                    "Tenant ID + client ID + client secret, saved with the retarget so validation signs in to the new endpoint right away."
                  )}
                </span>
              </span>
            </label>
            {credOpen && (
              <div className="space-y-2 pl-6">
                <div className="grid gap-2 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="retarget-sp-tenant">Tenant ID (Entra directory)</Label>
                    <Input
                      id="retarget-sp-tenant"
                      value={spTenantId}
                      placeholder="00000000-0000-0000-0000-000000000000"
                      onChange={(e) => { setSpTenantId(e.target.value); setSpTestResult(null); }}
                      data-testid="input-retarget-sp-tenant"
                    />
                  </div>
                  <div>
                    <Label htmlFor="retarget-sp-client-id">Client ID (app registration)</Label>
                    <Input
                      id="retarget-sp-client-id"
                      value={spClientId}
                      placeholder="00000000-0000-0000-0000-000000000000"
                      onChange={(e) => { setSpClientId(e.target.value); setSpTestResult(null); }}
                      data-testid="input-retarget-sp-client-id"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <Label htmlFor="retarget-sp-secret">Client secret</Label>
                    <Input
                      id="retarget-sp-secret"
                      type="password"
                      value={spClientSecret}
                      onChange={(e) => { setSpClientSecret(e.target.value); setSpTestResult(null); }}
                      data-testid="input-retarget-sp-secret"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!newFingerprint || !spEntered || spTestMut.isPending}
                    onClick={() => spTestMut.mutate()}
                    data-testid="button-retarget-sp-test"
                  >
                    {spTestMut.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Test sign-in
                  </Button>
                  <span className="text-xs text-muted-foreground">
                    {newFingerprint ? (
                      <>
                        Keyed to <span className="font-mono">{newFingerprint}</span> — Test runs
                        a real sign-in; nothing is stored until you retarget.
                      </>
                    ) : (
                      "Enter the workspace SQL endpoint above first."
                    )}
                  </span>
                  {onOpenPreflight && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-auto p-0 text-xs text-primary hover:bg-transparent hover:underline"
                      title="Runs the DNS → TCP → TLS → sign-in → query ladder against the entry as currently saved."
                      onClick={onOpenPreflight}
                      data-testid="button-retarget-open-preflight"
                    >
                      Full preflight (saved entry)
                    </Button>
                  )}
                </div>
                {spTestResult && (
                  <div
                    className={`rounded-md border px-2.5 py-1.5 text-xs ${
                      spTestResult.ok
                        ? "border-green-500/40 bg-green-500/10 text-green-700 dark:text-green-400"
                        : "border-destructive/40 bg-destructive/10 text-destructive"
                    }`}
                    data-testid="text-retarget-sp-test-result"
                  >
                    <span className="font-medium">
                      {spTestResult.ok ? "Connection succeeded" : "Connection failed"}
                    </span>
                    <span className="ml-2 opacity-70">{spTestResult.durationMs}ms</span>
                    <div className="mt-0.5 break-words">{spTestResult.message}</div>
                  </div>
                )}
                {spPartial && (
                  <p className="text-xs text-destructive" data-testid="text-sp-partial-warning">
                    All three values are required to store the credential — complete them, or
                    clear the section to retarget without storing.
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={!canSubmit || previewMut.isPending}
            onClick={() => previewMut.mutate()}
            data-testid="button-retarget-preview"
          >
            {previewMut.isPending ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Eye className="mr-2 h-4 w-4" />
            )}
            Preview M
          </Button>
          {preview && (
            <span className="text-xs text-muted-foreground">
              Sample: <span className="font-mono">{preview.sampleFile}</span> — real emitter
              output, not a mock-up.
            </span>
          )}
        </div>

        {preview && (
          <div className="grid gap-2 sm:grid-cols-2">
            <div>
              <p className="mb-1 text-xs font-medium">Before ({KIND_LABELS[preview.before.upstreamKind] ?? preview.before.upstreamKind})</p>
              <pre
                className="max-h-48 overflow-auto rounded-md border bg-muted/40 p-2 text-[11px] leading-snug"
                data-testid="text-retarget-before-m"
              >
                {preview.before.m}
              </pre>
            </div>
            <div>
              <p className="mb-1 text-xs font-medium">After ({KIND_LABELS[preview.after.upstreamKind] ?? preview.after.upstreamKind})</p>
              <pre
                className="max-h-48 overflow-auto rounded-md border bg-muted/40 p-2 text-[11px] leading-snug"
                data-testid="text-retarget-after-m"
              >
                {preview.after.m}
              </pre>
            </div>
          </div>
        )}

        {siblings.length > 0 && (
          <div className="space-y-2 rounded-md border p-3">
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={bulk}
                onCheckedChange={(v) => { setBulk(v === true); setBulkDryRun(null); }}
                data-testid="checkbox-retarget-bulk"
              />
              Also retarget the {siblings.length} other entr{siblings.length === 1 ? "y" : "ies"} on{" "}
              <span className="font-mono text-xs">{cfg.server}</span>
            </label>
            {bulk && (
              <>
                {distinctDatabases.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-xs text-muted-foreground">
                      Database → {targetKind === "fabric_warehouse" ? "warehouse" : "database"}{" "}
                      names (leave unchanged to carry the same name over):
                    </p>
                    {distinctDatabases.map((db) => (
                      <div key={db} className="flex items-center gap-2 text-xs">
                        <span className="w-40 truncate font-mono">{db}</span>
                        <ArrowRight className="h-3 w-3 shrink-0 text-muted-foreground" />
                        <Input
                          className="h-7 text-xs"
                          value={dbMap[db] ?? db}
                          onChange={(e) => { setDbMap({ ...dbMap, [db]: e.target.value }); setBulkDryRun(null); }}
                          data-testid={`input-dbmap-${db}`}
                        />
                      </div>
                    ))}
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!canSubmit || bulkDryRunMut.isPending}
                    onClick={() => bulkDryRunMut.mutate()}
                    data-testid="button-retarget-bulk-preview"
                  >
                    {bulkDryRunMut.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Preview bulk changes
                  </Button>
                  {bulkDryRun && (
                    <span className="text-xs" data-testid="text-bulk-matched">
                      {bulkDryRun.matched} entries will move
                      {bulkDryRun.changes.some((c) => !c.valid) && (
                        <span className="text-destructive"> — some would become invalid; fix the mapping</span>
                      )}
                    </span>
                  )}
                </div>
                {bulkDryRun && (
                  <div className="max-h-32 space-y-0.5 overflow-auto text-[11px]">
                    {bulkDryRun.changes.map((c) => (
                      <div key={c.id} className={`font-mono ${c.valid ? "" : "text-destructive"}`}>
                        {c.pattern}: {c.before.database} → {c.after.database}
                        {!c.valid && c.error ? ` (${c.error})` : ""}
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2 border-t pt-3">
          <Button variant="outline" onClick={onClose} data-testid="button-retarget-cancel">
            Cancel
          </Button>
          {bulk ? (
            <Button
              disabled={!bulkDryRun || bulkDryRun.changes.some((c) => !c.valid) || bulkApplyMut.isPending || spBlocksApply}
              onClick={() => bulkApplyMut.mutate()}
              data-testid="button-retarget-bulk-apply"
            >
              {bulkApplyMut.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Retarget {bulkDryRun ? bulkDryRun.matched : siblings.length + 1} entries
            </Button>
          ) : (
            <Button
              disabled={!canSubmit || applyMut.isPending || spBlocksApply}
              onClick={() => applyMut.mutate()}
              data-testid="button-retarget-apply"
            >
              {applyMut.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Retarget entry
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Task #361 — probe-credential impact reported by the retarget write
 * endpoints (mirrors `ProbeCredentialImpact` in
 * `server/routes/qvdRegistry.ts`). Stored probe credentials are keyed
 * by `<kind>:<host>:<port>` of the OLD endpoint, so a retarget strands
 * them unless the dialog carries them over or prompts for new ones.
 */
export interface ProbeCredentialImpact {
  previousFingerprint: string | null;
  newFingerprint: string | null;
  previousHadCredential: boolean;
  newHasCredential: boolean;
  /** Entry had credentialed validation before this move and lost it. */
  credentialLost: boolean;
  /** Same-kind move where the stored secret may sign in to the new endpoint. */
  carryEligible: boolean;
}

/**
 * Task #369 — outcome of the automatic sign-in check the server runs
 * right after a carry-over (mirrors `CarryOverVerification` in
 * `server/routes/qvdRegistry.ts`). `unverified` means no real sign-in
 * attempt was possible (e.g. probe driver unavailable) — distinct from
 * `failed`, which means the new endpoint refused the carried login.
 */
export interface CarryOverVerification {
  status: "verified" | "failed" | "unverified";
  message: string;
  durationMs: number;
  errorCode?: string;
}

/**
 * Pre-apply credential plan (Task #361) — pure so it can be unit-tested
 * (the same-kind carry checkbox isn't reachable in jsdom, which can't
 * drive the Radix kind Select). `carryOffered` = the dialog shows the
 * "carry sign-in over" checkbox: the old endpoint has a stored sign-in,
 * the fingerprint changes, the new endpoint isn't already covered, and
 * the move stays on the same platform kind.
 */
export function computeCredentialPlan(args: {
  entryKind: QvdUpstreamKind | null;
  entryConfig: QvdUpstreamConfig;
  targetKind: QvdUpstreamKind;
  targetServer: string;
  storedCredentialFingerprints: ReadonlySet<string>;
}) {
  const { entryKind, entryConfig, targetKind, targetServer, storedCredentialFingerprints } =
    args;
  const oldFingerprint = entryKind ? fingerprintForEntry(entryKind, entryConfig) : null;
  const oldHasCredential =
    !!oldFingerprint && storedCredentialFingerprints.has(oldFingerprint);
  const newFingerprint = targetServer.trim()
    ? fingerprintForEntry(targetKind, { server: targetServer.trim() })
    : null;
  const newHasCredential =
    !!newFingerprint && storedCredentialFingerprints.has(newFingerprint);
  const fingerprintMoves =
    !!oldFingerprint && !!newFingerprint && oldFingerprint !== newFingerprint;
  return {
    oldFingerprint,
    oldHasCredential,
    newFingerprint,
    newHasCredential,
    fingerprintMoves,
    carryOffered:
      fingerprintMoves && oldHasCredential && !newHasCredential && entryKind === targetKind,
  };
}
