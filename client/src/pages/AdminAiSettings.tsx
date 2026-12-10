import { useEffect, useState } from "react";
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
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  KeyRound,
  Save,
  Trash2,
  PlugZap,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Eye,
  EyeOff,
  RefreshCw,
  Cloud,
  Info,
} from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

type ProviderName = "openai" | "azure_openai";
type AzureAuthKind = "api-key" | "managed-identity";

interface AiCredentialsStatus {
  configured: boolean;
  provider: ProviderName;
  source: "admin-ui" | "env" | "replit-fallback" | null;
  hasAdminOverride: boolean;
  hasBaseUrl: boolean;
  keyPreview: string | null;
  baseUrl: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
  envKeyPresent: boolean;
  activeBaseUrl: string | null;
  azure: {
    endpoint: string | null;
    deployment: string | null;
    apiVersion: string | null;
    authKind: AzureAuthKind | null;
  } | null;
}

interface TestResult {
  ok: boolean;
  provider?: string | null;
  source?: string;
  baseUrl?: string | null;
  sampleModel?: string | null;
  message: string;
  code?: string;
}

const SOURCE_LABEL: Record<string, { label: string; tone: "default" | "secondary" | "destructive" | "outline" }> = {
  "admin-ui": { label: "Set via Settings UI", tone: "default" },
  env: { label: "Set via env var", tone: "secondary" },
  "replit-fallback": { label: "Replit AI Integrations (dev only)", tone: "outline" },
};

export default function AdminAiSettings() {
  const { toast } = useToast();
  const [provider, setProvider] = useState<ProviderName>("openai");
  // OpenAI fields
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [showKey, setShowKey] = useState(false);
  // Azure fields
  const [azEndpoint, setAzEndpoint] = useState("");
  const [azDeployment, setAzDeployment] = useState("");
  const [azApiVersion, setAzApiVersion] = useState("");
  const [azApiKey, setAzApiKey] = useState("");
  const [azUseMi, setAzUseMi] = useState(false);
  const [showAzKey, setShowAzKey] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);

  const status = useQuery<AiCredentialsStatus>({
    queryKey: ["/api/admin/ai-credentials"],
  });

  // Adopt the active provider as the form's initial choice once status loads.
  useEffect(() => {
    if (status.data?.provider) setProvider(status.data.provider);
  }, [status.data?.provider]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (provider === "openai") {
        return apiRequest("PUT", "/api/admin/ai-credentials", {
          provider: "openai",
          apiKey: apiKey.trim(),
          baseUrl: baseUrl.trim() || undefined,
        });
      }
      return apiRequest("PUT", "/api/admin/ai-credentials", {
        provider: "azure_openai",
        endpoint: azEndpoint.trim(),
        deployment: azDeployment.trim(),
        apiVersion: azApiVersion.trim() || undefined,
        useManagedIdentity: azUseMi,
        apiKey: azUseMi ? undefined : azApiKey.trim() || undefined,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/ai-credentials"] });
      setApiKey("");
      setBaseUrl("");
      setAzApiKey("");
      setTestResult(null);
      toast({
        title: "AI credentials saved",
        description: "The platform is now using the configuration you just stored.",
      });
    },
    onError: async (err: any) => {
      toast({
        variant: "destructive",
        title: "Could not save credentials",
        description: err?.message ?? "Unknown error",
      });
    },
  });

  const clearMutation = useMutation({
    mutationFn: async () => apiRequest("DELETE", "/api/admin/ai-credentials"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/ai-credentials"] });
      setTestResult(null);
      toast({
        title: "AI credentials cleared",
        description:
          "Falling back to env vars (if set), otherwise AI features are disabled.",
      });
    },
    onError: async (err: any) => {
      toast({
        variant: "destructive",
        title: "Could not clear credentials",
        description: err?.message ?? "Unknown error",
      });
    },
  });

  const testMutation = useMutation({
    mutationFn: async (): Promise<TestResult> => {
      const res = await apiRequest("POST", "/api/admin/ai-credentials/test");
      return (await res.json()) as TestResult;
    },
    onSuccess: (result) => {
      setTestResult(result);
      if (result.ok) {
        toast({
          title: "Connection successful",
          description: `${result.provider === "azure_openai" ? "Azure OpenAI" : "OpenAI"} responded${result.sampleModel ? ` (${result.sampleModel})` : ""}.`,
        });
      } else {
        toast({
          variant: "destructive",
          title: "Connection failed",
          description: result.message,
        });
      }
    },
    onError: async (err: any) => {
      const msg = err?.message ?? "Unknown error";
      setTestResult({ ok: false, message: msg });
      toast({ variant: "destructive", title: "Test failed", description: msg });
    },
  });

  if (status.isLoading) {
    return (
      <div className="space-y-6 p-6">
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-48 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const s = status.data;
  const sourceMeta = s?.source ? SOURCE_LABEL[s.source] : null;
  const canSave =
    provider === "openai"
      ? apiKey.trim().length >= 20
      : azEndpoint.trim().length > 0 &&
        azDeployment.trim().length > 0 &&
        (azUseMi || azApiKey.trim().length >= 20);

  return (
    <div className="space-y-6 p-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
          <KeyRound className="h-6 w-6 text-primary" />
          AI Credentials
        </h1>
        <p className="text-muted-foreground mt-1">
          Connect VizShift's AI features to your organization's own OpenAI or Azure
          OpenAI tenant. The platform never bills or sends data through any
          Replit-managed account.
        </p>
      </div>

      {/* AI-is-optional callout */}
      <Alert data-testid="alert-ai-optional">
        <Info className="h-4 w-4" />
        <AlertTitle>AI is optional — the platform works without it</AlertTitle>
        <AlertDescription>
          <p className="mb-2">
            VizShift's full Qlik &rarr; Power BI conversion pipeline (upload,
            parse, DAX translation, Section Access &rarr; RLS, PBIX emission,
            validation, download), batch processing, priority queue, dependency
            graph, audit log, RBAC, SSO, and all reporting work with{" "}
            <strong>zero AI credentials configured</strong>. None of those are
            LLM-backed.
          </p>
          <p className="mb-2">
            When AI is not configured, only these three endpoints return a
            graceful <code className="text-xs bg-muted px-1 rounded">503 AI_NOT_CONFIGURED</code> and
            their UIs show a "configure AI to enable" message:
          </p>
          <ul className="list-disc list-inside text-sm space-y-0.5 ml-2">
            <li>AI Migration Assistant chat (the floating chat button)</li>
            <li>AI file sizing estimator (drag-drop a file onto the floating button)</li>
            <li>AI-generated images (a few dashboard widgets)</li>
          </ul>
          <p className="mt-2 text-sm">
            You can install and run conversions on day 1, then enable AI later
            once compliance and OpenAI / Azure procurement land — credentials
            are read on every request, no restart required. Outbound PHI policy
            (block / redact / allow) is enforced regardless of provider.
          </p>
        </AlertDescription>
      </Alert>

      {/* Status card */}
      <Card data-testid="card-ai-status">
        <CardHeader>
          <div className="flex items-start justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2">
                {s?.configured ? (
                  <>
                    <CheckCircle2 className="h-5 w-5 text-green-600" data-testid="icon-status-ok" />
                    AI is active
                  </>
                ) : (
                  <>
                    <AlertTriangle className="h-5 w-5 text-amber-500" data-testid="icon-status-missing" />
                    AI is disabled
                  </>
                )}
                <Badge variant="outline" data-testid="badge-active-provider">
                  {s?.provider === "azure_openai" ? "Azure OpenAI" : "OpenAI"}
                </Badge>
              </CardTitle>
              <CardDescription>
                {s?.configured
                  ? "AI Assistant chat, Migration Advisor, and Risk Analyzer are usable."
                  : "AI endpoints will return a graceful 503 until credentials are saved."}
              </CardDescription>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => status.refetch()}
              data-testid="button-refresh-status"
            >
              <RefreshCw className="h-4 w-4 mr-1" /> Refresh
            </Button>
          </div>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field label="Source">
            {sourceMeta ? (
              <Badge variant={sourceMeta.tone} data-testid="badge-source">
                {sourceMeta.label}
              </Badge>
            ) : (
              <span className="text-muted-foreground">Not configured</span>
            )}
          </Field>
          <Field label="Active key">
            <code data-testid="text-key-preview" className="font-mono">
              {s?.keyPreview ?? (s?.envKeyPresent ? "(from environment)" : "—")}
            </code>
          </Field>
          {s?.provider === "azure_openai" ? (
            <>
              <Field label="Azure endpoint">
                <span data-testid="text-azure-endpoint" className="break-all">
                  {s.azure?.endpoint ?? "—"}
                </span>
              </Field>
              <Field label="Deployment">
                <span data-testid="text-azure-deployment">
                  {s.azure?.deployment ?? "—"}
                </span>
              </Field>
              <Field label="API version">
                <span data-testid="text-azure-api-version">
                  {s.azure?.apiVersion ?? "—"}
                </span>
              </Field>
              <Field label="Auth">
                <Badge variant="outline" data-testid="badge-azure-auth">
                  {s.azure?.authKind === "managed-identity"
                    ? "Managed identity"
                    : s.azure?.authKind === "api-key"
                      ? "API key"
                      : "—"}
                </Badge>
              </Field>
            </>
          ) : (
            <Field label="Base URL">
              <span data-testid="text-base-url" className="break-all">
                {s?.activeBaseUrl ?? "Default (api.openai.com)"}
              </span>
            </Field>
          )}
          <Field label="Last updated (UI)">
            <span data-testid="text-updated-at">
              {s?.updatedAt
                ? new Date(s.updatedAt).toLocaleString()
                : "Never set via UI"}
            </span>
          </Field>
        </CardContent>
        <CardFooter className="flex flex-wrap gap-2">
          <Button
            onClick={() => testMutation.mutate()}
            disabled={!s?.configured || testMutation.isPending}
            variant="default"
            data-testid="button-test-connection"
          >
            <PlugZap className="h-4 w-4 mr-2" />
            {testMutation.isPending ? "Testing…" : "Test connection"}
          </Button>
          {s?.hasAdminOverride && (
            <Button
              onClick={() => clearMutation.mutate()}
              disabled={clearMutation.isPending}
              variant="outline"
              data-testid="button-clear-credentials"
            >
              <Trash2 className="h-4 w-4 mr-2" />
              {clearMutation.isPending ? "Clearing…" : "Clear stored credentials"}
            </Button>
          )}
        </CardFooter>
      </Card>

      {testResult && (
        <Alert
          variant={testResult.ok ? "default" : "destructive"}
          data-testid="alert-test-result"
        >
          {testResult.ok ? (
            <CheckCircle2 className="h-4 w-4" />
          ) : (
            <AlertTriangle className="h-4 w-4" />
          )}
          <AlertTitle>
            {testResult.ok ? "Live AI ping succeeded" : "Live AI ping failed"}
          </AlertTitle>
          <AlertDescription>{testResult.message}</AlertDescription>
        </Alert>
      )}

      {/* Edit card */}
      <Card data-testid="card-ai-edit">
        <CardHeader>
          <CardTitle>
            {s?.hasAdminOverride ? "Replace stored credentials" : "Add AI credentials"}
          </CardTitle>
          <CardDescription>
            Pick the AI provider and paste secrets from your own tenant.
            Secrets are encrypted with AES-256-GCM (key derived from{" "}
            <code>SESSION_SECRET</code>) before they touch the database.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="ai-provider">Provider</Label>
            <Select
              value={provider}
              onValueChange={(v) => setProvider(v as ProviderName)}
            >
              <SelectTrigger id="ai-provider" data-testid="select-provider">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="openai">OpenAI</SelectItem>
                <SelectItem value="azure_openai">Azure OpenAI</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {provider === "openai" ? (
            <>
              <div className="space-y-2">
                <Label htmlFor="ai-key">OpenAI API key</Label>
                <div className="flex gap-2">
                  <Input
                    id="ai-key"
                    data-testid="input-api-key"
                    type={showKey ? "text" : "password"}
                    placeholder="sk-..."
                    autoComplete="off"
                    spellCheck={false}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    className="font-mono"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    onClick={() => setShowKey((v) => !v)}
                    data-testid="button-toggle-show-key"
                    aria-label={showKey ? "Hide key" : "Show key"}
                  >
                    {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  Minimum 20 characters. Never logged, never sent back to the browser.
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="ai-base-url">
                  Base URL <span className="text-muted-foreground font-normal">(optional)</span>
                </Label>
                <Input
                  id="ai-base-url"
                  data-testid="input-base-url"
                  placeholder="https://api.openai.com/v1"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Only set this for OpenAI-compatible third-party gateways. For
                  Azure OpenAI, switch the provider above instead.
                </p>
              </div>
            </>
          ) : (
            <>
              <Alert>
                <Cloud className="h-4 w-4" />
                <AlertTitle>Azure OpenAI</AlertTitle>
                <AlertDescription>
                  The platform routes chat completions to{" "}
                  <code>{`{endpoint}/openai/deployments/{deployment}`}</code>{" "}
                  with the configured api-version. PHI policies still apply
                  unchanged.
                </AlertDescription>
              </Alert>

              <div className="space-y-2">
                <Label htmlFor="az-endpoint">Endpoint</Label>
                <Input
                  id="az-endpoint"
                  data-testid="input-azure-endpoint"
                  placeholder="https://my-resource.openai.azure.com/"
                  value={azEndpoint}
                  onChange={(e) => setAzEndpoint(e.target.value)}
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="az-deployment">Deployment name</Label>
                  <Input
                    id="az-deployment"
                    data-testid="input-azure-deployment"
                    placeholder="gpt-4o"
                    value={azDeployment}
                    onChange={(e) => setAzDeployment(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="az-api-version">
                    API version{" "}
                    <span className="text-muted-foreground font-normal">(optional)</span>
                  </Label>
                  <Input
                    id="az-api-version"
                    data-testid="input-azure-api-version"
                    placeholder="2024-10-21"
                    value={azApiVersion}
                    onChange={(e) => setAzApiVersion(e.target.value)}
                  />
                </div>
              </div>

              <div className="flex items-center justify-between rounded-md border p-3">
                <div>
                  <Label htmlFor="az-mi" className="text-sm font-medium">
                    Use managed identity
                  </Label>
                  <p className="text-xs text-muted-foreground mt-1">
                    Uses <code>DefaultAzureCredential</code> (workload identity
                    in AKS, managed identity in App Service). Recommended for
                    production — removes the API key from the database entirely.
                  </p>
                </div>
                <Switch
                  id="az-mi"
                  data-testid="switch-azure-mi"
                  checked={azUseMi}
                  onCheckedChange={setAzUseMi}
                />
              </div>

              {!azUseMi && (
                <div className="space-y-2">
                  <Label htmlFor="az-key">Azure API key</Label>
                  <div className="flex gap-2">
                    <Input
                      id="az-key"
                      data-testid="input-azure-api-key"
                      type={showAzKey ? "text" : "password"}
                      placeholder="..."
                      autoComplete="off"
                      spellCheck={false}
                      value={azApiKey}
                      onChange={(e) => setAzApiKey(e.target.value)}
                      className="font-mono"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      onClick={() => setShowAzKey((v) => !v)}
                      data-testid="button-toggle-show-azure-key"
                      aria-label={showAzKey ? "Hide key" : "Show key"}
                    >
                      {showAzKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </CardContent>
        <CardFooter className="flex justify-between">
          <Button
            variant="ghost"
            onClick={() => {
              setApiKey("");
              setBaseUrl("");
              setAzApiKey("");
              setAzEndpoint("");
              setAzDeployment("");
              setAzApiVersion("");
              setAzUseMi(false);
            }}
            data-testid="button-discard"
          >
            Discard
          </Button>
          <Button
            onClick={() => saveMutation.mutate()}
            disabled={!canSave || saveMutation.isPending}
            data-testid="button-save-credentials"
          >
            <Save className="h-4 w-4 mr-2" />
            {saveMutation.isPending ? "Saving…" : "Save credentials"}
          </Button>
        </CardFooter>
      </Card>

      {/* Help */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="h-4 w-4 text-primary" /> How resolution works
          </CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground space-y-3">
          <Separator />
          <ol className="list-decimal pl-5 space-y-1">
            <li>
              <strong>Settings UI choice</strong> (this page) — wins if set.
            </li>
            <li>
              <strong>Env vars</strong> — <code>AI_PROVIDER</code> selects the
              backend; <code>OPENAI_API_KEY</code> or{" "}
              <code>AZURE_OPENAI_*</code> supply the credentials.
            </li>
            <li>
              <strong>Replit AI Integrations</strong> — only honored when{" "}
              <code className="mx-1">NODE_ENV != production</code>. The on-prem
              build refuses this fallback so your data never traverses
              Replit-managed infrastructure.
            </li>
          </ol>
          <p>
            Saving here takes effect immediately — no server restart required, and
            the change is recorded in the audit log.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs uppercase tracking-wide text-muted-foreground mb-1">
        {label}
      </p>
      <div className="text-sm">{children}</div>
    </div>
  );
}
