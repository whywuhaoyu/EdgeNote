import { useEffect, useId, useLayoutEffect, useRef, useState, type SetStateAction } from 'react';
import { useAppConfirmation } from './AppConfirmation';
import { Pagination } from './Pagination';
import { useSettingsDrafts } from './settings-drafts';
import { Icon } from './icons';
import { PaperChecklist, PaperTags } from './PaperChecklist';
import PaperSelect from './PaperSelect';
import { StyledText } from './TextFormatting';
import { MarkdownTextarea, PaperTitleInput } from './PaperMarkdown';
import { PaperDraftAssistant } from './PaperDraftAssistant';
import { TemplateRows } from './TemplatePicker';
import { builtInTemplates, searchTemplates, templateContent, templateDocument, toMarkdownTemplate, writeTemplateDocument } from './templates';
import { templateEditIsDirty } from './template-edit';
import { priorityLabels, priorityLevels, templateNameLimit, templateTextLimit } from './types';
import type { Entry, EntryTemplate, Snapshot, TemplateContent, TemplateEditorDraft, V2Operation } from './types';
import './templates.css';

type TemplateDocument = ReturnType<typeof templateDocument>;
const TEMPLATE_PAGE_SIZE = 8;

export function newTemplateEdit(entry?: Entry): TemplateEditorDraft {
  const template = templateContent(entry);
  return {
    revision: null,
    template: { ...template, id: crypto.randomUUID(), favorite: false,
      name: [...templateDocument(template).title].slice(0, templateNameLimit).join('') },
  };
}

export default function TemplateLibrary({ snapshot, edit, onEdit: setEdit, dispatch, clearError }: {
  snapshot: Snapshot;
  edit?: TemplateEditorDraft;
  onEdit: (value: TemplateEditorDraft | undefined) => void;
  dispatch: (operation: V2Operation, generation: number) => Promise<Snapshot>;
  clearError: () => void;
}) {
  const { confirm, showToast, showAlert } = useAppConfirmation();
  const { setDraft, flush } = useSettingsDrafts();
  const { templates, categories } = snapshot.data;
  const [query, setQuery] = useState('');
  const [templatePage, setTemplatePage] = useState(0);
  const [selectedId, setSelectedId] = useState<string>();
  const [working, setWorking] = useState(false);
  const [pendingMessage, setPendingMessage] = useState('');
  const [failedTemplate, setFailedTemplate] = useState<string>();
  const [showPresets, setShowPresets] = useState(false);
  const [nextSelection, setNextSelection] = useState<{ run: () => void; saveLabel: string }>();
  const leaveDialog = useRef<HTMLDialogElement>(null);
  const pendingInput = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const attributes = useRef<HTMLDetailsElement>(null);
  const mounted = useRef(false);
  const latestEdit = useRef(edit);
  latestEdit.current = edit;
  const shown = searchTemplates(templates, query);
  const templatePageCount = Math.max(1, Math.ceil(shown.length / TEMPLATE_PAGE_SIZE));
  const safeTemplatePage = Math.min(templatePage, templatePageCount - 1);
  const pagedShown = shown.slice(safeTemplatePage * TEMPLATE_PAGE_SIZE, (safeTemplatePage + 1) * TEMPLATE_PAGE_SIZE);
  const availablePresets = builtInTemplates.filter(item => !templates.some(saved =>
    saved.id === item.id || saved.name.trim().toLowerCase() === item.name.toLowerCase()));
  const shownPresets = searchTemplates(availablePresets, query);
  const bodyId = useId();
  const activeId = edit?.template.id ?? selectedId;
  useEffect(() => {
    setTemplatePage(0);
  }, [query]);
  useEffect(() => {
    if (!activeId) return;
    const idx = shown.findIndex(item => item.id === activeId);
    if (idx < 0) return;
    const targetPage = Math.floor(idx / TEMPLATE_PAGE_SIZE);
    setTemplatePage(prev => (prev === targetPage ? prev : targetPage));
  }, [activeId, shown]);
  const selected = templates.find(item => item.id === activeId) ?? availablePresets.find(item => item.id === activeId)
    ?? (activeId === undefined ? searchTemplates(templates, '')[0] : undefined);
  const preset = Boolean(selected && !templates.some(item => item.id === selected.id));
  const current: TemplateEditorDraft | undefined = edit ?? (selected && { template: selected, revision: preset ? null : selected.revision });
  const content = current?.content ?? (current && templateDocument(current.template));
  const categoryId = categories.find(item => item.id === current?.template.categoryId)?.id ?? null;
  const locked = working || Boolean(snapshot.saveError);
  const dirty = templateEditIsDirty(edit, templates);
  const legacy = current?.template.bodyFormat !== 'markdown';
  const original = edit && templates.find(item => item.id === edit.template.id);
  const conflict = edit && (edit.revision === null ? Boolean(original) : original?.revision !== edit.revision);
  const name = current?.template.name.trim() ?? '';
  const nameLength = [...name].length;
  const taken = templates.some(item => item.id !== current?.template.id && item.name.trim().toLowerCase() === name.toLowerCase());
  const prepared = current && content && (current.content || (current.revision === null && !current.template.text)
    ? writeTemplateDocument(content, name) : current.template);
  const validation = nameLength > templateNameLimit ? `名称最多 ${templateNameLimit} 个字。`
    : taken ? '已有同名模板。' : (prepared?.text.length ?? 0) > templateTextLimit ? `标题和正文合计最多 ${templateTextLimit} 字。` : '';

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useLayoutEffect(() => {
    const node = leaveDialog.current;
    if (!nextSelection || !node) return;
    node.showModal();
    node.querySelector<HTMLButtonElement>('[data-continue-editing]')?.focus({ preventScroll: true });
    return () => node.close();
  }, [nextSelection]);
  useLayoutEffect(() => {
    if ((current?.pendingTag || current?.pendingStep) && attributes.current) attributes.current.open = true;
  }, [current?.template.id]);

  const update = (next: TemplateEditorDraft) => {
    if (selected) setSelectedId(selected.id);
    setEdit(next);
  };

  const change = (patch: Partial<TemplateContent & { name: string; favorite: boolean }>) => {
    if (!current || locked || legacy) return;
    update({ ...current, template: { ...current.template, ...patch } });
    setFailedTemplate(undefined);
  };
  const changeDocument = (patch: Partial<TemplateDocument>) => {
    if (!current || !content || locked || legacy) return;
    update({ ...current, content: { ...content, ...patch } });
    setFailedTemplate(undefined);
  };
  const pendingField = (field: 'pendingTag' | 'pendingStep') => ({
    value: current?.[field] ?? '',
    onChange: (changeText: SetStateAction<string>) => {
      if (!current || locked) return;
      setDraft('template', previous => {
        if (previous && previous.template.id !== current.template.id) return previous;
        const value = previous?.[field] ?? '';
        const next = typeof changeText === 'function' ? changeText(value) : changeText;
        if (next === value) return previous;
        return { ...(previous ?? current), [field]: next || undefined };
      });
    },
  });
  const navigate = (next: () => void, saveLabel = '保存并切换') => {
    if (dirty) setNextSelection({ run: next, saveLabel });
    else { setEdit(undefined); next(); }
  };
  const closeLeave = () => {
    leaveDialog.current?.close();
    setNextSelection(undefined);
  };
  const select = async (item?: EntryTemplate) => {
    if (locked || (item && item.id === current?.template.id)) return;
    navigate(() => {
      setFailedTemplate(undefined);
      setSelectedId(item?.id);
      setEdit(item ? undefined : newTemplateEdit());
    });
  };
  const copyConflict = () => {
    if (!edit) return;
    const base = name || '模板';
    let index = 1;
    let copyName: string;
    do {
      const suffix = index === 1 ? '（副本）' : `（副本${index}）`;
      copyName = [...base].slice(0, templateNameLimit - [...suffix].length).join('') + suffix;
      index++;
    } while (templates.some(item => item.name.toLowerCase() === copyName.toLowerCase()));
    setSelectedId(undefined);
    setEdit({ ...edit, revision: null, template: { ...edit.template, id: crypto.randomUUID(), name: copyName } });
  };
  const persist = async (operation: V2Operation, message: string, after: () => void) => {
    if (working) return;
    setWorking(true);
    try {
      if (operation.type === 'saveTemplate' || operation.type === 'deleteTemplate') await flush();
      const result = await dispatch(operation, snapshot.generation);
      if (result.saveError) { setPendingMessage(message); return; }
      setPendingMessage('');
      setFailedTemplate(undefined);
      showToast({ message, tone: 'success' });
      after();
    } catch (reason) {
      clearError();
      if (operation.type === 'saveTemplate') setFailedTemplate(operation.template.id);
      showAlert({ title: '模板操作未完成', message: reason instanceof Error ? reason.message : String(reason) });
    } finally { setWorking(false); }
  };

  const save = async (next?: () => void) => {
    if (locked || !current || legacy || conflict || validation || !name || !prepared) return;
    if (edit?.pendingTag?.trim() || edit?.pendingStep?.trim()) {
      showToast({ message: '请先添加或清空尚未加入的标签、步骤。', tone: 'warning' });
      const details = pendingInput.current?.closest('details');
      if (details) details.open = true;
      pendingInput.current?.querySelector<HTMLInputElement>(edit.pendingTag?.trim() ? '.paper-tag-editor input' : '.paper-checklist input')?.focus();
      return;
    }
    const template = { ...current.template, name, categoryId, text: prepared.text, textStyles: prepared.textStyles };
    await persist({ type: 'saveTemplate', template, expectedRevision: current.revision, finishDraft: true }, '模板已保存。', () => {
      const follow = mounted.current && latestEdit.current === edit;
      setDraft('template', previous => previous === edit ? undefined : previous);
      if (!follow) return;
      setSelectedId(template.id);
      next?.();
    });
  };

  const convert = () => {
    if (!current || locked) return;
    const base = `${current.template.name}（Markdown）`;
    let name = [...base].slice(0, templateNameLimit).join('');
    let count = 2;
    while (templates.some(item => item.name.toLowerCase() === name.toLowerCase())) {
      const suffix = `（Markdown ${count++}）`;
      name = [...current.template.name].slice(0, templateNameLimit - suffix.length).join('') + suffix;
    }
    let converted: TemplateContent;
    try { converted = toMarkdownTemplate({ ...current.template, ...prepared }); }
    catch (reason) { showAlert({ title: '无法转换模板', message: reason instanceof Error ? reason.message : '无法转换模板，请先缩短原正文。' }); return; }
    setEdit({ revision: null, template: { ...current.template, ...converted, id: crypto.randomUUID(), name },
      pendingTag: current.pendingTag, pendingStep: current.pendingStep });
    showToast({ message: '已生成 Markdown 副本草稿，请检查后保存。', tone: 'success' });
  };

  return <section className="template-library" aria-label="纸笺模板">
    {snapshot.saveError && <div className="template-save-message" role="alert">
      <span>有修改尚未写入磁盘。</span>
      <button type="button" className="plain-button" disabled={working}
        onClick={() => { void persist({ type: 'retrySave' }, pendingMessage || '已保存。', () => {}); }}>重试保存</button>
    </div>}
    <div className="template-library-layout">
      <aside aria-label="模板列表">
        <div className="template-library-tools">
          <label className="template-search"><Icon name="search" size={15} /><input type="search" aria-label="搜索模板"
            placeholder="搜索模板…" value={query} onChange={event => setQuery(event.target.value)}
            onKeyDown={event => { if (event.key === 'Escape' && query) { event.preventDefault(); setQuery(''); } }} />
            {query && <button type="button" className="template-search-clear" aria-label="清空模板搜索"
              onClick={event => {
                const input = event.currentTarget.parentElement?.querySelector('input');
                event.preventDefault();
                setQuery('');
                input?.focus({ preventScroll: true });
              }}><Icon name="close" size={12} /></button>}
          </label>
          <button type="button" className="plain-button template-new" aria-label="新建模板" title="新建模板" disabled={locked}
            onClick={() => { void select(); }}><Icon name="plus" size={15} /><span>新建</span></button>
        </div>
        <div className="template-options" onKeyDown={event => {
          if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
          const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('.template-option')];
          const index = buttons.indexOf(event.target as HTMLButtonElement);
          if (index < 0) return;
          event.preventDefault();
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : index + (event.key === 'ArrowDown' ? 1 : -1);
          buttons[Math.max(0, Math.min(buttons.length - 1, next))]?.focus();
        }}>
          {shown.length > 0 && <p className="template-group-title">我的模板</p>}
          <TemplateRows templates={pagedShown} selectedId={current?.template.id ?? ''} disabled={locked}
            categories={categories} defaultCategories={snapshot.data.defaultCategories} onSelect={item => { void select(item); }} />
          <Pagination
            page={safeTemplatePage}
            pageSize={TEMPLATE_PAGE_SIZE}
            totalItems={shown.length}
            itemLabel="个模板"
            ariaLabel="模板列表分页"
            compact
            onPageChange={setTemplatePage}
          />
        {availablePresets.length > 0 && <div className="template-preset-browser">
          <button type="button" className="plain-button" disabled={locked} aria-expanded={showPresets}
            onClick={() => setShowPresets(!showPresets)}><Icon name="copy" size={15} />内置模板</button>
          {(showPresets || query.trim()) && <TemplateRows templates={shownPresets} selectedId={current?.template.id ?? ''} disabled={locked} categories={categories}
            defaultCategories={snapshot.data.defaultCategories} onSelect={item => { void select(item); }} />}
        </div>}
          {!shown.length && (!query.trim() || !shownPresets.length) && <p className="template-empty">{query.trim() ? '没有匹配的模板。' : '还没有模板。'}</p>}
        </div>
      </aside>
      {current && content ? <form ref={form} className="template-editor" key={current.template.id} onSubmit={event => {
        event.preventDefault();
        void save();
      }}>
        <div className="template-fields">
          <label>模板名称<input value={current.template.name} maxLength={templateNameLimit * 2}
            placeholder="例如：每周项目复盘" disabled={locked || legacy} aria-invalid={taken || nameLength > templateNameLimit || undefined}
            onChange={event => change({ name: event.target.value })} /></label>
          <div className="template-title-field"><label htmlFor={bodyId + '-title'}>纸笺标题</label>
            <PaperTitleInput id={bodyId + '-title'} text={content.title} textStyles={content.titleStyles}
              maxLength={Math.max(80, content.title.length)} placeholder="留空时使用模板名称" disabled={locked || legacy}
              onEdit={(title, titleStyles) => changeDocument({title, titleStyles})} /></div>
        </div>
        {!legacy && <PaperDraftAssistant target="template" disabled={locked} onApply={result => {
          const title = content.title.trim() ? content.title : result.title;
          const body = content.body.trim() ? `${content.body}\n\n${result.body}` : result.body;
          if (title.length + 1 + body.length > templateTextLimit) throw new Error('草稿超出模板长度，请先缩短正文。');
          const nextName = current.template.name.trim() || [...result.title].slice(0, templateNameLimit).join('');
          setEdit({ ...current, template: { ...current.template, name: nextName }, content: { ...content, title, body } });
        }} />}
        <div className="template-editor-body">
          <label htmlFor={bodyId}>{legacy ? '纸笺正文' : '纸笺正文 · Markdown'}</label>
          {current.template.bodyFormat === 'markdown' ? <MarkdownTextarea id={bodyId} aria-label="纸笺正文" value={content.body}
            maxLength={templateTextLimit} disabled={locked} placeholder="填写可重复使用的内容…"
            text={content.body} textStyles={content.bodyStyles} onEdit={(body, bodyStyles) => changeDocument({ body, bodyStyles })} />
          : <><div className="template-legacy-body"><StyledText text={content.body} textStyles={content.bodyStyles} /></div>
            <div className="template-convert"><span>旧格式模板</span><button type="button" className="plain-button" disabled={locked} onClick={convert}>转为 Markdown 副本</button></div></>}
        </div>
        <details ref={attributes} className="template-attributes" key={current.template.id}>
          <summary>纸笺属性</summary>
          <fieldset disabled={locked || legacy}>
        <div className="template-properties">
          <label className="template-kind"><span>支持勾选完成</span>
            <input type="checkbox" aria-label="支持勾选完成" checked={current.template.kind === 'task'}
              disabled={locked} onChange={event => change({ kind: event.target.checked ? 'task' : 'note' })} />
          </label>
          <label>归属分类<PaperSelect value={categoryId ?? ''} disabled={locked}
            onChange={event => change({ categoryId: event.target.value || null })}>
            <option value="">使用默认分类</option>
            {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
          </PaperSelect></label>
        </div>
        <div ref={pendingInput} className="template-details">
          <PaperTags inputFirst tags={current.template.tags} disabled={locked} addDraft={pendingField('pendingTag')} onChange={tags => change({ tags })} />
          <PaperChecklist edit inputFirst completion={false} rows={current.template.checklist} disabled={locked}
            addDraft={pendingField('pendingStep')} onChange={checklist => change({ checklist })} />
          <label>优先级<PaperSelect value={current.template.priorityLevel} disabled={locked}
            onChange={event => change({ priorityLevel: event.target.value as TemplateContent['priorityLevel'] })}>
            {priorityLevels.map(level => <option key={level} value={level}>{priorityLabels[level]}</option>)}
          </PaperSelect></label>
          <label className="template-favorite"><input type="checkbox" checked={current.template.favorite} disabled={locked} onChange={() => {
            const favorite = !current.template.favorite;
            if (edit || !selected || preset) { change({ favorite }); return; }
            void persist({ type: 'setTemplateFavorite', id: selected.id, favorite, expectedRevision: selected.revision },
              favorite ? '已设为常用。' : '已取消常用。', () => {});
          }} />设为常用</label>
        </div>
          </fieldset>
        </details>
        {conflict && <div role="alert" className="template-save-message">
          <span>{original ? '原模板已更新。' : '原模板已删除。'}当前草稿已保留。</span>
          <button type="button" className="plain-button" disabled={locked} onClick={copyConflict}>另存为新模板</button>
          {original && <button type="button" className="plain-button" disabled={locked} onClick={async () => {
            navigate(() => { setSelectedId(original.id); setEdit(undefined); });
          }}>查看最新版本</button>}
        </div>}
        {validation && <p role="status" className="template-validation">{validation}</p>}
        <footer>
          {selected && !preset && current.revision !== null && <button type="button" className="plain-button template-delete" disabled={locked || Boolean(conflict)}
            onClick={async () => {
              if (!await confirm({ title: `删除模板「${selected.name}」？`, message: '已经使用这个模板创建的纸笺仍会保留。', action: '删除模板' })) return;
              void persist({ type: 'deleteTemplate', id: selected.id, expectedRevision: selected.revision, finishDraft: true }, '模板已删除。', () => {
                const follow = mounted.current && latestEdit.current === edit;
                setDraft('template', previous => previous === edit ? undefined : previous);
                if (follow) setSelectedId(undefined);
              });
            }}><Icon name="trash" size={15} />删除模板</button>}
          {edit && <button type="button" className="plain-button" disabled={locked} onClick={async () => {
            navigate(() => { setEdit(undefined); }, '保存修改');
          }}>取消</button>}
          {!legacy && <button type="submit" className="primary-button" disabled={locked || (!dirty && !preset) || !name || Boolean(conflict || validation)}>
            {failedTemplate === current.template.id ? '重试保存模板' : preset && !edit ? '添加到我的模板' : '保存模板'}</button>}
        </footer>
      </form> : <div className="template-library-empty"><Icon name="copy" size={25} /><p>选择模板，或创建一份新的。</p></div>}
    </div>
    {nextSelection && <dialog ref={leaveDialog} className="data-dialog confirmation-dialog template-leave-dialog"
      aria-labelledby={`${bodyId}-leave`} aria-describedby={`${bodyId}-leave-message`}
      onCancel={event => { if (event.target !== event.currentTarget) return; event.preventDefault(); closeLeave(); }}>
      <header><h2 id={`${bodyId}-leave`}>保存模板修改？</h2><button type="button" className="icon-button small" aria-label="关闭确认框" onClick={closeLeave}><Icon name="close" size={16} /></button></header>
      <p id={`${bodyId}-leave-message`}>{conflict ? '原模板已在别处更新或删除。请继续编辑并另存为新模板，或放弃这份修改。'
        : legacy ? '这份旧格式草稿尚未保存。请继续编辑并转为 Markdown 副本，或放弃修改。'
          : `「${current?.template.name || '新模板'}」有尚未保存的修改。`}</p>
      <footer><div>
        <button type="button" className="plain-button" data-continue-editing onClick={closeLeave}>继续编辑</button>
        <button type="button" className="plain-button" onClick={() => { closeLeave(); nextSelection.run(); }}>放弃修改</button>
        <button type="button" className="primary-button" disabled={Boolean(conflict) || legacy} onClick={() => {
          closeLeave();
          if (!name || validation) { showToast({ message: validation || '请填写模板名称。', tone: 'warning' }); form.current?.querySelector<HTMLInputElement>('input')?.focus(); return; }
          void save(nextSelection.run);
        }}>{nextSelection.saveLabel}</button>
      </div></footer>
    </dialog>}
  </section>;
}
