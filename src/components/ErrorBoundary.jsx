import React from 'react';
import { AlertTriangle, RefreshCw, Home } from 'lucide-react';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    this.setState({ error, errorInfo });
    if (typeof console !== 'undefined' && console.error) {
      console.error('[Micro360 ErrorBoundary]', error, errorInfo);
    }
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null, errorInfo: null });
    if (typeof this.props.onReset === 'function') {
      this.props.onReset();
    }
  };

  handleReload = () => {
    if (typeof window !== 'undefined' && window.location) {
      window.location.reload();
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const msg = this.state.error?.message || 'An unexpected UI rendering error occurred.';
    const stackText = String(this.state.errorInfo?.componentStack || this.state.error?.stack || '')
      .split('\n')
      .slice(0, 6)
      .join('\n')
      .trim();

    return (
      <div className="min-h-[320px] flex items-center justify-center p-6 bg-slate-50">
        <div className="max-w-xl w-full bg-white border border-rose-200 rounded-2xl shadow-lg p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900">
                {this.props.title || 'Screen Encountered a Render Error'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Micro360 caught the error safely so your data and session remain intact.
              </p>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-rose-50/80 border border-rose-200 text-xs font-mono-num text-rose-900 break-words">
            {msg}
          </div>

          {stackText && (
            <pre className="p-3 rounded-xl bg-slate-900 text-slate-200 text-[11px] overflow-x-auto max-h-40 whitespace-pre-wrap">
              {stackText}
            </pre>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {typeof this.props.onReset === 'function' && (
              <button
                type="button"
                onClick={this.handleReset}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-xl hover:bg-indigo-700 shadow-xs"
              >
                <Home className="w-3.5 h-3.5" />
                {this.props.resetLabel || 'Reset View'}
              </button>
            )}
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Reload Application
            </button>
          </div>
        </div>
      </div>
    );
  }
}
