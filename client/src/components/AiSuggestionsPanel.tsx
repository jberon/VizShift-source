/**
 * Task #55 — "AI suggestions" tab on the conversion report dialog.
 *
 * Lists the AI-proposed DAX rows the worker (or an analyst-triggered
 * generate call) persisted under `ai_dax_suggestions` for the current
 * job. Each row has the original Qlik expression, the proposed DAX,
 * confidence, model reasoning, and Accept / Reject buttons.
 *
 * Status semantics:
 *   - `proposed` — actionable; renders Accept/Reject buttons.
 *   - `accepted` — locked, renders the green badge + decided_by stamp.
 *   - `rejected` — locked, renders the muted badge.
 *
 * 503 (`AI_NOT_CONFIGURED`) renders the "configure OPENAI_API_KEY"
 * Alert in the empty-state path so the analyst gets a clear next step
 * instead of a generic "no data" message.
 */
import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  CheckCircle2,
  XCircle,
  Sparkles,
  Loader2,
  AlertTriangle,
} from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import type { AiDaxSuggestion } from "@shared/schema";

interface AiSuggestionsResponse {
  suggestions: AiDaxSuggestion[];
  aiConfigured: boolean;
}

const CONFIDENCE_VARIANT: Record<string, "default" | "secondary" | "outline"> = {
  high: "default",
  medium: "secondary",
  low: "outline",
};

function StatusBadge({ status }: { status: AiDaxSuggestion["status"] }) {
  if (status === "accepted") {
    return (
      <Badge className="bg-green-600 text-white hover:bg-green-600" data-testid={`badge-status-accepted`}>
        <CheckCircle2 className="mr-1 h-3 w-3" />
        Accepted
      </Badge>
    );
  }
  if (status === "rejected") {
    return (
      <Badge variant="outline" className="text-muted-foreground" data-testid={`badge-status-rejected`}>
        <XCircle className="mr-1 h-3 w-3" />
        Rejected
      </Badge>
    );
  }
  return (
    <Badge variant="secondary" data-testid={`badge-status-proposed`}>
      <Sparkles className="mr-1 h-3 w-3" />
      Proposed
    </Badge>
  );
}

interface AiSuggestionsPanelProps {
  jobId: string;
}

export function AiSuggestionsPanel({ jobId }: AiSuggestionsPanelProps) {
  const { toast } = useToast();
  const [decidingId, setDecidingId] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery<AiSuggestionsResponse>({
    queryKey: ["/api/jobs", jobId, "ai-suggestions"],
  });

  const generateMutation = useMutation({
    mutationFn: async () => {
      const r = await apiRequest(
        "POST",
        `/api/jobs/${jobId}/ai-suggestions/generate`,
      );
      return r.json();
    },
    onSuccess: (result: { proposed: number; reason?: string }) => {
      queryClient.invalidateQueries({
        queryKey: ["/api/jobs", jobId, "ai-suggestions"],
      });
      // Refresh the job list / conversion-report dialog so the
      // Expressions tab reflects any new suggestions immediately.
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      if (result.reason === "no_flagged") {
        toast({
          title: "Nothing to suggest",
          description: "All expressions translated cleanly — no AI fixer needed.",
        });
      } else {
        toast({
          title: "AI fixer complete",
          description: `${result.proposed} new suggestion(s) added.`,
        });
      }
    },
    onError: (err: Error) => {
      toast({
        title: "AI fixer failed",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const decideMutation = useMutation({
    mutationFn: async (args: { id: string; status: "accepted" | "rejected" }) => {
      const r = await apiRequest(
        "POST",
        `/api/ai-suggestions/${args.id}/${args.status === "accepted" ? "accept" : "reject"}`,
      );
      return r.json();
    },
    onMutate: (args) => {
      setDecidingId(args.id);
    },
    onSettled: () => {
      setDecidingId(null);
    },
    onSuccess: (_d, args) => {
      queryClient.invalidateQueries({
        queryKey: ["/api/jobs", jobId, "ai-suggestions"],
      });
      // Accepted suggestions patch `expressions` + `conversionReport`
      // server-side; invalidate both so the analyst sees the updated
      // fidelity tile and Expressions table without a manual reload.
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      queryClient.invalidateQueries({
        queryKey: ["/api/jobs", jobId, "expressions"],
      });
      toast({
        title: args.status === "accepted" ? "Suggestion accepted" : "Suggestion rejected",
      });
    },
    onError: (err: Error) => {
      toast({ title: "Action failed", description: err.message, variant: "destructive" });
    },
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-8 text-muted-foreground" data-testid="ai-suggestions-loading">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        Loading AI suggestions…
      </div>
    );
  }

  if (error || !data) {
    return (
      <Alert variant="destructive" data-testid="ai-suggestions-error">
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>Could not load AI suggestions</AlertTitle>
        <AlertDescription>{(error as Error)?.message || "Unknown error"}</AlertDescription>
      </Alert>
    );
  }

  // When AI is unconfigured AND no prior suggestions exist, the panel
  // is purely informational. If suggestions DO exist (e.g. the key was
  // rotated/removed after a fixer run), keep showing them so analysts
  // can still accept/reject — only the "Generate suggestions" button
  // is gated. (Round-2 review comment.)
  if (!data.aiConfigured && data.suggestions.length === 0) {
    return (
      <Alert data-testid="ai-not-configured">
        <Sparkles className="h-4 w-4" />
        <AlertTitle>AI Assistant is not configured</AlertTitle>
        <AlertDescription>
          Set <code>OPENAI_API_KEY</code> on the server to enable AI-suggested
          DAX for flagged expressions. Suggestions are generated on the
          customer's OpenAI tenant — never on a Replit-managed account.
        </AlertDescription>
      </Alert>
    );
  }

  const proposed = data.suggestions.filter((s) => s.status === "proposed");
  const decided = data.suggestions.filter((s) => s.status !== "proposed");

  return (
    <div className="space-y-4" data-testid="ai-suggestions-panel">
      {!data.aiConfigured && (
        <Alert data-testid="ai-not-configured-banner">
          <Sparkles className="h-4 w-4" />
          <AlertTitle>AI generation is currently disabled</AlertTitle>
          <AlertDescription>
            <code>OPENAI_API_KEY</code> is not set on the server. You can still
            review and decide on suggestions previously generated, but new
            suggestions cannot be requested until the key is restored.
          </AlertDescription>
        </Alert>
      )}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-medium">AI-proposed DAX</h3>
          <p className="text-xs text-muted-foreground">
            {data.suggestions.length} total · {proposed.length} awaiting review
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => generateMutation.mutate()}
          disabled={generateMutation.isPending || !data.aiConfigured}
          data-testid="button-generate-ai"
        >
          {generateMutation.isPending ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Sparkles className="mr-2 h-4 w-4" />
          )}
          Generate suggestions
        </Button>
      </div>

      {data.suggestions.length === 0 && (
        <Alert data-testid="ai-suggestions-empty">
          <Sparkles className="h-4 w-4" />
          <AlertTitle>No AI suggestions yet</AlertTitle>
          <AlertDescription>
            The worker proposes DAX automatically when a conversion produces
            flagged expressions. Click <strong>Generate suggestions</strong> to
            run the fixer manually for this job.
          </AlertDescription>
        </Alert>
      )}

      {proposed.map((s) => (
        <Card key={s.id} data-testid={`card-suggestion-${s.id}`}>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center justify-between text-sm">
              <span data-testid={`text-expression-${s.id}`}>{s.expressionName}</span>
              <div className="flex items-center gap-2">
                <Badge variant={CONFIDENCE_VARIANT[s.confidence]} data-testid={`badge-confidence-${s.id}`}>
                  {s.confidence}
                </Badge>
                <StatusBadge status={s.status} />
              </div>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div>
              <div className="text-xs font-medium text-muted-foreground">Qlik</div>
              <pre className="mt-1 whitespace-pre-wrap break-all rounded bg-muted px-2 py-1 text-xs">{s.qlikExpression}</pre>
            </div>
            <div>
              <div className="text-xs font-medium text-muted-foreground">Proposed DAX</div>
              <pre className="mt-1 whitespace-pre-wrap break-all rounded bg-muted px-2 py-1 text-xs" data-testid={`text-dax-${s.id}`}>{s.proposedDax}</pre>
            </div>
            {s.reasoning && (
              <div className="text-xs text-muted-foreground" data-testid={`text-reasoning-${s.id}`}>
                <strong>Reasoning:</strong> {s.reasoning}
              </div>
            )}
            {s.contextSnapshot && (
              <div data-testid={`context-snapshot-${s.id}`}>
                <div className="text-xs font-medium text-muted-foreground">
                  Context the AI saw
                </div>
                <pre className="mt-1 whitespace-pre-wrap break-all rounded bg-muted px-2 py-1 text-xs">
                  {JSON.stringify(s.contextSnapshot, null, 2)}
                </pre>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => decideMutation.mutate({ id: s.id, status: "rejected" })}
                disabled={decidingId === s.id}
                data-testid={`button-reject-${s.id}`}
              >
                <XCircle className="mr-2 h-4 w-4" />
                Reject
              </Button>
              <Button
                size="sm"
                onClick={() => decideMutation.mutate({ id: s.id, status: "accepted" })}
                disabled={decidingId === s.id}
                data-testid={`button-accept-${s.id}`}
              >
                <CheckCircle2 className="mr-2 h-4 w-4" />
                Accept
              </Button>
            </div>
          </CardContent>
        </Card>
      ))}

      {decided.length > 0 && (
        <Card data-testid="card-decided">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Decided ({decided.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {decided.map((s) => (
              <div
                key={s.id}
                className="flex items-center justify-between border-b border-border/50 py-1 text-sm last:border-0"
                data-testid={`row-decided-${s.id}`}
              >
                <span className="font-mono text-xs">{s.expressionName}</span>
                <div className="flex items-center gap-2">
                  {s.decidedBy && (
                    <span className="text-xs text-muted-foreground">{s.decidedBy}</span>
                  )}
                  <StatusBadge status={s.status} />
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
