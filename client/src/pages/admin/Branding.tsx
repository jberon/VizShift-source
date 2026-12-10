import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { Palette, Upload, Trash2, Info, AlertTriangle, CheckCircle2 } from "lucide-react";

interface ThemePreview {
  dataColors: string[];
  background: string | null;
  foreground: string | null;
}

interface ThemeMeta {
  configured: boolean;
  name?: string;
  size?: number;
  updatedAt?: string | null;
  updatedBy?: string | null;
  preview?: ThemePreview;
  error?: string;
}

function ThemePreviewBlock({ preview }: { preview: ThemePreview }) {
  const colors = preview.dataColors.length > 0 ? preview.dataColors : ["#888"];
  const bg = preview.background ?? "#FFFFFF";
  const fg = preview.foreground ?? "#222222";
  // Heights for the sample bar chart, deterministic so the swatch
  // renders identically in screenshots (tests / docs).
  const heights = [0.55, 0.85, 0.4, 0.95, 0.7, 0.6];
  return (
    <div className="space-y-3" data-testid="block-theme-preview">
      <div>
        <div className="mb-1 text-xs font-medium text-muted-foreground">Data colors</div>
        <div className="flex flex-wrap gap-1.5" data-testid="row-swatches">
          {colors.map((c, i) => (
            <div
              key={`${c}-${i}`}
              className="h-7 w-7 rounded border"
              style={{ backgroundColor: c }}
              title={c}
              data-testid={`swatch-color-${i}`}
            />
          ))}
        </div>
      </div>
      <div>
        <div className="mb-1 text-xs font-medium text-muted-foreground">Sample chart</div>
        <div
          className="rounded border p-3"
          style={{ backgroundColor: bg, color: fg }}
          data-testid="sample-chart"
        >
          <div className="mb-2 text-xs font-medium">Quarterly visits</div>
          <div className="flex h-20 items-end gap-1.5">
            {heights.map((h, i) => (
              <div
                key={i}
                className="w-6 rounded-sm"
                style={{ height: `${h * 100}%`, backgroundColor: colors[i % colors.length] }}
                data-testid={`sample-bar-${i}`}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

const THEME_KEY = ["/api/admin/branding/theme"] as const;

function formatBytes(n?: number): string {
  if (n === undefined || n === null) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

export default function BrandingAdmin() {
  const { toast } = useToast();
  const [pasted, setPasted] = useState("");
  const [parseError, setParseError] = useState<string | null>(null);

  const meta = useQuery<ThemeMeta>({ queryKey: THEME_KEY });

  const upload = useMutation({
    mutationFn: async (json: Record<string, unknown>) => {
      const res = await apiRequest("PUT", "/api/admin/branding/theme", json);
      return res.json();
    },
    onSuccess: (data: { name?: string }) => {
      toast({ title: "Theme uploaded", description: `Active theme: ${data?.name ?? "—"}` });
      setPasted("");
      setParseError(null);
      queryClient.invalidateQueries({ queryKey: THEME_KEY });
    },
    onError: (err: Error) => {
      toast({ title: "Upload failed", description: err.message, variant: "destructive" });
    },
  });

  const clear = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("DELETE", "/api/admin/branding/theme");
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Theme cleared", description: "Future conversions will use the Power BI default." });
      queryClient.invalidateQueries({ queryKey: THEME_KEY });
    },
    onError: (err: Error) => {
      toast({ title: "Clear failed", description: err.message, variant: "destructive" });
    },
  });

  const onFileChosen = async (file: File) => {
    setParseError(null);
    try {
      const text = await file.text();
      setPasted(text);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : "Could not read file");
    }
  };

  const onUpload = () => {
    setParseError(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(pasted);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : "Invalid JSON");
      return;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      setParseError("Theme JSON must be an object.");
      return;
    }
    upload.mutate(parsed as Record<string, unknown>);
  };

  return (
    <div className="container mx-auto max-w-4xl space-y-6 p-6" data-testid="page-branding">
      <div className="flex items-center gap-3">
        <Palette className="h-7 w-7 text-primary" />
        <div>
          <h1 className="text-2xl font-bold">Branding theme</h1>
          <p className="text-sm text-muted-foreground">
            Apply your enterprise Power BI theme to every converted dashboard.
          </p>
        </div>
      </div>

      <Alert>
        <Info className="h-4 w-4" />
        <AlertTitle>How it works</AlertTitle>
        <AlertDescription>
          Upload a Power BI theme JSON (the same format Microsoft documents). It is stored
          encrypted and injected into every PBIX the converter emits, unless an analyst opts
          out from the upload form for a specific job. Clear the theme to revert to the
          Power BI default.
        </AlertDescription>
      </Alert>

      <Card data-testid="card-current-theme">
        <CardHeader>
          <CardTitle className="text-lg">Current theme</CardTitle>
          <CardDescription>What ships inside every PBIX right now.</CardDescription>
        </CardHeader>
        <CardContent>
          {meta.isLoading && <div className="text-sm text-muted-foreground">Loading…</div>}
          {meta.isError && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription>Could not load current theme.</AlertDescription>
            </Alert>
          )}
          {meta.data && !meta.data.configured && (
            <div className="text-sm text-muted-foreground" data-testid="text-no-theme">
              No theme configured — converted dashboards use the Power BI default.
              {meta.data.error && (
                <div className="mt-2 text-destructive" data-testid="text-stored-error">
                  {meta.data.error}
                </div>
              )}
            </div>
          )}
          {meta.data?.configured && (
            <div className="space-y-3" data-testid="block-theme-meta">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-green-600" />
                <Badge variant="secondary" data-testid="badge-theme-name">{meta.data.name}</Badge>
                <span className="text-xs text-muted-foreground">
                  {formatBytes(meta.data.size)}
                </span>
              </div>
              <div className="text-xs text-muted-foreground">
                Last updated:{" "}
                <span data-testid="text-updated-at">
                  {meta.data.updatedAt ? new Date(meta.data.updatedAt).toLocaleString() : "—"}
                </span>
                {meta.data.updatedBy && (
                  <>
                    {" by "}
                    <span data-testid="text-updated-by">{meta.data.updatedBy}</span>
                  </>
                )}
              </div>
              {meta.data.preview && <ThemePreviewBlock preview={meta.data.preview} />}
              <Button
                variant="destructive"
                size="sm"
                onClick={() => clear.mutate()}
                disabled={clear.isPending}
                data-testid="button-clear-theme"
              >
                <Trash2 className="mr-2 h-4 w-4" />
                {clear.isPending ? "Clearing…" : "Clear theme"}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <Card data-testid="card-upload-theme">
        <CardHeader>
          <CardTitle className="text-lg">Upload theme</CardTitle>
          <CardDescription>
            Paste theme JSON or select a <code>.json</code> file. The JSON must include a
            non-empty <code>name</code> field; everything else passes through to Power BI.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="theme-file">Theme file</Label>
            <input
              id="theme-file"
              type="file"
              accept="application/json,.json"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void onFileChosen(f);
              }}
              className="block w-full text-sm"
              data-testid="input-theme-file"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="theme-json">Theme JSON</Label>
            <Textarea
              id="theme-json"
              rows={14}
              value={pasted}
              onChange={(e) => {
                setPasted(e.target.value);
                setParseError(null);
              }}
              placeholder='{"name":"Enterprise","dataColors":["#003B71","#5BBF21"], …}'
              className="font-mono text-xs"
              data-testid="input-theme-json"
            />
          </div>
          {parseError && (
            <Alert variant="destructive" data-testid="alert-parse-error">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription>{parseError}</AlertDescription>
            </Alert>
          )}
          <Button
            onClick={onUpload}
            disabled={upload.isPending || pasted.trim().length === 0}
            data-testid="button-upload-theme"
          >
            <Upload className="mr-2 h-4 w-4" />
            {upload.isPending ? "Uploading…" : "Upload theme"}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
