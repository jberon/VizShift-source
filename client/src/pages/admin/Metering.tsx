/**
 * Per-org metering, quotas, chargeback admin UI — Task #136.
 *
 * Two-pane layout: top is the current-period summary across every
 * org, bottom is per-org detail (12-month trend + quotas + CSV/PDF
 * download links).
 */
import { useEffect, useMemo, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

type Kind =
  | "ai_tokens_in"
  | "ai_tokens_out"
  | "ai_request"
  | "conversion_minutes"
  | "storage_bytes_written"
  | "sidecar_minutes";

const KINDS: Kind[] = [
  "ai_tokens_in",
  "ai_tokens_out",
  "ai_request",
  "conversion_minutes",
  "storage_bytes_written",
  "sidecar_minutes",
];

interface OrgPeriodRow {
  orgId: string;
  period: string;
  usage: Record<Kind, number>;
  storageGb: number;
}
interface AllResp {
  period: string;
  orgs: OrgPeriodRow[];
}
interface Quota {
  orgId: string;
  kind: Kind;
  capPerMonth: number;
  updatedAt: string | null;
  updatedBy: string | null;
}
interface OrgDetail {
  orgId: string;
  period: string;
  usage: Record<Kind, number> & { storageGb?: number };
  trend: Array<{ period: string; usage: Record<Kind, number> & { storageGb?: number } }>;
  storageTrend?: Array<{ period: string; gb: number }>;
  quotas: Quota[];
}

const ALL_QK = ["/api/admin/metering"] as const;

export default function MeteringAdmin() {
  const { toast } = useToast();
  const { data: all, isLoading } = useQuery<AllResp>({ queryKey: ALL_QK });
  const [selectedOrg, setSelectedOrg] = useState<string | null>(null);

  const detailQK = useMemo(
    () => ["/api/admin/metering", selectedOrg ?? ""] as const,
    [selectedOrg],
  );
  const { data: detail } = useQuery<OrgDetail>({
    queryKey: detailQK,
    enabled: !!selectedOrg,
  });

  const setQuotaMut = useMutation({
    mutationFn: async (v: { orgId: string; kind: Kind; cap: number }) => {
      const r = await apiRequest(
        "PUT",
        `/api/admin/metering/quotas/${encodeURIComponent(v.orgId)}/${v.kind}`,
        { capPerMonth: v.cap },
      );
      return r.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: detailQK });
      toast({ title: "Quota saved" });
    },
    onError: (e: Error) => toast({ title: "Save failed", description: e.message, variant: "destructive" }),
  });

  const clearQuotaMut = useMutation({
    mutationFn: async (v: { orgId: string; kind: Kind }) => {
      const r = await apiRequest(
        "DELETE",
        `/api/admin/metering/quotas/${encodeURIComponent(v.orgId)}/${v.kind}`,
      );
      return r.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: detailQK });
      toast({ title: "Quota cleared" });
    },
    onError: (e: Error) => toast({ title: "Clear failed", description: e.message, variant: "destructive" }),
  });

  if (isLoading) {
    return <Skeleton className="m-6 h-64" data-testid="skeleton-metering-admin" />;
  }

  return (
    <div className="container mx-auto max-w-6xl space-y-6 py-6">
      <Card>
        <CardHeader>
          <CardTitle data-testid="text-metering-title">Per-org metering — {all?.period}</CardTitle>
          <CardDescription>Click an org to view its 12-month trend and quotas.</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Org</TableHead>
                {KINDS.map((k) => (
                  <TableHead key={k} className="text-right">{k}</TableHead>
                ))}
                <TableHead className="text-right">storage_gb</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(all?.orgs ?? []).map((o) => (
                <TableRow
                  key={o.orgId}
                  className="cursor-pointer hover:bg-muted"
                  data-testid={`row-org-${o.orgId}`}
                  onClick={() => setSelectedOrg(o.orgId)}
                >
                  <TableCell><Badge variant="secondary">{o.orgId}</Badge></TableCell>
                  {KINDS.map((k) => (
                    <TableCell key={k} className="text-right tabular-nums">
                      {o.usage[k]?.toLocaleString() ?? 0}
                    </TableCell>
                  ))}
                  <TableCell
                    className="text-right tabular-nums"
                    data-testid={`text-storage-gb-${o.orgId}`}
                  >
                    {(o.storageGb ?? 0).toFixed(2)}
                  </TableCell>
                </TableRow>
              ))}
              {(all?.orgs ?? []).length === 0 && (
                <TableRow><TableCell colSpan={KINDS.length + 2} className="text-center text-muted-foreground">No usage in this period.</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {selectedOrg && detail && (
        <Card>
          <CardHeader>
            <CardTitle>Org: {detail.orgId}</CardTitle>
            <CardDescription>
              <a
                href={`/api/admin/metering/chargeback/${encodeURIComponent(detail.orgId)}/${detail.period}.csv`}
                className="mr-3 underline"
                data-testid="link-chargeback-csv"
              >Download CSV</a>
              <a
                href={`/api/admin/metering/chargeback/${encodeURIComponent(detail.orgId)}/${detail.period}.pdf`}
                className="underline"
                data-testid="link-chargeback-pdf"
              >Download PDF</a>
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <section>
              <h3 className="mb-2 font-semibold">12-month trend</h3>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Period</TableHead>
                    {KINDS.map((k) => <TableHead key={k} className="text-right">{k}</TableHead>)}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {detail.trend.map((t) => (
                    <TableRow key={t.period}>
                      <TableCell>{t.period}</TableCell>
                      {KINDS.map((k) => (
                        <TableCell key={k} className="text-right tabular-nums">
                          {t.usage[k]?.toLocaleString() ?? 0}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </section>

            {/* Task #136 (review-fix #3) — storage occupancy + GB-month
                trend, sourced from the API's storageTrend cumsum. */}
            <section>
              <h3 className="mb-2 font-semibold">Storage occupancy (GB) — 12-month trend</h3>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Period</TableHead>
                    <TableHead className="text-right">storage_gb (end-of-month)</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(detail.storageTrend ?? []).map((s) => (
                    <TableRow key={s.period} data-testid={`row-storage-${s.period}`}>
                      <TableCell>{s.period}</TableCell>
                      <TableCell className="text-right tabular-nums">{s.gb.toFixed(2)}</TableCell>
                    </TableRow>
                  ))}
                  {(detail.storageTrend ?? []).length === 0 && (
                    <TableRow><TableCell colSpan={2} className="text-center text-muted-foreground">No storage history.</TableCell></TableRow>
                  )}
                </TableBody>
              </Table>
            </section>

            <section>
              <h3 className="mb-2 font-semibold">Quotas (per-month cap)</h3>
              <div className="grid gap-2">
                {KINDS.map((k) => {
                  const q = detail.quotas.find((x) => x.kind === k);
                  return (
                    <QuotaRow
                      // Task #136 (review-fix #1) — key by orgId+kind so
                      // switching the selected org remounts the row and
                      // resets the local `draft` state to the new org's
                      // current cap (no stale-cap leakage across orgs).
                      key={`${detail.orgId}:${k}`}
                      orgId={detail.orgId}
                      kind={k}
                      currentCap={q?.capPerMonth ?? null}
                      onSet={(cap) => setQuotaMut.mutate({ orgId: detail.orgId, kind: k, cap })}
                      onClear={() => clearQuotaMut.mutate({ orgId: detail.orgId, kind: k })}
                    />
                  );
                })}
              </div>
            </section>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function QuotaRow(props: {
  orgId: string;
  kind: Kind;
  currentCap: number | null;
  onSet: (cap: number) => void;
  onClear: () => void;
}) {
  const [draft, setDraft] = useState(String(props.currentCap ?? ""));
  // Defense-in-depth alongside the orgId+kind remount key — also
  // re-sync `draft` whenever the parent feeds in a fresh cap (e.g.,
  // after a successful save+invalidate refetch on the SAME org).
  useEffect(() => {
    setDraft(String(props.currentCap ?? ""));
  }, [props.orgId, props.kind, props.currentCap]);
  return (
    <div className="flex items-center gap-2" data-testid={`row-quota-${props.kind}`}>
      <Label className="w-56 shrink-0">{props.kind}</Label>
      <Input
        type="number"
        min={0}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="(no cap)"
        data-testid={`input-quota-${props.kind}`}
      />
      <Button
        size="sm"
        onClick={() => {
          const n = Number(draft);
          if (Number.isFinite(n) && n >= 0) props.onSet(Math.floor(n));
        }}
        data-testid={`button-save-quota-${props.kind}`}
      >Save</Button>
      <Button
        size="sm"
        variant="outline"
        onClick={() => props.onClear()}
        disabled={props.currentCap === null}
        data-testid={`button-clear-quota-${props.kind}`}
      >Clear</Button>
    </div>
  );
}
