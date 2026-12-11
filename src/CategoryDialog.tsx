import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useAppConfirmation } from './AppConfirmation';
import { previewCategoryIcon, resolveCategoryIcons } from './category-icons';
import { validateCategoryName } from './category-name';
import { Icon, StitchIcon } from './icons';
import type { Category, DefaultCategories } from './types';
import './category-dialog.css';

export default function CategoryDialog({ category, categories, defaults, nameLimit, onClose, onSave }: {
  category: Category & { trigger: HTMLButtonElement };
  categories: readonly Category[];
  defaults?: DefaultCategories;
  nameLimit: number;
  onClose: () => void;
  onSave: (id: string, name: string) => Promise<void>;
}) {
  const labelId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);
  const composing = useRef(false);
  const { raiseConfirmation } = useAppConfirmation();
  const [name, setName] = useState(category.name);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const cleaned = name.trim();
  const length = [...cleaned].length;
  const error = validateCategoryName(cleaned, nameLimit, categories, category.id);
  const canSave = Boolean(cleaned && cleaned !== category.name && !error && !saving);
  const icon = category.name && cleaned
    ? resolveCategoryIcons(categories.map(other => other.id === category.id ? { ...other, name: cleaned } : other), defaults).get(category.id)
    : previewCategoryIcon(categories, defaults, cleaned, category.id);

  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (!node.open) node.showModal();
    field.current?.select();
    raiseConfirmation();
    return () => {
      if (node.open) node.close();
      if (category.trigger.isConnected) category.trigger.focus({ preventScroll: true });
    };
  }, [category.trigger, raiseConfirmation]);

  return <dialog ref={dialog} className="category-dialog" aria-labelledby={`${labelId}-title`}
    onCancel={event => { if (event.target !== event.currentTarget) return; event.preventDefault(); if (!submitting.current && !composing.current) onClose(); }}>
    <form className="category-form" onSubmit={async event => {
      event.preventDefault();
      if (!canSave || submitting.current || composing.current) return;
      submitting.current = true;
      setSaving(true);
      setSaveError('');
      try { await onSave(category.id, cleaned); }
      catch (reason) { setSaveError(reason instanceof Error ? reason.message : String(reason)); }
      finally { submitting.current = false; setSaving(false); }
    }}>
      <header>
        <h2 id={`${labelId}-title`}><i className="paper-mark" aria-hidden="true" />{category.name ? '重命名分类' : '新建分类'}</h2>
        <button type="button" className="icon-button" aria-label="关闭分类窗口" disabled={saving} onClick={onClose}>
          <StitchIcon name="close" size={16} />
        </button>
      </header>
      <div className="category-dialog-body">
        <label htmlFor={`${labelId}-name`}>分类名称</label>
        <div className="category-name-field">
          <Icon name={icon ?? 'folder'} size={20} />
          <input id={`${labelId}-name`} ref={field} value={name} placeholder="例如：学习、项目、生活" autoFocus readOnly={saving}
            aria-describedby={`${labelId}-hint ${labelId}-length`} aria-invalid={Boolean(error) || undefined}
            onChange={event => { setName(event.currentTarget.value); setSaveError(''); }}
            onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
            onKeyDown={event => {
              if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229 || composing.current)) event.preventDefault();
            }} />
        </div>
        <div className="category-name-meta">
          <small id={`${labelId}-hint`} role={error ? 'status' : undefined} data-invalid={Boolean(error) || undefined}>
            {error || '图标会随名称调整。'}
          </small>
          <small id={`${labelId}-length`} className="category-name-length" data-invalid={Boolean(error) || undefined}>{length} / {nameLimit} 字</small>
        </div>
        {saveError && <p role="alert" className="category-save-error">{saveError}</p>}
      </div>
      <footer>
        <button type="button" className="plain-button" disabled={saving} onClick={onClose}>取消</button>
        <button type="submit" className="primary-button" disabled={!canSave}>
          <StitchIcon name="check" size={15} />{saving ? '正在保存…' : '保存'}
        </button>
      </footer>
    </form>
  </dialog>;
}
