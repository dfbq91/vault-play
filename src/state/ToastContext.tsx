import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

export interface ToastMessage {
  id: number;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

export interface ShowToastOptions {
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
}

export interface ToastActionsValue {
  showToast: (message: string, options?: ShowToastOptions) => void;
  dismissToast: () => void;
}

interface ToastContextValue extends ToastActionsValue {
  toast: ToastMessage | null;
}

const ToastStateContext = createContext<ToastMessage | null | undefined>(
  undefined
);
const ToastActionsContext = createContext<ToastActionsValue | null>(null);

export function ToastProvider({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element {
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nextIdRef = useRef(1);

  const dismissToast = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback(
    (message: string, options?: ShowToastOptions) => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      const id = nextIdRef.current++;
      setToast({
        id,
        message,
        actionLabel: options?.actionLabel,
        onAction: options?.onAction,
      });
      const duration =
        options?.durationMs ?? (options?.actionLabel ? 4500 : 2800);
      timerRef.current = setTimeout(() => {
        setToast((prev) => (prev?.id === id ? null : prev));
        timerRef.current = null;
      }, duration);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const actions = useMemo(
    () => ({ showToast, dismissToast }),
    [showToast, dismissToast]
  );

  return (
    <ToastActionsContext.Provider value={actions}>
      <ToastStateContext.Provider value={toast}>
        {children}
      </ToastStateContext.Provider>
    </ToastActionsContext.Provider>
  );
}

/**
 * Subscribe ONLY to immutable toast actions (`showToast`, `dismissToast`).
 * Consumers never re-render when toasts appear or auto-dismiss.
 */
export function useToastActions(): ToastActionsValue {
  const ctx = useContext(ToastActionsContext);
  if (!ctx) {
    throw new Error("useToastActions must be used within ToastProvider");
  }
  return ctx;
}

export function useToastState(): ToastMessage | null {
  const ctx = useContext(ToastStateContext);
  if (ctx === undefined) {
    throw new Error("useToastState must be used within ToastProvider");
  }
  return ctx;
}

export function useToast(): ToastContextValue {
  const toast = useToastState();
  const actions = useToastActions();
  return useMemo(() => ({ toast, ...actions }), [toast, actions]);
}
