import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { StitchIcon as Icon } from './icons';
import './library-history.css';

interface Confirmation {
  title: string;
  message: string;
  action: string;
  appearance?: 'discard-draft';
}

interface Alert {
  title: string;
  message: string;
  action?: string;
  tone?: 'error' | 'warning';
  onDismiss?: () => void;
}

export interface ToastOptions {
  message: string;
  tone?: 'success' | 'info' | 'warning' | 'error';
  durationMs?: number;
  actionLabel?: string;
  onAction?: () => void;
}

interface ToastItem extends Required<Pick<ToastOptions, 'message' | 'tone' | 'durationMs'>> {
  id: number;
  actionLabel?: string;
  onAction?: () => void;
}

type DialogRequest = (Confirmation & { kind: 'confirmation'; resolve: (accepted: boolean) => void }) |
  (Alert & { kind: 'alert' });

const ConfirmationContext = createContext<{
  confirm: (options: Confirmation) => Promise<boolean>;
  dismissConfirmation: () => void;
  showAlert: (options: Alert) => void;
  showToast: (options: string | ToastOptions) => void;
  raiseConfirmation: () => void;
} | null>(null);

export function useAppConfirmation() {
  const context = useContext(ConfirmationContext);
  if (!context) throw new Error('确认框尚未初始化。');
  return context;
}

export function AppConfirmation({ children }: { children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const toastStackRef = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  const current = useRef<DialogRequest>();
  const queued = useRef<Alert>();
  const nextToastId = useRef(1);
  const toastTimers = useRef<Map<number, number>>(new Map());
  const [options, setOptions] = useState<DialogRequest>();
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const present = useCallback((request?: DialogRequest) => {
    current.current = request;
    setOptions(request);
  }, []);

  const dismissToast = useCallback((id: number) => {
    const timer = toastTimers.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      toastTimers.current.delete(id);
    }
    setToasts(prev => prev.filter(item => item.id !== id));
  }, []);

  const scheduleToastDismiss = useCallback((id: number, durationMs: number) => {
    const prevTimer = toastTimers.current.get(id);
    if (prevTimer !== undefined) window.clearTimeout(prevTimer);
    if (durationMs <= 0) return;
    const timer = window.setTimeout(() => {
      toastTimers.current.delete(id);
      setToasts(prev => prev.filter(item => item.id !== id));
    }, durationMs);
    toastTimers.current.set(id, timer);
  }, []);

  const showToast = useCallback((input: string | ToastOptions) => {
    const normalized: ToastOptions = typeof input === 'string' ? { message: input } : input;
    const message = normalized.message.trim();
    if (!message) return;
    const tone = normalized.tone ?? 'success';
    const durationMs = normalized.durationMs ?? (tone === 'error' ? 4200 : tone === 'warning' ? 3600 : 2800);
    setToasts(prev => {
      const existing = prev.find(item => item.message === message && item.tone === tone);
      if (existing) {
        scheduleToastDismiss(existing.id, durationMs);
        return prev.map(item => item.id === existing.id ? {
          ...item,
          durationMs,
          actionLabel: normalized.actionLabel,
          onAction: normalized.onAction,
        } : item);
      }
      const id = nextToastId.current++;
      scheduleToastDismiss(id, durationMs);
      const nextList = [...prev, {
        id,
        message,
        tone,
        durationMs,
        actionLabel: normalized.actionLabel,
        onAction: normalized.onAction,
      }];
      while (nextList.length > 3) {
        const dropped = nextList.shift();
        if (dropped) {
          const timer = toastTimers.current.get(dropped.id);
          if (timer !== undefined) {
            window.clearTimeout(timer);
            toastTimers.current.delete(dropped.id);
          }
        }
      }
      return nextList;
    });
  }, [scheduleToastDismiss]);

  const confirm = useCallback((next: Confirmation) => {
    if (current.current) return Promise.resolve(false);
    return new Promise<boolean>(resolve => {
      present({ kind: 'confirmation', ...next, resolve });
    });
  }, [present]);

  const showAlert = useCallback((next: Alert) => {
    const active = current.current;
    if (!active) { present({ kind: 'alert', ...next }); return; }
    if (active.kind === 'alert' && active.title === next.title && active.message === next.message) return;
    // 异步失败不打断已打开的确认，关闭当前弹窗后再展示最新一条提示。
    queued.current = next;
  }, [present]);

  const settle = useCallback((accepted: boolean, userDismissal = true) => {
    const active = current.current;
    if (!active) return;
    dialog.current?.close();
    const next = userDismissal ? queued.current : undefined;
    queued.current = undefined;
    present(next && { kind: 'alert', ...next });
    if (active.kind === 'confirmation') active.resolve(accepted);
    else if (userDismissal && !next) active.onDismiss?.();
  }, [present]);
  const dismissConfirmation = useCallback(() => settle(false, false), [settle]);

  const raiseConfirmation = useCallback(() => {
    const active = current.current;
    const node = dialog.current;
    if (!active || !node?.open) return;
    // 从其他窗口打开编辑器时，已打开的提示仍需优先处理。
    node.close();
    node.showModal();
    (active.kind === 'alert' ? action : cancel).current?.focus({ preventScroll: true });
  }, []);

  useLayoutEffect(() => {
    if (!options || !dialog.current || dialog.current.open) return;
    dialog.current.showModal();
    (options.kind === 'alert' ? action : cancel).current?.focus({ preventScroll: true });
  }, [options]);

  // 借助原生 Top-Layer Popover 让浮层提示窗始终浮在任意模态弹窗之上，且不挤压任何面板布局。
  useLayoutEffect(() => {
    const node = toastStackRef.current as (HTMLDivElement & { showPopover?: () => void; hidePopover?: () => void }) | null;
    if (!node || typeof node.showPopover !== 'function') return;
    if (!node.hasAttribute('popover')) node.setAttribute('popover', 'manual');
    try {
      if (toasts.length > 0) {
        if (!node.matches(':popover-open')) node.showPopover();
      } else if (node.matches(':popover-open')) {
        node.hidePopover?.();
      }
    } catch {
      // 忽略浏览器不支持或已处于目标状态的情况
    }
  }, [toasts.length]);

  useEffect(() => () => {
    if (current.current?.kind === 'confirmation') current.current.resolve(false);
    current.current = undefined;
    queued.current = undefined;
    for (const timer of toastTimers.current.values()) window.clearTimeout(timer);
    toastTimers.current.clear();
  }, []);

  return <ConfirmationContext.Provider value={{ confirm, dismissConfirmation, showAlert, showToast, raiseConfirmation }}>
    {children}
    {options && <dialog ref={dialog} className="data-dialog confirmation-dialog" role={options.kind === 'alert' ? 'alertdialog' : undefined}
      data-alert-tone={options.kind === 'alert' ? options.tone ?? 'error' : undefined}
      data-discard-draft={options.kind === 'confirmation' && options.appearance === 'discard-draft' ? true : undefined}
      aria-modal="true" aria-labelledby="app-confirmation-title" aria-describedby="app-confirmation-message"
      onCancel={event => { if (event.target !== event.currentTarget) return; event.preventDefault(); settle(false); }}>
      <header>
        <h2 id="app-confirmation-title">
          {(options.kind === 'alert' || options.appearance === 'discard-draft') && <span className="confirmation-alert-icon">
            <Icon name={options.kind === 'confirmation' ? 'trash' : options.tone === 'warning' ? 'info' : 'alert'} size={19} />
          </span>}
          {options.title}
        </h2>
        {options.kind === 'confirmation' && <button type="button" className="icon-button small" aria-label="关闭确认框" onClick={() => settle(false)}><Icon name="close" size={16} /></button>}
      </header>
      <p id="app-confirmation-message">{options.message}</p>
      <footer><div>
        {options.kind === 'confirmation' && <button type="button" ref={cancel} className="plain-button" onClick={() => settle(false)}>取消</button>}
        <button type="button" ref={action} className="primary-button" onClick={() => settle(true)}>{options.action ?? '知道了'}</button>
      </div></footer>
    </dialog>}
    <div
      ref={toastStackRef}
      className="app-toast-stack"
      data-empty={toasts.length === 0 ? 'true' : undefined}
      aria-live="polite"
      aria-atomic="false"
    >
      {toasts.map(item => (
        <div
          key={item.id}
          className="app-toast-popup"
          role={item.tone === 'error' ? 'alert' : 'status'}
          data-tone={item.tone}
          onMouseEnter={() => {
            const timer = toastTimers.current.get(item.id);
            if (timer !== undefined) {
              window.clearTimeout(timer);
              toastTimers.current.delete(item.id);
            }
          }}
          onMouseLeave={() => scheduleToastDismiss(item.id, 1600)}
        >
          <span className="app-toast-icon" aria-hidden="true">
            <Icon name={item.tone === 'error' ? 'alert' : item.tone === 'warning' ? 'info' : item.tone === 'info' ? 'info' : 'check'} size={15} />
          </span>
          <span className="app-toast-message">{item.message}</span>
          {item.actionLabel && item.onAction && (
            <button
              type="button"
              className="app-toast-action"
              onClick={() => { item.onAction?.(); dismissToast(item.id); }}
            >
              {item.actionLabel}
            </button>
          )}
          <button
            type="button"
            className="app-toast-close"
            aria-label="关闭提示"
            onClick={() => dismissToast(item.id)}
          >
            <Icon name="close" size={13} />
          </button>
        </div>
      ))}
    </div>
  </ConfirmationContext.Provider>;
}
