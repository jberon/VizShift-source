import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type LucideIcon = React.ComponentType<{ className?: string }>;

interface StatsCardProps {
  title: string;
  value: string | number;
  icon?: LucideIcon;
  description?: string;
  trend?: {
    value: number;
    label: string;
  };
  iconClassName?: string;
}

export function StatsCard({
  title,
  value,
  icon: Icon,
  description,
  trend,
  iconClassName = "text-muted-foreground",
}: StatsCardProps) {
  return (
    <Card data-testid={`stats-card-${title.toLowerCase().replace(/\s+/g, "-")}`}>
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
        <CardTitle className="text-sm font-medium">{title}</CardTitle>
        {Icon && <Icon className={`h-4 w-4 ${iconClassName}`} />}
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-bold" data-testid="stats-card-value">
          {value}
        </div>
        {trend && (
          <p className="text-xs text-muted-foreground mt-1" data-testid="stats-card-trend">
            <span className={trend.value >= 0 ? "text-green-500" : "text-red-500"}>
              {trend.value >= 0 ? "+" : ""}{trend.value}%
            </span>{" "}
            {trend.label}
          </p>
        )}
        {description && (
          <p className="text-xs text-muted-foreground mt-1" data-testid="stats-card-description">
            {description}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
