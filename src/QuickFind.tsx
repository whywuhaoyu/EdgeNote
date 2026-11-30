import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { closeQuickFind, getQuickFindRequest, isDesktop, navigateQuickFind, onNative, presentQuickFind, type QuickFindRequest } from './api';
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
] as const;

const resultListId = 'quick-find-results';
const resultLimit = 40;
const viewLimit = 8;
const shortUpdateDate = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
});
const fullUpdateDate = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
const titleKey = (title: string) => title.normalize('NFKC').toLocaleLowerCase('zh-CN');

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
      // The first open can predate the event listeners. Later events supersede this reply.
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
  const { snapshot, error: storeError } = useSnapshot();
  const [query, setQuery] = useState('');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [issue, setIssue] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const pending = useRef(false);
  const session = useRef(0);
  const priorGeneration = useRef<number>();

  const items = snapshot?.data.items;
  const categories = snapshot?.data.categories;
  const searchIndex = useMemo(() => items && categories ? createQuickFindIndex(items, categories) : null, [items, categories]);
  const searching = !!query.trim();
  const term = query.trim().replace(/^[#＃]\s*/u, '');
  const highlight = term ? new RegExp(`(${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'iu') : null;
  const matches = useMemo(() => searching && searchIndex ? searchQuickFind(searchIndex, query, includeArchived) : [],
    [searching, searchIndex, query, includeArchived]);
  const generation = snapshot?.generation;
  const viewQuery = query.trim().normalize('NFKC').toLocaleLowerCase('zh-CN');
  const matchedViews = viewQuery && !viewQuery.startsWith('#')
    ? (snapshot?.data.savedViews ?? []).flatMap(view => {
      const name = view.name.normalize('NFKC').toLocaleLowerCase('zh-CN');
      return name.includes(viewQuery) ? [{ view, rank: name === viewQuery ? 1 : 3 }] : [];
    }).sort((left, right) => left.rank - right.rank)
    : [];
  const viewChoices = generation === undefined ? [] : matchedViews.slice(0, viewLimit).map(({ view, rank }) => ({
    key: `view-${generation}-${view.id}`,
    title: view.name,
    rank,
    icon: 'filter' as const,
    category: '常用视图',
    archived: false,
    snippet: '',
    updatedAt: undefined,
    target: { kind: 'savedView', id: view.id, generation } satisfies QuickFindTarget,
  }));
  const entryChoices = generation === undefined ? [] : matches.map(match => ({
    key: `entry-${generation}-${match.id}`,
    title: match.title,
    rank: match.exactTitle ? 0 : 2,
    icon: match.kind === 'task' ? 'check' as const : 'note' as const,
    category: match.category,
    archived: match.archived,
    snippet: match.snippet,
    updatedAt: match.updatedAt,
    target: { kind: 'entry', id: match.id, generation, includeArchived } satisfies QuickFindTarget,
  }));
  const choices = searching ? [...entryChoices, ...viewChoices].sort((left, right) => left.rank - right.rank).slice(0, resultLimit)
    : destinations.map(({ section, title, icon }) => ({
    key: section, title, icon, category: '', archived: false, snippet: '', updatedAt: undefined,
    target: { kind: 'section', section } satisfies QuickFindTarget,
  }));
  const titleCounts = new Map<string, number>();
  for (const choice of choices) {
    if (choice.target.kind !== 'entry') continue;
    const key = titleKey(choice.title);
    titleCounts.set(key, (titleCounts.get(key) ?? 0) + 1);
  }
  const selectedIndex = choices.findIndex(choice => choice.key === selected);
  const index = Math.max(0, selectedIndex);
  const activeChoice = choices[index];
  const showSelection = !!activeChoice && (searching || selectedIndex >= 0);
  const activeOptionId = showSelection ? `quick-find-option-${index}` : undefined;

  useLayoutEffect(() => {
    const focusSearch = () => input.current?.focus({ preventScroll: true });
    window.addEventListener('focus', focusSearch);
    focusSearch();
    if (request) {
      const attempt = session.current;
      setIssue('');
      void presentQuickFind(request.requestId).catch(reason => {
        if (session.current === attempt) setIssue(String(reason));
      });
    }
    return () => {
      session.current++;
      window.removeEventListener('focus', focusSearch);
    };
  }, [request]);

  useLayoutEffect(() => {
    if (generation === undefined) return;
    if (priorGeneration.current !== undefined && generation !== priorGeneration.current) {
      setQuery('');
      setIncludeArchived(false);
      setSelected(null);
      setIssue('资料库已切换，请重新搜索。');
    }
    priorGeneration.current = generation;
  }, [generation]);

  useLayoutEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [activeOptionId, activeChoice?.key, query]);

  const run = async (action: () => Promise<void>) => {
    if (pending.current) return;
    const request = session.current;
    pending.current = true;
    setBusy(true);
    setIssue('');
    try { await action(); }
    catch (reason) {
      if (request === session.current) setIssue(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (request === session.current) {
        pending.current = false;
        setBusy(false);
      }
    }
  };

  const changeQuery = (value: string) => {
    setQuery(value);
    setSelected(null);
    setIssue('');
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
      if (!event.repeat) void run(() => navigateQuickFind(activeChoice.target));
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = showSelection ? index + (event.key === 'ArrowDown' ? 1 : -1)
        : event.key === 'ArrowDown' ? 0 : choices.length - 1;
      setSelected(choices[Math.max(0, Math.min(next, choices.length - 1))].key);
    }
  };

  const { theme, palette } = windowTheme(snapshot?.data.settings, request?.appearance);
  const error = issue || storeError || syncIssue;
  const noResults = searching && !choices.length;
  const resultSummary = choices.length >= resultLimit || matchedViews.length > viewChoices.length
    ? `显示前 ${choices.length} 项` : choices.length ? `命中 ${choices.length} 项`
    : snapshot ? '未命中结果' : '';

  return <main className="quick-find" data-testid="quick-find" data-tone={islandThemeTone(theme, palette)}
    data-rice-spec={theme === 'rice' && !palette || undefined}
    style={islandThemeStyle(theme, palette)} aria-labelledby="quick-find-heading" onKeyDown={handleKeys}>
    <header className="quick-find-header">
      <h1 id="quick-find-heading"><Icon name="search" size={16} />全局快速定位</h1>
      <button type="button" className="icon-button small quick-find-close" aria-label="关闭快速定位" disabled={busy}
        onClick={() => { void run(closeQuickFind); }}><Icon name="close" size={16} /></button>
    </header>
    <div className="quick-find-controls">
      <input ref={input} type="text" className="quick-find-search" role="combobox" value={query} aria-label="搜索纸笺" autoComplete="off"
        aria-controls={resultListId} aria-expanded="true" aria-autocomplete="list" aria-activedescendant={activeOptionId}
        placeholder="搜索纸笺或常用视图…" spellCheck={false} onChange={event => changeQuery(event.target.value)}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} />
      <label className="quick-find-archive" onClick={event => {
        if (!event.detail) return;
        const archive = event.currentTarget;
        requestAnimationFrame(() => {
          if (archive.contains(document.activeElement)) input.current?.focus({ preventScroll: true });
        });
      }}><input type="checkbox" checked={includeArchived} onChange={event => {
        setIncludeArchived(event.target.checked); setSelected(null); setIssue('');
      }} />含归档</label>
    </div>
    <section className="quick-find-content" data-empty={noResults || undefined} aria-labelledby="quick-find-group">
      <h2 id="quick-find-group" className={noResults ? 'sr-only' : undefined}>{searching ? '搜索结果' : '常用入口'}</h2>
      <div ref={list} id={resultListId} className="quick-find-list" data-results={searching || undefined}
        role="listbox" aria-labelledby="quick-find-group" aria-busy={busy}>
        {choices.map((choice, row) => {
          const updated = choice.updatedAt !== undefined && Number.isFinite(choice.updatedAt) &&
            (titleCounts.get(titleKey(choice.title)) ?? 0) > 1 ? new Date(choice.updatedAt) : null;
          return <div id={`quick-find-option-${row}`} key={choice.key} className="quick-find-row"
            role="option" aria-selected={showSelection && row === index} aria-disabled={busy || undefined}
            onMouseDown={event => { event.preventDefault(); }} onClick={() => { void run(() => navigateQuickFind(choice.target)); }}>
            <span className={`quick-find-row-icon${choice.icon === 'check' ? ' quick-find-task-icon' : ''}`}>
              <Icon name={choice.icon} size={choice.icon === 'check' ? 11 : 15} />
            </span>
            <span className="quick-find-row-content"><span className="quick-find-row-title">{highlighted(choice.title, highlight)}</span>
              {(choice.category || choice.snippet || updated) && <span className="quick-find-row-detail">
                {choice.category && <span className="quick-find-row-meta">{choice.archived && '归档 · '}{choice.category}</span>}
                {choice.category && choice.snippet && <span aria-hidden="true">·</span>}
                {choice.snippet && <span className="quick-find-row-snippet">{highlighted(choice.snippet, highlight)}</span>}
                {updated && <time className="quick-find-row-updated" dateTime={updated.toISOString()}
                  title={`更新于 ${fullUpdateDate.format(updated)}`} aria-label={`更新于 ${fullUpdateDate.format(updated)}`}>{shortUpdateDate.format(updated)}</time>}
              </span>}
            </span>
          </div>;
        })}
      </div>
      {noResults && <div className="quick-find-empty" role="status">
        {!snapshot ? <p>{storeError ? '暂时无法读取资料库。' : '正在读取资料库…'}</p> : <>
          <p>没有找到相关纸笺或视图</p>
          <small>{includeArchived ? '试试换一个关键词。' : '换一个关键词，或勾选含归档。'}</small>
        </>}
      </div>}
    </section>
    {error && <p className="quick-find-issue" role="alert">{error}</p>}
    <footer className="quick-find-footer">
      <span className="quick-find-count" aria-hidden={noResults || undefined}>{searching && resultSummary}</span>
      <div className="quick-find-keys">
        <span><kbd>↑</kbd><kbd>↓</kbd>选择</span>
        <span><kbd>↵</kbd>回车定位</span>
        <span><kbd>Esc</kbd>关闭</span>
      </div>
    </footer>
  </main>;
}
