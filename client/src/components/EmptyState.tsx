import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Link } from "wouter";
import { 
  FileX, 
  Upload, 
  Database, 
  BarChart3, 
  Users, 
  Settings,
  Search,
  FolderOpen,
  type LucideIcon 
} from "lucide-react";

interface EmptyStateProps {
  icon?: LucideIcon;
  title: string;
  description: string;
  actionLabel?: string;
  actionHref?: string;
  onAction?: () => void;
  variant?: "default" | "card" | "inline";
}

const defaultIcons: Record<string, LucideIcon> = {
  upload: Upload,
  data: Database,
  chart: BarChart3,
  users: Users,
  settings: Settings,
  search: Search,
  folder: FolderOpen,
  default: FileX,
};

export function EmptyState({
  icon: Icon = FileX,
  title,
  description,
  actionLabel,
  actionHref,
  onAction,
  variant = "default",
}: EmptyStateProps) {
  const content = (
    <div className="flex flex-col items-center justify-center py-12 px-6 text-center" data-testid="empty-state">
      <div className="rounded-full bg-muted p-4 mb-4">
        <Icon className="h-8 w-8 text-muted-foreground" />
      </div>
      <h3 className="text-lg font-semibold mb-2" data-testid="text-empty-title">{title}</h3>
      <p className="text-muted-foreground max-w-md mb-6" data-testid="text-empty-description">
        {description}
      </p>
      {(actionLabel && (actionHref || onAction)) && (
        actionHref ? (
          <Link href={actionHref}>
            <Button data-testid="button-empty-action">{actionLabel}</Button>
          </Link>
        ) : (
          <Button onClick={onAction} data-testid="button-empty-action">{actionLabel}</Button>
        )
      )}
    </div>
  );

  if (variant === "card") {
    return (
      <Card>
        <CardContent className="p-0">
          {content}
        </CardContent>
      </Card>
    );
  }

  if (variant === "inline") {
    return (
      <div className="flex items-center gap-4 py-6 px-4 text-muted-foreground" data-testid="empty-state-inline">
        <Icon className="h-5 w-5" />
        <div>
          <p className="font-medium text-foreground">{title}</p>
          <p className="text-sm">{description}</p>
        </div>
        {(actionLabel && (actionHref || onAction)) && (
          actionHref ? (
            <Link href={actionHref}>
              <Button variant="outline" size="sm" data-testid="button-empty-action">{actionLabel}</Button>
            </Link>
          ) : (
            <Button variant="outline" size="sm" onClick={onAction} data-testid="button-empty-action">{actionLabel}</Button>
          )
        )}
      </div>
    );
  }

  return content;
}

export function NoDataEmptyState() {
  return (
    <EmptyState
      icon={Database}
      title="No Data Available"
      description="Enable demo mode to see sample healthcare data, or upload your own Qlik files to get started."
      actionLabel="Upload Files"
      actionHref="/upload"
    />
  );
}

export function NoSearchResultsEmptyState({ searchTerm }: { searchTerm: string }) {
  return (
    <EmptyState
      icon={Search}
      title="No Results Found"
      description={`No items match "${searchTerm}". Try adjusting your search or filters.`}
    />
  );
}

export function NoJobsEmptyState() {
  return (
    <EmptyState
      icon={Upload}
      title="No Conversions Yet"
      description="Start by uploading your Qlik QVD, QVW, or QVF files. We'll convert them to Power BI format automatically."
      actionLabel="Upload Your First File"
      actionHref="/upload"
    />
  );
}

export function NoReportsEmptyState() {
  return (
    <EmptyState
      icon={BarChart3}
      title="No Reports Available"
      description="Complete some conversions to see detailed reports and analytics here."
      actionLabel="View Queue"
      actionHref="/queue"
    />
  );
}

export { defaultIcons };
