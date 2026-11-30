import { useId, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { Entry } from './types';
import { Icon } from './icons';

export type PaperRows = NonNullable<Entry['checklist']>;
type AddFieldDraft = { value: string; onChange: Dispatch<SetStateAction<string>> };

type Props = {
  rows: PaperRows;
  edit?: boolean;
  allowAdd?: boolean;
  disabled?: boolean;
  completion?: boolean;
  inputFirst?: boolean;
  hint?: string;
  addDraft?: AddFieldDraft;
  onChange: (rows: PaperRows) => void | boolean | Promise<boolean>;
};

export function PaperChecklist({ rows, edit, allowAdd = edit, disabled, completion = true, inputFirst, hint, addDraft, onChange }: Props) {
  const inputId = useId();
  const [localText, setLocalText] = useState('');
  const newText = addDraft?.value ?? localText;
  const setNewText = addDraft?.onChange ?? setLocalText;
  const input = useRef<HTMLInputElement>(null);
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
  const progress = `${rows.filter(row => row.done).length}/${rows.length}`;
  const addField = allowAdd && <div className={edit ? 'paper-add-field' : 'paper-check-add'} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) void add();
  }}><input ref={input} id={inputId} aria-label="新清单项" value={newText} placeholder="输入一个步骤…" disabled={disabled} maxLength={500}
    onChange={event => setNewText(event.target.value)} onKeyDown={event => {
      if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); event.stopPropagation(); add(); }
    }} /><button type="button" className={edit ? 'paper-add-button' : 'icon-button small'} disabled={!newText.trim() || disabled} aria-label="添加清单项" onClick={() => {
      void add();
      input.current?.focus();
    }}>{!inputFirst && <Icon name="plus" size={14} />}{edit && '添加'}</button></div>;
  return <section className={edit ? 'paper-checklist paper-checklist-editor' : 'paper-checklist'} aria-label="纸笺清单" onPointerDown={event => event.stopPropagation()}>
    {edit ? <div className="paper-editor-heading"><strong>{allowAdd ? <label htmlFor={inputId}>{inputFirst ? '预设清单步骤' : '清单'}</label> : '清单'}</strong>
      {rows.length > 0 && (completion ? <small>{progress} 已完成</small> : inputFirst && <small>已设 {rows.length} 步</small>)}</div> : <small>清单 · {progress}</small>}
    {hint && <small className="paper-checklist-hint">{hint}</small>}
    {inputFirst && addField}
    {rows.map(row => <div className="paper-check-row" key={row.id}>
      {completion ? <label><input type="checkbox" checked={row.done} disabled={disabled}
        onChange={event => onChange(rows.map(value => value.id === row.id ? { ...value, done: event.target.checked } : value))} /><span>{row.text}</span></label>
        : <span className="template-check-name">{row.text}</span>}
      {edit && <button className="icon-button small" type="button" aria-label={`移除清单项：${row.text}`} disabled={disabled}
        onClick={() => onChange(rows.filter(value => value.id !== row.id))}><Icon name="close" size={13} /></button>}
    </div>)}
    {!inputFirst && addField}
  </section>;
}

export function PaperTags({ tags, disabled, inputFirst, addDraft, onChange }: {
  tags: string[]; disabled?: boolean; inputFirst?: boolean; addDraft?: AddFieldDraft; onChange: (tags: string[]) => void;
}) {
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [localValue, setLocalValue] = useState('');
  const value = addDraft?.value ?? localValue;
  const setValue = addDraft?.onChange ?? setLocalValue;
  const parts = value.split(/[,，、\s#]+/u).filter(Boolean);
  const add = () => {
    if (disabled || !parts.length) return;
    const next = [...new Set([...tags, ...parts])];
    if (next.length !== tags.length || next.some((tag, index) => tag !== tags[index])) onChange(next);
    setValue('');
  };
  const addField = <div className="paper-add-field" onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) add();
    }}>
      <input ref={input} id={inputId} value={value} aria-label="添加标签" placeholder="输入标签，多个用逗号隔开" disabled={disabled} maxLength={64}
        onChange={event => setValue(event.target.value)} onKeyDown={event => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); event.stopPropagation(); add(); }
        }} />
      <button type="button" className="paper-add-button" aria-label="确认添加标签" disabled={disabled || !parts.length} onClick={() => {
        add();
        input.current?.focus();
      }}>{!inputFirst && <Icon name="plus" size={14} />}添加</button>
    </div>;
  return <div className="paper-tag-editor">
    <div className="paper-editor-heading"><label htmlFor={inputId}>{inputFirst ? '预设标签' : '标签'}</label>
      {inputFirst && tags.length > 0 && <small>已设 {tags.length} 个</small>}</div>
    {inputFirst && addField}
    {tags.length > 0 && <ul className="paper-tag-list" aria-label="已添加的标签">{tags.map(tag =>
      <li key={tag}><button type="button" className="entry-tag" aria-label={`移除标签：${tag}`} disabled={disabled}
        onClick={() => onChange(tags.filter(existing => existing !== tag))}><span>#{tag}</span><Icon name="close" size={12} /></button></li>)}</ul>}
    {!inputFirst && addField}
  </div>;
}
