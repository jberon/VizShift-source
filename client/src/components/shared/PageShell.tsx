import type { ReactNode } from "react";

type LucideIcon = React.ComponentType<{ className?: string }>;

interface PageShellProps {
  title: string;
  description?: string;
  icon?: LucideIcon;
  actions?: ReactNode;
  children: ReactNode;
}

export function PageShell({
  title,
  description,
  icon: Icon,
  actions,
  children,
}: PageShellProps) {
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2" data-testid="text-page-title">
            {Icon && <Icon className="h-7 w-7 text-primary" />}
            {title}
          </h1>
          {description && (
            <p className="text-muted-foreground" data-testid="text-page-description">
              {description}
            </p>
          )}
        </div>
        {actions && (
          <div className="flex items-center gap-2 flex-wrap" data-testid="page-actions">
            {actions}
          </div>
        )}
      </div>
      {children}
    </div>
  );
}
