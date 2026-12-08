import { useCallback, useEffect, useRef, useState } from 'react';
import { applyOperation, getFocus, loadSnapshot, onNative, retryLoadSnapshot } from './api';
import { createVisibilitySyncGate } from './state-sync';
import { uiFontScaleRange } from './types';
import type { Snapshot, V2Operation } from './types';

export function useSnapshot(watchFocus = false, observe = true, suspendWhenHidden = true) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState('');
  const current = useRef<Snapshot | null>(null);
  const [retrying, setRetrying] = useState(false);
  const retryPending = useRef(false);
  const accept = useCallback((next: Snapshot) => {
    const prior = current.current;
    if (prior && (next.generation < prior.generation ||
      (next.generation === prior.generation && next.revision < prior.revision))) return;
    current.current = next;
    const root = document.documentElement;
    root.dataset.paper = next.data.settings.paperPreset ?? 'warm';
    root.dataset.fontZh = next.data.settings.chineseFont ?? 'notoSans';
    root.dataset.fontEn = next.data.settings.englishFont ?? 'inter';
    const fontScale = next.data.settings.uiFontScale ?? uiFontScaleRange.default;
    root.style.setProperty('--ui-font-scale', String(fontScale / 100));
    root.toggleAttribute('data-large-font', fontScale > uiFontScaleRange.default);
    root.dataset.reducedMotion = next.data.settings.reducedMotion ? 'true' : 'false';
    setSnapshot(next);
  }, []);

  const reload = useCallback(async (shouldAccept: () => boolean = () => true) => {
    try {
      const next = await loadSnapshot();
      if (!shouldAccept()) return;
      const prior = current.current;
      if (!prior || next.generation > prior.generation) setError('');
      accept(next);
    }
    catch (reason) { if (shouldAccept()) setError(String(reason)); }
  }, [accept]);

  const retryLoad = useCallback(async () => {
    if (retryPending.current) return;
    retryPending.current = true;
    setRetrying(true);
    try {
      accept(await retryLoadSnapshot());
      setError('');
    } catch (reason) { setError(String(reason)); }
    finally { retryPending.current = false; setRetrying(false); }
  }, [accept]);

  useEffect(() => {
    if (!observe) {
      current.current = null;
      setSnapshot(null);
      setError('');
      return;
    }
    let active = true;
    const refresh = () => { if (active) void reload(() => active); };
    const refreshFocus = () => {
      const prior = current.current;
      if (!active || !prior) return;
      void getFocus().then(focus => {
        if (active && current.current === prior) accept({ ...prior, focus });
      }).catch(reason => { if (active) setError(`无法读取专注状态：${String(reason)}`); });
    };
    const gate = createVisibilitySyncGate({
      isDocumentHidden: () => suspendWhenHidden && typeof document !== 'undefined' && document.hidden,
      onSyncData: refresh,
      onSyncFocus: refreshFocus,
    });
    const onVisibilityChange = () => {
      if (suspendWhenHidden && typeof document !== 'undefined' && !document.hidden) gate.notifyVisible();
    };
    const onWindowFocus = () => gate.notifyVisible();
    if (suspendWhenHidden && typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibilityChange);
    if (suspendWhenHidden && typeof window !== 'undefined') window.addEventListener('focus', onWindowFocus);
    const dataSubscription = onNative('data-changed', () => gate.notifyDataChanged()).catch(reason => {
        if (active) setError(`无法监听数据变化：${String(reason)}`);
        return () => {};
    });
    const subscriptions = [dataSubscription];
    if (suspendWhenHidden) {
      subscriptions.push(
        onNative('window-hidden', () => gate.notifyHidden()).catch(() => () => {}),
        onNative('window-shown', () => gate.notifyVisible()).catch(() => () => {}),
      );
    }
    if (watchFocus) subscriptions.push(onNative('focus-changed', () => gate.notifyFocusChanged()).catch(reason => {
      if (active) setError(`无法监听专注变化：${String(reason)}`);
      return () => {};
    }));
    void dataSubscription.then(refresh);
    return () => {
      active = false;
      if (suspendWhenHidden && typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibilityChange);
      if (suspendWhenHidden && typeof window !== 'undefined') window.removeEventListener('focus', onWindowFocus);
      for (const subscription of subscriptions) void subscription.then(stop => stop());
    };
  }, [accept, observe, reload, suspendWhenHidden, watchFocus]);

  const dispatch = useCallback(async (operation: V2Operation, expectedGeneration?: number) => {
    const generation = expectedGeneration ?? current.current?.generation;
    try {
      if (generation === undefined) throw new Error('请等数据载入后再操作。');
      const result = await applyOperation(generation, operation);
      accept(result.snapshot);
      if (!result.applied) throw new Error(result.error || '操作未保存，请重新确认后再试。');
      setError('');
      return result.snapshot;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      throw reason;
    }
  }, [accept]);

  const mutate = useCallback(async (operation: V2Operation, expectedGeneration?: number) => {
    try { await dispatch(operation, expectedGeneration); return true; }
    catch { return false; }
  }, [dispatch]);

  return { snapshot, error, dispatch, mutate, reload, retryLoad, retrying, clearError: () => setError('') };
}
