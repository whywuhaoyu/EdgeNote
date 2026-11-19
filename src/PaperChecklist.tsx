import { useId, useRef, useState } from 'react';
import type { Entry } from './types';
import { Icon } from './icons';

export type PaperRows = NonNullable<Entry['checklist']>;

type Props = {
  rows: PaperRows;
  edit?: boolean;
  allowAdd?: boolean;
  disabled?: boolean;
  onChange: (rows: PaperRows) => void | boolean | Promise<boolean>;
};

export function PaperChecklist({ rows, edit, allowAdd = edit, disabled, onChange }: Props) {
  const [newText, setNewText] = useState('');
  const submitting = useRef(false);
  const add = async () => {
    const submitted = newText;
    if (!submitted.trim() || disabled || submitting.current) return;
    submitting.current = true;
    try {
      const accepted = await onChange([...rows, { id: crypto.randomUUID(), text: submitted.trim(), done: false }]);
      if (accepted !== false) setNewText(current => current === submitted ? '' : current);
    } finally {
      submitting.current = false;
    }
  };
  if (!allowAdd && !rows.length) return null;
  return <section className="paper-checklist" aria-label="纸笺清单" onPointerDown={event => event.stopPropagation()}>
    <small>清单 · {rows.filter(row => row.done).length}/{rows.length}</small>
    {rows.map(row => <div className="paper-check-row" key={row.id}>
      <label><input type="checkbox" checked={row.done} disabled={disabled}
        onChange={event => onChange(rows.map(value => value.id === row.id ? { ...value, done: event.target.checked } : value))} /><span>{row.text}</span></label>
      {edit && <button className="icon-button small" type="button" aria-label={`移除清单项：${row.text}`} disabled={disabled}
        onClick={() => onChange(rows.filter(value => value.id !== row.id))}><Icon name="close" size={13} /></button>}
    </div>)}
    {allowAdd && <div className="paper-check-add"><input aria-label="新清单项" value={newText} placeholder="添加清单项…" disabled={disabled} maxLength={500}
      onChange={event => setNewText(event.target.value)} onBlur={event => {
        if (event.relatedTarget !== event.currentTarget.nextElementSibling) add();
      }} onKeyDown={event => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); event.stopPropagation(); add(); }
      }} /><button type="button" className="icon-button small" disabled={!newText.trim() || disabled} aria-label="添加清单项" onClick={add}><Icon name="plus" size={15} /></button></div>}
  </section>;
}

export function PaperTags({ tags, onChange }: { tags: string[]; onChange: (tags: string[]) => void }) {
  const inputId = useId();
  const [value, setValue] = useState('');
  const add = () => {
    const parts = value.split(/[,，、\s#]+/u).filter(Boolean);
    if (!parts.length) return;
    onChange([...new Set([...tags, ...parts])]);
    setValue('');
  };
  return <div className="paper-tag-editor"><label htmlFor={inputId}>标签</label><div className="paper-tag-field">{tags.map(tag =>
    <button key={tag} type="button" className="entry-tag" aria-label={`移除标签：${tag}`} onClick={() => onChange(tags.filter(existing => existing !== tag))}>#{tag} ×</button>)}
    <input id={inputId} value={value} aria-label="添加标签" placeholder="输入标签，回车添加" maxLength={64} onChange={event => setValue(event.target.value)}
      onBlur={add} onKeyDown={event => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); add(); }
      }} /></div></div>;
}
