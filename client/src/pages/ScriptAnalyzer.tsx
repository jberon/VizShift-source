import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import {
  FileCode,
  ArrowRight,
  GitBranch,
  Code2,
  Trash2,
  Eye,
  ChevronDown,
  ChevronUp,
  Play,
  RefreshCw,
  Layers,
  AlertTriangle,
  Info,
} from "lucide-react";
import { plainEmitReason } from "@shared/reasonLabels";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";

interface LoadScript {
  id: string;
  name: string;
  scriptType: "qvs" | "qvw_script" | "qvf_script" | "inline";
  originalContent: string;
  tableCount: number;
  variableCount: number;
  includeCount: number;
  createdAt: string;
  /**
   * Task #296 — parse-completeness caveats, present only on the
   * GET /api/load-scripts/:id detail response (recomputed server-side from
   * the stored script content; never persisted).
   */
  parseCompleteness?: {
    statementsAnalyzed: number;
    caveats: Array<{ code: string; count: number; message: string }>;
  };
}

interface Transformation {
  id: string;
  scriptId: string;
  transformationType:
    | "load"
    | "join"
    | "concatenate"
    | "mapping"
    | "resident"
    | "inline"
    | "preceding";
  tableName: string | null;
  originalCode: string;
  powerQueryM?: string | null;
  conversionStatus: "converted" | "partial" | "manual_required" | "not_supported";
  confidenceScore: number | null;
  notes?: string | null;
  lineNumber?: number | null;
}

interface DataLineage {
  id: string;
  jobId: string;
  sourceName: string;
  sourceType: string;
  targetName: string;
  targetType: string;
  transformationType: string;
  lineageLevel: number;
}

const scriptTypeLabels: Record<string, string> = {
  qvs: "QVS File",
  qvw_script: "QVW Script",
  qvf_script: "QVF Script",
  inline: "Inline Script",
};

const transformationTypeLabels: Record<string, string> = {
  load: "LOAD",
  join: "JOIN",
  concatenate: "CONCATENATE",
  mapping: "MAPPING",
  resident: "RESIDENT",
  inline: "INLINE",
  preceding: "PRECEDING",
};

const conversionStatusConfig: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  converted: { label: "Converted", variant: "default" },
  partial: { label: "Partial", variant: "secondary" },
  manual_required: { label: "Manual Required", variant: "secondary" },
  not_supported: { label: "Not Supported", variant: "destructive" },
};

export default function ScriptAnalyzer() {
  const { toast } = useToast();
  const [selectedScriptId, setSelectedScriptId] = useState<string | null>(null);
  const [expandedCode, setExpandedCode] = useState<string | null>(null);
  const [showCodeDialog, setShowCodeDialog] = useState(false);
  const [dialogCode, setDialogCode] = useState<{
    original: string;
    powerQuery: string;
    notes: string;
    status: string;
  }>({ original: "", powerQuery: "", notes: "", status: "converted" });
  
  const [newScript, setNewScript] = useState({
    name: "",
    scriptType: "qvs" as const,
    content: "",
  });

  const { data: scripts, isLoading: scriptsLoading } = useQuery<LoadScript[]>({
    queryKey: ["/api/load-scripts"],
  });

  const { data: selectedScript } = useQuery<LoadScript>({
    queryKey: ["/api/load-scripts", selectedScriptId],
    enabled: !!selectedScriptId,
  });

  const { data: transformations, isLoading: transformationsLoading } = useQuery<Transformation[]>({
    queryKey: ["/api/transformations", selectedScriptId],
    enabled: !!selectedScriptId,
  });

  const { data: lineageData } = useQuery<DataLineage[]>({
    queryKey: ["/api/data-lineage", selectedScriptId],
    enabled: !!selectedScriptId,
  });

  const parseMutation = useMutation({
    mutationFn: async (data: typeof newScript) => {
      return apiRequest("POST", "/api/load-scripts/parse", data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/load-scripts"] });
      setNewScript({ name: "", scriptType: "qvs", content: "" });
      toast({ title: "Script parsed successfully" });
    },
    onError: () => {
      toast({ title: "Failed to parse script", variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      return apiRequest("DELETE", `/api/load-scripts/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/load-scripts"] });
      if (selectedScriptId) {
        setSelectedScriptId(null);
      }
      toast({ title: "Script deleted" });
    },
    onError: () => {
      toast({ title: "Failed to delete script", variant: "destructive" });
    },
  });

  const convertMutation = useMutation({
    mutationFn: async (transformationId: string) => {
      return apiRequest("POST", `/api/transformations/${transformationId}/convert`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/transformations", selectedScriptId] });
      toast({ title: "Conversion started" });
    },
    onError: () => {
      toast({ title: "Failed to start conversion", variant: "destructive" });
    },
  });

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  };

  const truncateCode = (code: string, maxLength = 100) => {
    if (code.length <= maxLength) return code;
    return code.substring(0, maxLength) + "...";
  };

  const openCodeDialog = (
    original: string,
    powerQuery?: string,
    notes?: string | null,
    status?: string,
  ) => {
    setDialogCode({
      original,
      powerQuery: powerQuery || "",
      notes: notes?.trim() || "",
      status: status || "converted",
    });
    setShowCodeDialog(true);
  };

  const lineageByLevel = lineageData?.reduce((acc, item) => {
    if (!acc[item.lineageLevel]) {
      acc[item.lineageLevel] = [];
    }
    acc[item.lineageLevel].push(item);
    return acc;
  }, {} as Record<number, DataLineage[]>) || {};

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight" data-testid="text-page-title">
          Load Script Analyzer
        </h1>
        <p className="text-muted-foreground" data-testid="text-page-description">
          Parse and analyze Qlik load scripts to extract transformations and data lineage
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileCode className="h-5 w-5" />
              Parse Script
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="text-sm font-medium">Script Name</label>
                <Input
                  data-testid="input-script-name"
                  value={newScript.name}
                  onChange={(e) => setNewScript({ ...newScript, name: e.target.value })}
                  placeholder="My Load Script"
                />
              </div>
              <div>
                <label className="text-sm font-medium">Script Type</label>
                <Select
                  value={newScript.scriptType}
                  onValueChange={(val) => setNewScript({ ...newScript, scriptType: val as typeof newScript.scriptType })}
                >
                  <SelectTrigger data-testid="select-script-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(scriptTypeLabels).map(([value, label]) => (
                      <SelectItem key={value} value={value}>{label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div>
              <label className="text-sm font-medium">Qlik Load Script</label>
              <Textarea
                data-testid="textarea-script-content"
                value={newScript.content}
                onChange={(e) => setNewScript({ ...newScript, content: e.target.value })}
                placeholder={`// Paste your Qlik load script here
Sales:
LOAD
    CustomerID,
    ProductID,
    Amount
FROM [lib://DataFiles/Sales.qvd] (qvd);`}
                className="font-mono text-sm min-h-[200px]"
              />
            </div>
            <Button
              className="w-full"
              onClick={() => parseMutation.mutate(newScript)}
              disabled={!newScript.name || !newScript.content || parseMutation.isPending}
              data-testid="button-parse-script"
            >
              {parseMutation.isPending ? (
                <>
                  <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
                  Parsing...
                </>
              ) : (
                <>
                  <Play className="mr-2 h-4 w-4" />
                  Parse & Analyze
                </>
              )}
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Layers className="h-5 w-5" />
              Parsed Scripts
            </CardTitle>
          </CardHeader>
          <CardContent>
            {scriptsLoading ? (
              <div className="space-y-3">
                {[1, 2, 3].map((i) => (
                  <Skeleton key={i} className="h-20 w-full" />
                ))}
              </div>
            ) : !scripts?.length ? (
              <div className="text-center py-8">
                <FileCode className="mx-auto h-12 w-12 text-muted-foreground" />
                <h3 className="mt-4 text-lg font-semibold">No scripts parsed yet</h3>
                <p className="text-muted-foreground text-sm">
                  Paste a Qlik load script and click Parse & Analyze to get started.
                </p>
              </div>
            ) : (
              <div className="space-y-3 max-h-[400px] overflow-y-auto">
                {scripts.map((script) => (
                  <Card
                    key={script.id}
                    className={`p-4 cursor-pointer transition-colors ${
                      selectedScriptId === script.id ? "ring-2 ring-primary" : "hover-elevate"
                    }`}
                    onClick={() => setSelectedScriptId(script.id)}
                    data-testid={`card-script-${script.id}`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="font-semibold truncate" data-testid={`text-script-name-${script.id}`}>
                            {script.name}
                          </h3>
                          <Badge variant="outline" data-testid={`badge-script-type-${script.id}`}>
                            {scriptTypeLabels[script.scriptType]}
                          </Badge>
                        </div>
                        <div className="flex items-center gap-4 mt-2 text-sm text-muted-foreground">
                          <span data-testid={`text-table-count-${script.id}`}>
                            {script.tableCount} tables
                          </span>
                          <span data-testid={`text-variable-count-${script.id}`}>
                            {script.variableCount} variables
                          </span>
                          <span data-testid={`text-include-count-${script.id}`}>
                            {script.includeCount} includes
                          </span>
                        </div>
                        <div className="text-xs text-muted-foreground mt-1" data-testid={`text-created-date-${script.id}`}>
                          Created {formatDate(script.createdAt)}
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedScriptId(script.id);
                          }}
                          data-testid={`button-view-script-${script.id}`}
                        >
                          <Eye className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteMutation.mutate(script.id);
                          }}
                          data-testid={`button-delete-script-${script.id}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {selectedScriptId && (
        <>
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle className="flex items-center gap-2">
                  <Code2 className="h-5 w-5" />
                  Transformations
                </CardTitle>
                {selectedScript && (
                  <Badge variant="secondary">
                    {selectedScript.name}
                  </Badge>
                )}
              </div>
            </CardHeader>
            <CardContent>
              {selectedScript?.parseCompleteness &&
                selectedScript.parseCompleteness.caveats.length > 0 && (
                  <div
                    className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-3 dark:border-amber-700 dark:bg-amber-950/40"
                    data-testid="banner-parse-completeness"
                  >
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                      <div className="space-y-1">
                        <p className="text-sm font-medium text-amber-800 dark:text-amber-200">
                          Static analysis — {selectedScript.parseCompleteness.statementsAnalyzed}{" "}
                          statement{selectedScript.parseCompleteness.statementsAnalyzed === 1 ? "" : "s"}{" "}
                          analyzed, but parts of this script are not simulated:
                        </p>
                        <ul className="list-disc space-y-0.5 pl-5 text-sm text-amber-700 dark:text-amber-300">
                          {selectedScript.parseCompleteness.caveats.map((caveat) => (
                            <li key={caveat.code} data-testid={`text-caveat-${caveat.code}`}>
                              {caveat.message}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                )}
              {transformationsLoading ? (
                <Skeleton className="h-64 w-full" />
              ) : !transformations?.length ? (
                <div className="text-center py-8">
                  <Code2 className="mx-auto h-12 w-12 text-muted-foreground" />
                  <h3 className="mt-4 text-lg font-semibold">No transformations found</h3>
                  <p className="text-muted-foreground text-sm">
                    This script does not contain any detectable transformations.
                  </p>
                </div>
              ) : (
                <div className="rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Type</TableHead>
                        <TableHead>Table Name</TableHead>
                        <TableHead className="w-[200px]">Original Code</TableHead>
                        <TableHead className="w-[200px]">Power Query M</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Confidence</TableHead>
                        <TableHead>Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {transformations.map((transformation) => {
                        const statusConfig =
                          conversionStatusConfig[transformation.conversionStatus] ?? {
                            label: transformation.conversionStatus,
                            variant: "outline" as const,
                          };
                        return (
                          <TableRow key={transformation.id} data-testid={`row-transformation-${transformation.id}`}>
                            <TableCell>
                              <Badge variant="outline" data-testid={`badge-type-${transformation.id}`}>
                                {transformationTypeLabels[transformation.transformationType] ??
                                  transformation.transformationType}
                              </Badge>
                            </TableCell>
                            <TableCell className="font-medium" data-testid={`text-table-name-${transformation.id}`}>
                              {transformation.tableName}
                            </TableCell>
                            <TableCell>
                              <Collapsible
                                open={expandedCode === `original-${transformation.id}`}
                                onOpenChange={(open) =>
                                  setExpandedCode(open ? `original-${transformation.id}` : null)
                                }
                              >
                                <div className="flex items-center gap-2">
                                  <code className="text-xs bg-muted px-2 py-1 rounded max-w-[150px] truncate block">
                                    {truncateCode(transformation.originalCode, 50)}
                                  </code>
                                  <CollapsibleTrigger asChild>
                                    <Button variant="ghost" size="icon" className="h-6 w-6">
                                      {expandedCode === `original-${transformation.id}` ? (
                                        <ChevronUp className="h-3 w-3" />
                                      ) : (
                                        <ChevronDown className="h-3 w-3" />
                                      )}
                                    </Button>
                                  </CollapsibleTrigger>
                                </div>
                                <CollapsibleContent className="mt-2">
                                  <pre className="text-xs bg-muted p-2 rounded overflow-x-auto max-h-32">
                                    {transformation.originalCode}
                                  </pre>
                                </CollapsibleContent>
                              </Collapsible>
                            </TableCell>
                            <TableCell>
                              {transformation.powerQueryM ? (
                                <Collapsible
                                  open={expandedCode === `pq-${transformation.id}`}
                                  onOpenChange={(open) =>
                                    setExpandedCode(open ? `pq-${transformation.id}` : null)
                                  }
                                >
                                  <div className="flex items-center gap-2">
                                    <code className="text-xs bg-muted px-2 py-1 rounded max-w-[150px] truncate block">
                                      {truncateCode(transformation.powerQueryM, 50)}
                                    </code>
                                    <CollapsibleTrigger asChild>
                                      <Button variant="ghost" size="icon" className="h-6 w-6">
                                        {expandedCode === `pq-${transformation.id}` ? (
                                          <ChevronUp className="h-3 w-3" />
                                        ) : (
                                          <ChevronDown className="h-3 w-3" />
                                        )}
                                      </Button>
                                    </CollapsibleTrigger>
                                  </div>
                                  <CollapsibleContent className="mt-2">
                                    <pre className="text-xs bg-muted p-2 rounded overflow-x-auto max-h-32">
                                      {transformation.powerQueryM}
                                    </pre>
                                  </CollapsibleContent>
                                </Collapsible>
                              ) : (
                                <span className="text-muted-foreground text-sm italic">Not converted</span>
                              )}
                            </TableCell>
                            <TableCell className="align-top">
                              <div className="space-y-1.5 max-w-[240px]">
                                <Badge variant={statusConfig.variant} data-testid={`badge-status-${transformation.id}`}>
                                  {statusConfig.label}
                                </Badge>
                                {transformation.conversionStatus !== "converted" && (
                                  <div
                                    className={`flex items-start gap-1.5 rounded-md border px-2 py-1.5 text-xs ${
                                      transformation.conversionStatus === "not_supported"
                                        ? "border-destructive/30 bg-destructive/10 text-destructive"
                                        : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400"
                                    }`}
                                    data-testid={`text-review-reason-${transformation.id}`}
                                  >
                                    {transformation.conversionStatus === "not_supported" ? (
                                      <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                                    ) : (
                                      <Info className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                                    )}
                                    <div className="min-w-0 leading-snug">
                                      {transformation.notes?.trim() ? (
                                        <>
                                          <span>{plainEmitReason(transformation.notes)}</span>
                                          <code className="mt-1 block font-mono text-[10px] opacity-70 break-all">
                                            {transformation.notes}
                                          </code>
                                        </>
                                      ) : transformation.conversionStatus === "not_supported" ? (
                                        <span>This pattern isn't supported by the automated converter — it must be rebuilt by hand in Power Query.</span>
                                      ) : (
                                        <span>Needs a human review before use — the converter couldn't produce trustworthy Power Query for this statement.</span>
                                      )}
                                    </div>
                                  </div>
                                )}
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="flex items-center gap-2">
                                <div className="w-16 h-2 bg-muted rounded-full overflow-hidden">
                                  <div
                                    className={`h-full rounded-full ${
                                      (transformation.confidenceScore ?? 0) >= 80
                                        ? "bg-green-500"
                                        : (transformation.confidenceScore ?? 0) >= 50
                                        ? "bg-yellow-500"
                                        : "bg-red-500"
                                    }`}
                                    style={{ width: `${transformation.confidenceScore ?? 0}%` }}
                                  />
                                </div>
                                <span className="text-sm text-muted-foreground" data-testid={`text-confidence-${transformation.id}`}>
                                  {transformation.confidenceScore ?? 0}%
                                </span>
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="flex items-center gap-1">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() =>
                                    openCodeDialog(
                                      transformation.originalCode,
                                      transformation.powerQueryM ?? "",
                                      transformation.notes,
                                      transformation.conversionStatus,
                                    )
                                  }
                                  data-testid={`button-view-code-${transformation.id}`}
                                >
                                  <Eye className="h-4 w-4 mr-1" />
                                  View
                                </Button>
                                {transformation.conversionStatus !== "converted" && (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => convertMutation.mutate(transformation.id)}
                                    disabled={convertMutation.isPending}
                                    data-testid={`button-convert-${transformation.id}`}
                                  >
                                    <ArrowRight className="h-4 w-4 mr-1" />
                                    Convert
                                  </Button>
                                )}
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <GitBranch className="h-5 w-5" />
                Data Lineage Visualization
              </CardTitle>
            </CardHeader>
            <CardContent>
              {!lineageData?.length ? (
                <div className="text-center py-8">
                  <GitBranch className="mx-auto h-12 w-12 text-muted-foreground" />
                  <h3 className="mt-4 text-lg font-semibold">No lineage data available</h3>
                  <p className="text-muted-foreground text-sm">
                    Lineage data will appear after parsing scripts with source references.
                  </p>
                </div>
              ) : (
                <div className="space-y-6">
                  <div className="space-y-4">
                    {Object.entries(lineageByLevel)
                      .sort(([a], [b]) => Number(a) - Number(b))
                      .map(([level, items]) => (
                        <div key={level} className="space-y-2">
                          <div className="flex items-center gap-2">
                            <Badge variant="secondary" data-testid={`badge-lineage-level-${level}`}>
                              Level {level}
                            </Badge>
                            <span className="text-sm text-muted-foreground">
                              {items.length} {items.length === 1 ? "entry" : "entries"}
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-3">
                            {items.map((item) => (
                              <div
                                key={item.id}
                                className="flex items-center gap-2 p-3 rounded-lg bg-muted/50 border"
                                data-testid={`lineage-item-${item.id}`}
                              >
                                <div className="text-center">
                                  <Badge variant="outline" className="mb-1">
                                    {item.sourceType}
                                  </Badge>
                                  <div className="text-sm font-medium" data-testid={`text-source-${item.id}`}>
                                    {item.sourceName}
                                  </div>
                                </div>
                                <div className="flex flex-col items-center px-2">
                                  <ArrowRight className="h-4 w-4 text-muted-foreground" />
                                  <span className="text-xs text-muted-foreground mt-1">
                                    {item.transformationType}
                                  </span>
                                </div>
                                <div className="text-center">
                                  <Badge variant="outline" className="mb-1">
                                    {item.targetType}
                                  </Badge>
                                  <div className="text-sm font-medium" data-testid={`text-target-${item.id}`}>
                                    {item.targetName}
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                  </div>

                  <div className="mt-6">
                    <h4 className="text-sm font-medium mb-3">Lineage Table</h4>
                    <div className="rounded-md border">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Level</TableHead>
                            <TableHead>Source</TableHead>
                            <TableHead>Source Type</TableHead>
                            <TableHead>Transformation</TableHead>
                            <TableHead>Target</TableHead>
                            <TableHead>Target Type</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {lineageData.map((item) => (
                            <TableRow key={item.id} data-testid={`row-lineage-${item.id}`}>
                              <TableCell>
                                <Badge variant="secondary">{item.lineageLevel}</Badge>
                              </TableCell>
                              <TableCell className="font-medium" data-testid={`text-lineage-source-${item.id}`}>
                                {item.sourceName}
                              </TableCell>
                              <TableCell>
                                <Badge variant="outline">{item.sourceType}</Badge>
                              </TableCell>
                              <TableCell className="text-muted-foreground">
                                {item.transformationType}
                              </TableCell>
                              <TableCell className="font-medium" data-testid={`text-lineage-target-${item.id}`}>
                                {item.targetName}
                              </TableCell>
                              <TableCell>
                                <Badge variant="outline">{item.targetType}</Badge>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}

      <Dialog open={showCodeDialog} onOpenChange={setShowCodeDialog}>
        <DialogContent className="max-w-3xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Code Comparison</DialogTitle>
          </DialogHeader>
          {dialogCode.status !== "converted" && (
            <div
              className={`mt-2 flex items-start gap-2 rounded-md border px-3 py-2 text-sm ${
                dialogCode.status === "not_supported"
                  ? "border-destructive/30 bg-destructive/10 text-destructive"
                  : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400"
              }`}
              data-testid="text-dialog-review-reason"
            >
              {dialogCode.status === "not_supported" ? (
                <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
              ) : (
                <Info className="h-4 w-4 mt-0.5 shrink-0" />
              )}
              <div>
                <div className="font-medium">
                  {dialogCode.status === "not_supported"
                    ? "Not supported — manual rebuild required"
                    : "Needs manual review before use"}
                </div>
                {dialogCode.notes && (
                  <>
                    <p className="mt-0.5 leading-snug">{plainEmitReason(dialogCode.notes)}</p>
                    <code className="mt-1 block font-mono text-xs opacity-70 break-all">
                      {dialogCode.notes}
                    </code>
                  </>
                )}
              </div>
            </div>
          )}
          <div className="grid md:grid-cols-2 gap-4 pt-4">
            <div>
              <label className="text-sm font-medium mb-2 block">Original Qlik Code</label>
              <pre className="p-4 rounded-lg bg-muted font-mono text-sm overflow-x-auto max-h-96">
                {dialogCode.original}
              </pre>
            </div>
            <div>
              <label className="text-sm font-medium mb-2 block">Power Query M</label>
              {dialogCode.powerQuery ? (
                <pre className="p-4 rounded-lg bg-muted font-mono text-sm overflow-x-auto max-h-96">
                  {dialogCode.powerQuery}
                </pre>
              ) : (
                <div className="p-4 rounded-lg bg-muted text-muted-foreground italic">
                  Not yet converted to Power Query M
                </div>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
