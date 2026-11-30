import { useId, useState, type SetStateAction } from 'react';
import { useAppConfirmation } from './AppConfirmation';
import { useSettingsDrafts } from './settings-drafts';
import { Icon } from './icons';
import { PaperChecklist, PaperTags } from './PaperChecklist';
import PaperSelect from './PaperSelect';
import { FormattedTextarea } from './TextFormatting';
import { MarkdownTextarea } from './PaperMarkdown';
import { PaperDraftAssistant } from './PaperDraftAssistant';
import { TemplateRows } from './TemplatePicker';
import { builtInTemplates, searchTemplates, templateContent, templateDocument, writeTemplateDocument } from './templates';
import { remapTextStyles } from './text-styles';
import { priorityLabels, priorityLevels, templateNameLimit, templateTextLimit } from './types';
import type { Entry, EntryTemplate, Snapshot, TemplateContent, TemplateEditorDraft, V2Operation } from './types';
import './templates.css';

type TemplateDocument = ReturnType<typeof templateDocument>;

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
  const { confirm } = useAppConfirmation();
  const { setDraft, flush } = useSettingsDrafts();
  const { templates, categories } = snapshot.data;
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string>();
  const [working, setWorking] = useState(false);
  const [pendingMessage, setPendingMessage] = useState('');
  const [failedTemplate, setFailedTemplate] = useState<string>();
  const [status, setStatus] = useState('');
  const [showPresets, setShowPresets] = useState(false);
  const shown = searchTemplates(templates, query);
  const availablePresets = builtInTemplates.filter(item => !templates.some(saved =>
    saved.id === item.id || saved.name.trim().toLowerCase() === item.name.toLowerCase()));
  const bodyId = useId();
  const activeId = edit && edit.revision !== null ? edit.template.id : selectedId;
  const selected = templates.find(item => item.id === activeId) ?? (activeId === undefined ? searchTemplates(templates, '')[0] : undefined);
  const current: TemplateEditorDraft | undefined = edit ?? (selected && { template: selected, revision: selected.revision });
  const content = current?.content ?? (current && templateDocument(current.template));
  const categoryId = categories.find(item => item.id === current?.template.categoryId)?.id ?? null;
  const locked = working || Boolean(snapshot.saveError);
  const dirty = Boolean(edit && (edit.revision !== null || content?.title || content?.body || edit.template.name || edit.template.text || edit.template.tags.length ||
    edit.template.checklist.length || edit.template.categoryId || edit.template.kind !== 'note' ||
    edit.template.priorityLevel !== 'normal' || edit.template.favorite || edit.pendingTag || edit.pendingStep));
  const original = edit && templates.find(item => item.id === edit.template.id);
  const conflict = edit && (edit.revision === null ? Boolean(original) : original?.revision !== edit.revision);
  const name = current?.template.name.trim() ?? '';
  const nameLength = [...name].length;
  const taken = templates.some(item => item.id !== current?.template.id && item.name.trim().toLowerCase() === name.toLowerCase());
  const prepared = current && content && (current.content || (current.revision === null && !current.template.text)
    ? writeTemplateDocument(content, name) : current.template);
  const validation = nameLength > templateNameLimit ? `名称最多 ${templateNameLimit} 个字。`
    : taken ? '已有同名模板。' : (prepared?.text.length ?? 0) > templateTextLimit ? `标题和正文合计最多 ${templateTextLimit} 字。` : '';

  const change = (patch: Partial<TemplateContent & { name: string; favorite: boolean }>) => {
    if (!current || locked) return;
    setEdit({ ...current, template: { ...current.template, ...patch } });
    setFailedTemplate(undefined);
    setStatus('');
  };
  const changeDocument = (patch: Partial<TemplateDocument>) => {
    if (!current || !content || locked) return;
    setEdit({ ...current, content: { ...content, ...patch } });
    setFailedTemplate(undefined);
    setStatus('');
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
  const leave = () => !dirty || confirm({
    title: '放弃未保存的模板？', message: '本次修改还未写入纸笺模板。', action: '放弃修改',
  });
  const select = async (item?: EntryTemplate) => {
    if (locked || (item && item.id === selected?.id && !edit) || !await leave()) return;
    setFailedTemplate(undefined);
    setStatus('');
    setSelectedId(item?.id);
    setEdit(item ? undefined : newTemplateEdit());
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
    setStatus('');
    setEdit({ ...edit, revision: null, template: { ...edit.template, id: crypto.randomUUID(), name: copyName } });
  };
  const persist = async (operation: V2Operation, message: string, after: () => void) => {
    if (working) return;
    setWorking(true);
    setStatus('');
    try {
      if (operation.type === 'saveTemplate' || operation.type === 'deleteTemplate') await flush();
      const result = await dispatch(operation, snapshot.generation);
      if (result.saveError) { setPendingMessage(message); return; }
      setPendingMessage('');
      setFailedTemplate(undefined);
      setStatus(message);
      after();
    } catch (reason) {
      clearError();
      if (operation.type === 'saveTemplate') setFailedTemplate(operation.template.id);
      setStatus(reason instanceof Error ? reason.message : String(reason));
    } finally { setWorking(false); }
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
            placeholder="搜索" value={query} onChange={event => setQuery(event.target.value)} /></label>
          <button type="button" className="plain-button template-new" aria-label="新建模板" title="新建模板" disabled={locked}
            onClick={() => { void select(); }}><Icon name="plus" size={15} /><span>新建</span></button>
        </div>
        <div className="template-options">
          <TemplateRows templates={shown} selectedId={current?.template.id ?? ''} disabled={locked}
            categories={categories} defaultCategories={snapshot.data.defaultCategories} onSelect={item => { void select(item); }} />
          {!shown.length && <p className="template-empty">{query ? '没有匹配的模板。' : '还没有模板。'}</p>}
        </div>
        {availablePresets.length > 0 && <div className="template-preset-browser">
          <button type="button" className="plain-button" disabled={locked} aria-expanded={showPresets}
            onClick={() => setShowPresets(!showPresets)}><Icon name="copy" size={15} />内置模板</button>
          {showPresets && <TemplateRows templates={availablePresets} disabled={locked} categories={categories}
            defaultCategories={snapshot.data.defaultCategories} onSelect={async item => {
              if (locked || !await leave()) return;
              const { revision, ...template } = item;
              setSelectedId(undefined); setStatus(''); setEdit({ revision: null, template });
            }} />}
        </div>}
      </aside>
      {current && content ? <form className="template-editor" key={current.template.id} onSubmit={event => {
        event.preventDefault();
        if (locked || !edit || conflict || validation || !name || !prepared) return;
        const template = { ...edit.template, name, categoryId, text: prepared.text, textStyles: prepared.textStyles };
        void persist({ type: 'saveTemplate', template, expectedRevision: edit.revision, finishDraft: true }, '模板已保存。', () => {
          setSelectedId(template.id);
          setDraft('template', previous => previous === edit ? undefined : previous);
        });
      }}>
        <div className="template-fields">
          <label>模板名称<input value={current.template.name} maxLength={templateNameLimit * 2}
            placeholder="例如：每周项目复盘" disabled={locked} aria-invalid={taken || nameLength > templateNameLimit || undefined}
            onChange={event => change({ name: event.target.value })} /></label>
          <label>纸笺标题<input value={content.title} maxLength={Math.max(80, content.title.length)}
            placeholder="留空时使用模板名称" disabled={locked} onChange={event => {
              const title = event.target.value;
              changeDocument({ title, titleStyles: remapTextStyles(content.title, title, content.titleStyles) });
            }} /></label>
        </div>
        {edit?.revision === null && <PaperDraftAssistant target="template" disabled={locked || current.template.bodyFormat !== 'markdown'} onApply={result => {
          const title = content.title.trim() ? content.title : result.title;
          const body = content.body.trim() ? `${content.body}\n\n${result.body}` : result.body;
          if (title.length + 1 + body.length > templateTextLimit) throw new Error('草稿超出模板长度，请先缩短正文。');
          const nextName = current.template.name.trim() || [...result.title].slice(0, templateNameLimit).join('');
          setEdit({ ...current, template: { ...current.template, name: nextName }, content: { ...content, title, body } });
          setStatus('');
        }} />}
        <div className="template-editor-body">
          <label htmlFor={bodyId}>纸笺正文</label>
          {current.template.bodyFormat === 'markdown' ? <MarkdownTextarea id={bodyId} value={content.body}
            maxLength={templateTextLimit} disabled={locked} placeholder="填写可重复使用的内容…"
            onChange={body => changeDocument({ body, bodyStyles: remapTextStyles(content.body, body, content.bodyStyles) })} />
          : <FormattedTextarea id={bodyId} value={content.body} text={content.body} textStyles={content.bodyStyles}
            maxLength={templateTextLimit} disabled={locked} showToolbar
            placeholder="填写可重复使用的内容…" onEdit={(body, bodyStyles) => changeDocument({ body, bodyStyles })} />}
        </div>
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
        <div className="template-details">
          <PaperTags inputFirst tags={current.template.tags} disabled={locked} addDraft={pendingField('pendingTag')} onChange={tags => change({ tags })} />
          <PaperChecklist edit inputFirst completion={false} rows={current.template.checklist} disabled={locked}
            addDraft={pendingField('pendingStep')} onChange={checklist => change({ checklist })} />
          <label>优先级<PaperSelect value={current.template.priorityLevel} disabled={locked}
            onChange={event => change({ priorityLevel: event.target.value as TemplateContent['priorityLevel'] })}>
            {priorityLevels.map(level => <option key={level} value={level}>{priorityLabels[level]}</option>)}
          </PaperSelect></label>
          <label className="template-favorite"><input type="checkbox" checked={current.template.favorite} disabled={locked} onChange={() => {
            const favorite = !current.template.favorite;
            if (edit || !selected) { change({ favorite }); return; }
            void persist({ type: 'setTemplateFavorite', id: selected.id, favorite, expectedRevision: selected.revision },
              favorite ? '已设为常用。' : '已取消常用。', () => {});
          }} />设为常用</label>
        </div>
        {conflict && <div role="alert" className="template-save-message">
          <span>{original ? '原模板已更新。' : '原模板已删除。'}当前草稿已保留。</span>
          <button type="button" className="plain-button" disabled={locked} onClick={copyConflict}>另存为新模板</button>
          {original && <button type="button" className="plain-button" disabled={locked} onClick={async () => {
            if (await leave()) { setSelectedId(original.id); setEdit(undefined); }
          }}>查看最新版本</button>}
        </div>}
        {validation && <p role="status" className="template-validation">{validation}</p>}
        {failedTemplate === current.template.id && status && <p role="alert" className="template-save-message">{status}</p>}
        <footer>
          {selected && current.revision !== null && <button type="button" className="plain-button template-delete" disabled={locked || Boolean(conflict)}
            onClick={async () => {
              if (!await confirm({ title: `删除模板「${selected.name}」？`, message: '已经使用这个模板创建的纸笺仍会保留。', action: '删除模板' })) return;
              void persist({ type: 'deleteTemplate', id: selected.id, expectedRevision: selected.revision, finishDraft: true }, '模板已删除。', () => {
                setSelectedId(undefined);
                setDraft('template', previous => previous === edit ? undefined : previous);
              });
            }}><Icon name="trash" size={15} />删除模板</button>}
          {edit && <button type="button" className="plain-button" disabled={locked} onClick={async () => {
            if (await leave()) { setEdit(undefined); setStatus(''); }
          }}>取消</button>}
          <button type="submit" className="primary-button" disabled={locked || !edit || !name || Boolean(conflict || validation)}>
            {failedTemplate === current.template.id ? '重试保存模板' : '保存模板'}</button>
        </footer>
      </form> : <div className="template-library-empty"><Icon name="copy" size={25} /><p>选择模板，或创建一份新的。</p></div>}
    </div>
    <p role="status" className="template-status">{failedTemplate && failedTemplate === current?.template.id ? '' : status}</p>
  </section>;
}
