import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Link2, AlertTriangle, ArrowRight } from "lucide-react";
import type { ConversionReport } from "@shared/schema";

type Relationships = NonNullable<ConversionReport["relationships"]>;

interface RelationshipsPanelProps {
  relationships: Relationships | undefined;
}

const RULE_LABELS: Record<string, string> = {
  key_naming_convention: "Key naming convention (*_ID / *_Key / Key_*)",
  where_exists_join: "WHERE EXISTS(...) reference in load script",
  identical_field_name: "Identical field name across tables",
  identical_field_name_no_lineage:
    "Identical field name across tables (different lineage — verify before using)",
};

const CONFIDENCE_VARIANT: Record<string, "default" | "secondary" | "destructive"> = {
  high: "default",
  medium: "secondary",
  low: "destructive",
};

export function RelationshipsPanel({ relationships }: RelationshipsPanelProps) {
  if (!relationships) {
    return (
      <Card data-testid="card-relationships-empty">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Link2 className="h-4 w-4" />
            Table relationships
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            No load script was available, so no relationships were detected.
            Multi-table relationships are mined from the Qlik script's field
            metadata when present.
          </p>
        </CardContent>
      </Card>
    );
  }

  const { detected, flagged, counts, diagnostics, truncated } = relationships;

  return (
    <Card data-testid="card-relationships">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Link2 className="h-4 w-4" />
          Table relationships
          <Badge variant="outline" data-testid="badge-relationships-count">
            {counts.detected} auto · {counts.flagged} flagged
          </Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {(truncated || (diagnostics?.length ?? 0) > 0) && (
          <Alert variant="destructive" data-testid="alert-relationships-diagnostics">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>Relationship inference needs manual review</AlertTitle>
            <AlertDescription>
              {truncated ? "Parser or analysis safety limits prevented complete inference. " : ""}
              {diagnostics?.map((item) => item.message).join(" ")}
            </AlertDescription>
          </Alert>
        )}
        {flagged.length > 0 && (
          <Alert variant="destructive" data-testid="alert-relationships-flagged">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>Ambiguous keys need analyst review</AlertTitle>
            <AlertDescription>
              <ul className="mt-2 space-y-1">
                {flagged.map((f) => (
                  <li key={f.field} data-testid={`row-flagged-${f.field}`}>
                    <span className="font-mono text-xs">{f.field}</span>{" "}
                    <span className="text-muted-foreground">— {f.reason}</span>
                  </li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}

        {detected.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No unambiguous table relationships were detected from the load
            script.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>From</TableHead>
                <TableHead></TableHead>
                <TableHead>To</TableHead>
                <TableHead>Confidence</TableHead>
                <TableHead>Rule</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {detected.map((r, i) => (
                <TableRow key={i} data-testid={`row-relationship-${i}`}>
                  <TableCell className="font-mono text-xs">
                    {r.fromTable}.{r.fromColumn}
                  </TableCell>
                  <TableCell>
                    <ArrowRight className="h-4 w-4 text-muted-foreground" />
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {r.toTable}.{r.toColumn}
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={CONFIDENCE_VARIANT[r.confidence] ?? "secondary"}
                      data-testid={`badge-confidence-${i}`}
                    >
                      {r.confidence}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {RULE_LABELS[r.rule] ?? r.rule}
                    {r.notes ? <div className="mt-1">{r.notes}</div> : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
