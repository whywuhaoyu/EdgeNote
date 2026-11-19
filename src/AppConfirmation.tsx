import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { StitchIcon as Icon } from './icons';
import './library-history.css';

interface Confirmation {
  title: string;
  message: string;
  action: string;
}

const ConfirmationContext = createContext<{
  confirm: (options: Confirmation) => Promise<boolean>;
  dismissConfirmation: () => void;
} | null>(null);

export function useAppConfirmation() {
  const context = useContext(ConfirmationContext);
  if (!context) throw new Error('确认框尚未初始化。');
  return context;
}

export function AppConfirmation({ children }: { children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const resolvePending = useRef<(accepted: boolean) => void>();
  const [options, setOptions] = useState<Confirmation>();

  const confirm = useCallback((next: Confirmation) => {
    if (resolvePending.current) return Promise.resolve(false);
    return new Promise<boolean>(resolve => {
      resolvePending.current = resolve;
      setOptions(next);
    });
  }, []);

  const settle = useCallback((accepted: boolean) => {
    const resolve = resolvePending.current;
    if (!resolve) return;
    resolvePending.current = undefined;
    dialog.current?.close();
    setOptions(undefined);
    resolve(accepted);
  }, []);
  const dismissConfirmation = useCallback(() => settle(false), [settle]);

  useLayoutEffect(() => {
    if (!options || !dialog.current) return;
    dialog.current.showModal();
    cancel.current?.focus({ preventScroll: true });
  }, [options]);

  useEffect(() => () => {
    resolvePending.current?.(false);
    resolvePending.current = undefined;
  }, []);

  return <ConfirmationContext.Provider value={{ confirm, dismissConfirmation }}>
    {children}
    {options && <dialog ref={dialog} className="data-dialog confirmation-dialog" aria-labelledby="app-confirmation-title" aria-describedby="app-confirmation-message"
      onCancel={event => { event.preventDefault(); dismissConfirmation(); }}>
      <header>
        <h2 id="app-confirmation-title">{options.title}</h2>
        <button type="button" className="icon-button small" aria-label="关闭确认框" onClick={dismissConfirmation}><Icon name="close" size={16} /></button>
      </header>
      <p id="app-confirmation-message">{options.message}</p>
      <footer><div>
        <button type="button" ref={cancel} className="plain-button" onClick={dismissConfirmation}>取消</button>
        <button type="button" className="primary-button" onClick={() => settle(true)}>{options.action}</button>
      </div></footer>
    </dialog>}
  </ConfirmationContext.Provider>;
}
