import { useState } from "react";
import { useMutation, useQueryClient, useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { FileUploadZone } from "@/components/FileUploadZone";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useToast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { apiRequest, getQueryFn } from "@/lib/queryClient";
import { useDesktopStatus } from "@/hooks/useDesktopStatus";
import { writeLastSubmittedJob } from "@/lib/lastSubmittedJob";
import {
  FileText,
  ArrowRight,
  CheckCircle2,
  Database,
  Code2,
  Download,
  AlertTriangle,
  Flag,
  Palette,
  ChevronDown,
} from "lucide-react";

export default function Upload() {
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const [isUploading, setIsUploading] = useState(false);
  const [priority, setPriority] = useState<"critical" | "high" | "normal" | "low">("normal");
  const [department, setDepartment] = useState("");
  const [submittedBy, setSubmittedBy] = useState("");
  const [category, setCategory] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [useTheme, setUseTheme] = useState(true);
  const [showDetails, setShowDetails] = useState(false);

  const [uploadProgress, setUploadProgress] = useState<Record<string, { status: string; progress: number; error?: string }>>({});

  // Task #429: when real auth is on, the server records the signed-in
  // username as the submitter (it is ownership evidence for object
  // downloads) and ignores any client-sent value — so the field is only
  // shown in portal/AUTH_DISABLED mode, where there is no account to
  // derive it from.
  const { data: me } = useQuery<{ authBypassed?: boolean; id?: string; email?: string; username?: string } | null>({
    queryKey: ["/api/auth/me"],
    queryFn: getQueryFn({ on401: "returnNull" }),
    staleTime: 60_000,
  });
  const showSubmittedBy = me?.authBypassed === true;
  const { data: desktop } = useDesktopStatus(true);

  const getFileKey = (file: File) => `${file.name}-${file.lastModified}`;

  const uploadSingleFile = async (file: File): Promise<{ success: boolean; file: string; error?: string; fileKey: string; jobId?: string }> => {
    const fileKey = getFileKey(file);
    setUploadProgress(prev => ({ ...prev, [fileKey]: { status: 'uploading', progress: 0 } }));
    
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("priority", priority);
      if (department) formData.append("department", department);
      if (submittedBy) formData.append("submittedBy", submittedBy);
      if (category) formData.append("category", category);
      if (tagsInput) formData.append("tags", tagsInput);
      formData.append("useTheme", useTheme ? "true" : "false");
      
      const response = await fetch("/api/upload", {
        method: "POST",
        headers: { "X-Requested-With": "XMLHttpRequest" },
        body: formData,
        credentials: "include",
      });
      
      if (!response.ok) {
        throw new Error(`Failed to upload ${file.name}`);
      }
      
      const job = await response.json().catch(() => null);
      setUploadProgress(prev => ({ ...prev, [fileKey]: { status: 'success', progress: 100 } }));
      return { success: true, file: file.name, fileKey, jobId: job?.id };
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Upload failed';
      setUploadProgress(prev => ({ ...prev, [fileKey]: { status: 'error', progress: 0, error: errorMsg } }));
      return { success: false, file: file.name, error: errorMsg, fileKey };
    }
  };

  const uploadMutation = useMutation({
    mutationFn: async (files: File[]) => {
      const BATCH_SIZE = 5;
      const results: { success: boolean; file: string; error?: string; fileKey: string; jobId?: string }[] = [];
      
      for (let i = 0; i < files.length; i += BATCH_SIZE) {
        const batch = files.slice(i, i + BATCH_SIZE);
        const batchResults = await Promise.all(
          batch.map((file) => uploadSingleFile(file))
        );
        results.push(...batchResults);
      }
      
      return results;
    },
    onSuccess: (results) => {
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      queryClient.invalidateQueries({ queryKey: ["/api/stats"] });
      
      const successCount = results.filter(r => r.success).length;
      const failCount = results.filter(r => !r.success).length;

      // Carry the just-uploaded job ids to the queue so it can surface and
      // briefly highlight them (Task #223). Falls back to a plain /queue nav
      // if the server response didn't include ids.
      const uploadedIds = results
        .filter(r => r.success && r.jobId)
        .map(r => r.jobId as string);
      // Only remember IDs that the upload endpoint actually returned. The key
      // includes both the desktop workspace and authenticated identity so a
      // shared browser can never reopen another account's conversion.
      const identity = me?.id ?? me?.email ?? me?.username;
      if (uploadedIds[0] && desktop?.workspaceId && identity) {
        writeLastSubmittedJob(desktop.workspaceId, identity, uploadedIds[0]);
      }
      const queuePath = uploadedIds.length > 0
        ? `/queue?highlight=${uploadedIds.join(",")}`
        : "/queue";

      const viewQueueAction = (
        <ToastAction
          altText="View your files in the conversion queue"
          onClick={() => navigate(queuePath)}
          className="gap-1.5"
          data-testid="toast-action-view-queue"
        >
          View queue
          <ArrowRight className="h-3.5 w-3.5" />
        </ToastAction>
      );

      if (failCount === 0) {
        toast({
          title: `${successCount} files uploaded successfully`,
          description: "Your files are now being converted to Power BI format.",
          action: viewQueueAction,
        });
      } else {
        toast({
          title: `Upload completed with ${failCount} errors`,
          description: `${successCount} succeeded, ${failCount} failed.`,
          variant: failCount > successCount ? "destructive" : "default",
          action: viewQueueAction,
        });
      }
    },
    onError: (error) => {
      toast({
        title: "Upload failed",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const handleFilesSelected = (files: File[]) => {
    console.log("Files selected:", files.map((f) => f.name));
  };

  const handleUploadFiles = async (files: File[]) => {
    setIsUploading(true);
    try {
      await uploadMutation.mutateAsync(files);
    } finally {
      setIsUploading(false);
    }
  };

  const conversionSteps = [
    {
      icon: FileText,
      title: "Parse QVD/QVW/QVF",
      description: "Extract metadata, schema, and data from Qlik files",
    },
    {
      icon: Database,
      title: "Transform Data Model",
      description: "Convert associative model to Power BI star schema",
    },
    {
      icon: Code2,
      title: "Convert Expressions",
      description: "Translate Qlik script to Power Query M and DAX",
    },
    {
      icon: Download,
      title: "Generate PBIX",
      description: "Create Power BI file with all components",
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Upload Files</h1>
        <p className="text-muted-foreground">
          Upload your Qlik files to convert them to Power BI format
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-6">
          <FileUploadZone
            onFilesSelected={handleFilesSelected}
            onUploadFiles={handleUploadFiles}
            isUploading={isUploading}
            uploadProgress={uploadProgress}
            maxFiles={100}
          />

          <Card>
            <Collapsible open={showDetails} onOpenChange={setShowDetails}>
              <CollapsibleTrigger
                className="w-full text-left"
                data-testid="button-toggle-details"
              >
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <CardTitle className="text-lg flex items-center gap-2">
                        <Flag className="h-5 w-5" />
                         Advanced conversion details
                      </CardTitle>
                      <p className="mt-1 text-sm text-muted-foreground">
                        Priority, department, category, tags, and theme. All optional — skip it and
                        just drop your files.
                      </p>
                    </div>
                    <ChevronDown
                      className={`mt-1 h-5 w-5 shrink-0 text-muted-foreground transition-transform ${
                        showDetails ? "rotate-180" : ""
                      }`}
                    />
                  </div>
                </CardHeader>
              </CollapsibleTrigger>
              <CollapsibleContent>
            <CardContent>
              <div className="grid gap-4 md:grid-cols-3">
                <div className="space-y-2">
                  <Label htmlFor="priority">Priority Level</Label>
                  <Select value={priority} onValueChange={(v) => setPriority(v as typeof priority)}>
                    <SelectTrigger id="priority" data-testid="select-priority">
                      <SelectValue placeholder="Select priority" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="critical">
                        <span className="flex items-center gap-2">
                          <AlertTriangle className="h-3 w-3 text-destructive" />
                          Critical
                        </span>
                      </SelectItem>
                      <SelectItem value="high">
                        <span className="flex items-center gap-2">
                          <Flag className="h-3 w-3 text-orange-500" />
                          High
                        </span>
                      </SelectItem>
                      <SelectItem value="normal">
                        <span className="flex items-center gap-2">
                          <Flag className="h-3 w-3 text-blue-500" />
                          Normal
                        </span>
                      </SelectItem>
                      <SelectItem value="low">
                        <span className="flex items-center gap-2">
                          <Flag className="h-3 w-3 text-muted-foreground" />
                          Low
                        </span>
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="department">Department</Label>
                  <Input 
                    id="department" 
                    placeholder="e.g., Analytics, Finance" 
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    data-testid="input-department"
                  />
                </div>
                {showSubmittedBy && (
                  <div className="space-y-2">
                    <Label htmlFor="submittedBy">Submitted By</Label>
                    <Input 
                      id="submittedBy" 
                      placeholder="Your name or email" 
                      value={submittedBy}
                      onChange={(e) => setSubmittedBy(e.target.value)}
                      data-testid="input-submitted-by"
                    />
                  </div>
                )}
              </div>
              <div className="grid gap-4 md:grid-cols-2 mt-4">
                <div className="space-y-2">
                  <Label htmlFor="category">Category / Project</Label>
                  <Input 
                    id="category" 
                    placeholder="e.g., Q4 Migration, Revenue Reports" 
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    data-testid="input-category"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="tags">Tags (comma-separated)</Label>
                  <Input 
                    id="tags" 
                    placeholder="e.g., finance, quarterly, critical" 
                    value={tagsInput}
                    onChange={(e) => setTagsInput(e.target.value)}
                    data-testid="input-tags"
                  />
                </div>
              </div>
              <div className="mt-4 flex items-start gap-3 rounded-md border p-3">
                <Palette className="mt-0.5 h-4 w-4 text-primary" />
                <div className="flex-1 space-y-1">
                  <Label htmlFor="use-theme" className="text-sm font-medium">
                    Apply enterprise theme
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Inject the configured Power BI theme into the generated PBIX. Disable
                    for one-off jobs that need the Power BI default.
                  </p>
                </div>
                <Switch
                  id="use-theme"
                  checked={useTheme}
                  onCheckedChange={setUseTheme}
                  data-testid="switch-use-theme"
                />
              </div>
            </CardContent>
              </CollapsibleContent>
            </Collapsible>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-lg">Conversion Process</CardTitle>
            </CardHeader>
            <CardContent>
              {/* Responsive grid, not a single flex row: the card sits in a 2/3
                  column, so four steps abreast only fit on very wide screens.
                  min-w-0 lets each cell shrink and wrap instead of spilling
                  past the card border (#549). */}
              <div
                className="grid grid-cols-1 gap-4 sm:grid-cols-2 2xl:grid-cols-4"
                data-testid="conversion-process-steps"
              >
                {conversionSteps.map((step, index) => (
                  <div
                    key={step.title}
                    className="flex min-w-0 items-start gap-3"
                  >
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                      <step.icon className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <Badge
                          variant="outline"
                          className="text-xs h-5 w-5 shrink-0 p-0 justify-center"
                        >
                          {index + 1}
                        </Badge>
                        <p className="min-w-0 break-words text-sm font-medium">{step.title}</p>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {step.description}
                      </p>
                    </div>
                    {index < conversionSteps.length - 1 && (
                      <ArrowRight className="mt-3 hidden h-4 w-4 shrink-0 text-muted-foreground 2xl:block" />
                    )}
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-lg">Supported File Types</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-start gap-3">
                <Badge className="bg-chart-1/10 text-chart-1 border-chart-1/20 shrink-0">
                  QVD
                </Badge>
                <div>
                  <p className="text-sm font-medium">QlikView Data</p>
                  <p className="text-xs text-muted-foreground">
                    Single table data files with optimized storage
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Badge className="bg-chart-3/10 text-chart-3 border-chart-3/20 shrink-0">
                  QVW
                </Badge>
                <div>
                  <p className="text-sm font-medium">QlikView Document</p>
                  <p className="text-xs text-muted-foreground">
                    Complete QlikView applications with dashboards
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Badge className="bg-chart-4/10 text-chart-4 border-chart-4/20 shrink-0">
                  QVF
                </Badge>
                <div>
                  <p className="text-sm font-medium">Qlik Sense App</p>
                  <p className="text-xs text-muted-foreground">
                    Qlik Sense application files
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-lg">Conversion Guidelines</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-accent mt-0.5 shrink-0" />
                <p className="text-sm text-muted-foreground">
                  Maximum file size: 500 MB per file
                </p>
              </div>
              <div className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-accent mt-0.5 shrink-0" />
                <p className="text-sm text-muted-foreground">
                  Batch upload up to 100 files at once
                </p>
              </div>
              <div className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-accent mt-0.5 shrink-0" />
                <p className="text-sm text-muted-foreground">
                  Complex expressions may require manual review
                </p>
              </div>
              <div className="flex items-start gap-2">
                <CheckCircle2 className="h-4 w-4 text-accent mt-0.5 shrink-0" />
                <p className="text-sm text-muted-foreground">
                  All data is encrypted in transit and at rest
                </p>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
