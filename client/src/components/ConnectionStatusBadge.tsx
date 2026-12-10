/**
 * The ONE badge for connection status across every admin surface
 * (Task #413). Renders the server-computed five-word display object
 * (Not tested / Reachable only / Signed in / Failed / Not supported) —
 * this component never re-derives labels from raw status strings; it
 * only maps the server's `severity` onto visual treatment:
 *
 *   positive → solid green   (exclusively "Signed in")
 *   caution  → amber OUTLINE ("Reachable only" — visually distinct from
 *                             green so a bare TCP connect can never be
 *                             mistaken for a verified sign-in)
 *   negative → destructive   ("Failed")
 *   neutral  → muted outline ("Not tested" / "Not supported")
 */
import { Badge } from "@/components/ui/badge";
import type { ConnectionStatusDisplay } from "@shared/connectionStatus";
import { classifyConnectionStatus } from "@shared/connectionStatus";

export function connectionBadgeClasses(
  severity: ConnectionStatusDisplay["severity"],
): { variant: "default" | "secondary" | "destructive" | "outline"; className: string } {
  switch (severity) {
    case "positive":
      return {
        variant: "default",
        className: "bg-green-600 hover:bg-green-600 text-white border-transparent",
      };
    case "caution":
      return {
        variant: "outline",
        className:
          "border-amber-500/60 text-amber-600 dark:text-amber-400 bg-amber-500/10",
      };
    case "negative":
      return { variant: "destructive", className: "" };
    case "neutral":
    default:
      return { variant: "outline", className: "text-muted-foreground" };
  }
}

export function ConnectionStatusBadge({
  display,
  title,
  testId,
  className,
}: {
  display: ConnectionStatusDisplay;
  /** Extra tooltip lines appended after the display detail. */
  title?: string;
  testId?: string;
  className?: string;
}) {
  const { variant, className: severityClass } = connectionBadgeClasses(display.severity);
  const tooltip = title ? `${display.detail}\n${title}` : display.detail;
  return (
    <Badge
      variant={variant}
      className={`${severityClass}${className ? ` ${className}` : ""}`}
      title={tooltip}
      data-testid={testId}
    >
      {display.label}
    </Badge>
  );
}

/**
 * Sparkline dot styling for one probe-history point. Signed-in is the only
 * SOLID green; reachable-only renders as a HOLLOW amber ring (border only)
 * so the two can never be confused even at 8px; failures are solid red;
 * not-supported / unknown are gray.
 */
export function probeHistoryDotClass(
  status: string | null | undefined,
  verification: string | null | undefined,
): string {
  const d = classifyConnectionStatus(status, verification);
  switch (d.severity) {
    case "positive":
      return "bg-green-600";
    case "caution":
      return "border-2 border-amber-500 bg-transparent";
    case "negative":
      return "bg-red-600";
    case "neutral":
    default:
      return "bg-gray-400 dark:bg-gray-600";
  }
}
