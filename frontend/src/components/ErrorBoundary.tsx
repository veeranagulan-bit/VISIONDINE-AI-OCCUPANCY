import React from "react";

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#0F110D] p-6 text-[#F0E5C8]">
          <div className="vd-card max-w-lg p-6">
            <div className="font-mono-tech text-xs uppercase text-[#E65B52]">
              Runtime Render Error
            </div>
            <h2 className="font-editorial mt-1 text-2xl">Something interrupted the UI</h2>
            <p className="mt-2 font-mono-tech text-xs text-[#A4AD96]">
              {this.state.error.message}
            </p>
            <button
              onClick={() => window.location.reload()}
              className="mt-4 rounded-lg bg-[#7FA8A3] px-4 py-2 text-xs font-medium text-[#0F110D]"
            >
              Reload Console
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
