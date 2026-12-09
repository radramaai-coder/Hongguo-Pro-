import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RotateCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('UI ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#0B0D12] p-6 text-center text-white">
          <div className="w-full max-w-md rounded-2xl border border-white/12 bg-[#121620] p-6 shadow-xl">
            <h1 className="font-display text-lg text-white">
              មានបញ្ហាបច្ចេកទេសបន្តិចបន្តួច
            </h1>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              កម្មវិធីបានជួបប្រទះកំហុសបណ្ដោះអាសន្ន។ សូមចុចប៊ូតុងខាងក្រោមដើម្បីផ្ទុកឡើងវិញ។
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-rose-600 px-5 text-xs font-medium text-white transition-colors hover:bg-rose-500 cursor-pointer"
            >
              <RotateCw className="h-4 w-4" aria-hidden="true" />
              <span>ផ្ទុកកម្មវិធីឡើងវិញ</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
