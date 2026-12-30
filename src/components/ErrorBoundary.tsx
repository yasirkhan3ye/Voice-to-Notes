import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

class ErrorBoundary extends React.Component<any, any> {
  constructor(props: any) {
    super(props);
    (this as any).state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('Uncaught error:', error, errorInfo);
  }

  render() {
    const self = this as any;
    if (self.state.hasError) {
      return (
        <div className="min-h-screen bg-[#f8f7f4] dark:bg-[#202020] text-[#202020] dark:text-[#f8f7f4] flex items-center justify-center p-6">
          <div className="max-w-md w-full editorial-card rounded-3xl p-8 flex flex-col items-center text-center">
            <div className="size-14 rounded-2xl bg-[#c84b31]/12 flex items-center justify-center mb-6">
              <AlertTriangle className="size-7 text-[#c84b31]" />
            </div>
            <h1
              className="text-2xl font-semibold tracking-tight text-[#202020] dark:text-[#f8f7f4] mb-2"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Something went wrong
            </h1>
            <p className="text-sm text-[#202020]/65 dark:text-[#f8f7f4]/65 mb-8 leading-relaxed">
              An unexpected error occurred while rendering the workspace. Reload the app to pick up where you left off.
            </p>
            <button
              onClick={() => window.location.reload()}
              className="btn-accent flex items-center gap-2 px-6 py-3 rounded-xl text-sm font-medium cursor-pointer"
            >
              <RefreshCw className="size-4" />
              Reload Application
            </button>
            {self.state.error && (
              <div className="mt-8 p-4 bg-[#202020]/[0.04] dark:bg-[#f8f7f4]/[0.06] rounded-xl border border-[#202020]/10 dark:border-[#f8f7f4]/10 w-full text-left overflow-auto max-h-40">
                <p className="text-xs font-mono text-[#c84b31] break-words">
                  {self.state.error.toString()}
                </p>
              </div>
            )}
          </div>
        </div>
      );
    }

    return self.props.children;
  }
}

export default ErrorBoundary;
