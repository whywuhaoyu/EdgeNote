import { useLayoutEffect, useRef, useState } from 'react';
import type { ComponentProps, KeyboardEvent } from 'react';
import { Icon } from './icons';
import type { IslandCategoryPlacement } from './types';

type FeedTab = { id: string | null; name: string };
type CategoryIcon = ComponentProps<typeof Icon>['name'];

export function panelCategoryShortcuts<T extends { id: string | null }>(
  categories: readonly T[], active: string | null, occupied: readonly T[] = categories,
) {
  if (categories.length < 8) return categories;
  const first = (occupied.length ? occupied : categories).slice(0, 5);
  return categories.filter(category => first.includes(category) || category.id === active);
}

export default function IslandCategoryNav({ tabs, icons, counts, total, active, placement, locked, canCreate,
  directoryOpen, onDirectory, onSelect, onCreate }: {
  tabs: readonly FeedTab[];
  icons: ReadonlyMap<string, CategoryIcon>;
  counts: ReadonlyMap<string, number>;
  total: number;
  active: string | null;
  placement: IslandCategoryPlacement;
  locked: boolean;
  canCreate: boolean;
  directoryOpen: boolean;
  onDirectory: (open: boolean) => void;
  onSelect: (id: string | null) => void;
  onCreate: (trigger: HTMLButtonElement) => void;
}) {
  const tablist = useRef<HTMLDivElement>(null);
  const focusSelection = useRef(false);
  const all = tabs.map((tab, index) => ({
    ...tab, index, icon: tab.id === null ? 'board' as const : icons.get(tab.id) ?? 'folder',
    count: tab.id === null ? total : counts.get(tab.id) ?? 0,
  }));
  const categories = all.slice(1);
  const shortcuts = panelCategoryShortcuts(categories, active, categories.filter(tab => tab.count > 0));
  const useDirectory = shortcuts.length < categories.length;
  const visible = [all[0], ...shortcuts];

  useLayoutEffect(() => {
    const current = tablist.current?.querySelector<HTMLButtonElement>('[aria-selected=true]');
    current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (focusSelection.current && !directoryOpen) {
      focusSelection.current = false;
      current?.focus({ preventScroll: true });
    }
  }, [active, directoryOpen, placement]);

  function selectWithArrows(event: KeyboardEvent<HTMLDivElement>) {
    const [previous, next] = placement === 'top' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
    if (locked || ![previous, next, 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]')];
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
      (current + (event.key === next ? 1 : -1) + buttons.length) % buttons.length;
    buttons[index]?.focus();
    onSelect(visible[index].id);
  }

  return <div className="island-feed-nav" data-island-motion-part>
    <span className="island-feed-nav-title">分类</span>
    <div className="island-feed-tabs" ref={tablist} role="tablist" aria-label="纸笺面板分类"
      aria-orientation={placement === 'top' ? 'horizontal' : 'vertical'} onKeyDown={selectWithArrows}>
      {visible.map(tab => <button key={tab.id ?? ''} type="button" role="tab" id={`island-feed-tab-${tab.index}`}
        aria-controls="island-feed-panel" aria-selected={tab.id === active} aria-label={tab.name} title={tab.name}
        aria-description={`${tab.count} 项`} tabIndex={tab.id === active ? 0 : -1} disabled={locked} onClick={() => onSelect(tab.id)}>
        <Icon name={tab.icon} size={13} /><span className="island-category-name">{tab.name}</span><small aria-hidden="true">{tab.count}</small>
      </button>)}
    </div>
    {useDirectory && <button type="button" className="island-all-categories" aria-label="全部分类" title="查看和搜索全部分类"
      aria-haspopup="dialog" aria-expanded={directoryOpen} disabled={locked} onClick={() => onDirectory(true)}>
      <Icon name="search" size={13} /><span>全部分类</span>
    </button>}
    <button type="button" className="island-feed-add-category" aria-label="新建分类" title="新建分类" disabled={!canCreate}
      onClick={event => onCreate(event.currentTarget)}><Icon name="plus" size={13} /><span>新建分类</span></button>
    {directoryOpen && <CategoryDirectory tabs={all} active={active} locked={locked} onClose={() => onDirectory(false)}
      onSelect={id => { focusSelection.current = true; onSelect(id); onDirectory(false); }} />}
  </div>;
}

function CategoryDirectory({ tabs, active, locked, onSelect, onClose }: {
  tabs: readonly (FeedTab & { icon: CategoryIcon; count: number })[];
  active: string | null;
  locked: boolean;
  onSelect: (id: string | null) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const [query, setQuery] = useState('');
  const search = query.trim().toLocaleLowerCase();
  const matches = tabs.filter(tab => tab.name.toLocaleLowerCase().includes(search));

  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    field.current?.focus({ preventScroll: true });
    return () => node.close();
  }, []);

  return <dialog ref={dialog} className="category-dialog island-category-directory" aria-labelledby="island-directory-title"
    onCancel={event => { event.preventDefault(); if (!composing.current) onClose(); }}
    onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}>
    <header><h2 id="island-directory-title">全部分类</h2>
      <button type="button" className="icon-button small" aria-label="关闭全部分类" onClick={onClose}><Icon name="close" size={15} /></button>
    </header>
    <div className="island-directory-search"><Icon name="search" size={15} />
      <input ref={field} aria-label="搜索分类" placeholder="搜索分类…" value={query} onChange={event => setQuery(event.target.value)}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={event => {
          if (!matches.length || locked || event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === 'Enter' && search) { event.preventDefault(); onSelect(matches[0].id); }
          if (event.key === 'ArrowDown') { event.preventDefault(); list.current?.querySelector('button')?.focus(); }
        }} />
    </div>
    <div ref={list} className="island-directory-list" onKeyDown={event => {
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const rows = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
      const current = rows.indexOf(document.activeElement as HTMLButtonElement);
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 :
        Math.max(0, Math.min(rows.length - 1, current + (event.key === 'ArrowDown' ? 1 : -1)));
      rows[index]?.focus();
    }}>
      {matches.map(tab => <button key={tab.id ?? ''} type="button" aria-label={tab.name} title={tab.name}
        aria-description={`${tab.count} 项`} aria-pressed={tab.id === active} disabled={locked} onClick={() => onSelect(tab.id)}>
        <Icon name={tab.icon} size={15} /><span>{tab.name}</span><small>{tab.count}</small>
      </button>)}
      {!matches.length && <p role="status">没有匹配的分类</p>}
    </div>
  </dialog>;
}
