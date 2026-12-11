import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from './icons';
import { builtInTemplates, searchTemplates } from './templates';
import type { Category, DefaultCategories, EntryTemplate } from './types';
import './templates.css';

export default function TemplatePicker({ templates, categories, defaultCategories, disabled, textOnly, label = '插入模板', shortLabel, onApply }: {
  templates: readonly EntryTemplate[];
  categories: readonly Category[];
  defaultCategories?: DefaultCategories;
  disabled?: boolean;
  textOnly?: boolean;
  label?: string;
  shortLabel?: string;
  onApply: (template: EntryTemplate) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [showPresets, setShowPresets] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const missing = builtInTemplates.filter(preset => !templates.some(item =>
    item.id === preset.id || item.name.trim().toLowerCase() === preset.name.toLowerCase()));
  const shown = searchTemplates(showPresets ? missing : templates, query);

  const toggle = (value: boolean) => {
    setOpen(value);
    if (value) { setQuery(''); setError(''); setShowPresets(!templates.length && Boolean(missing.length)); }
  };
  useLayoutEffect(() => {
    const node = dialog.current;
    const button = trigger.current;
    if (!open || !node || !button) return;
    node.showModal();
    const place = () => {
      const anchor = button.getBoundingClientRect();
      const edge = 8;
      const gap = 5;
      const above = anchor.top - edge - gap;
      const below = innerHeight - anchor.bottom - edge - gap;
      const lift = below < 265 && above > below;
      node.style.setProperty('--template-room', `${Math.max(96, lift ? above : below)}px`);
      const { width, height } = node.getBoundingClientRect();
      node.style.left = `${Math.max(edge, Math.min(anchor.left, innerWidth - width - edge))}px`;
      node.style.top = `${Math.max(edge, Math.min(lift ? anchor.top - gap - height : anchor.bottom + gap, innerHeight - height - edge))}px`;
    };
    const observer = new ResizeObserver(place);
    observer.observe(node);
    window.addEventListener('resize', place);
    place();
    search.current?.focus({ preventScroll: true });
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
      node.close();
      if (trigger.current?.isConnected) trigger.current.focus({ preventScroll: true });
    };
  }, [open]);

  const choose = (item: EntryTemplate) => {
    try { onApply(item); toggle(false); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  };

  return <>
    <button ref={trigger} type="button" className="plain-button template-trigger" aria-label={label}
      title={label} aria-haspopup="dialog" aria-expanded={open} disabled={disabled} onClick={() => toggle(true)}>
      <Icon name="copy" size={14} /><span>{shortLabel ?? label}</span>
    </button>
    {open && <dialog ref={dialog} className="template-picker" aria-labelledby={id}
      onClick={event => { if (event.target === event.currentTarget) toggle(false); }}
      onKeyDown={event => { event.stopPropagation(); }}
      onCancel={event => { if (event.target !== event.currentTarget) return; event.preventDefault(); event.stopPropagation(); toggle(false); }}>
      <div className="template-picker-sheet">
        <header><h2 id={id}>插入模板</h2>
          <button type="button" className="icon-button small" aria-label="关闭模板选择" onClick={() => toggle(false)}><Icon name="close" size={15} /></button>
        </header>
        <label className="template-search"><Icon name="search" size={15} /><input ref={search} type="search" value={query}
          aria-label="搜索模板" placeholder="搜索模板…" onChange={event => { setQuery(event.target.value); setError(''); }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === 'ArrowDown' || event.key === 'Enter') {
              event.preventDefault();
              const first = results.current?.querySelector('button');
              if (event.key === 'Enter') first?.click();
              else first?.focus();
            }
          }} /></label>
        {missing.length > 0 && <button type="button" className="plain-button template-picker-presets"
          aria-pressed={showPresets} onClick={() => { setShowPresets(!showPresets); setError(''); }}>
          {showPresets ? '返回我的模板' : '查看内置模板'}
        </button>}
        <div ref={results} className="template-options" role="group" aria-label="可用模板" onKeyDown={event => {
          if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const buttons = [...event.currentTarget.querySelectorAll('button')];
          const current = buttons.indexOf(event.target as HTMLButtonElement);
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
            current + (event.key === 'ArrowDown' ? 1 : -1);
          if (next < 0) search.current?.focus();
          else buttons[next]?.focus();
        }}>
          <TemplateRows templates={shown} categories={categories} defaultCategories={defaultCategories} onSelect={choose} />
          {!shown.length && <p className="template-empty">{query ? '没有匹配的模板。' : '还没有模板，可在设置的「纸笺模板」中创建。'}</p>}
        </div>
        {(error || textOnly) && <p className="template-picker-hint" role={error ? 'alert' : undefined}>
          {error || '有内容时仅插入正文。光标在标题时，正文追加到文末。'}
        </p>}
      </div>
    </dialog>}
  </>;
}

export function TemplateRows({ templates, categories, defaultCategories, selectedId, disabled, onSelect }: {
  templates: readonly EntryTemplate[];
  categories: readonly Category[];
  defaultCategories?: DefaultCategories;
  selectedId?: string;
  disabled?: boolean;
  onSelect: (template: EntryTemplate) => void;
}) {
  const categoryNames = new Map(categories.map(category => [category.id, category.name]));
  const favorite = templates.filter(item => item.favorite);
  const others = templates.filter(item => !item.favorite);
  const rows = (items: EntryTemplate[]) => items.map(item => {
    const categoryName = categoryNames.get(item.categoryId ?? '') ??
      categoryNames.get(defaultCategories?.[item.kind] ?? '') ?? '未分类';
    return <button type="button" className="template-option" key={item.id} disabled={disabled}
      aria-pressed={selectedId === undefined ? undefined : selectedId === item.id} onClick={() => onSelect(item)}>
      {selectedId !== undefined ? <>
        <span className="template-option-description"><span title={item.name}>{item.name}</span><small>{categoryName}</small></span>
        {item.favorite && <Icon name="bookmark" size={15} />}
      </> : <>
        <Icon name={item.favorite ? 'bookmark' : 'note'} size={15} />
        <span title={item.name}>{item.name}</span><small title={categoryName}>{categoryName}</small>
      </>}
    </button>;
  });
  return <>
    {favorite.length > 0 && <div className="template-option-group"><p>常用模板</p>{rows(favorite)}</div>}
    {others.length > 0 && <div className="template-option-group">{favorite.length > 0 && <p>其他模板</p>}{rows(others)}</div>}
  </>;
}
