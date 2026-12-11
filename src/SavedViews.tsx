import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Icon } from './icons';
import PaperSelect from './PaperSelect';
import { defaultSavedViewFilters, missingSavedViewCategory, type SavedView, type SavedViewFilters, type SavedViewSort } from './saved-views';
import type { Category } from './types';
import './saved-views.css';

const kindLabels = { all: '不限', note: '仅记录', task: '可勾选完成' } as const;
const priorityLabels = { all: '不限', normal: '普通', important: '重要', urgent: '紧急' } as const;
const statusLabels = { all: '不限', open: '未完成', completed: '已完成' } as const;
const deadlineLabels = { all: '不限', today: '今天', 'next-seven': '未来七天（含今天）', overdue: '逾期' } as const;
const sortLabels = { date: '截止时间', new: '最近更新', title: '标题' } as const;

function conditionLabels(filters: SavedViewFilters, sortMode: SavedViewSort, categories: readonly Category[]) {
  const { keyword, categoryId, kind, tags, priority, status, deadline } = filters;
  const category = categoryId === 'uncategorized' ? '未分类' : categories.find(item => item.id === categoryId)?.name;
  return [
    keyword.trim() && `关键词 · ${keyword.trim()}`,
    categoryId && (category ? `分类 · ${category}` : '原分类已删除'),
    kind !== 'all' && kindLabels[kind],
    status !== 'all' && statusLabels[status],
    priority !== 'all' && `优先级 · ${priorityLabels[priority]}`,
    deadline !== 'all' && `截止 · ${deadlineLabels[deadline]}`,
    tags.length > 0 && tags.map(tag => `#${tag}`).join(' '),
    sortMode !== 'date' && `排序 · ${sortLabels[sortMode]}`,
  ].filter((label): label is string => Boolean(label));
}

function options<T extends string>(labels: Record<T, string>) {
  return Object.keys(labels).map(value => <option value={value} key={value}>{labels[value as T]}</option>);
}

function nameError(name: string, views: readonly SavedView[], editingId?: string) {
  if (!name) return '';
  if (Array.from(name).length > 32) return '视图名称最多 32 个字。';
  return views.some(view => view.id !== editingId && view.name.toLowerCase() === name.toLowerCase())
    ? '已有同名视图，请换一个名称。' : '';
}

export function SavedViewsRail({ views, activeId, getCounts, onOpen, onManage }: {
  views: readonly SavedView[];
  activeId?: string | null;
  getCounts?: () => ReadonlyMap<string, number>;
  onOpen: (id: string) => void;
  onManage: (trigger: HTMLButtonElement) => void;
}) {
  const counts = useMemo(() => getCounts?.(), [getCounts]);
  return <section className="saved-views-rail" aria-label="常用视图">
    {views.length ? <div className="saved-views-rail-rows">
      {views.slice(0, 4).map(view => <button type="button" key={view.id} className="saved-views-rail-choice"
        title={view.name} aria-label={view.name} aria-pressed={view.id === activeId} onClick={() => onOpen(view.id)}>
        <Icon name="bookmark" size={16} />
        <span className="saved-views-rail-name">{view.name}</span>
        {counts && <small className="saved-views-rail-count" aria-hidden="true">{counts.get(view.id) ?? 0}</small>}
      </button>)}
    </div> : <div className="saved-views-rail-empty">
      <Icon name="bookmark" size={16} />
      <p>暂无常用视图</p><small>筛选后可保存</small>
    </div>}
    <div className="saved-views-rail-footer">
      <button type="button" className="saved-views-rail-more" aria-haspopup="dialog"
        onClick={event => onManage(event.currentTarget)}><Icon name="settings" size={15} /><span>管理视图</span>
      </button>
    </div>
  </section>;
}

export function SavedViewFilterButton({ active, onClick }: {
  active: boolean;
  onClick: (trigger: HTMLButtonElement) => void;
}) {
  return <button type="button" className="plain-button saved-view-filter-button" aria-label="筛选纸笺" title="筛选纸笺"
    aria-haspopup="dialog" data-active={active || undefined} onClick={event => onClick(event.currentTarget)}>
    <Icon name="filter" size={15} /><span>{active ? '已筛选' : '筛选'}</span>
  </button>;
}

export function SavedViewConditions({ filters, sortMode, categories, dirty, onEdit, onClear }: {
  filters: SavedViewFilters;
  sortMode: SavedViewSort;
  categories: readonly Category[];
  dirty?: boolean;
  onEdit: (trigger: HTMLButtonElement) => void;
  onClear?: () => void;
}) {
  const labels = conditionLabels(filters, sortMode, categories);
  const missing = missingSavedViewCategory(filters, categories);
  if (!labels.length && !dirty) return null;
  return <div className="saved-view-conditions" aria-label="当前筛选条件">
    <span className="saved-view-condition-title">筛选条件</span>
    <div className="saved-view-condition-list" aria-label="生效条件摘要" tabIndex={0}>
      {dirty && <span className="saved-view-change">未保存修改</span>}
      {labels.map(label => <span key={label} className="saved-view-condition" title={label}>{label}</span>)}
    </div>
    <div className="saved-view-summary-actions">
      <button type="button" className="saved-view-link" aria-haspopup="dialog"
        onClick={event => onEdit(event.currentTarget)}>{missing ? '重新选择分类' : '编辑条件'}</button>
      {onClear && <button type="button" className="saved-view-link" onClick={onClear}>清除筛选</button>}
    </div>
  </div>;
}

function SavedViewsDialog({ trigger, title, icon, status, className, locked, onClose, children, footer }: {
  trigger: HTMLButtonElement;
  title: string;
  icon: 'filter' | 'bookmark';
  status?: string;
  className?: string;
  locked: boolean;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    node.querySelector<HTMLElement>('[data-dialog-initial-focus]')?.focus({ preventScroll: true });
    return () => {
      node.close();
      if (trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [trigger]);
  return <dialog ref={dialog} className={`saved-views-dialog ${className ?? ''}`} aria-labelledby={heading}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.keyCode === 229 ||
        (event.target instanceof HTMLSelectElement && event.target.matches(':open'))) return;
      event.preventDefault();
      event.stopPropagation();
      if (!locked) onClose();
    }}
    onCancel={event => { if (event.target !== event.currentTarget) return; event.preventDefault(); if (!locked) onClose(); }}>
    <div className="saved-views-dialog-sheet">
      <header><span className="saved-views-dialog-emblem"><Icon name={icon} size={18} /></span><h2 id={heading}>{title}</h2>
        {status && <small className="saved-views-dialog-status" title={status}>{status}</small>}
        <button type="button" className="icon-button" title="关闭" aria-label={`关闭${title}`} disabled={locked}
          data-dialog-initial-focus={icon === 'bookmark' || undefined}
          onClick={onClose}><Icon name="close" size={17} /></button></header>
      <div className="saved-views-dialog-body">{children}</div>
      {footer && <footer>{footer}</footer>}
    </div>
  </dialog>;
}

export function SavedViewFilterDialog({ trigger, filters, sortMode, categories, tags, activeView, views, busy,
  onApply, onSave, onClose }: {
  trigger: HTMLButtonElement;
  filters: SavedViewFilters;
  sortMode: SavedViewSort;
  categories: readonly Category[];
  tags: readonly string[];
  activeView?: SavedView | null;
  views: readonly SavedView[];
  busy: boolean;
  onApply: (filters: SavedViewFilters, sortMode: SavedViewSort) => void;
  onSave: (name: string, filters: SavedViewFilters, sortMode: SavedViewSort, view?: SavedView) => Promise<boolean>;
  onClose: () => void;
}) {
  const [form, setForm] = useState(filters);
  const [sort, setSort] = useState(sortMode);
  const [naming, setNaming] = useState(false);
  const [draftName, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const nameField = useRef<HTMLInputElement>(null);
  const editSaveButton = useRef<HTMLButtonElement>(null);
  const nameErrorId = useId();
  const name = draftName.trim();
  const validation = naming && nameError(name, views);
  const locked = busy || saving;
  const missing = missingSavedViewCategory(form, categories);
  const edit = <K extends keyof SavedViewFilters>(key: K, value: SavedViewFilters[K]) => setForm(old => ({ ...old, [key]: value }));
  const cleanForm = () => ({ ...form, keyword: form.keyword.trim() });
  const save = async (nextName: string, view?: SavedView) => {
    if (locked || !nextName || (missing && !view)) return;
    setSaving(true);
    setSaveFailed(false);
    try {
      if (await onSave(nextName, cleanForm(), sort, view)) onClose();
      else setSaveFailed(true);
    } catch { setSaveFailed(true); }
    finally { setSaving(false); }
  };
  const allTags = Array.from(new Set([...tags, ...form.tags]));
  useEffect(() => { if (naming) nameField.current?.focus(); }, [naming]);

  return <SavedViewsDialog trigger={trigger} title="筛选纸笺" icon="filter" className="saved-view-filter-dialog"
    status={activeView ? `当前 · ${activeView.name}` : undefined}
    locked={locked} onClose={onClose} footer={<>
      {naming ? <>
        <div className="saved-views-dialog-actions saved-views-dialog-end">
          <button type="button" className="plain-button" disabled={locked} onClick={() => {
            setNaming(false); setSaveFailed(false); requestAnimationFrame(() => editSaveButton.current?.focus());
          }}>取消另存</button>
          <button type="submit" form={nameErrorId + '-form'} className="primary-button"
            disabled={locked || !name || Boolean(validation) || missing}>保存视图</button>
        </div>
      </> : <>
        <div className="saved-views-dialog-actions">
          <button ref={editSaveButton} type="button" className="plain-button" disabled={locked || missing}
            onClick={() => { setNaming(true); setSaveFailed(false); }}>
            {activeView ? '另存视图…' : '保存为视图…'}
          </button>
          {activeView && <button type="button" className="plain-button saved-view-update" disabled={locked}
            onClick={() => { void save(activeView.name, activeView); }}>更新视图</button>}
        </div>
        <div className="saved-views-dialog-actions">
          <button type="button" className="plain-button" disabled={locked} onClick={onClose}>取消</button>
          <button type="button" className="primary-button" disabled={locked} onClick={() => {
            onApply(cleanForm(), sort); onClose();
          }}>应用筛选</button>
        </div>
      </>}
    </>}>
    <div className="saved-view-fields">
      <label className="saved-view-field saved-view-field-wide">关键词
        <span className="saved-view-search"><Icon name="search" size={15} /><input type="search" data-dialog-initial-focus
          value={form.keyword} disabled={locked} placeholder="搜索标题、正文或标签" onChange={event => edit('keyword', event.currentTarget.value)} /></span>
      </label>
      <label className="saved-view-field">归属分类
        <PaperSelect value={form.categoryId ?? ''} disabled={locked} onChange={event => edit('categoryId', event.currentTarget.value || null)}>
          <option value="">不限</option><option value="uncategorized">未分类</option>
          {missing && form.categoryId && <option value={form.categoryId}>原分类已删除</option>}
          {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
        </PaperSelect>
      </label>
      <label className="saved-view-field">完成方式
        <PaperSelect value={form.kind} disabled={locked} onChange={event => edit('kind', event.currentTarget.value as SavedViewFilters['kind'])}>{options(kindLabels)}</PaperSelect>
      </label>
      <div className="saved-view-field-wide saved-view-field">
        <span>标签</span>
        <div className="saved-view-tags" aria-label="标签条件">
          {form.tags.map(tag => <button type="button" className="saved-view-condition" key={tag} disabled={locked}
            title={`移除标签 ${tag}`} aria-label={`移除标签 ${tag}`} onClick={() => edit('tags', form.tags.filter(value => value !== tag))}>
            <span>#{tag}</span><Icon name="close" size={12} />
          </button>)}
          <PaperSelect aria-label="添加筛选标签" value="" disabled={locked || allTags.length === form.tags.length}
            onChange={event => { const tag = event.currentTarget.value; if (tag) edit('tags', [...form.tags, tag]); }}>
            <option value="">{allTags.length ? '＋ 选择标签' : '暂无标签'}</option>
            {allTags.filter(tag => !form.tags.includes(tag)).map(tag => <option key={tag} value={tag}>{tag}</option>)}
          </PaperSelect>
        </div>
      </div>
      <label className="saved-view-field">优先级
        <PaperSelect value={form.priority} disabled={locked} onChange={event => edit('priority', event.currentTarget.value as SavedViewFilters['priority'])}>{options(priorityLabels)}</PaperSelect>
      </label>
      <fieldset className="saved-view-field saved-view-status-field"><legend>状态</legend>
        <div className="saved-view-status-options">
          {(['open', 'all', 'completed'] as const).map(status => <label key={status}>
            <input type="radio" name={nameErrorId + '-status'} className="sr-only" value={status} checked={form.status === status}
              disabled={locked} onChange={() => edit('status', status)} />{status === 'all' ? '全部' : statusLabels[status]}
          </label>)}
        </div>
      </fieldset>
      <label className="saved-view-field">截止范围
        <PaperSelect value={form.deadline} disabled={locked} onChange={event => edit('deadline', event.currentTarget.value as SavedViewFilters['deadline'])}>{options(deadlineLabels)}</PaperSelect>
      </label>
      <label className="saved-view-field">排序
        <PaperSelect value={sort} disabled={locked} onChange={event => setSort(event.currentTarget.value as SavedViewSort)}>{options(sortLabels)}</PaperSelect>
      </label>
    </div>
    {(conditionLabels(form, sort, categories).length > 0) && <button type="button" className="saved-view-link saved-view-reset" disabled={locked}
      onClick={() => { setForm(defaultSavedViewFilters); setSort('date'); setSaveFailed(false); }}>重置条件</button>}
    {missing && <p className="saved-view-warning"><Icon name="alert" size={15} />所选分类已删除，请重新选择分类。</p>}
    {naming && <form id={nameErrorId + '-form'} className="saved-view-name-form" onSubmit={event => {
      event.preventDefault(); if (!validation) void save(name);
    }} onKeyDown={event => {
      if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault();
    }}>
      <label className="saved-view-field">视图名称<input ref={nameField} value={draftName} disabled={locked}
        placeholder="例如：未来七天交付" onChange={event => setName(event.currentTarget.value)}
        aria-invalid={Boolean(validation)} aria-describedby={validation ? nameErrorId : undefined} /></label>
      {validation && <p className="saved-view-warning" id={nameErrorId}>{validation}</p>}
    </form>}
    {saveFailed && <p className="saved-view-warning" role="alert">保存失败，当前条件已保留，可以重试。</p>}
  </SavedViewsDialog>;
}

export function SavedViewsManager({ trigger, views, activeId, categories, busy, onOpen, onRename, onMove, onDelete, onEdit, onCreate, onClose }: {
  trigger: HTMLButtonElement;
  views: readonly SavedView[];
  activeId?: string | null;
  categories: readonly Category[];
  busy: boolean;
  onOpen: (id: string) => void;
  onRename: (view: SavedView, name: string) => Promise<boolean>;
  onMove: (id: string, targetId: string, after: boolean) => Promise<boolean>;
  onDelete: (view: SavedView) => Promise<boolean>;
  onEdit: (view: SavedView, trigger: HTMLButtonElement) => void;
  onCreate: (trigger: HTMLButtonElement) => void;
  onClose: () => void;
}) {
  const [rename, setRename] = useState<{ id: string; value: string }>();
  const [renaming, setRenaming] = useState(false);
  const [renameFailed, setRenameFailed] = useState(false);
  const [actions, setActions] = useState<{ id: string; trigger: HTMLButtonElement }>();
  const renameErrorId = useId();
  const renameInput = useRef<HTMLInputElement>(null);
  const actionsMenu = useRef<HTMLDivElement>(null);
  const locked = busy || renaming;
  const renamingId = rename?.id;
  useEffect(() => { if (renamingId) { renameInput.current?.focus(); renameInput.current?.select(); } }, [renamingId]);
  const endRename = (id: string) => {
    setRename(undefined); setRenameFailed(false);
    requestAnimationFrame(() => document.getElementById(`${renameErrorId}-${id}`)?.focus());
  };
  const actionView = views.find(view => view.id === actions?.id);
  const closeActions = (restoreFocus = false) => {
    setActions(undefined);
    if (restoreFocus) actions?.trigger.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    const menu = actionsMenu.current, trigger = actions?.trigger;
    if (!menu || !trigger) return;
    menu.setAttribute('popover', 'manual');
    menu.showPopover();
    const place = () => {
      const rect = trigger.getBoundingClientRect();
      const area = trigger.closest('.saved-views-dialog-body')?.getBoundingClientRect();
      if (!area || rect.bottom <= area.top || rect.top >= area.bottom) { setActions(undefined); return; }
      const gap = 5;
      menu.style.left = `${Math.max(gap, rect.right - menu.offsetWidth)}px`;
      const below = rect.bottom + gap;
      menu.style.top = `${below + menu.offsetHeight <= area.bottom ? below : Math.max(area.top, rect.top - gap - menu.offsetHeight)}px`;
    };
    const dismissOutside = (event: PointerEvent | FocusEvent) => {
      const target = event.target as Node;
      if (!trigger.contains(target) && !menu.contains(target)) setActions(undefined);
    };
    place();
    menu.querySelector('button')?.focus({ preventScroll: true });
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', dismissOutside, true);
    document.addEventListener('focusin', dismissOutside);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      document.removeEventListener('pointerdown', dismissOutside, true);
      document.removeEventListener('focusin', dismissOutside);
    };
  }, [actions]);
  return <SavedViewsDialog trigger={trigger} title="全部视图" icon="bookmark" className="saved-views-manager"
    status={views.length ? `${views.length} 个视图` : undefined} locked={locked} onClose={onClose}
    footer={<>
      <button type="button" className="primary-button saved-views-manager-create" disabled={locked}
        aria-haspopup="dialog" onClick={event => onCreate(event.currentTarget)}><Icon name="plus" size={16} />新建筛选视图</button>
      <button type="button" className="plain-button saved-views-manager-done" disabled={locked} onClick={onClose}>完成</button>
    </>}>
    {views.length ? <ul className="saved-view-management-list">
      {views.map((view, index) => {
        const labels = conditionLabels(view.filters, view.sortMode, categories);
        const summary = labels.length ? labels.join(' · ') : '全部纸笺';
        const isRenaming = rename?.id === view.id;
        const name = isRenaming ? rename.value.trim() : '';
        const validation = nameError(name, views, view.id);
        return <Fragment key={view.id}>
          {(index === 0 || index === 4) && <li key="section" role="presentation" className="saved-view-management-section">
            <h3>{index === 0 ? '在侧栏显示' : '其他视图'}</h3>
          </li>}
          <li key="view" className="saved-view-management-row" data-active={view.id === activeId || undefined}>
          {isRenaming ? <form className="saved-view-rename" onSubmit={event => {
            event.preventDefault();
            if (!name || validation || locked) return;
            setRenaming(true); setRenameFailed(false);
            void onRename(view, name).then(saved => {
              if (saved) endRename(view.id);
              else setRenameFailed(true);
            }).catch(() => setRenameFailed(true)).finally(() => setRenaming(false));
          }} onKeyDown={event => {
            if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault();
          }}>
            <input ref={renameInput} aria-label="视图名称" disabled={locked} value={rename.value}
              onChange={event => setRename({ id: view.id, value: event.currentTarget.value })}
              aria-invalid={Boolean(validation)} aria-describedby={validation ? renameErrorId : undefined} />
            <button type="submit" className="primary-button" disabled={locked || !name || Boolean(validation)}>保存</button>
            <button type="button" className="plain-button" disabled={locked} onClick={() => endRename(view.id)}>取消</button>
            {validation && <p id={renameErrorId} className="saved-view-warning">{validation}</p>}
            {renameFailed && <p className="saved-view-warning" role="alert">重命名失败，可以重试。</p>}
          </form> : <>
            <button type="button" className="saved-view-management-name" aria-label={`打开视图：${view.name}`}
              aria-current={view.id === activeId || undefined} disabled={locked} onClick={() => { onOpen(view.id); onClose(); }}>
              <Icon name="bookmark" size={16} />
              <strong title={view.name}>{view.name}</strong>
              <small title={summary}>{summary}</small>
            </button>
            <div className="saved-view-management-actions">
              <button type="button" className="saved-view-link" aria-label={`编辑筛选条件：${view.name}`}
                aria-haspopup="dialog" disabled={locked} onClick={event => onEdit(view, event.currentTarget)}>编辑条件</button>
              <div className="saved-view-move-actions" role="group" aria-label={`调整顺序：${view.name}`}>
                {([-1, 1] as const).map(offset => {
                const target = views[index + offset];
                const direction = offset < 0 ? '上移' : '下移';
                return <button type="button" key={offset} className="icon-button" data-move={offset < 0 ? 'up' : 'down'}
                  title={direction} aria-label={`${direction}视图：${view.name}`} aria-disabled={!target || locked || undefined}
                  onClick={event => {
                    if (!target || locked) return;
                    const button = event.currentTarget, wasFocused = button === document.activeElement;
                    void onMove(view.id, target.id, offset > 0).then(moved => {
                      if (moved && wasFocused) requestAnimationFrame(() => {
                        if (document.activeElement === document.body && button.isConnected) button.focus({ preventScroll: true });
                      });
                    });
                  }}><Icon name="arrow" size={14} /></button>;
                })}
              </div>
              <button type="button" className="icon-button" title="视图操作" aria-label={`视图操作：${view.name}`}
                id={`${renameErrorId}-${view.id}`} aria-haspopup="menu" aria-expanded={actions?.id === view.id} disabled={locked}
                onClick={event => { if (actions?.id === view.id) closeActions(true); else setActions({ id: view.id, trigger: event.currentTarget }); }}
                onKeyDown={event => {
                  if (event.key === 'ArrowDown') { event.preventDefault(); setActions({ id: view.id, trigger: event.currentTarget }); }
                  if (event.key === 'Escape' && actions?.id === view.id) { event.preventDefault(); event.stopPropagation(); closeActions(true); }
                }}>···</button>
            </div>
          </>}
          </li>
        </Fragment>;
      })}
    </ul> : <div className="saved-views-manager-empty"><Icon name="bookmark" size={24} />
      <h3>还没有常用视图</h3><p>在列表中筛选纸笺，再选「保存为视图」。</p></div>}
    {actions && actionView && <div ref={actionsMenu} className="saved-view-action-menu" role="menu" aria-label="视图操作"
      onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeActions(true); }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          const items = event.currentTarget.querySelectorAll('button');
          (document.activeElement === items[0] ? items[1] : items[0])?.focus();
        }
      }}>
      <button type="button" role="menuitem" aria-label={`重命名视图：${actionView.name}`} onClick={() => {
        closeActions(true); setRename({ id: actionView.id, value: actionView.name }); setRenameFailed(false);
      }}><Icon name="pencil" size={15} />重命名</button>
      <button type="button" role="menuitem" className="saved-view-delete" aria-label={`删除视图：${actionView.name}`} onClick={() => {
        closeActions(true); void onDelete(actionView);
      }}><Icon name="trash" size={15} />删除视图</button>
    </div>}
  </SavedViewsDialog>;
}
