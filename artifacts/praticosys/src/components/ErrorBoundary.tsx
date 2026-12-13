import React, { Component, ErrorInfo, ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error?: Error;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught error:', error, errorInfo);
    const isChunkError = /Loading chunk|Failed to fetch dynamically imported module|Importing a module script failed/i.test(error.message);
    if (isChunkError && !localStorage.getItem('chunk_reload_attempted')) {
      localStorage.setItem('chunk_reload_attempted', 'true');
      window.location.reload();
    }
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-900 flex items-center justify-center p-6">
          <div className="bg-white rounded-xl p-8 max-w-md w-full text-center space-y-4 shadow-2xl">
            <h2 className="text-xl font-bold text-slate-800">Ops, algo deu errado</h2>
            <p className="text-sm text-slate-600">
              Ocorreu um erro ao carregar o sistema ou a sessão expirou. Clique abaixo para recarregar.
            </p>
            <button
              onClick={() => {
                localStorage.removeItem('chunk_reload_attempted');
                window.location.href = '/';
              }}
              className="w-full bg-blue-600 hover:bg-blue-700 text-white rounded-lg p-3 font-bold transition-colors cursor-pointer"
            >
              Recarregar Sistema
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
