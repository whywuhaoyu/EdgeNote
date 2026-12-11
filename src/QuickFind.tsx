import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  closeQuickFind,
  exportMarkdownVault,
  getQuickFindRequest,
  isDesktop,
  navigateQuickFind,
  onNative,
  presentQuickFind,
  runtimeStatus,
  searchEntriesFts,
  setClickThrough,
  setHoverPaused,
  type FtsSearchHit,
  type QuickFindRequest,
  type RuntimeStatus,
} from './api';
import { filterPaletteCommands, isCommandQuery, stripCommandPrefix, type PaletteCommand, type PaletteIcon } from './command-palette';
import { useAppConfirmation } from './AppConfirmation';
import { Icon } from './icons';
import { islandThemeStyle, islandThemeTone, windowTheme } from './island-appearance';
import { createQuickFindIndex, searchQuickFind } from './quick-find-search';
import { useSnapshot } from './state';
import type { QuickFindTarget } from './types';
import './quick-find.css';

const destinations = [
  { section: 'today', title: '今日纸笺', icon: 'calendar' },
  { section: 'all', title: '全部纸笺', icon: 'folderOpen' },
  { section: 'calendar', title: '月历', icon: 'calendar' },
  { section: 'settings', title: '偏好设置', icon: 'settings' },
] as const;

const resultListId = 'quick-find-results';
const resultLimit = 40;
const viewLimit = 8;
const shortUpdateDate = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
});
const fullUpdateDate = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
const titleKey = (title: string) => title.normalize('NFKC').toLocaleLowerCase('zh-CN');

type PaletteChoice = {
  key: string;
  title: string;
  rank: number;
  icon: PaletteIcon | 'filter';
  category: string;
  archived: boolean;
  snippet: string;
  badge?: string;
  updatedAt?: number;
  target?: QuickFindTarget;
  command?: PaletteCommand;
};

function highlighted(text: string, expression: RegExp | null) {
  return expression ? text.split(expression).map((part, index) => index % 2 ? <mark key={index}>{part}</mark> : part) : text;
}

export default function QuickFind() {
  const [request, setRequest] = useState<QuickFindRequest | null>(null);
  const [listening, setListening] = useState(false);
  const [syncIssue, setSyncIssue] = useState('');
  useEffect(() => {
    if (!isDesktop) return;
    let active = true;
    let events = 0;
    const receive = (next: QuickFindRequest | null) => {
      if (!active) return;
      ++events;
      setRequest(next);
    };
    const subscriptions = [
      onNative<QuickFindRequest>('quick-find-shown', receive),
      onNative('quick-find-hidden', () => receive(null)),
    ].map(subscription => subscription.catch(() => {
      if (active) setSyncIssue('无法同步定位窗口，请重新打开。');
      return () => {};
    }));
    void Promise.all(subscriptions).then(async () => {
      if (!active) return;
      setListening(true);
      const observed = events;
      const pending = await getQuickFindRequest();
      if (active && events === observed) setRequest(pending);
    }).catch(reason => { if (active) setSyncIssue(String(reason)); });
    return () => {
      active = false;
      for (const subscription of subscriptions) void subscription.then(unlisten => unlisten());
    };
  }, []);
  if (isDesktop && (!listening || !request)) return null;
  return <QuickFindContent key={request?.requestId} request={request} syncIssue={syncIssue} />;
}

function QuickFindContent({ request, syncIssue }: { request: QuickFindRequest | null; syncIssue: string }) {
  const { showToast } = useAppConfirmation();
  const { snapshot, dispatch, error: storeError } = useSnapshot();
  const [query, setQuery] = useState('');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<RuntimeStatus | null>(null);
  const [ftsHits, setFtsHits] = useState<FtsSearchHit[] | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const pending = useRef(false);
  const session = useRef(0);
  const ftsTicket = useRef(0);
  const priorGeneration = useRef<number>();

  useEffect(() => {
    if (!isDesktop) return;
    let active = true;
    void runtimeStatus().then(next => { if (active) setStatus(next); }).catch(() => undefined);
    return () => { active = false; };
  }, [request?.requestId]);

  const commandMode = isCommandQuery(query);
  const searching = !commandMode && !!query.trim();
  const rawTerm = commandMode ? stripCommandPrefix(query) : query.trim().replace(/^[#＃]\s*/u, '');
  const highlight = rawTerm ? new RegExp(`(${rawTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'iu') : null;

  const items = snapshot?.data.items;
  const categories = snapshot?.data.categories;
  const searchIndex = useMemo(() => items && categories ? createQuickFindIndex(items, categories) : null, [items, categories]);
  const localMatches = useMemo(
    () => searching && searchIndex ? searchQuickFind(searchIndex, query, includeArchived) : [],
    [searching, searchIndex, query, includeArchived],
  );

  useEffect(() => {
    const trimmed = query.trim();
    if (!isDesktop || commandMode || !trimmed || trimmed.startsWith('#') || trimmed.startsWith('＃')) {
      ++ftsTicket.current;
      setFtsHits(null);
      return;
    }
    const ticket = ++ftsTicket.current;
    const timer = window.setTimeout(() => {
      void searchEntriesFts(trimmed, includeArchived, resultLimit)
        .then(hits => { if (ftsTicket.current === ticket) setFtsHits(hits.length ? hits : null); })
        .catch(() => { if (ftsTicket.current === ticket) setFtsHits(null); });
    }, 120);
    return () => { window.clearTimeout(timer); };
  }, [commandMode, includeArchived, query, snapshot?.generation, snapshot?.revision]);

  const generation = snapshot?.generation;
  const viewQuery = query.trim().normalize('NFKC').toLocaleLowerCase('zh-CN');
  const matchedViews = !commandMode && viewQuery && !viewQuery.startsWith('#')
    ? (snapshot?.data.savedViews ?? []).flatMap(view => {
      const name = view.name.normalize('NFKC').toLocaleLowerCase('zh-CN');
      return name.includes(viewQuery) ? [{ view, rank: name === viewQuery ? 1 : 3 }] : [];
    }).sort((left, right) => left.rank - right.rank)
    : [];

  const matchedCommands = useMemo(
    () => commandMode
      ? filterPaletteCommands(query, {
        settings: snapshot?.data.settings,
        clickThrough: status?.clickThrough,
        hoverPaused: status?.hoverPaused,
      })
      : [],
    [commandMode, query, snapshot?.data.settings, status?.clickThrough, status?.hoverPaused],
  );

  const viewChoices: PaletteChoice[] = generation === undefined ? [] : matchedViews.slice(0, viewLimit).map(({ view, rank }) => ({
    key: `view-${generation}-${view.id}`,
    title: view.name,
    rank,
    icon: 'filter',
    category: '常用视图',
    archived: false,
    snippet: '',
    target: { kind: 'savedView', id: view.id, generation },
  }));

  const entryChoices: PaletteChoice[] = useMemo(() => {
    if (generation === undefined || commandMode || !searching) return [];
    const byId = new Map<string, PaletteChoice>();
    const ftsOrder = new Map<string, { idx: number; hit: FtsSearchHit }>();
    if (ftsHits) {
      ftsHits.forEach((hit, idx) => ftsOrder.set(hit.id, { idx, hit }));
    }
    for (const match of localMatches) {
      const fts = ftsOrder.get(match.id);
      const rank = match.exactTitle
        ? 0
        : fts
          ? 1.5 + fts.idx * 0.001
          : 2.2;
      byId.set(match.id, {
        key: `entry-${generation}-${match.id}`,
        title: match.title,
        rank,
        icon: match.kind === 'task' ? 'check' : 'note',
        category: match.category,
        archived: match.archived,
        snippet: match.snippet || fts?.hit.snippet || '',
        updatedAt: match.updatedAt,
        target: { kind: 'entry', id: match.id, generation, includeArchived },
      });
    }
    if (ftsHits) {
      ftsHits.forEach((hit, idx) => {
        if (!byId.has(hit.id)) {
          byId.set(hit.id, {
            key: `entry-${generation}-${hit.id}`,
            title: hit.title,
            rank: 2.5 + idx * 0.001,
            icon: hit.kind === 'task' ? 'check' : 'note',
            category: hit.category,
            archived: hit.archived,
            snippet: hit.snippet,
            updatedAt: hit.updatedAt,
            target: { kind: 'entry', id: hit.id, generation, includeArchived },
          });
        }
      });
    }
    return [...byId.values()];
  }, [commandMode, ftsHits, generation, includeArchived, localMatches, searching]);

  const choices: PaletteChoice[] = commandMode
    ? matchedCommands.map((cmd, idx) => ({
      key: cmd.id,
      title: cmd.title,
      rank: idx,
      icon: cmd.icon,
      category: '命令',
      archived: false,
      snippet: cmd.subtitle,
      badge: cmd.badge,
      command: cmd,
    }))
    : searching
      ? [...entryChoices, ...viewChoices].sort((left, right) => left.rank - right.rank).slice(0, resultLimit)
      : destinations.map(({ section, title, icon }, idx) => ({
        key: section,
        title,
        rank: idx,
        icon,
        category: '',
        archived: false,
        snippet: '',
        target: { kind: 'section', section },
      }));

  const titleCounts = new Map<string, number>();
  for (const choice of choices) {
    if (choice.target?.kind !== 'entry') continue;
    const key = titleKey(choice.title);
    titleCounts.set(key, (titleCounts.get(key) ?? 0) + 1);
  }
  const selectedIndex = choices.findIndex(choice => choice.key === selected);
  const index = Math.max(0, selectedIndex);
  const activeChoice = choices[index];
  const showSelection = !!activeChoice && (searching || commandMode || selectedIndex >= 0);
  const activeOptionId = showSelection ? `quick-find-option-${index}` : undefined;

  useEffect(() => {
    const err = storeError || syncIssue;
    if (err) showToast({ message: err, tone: 'error', durationMs: 4200 });
  }, [storeError, syncIssue, showToast]);

  useLayoutEffect(() => {
    const focusSearch = () => input.current?.focus({ preventScroll: true });
    window.addEventListener('focus', focusSearch);
    focusSearch();
    if (request) {
      const attempt = session.current;
      void presentQuickFind(request.requestId).catch(reason => {
        if (session.current === attempt) showToast({ message: String(reason), tone: 'error', durationMs: 4200 });
      });
    }
    return () => {
      session.current++;
      window.removeEventListener('focus', focusSearch);
    };
  }, [request, showToast]);

  useLayoutEffect(() => {
    if (generation === undefined) return;
    if (priorGeneration.current !== undefined && generation !== priorGeneration.current) {
      setQuery('');
      setIncludeArchived(false);
      setSelected(null);
      showToast({ message: '资料库已切换，请重新搜索。', tone: 'warning', durationMs: 3600 });
    }
    priorGeneration.current = generation;
  }, [generation, showToast]);

  useLayoutEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [activeOptionId, activeChoice?.key, query]);

  const run = async (action: () => Promise<void>) => {
    if (pending.current) return;
    const currentSession = session.current;
    pending.current = true;
    setBusy(true);
    try { await action(); }
    catch (reason) {
      if (currentSession === session.current) {
        showToast({ message: reason instanceof Error ? reason.message : String(reason), tone: 'error', durationMs: 4200 });
      }
    } finally {
      if (currentSession === session.current) {
        pending.current = false;
        setBusy(false);
      }
    }
  };

  const executeChoice = async (choice: PaletteChoice) => {
    if (choice.target) {
      await navigateQuickFind(choice.target);
      return;
    }
    const command = choice.command;
    if (!command) return;
    const action = command.action;
    if (action.kind === 'openSection') {
      await navigateQuickFind({ kind: 'section', section: action.section });
      return;
    }
    if (action.kind === 'toggleClickThrough') {
      const next = await setClickThrough(!(status?.clickThrough ?? false));
      setStatus(prev => prev ? { ...prev, clickThrough: next } : prev);
      await closeQuickFind();
      return;
    }
    if (action.kind === 'toggleHoverPaused') {
      const next = await setHoverPaused(!(status?.hoverPaused ?? false));
      setStatus(prev => prev ? { ...prev, hoverPaused: next } : prev);
      await closeQuickFind();
      return;
    }
    if (action.kind === 'exportMarkdown') {
      const exported = await exportMarkdownVault();
      if (exported) {
        showToast({
          message: `已导出 ${exported.exportedNotes} 篇 Markdown（${exported.copiedAttachments} 个附件）`,
          tone: 'success',
          durationMs: 4800,
        });
      }
      return;
    }
    if (!snapshot || generation === undefined) {
      throw new Error('请等待资料库加载完成后再执行命令。');
    }
    if (action.kind === 'quickCreate') {
      const defaultCategory = action.entryKind === 'task'
        ? snapshot.data.defaultCategories?.task
        : snapshot.data.defaultCategories?.note;
      await dispatch({
        type: 'saveEntry',
        id: crypto.randomUUID(),
        expectedRevision: null,
        kind: action.entryKind,
        text: action.text,
        bodyFormat: 'markdown',
        categoryId: defaultCategory ?? null,
        tags: [],
        references: [],
        checklist: [],
        priority: 'normal',
        schedule: null,
      }, generation);
      await closeQuickFind();
      return;
    }
    const currentSettings = snapshot.data.settings;
    if (action.kind === 'setDock') {
      await dispatch({ type: 'setSettings', settings: { ...currentSettings, dock: action.dock } }, generation);
      await closeQuickFind();
      return;
    }
    if (action.kind === 'toggleAcrylic') {
      await dispatch({
        type: 'setSettings',
        settings: { ...currentSettings, realBackdropBlur: !currentSettings.realBackdropBlur },
      }, generation);
      await closeQuickFind();
      return;
    }
    if (action.kind === 'toggleCaptureExclusion') {
      await dispatch({
        type: 'setSettings',
        settings: { ...currentSettings, excludeFromCapture: !currentSettings.excludeFromCapture },
      }, generation);
      await closeQuickFind();
      return;
    }
    if (action.kind === 'toggleSpirit') {
      await dispatch({
        type: 'setSettings',
        settings: { ...currentSettings, floatingBallSpirit: !currentSettings.floatingBallSpirit },
      }, generation);
      await closeQuickFind();
      return;
    }
    if (action.kind === 'toggleSpiritProactiveMute') {
      await dispatch({
        type: 'setSettings',
        settings: { ...currentSettings, spiritProactiveMuted: !currentSettings.spiritProactiveMuted },
      }, generation);
      await closeQuickFind();
      return;
    }
    if (action.kind === 'setTheme') {
      await dispatch({
        type: 'setSettings',
        settings: { ...currentSettings, islandTheme: action.theme, activeNamedPalette: undefined },
      }, generation);
      await closeQuickFind();
    }
  };

  const changeQuery = (value: string) => {
    setQuery(value);
    setSelected(null);
  };

  const toggleCommandMode = () => {
    if (commandMode) {
      changeQuery(stripCommandPrefix(query));
    } else {
      changeQuery(`>${query.trimStart()}`);
    }
    requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
  };

  const handleKeys = (event: KeyboardEvent<HTMLElement>) => {
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      void run(closeQuickFind);
      return;
    }
    if (event.target !== input.current || event.altKey || event.ctrlKey || event.metaKey || !activeChoice) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      if (!event.repeat) void run(() => executeChoice(activeChoice));
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = showSelection ? index + (event.key === 'ArrowDown' ? 1 : -1)
        : event.key === 'ArrowDown' ? 0 : choices.length - 1;
      setSelected(choices[Math.max(0, Math.min(next, choices.length - 1))].key);
    }
  };

  const { theme, palette } = windowTheme(snapshot?.data.settings, request?.appearance);
  const noResults = (searching || commandMode) && !choices.length;
  const resultSummary = commandMode
    ? `${choices.length} 条可用命令`
    : choices.length >= resultLimit || matchedViews.length > viewChoices.length
      ? `显示前 ${choices.length} 项`
      : choices.length
        ? `命中 ${choices.length} 项${ftsHits ? ' · FTS5' : ''}`
        : snapshot ? '未命中结果' : '';

  return <main className="quick-find" data-testid="quick-find" data-command-mode={commandMode || undefined}
    data-tone={islandThemeTone(theme, palette)}
    data-rice-spec={theme === 'rice' && !palette || undefined}
    style={islandThemeStyle(theme, palette)} aria-labelledby="quick-find-heading" onKeyDown={handleKeys}>
    <header className="quick-find-header">
      <h1 id="quick-find-heading">
        <Icon name={commandMode ? 'spark' : 'search'} size={16} />
        {commandMode ? '全局命令面板' : '全局快速定位'}
      </h1>
      <button type="button" className="icon-button small quick-find-close" aria-label="关闭快速定位" disabled={busy}
        onClick={() => { void run(closeQuickFind); }}><Icon name="close" size={16} /></button>
    </header>
    <div className="quick-find-controls">
      <input ref={input} type="text" className="quick-find-search" role="combobox" value={query} aria-label="搜索纸笺或输入命令" autoComplete="off"
        aria-controls={resultListId} aria-expanded="true" aria-autocomplete="list" aria-activedescendant={activeOptionId}
        placeholder="搜索纸笺、#标签，或输入 > 执行快捷命令…" spellCheck={false} onChange={event => changeQuery(event.target.value)}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} />
      <button type="button" className="quick-find-mode-chip" aria-pressed={commandMode}
        title="切换命令面板模式（也可直接输入 >）" onMouseDown={e => e.preventDefault()} onClick={toggleCommandMode}>
        &gt; 命令
      </button>
      {!commandMode && <label className="quick-find-archive" onClick={event => {
        if (!event.detail) return;
        const archive = event.currentTarget;
        requestAnimationFrame(() => {
          if (archive.contains(document.activeElement)) input.current?.focus({ preventScroll: true });
        });
      }}><input type="checkbox" checked={includeArchived} onChange={event => {
        setIncludeArchived(event.target.checked); setSelected(null);
      }} />含归档</label>}
    </div>
    <section className="quick-find-content" data-empty={noResults || undefined} aria-labelledby="quick-find-group">
      <h2 id="quick-find-group" className={noResults ? 'sr-only' : undefined}>
        {commandMode ? '快捷命令（支持 >待办 内容 / >纸笺 内容 直建）' : searching ? '搜索结果' : '常用入口'}
      </h2>
      <div ref={list} id={resultListId} className="quick-find-list" data-results={searching || commandMode || undefined}
        role="listbox" aria-labelledby="quick-find-group" aria-busy={busy}>
        {choices.map((choice, row) => {
          const updated = choice.updatedAt !== undefined && Number.isFinite(choice.updatedAt) &&
            (titleCounts.get(titleKey(choice.title)) ?? 0) > 1 ? new Date(choice.updatedAt) : null;
          return <div id={`quick-find-option-${row}`} key={choice.key} className="quick-find-row"
            role="option" aria-selected={showSelection && row === index} aria-disabled={busy || undefined}
            onMouseDown={event => { event.preventDefault(); }} onClick={() => { void run(() => executeChoice(choice)); }}>
            <span className={`quick-find-row-icon${choice.icon === 'check' ? ' quick-find-task-icon' : ''}`}>
              <Icon name={choice.icon} size={choice.icon === 'check' ? 11 : 15} />
            </span>
            <span className="quick-find-row-content"><span className="quick-find-row-title">{highlighted(choice.title, highlight)}</span>
              {(choice.category || choice.snippet || updated) && <span className="quick-find-row-detail">
                {choice.category && !commandMode && <span className="quick-find-row-meta">{choice.archived && '归档 · '}{choice.category}</span>}
                {choice.category && !commandMode && choice.snippet && <span aria-hidden="true">·</span>}
                {choice.snippet && <span className="quick-find-row-snippet">{highlighted(choice.snippet, highlight)}</span>}
                {updated && <time className="quick-find-row-updated" dateTime={updated.toISOString()}
                  title={`更新于 ${fullUpdateDate.format(updated)}`} aria-label={`更新于 ${fullUpdateDate.format(updated)}`}>{shortUpdateDate.format(updated)}</time>}
              </span>}
            </span>
            {choice.badge && <span className="quick-find-row-badge">{choice.badge}</span>}
          </div>;
        })}
      </div>
      {noResults && <div className="quick-find-empty" role="status">
        {!snapshot ? <p>{storeError ? '暂时无法读取资料库。' : '正在读取资料库…'}</p> : <>
          <p>{commandMode ? '未找到匹配命令' : '没有找到相关纸笺或视图'}</p>
          <small>{commandMode ? '试试输入 >悬浮球、>穿透、>毛玻璃、>导出md 或 >待办 事项内容。' : includeArchived ? '试试换一个关键词，或输入 > 切换命令模式。' : '换一个关键词，勾选含归档，或输入 > 执行快捷命令。'}</small>
        </>}
      </div>}
    </section>
    <footer className="quick-find-footer">
      <span className="quick-find-count" aria-hidden={noResults || undefined}>{(searching || commandMode) && resultSummary}</span>
      <div className="quick-find-keys">
        <span><kbd>&gt;</kbd>命令</span>
        <span><kbd>↑</kbd><kbd>↓</kbd>选择</span>
        <span><kbd>↵</kbd>{commandMode ? '执行' : '定位'}</span>
        <span><kbd>Esc</kbd>关闭</span>
      </div>
    </footer>
  </main>;
}
