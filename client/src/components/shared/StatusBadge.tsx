import { Badge } from "@/components/ui/badge";

type LucideIcon = React.ComponentType<{ className?: string }>;

interface StatusConfig {
  icon: LucideIcon;
  color: string;
  label: string;
  variant?: "default" | "secondary" | "destructive" | "outline";
}

interface StatusBadgeProps {
  status: string;
  config: Record<string, StatusConfig>;
}

export function StatusBadge({ status, config }: StatusBadgeProps) {
  const statusConfig = config[status];
  if (!statusConfig) {
    return (
      <Badge variant="outline" data-testid={`badge-status-${status}`}>
        {status}
      </Badge>
    );
  }

  const { icon: Icon, color, label, variant = "secondary" } = statusConfig;

  return (
    <Badge variant={variant} data-testid={`badge-status-${status}`}>
      <Icon className={`mr-1 h-3 w-3 ${color}`} />
      {label}
    </Badge>
  );
}
