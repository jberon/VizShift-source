import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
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
  Shield,
  Lock,
  Users,
  Copy,
  Trash2,
  RefreshCw,
  Edit,
  CheckCircle,
  AlertTriangle,
  HelpCircle,
  XCircle,
} from "lucide-react";
import type { SectionAccessRule, RlsMapping } from "@shared/schema";

const accessTypeLabels: Record<string, string> = {
  user: "User",
  group: "Group",
  ntname: "NT Name",
  userid: "User ID",
  omit: "Omit",
  reduction: "Reduction",
};

const conversionStatusConfig: Record<string, { icon: typeof CheckCircle; color: string; label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  converted: { icon: CheckCircle, color: "text-green-500", label: "Converted", variant: "default" },
  needs_review: { icon: AlertTriangle, color: "text-yellow-500", label: "Needs Review", variant: "secondary" },
  manual_required: { icon: HelpCircle, color: "text-orange-500", label: "Manual Required", variant: "outline" },
  incompatible: { icon: XCircle, color: "text-red-500", label: "Incompatible", variant: "destructive" },
};

export default function SecurityConverter() {
  const { toast } = useToast();
  const [scriptInput, setScriptInput] = useState("");
  const [editingMapping, setEditingMapping] = useState<RlsMapping | null>(null);

  const { data: sectionAccessRules, isLoading: loadingRules } = useQuery<SectionAccessRule[]>({
    queryKey: ["/api/section-access"],
  });

  const { data: rlsMappings, isLoading: loadingMappings } = useQuery<RlsMapping[]>({
    queryKey: ["/api/rls-mappings"],
  });

  const parseScriptMutation = useMutation({
    mutationFn: async (script: string) => {
      const res = await apiRequest("POST", "/api/section-access/parse", { script });
      return (await res.json()) as {
        parsed: boolean;
        rulesFound: number;
        warnings?: string[];
      };
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["/api/section-access"] });
      if (result.rulesFound > 0) {
        setScriptInput("");
        toast({
          title: `Extracted ${result.rulesFound} Section Access rule${result.rulesFound === 1 ? "" : "s"}`,
          description: result.warnings?.length ? result.warnings.join(" ") : undefined,
        });
      } else {
        // Honest empty state: nothing was extracted — tell the user why instead
        // of showing a false success. Keep their script so they can fix it.
        toast({
          title: "No Section Access rules found",
          description:
            result.warnings?.join(" ") ||
            "Nothing could be extracted from that script. Check the Section Access block and try again.",
          variant: "destructive",
        });
      }
    },
    onError: () => {
      toast({ title: "Failed to parse script", variant: "destructive" });
    },
  });

  const deleteSectionAccessMutation = useMutation({
    mutationFn: async (id: string) => {
      return apiRequest("DELETE", `/api/section-access/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/section-access"] });
      queryClient.invalidateQueries({ queryKey: ["/api/rls-mappings"] });
      toast({ title: "Section Access rule deleted" });
    },
    onError: () => {
      toast({ title: "Failed to delete rule", variant: "destructive" });
    },
  });

  const generateRlsMutation = useMutation({
    mutationFn: async (sectionAccessId: string) => {
      return apiRequest("POST", `/api/rls-mappings/generate/${sectionAccessId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/rls-mappings"] });
      toast({ title: "RLS mapping generated" });
    },
    onError: () => {
      toast({ title: "Failed to generate RLS mapping", variant: "destructive" });
    },
  });

  const updateRlsMappingMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Partial<RlsMapping> }) => {
      return apiRequest("PATCH", `/api/rls-mappings/${id}`, data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/rls-mappings"] });
      setEditingMapping(null);
      toast({ title: "RLS mapping updated" });
    },
    onError: () => {
      toast({ title: "Failed to update mapping", variant: "destructive" });
    },
  });

  const deleteRlsMappingMutation = useMutation({
    mutationFn: async (id: string) => {
      return apiRequest("DELETE", `/api/rls-mappings/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/rls-mappings"] });
      toast({ title: "RLS mapping deleted" });
    },
    onError: () => {
      toast({ title: "Failed to delete mapping", variant: "destructive" });
    },
  });

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    toast({ title: "Copied to clipboard" });
  };

  const stats = {
    totalRules: sectionAccessRules?.length || 0,
    totalMappings: rlsMappings?.length || 0,
    converted: rlsMappings?.filter((m) => m.conversionStatus === "converted").length || 0,
    needsReview: rlsMappings?.filter((m) => m.conversionStatus === "needs_review").length || 0,
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight" data-testid="text-page-title">Security Converter</h1>
        <p className="text-muted-foreground" data-testid="text-page-subtitle">
          Convert Qlik Section Access to Power BI Row-Level Security
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Section Access Rules</CardTitle>
            <Shield className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-total-rules">{stats.totalRules}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">RLS Mappings</CardTitle>
            <Lock className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-total-mappings">{stats.totalMappings}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Converted</CardTitle>
            <CheckCircle className="h-4 w-4 text-green-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-converted">{stats.converted}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Needs Review</CardTitle>
            <AlertTriangle className="h-4 w-4 text-yellow-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-needs-review">{stats.needsReview}</div>
          </CardContent>
        </Card>
      </div>

      <Card data-testid="card-parse-section-access">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Shield className="h-5 w-5" />
            Parse Section Access
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <Textarea
            data-testid="textarea-script-input"
            placeholder="Paste your Qlik script containing Section Access here...

Example:
Section Access;
LOAD * INLINE [
  ACCESS, USERID, REDUCTION
  USER, Domain\User1, Country
  USER, Domain\User2, Region
];
Section Application;"
            value={scriptInput}
            onChange={(e) => setScriptInput(e.target.value)}
            className="font-mono text-sm min-h-[200px]"
          />
          <Button
            data-testid="button-parse-script"
            onClick={() => parseScriptMutation.mutate(scriptInput)}
            disabled={!scriptInput.trim() || parseScriptMutation.isPending}
          >
            <RefreshCw className={`mr-2 h-4 w-4 ${parseScriptMutation.isPending ? "animate-spin" : ""}`} />
            {parseScriptMutation.isPending ? "Parsing..." : "Parse Script"}
          </Button>
        </CardContent>
      </Card>

      <Card data-testid="card-section-access-rules">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users className="h-5 w-5" />
            Section Access Rules
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loadingRules ? (
            <div className="space-y-4">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : !sectionAccessRules?.length ? (
            <div className="text-center py-12">
              <Shield className="mx-auto h-12 w-12 text-muted-foreground" />
              <h3 className="mt-4 text-lg font-semibold">No Section Access rules</h3>
              <p className="text-muted-foreground">
                Paste a Qlik script above to extract Section Access rules.
              </p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Access Type</TableHead>
                  <TableHead>Access Field</TableHead>
                  <TableHead>Access Value</TableHead>
                  <TableHead>Reduction Fields</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sectionAccessRules.map((rule) => (
                  <TableRow key={rule.id} data-testid={`row-section-access-${rule.id}`}>
                    <TableCell>
                      <Badge variant="outline">{accessTypeLabels[rule.accessType] || rule.accessType}</Badge>
                    </TableCell>
                    <TableCell className="font-mono text-sm">{rule.accessField}</TableCell>
                    <TableCell className="font-mono text-sm">{rule.accessValue || "-"}</TableCell>
                    <TableCell>
                      {rule.reductionFields?.length ? (
                        <div className="flex flex-wrap gap-1">
                          {rule.reductionFields.map((field, idx) => (
                            <Badge key={idx} variant="secondary" className="text-xs">
                              {field}
                            </Badge>
                          ))}
                        </div>
                      ) : (
                        <span className="text-muted-foreground">-</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {rule.isActive ? (
                        <Badge variant="default">Active</Badge>
                      ) : (
                        <Badge variant="secondary">Inactive</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-2">
                        <Button
                          variant="ghost"
                          size="icon"
                          data-testid={`button-generate-rls-${rule.id}`}
                          onClick={() => generateRlsMutation.mutate(rule.id)}
                          disabled={generateRlsMutation.isPending}
                        >
                          <RefreshCw className={`h-4 w-4 ${generateRlsMutation.isPending ? "animate-spin" : ""}`} />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          data-testid={`button-delete-section-access-${rule.id}`}
                          onClick={() => deleteSectionAccessMutation.mutate(rule.id)}
                          disabled={deleteSectionAccessMutation.isPending}
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card data-testid="card-rls-mappings">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Lock className="h-5 w-5" />
            RLS Mappings
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loadingMappings ? (
            <div className="space-y-4">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-16 w-full" />
              ))}
            </div>
          ) : !rlsMappings?.length ? (
            <div className="text-center py-12">
              <Lock className="mx-auto h-12 w-12 text-muted-foreground" />
              <h3 className="mt-4 text-lg font-semibold">No RLS mappings</h3>
              <p className="text-muted-foreground">
                Generate RLS mappings from Section Access rules above.
              </p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Role Name</TableHead>
                  <TableHead>Table Name</TableHead>
                  <TableHead>DAX Filter</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Confidence</TableHead>
                  <TableHead>Warnings</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rlsMappings.map((mapping) => {
                  const statusConfig = conversionStatusConfig[mapping.conversionStatus];
                  const StatusIcon = statusConfig?.icon || AlertTriangle;
                  return (
                    <TableRow key={mapping.id} data-testid={`row-rls-mapping-${mapping.id}`}>
                      <TableCell className="font-medium">{mapping.roleName}</TableCell>
                      <TableCell className="font-mono text-sm">{mapping.tableName}</TableCell>
                      <TableCell className="max-w-xs">
                        <pre className="p-2 rounded bg-muted text-xs font-mono overflow-x-auto whitespace-pre-wrap">
                          {mapping.daxFilter}
                        </pre>
                      </TableCell>
                      <TableCell>
                        <Badge variant={statusConfig?.variant}>
                          <StatusIcon className={`mr-1 h-3 w-3 ${statusConfig?.color}`} />
                          {statusConfig?.label}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <div className="w-16 h-2 bg-muted rounded-full overflow-hidden">
                            <div
                              className={`h-full ${mapping.confidenceScore >= 80 ? "bg-green-500" : mapping.confidenceScore >= 50 ? "bg-yellow-500" : "bg-red-500"}`}
                              style={{ width: `${mapping.confidenceScore}%` }}
                            />
                          </div>
                          <span className="text-sm" data-testid={`text-confidence-${mapping.id}`}>
                            {mapping.confidenceScore}%
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>
                        {mapping.warnings?.length ? (
                          <div className="flex flex-col gap-1">
                            {mapping.warnings.map((warning, idx) => (
                              <span key={idx} className="text-xs text-yellow-600">
                                {warning}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-muted-foreground text-sm">None</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-2">
                          <Button
                            variant="ghost"
                            size="icon"
                            data-testid={`button-edit-rls-${mapping.id}`}
                            onClick={() => setEditingMapping(mapping)}
                          >
                            <Edit className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            data-testid={`button-copy-dax-${mapping.id}`}
                            onClick={() => copyToClipboard(mapping.daxFilter)}
                          >
                            <Copy className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            data-testid={`button-delete-rls-${mapping.id}`}
                            onClick={() => deleteRlsMappingMutation.mutate(mapping.id)}
                            disabled={deleteRlsMappingMutation.isPending}
                          >
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!editingMapping} onOpenChange={(open) => !open && setEditingMapping(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Edit RLS Mapping</DialogTitle>
          </DialogHeader>
          {editingMapping && (
            <div className="space-y-4 pt-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-sm font-medium">Role Name</label>
                  <Input
                    data-testid="input-edit-role-name"
                    value={editingMapping.roleName}
                    onChange={(e) => setEditingMapping({ ...editingMapping, roleName: e.target.value })}
                  />
                </div>
                <div>
                  <label className="text-sm font-medium">Table Name</label>
                  <Input
                    data-testid="input-edit-table-name"
                    value={editingMapping.tableName}
                    onChange={(e) => setEditingMapping({ ...editingMapping, tableName: e.target.value })}
                  />
                </div>
              </div>
              <div>
                <label className="text-sm font-medium">DAX Filter Expression</label>
                <Textarea
                  data-testid="textarea-edit-dax-filter"
                  value={editingMapping.daxFilter}
                  onChange={(e) => setEditingMapping({ ...editingMapping, daxFilter: e.target.value })}
                  className="font-mono text-sm"
                  rows={4}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-sm font-medium">Conversion Status</label>
                  <Select
                    value={editingMapping.conversionStatus}
                    onValueChange={(val) => setEditingMapping({ ...editingMapping, conversionStatus: val as typeof editingMapping.conversionStatus })}
                  >
                    <SelectTrigger data-testid="select-edit-status">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(conversionStatusConfig).map(([value, config]) => (
                        <SelectItem key={value} value={value}>{config.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label className="text-sm font-medium">Confidence Score (%)</label>
                  <Input
                    data-testid="input-edit-confidence"
                    type="number"
                    min={0}
                    max={100}
                    value={editingMapping.confidenceScore}
                    onChange={(e) => setEditingMapping({ ...editingMapping, confidenceScore: parseInt(e.target.value) || 0 })}
                  />
                </div>
              </div>
              <div>
                <label className="text-sm font-medium">Notes</label>
                <Textarea
                  data-testid="textarea-edit-notes"
                  value={editingMapping.notes || ""}
                  onChange={(e) => setEditingMapping({ ...editingMapping, notes: e.target.value })}
                  rows={2}
                />
              </div>
              <Button
                className="w-full"
                data-testid="button-save-rls-mapping"
                onClick={() => updateRlsMappingMutation.mutate({
                  id: editingMapping.id,
                  data: {
                    roleName: editingMapping.roleName,
                    tableName: editingMapping.tableName,
                    daxFilter: editingMapping.daxFilter,
                    conversionStatus: editingMapping.conversionStatus,
                    confidenceScore: editingMapping.confidenceScore,
                    notes: editingMapping.notes,
                  },
                })}
                disabled={updateRlsMappingMutation.isPending}
              >
                {updateRlsMappingMutation.isPending ? "Saving..." : "Save Changes"}
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
