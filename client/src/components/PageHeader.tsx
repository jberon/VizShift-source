import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { HelpCircle, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

interface PageHeaderProps {
  icon?: LucideIcon;
  title: string;
  description?: string;
  helpText?: string;
  actions?: ReactNode;
}

export function PageHeader({ 
  icon: Icon, 
  title, 
  description, 
  helpText,
  actions 
}: PageHeaderProps) {
  return (
    <div className="flex items-start justify-between flex-wrap gap-4 mb-6">
      <div className="flex items-start gap-3">
        {Icon && (
          <div className="p-2 bg-primary/10 rounded-lg mt-0.5">
            <Icon className="h-6 w-6 text-primary" />
          </div>
        )}
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight" data-testid="text-page-title">
              {title}
            </h1>
            {helpText && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button className="text-muted-foreground" data-testid="button-page-help">
                    <HelpCircle className="h-4 w-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right" className="max-w-xs">
                  <p className="text-sm">{helpText}</p>
                </TooltipContent>
              </Tooltip>
            )}
          </div>
          {description && (
            <p className="text-muted-foreground mt-1" data-testid="text-page-description">
              {description}
            </p>
          )}
        </div>
      </div>
      {actions && (
        <div className="flex items-center gap-2" data-testid="page-header-actions">
          {actions}
        </div>
      )}
    </div>
  );
}
