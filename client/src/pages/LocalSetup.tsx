import { useState, useEffect, useMemo } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Separator } from "@/components/ui/separator";
import { useToast } from "@/hooks/use-toast";
import { GatePasswordDialog, useGateStatus } from "@/components/GatePasswordDialog";
import { WindowsPackageSecurity } from "@/components/WindowsPackageSecurity";
import { useQuery } from "@tanstack/react-query";
import { useDesktopStatus } from "@/hooks/useDesktopStatus";
import { useIsAdmin } from "@/hooks/use-is-admin";
import { type WindowsDownloadInfo } from "@shared/windowsRelease";
import {
  Download,
  Copy,
  Check,
  Cpu,
  HardDrive,
  MemoryStick,
  Monitor,
  ShieldCheck,
  Terminal,
  Database,
  Package,
  AlertTriangle,
  CheckCircle2,
  Building2,
  HelpCircle,
  ExternalLink,
  Zap,
  Activity,
  XCircle,
  Loader2,
  Lock,
} from "lucide-react";

interface CodeBlockProps {
  code: string;
  label?: string;
  testId: string;
}

function CodeBlock({ code, label, testId }: CodeBlockProps) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      toast({ title: "Copied", description: label ?? "Command copied to clipboard" });
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast({ title: "Copy failed", description: "Please copy manually", variant: "destructive" });
    }
  };

  return (
    <div className="relative group" data-testid={`codeblock-${testId}`}>
      <pre className="bg-muted/50 border rounded-md px-4 py-3 pr-12 text-sm font-mono overflow-x-auto whitespace-pre">
        <code>{code}</code>
      </pre>
      <Button
        variant="ghost"
        size="icon"
        className="absolute top-2 right-2 h-7 w-7 opacity-60 hover:opacity-100"
        onClick={handleCopy}
        data-testid={`button-copy-${testId}`}
      >
        {copied ? <Check className="h-3.5 w-3.5 text-green-500" /> : <Copy className="h-3.5 w-3.5" />}
      </Button>
    </div>
  );
}

interface RequirementProps {
  icon: React.ElementType;
  label: string;
  required: string;
  yourSpec: string;
  ok: boolean;
}

function Requirement({ icon: Icon, label, required, yourSpec, ok }: RequirementProps) {
  return (
    <div className="flex items-center gap-3 p-3 border rounded-md" data-testid={`requirement-${label.toLowerCase().replace(/\s+/g, "-")}`}>
      <div className={`h-9 w-9 rounded-md flex items-center justify-center ${ok ? "bg-green-500/10" : "bg-amber-500/10"}`}>
        <Icon className={`h-5 w-5 ${ok ? "text-green-600" : "text-amber-600"}`} />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <p className="text-sm font-medium">{label}</p>
          {ok ? (
            <Badge variant="outline" className="text-green-600 border-green-200 bg-green-500/5 text-xs">
              <CheckCircle2 className="h-3 w-3 mr-1" />
              OK
            </Badge>
          ) : (
            <Badge variant="outline" className="text-amber-600 border-amber-200 bg-amber-500/5 text-xs">
              <AlertTriangle className="h-3 w-3 mr-1" />
              Check
            </Badge>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          Required: {required} • Enterprise standard: {yourSpec}
        </p>
      </div>
    </div>
  );
}

type HealthState =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "ok"; data: { app: string; version: string; node: string; uptime: number; timestamp: string } }
  | { status: "error"; message: string };

function HealthCheckCard() {
  const [state, setState] = useState<HealthState>({ status: "idle" });

  const runCheck = async () => {
    setState({ status: "checking" });
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      const res = await fetch("http://localhost:5000/api/health", {
        signal: ctrl.signal,
        cache: "no-store",
      });
      clearTimeout(timer);
      if (!res.ok) {
        setState({ status: "error", message: `Server responded with HTTP ${res.status}` });
        return;
      }
      const data = await res.json();
      setState({ status: "ok", data });
    } catch (err) {
      const msg = err instanceof DOMException && err.name === "AbortError"
        ? "Request timed out — is the server running?"
        : "Couldn't reach http://localhost:5000. Make sure VizShift.exe (Windows desktop) or npm run dev (source install) is running.";
      setState({ status: "error", message: msg });
    }
  };

  return (
    <Card data-testid="card-health-check">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Activity className="h-5 w-5" />
          Verify your install
        </CardTitle>
        <CardDescription>
           Once your local app is running, click below to confirm the local server. The check runs from your browser against{" "}
          <code className="bg-muted px-1 rounded">http://localhost:5000/api/health</code>.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Button onClick={runCheck} disabled={state.status === "checking"} data-testid="button-health-check">
          {state.status === "checking" ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Checking…
            </>
          ) : (
            <>
              <Activity className="mr-2 h-4 w-4" />
              Test my local install
            </>
          )}
        </Button>

        {state.status === "ok" && (
          <Alert className="border-green-200 bg-green-500/5" data-testid="health-result-ok">
            <CheckCircle2 className="h-4 w-4 text-green-600" />
            <AlertTitle>Your local VizShift is running</AlertTitle>
            <AlertDescription>
              <div className="text-xs grid gap-0.5 mt-1">
                <span><strong>App:</strong> {state.data.app} v{state.data.version}</span>
                <span><strong>Node:</strong> {state.data.node}</span>
                <span><strong>Uptime:</strong> {Math.round(state.data.uptime)}s</span>
                <span><strong>Server time:</strong> {new Date(state.data.timestamp).toLocaleString()}</span>
              </div>
              <Button asChild variant="ghost" size="sm" className="px-0 mt-2 h-auto text-blue-600 hover:text-blue-700" data-testid="link-open-localhost">
                <a href="http://localhost:5000" target="_blank" rel="noopener noreferrer">
                  Open VizShift →
                </a>
              </Button>
            </AlertDescription>
          </Alert>
        )}

        {state.status === "error" && (
          <Alert className="border-red-200 bg-red-500/5" data-testid="health-result-error">
            <XCircle className="h-4 w-4 text-red-600" />
            <AlertTitle>Couldn&apos;t reach localhost:5000</AlertTitle>
            <AlertDescription>{state.message}</AlertDescription>
          </Alert>
        )}
      </CardContent>
    </Card>
  );
}

function detectOS(): "windows" | "mac" | "linux" | "other" {
  if (typeof navigator === "undefined") return "other";
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes("win")) return "windows";
  if (ua.includes("mac")) return "mac";
  if (ua.includes("linux")) return "linux";
  return "other";
}

export default function LocalSetup() {
  const isAdmin = useIsAdmin();
  const detectedOS = useMemo(detectOS, []);
  const [showOsWarning, setShowOsWarning] = useState(false);
  const [gateOpen, setGateOpen] = useState(false);
  const [downloadIntent, setDownloadIntent] = useState<"windows" | "source" | null>(null);
  const { data: gateStatus, isLoading: gateLoading } = useGateStatus();
  // A successful desktop-status response is the authoritative packaged-app
  // boundary. A 404 is deliberately null, so hosted/source installs keep the
  // Developer / IT ZIP affordance unchanged.
  const { data: desktop } = useDesktopStatus(true);
  const { data: windowsDownload, isFetching: windowsDownloadLoading, isError: windowsDownloadError, error: windowsDownloadFetchError } = useQuery<WindowsDownloadInfo>({
    queryKey: ["/api/download/windows-info"],
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
    refetchInterval: 60_000,
    refetchIntervalInBackground: true,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/download/windows-info", { credentials: "include", cache: "no-store", signal });
      if (!response.ok) throw new Error(`Windows download information unavailable (HTTP ${response.status})`);
      return response.json() as Promise<WindowsDownloadInfo>;
    },
  });
  const windowsAvailable = Boolean(windowsDownload?.available && !windowsDownloadLoading && !windowsDownloadError);

  useEffect(() => {
    if (detectedOS !== "windows" && detectedOS !== "other") setShowOsWarning(true);
  }, [detectedOS]);

  // Both ZIP endpoints remain protected server-side. The dialog is only shown
  // after a click, and its successful unlock resumes the selected download.
  function startDownload(intent: "windows" | "source") {
    if (intent === "windows" && !windowsAvailable) return;
    window.location.assign(intent === "windows" ? "/api/download/windows" : "/api/download/source");
  }

  function handleDownloadClick(intent: "windows" | "source") {
    if (intent === "windows" && !windowsAvailable) return;
    if (gateStatus?.unlocked) {
      startDownload(intent);
    } else {
      setDownloadIntent(intent);
      setGateOpen(true);
    }
  }

  function handleGateOpenChange(open: boolean) {
    setGateOpen(open);
    if (!open) setDownloadIntent(null);
  }

  function handleUnlocked() {
    if (downloadIntent) startDownload(downloadIntent);
  }

  const manualSteps = `# 1. Open PowerShell in the unzipped project folder
cd C:\\vizshift

# 2. Run the setup script -- press Enter for the zero-config local install
#    (type 'sql' instead for an enterprise/shared install: it then prompts
#    for SQL Server details, writes .env, and applies migrations)
.\\setup.ps1

# 3. Start the app (also created as 'Start VizShift.cmd' for double-click launch)
npm run dev`;

  const proxyConfig = `# If npm install fails behind your corporate proxy
npm config set proxy http://proxy.your-company.example:8080
npm config set https-proxy http://proxy.your-company.example:8080
npm config set strict-ssl false

# To clear later (when off-network)
npm config delete proxy
npm config delete https-proxy`;

  return (
    <div className="space-y-6 max-w-5xl mx-auto p-6" data-testid="page-local-setup">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <div className="flex items-center gap-3 mb-2">
            <div className="h-12 w-12 rounded-lg bg-blue-500/10 flex items-center justify-center">
              <Download className="h-6 w-6 text-blue-600" />
            </div>
            <div>
              <h1 className="text-3xl font-bold tracking-tight" data-testid="text-page-title">
                Run VizShift Locally
              </h1>
               <p className="text-muted-foreground">Convert on this Windows computer — no IT setup project.</p>
            </div>
          </div>
          <div className="flex items-center gap-2 text-sm text-muted-foreground mt-3">
            <Building2 className="h-4 w-4" />
            <span>Standard enterprise-issued laptop (Windows 11 Enterprise) supported out of the box</span>
          </div>
        </div>
         <Button size="lg" onClick={() => handleDownloadClick("windows")} disabled={!windowsAvailable} data-testid="button-download-windows">
           <Download className="mr-2 h-5 w-5" />
            {windowsDownloadLoading ? "Checking Windows download…" : windowsAvailable ? "Download for Windows" : "Windows download unavailable"}
        </Button>
      </div>

      {showOsWarning && (
        <Alert className="border-amber-200 bg-amber-500/5" data-testid="alert-os-warning">
          <AlertTriangle className="h-4 w-4 text-amber-600" />
          <AlertTitle>You&apos;re viewing this on {detectedOS === "mac" ? "macOS" : "Linux"}</AlertTitle>
          <AlertDescription>
            The Windows desktop package runs on Windows only. On macOS or Linux, use the Developer / IT source ZIP
            and follow the source-based install instructions for your OS.
          </AlertDescription>
        </Alert>
      )}

       <Alert className="border-blue-200 bg-blue-500/5">
        <ShieldCheck className="h-4 w-4 text-blue-600" />
        <AlertTitle>Self-hosted &amp; HIPAA-friendly</AlertTitle>
        <AlertDescription>
           Your desktop workspace is local by default. Optional AI and connector features can send data externally when configured.
           {windowsDownload?.fileName && !windowsDownload.signed && " This Windows package is unsigned; use it only under your organization’s software policy."}
           {!windowsDownload?.available && windowsDownload?.unavailableReason === "security" && " The Windows download is withheld until its package security check is fresh and clean."}
           {!windowsDownload?.available && windowsDownload?.unavailableReason === "unverified" && " The Windows package has not been verified on Windows."}
           {!windowsDownload?.available && windowsDownload?.unavailableReason === "not_built" && " No Windows package has been built yet."}
           {!windowsDownload?.available && windowsDownload?.unavailableReason === "invalid" && " The Windows package inventory is invalid."}
        </AlertDescription>
      </Alert>

      {windowsDownloadError && (
        <Alert variant="destructive" data-testid="alert-windows-download-error">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Windows download status could not be checked</AlertTitle>
          <AlertDescription>{windowsDownloadFetchError instanceof Error ? windowsDownloadFetchError.message : "Please try again later."}</AlertDescription>
        </Alert>
      )}
      <WindowsPackageSecurity info={windowsDownloadLoading || windowsDownloadError ? undefined : windowsDownload} isAdmin={isAdmin} />

      <Card className="border-cyan-200 bg-gradient-to-br from-cyan-500/5 to-blue-500/5" data-testid="card-quick-start">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Zap className="h-5 w-5 text-cyan-600" />
            Three steps to a running install
          </CardTitle>
          <CardDescription>
             The Windows package includes its runtime. No separate Node.js install or database server is needed for the desktop path.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <ol className="text-sm space-y-2 list-decimal list-inside">
            <li>
                Download the Windows ZIP above and extract it to an organization-approved location.
            </li>
            <li>
               Open the extracted folder. The package includes <code className="bg-muted px-1 rounded">VizShift.exe</code> and
               its bundled runtime; do not run the source setup scripts for this desktop ZIP.
            </li>
            <li>
               Double-click <code className="bg-muted px-1 rounded">VizShift.exe</code> to start the desktop app.
            </li>
          </ol>
          <p className="text-xs text-muted-foreground">
             No PowerShell, npm, Node.js installer, or database server is required for the Windows desktop package.
          </p>
        </CardContent>
      </Card>

       <Card data-testid="card-source-download">
         <CardHeader>
           <CardTitle className="text-lg">Developer / IT source download</CardTitle>
           <CardDescription>For source-based installs, including macOS and Linux. This is not the one-click desktop path.</CardDescription>
         </CardHeader>
         <CardContent className="flex flex-wrap items-center gap-3">
            <Button variant="outline" onClick={() => handleDownloadClick("source")} disabled={Boolean(desktop)} data-testid="button-download-source">
             {gateStatus?.unlocked ? <Download className="mr-2 h-4 w-4" /> : <Lock className="mr-2 h-4 w-4" />}
             {gateStatus?.unlocked ? "Download source (.zip)" : "Enter password for source"}
           </Button>
           {desktop && (
             <p className="text-sm text-muted-foreground" data-testid="text-packaged-source-unavailable">
               Get the Developer / IT source ZIP from the original download site.
             </p>
           )}
         </CardContent>
       </Card>

      <Card data-testid="card-system-requirements">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Monitor className="h-5 w-5" />
            System Requirements
          </CardTitle>
          <CardDescription>
            A standard enterprise-issued laptop (12th Gen i5+, 16 GB RAM, Windows 11 Enterprise) meets every requirement.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-2">
          <Requirement icon={Cpu} label="Processor" required="Dual-core 2.0+ GHz" yourSpec="i5-1245U (10 cores)" ok />
          <Requirement icon={MemoryStick} label="RAM" required="8 GB" yourSpec="16 GB" ok />
          <Requirement icon={HardDrive} label="Free disk space" required="3 GB" yourSpec="65 GB free of 238 GB" ok />
          <Requirement icon={Monitor} label="Operating system" required="Windows 10 / 11" yourSpec="Windows 11 Enterprise 23H2" ok />
        </CardContent>
      </Card>

      <Card data-testid="card-prereq-install">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Package className="h-5 w-5" />
             Developer / IT source prerequisites (one-time)
          </CardTitle>
          <CardDescription>
             For source-based installs (including macOS and Linux), install Node.js 20+. The Windows desktop ZIP already
             includes its runtime. SQL Server matters only for enterprise/shared (multi-user) source installs.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="border rounded-md p-4 space-y-2" data-testid="prereq-node">
              <div className="flex items-center gap-2">
                <div className="h-8 w-8 rounded bg-green-500/10 flex items-center justify-center">
                  <Terminal className="h-4 w-4 text-green-600" />
                </div>
                <div>
                  <p className="font-semibold text-sm">Node.js 20 LTS</p>
                   <p className="text-xs text-muted-foreground">For source installs only; bundled in the Windows desktop ZIP</p>
                </div>
              </div>
              <Button variant="outline" size="sm" asChild className="w-full" data-testid="link-download-node">
                <a href="https://nodejs.org/dist/v20.18.0/node-v20.18.0-x64.msi" target="_blank" rel="noopener noreferrer">
                  Download installer
                  <ExternalLink className="ml-1.5 h-3 w-3" />
                </a>
              </Button>
            </div>
            <div className="border rounded-md p-4 space-y-2" data-testid="prereq-mssql">
              <div className="flex items-center gap-2">
                <div className="h-8 w-8 rounded bg-blue-500/10 flex items-center justify-center">
                  <Database className="h-4 w-4 text-blue-600" />
                </div>
                <div>
                  <p className="font-semibold text-sm">SQL Server 2016+ <span className="font-normal text-muted-foreground">(enterprise installs only)</span></p>
                  <p className="text-xs text-muted-foreground">Only for shared/multi-user installs — local installs skip this entirely</p>
                </div>
              </div>
              <Button variant="outline" size="sm" asChild className="w-full" data-testid="link-download-mssql">
                <a href="https://www.microsoft.com/sql-server/sql-server-downloads" target="_blank" rel="noopener noreferrer">
                  Download installer
                  <ExternalLink className="ml-1.5 h-3 w-3" />
                </a>
              </Button>
            </div>
          </div>

          <Alert>
            <HelpCircle className="h-4 w-4" />
            <AlertTitle>Tips for the installers</AlertTitle>
            <AlertDescription className="space-y-1">
              <p>• <strong>Node.js:</strong> accept defaults. Tick &ldquo;Add to PATH&rdquo;.</p>
              <p>• <strong>SQL Server Express (enterprise only):</strong> accept the &ldquo;Basic&rdquo; install. Note the instance name (default <code className="bg-muted px-1 rounded">SQLEXPRESS</code>) and pick a SQL login password — the setup script asks for both. No sqlcmd or SSMS needed: database creation and migrations run through the setup script.</p>
              <p>• If your account is not admin, request the installs through your IT Self-Service portal.</p>
            </AlertDescription>
          </Alert>
        </CardContent>
      </Card>

      <HealthCheckCard />

      <Card data-testid="card-manual-fallback">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Terminal className="h-5 w-5" />
             Developer / IT manual source path
          </CardTitle>
          <CardDescription>
             These PowerShell commands are for a Windows source install, not the desktop ZIP. For macOS/Linux source
             setup, use the source package&apos;s platform-specific instructions.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <CodeBlock code={manualSteps} testId="manual-steps" label="Manual install commands" />
        </CardContent>
      </Card>

      <Card data-testid="card-troubleshooting">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5" />
            Troubleshooting
          </CardTitle>
           <CardDescription>Source-install troubleshooting; npm, proxy, Node, and SQL Server steps do not apply to the Windows desktop ZIP.</CardDescription>
        </CardHeader>
        <CardContent>
          <Tabs defaultValue="proxy">
            <TabsList className="grid w-full grid-cols-4">
              <TabsTrigger value="proxy" data-testid="tab-proxy">Corporate Proxy</TabsTrigger>
              <TabsTrigger value="firewall" data-testid="tab-firewall">Firewall</TabsTrigger>
              <TabsTrigger value="port" data-testid="tab-port">Port 5000 in use</TabsTrigger>
              <TabsTrigger value="db" data-testid="tab-db">SQL Server connection</TabsTrigger>
            </TabsList>
            <TabsContent value="proxy" className="space-y-3 pt-4">
              <p className="text-sm text-muted-foreground">
                If <code className="bg-muted px-1 rounded">npm install</code> fails with{" "}
                <code className="bg-muted px-1 rounded">ETIMEDOUT</code> or{" "}
                <code className="bg-muted px-1 rounded">unable to verify the first certificate</code>, you&apos;re behind the corporate proxy.
              </p>
              <CodeBlock code={proxyConfig} testId="proxy-config" label="Proxy config" />
              <p className="text-xs text-muted-foreground">
                Confirm the exact proxy URL with the IT helpdesk if the default doesn&apos;t work.
              </p>
            </TabsContent>
            <TabsContent value="firewall" className="space-y-3 pt-4">
              <p className="text-sm text-muted-foreground">
                 For source installs, Windows Defender Firewall may prompt to allow Node on first run. Click <strong>Allow access</strong> for
                 Private networks. The local source app listens on localhost.
              </p>
            </TabsContent>
            <TabsContent value="port" className="space-y-3 pt-4">
              <p className="text-sm text-muted-foreground">
                If you see <code className="bg-muted px-1 rounded">EADDRINUSE :5000</code>, another app is using port 5000.
                Find and kill it from PowerShell:
              </p>
              <CodeBlock
                code={`# Find the process holding port 5000
netstat -ano | findstr :5000

# Kill it (replace <PID> with the number from the last column)
taskkill /PID <PID> /F`}
                testId="port-kill"
                label="Kill process on port 5000"
              />
            </TabsContent>
            <TabsContent value="db" className="space-y-3 pt-4">
              <p className="text-sm text-muted-foreground">
                Test the SQL Server connection independently from the app:
              </p>
              <CodeBlock
                code={`sqlcmd -S localhost\\SQLEXPRESS -U YOUR_LOGIN -P YOUR_PASSWORD -d vizshift -C -Q "SELECT 1;"`}
                testId="sqlcmd-test"
                label="Test SQL Server connection"
              />
              <p className="text-xs text-muted-foreground">
                Expected output: a single row with the value <code className="bg-muted px-1 rounded">1</code>.
                The connection string format ends up in <code className="bg-muted px-1 rounded">.env</code> as{" "}
                <code className="bg-muted px-1 rounded">MSSQL_CONNECTION_STRING</code> — both ADO-style
                (<code className="bg-muted px-1 rounded">Server=...;Database=...;User Id=...;Password=...</code>) and
                URL-style (<code className="bg-muted px-1 rounded">sqlserver://user:pass@host:1433/dbname</code>) are accepted.
              </p>
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>

      <Separator />

      <Card data-testid="card-support">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <HelpCircle className="h-5 w-5" />
            Need help?
          </CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground space-y-2">
          <p>• Reach out to <strong>Josh Beron</strong> (project lead) for VizShift-specific issues.</p>
           <p>• For proxy / firewall / installer permissions on source installs, use your IT Self-Service portal.</p>
           <p>• For source installs, consult the source ZIP&apos;s <code className="bg-muted px-1 rounded">LOCAL_SETUP.md</code> for offline instructions.</p>
        </CardContent>
      </Card>

      <GatePasswordDialog
        open={gateOpen}
        onOpenChange={handleGateOpenChange}
        onUnlocked={handleUnlocked}
        title="Password Required to Download"
        description={`The VizShift ${downloadIntent === "windows" ? "Windows desktop" : "source"} download is password-protected. Enter the shared password to start the download.`}
      />
    </div>
  );
}
