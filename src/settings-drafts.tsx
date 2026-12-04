import { createContext, useContext, useLayoutEffect, useMemo, useSyncExternalStore } from 'react';
import type { SettingsDrafts, Snapshot, V2Operation } from './types';
import type { AiSuggestion } from './ai-client';

type Slot = keyof SettingsDrafts;
type Dispatch = (operation: V2Operation, generation: number) => Promise<Snapshot>;
type SetDraft = <K extends Slot>(slot: K, value: SettingsDrafts[K] | ((previous: SettingsDrafts[K]) => SettingsDrafts[K])) => void;
type DraftStore = {
  drafts: SettingsDrafts;
  error: string;
  recentSuggestions: Partial<Record<Slot, { service: string; items: AiSuggestion[] }>>;
  setDraft: SetDraft;
  flush: () => Promise<void>;
};

export const SettingsDraftContext = createContext<DraftStore | null>(null);

export function useSettingsDrafts() {
  const context = useContext(SettingsDraftContext);
  if (!context) throw new Error('设置草稿尚未初始化。');
  return context;
}

function createStore(initial: SettingsDrafts, generation: number | undefined, dispatch: Dispatch) {
  let state = { drafts: initial, error: '' };
  // 同一资料库的设置页反复打开时仍能避重；切换资料库或退出即释放。
  const recentSuggestions: DraftStore['recentSuggestions'] = {};
  let active = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writing: Promise<void> | undefined;
  const pending = new Set<Slot>();
  const listeners = new Set<() => void>();
  const publish = (drafts: SettingsDrafts, error: string) => {
    state = { drafts, error };
    listeners.forEach(listener => listener());
  };
  const flush = (): Promise<void> => {
    clearTimeout(timer);
    // 旧队列清错反馈时可能排入清草稿；等待它结束后，还须落盘新排入的内容。
    if (writing) return writing.then(() => flush());
    if (!active || generation === undefined || !pending.size) return Promise.resolve();
    const drain = async () => {
      while (active && pending.size) {
        const slot = pending.values().next().value!;
        const value = state.drafts[slot];
        const snapshot = await dispatch({ type: 'setSettingsDraft', slot, draft: value ?? null }, generation);
        if (snapshot.saveError) throw new Error(snapshot.saveError);
        // 写盘期间继续输入时，下一轮提交同一槽位的最新内容。
        if (state.drafts[slot] === value) pending.delete(slot);
      }
      if (active && state.error) publish(state.drafts, '');
    };
    writing = drain().catch((reason: unknown) => {
      if (active) publish(state.drafts, reason instanceof Error ? reason.message : String(reason));
      throw reason;
    }).finally(() => { writing = undefined; });
    return writing;
  };
  const setDraft: SetDraft = (slot, next) => {
    if (!active || generation === undefined) return;
    const previous = state.drafts[slot];
    let draft = typeof next === 'function' ? next(previous) : next;
    if (draft && 'composer' in draft && draft.composer && !Object.values(draft.composer).some(Boolean)) {
      draft = { ...draft, composer: undefined };
    }
    if (draft && !Object.values(draft).some(value => value !== undefined)) draft = undefined;
    if (draft === previous || JSON.stringify(draft) === JSON.stringify(previous)) return;
    const updated = { ...state.drafts };
    if (draft) updated[slot] = draft;
    else {
      delete updated[slot];
      // 清空输入以开始下一款时，仍需记得刚给过的建议。主动放弃草稿才清除它。
      if (slot !== 'shell' || next === undefined) delete recentSuggestions[slot];
    }
    pending.add(slot);
    publish(updated, state.error);
    clearTimeout(timer);
    timer = setTimeout(() => { void flush().catch(() => undefined); }, 250);
  };
  return {
    setDraft, flush, recentSuggestions, read: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    attach() {
      active = true;
      return () => { active = false; clearTimeout(timer); };
    },
  };
}

export function useSettingsDraftStore(snapshot: Snapshot | null, dispatch: Dispatch): DraftStore {
  const generation = snapshot?.generation;
  // 同一资料库的快照也会由其他窗口刷新；只在进入资料库时还原一次表单。
  const store = useMemo(() => createStore(snapshot?.workspace.settingsDrafts ?? {}, generation, dispatch), [generation, dispatch]);
  useLayoutEffect(() => store.attach(), [store]);
  const state = useSyncExternalStore(store.subscribe, store.read);
  return useMemo(() => ({ ...state, recentSuggestions: store.recentSuggestions, setDraft: store.setDraft, flush: store.flush }), [state, store]);
}
