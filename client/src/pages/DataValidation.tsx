import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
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
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Play,
  Trash2,
  Plus,
  ChevronDown,
  ChevronUp,
  Edit,
  Loader2,
} from "lucide-react";
import type { ConversionJob, Expression } from "@shared/schema";
import { Link } from "wouter";

const validationTypes = [
  { value: "row_count", label: "Row Count" },
  { value: "aggregation", label: "Aggregation" },
  { value: "kpi", label: "KPI" },
  { value: "distinct_count", label: "Distinct Count" },
  { value: "null_check", label: "Null Check" },
  { value: "range_check", label: "Range Check" },
  { value: "custom_query", label: "Custom Query" },
];

const aggregationFunctions = [
  { value: "sum", label: "SUM" },
  { value: "avg", label: "AVG" },
  { value: "min", label: "MIN" },
  { value: "max", label: "MAX" },
  { value: "count", label: "COUNT" },
];

interface ValidationRule {
  id: string;
  name: string;
  description?: string;
  validationType: string;
  jobId?: string;
  fieldName?: string;
  aggregationFunction?: string;
  expectedValue?: string;
  tolerancePercent: number;
  sourceQuery?: string;
  targetQuery?: string;
  lastStatus?: "passed" | "failed" | "pending";
  createdAt: string;
  updatedAt: string;
}

interface ValidationResult {
  id: string;
  ruleId: string;
  ruleName: string;
  status: "passed" | "failed" | "pending";
  sourceValue?: string;
  targetValue?: string;
  discrepancy?: string;
  runAt: string;
}

const formSchema = z.object({
  name: z.string().min(1, "Name is required"),
  description: z.string().optional(),
  validationType: z.string().min(1, "Validation type is required"),
  jobId: z.string().optional(),
  fieldName: z.string().optional(),
  aggregationFunction: z.string().optional(),
  expectedValue: z.string().optional(),
  tolerancePercent: z.coerce.number().min(0).max(100).default(0),
  sourceQuery: z.string().optional(),
  targetQuery: z.string().optional(),
});

type FormValues = z.infer<typeof formSchema>;

const statusConfig: Record<string, { icon: typeof CheckCircle2; color: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  passed: { icon: CheckCircle2, color: "text-green-500", variant: "default" },
  failed: { icon: XCircle, color: "text-red-500", variant: "destructive" },
  pending: { icon: AlertTriangle, color: "text-yellow-500", variant: "secondary" },
};

export default function DataValidation() {
  const { toast } = useToast();
  const [editingRule, setEditingRule] = useState<ValidationRule | null>(null);
  const [resultsOpen, setResultsOpen] = useState(true);
  const [selectedRuleId, setSelectedRuleId] = useState<string | null>(null);

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      name: "",
      description: "",
      validationType: "",
      jobId: "",
      fieldName: "",
      aggregationFunction: "",
      expectedValue: "",
      tolerancePercent: 0,
      sourceQuery: "",
      targetQuery: "",
    },
  });

  const validationType = form.watch("validationType");

  const { data: rules, isLoading: rulesLoading } = useQuery<ValidationRule[]>({
    queryKey: ["/api/validation-rules"],
  });

  const { data: jobs } = useQuery<ConversionJob[]>({
    queryKey: ["/api/jobs"],
  });

  const { data: results, isLoading: resultsLoading } = useQuery<ValidationResult[]>({
    queryKey: ["/api/validation-results", selectedRuleId],
    enabled: !!selectedRuleId,
  });

  const { data: allResults } = useQuery<ValidationResult[]>({
    queryKey: ["/api/validation-results"],
  });

  const createMutation = useMutation({
    mutationFn: async (data: FormValues) => {
      return apiRequest("POST", "/api/validation-rules", data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/validation-rules"] });
      form.reset();
      toast({ title: "Validation rule created successfully" });
    },
    onError: () => {
      toast({ title: "Failed to create validation rule", variant: "destructive" });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: FormValues }) => {
      return apiRequest("PATCH", `/api/validation-rules/${id}`, data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/validation-rules"] });
      setEditingRule(null);
      form.reset();
      toast({ title: "Validation rule updated" });
    },
    onError: () => {
      toast({ title: "Failed to update validation rule", variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      return apiRequest("DELETE", `/api/validation-rules/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/validation-rules"] });
      queryClient.invalidateQueries({ queryKey: ["/api/validation-results"] });
      toast({ title: "Validation rule deleted" });
    },
    onError: () => {
      toast({ title: "Failed to delete validation rule", variant: "destructive" });
    },
  });

  const [suiteJobId, setSuiteJobId] = useState<string>("");
  const { data: suiteSummary, refetch: refetchSuite } = useQuery<{
    auto: number; manual: number; total: number;
  }>({
    queryKey: ["/api/jobs", suiteJobId, "validation-suite/summary"],
    enabled: !!suiteJobId,
  });

  const regenerateSuiteMutation = useMutation({
    mutationFn: async (jobId: string) => {
      return apiRequest("POST", `/api/jobs/${jobId}/validation-suite/regenerate`);
    },
    onSuccess: async (resp: any) => {
      await refetchSuite();
      queryClient.invalidateQueries({ queryKey: ["/api/validation-rules"] });
      const body = await resp.json().catch(() => ({}));
      toast({
        title: "Validation suite regenerated",
        description: `${body.created ?? 0} auto-rules created (${body.deleted ?? 0} previous auto-rules replaced).`,
      });
    },
    onError: () => {
      toast({ title: "Failed to regenerate validation suite", variant: "destructive" });
    },
  });

  const runMutation = useMutation({
    mutationFn: async (id: string) => {
      return apiRequest("POST", `/api/validation-rules/${id}/run`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/validation-rules"] });
      queryClient.invalidateQueries({ queryKey: ["/api/validation-results"] });
      toast({ title: "Validation rule executed successfully" });
    },
    onError: () => {
      toast({ title: "Failed to run validation rule", variant: "destructive" });
    },
  });

  const onSubmit = (data: FormValues) => {
    if (editingRule) {
      updateMutation.mutate({ id: editingRule.id, data });
    } else {
      createMutation.mutate(data);
    }
  };

  const handleEdit = (rule: ValidationRule) => {
    setEditingRule(rule);
    form.reset({
      name: rule.name,
      description: rule.description || "",
      validationType: rule.validationType,
      jobId: rule.jobId || "",
      fieldName: rule.fieldName || "",
      aggregationFunction: rule.aggregationFunction || "",
      expectedValue: rule.expectedValue || "",
      tolerancePercent: rule.tolerancePercent,
      sourceQuery: rule.sourceQuery || "",
      targetQuery: rule.targetQuery || "",
    });
  };

  const handleCancelEdit = () => {
    setEditingRule(null);
    form.reset();
  };

  const handleDelete = (rule: ValidationRule) => {
    if (confirm(`Are you sure you want to delete "${rule.name}"?`)) {
      deleteMutation.mutate(rule.id);
    }
  };

  const getJobName = (jobId?: string) => {
    if (!jobId) return "-";
    const job = jobs?.find((j) => j.id === jobId);
    return job?.name || jobId;
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleString();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight" data-testid="text-page-title">Data Validation</h1>
        <p className="text-muted-foreground" data-testid="text-page-description">
          Create and manage data validation rules to ensure data quality and consistency between source and target systems.
        </p>
      </div>

      <MustRewriteSection />

      <Card data-testid="card-validation-suite">
        <CardHeader>
          <CardTitle data-testid="text-suite-title">Auto-Generated Validation Suite</CardTitle>
          <CardDescription>
            Every completed conversion ships with a baseline suite of row-count, aggregation, distinct-count, and null-rate checks. Manual rules you author below are preserved across regenerations.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <label className="text-sm font-medium" htmlFor="suite-job-select">Job</label>
              <Select value={suiteJobId} onValueChange={setSuiteJobId}>
                <SelectTrigger id="suite-job-select" data-testid="select-suite-job">
                  <SelectValue placeholder="Pick a job to inspect its suite" />
                </SelectTrigger>
                <SelectContent>
                  {(jobs ?? []).map((j) => (
                    <SelectItem key={j.id} value={j.id} data-testid={`option-suite-job-${j.id}`}>
                      {j.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {suiteSummary && (
              <div className="flex gap-2" data-testid="suite-summary-badges">
                <Badge variant="default" data-testid="badge-suite-auto">Auto: {suiteSummary.auto}</Badge>
                <Badge variant="secondary" data-testid="badge-suite-manual">Manual: {suiteSummary.manual}</Badge>
                <Badge variant="outline" data-testid="badge-suite-total">Total: {suiteSummary.total}</Badge>
              </div>
            )}
            <Button
              type="button"
              disabled={!suiteJobId || regenerateSuiteMutation.isPending}
              onClick={() => suiteJobId && regenerateSuiteMutation.mutate(suiteJobId)}
              data-testid="button-regenerate-suite"
            >
              {regenerateSuiteMutation.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Plus className="mr-2 h-4 w-4" />
              )}
              Regenerate auto suite
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle data-testid="text-form-title">
            {editingRule ? "Edit Validation Rule" : "Create Validation Rule"}
          </CardTitle>
          <CardDescription>
            {editingRule
              ? "Update the validation rule configuration"
              : "Define a new validation rule to check data consistency"}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <FormField
                  control={form.control}
                  name="name"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Name *</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          placeholder="Sales Data Row Count Check"
                          data-testid="input-rule-name"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="validationType"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Validation Type *</FormLabel>
                      <Select
                        onValueChange={field.onChange}
                        value={field.value}
                      >
                        <FormControl>
                          <SelectTrigger data-testid="select-validation-type">
                            <SelectValue placeholder="Select validation type" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {validationTypes.map((type) => (
                            <SelectItem key={type.value} value={type.value}>
                              {type.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <FormField
                control={form.control}
                name="description"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Description</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        placeholder="Optional description of the validation rule"
                        data-testid="input-rule-description"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="grid gap-4 md:grid-cols-2">
                <FormField
                  control={form.control}
                  name="jobId"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Job (Optional)</FormLabel>
                      <Select
                        onValueChange={field.onChange}
                        value={field.value}
                      >
                        <FormControl>
                          <SelectTrigger data-testid="select-job-id">
                            <SelectValue placeholder="Select a job" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value="none">No job selected</SelectItem>
                          {jobs?.map((job) => (
                            <SelectItem key={job.id} value={job.id}>
                              {job.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="fieldName"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Field Name</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          placeholder="e.g., sales_amount"
                          data-testid="input-field-name"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              {validationType === "aggregation" && (
                <FormField
                  control={form.control}
                  name="aggregationFunction"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Aggregation Function</FormLabel>
                      <Select
                        onValueChange={field.onChange}
                        value={field.value}
                      >
                        <FormControl>
                          <SelectTrigger data-testid="select-aggregation-function">
                            <SelectValue placeholder="Select aggregation function" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {aggregationFunctions.map((fn) => (
                            <SelectItem key={fn.value} value={fn.value}>
                              {fn.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}

              <div className="grid gap-4 md:grid-cols-2">
                <FormField
                  control={form.control}
                  name="expectedValue"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Expected Value</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          placeholder="e.g., 1000"
                          data-testid="input-expected-value"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="tolerancePercent"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Tolerance Percent</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          type="number"
                          min="0"
                          max="100"
                          placeholder="0"
                          data-testid="input-tolerance-percent"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <FormField
                control={form.control}
                name="sourceQuery"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Source Query</FormLabel>
                    <FormControl>
                      <Textarea
                        {...field}
                        placeholder="SELECT COUNT(*) FROM source_table"
                        className="font-mono text-sm"
                        rows={3}
                        data-testid="textarea-source-query"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="targetQuery"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Target Query</FormLabel>
                    <FormControl>
                      <Textarea
                        {...field}
                        placeholder="SELECT COUNT(*) FROM target_table"
                        className="font-mono text-sm"
                        rows={3}
                        data-testid="textarea-target-query"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="flex gap-2">
                <Button
                  type="submit"
                  disabled={createMutation.isPending || updateMutation.isPending}
                  data-testid="button-submit-rule"
                >
                  {(createMutation.isPending || updateMutation.isPending) && (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  )}
                  {editingRule ? (
                    <>
                      <Edit className="mr-2 h-4 w-4" />
                      Update Rule
                    </>
                  ) : (
                    <>
                      <Plus className="mr-2 h-4 w-4" />
                      Create Rule
                    </>
                  )}
                </Button>
                {editingRule && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleCancelEdit}
                    data-testid="button-cancel-edit"
                  >
                    Cancel
                  </Button>
                )}
              </div>
            </form>
          </Form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle data-testid="text-rules-title">Validation Rules</CardTitle>
          <CardDescription>
            Manage your validation rules and run them to check data consistency
          </CardDescription>
        </CardHeader>
        <CardContent>
          {rulesLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : rules && rules.length > 0 ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Job</TableHead>
                  <TableHead>Last Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rules.map((rule) => {
                  const status = rule.lastStatus || "pending";
                  const StatusIcon = statusConfig[status]?.icon || AlertTriangle;
                  return (
                    <TableRow key={rule.id} data-testid={`row-rule-${rule.id}`}>
                      <TableCell className="font-medium" data-testid={`text-rule-name-${rule.id}`}>
                        {rule.name}
                      </TableCell>
                      <TableCell data-testid={`text-rule-type-${rule.id}`}>
                        {validationTypes.find((t) => t.value === rule.validationType)?.label || rule.validationType}
                      </TableCell>
                      <TableCell data-testid={`text-rule-job-${rule.id}`}>
                        {getJobName(rule.jobId)}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={statusConfig[status]?.variant || "secondary"}
                          data-testid={`badge-rule-status-${rule.id}`}
                        >
                          <StatusIcon className={`mr-1 h-3 w-3 ${statusConfig[status]?.color}`} />
                          {status.charAt(0).toUpperCase() + status.slice(1)}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button
                            size="icon"
                            variant="ghost"
                            onClick={() => {
                              runMutation.mutate(rule.id);
                              setSelectedRuleId(rule.id);
                            }}
                            disabled={runMutation.isPending}
                            data-testid={`button-run-rule-${rule.id}`}
                          >
                            {runMutation.isPending ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Play className="h-4 w-4" />
                            )}
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            onClick={() => handleEdit(rule)}
                            data-testid={`button-edit-rule-${rule.id}`}
                          >
                            <Edit className="h-4 w-4" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            onClick={() => handleDelete(rule)}
                            disabled={deleteMutation.isPending}
                            data-testid={`button-delete-rule-${rule.id}`}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          ) : (
            <div className="text-center py-8 text-muted-foreground" data-testid="text-no-rules">
              No validation rules found. Create your first rule above.
            </div>
          )}
        </CardContent>
      </Card>

      <Collapsible open={resultsOpen} onOpenChange={setResultsOpen}>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <div>
              <CardTitle data-testid="text-results-title">Validation Results</CardTitle>
              <CardDescription>
                Recent validation results showing data comparison outcomes
              </CardDescription>
            </div>
            <CollapsibleTrigger asChild>
              <Button variant="ghost" size="icon" data-testid="button-toggle-results">
                {resultsOpen ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </Button>
            </CollapsibleTrigger>
          </CardHeader>
          <CollapsibleContent>
            <CardContent>
              {resultsLoading ? (
                <div className="space-y-2">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ) : allResults && allResults.length > 0 ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Rule Name</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Source Value</TableHead>
                      <TableHead>Target Value</TableHead>
                      <TableHead>Discrepancy</TableHead>
                      <TableHead>Run Timestamp</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {allResults.map((result) => {
                      const status = result.status || "pending";
                      const StatusIcon = statusConfig[status]?.icon || AlertTriangle;
                      return (
                        <TableRow key={result.id} data-testid={`row-result-${result.id}`}>
                          <TableCell className="font-medium" data-testid={`text-result-rule-${result.id}`}>
                            {result.ruleName}
                          </TableCell>
                          <TableCell>
                            <Badge
                              variant={statusConfig[status]?.variant || "secondary"}
                              data-testid={`badge-result-status-${result.id}`}
                            >
                              <StatusIcon className={`mr-1 h-3 w-3 ${statusConfig[status]?.color}`} />
                              {status.charAt(0).toUpperCase() + status.slice(1)}
                            </Badge>
                          </TableCell>
                          <TableCell data-testid={`text-result-source-${result.id}`}>
                            {result.sourceValue || "-"}
                          </TableCell>
                          <TableCell data-testid={`text-result-target-${result.id}`}>
                            {result.targetValue || "-"}
                          </TableCell>
                          <TableCell data-testid={`text-result-discrepancy-${result.id}`}>
                            {result.discrepancy || "-"}
                          </TableCell>
                          <TableCell data-testid={`text-result-timestamp-${result.id}`}>
                            {formatDate(result.runAt)}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              ) : (
                <div className="text-center py-8 text-muted-foreground" data-testid="text-no-results">
                  No validation results yet. Run a validation rule to see results.
                </div>
              )}
            </CardContent>
          </CollapsibleContent>
        </Card>
      </Collapsible>
    </div>
  );
}

function MustRewriteSection() {
  const { data: expressions, isLoading } = useQuery<Expression[]>({
    queryKey: ["/api/expressions"],
  });

  const mustRewrite = (expressions ?? []).filter(
    (e) => e.translationStatus === "manual_required",
  );

  const extractReason = (notes: string | null): string => {
    const m = notes?.match(/\[reason:([a-z0-9_]+)\]/i);
    return (m?.[1] ?? "manual").replace(/_/g, " ");
  };

  return (
    <Card data-testid="card-must-rewrite" className="border-orange-300 dark:border-orange-700">
      <CardHeader>
        <CardTitle data-testid="text-must-rewrite-title" className="flex items-center gap-2">
          <AlertTriangle className="h-5 w-5 text-orange-500" />
          Must Rewrite ({mustRewrite.length})
        </CardTitle>
        <CardDescription>
          Advanced Set Analysis (P()/E(), alternate-state references, set algebra, wildcard search) is shipped as a non-runnable
          {" "}<code className="text-xs">ERROR(&quot;MANUAL_REWRITE_REQUIRED ...&quot;)</code>{" "}
          placeholder. These are listed separately from &ldquo;Should review&rdquo; so they cannot be cleared in bulk &mdash; every row needs hand-port and re-validation.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <Skeleton className="h-20 w-full" />
        ) : mustRewrite.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="text-must-rewrite-empty">
            No expressions currently require manual rewrite. New advanced Set Analysis hits will land here automatically.
          </p>
        ) : (
          <Table data-testid="table-must-rewrite">
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead>Original Qlik</TableHead>
                <TableHead className="w-[120px]">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {mustRewrite.slice(0, 25).map((e) => (
                <TableRow key={e.id} data-testid={`row-must-rewrite-${e.id}`}>
                  <TableCell className="font-medium">{e.name}</TableCell>
                  <TableCell>
                    <Badge variant="outline" className="border-orange-500 text-orange-700 dark:text-orange-400">
                      {extractReason(e.notes)}
                    </Badge>
                  </TableCell>
                  <TableCell className="max-w-[420px] truncate font-mono text-xs" title={e.qlikExpression}>
                    {e.qlikExpression}
                  </TableCell>
                  <TableCell>
                    <Link href="/expressions">
                      <Button variant="outline" size="sm" data-testid={`button-rewrite-${e.id}`}>
                        Rewrite
                      </Button>
                    </Link>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {mustRewrite.length > 25 && (
          <p className="mt-2 text-xs text-muted-foreground" data-testid="text-must-rewrite-overflow">
            Showing first 25 of {mustRewrite.length}. Open the Expressions page to see the full list.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
