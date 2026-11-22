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

type DialogRequest = (Confirmation & { kind: 'confirmation'; resolve: (accepted: boolean) => void }) |
  (Alert & { kind: 'alert' });

const ConfirmationContext = createContext<{
  confirm: (options: Confirmation) => Promise<boolean>;
  dismissConfirmation: () => void;
  showAlert: (options: Alert) => void;
  raiseConfirmation: () => void;
} | null>(null);

export function useAppConfirmation() {
  const context = useContext(ConfirmationContext);
  if (!context) throw new Error('确认框尚未初始化。');
  return context;
}

export function AppConfirmation({ children }: { children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  const current = useRef<DialogRequest>();
  const queued = useRef<Alert>();
  const [options, setOptions] = useState<DialogRequest>();

  const present = useCallback((request?: DialogRequest) => {
    current.current = request;
    setOptions(request);
  }, []);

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

  useEffect(() => () => {
    if (current.current?.kind === 'confirmation') current.current.resolve(false);
    current.current = undefined;
    queued.current = undefined;
  }, []);

  return <ConfirmationContext.Provider value={{ confirm, dismissConfirmation, showAlert, raiseConfirmation }}>
    {children}
    {options && <dialog ref={dialog} className="data-dialog confirmation-dialog" role={options.kind === 'alert' ? 'alertdialog' : undefined}
      data-alert-tone={options.kind === 'alert' ? options.tone ?? 'error' : undefined}
      data-discard-draft={options.kind === 'confirmation' && options.appearance === 'discard-draft' ? true : undefined}
      aria-modal="true" aria-labelledby="app-confirmation-title" aria-describedby="app-confirmation-message"
      onCancel={event => { event.preventDefault(); settle(false); }}>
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
  </ConfirmationContext.Provider>;
}
