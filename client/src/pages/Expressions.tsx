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
  DialogTrigger,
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
  Code2,
  Plus,
  Search,
  MoreVertical,
  Edit,
  Trash2,
  CheckCircle,
  AlertTriangle,
  HelpCircle,
  XCircle,
  ArrowRight,
  Copy,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Expression } from "@shared/schema";
import { useDemoMode } from "@/contexts/DemoModeContext";

const expressionTypeLabels: Record<string, string> = {
  set_analysis: "Set Analysis",
  aggregation: "Aggregation",
  variable: "Variable",
  script: "Script",
  calculated_field: "Calculated Field",
  master_item: "Master Item",
};

const translationStatusConfig: Record<string, { icon: typeof CheckCircle; color: string; label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  translated: { icon: CheckCircle, color: "text-green-500", label: "Translated", variant: "default" },
  needs_review: { icon: AlertTriangle, color: "text-yellow-500", label: "Needs Review", variant: "secondary" },
  manual_required: { icon: HelpCircle, color: "text-orange-500", label: "Manual Required", variant: "outline" },
  not_translatable: { icon: XCircle, color: "text-red-500", label: "Not Translatable", variant: "destructive" },
};

export default function Expressions() {
  const { toast } = useToast();
  const { isDemoMode } = useDemoMode();
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [editingExpr, setEditingExpr] = useState<Expression | null>(null);
  const [newExpr, setNewExpr] = useState({
    name: "",
    qlikExpression: "",
    daxExpression: "",
    expressionType: "set_analysis" as const,
    translationStatus: "needs_review" as const,
    notes: "",
  });

  const { data: rawExpressions, isLoading } = useQuery<Expression[]>({
    queryKey: ["/api/expressions"],
  });
  
  const expressions = rawExpressions || [];

  const createMutation = useMutation({
    mutationFn: async (data: typeof newExpr) => {
      return apiRequest("POST", "/api/expressions", data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/expressions"] });
      setIsCreateOpen(false);
      setNewExpr({ name: "", qlikExpression: "", daxExpression: "", expressionType: "set_analysis", translationStatus: "needs_review", notes: "" });
      toast({ title: "Expression added successfully" });
    },
    onError: () => {
      toast({ title: "Failed to add expression", variant: "destructive" });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Partial<Expression> }) => {
      return apiRequest("PATCH", `/api/expressions/${id}`, data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/expressions"] });
      setEditingExpr(null);
      toast({ title: "Expression updated" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      return apiRequest("DELETE", `/api/expressions/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/expressions"] });
      toast({ title: "Expression deleted" });
    },
  });

  const filteredExpressions = expressions?.filter((expr) => {
    const matchesSearch = expr.name.toLowerCase().includes(search.toLowerCase()) ||
      expr.qlikExpression.toLowerCase().includes(search.toLowerCase()) ||
      expr.daxExpression?.toLowerCase().includes(search.toLowerCase());
    const matchesType = typeFilter === "all" || expr.expressionType === typeFilter;
    const matchesStatus = statusFilter === "all" || expr.translationStatus === statusFilter;
    return matchesSearch && matchesType && matchesStatus;
  }) || [];

  const stats = {
    total: expressions?.length || 0,
    translated: expressions?.filter((e) => e.translationStatus === "translated").length || 0,
    needsReview: expressions?.filter((e) => e.translationStatus === "needs_review").length || 0,
    manualRequired: expressions?.filter((e) => e.translationStatus === "manual_required").length || 0,
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    toast({ title: "Copied to clipboard" });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Expression Library</h1>
          <p className="text-muted-foreground">
            Catalog of Qlik expressions and their DAX equivalents
          </p>
        </div>
        <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
          <DialogTrigger asChild>
            <Button data-testid="button-add-expression">
              <Plus className="mr-2 h-4 w-4" />
              Add Expression
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-2xl">
            <DialogHeader>
              <DialogTitle>Add Expression</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 pt-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-sm font-medium">Name</label>
                  <Input
                    data-testid="input-expr-name"
                    value={newExpr.name}
                    onChange={(e) => setNewExpr({ ...newExpr, name: e.target.value })}
                    placeholder="Total Sales YTD"
                  />
                </div>
                <div>
                  <label className="text-sm font-medium">Type</label>
                  <Select
                    value={newExpr.expressionType}
                    onValueChange={(val) => setNewExpr({ ...newExpr, expressionType: val as typeof newExpr.expressionType })}
                  >
                    <SelectTrigger data-testid="select-expr-type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(expressionTypeLabels).map(([value, label]) => (
                        <SelectItem key={value} value={value}>{label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div>
                <label className="text-sm font-medium">Qlik Expression</label>
                <Textarea
                  data-testid="input-qlik-expr"
                  value={newExpr.qlikExpression}
                  onChange={(e) => setNewExpr({ ...newExpr, qlikExpression: e.target.value })}
                  placeholder="Sum({<Year={$(vCurrentYear)}>} Sales)"
                  className="font-mono text-sm"
                  rows={3}
                />
              </div>
              <div>
                <label className="text-sm font-medium">DAX Expression</label>
                <Textarea
                  data-testid="input-dax-expr"
                  value={newExpr.daxExpression}
                  onChange={(e) => setNewExpr({ ...newExpr, daxExpression: e.target.value })}
                  placeholder="CALCULATE(SUM(Sales[Amount]), YEAR(Sales[Date]) = [CurrentYear])"
                  className="font-mono text-sm"
                  rows={3}
                />
              </div>
              <div>
                <label className="text-sm font-medium">Translation Status</label>
                <Select
                  value={newExpr.translationStatus}
                  onValueChange={(val) => setNewExpr({ ...newExpr, translationStatus: val as typeof newExpr.translationStatus })}
                >
                  <SelectTrigger data-testid="select-translation-status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(translationStatusConfig).map(([value, config]) => (
                      <SelectItem key={value} value={value}>{config.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-sm font-medium">Notes</label>
                <Textarea
                  data-testid="input-expr-notes"
                  value={newExpr.notes}
                  onChange={(e) => setNewExpr({ ...newExpr, notes: e.target.value })}
                  placeholder="Any notes about the conversion..."
                  rows={2}
                />
              </div>
              <Button
                className="w-full"
                onClick={() => createMutation.mutate(newExpr)}
                disabled={!newExpr.name || !newExpr.qlikExpression || createMutation.isPending}
                data-testid="button-create-expression"
              >
                {createMutation.isPending ? "Adding..." : "Add Expression"}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Expressions</CardTitle>
            <Code2 className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-total-expressions">{stats.total}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Translated</CardTitle>
            <CheckCircle className="h-4 w-4 text-green-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-translated">{stats.translated}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Needs Review</CardTitle>
            <AlertTriangle className="h-4 w-4 text-yellow-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-needs-review">{stats.needsReview}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Manual Required</CardTitle>
            <HelpCircle className="h-4 w-4 text-orange-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-manual-required">{stats.manualRequired}</div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-4">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                data-testid="input-search-expressions"
                placeholder="Search expressions..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9"
              />
            </div>
            <Select value={typeFilter} onValueChange={setTypeFilter}>
              <SelectTrigger className="w-48" data-testid="select-type-filter">
                <SelectValue placeholder="Filter by type" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Types</SelectItem>
                {Object.entries(expressionTypeLabels).map(([value, label]) => (
                  <SelectItem key={value} value={value}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-48" data-testid="select-status-filter">
                <SelectValue placeholder="Filter by status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                {Object.entries(translationStatusConfig).map(([value, config]) => (
                  <SelectItem key={value} value={value}>{config.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-4">
              {[1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-24 w-full" />
              ))}
            </div>
          ) : filteredExpressions.length === 0 ? (
            <div className="text-center py-12">
              <Code2 className="mx-auto h-12 w-12 text-muted-foreground" />
              <h3 className="mt-4 text-lg font-semibold">No expressions found</h3>
              <p className="text-muted-foreground">
                Add your first expression to start building the translation library.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredExpressions.map((expr) => {
                const statusConfig = translationStatusConfig[expr.translationStatus];
                const StatusIcon = statusConfig?.icon || AlertTriangle;
                return (
                  <Card key={expr.id} className="p-4" data-testid={`card-expression-${expr.id}`}>
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex-1 space-y-3">
                        <div className="flex items-center gap-3">
                          <h3 className="font-semibold">{expr.name}</h3>
                          <Badge variant="outline">{expressionTypeLabels[expr.expressionType]}</Badge>
                          <Badge variant={statusConfig?.variant}>
                            <StatusIcon className={`mr-1 h-3 w-3 ${statusConfig?.color}`} />
                            {statusConfig?.label}
                          </Badge>
                        </div>
                        <div className="grid md:grid-cols-2 gap-4">
                          <div className="space-y-1">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-medium text-muted-foreground">Qlik Expression</span>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-6 w-6"
                                onClick={() => copyToClipboard(expr.qlikExpression)}
                              >
                                <Copy className="h-3 w-3" />
                              </Button>
                            </div>
                            <pre className="p-2 rounded bg-muted text-xs font-mono overflow-x-auto">
                              {expr.qlikExpression}
                            </pre>
                          </div>
                          <div className="space-y-1">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-medium text-muted-foreground">DAX Expression</span>
                              {expr.daxExpression && (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-6 w-6"
                                  onClick={() => copyToClipboard(expr.daxExpression!)}
                                >
                                  <Copy className="h-3 w-3" />
                                </Button>
                              )}
                            </div>
                            <pre className="p-2 rounded bg-muted text-xs font-mono overflow-x-auto">
                              {expr.daxExpression || <span className="text-muted-foreground italic">Not yet translated</span>}
                            </pre>
                          </div>
                        </div>
                        {expr.notes && (
                          <p className="text-sm text-muted-foreground">{expr.notes}</p>
                        )}
                      </div>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" data-testid={`button-expr-menu-${expr.id}`}>
                            <MoreVertical className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            onClick={() => setEditingExpr(expr)}
                            data-testid={`button-edit-expr-${expr.id}`}
                          >
                            <Edit className="mr-2 h-4 w-4" />
                            Edit
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            className="text-destructive"
                            onClick={() => deleteMutation.mutate(expr.id)}
                            data-testid={`button-delete-expr-${expr.id}`}
                          >
                            <Trash2 className="mr-2 h-4 w-4" />
                            Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!editingExpr} onOpenChange={(open) => !open && setEditingExpr(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Edit Expression</DialogTitle>
          </DialogHeader>
          {editingExpr && (
            <div className="space-y-4 pt-4">
              <div>
                <label className="text-sm font-medium">DAX Expression</label>
                <Textarea
                  value={editingExpr.daxExpression || ""}
                  onChange={(e) => setEditingExpr({ ...editingExpr, daxExpression: e.target.value })}
                  className="font-mono text-sm"
                  rows={4}
                />
              </div>
              <div>
                <label className="text-sm font-medium">Translation Status</label>
                <Select
                  value={editingExpr.translationStatus}
                  onValueChange={(val) => setEditingExpr({ ...editingExpr, translationStatus: val as typeof editingExpr.translationStatus })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(translationStatusConfig).map(([value, config]) => (
                      <SelectItem key={value} value={value}>{config.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-sm font-medium">Notes</label>
                <Textarea
                  value={editingExpr.notes || ""}
                  onChange={(e) => setEditingExpr({ ...editingExpr, notes: e.target.value })}
                  rows={2}
                />
              </div>
              <Button
                className="w-full"
                onClick={() => updateMutation.mutate({
                  id: editingExpr.id,
                  data: {
                    daxExpression: editingExpr.daxExpression,
                    translationStatus: editingExpr.translationStatus,
                    notes: editingExpr.notes,
                  },
                })}
                disabled={updateMutation.isPending}
              >
                {updateMutation.isPending ? "Saving..." : "Save Changes"}
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
