/**
 * Task #59 — Measure naming convention preview + per-measure overrides.
 *
 * Renders inside the Expressions tab on the conversion-report dialog.
 * Shows analysts what the PBIX will contain (the convention-resolved
 * `name` + `displayFolder` for each measure) and lets them override
 * either field per measure. Saving PUT-s the override map onto the
 * job's conversion report; the next /api/download call regenerates
 * the PBIX with the overrides applied.
 */
import { useEffect, useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Save, Sparkles, FolderTree, Edit3 } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import type { ConversionReport } from "@shared/schema";

interface MeasureNamingPanelProps {
  jobId: string;
  measureNaming?: ConversionReport["measureNaming"];
  measureOverrides?: ConversionReport["measureOverrides"];
}

type OverrideDraft = Record<string, { name?: string; displayFolder?: string }>;

function SourceBadge({ source }: { source: "convention" | "override" | "default" }) {
  if (source === "override") {
    return (
      <Badge variant="default" className="bg-amber-600 hover:bg-amber-600 text-white" data-testid="badge-source-override">
        <Edit3 className="mr-1 h-3 w-3" />
        Override
      </Badge>
    );
  }
  if (source === "convention") {
    return (
      <Badge variant="secondary" data-testid="badge-source-convention">
        <Sparkles className="mr-1 h-3 w-3" />
        Convention
      </Badge>
    );
  }
  return (
    <Badge variant="outline" data-testid="badge-source-default">
      Default
    </Badge>
  );
}

export function MeasureNamingPanel({ jobId, measureNaming, measureOverrides }: MeasureNamingPanelProps) {
  const [drafts, setDrafts] = useState<OverrideDraft>({});

  // Reset drafts whenever the dialog reopens with a different job.
  useEffect(() => {
    setDrafts(measureOverrides ?? {});
  }, [jobId, measureOverrides]);

  const saveMutation = useMutation({
    mutationFn: async (next: OverrideDraft) => {
      const r = await apiRequest("PUT", `/api/jobs/${jobId}/measure-overrides`, { overrides: next });
      return r.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      toast({ title: "Overrides saved", description: "They'll apply on the next download." });
    },
    onError: (err: Error) => {
      toast({ title: "Save failed", description: err.message, variant: "destructive" });
    },
  });
  const { toast } = useToast();

  const totalApplied = measureNaming?.applied?.length ?? 0;
  const overrideCount = useMemo(
    () => Object.keys(drafts ?? {}).length,
    [drafts],
  );

  if (!measureNaming || totalApplied === 0) {
    return (
      <Card data-testid="card-measure-naming-empty">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <FolderTree className="h-4 w-4" />
            Measure naming &amp; Display Folders
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            No measures translated for this job — the naming convention has nothing to apply.
          </p>
        </CardContent>
      </Card>
    );
  }

  function patchDraft(originalName: string, patch: { name?: string; displayFolder?: string }) {
    setDrafts((prev) => {
      const next = { ...prev };
      const existing = next[originalName] ?? {};
      const merged = { ...existing, ...patch };
      // If both blank, drop the entry entirely.
      if (!merged.name?.trim() && (merged.displayFolder === undefined || merged.displayFolder.trim() === "")) {
        delete next[originalName];
      } else {
        next[originalName] = merged;
      }
      return next;
    });
  }

  return (
    <Card data-testid="card-measure-naming">
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <div>
          <CardTitle className="text-base flex items-center gap-2">
            <FolderTree className="h-4 w-4" />
            Measure naming &amp; Display Folders
          </CardTitle>
          <p className="text-xs text-muted-foreground mt-1">
            {totalApplied} measure{totalApplied === 1 ? "" : "s"} ·{" "}
            {measureNaming.convention.configured
              ? `convention "${measureNaming.convention.version}"`
              : "Enterprise default convention"}{" "}
            · {overrideCount} override{overrideCount === 1 ? "" : "s"} pending
          </p>
        </div>
        <Button
          size="sm"
          onClick={() => saveMutation.mutate(drafts)}
          disabled={saveMutation.isPending}
          data-testid="button-save-overrides"
        >
          <Save className="mr-1 h-3 w-3" />
          Save overrides
        </Button>
      </CardHeader>
      <CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Original</TableHead>
              <TableHead>Resolved name</TableHead>
              <TableHead>Display folder</TableHead>
              <TableHead>Source</TableHead>
              <TableHead className="w-[260px]">Override name</TableHead>
              <TableHead className="w-[220px]">Override folder</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {measureNaming.applied.map((row) => {
              const draft = drafts[row.originalName];
              return (
                <TableRow key={row.originalName} data-testid={`row-measure-${row.originalName}`}>
                  <TableCell className="font-mono text-xs">{row.originalName}</TableCell>
                  <TableCell className="font-mono text-xs" data-testid={`text-resolved-name-${row.originalName}`}>
                    {row.name}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground" data-testid={`text-resolved-folder-${row.originalName}`}>
                    {row.displayFolder ?? "—"}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col gap-1">
                      <SourceBadge source={row.source} />
                      {row.reason && (
                        <span className="text-[10px] text-muted-foreground" data-testid={`text-reason-${row.originalName}`}>
                          {row.reason}
                        </span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Input
                      value={draft?.name ?? ""}
                      onChange={(e) => patchDraft(row.originalName, { name: e.target.value })}
                      placeholder="(use convention)"
                      className="h-8 font-mono text-xs"
                      data-testid={`input-override-name-${row.originalName}`}
                    />
                  </TableCell>
                  <TableCell>
                    <Input
                      value={draft?.displayFolder ?? ""}
                      onChange={(e) => patchDraft(row.originalName, { displayFolder: e.target.value })}
                      placeholder="(use convention)"
                      className="h-8 font-mono text-xs"
                      data-testid={`input-override-folder-${row.originalName}`}
                    />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
