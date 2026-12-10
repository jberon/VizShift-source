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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Save, Activity, AlertTriangle } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

type SamplingDensity = "off" | "low" | "medium" | "high";

interface SettingsStatus {
  samplingDensity: SamplingDensity;
  sampleCount: number;
  xmla: {
    endpoint: string | null;
    datasetId: string | null;
    hasToken: boolean;
  };
  qlikEngine: {
    appId: string | null;
    url: string | null;
    hasToken: boolean;
    envEngineUrlPresent: boolean;
    envTokenPresent: boolean;
  };
  updatedAt: string | null;
  updatedBy: string | null;
}

const DENSITY_LABELS: Record<SamplingDensity, string> = {
  off: "Off — comparator disabled",
  low: "Low — N=200 (~45s/conversion)",
  medium: "Medium — N=1000 (~3min/conversion)",
  high: "High — N=10000 (~25min/conversion)",
};

export default function MeasureFidelityAdmin() {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<SettingsStatus>({
    queryKey: ["/api/admin/measure-fidelity"],
  });

  const [density, setDensity] = useState<SamplingDensity>("off");
  const [endpoint, setEndpoint] = useState("");
  const [datasetId, setDatasetId] = useState("");
  const [token, setToken] = useState("");
  const [tokenChanged, setTokenChanged] = useState(false);
  const [appId, setAppId] = useState("");
  const [qlikUrl, setQlikUrl] = useState("");
  const [qlikToken, setQlikToken] = useState("");
  const [qlikTokenChanged, setQlikTokenChanged] = useState(false);

  useEffect(() => {
    if (!data) return;
    setDensity(data.samplingDensity);
    setEndpoint(data.xmla.endpoint ?? "");
    setDatasetId(data.xmla.datasetId ?? "");
    setAppId(data.qlikEngine.appId ?? "");
    setQlikUrl(data.qlikEngine.url ?? "");
  }, [data]);

  const save = useMutation({
    mutationFn: async () => {
      return apiRequest("PUT", "/api/admin/measure-fidelity", {
        samplingDensity: density,
        xmla: {
          endpoint: endpoint.trim() || null,
          datasetId: datasetId.trim() || null,
          token: tokenChanged ? token : null,
        },
        qlikEngine: {
          appId: appId.trim() || null,
          url: qlikUrl.trim() || null,
          token: qlikTokenChanged ? qlikToken : null,
        },
      });
    },
    onSuccess: () => {
      toast({ title: "Settings saved" });
      setToken("");
      setTokenChanged(false);
      setQlikToken("");
      setQlikTokenChanged(false);
      queryClient.invalidateQueries({ queryKey: ["/api/admin/measure-fidelity"] });
    },
    onError: (e: Error) => {
      toast({ title: "Save failed", description: e.message, variant: "destructive" });
    },
  });

  const ready =
    density !== "off" &&
    !!endpoint.trim() &&
    (data?.xmla.hasToken || tokenChanged);

  return (
    <div className="container max-w-3xl py-8 space-y-6" data-testid="page-measure-fidelity">
      <div>
        <h1 className="text-2xl font-semibold flex items-center gap-2">
          <Activity className="h-6 w-6" /> Measure fidelity comparator
        </h1>
        <p className="text-muted-foreground mt-1">
          Live per-measure comparison between the Qlik baseline (Engine API) and
          the generated Power BI model (XMLA / DAX HTTP gateway). Runs after
          every successful conversion when enabled.
        </p>
      </div>

      {!ready && density !== "off" && (
        <Alert variant="default" data-testid="alert-not-ready">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Not yet enabled</AlertTitle>
          <AlertDescription>
            The comparator only runs when sampling density is set, the XMLA
            endpoint is reachable, and a bearer token has been stored.
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Sampling density</CardTitle>
          <CardDescription>
            Controls how many measure × dimension samples the comparator pulls
            per conversion. <strong>Off</strong> disables the runner entirely.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {isLoading ? (
            <Skeleton className="h-10 w-full" />
          ) : (
            <Select value={density} onValueChange={(v) => setDensity(v as SamplingDensity)}>
              <SelectTrigger data-testid="select-sampling-density">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(DENSITY_LABELS) as SamplingDensity[]).map((k) => (
                  <SelectItem key={k} value={k}>
                    {DENSITY_LABELS[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>XMLA / DAX HTTP gateway</CardTitle>
          <CardDescription>
            Point at a Power BI <code>/v1.0/myorg/groups/{"{groupId}"}/datasets/{"{id}"}/executeQueries</code>{" "}
            endpoint, a Fabric XMLA proxy, or the on-prem sidecar listener.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="endpoint">Endpoint URL</Label>
            <Input
              id="endpoint"
              data-testid="input-xmla-endpoint"
              value={endpoint}
              onChange={(e) => setEndpoint(e.target.value)}
              placeholder="https://api.powerbi.com/v1.0/myorg/.../executeQueries"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="datasetId">Dataset / model ID (optional)</Label>
            <Input
              id="datasetId"
              data-testid="input-xmla-dataset"
              value={datasetId}
              onChange={(e) => setDatasetId(e.target.value)}
              placeholder="GUID forwarded as `datasetId` in the request body"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="token">
              Bearer token{" "}
              {data?.xmla.hasToken && !tokenChanged && (
                <Badge variant="secondary" className="ml-2">stored</Badge>
              )}
            </Label>
            <Input
              id="token"
              data-testid="input-xmla-token"
              type="password"
              value={token}
              onChange={(e) => {
                setToken(e.target.value);
                setTokenChanged(true);
              }}
              placeholder={data?.xmla.hasToken ? "•••••• (leave blank to keep current)" : "paste bearer token"}
            />
            {tokenChanged && token === "" && (
              <p className="text-sm text-amber-600">
                Saving with an empty value will clear the stored token.
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Qlik Engine connection</CardTitle>
          <CardDescription>
            Per-org override for the Qlik Sense Engine API endpoint and bearer
            token. When left blank the runner falls back to the{" "}
            <code>QLIK_BASELINE_BASE_URL</code> /{" "}
            <code>QLIK_BASELINE_TOKEN</code> env vars.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="qlikUrl">
              Engine URL{" "}
              {!qlikUrl.trim() && data?.qlikEngine.envEngineUrlPresent && (
                <Badge variant="secondary" className="ml-2">env fallback</Badge>
              )}
            </Label>
            <Input
              id="qlikUrl"
              data-testid="input-qlik-url"
              value={qlikUrl}
              onChange={(e) => setQlikUrl(e.target.value)}
              placeholder="wss://qlik.your-org.local (or https://; will be rewritten)"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="qlikToken">
              Bearer token{" "}
              {data?.qlikEngine.hasToken && !qlikTokenChanged && (
                <Badge variant="secondary" className="ml-2">stored</Badge>
              )}
              {!data?.qlikEngine.hasToken &&
                !qlikTokenChanged &&
                data?.qlikEngine.envTokenPresent && (
                  <Badge variant="secondary" className="ml-2">env fallback</Badge>
                )}
            </Label>
            <Input
              id="qlikToken"
              data-testid="input-qlik-token"
              type="password"
              value={qlikToken}
              onChange={(e) => {
                setQlikToken(e.target.value);
                setQlikTokenChanged(true);
              }}
              placeholder={
                data?.qlikEngine.hasToken
                  ? "•••••• (leave blank to keep current)"
                  : "paste bearer token"
              }
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="appId">Fallback app ID (optional)</Label>
            <Input
              id="appId"
              data-testid="input-qlik-appid"
              value={appId}
              onChange={(e) => setAppId(e.target.value)}
              placeholder="Used when a job has no qlikAppId of its own"
            />
          </div>
        </CardContent>
      </Card>

      <CardFooter className="px-0">
        <Button
          onClick={() => save.mutate()}
          disabled={save.isPending}
          data-testid="button-save-measure-fidelity"
        >
          <Save className="h-4 w-4 mr-2" />
          {save.isPending ? "Saving…" : "Save settings"}
        </Button>
      </CardFooter>

      {data?.updatedAt && (
        <p className="text-sm text-muted-foreground">
          Last updated {new Date(data.updatedAt).toLocaleString()}
          {data.updatedBy ? ` by ${data.updatedBy}` : ""}.
        </p>
      )}
    </div>
  );
}
