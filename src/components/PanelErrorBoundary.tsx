import React, { Component, ReactNode, Suspense } from "react";
import { getLang } from "@/lib/i18n";

interface PanelErrorBoundaryProps {
  children: ReactNode;
  /** Optional reset key — when it changes the boundary clears a previous error. */
  resetKey?: string | number | null;
  onReset?: () => void;
}

interface PanelErrorBoundaryState {
  hasError: boolean;
}

/**
 * Isolates a single editor panel/dialog so a rendering failure in one tool
 * never takes down the whole editor. Technical details stay in the console.
 */
export class PanelErrorBoundary extends Component<PanelErrorBoundaryProps, PanelErrorBoundaryState> {
  public override state: PanelErrorBoundaryState = { hasError: false };

  public static getDerivedStateFromError(): PanelErrorBoundaryState {
    return { hasError: true };
  }

  public override componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("[PanelErrorBoundary] Panel crashed:", error, info);
  }

  public override componentDidUpdate(prevProps: PanelErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  private handleRetry = () => {
    this.props.onReset?.();
    this.setState({ hasError: false });
  };

  public override render() {
    if (!this.state.hasError) return this.props.children;
    const en = getLang() === "en";
    return (
      <div className="fixed inset-x-0 bottom-0 z-50 p-3 pointer-events-none">
        <div
          dir={en ? "ltr" : "rtl"}
          className="mx-auto max-w-md pointer-events-auto rounded-2xl border border-border bg-card/95 p-4 shadow-2xl text-center space-y-2"
        >
          <p className="text-sm font-bold text-foreground">
            {en ? "This tool could not be opened" : "تعذر فتح هذه الأداة"}
          </p>
          <p className="text-xs text-muted-foreground">
            {en
              ? "Your project is safe. Try opening the tool again."
              : "مشروعك محفوظ بأمان. حاول فتح الأداة مرة أخرى."}
          </p>
          <button
            type="button"
            onClick={this.handleRetry}
            className="px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-bold active:scale-95 transition-transform"
          >
            {en ? "Try again" : "إعادة المحاولة"}
          </button>
        </div>
      </div>
    );
  }
}

export function PanelFallback({ open }: { open?: boolean }) {
  if (open === false) return null;
  const en = getLang() === "en";
  return (
    <div className="fixed inset-x-0 bottom-0 z-50 p-3 pointer-events-none" role="status" aria-live="polite">
      <div className="mx-auto max-w-md rounded-2xl border border-border bg-card/95 px-4 py-3 shadow-lg flex items-center justify-center gap-2 text-xs font-semibold text-muted-foreground">
        <span className="w-3.5 h-3.5 rounded-full border-2 border-primary border-t-transparent animate-spin" />
        <span>{en ? "Opening tool..." : "جارٍ فتح الأداة..."}</span>
      </div>
    </div>
  );
}

export function PanelSuspense({ children, open }: { children: ReactNode; open?: boolean }) {
  return <Suspense fallback={<PanelFallback open={open} />}>{children}</Suspense>;
}

export default PanelErrorBoundary;
