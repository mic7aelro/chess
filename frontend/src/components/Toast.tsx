'use client';

import { createContext, useCallback, useContext, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export type ToastType = 'info' | 'error' | 'success';

export interface ToastAction { label: string; onClick: () => void }

interface Toast {
  id: number;
  message: string;
  type: ToastType;
  action?: ToastAction;
}

interface ToastContextValue {
  toast: (message: string, type?: ToastType, action?: ToastAction) => void;
}

const ToastContext = createContext<ToastContextValue>({ toast: () => {} });

export function useToast() {
  return useContext(ToastContext);
}

let uid = 0;

const ICON = {
  success: <CheckCircle2 size={16} className="text-pos" />,
  error: <AlertCircle size={16} className="text-neg" />,
  info: <Info size={16} className="text-fg-2" />,
} satisfies Record<ToastType, React.ReactNode>;

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const dismiss = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback((message: string, type: ToastType = 'info', action?: ToastAction) => {
    const id = ++uid;
    setToasts((prev) => [...prev.slice(-2), { id, message, type, action }]);
    setTimeout(() => dismiss(id), action ? 12000 : type === 'error' ? 6000 : 3500);
  }, [dismiss]);

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed right-[calc(1rem+var(--safe-right))] bottom-[calc(var(--tabbar-h)+1rem)] z-50 flex flex-col items-end gap-2 max-md:left-[calc(1rem+var(--safe-left))] md:bottom-[calc(1.25rem+var(--safe-bottom))]"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.type === 'error' ? 'alert' : 'status'}
            className="fade-up pointer-events-auto flex w-full max-w-sm items-center gap-2.5 rounded-[var(--r-md)] border border-line-strong bg-bg-2 py-2.5 pl-3 pr-1.5 text-[13px] text-fg-0 shadow-[var(--shadow-pop)]"
          >
            <span className="shrink-0">{ICON[t.type]}</span>
            <span className="min-w-0 flex-1">{t.message}</span>
            {t.action && (
              <button type="button" className="btn btn-secondary btn-sm shrink-0" onClick={() => { t.action!.onClick(); dismiss(t.id); }}>
                {t.action.label}
              </button>
            )}
            <button type="button" onClick={() => dismiss(t.id)} className="icon-btn !h-7 !w-7 shrink-0" aria-label="Dismiss">
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
