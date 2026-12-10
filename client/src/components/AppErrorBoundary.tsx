import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, Home, LogIn, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

interface AppErrorBoundaryProps {
  children: ReactNode;
  level?: "shell" | "route";
  resetKey?: string;
  onRetry?: () => void;
  onError?: (error: Error, errorInfo: ErrorInfo) => void;
}

interface AppErrorBoundaryState {
  error: Error | null;
}

/**
 * Last-resort recovery boundary for application and route render failures.
 * Retrying reloads the document because rejected React.lazy imports are cached
 * by React and cannot reliably be recovered by remounting the component alone.
 */
export class AppErrorBoundary extends Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = { error: null };
  private headingRef = { current: null as HTMLHeadingElement | null };

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    this.props.onError?.(error, errorInfo);
  }

  componentDidMount() {
    if (this.state.error) this.headingRef.current?.focus();
  }

  componentDidUpdate(
    previousProps: AppErrorBoundaryProps,
    previousState: AppErrorBoundaryState,
  ) {
    if (
      this.state.error &&
      this.props.resetKey !== previousProps.resetKey
    ) {
      this.setState({ error: null });
      return;
    }
    if (this.state.error && !previousState.error) {
      this.headingRef.current?.focus();
    }
  }

  private retry = () => {
    if (this.props.onRetry) {
      this.props.onRetry();
      this.setState({ error: null });
      return;
    }
    window.location.reload();
  };

  render() {
    if (!this.state.error) return this.props.children;

    const isShellFailure = this.props.level === "shell";
    const title = isShellFailure
      ? "VizShift could not start"
      : "This page could not be loaded";
    const description = isShellFailure
      ? "An unexpected error prevented the application from starting. Reload the application or use one of the links below."
      : "An unexpected error occurred while loading this page. Retry the page or choose another destination.";

    return (
      <main
        className="flex min-h-[50vh] items-center justify-center bg-background p-4"
        data-testid={`app-error-${this.props.level ?? "route"}`}
      >
        <section
          className="w-full max-w-lg rounded-lg border border-destructive/40 bg-card p-6 text-center shadow-sm"
          role="alert"
          aria-labelledby="app-error-title"
          aria-describedby="app-error-description"
        >
          <AlertTriangle
            className="mx-auto mb-4 h-10 w-10 text-destructive"
            aria-hidden="true"
          />
          <h1
            id="app-error-title"
            className="text-xl font-semibold"
            ref={(element) => {
              this.headingRef.current = element;
            }}
            tabIndex={-1}
          >
            {title}
          </h1>
          <p
            id="app-error-description"
            className="mx-auto mt-2 max-w-md text-sm text-muted-foreground"
          >
            {description}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Button onClick={this.retry} data-testid="button-error-retry">
              <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
              Retry
            </Button>
            <Button variant="outline" asChild>
              <a href="/" data-testid="link-error-home">
                <Home className="mr-2 h-4 w-4" aria-hidden="true" />
                Home
              </a>
            </Button>
            <Button variant="outline" asChild>
              <a href="/login" data-testid="link-error-sign-in">
                <LogIn className="mr-2 h-4 w-4" aria-hidden="true" />
                Sign in
              </a>
            </Button>
          </div>
        </section>
      </main>
    );
  }
}

export default AppErrorBoundary;