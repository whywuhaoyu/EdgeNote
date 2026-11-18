import { useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { isDesktop, onNative } from './api';
import type { Draft, Snapshot, V2Operation } from './types';

export function useDraftPersistence(
  dispatch: (op: V2Operation, generation?: number) => Promise<Snapshot>,
  id: string,
  generation: number | undefined,
) {
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const pending = useRef<{ value: Draft | null; send: typeof dispatch; generation: number | undefined }>();
  const queue = useRef<Promise<Snapshot | null> | null>(null);

  const flush = async () => {
    clearTimeout(timer.current);
    const next = pending.current;
    pending.current = undefined;
    if (next) {
      const write = (queue.current?.catch(() => null) ?? Promise.resolve(null)).then(() =>
        next.send({ type: 'saveDraft', id, draft: next.value }, next.generation));
      queue.current = write;
      const settle = () => { if (queue.current === write) queue.current = null; };
      void write.then(settle, settle);
    }
    return queue.current;
  };

  useEffect(() => () => {
    clearTimeout(timer.current);
    pending.current = undefined;
    queue.current = null;
  }, [id, generation]);

  const stage = (value: Draft | null) => {
    pending.current = { value, send: dispatch, generation };
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { void flush().catch(() => undefined); }, 250);
  };

  return { stage, flush };
}

export function useNativeDraftFlush(flushDraft: () => Promise<unknown>, reload: () => Promise<unknown>, report: (reason: unknown) => void) {
  const flushRef = useRef(flushDraft);
  const reloadRef = useRef(reload);
  const reportRef = useRef(report);
  flushRef.current = flushDraft;
  reloadRef.current = reload;
  reportRef.current = report;
  useEffect(() => {
    if (!isDesktop) return;
    let active = true;
    let frozenTicket: number | undefined;
    let previousInert = false;
    let unfreezeFrame: number | undefined;
    const root = document.getElementById('root');
    const unsubscribe: Array<() => void> = [];
    const retain = (off: () => void) => { if (active) unsubscribe.push(off); else off(); };
    const finish = onNative<{ ticket: number }>('restore-finished', async ({ ticket }) => {
      if (!active || frozenTicket !== ticket) return;
      try { await reloadRef.current(); }
      catch (reason) { reportRef.current(reason); }
      if (!active || frozenTicket !== ticket) return;
      unfreezeFrame = requestAnimationFrame(() => {
        if (frozenTicket !== ticket) return;
        if (root) root.inert = previousInert;
        frozenTicket = undefined;
      });
    }).then(retain);
    const request = onNative<{ ticket: number; freeze?: boolean }>('request-app-flush', async ({ ticket, freeze }) => {
      if (!active) return;
      if (freeze) {
        if (root && frozenTicket === undefined) previousInert = root.inert;
        frozenTicket = ticket;
        if (root) root.inert = true;
      }
      let ok = false;
      try { await flushRef.current(); ok = true; }
      catch (reason) { reportRef.current(reason); }
      await invoke('ack_app_flush', { ticket, ok }).catch(reportRef.current);
    }).then(retain);
    void Promise.all([finish, request]).then(() => {
      if (active) return invoke('register_draft_editor');
    }).catch(reason => { if (active) reportRef.current(reason); });
    return () => {
      active = false;
      unsubscribe.forEach(off => off());
      if (unfreezeFrame !== undefined) cancelAnimationFrame(unfreezeFrame);
      if (root && frozenTicket !== undefined) root.inert = previousInert;
    };
  }, []);
}
