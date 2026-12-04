/**
 * Small building blocks shared by every screen. They carry no business logic: screens decide
 * what to show, these decide how it looks and behaves (focus, keyboard, touch sizes).
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '../i18n';
import { formatMoney } from '../lib/money';

// ------------------------------------------------------------------ money

/** An amount with tabular digits, always read left to right (also inside Arabic text). */
export function Money({ value, currency = false }: { value: number | string | null | undefined; currency?: boolean }) {
  const { lang } = useI18n();
  return <span className="num">{formatMoney(value, lang, currency)}</span>;
}

// ------------------------------------------------------------------ dialog

interface DialogProps {
  title: ReactNode;
  onClose(): void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}

/**
 * A modal dialog. Escape and a click on the backdrop close it; focus moves into it when it
 * opens and returns to the element that opened it when it closes.
 */
export function Dialog({ title, onClose, children, footer, wide }: DialogProps) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('input, select, textarea, button:not([data-close])')?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      previous?.focus?.();
    };
  }, [onClose]);
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`dialog${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" ref={ref}>
        <header>
          <h2>{title}</h2>
          <button className="btn ghost small" data-close onClick={onClose} aria-label={t('common.close')}>
            ✕
          </button>
        </header>
        <div className="body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ confirm

/** Asks for a confirmation, with an optional mandatory reason (cancellations, refunds, voids). */
export function Confirm({ title, message, danger, needReason, confirmLabel, onConfirm, onClose }: {
  title: string;
  message?: ReactNode;
  danger?: boolean;
  needReason?: boolean;
  confirmLabel?: string;
  onConfirm(reason: string): Promise<void> | void;
  onClose(): void;
}) {
  const { t, error } = useI18n();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async () => {
    setBusy(true);
    setErr('');
    try {
      await onConfirm(reason.trim());
      onClose();
    } catch (e) {
      setErr(error(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={title}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <button className={`btn ${danger ? 'danger solid' : 'primary'}`} disabled={busy || (needReason && !reason.trim())} onClick={submit}>
            {confirmLabel ?? t('common.confirm')}
          </button>
        </>
      }
    >
      <div className="stack">
        {message && <div>{message}</div>}
        {needReason && (
          <Field label={t('common.reason')}>
            <textarea className="input" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
        {err && <div className="alert bad">{err}</div>}
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ form fields

export function Field({ label, error, children, hint }: { label: ReactNode; error?: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <em className="muted small" style={{ fontStyle: 'normal' }}>{hint}</em>}
      {error && <small>{error}</small>}
    </label>
  );
}

/** Quantity with large + and − buttons (gloved or wet fingers on a tablet). */
export function Stepper({ value, onChange, min = 0, max = 999 }: { value: number; onChange(v: number): void; min?: number; max?: number }) {
  const { t } = useI18n();
  return (
    <span className="stepper">
      <button type="button" aria-label={t('common.less')} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}>−</button>
      <span className="num">{value}</span>
      <button type="button" aria-label={t('common.more')} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}>+</button>
    </span>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Loading() {
  const { t } = useI18n();
  return <div className="empty">{t('common.loading')}</div>;
}

// ------------------------------------------------------------------ toasts

interface Toast {
  id: number;
  text: string;
  kind: 'ok' | 'bad' | 'info';
}

const ToastCtx = createContext<(text: string, kind?: Toast['kind']) => void>(() => undefined);

/** Short messages in a corner ("Payment recorded"); errors stay longer than confirmations. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: Toast['kind'] = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((all) => [...all, { id, text, kind }]);
    setTimeout(() => setToasts((all) => all.filter((x) => x.id !== id)), kind === 'bad' ? 6000 : 3000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((x) => (
          <div key={x.id} className={`toast ${x.kind}`}>{x.text}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function useToast() {
  return useContext(ToastCtx);
}

// ------------------------------------------------------------------ data loading

/**
 * Loads data for a screen and reloads it on demand (after an action or a live notice).
 * Keeps the previous data while reloading, so screens do not flash.
 */
export function useLoad<T>(loader: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const seq = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const value = await loaderRef.current();
      if (mine === seq.current) {
        setData(value);
        setError(null);
      }
    } catch (e) {
      if (mine === seq.current) setError(e);
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, error, loading, reload, setData };
}

/** Shows a load error with a retry button. */
export function LoadError({ error, retry }: { error: unknown; retry(): void }) {
  const { t, error: msg } = useI18n();
  return (
    <div className="alert bad row between">
      <span>{msg(error)}</span>
      <button className="btn small" onClick={retry}>{t('common.retry')}</button>
    </div>
  );
}

/** Wraps an async action: disables the button while it runs and reports errors as toasts. */
export function useAction() {
  const toast = useToast();
  const { error } = useI18n();
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async <T,>(fn: () => Promise<T>, success?: string): Promise<T | undefined> => {
      setBusy(true);
      try {
        const result = await fn();
        if (success) toast(success, 'ok');
        return result;
      } catch (e) {
        toast(error(e), 'bad');
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [toast, error],
  );
  return { busy, run };
}
