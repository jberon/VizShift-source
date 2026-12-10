import { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  FileQuestion,
  AlertTriangle,
  RefreshCw,
  Plus,
  Search,
  Upload,
  Database,
  FileText,
  Users,
  Sparkles,
  ArrowRight,
  Home
} from "lucide-react";
import { Link } from "wouter";

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  actionHref?: string;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
  variant?: "default" | "search" | "upload" | "data" | "users" | "ai";
}

export function EmptyState({
  icon,
  title,
  description,
  actionLabel,
  onAction,
  actionHref,
  secondaryActionLabel,
  onSecondaryAction,
  variant = "default"
}: EmptyStateProps) {
  const getDefaultIcon = () => {
    switch (variant) {
      case "search": return <Search className="h-12 w-12" />;
      case "upload": return <Upload className="h-12 w-12" />;
      case "data": return <Database className="h-12 w-12" />;
      case "users": return <Users className="h-12 w-12" />;
      case "ai": return <Sparkles className="h-12 w-12" />;
      default: return <FileQuestion className="h-12 w-12" />;
    }
  };

  const displayIcon = icon || getDefaultIcon();

  return (
    <Card className="border-dashed" data-testid="empty-state">
      <CardContent className="flex flex-col items-center justify-center py-12 text-center">
        <div className="rounded-full bg-muted p-4 mb-4 text-muted-foreground">
          {displayIcon}
        </div>
        <h3 className="text-lg font-semibold mb-2">{title}</h3>
        <p className="text-sm text-muted-foreground max-w-sm mb-6">{description}</p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          {actionLabel && (actionHref ? (
            <Link href={actionHref}>
              <Button data-testid="empty-state-action">
                <Plus className="h-4 w-4 mr-2" />
                {actionLabel}
              </Button>
            </Link>
          ) : (
            <Button onClick={onAction} data-testid="empty-state-action">
              <Plus className="h-4 w-4 mr-2" />
              {actionLabel}
            </Button>
          ))}
          {secondaryActionLabel && (
            <Button variant="outline" onClick={onSecondaryAction} data-testid="empty-state-secondary">
              {secondaryActionLabel}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

export interface LoadingStateProps {
  variant?: "card" | "table" | "list" | "grid" | "form" | "stats";
  rows?: number;
  columns?: number;
}

export function LoadingState({ variant = "card", rows = 3, columns = 3 }: LoadingStateProps) {
  if (variant === "stats") {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4" data-testid="loading-state-stats">
        {Array.from({ length: 4 }).map((_, i) => (
          <Card key={i}>
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div className="space-y-2">
                  <Skeleton className="h-4 w-20" />
                  <Skeleton className="h-8 w-16" />
                </div>
                <Skeleton className="h-10 w-10 rounded-full" />
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    );
  }

  if (variant === "table") {
    return (
      <div className="space-y-2" data-testid="loading-state-table">
        <div className="flex gap-4 p-3 border-b">
          {Array.from({ length: columns }).map((_, i) => (
            <Skeleton key={i} className="h-4 flex-1" />
          ))}
        </div>
        {Array.from({ length: rows }).map((_, rowIdx) => (
          <div key={rowIdx} className="flex gap-4 p-3">
            {Array.from({ length: columns }).map((_, colIdx) => (
              <Skeleton key={colIdx} className="h-4 flex-1" />
            ))}
          </div>
        ))}
      </div>
    );
  }

  if (variant === "list") {
    return (
      <div className="space-y-3" data-testid="loading-state-list">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex items-center gap-3 p-3 border rounded-lg">
            <Skeleton className="h-10 w-10 rounded-full" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-3 w-1/2" />
            </div>
            <Skeleton className="h-8 w-20" />
          </div>
        ))}
      </div>
    );
  }

  if (variant === "grid") {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4" data-testid="loading-state-grid">
        {Array.from({ length: rows * columns }).map((_, i) => (
          <Card key={i}>
            <CardContent className="p-4 space-y-3">
              <Skeleton className="h-32 w-full" />
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-3 w-1/2" />
              <div className="flex gap-2">
                <Skeleton className="h-6 w-16" />
                <Skeleton className="h-6 w-16" />
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    );
  }

  if (variant === "form") {
    return (
      <div className="space-y-4" data-testid="loading-state-form">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-10 w-full" />
          </div>
        ))}
        <div className="flex gap-2 pt-4">
          <Skeleton className="h-10 w-24" />
          <Skeleton className="h-10 w-24" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="loading-state-card">
      {Array.from({ length: rows }).map((_, i) => (
        <Card key={i}>
          <CardContent className="p-4">
            <div className="flex items-start gap-4">
              <Skeleton className="h-12 w-12 rounded" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-5 w-1/3" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-2/3" />
              </div>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

export interface ErrorStateProps {
  title?: string;
  message: string;
  onRetry?: () => void;
  onGoHome?: () => void;
  variant?: "default" | "network" | "permission" | "notfound";
}

export function ErrorState({
  title = "Something went wrong",
  message,
  onRetry,
  onGoHome,
  variant = "default"
}: ErrorStateProps) {
  const getVariantDetails = () => {
    switch (variant) {
      case "network":
        return {
          icon: <RefreshCw className="h-12 w-12" />,
          defaultTitle: "Connection Error"
        };
      case "permission":
        return {
          icon: <AlertTriangle className="h-12 w-12" />,
          defaultTitle: "Access Denied"
        };
      case "notfound":
        return {
          icon: <FileQuestion className="h-12 w-12" />,
          defaultTitle: "Not Found"
        };
      default:
        return {
          icon: <AlertTriangle className="h-12 w-12" />,
          defaultTitle: "Something went wrong"
        };
    }
  };

  const { icon, defaultTitle } = getVariantDetails();
  const displayTitle = title || defaultTitle;

  return (
    <Card className="border-destructive/50" data-testid="error-state">
      <CardContent className="flex flex-col items-center justify-center py-12 text-center">
        <div className="rounded-full bg-destructive/10 p-4 mb-4 text-destructive">
          {icon}
        </div>
        <h3 className="text-lg font-semibold mb-2">{displayTitle}</h3>
        <p className="text-sm text-muted-foreground max-w-sm mb-6">{message}</p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          {onRetry && (
            <Button onClick={onRetry} data-testid="error-retry">
              <RefreshCw className="h-4 w-4 mr-2" />
              Try Again
            </Button>
          )}
          {onGoHome && (
            <Button variant="outline" onClick={onGoHome} data-testid="error-go-home">
              <Home className="h-4 w-4 mr-2" />
              Go to Dashboard
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

export interface SuccessStateProps {
  title: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  actionHref?: string;
  icon?: ReactNode;
}

export function SuccessState({
  title,
  message,
  actionLabel,
  onAction,
  actionHref,
  icon
}: SuccessStateProps) {
  return (
    <Card className="border-green-200 dark:border-green-800" data-testid="success-state">
      <CardContent className="flex flex-col items-center justify-center py-12 text-center">
        <div className="rounded-full bg-green-500/10 p-4 mb-4 text-green-600 dark:text-green-400">
          {icon || <Sparkles className="h-12 w-12" />}
        </div>
        <h3 className="text-lg font-semibold mb-2">{title}</h3>
        <p className="text-sm text-muted-foreground max-w-sm mb-6">{message}</p>
        {actionLabel && (actionHref ? (
          <Link href={actionHref}>
            <Button data-testid="success-action">
              {actionLabel}
              <ArrowRight className="h-4 w-4 ml-2" />
            </Button>
          </Link>
        ) : (
          <Button onClick={onAction} data-testid="success-action">
            {actionLabel}
            <ArrowRight className="h-4 w-4 ml-2" />
          </Button>
        ))}
      </CardContent>
    </Card>
  );
}

export interface InProgressStateProps {
  title: string;
  message: string;
  progress?: number;
  currentStep?: string;
  onCancel?: () => void;
}

export function InProgressState({
  title,
  message,
  progress,
  currentStep,
  onCancel
}: InProgressStateProps) {
  return (
    <Card data-testid="in-progress-state">
      <CardContent className="flex flex-col items-center justify-center py-12 text-center">
        <div className="rounded-full bg-primary/10 p-4 mb-4">
          <RefreshCw className="h-12 w-12 text-primary animate-spin" />
        </div>
        <h3 className="text-lg font-semibold mb-2">{title}</h3>
        <p className="text-sm text-muted-foreground max-w-sm mb-4">{message}</p>
        {progress !== undefined && (
          <div className="w-full max-w-xs mb-2">
            <div className="flex items-center justify-between text-xs text-muted-foreground mb-1">
              <span>{currentStep || "Processing..."}</span>
              <span>{progress}%</span>
            </div>
            <div className="h-2 bg-muted rounded-full overflow-hidden">
              <div
                className="h-full bg-primary transition-all duration-300"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        )}
        {onCancel && (
          <Button variant="outline" onClick={onCancel} className="mt-4" data-testid="cancel-action">
            Cancel
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
