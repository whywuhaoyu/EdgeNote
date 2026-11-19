import { useEffect, useRef, useState } from 'react';
import * as api from './api';
import { useSnapshot } from './state';
import { useDraftPersistence, useNativeDraftFlush } from './draft-persistence';
import { StitchIcon as Icon } from './icons';
import { PaperChecklist, type PaperRows } from './PaperChecklist';
import { FormattedTextarea, StyledText } from './TextFormatting';
import { remapTextStyles, sameTextStyles } from './text-styles';
import { useAppConfirmation } from './AppConfirmation';
import type { Draft } from './types';
import './main-panel.css';
import './note-edge.css';

const noteTime = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });

function noteText(title: string, body: string) { return body ? `${title}\n${body}` : title; }

function matchesNoteDraft(saved: Draft, current: Draft) {
  if (saved.editingId !== current.editingId || saved.baseRevision !== current.baseRevision || saved.text !== current.text ||
      !sameTextStyles(saved.textStyles, current.textStyles)) return false;
  const stored = saved.checklist ?? [];
  const checklist = current.checklist ?? [];
  return stored.length === checklist.length && checklist.every((row, index) => {
    const original = stored[index];
    return original.id === row.id && original.text === row.text && original.done === row.done;
  });
}

export default function NoteWindow({ id }: { id: string }) {
  const { snapshot, error, mutate, dispatch, reload } = useSnapshot();
  const { confirm, dismissConfirmation } = useAppConfirmation();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const composing = useRef(false);
  const sinceGeneration = useRef<number>();
  const snapshotRef = useRef(snapshot); snapshotRef.current = snapshot;
  const draftRef = useRef(draft); draftRef.current = draft;
  const entry = snapshot?.data.items.find(item => item.id === id);
  const category = snapshot?.data.categories.find(item => item.id === entry?.categoryId);
  const layout = snapshot?.workspace.windows[id];
  const collapsed = layout?.collapsed ?? false;
  const draftId = `note-${id}`;
  const { stage, flush } = useDraftPersistence(dispatch, draftId, snapshot?.generation);
  const announce = (reason: unknown) => setNotice(String(reason));

  useNativeDraftFlush(async () => {
    if (composing.current || busy) throw new Error('请先完成当前便签输入。');
    dismissConfirmation();
    const result = await flush();
    const saveError = result ? result.saveError : snapshotRef.current?.saveError;
    if (saveError) throw new Error(saveError);
  }, reload, announce);

  const close = async () => {
    if (composing.current || busy) { setNotice('请先完成当前操作。'); return; }
    dismissConfirmation();
    const generation = snapshot?.generation;
    try { await flush(); await api.closeAuxWindow(generation); }
    catch (reason) { announce(reason); }
  };
  const closeRef = useRef(close); closeRef.current = close;

  useEffect(() => {
    if (!snapshot || sinceGeneration.current === snapshot.generation) return;
    dismissConfirmation();
    sinceGeneration.current = snapshot.generation;
    setDraft(snapshot.data.drafts?.[draftId] ?? null);
    setNotice('');
  }, [snapshot?.generation, draftId, dismissConfirmation]);

  useEffect(() => {
    let active = true;
    let cancel: (() => void) | undefined;
    void api.onNative('request-aux-close', () => { void closeRef.current(); })
      .then(off => active ? cancel = off : off()).catch(announce);
    return () => { active = false; cancel?.(); };
  }, []);

  const currentDraft = draft?.editingId === id ? draft : null;
  const conflict = Boolean(currentDraft && entry && currentDraft.baseRevision !== (entry.revision ?? 0));
  const text = currentDraft?.text ?? entry?.text ?? '';
  const textStyles = currentDraft ? currentDraft.textStyles : entry?.textStyles;
  // 旧独立便签的纯正文草稿会将缺失清单序列化为空数组。
  const draftRows = currentDraft?.checklist?.length ? currentDraft.checklist : undefined;
  const rows = draftRows ?? entry?.checklist ?? [];
  const change = (value: string, baseRevision?: number, checklist = rows, formatting = remapTextStyles(text, value, textStyles)) => {
    if (!entry) return;
    const next: Draft = { text: value, kind: entry.kind, categoryId: entry.categoryId, schedule: entry.schedule ?? null, editingId: id,
      baseRevision: baseRevision ?? currentDraft?.baseRevision ?? entry.revision ?? 0, checklist, textStyles: formatting };
    setDraft(next); stage(next);
  };
  const updateChecklist = (checklist: PaperRows) => {
    if (!entry || !snapshot) return false;
    if (currentDraft) { change(text, undefined, checklist); return true; }
    return mutate({ type: 'setChecklist', id, expectedRevision: entry.revision ?? 0, checklist }, snapshot.generation);
  };
  const save = async () => {
    if (!entry || !currentDraft || busy || conflict || composing.current || !text.trim()) return;
    setBusy(true);
    try {
      await flush().catch(() => null);
      if (await mutate({ type: 'saveEntry', id, expectedRevision: currentDraft.baseRevision ?? 0, kind: entry.kind,
        text, textStyles: currentDraft.textStyles ?? [], categoryId: currentDraft.categoryId, checklist: draftRows, schedule: entry.schedule ?? null, draftId }, snapshot?.generation)) setDraft(null);
    } finally { setBusy(false); }
  };
  const useLatest = async () => {
    if (!currentDraft || busy || composing.current) return;
    const generation = snapshot?.generation;
    if (!await confirm({ title: '放弃当前草稿', message: '放弃后将显示已保存的内容。', action: '放弃草稿' })) return;
    if (draftRef.current !== currentDraft || snapshotRef.current?.generation !== generation) return;
    setBusy(true);
    try {
      stage(null);
      const result = await flush();
      const sameDraft = draftRef.current === currentDraft && snapshotRef.current?.generation === generation;
      if (result?.saveError) {
        // 写盘失败时，内存快照可能已清除草稿。
        if (sameDraft) stage(currentDraft);
        throw new Error(result.saveError);
      }
      if (sameDraft) setDraft(null);
    } catch (reason) { announce(reason); }
    finally { setBusy(false); }
  };
  const keepDraft = async () => {
    if (!entry || !currentDraft || busy || composing.current) return;
    const generation = snapshot?.generation;
    const revision = entry.revision ?? 0;
    if (!await confirm({ title: '保留当前草稿', message: '下次保存时，草稿会覆盖当前已保存的内容。', action: '保留此稿' })) return;
    const latest = snapshotRef.current;
    if (draftRef.current !== currentDraft || latest?.generation !== generation) return;
    const saved = latest?.data.items.find(item => item.id === id);
    if (!saved || saved.archived || saved.trashed || (saved.revision ?? 0) !== revision) {
      setNotice('事项已再次更新，请查看已保存的内容后重新确认。');
      return;
    }
    change(text, revision);
  };
  const setLayout = async (topmost?: boolean, folded?: boolean) => {
    if (busy || composing.current) { setNotice('请先结束当前便签输入。'); return; }
    dismissConfirmation();
    try {
      const result = await flush();
      const failure = result?.saveError || snapshotRef.current?.saveError;
      if (failure) throw new Error(failure);
      await api.setNoteWindow(topmost, folded, snapshot?.generation);
    }
    catch (reason) { announce(reason); }
  };
  const toggleFold = useRef(() => {});
  toggleFold.current = () => { void setLayout(undefined, !collapsed); };
  useEffect(() => {
    const toggle = (event: KeyboardEvent) => {
      if (event.altKey && !event.ctrlKey && !event.shiftKey && !event.isComposing && event.code === 'KeyM') {
        event.preventDefault(); if (!event.repeat) toggleFold.current();
      }
    };
    window.addEventListener('keydown', toggle);
    return () => window.removeEventListener('keydown', toggle);
  }, []);
  const titleBreak = text.indexOf('\n');
  const title = titleBreak < 0 ? text : text.slice(0, titleBreak);
  const body = titleBreak < 0 ? '' : text.slice(titleBreak + 1);
  const entryTitle = title.trim() || '桌面便签';
  const savedTime = entry?.updatedAt ? new Date(entry.updatedAt) : null;
  const savedStatus = savedTime && Number.isFinite(savedTime.getTime()) ? `${noteTime.format(savedTime)} 已保存` : '已保存';
  const savedDraft = snapshot?.data.drafts?.[draftId];
  const draftRetained = snapshot && snapshot.savedRevision >= snapshot.revision &&
    currentDraft && savedDraft && matchesNoteDraft(savedDraft, currentDraft);
  const draftStatus = draftRetained ? '草稿已保留' : '编辑草稿';
  const failure = snapshot?.saveError || error;

  if (collapsed) return <main className="note-window folded note-edge-slip" aria-label="已收起的桌面便签">
    <button className="note-edge-open" type="button" aria-label="展开便签" title={notice || `展开便签 · ${entryTitle}（Alt+M）`}
      onClick={() => { void setLayout(undefined, false); }}>
      <Icon name="down" size={16} /><i className="note-edge-rule" aria-hidden="true" />
      <span className="note-edge-title">{entryTitle}</span>
    </button>
  </main>;

  return <main className={`note-window ${snapshot?.data.settings.reducedMotion ? 'motion-reduced' : ''}`}
    aria-label="桌面便签">
    <header className="note-titlebar">
      <div data-tauri-drag-region aria-label="拖动便签" title="拖动便签" className="note-drag">
        <Icon name="pin" size={16} />
        <strong data-tauri-drag-region>{entryTitle}</strong>
      </div>
      <button className="icon-button small note-pin" aria-pressed={layout?.topmost ?? false} aria-label="便签置顶" title="便签置顶" onClick={() => { void setLayout(!layout?.topmost); }}>
        <Icon name="pinTop" size={15} />
      </button>
      <button className="icon-button small" aria-label="收起便签" title="收起到屏幕右侧（Alt+M）"
        onClick={() => { void setLayout(undefined, true); }}><Icon name="arrow" size={15} /></button>
      <button className="icon-button small" aria-label="关闭便签" title="关闭便签" onClick={() => { void close(); }}><Icon name="close" size={15} /></button>
    </header>
    {!collapsed && <>{!entry || entry.archived || entry.trashed ? <p className="note-status" role="status">{error || (entry?.trashed ? '这张便签已移入废纸篓' : snapshot ? '这张便签已归档或不存在' : '正在读取…')}</p> : <>
      <div className="note-content" onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={event => {
          if (event.key === 'Enter' && event.ctrlKey && !event.nativeEvent.isComposing && !composing.current) { event.preventDefault(); void save(); }
        }}>
        <div className="note-heading">
          <textarea className="note-heading-text" aria-label="便签标题" rows={1} value={title} maxLength={Math.max(0, 20000 - (body ? body.length + 1 : 0))} disabled={busy}
            onChange={event => change(noteText(event.target.value.replace(/\r?\n/g, ' '), body))} />
          {(category || Boolean(entry.tags?.length)) && <small className="note-category"><i aria-hidden="true" />{[category?.name, ...(entry.tags ?? [])].filter(Boolean).join(' / ')}</small>}
        </div>
        {failure && <aside className="note-save-error" role="alert"><Icon name="info" size={16} /><span>{failure}</span>
          {snapshot?.saveError && <button className="text-button" type="button" onClick={() => { void mutate({ type: 'retrySave' }, snapshot.generation); }}>重试</button>}
        </aside>}
        <FormattedTextarea key={snapshot?.generation} className="note-text" aria-label="编辑便签" placeholder="写下正文…"
          value={body} text={text} textStyles={textStyles} start={title.length + 1}
          maxLength={Math.max(0, 19999 - title.length)} disabled={busy} writeText={value => noteText(title, value)}
          onEdit={(value, formatting) => change(value, undefined, rows, formatting)} />
        <div className="note-check-heading"><span>待办核验项</span><span>{rows.filter(row => row.done).length} / {rows.length} 完成</span></div>
        <PaperChecklist rows={rows} allowAdd onChange={updateChecklist} disabled={conflict || busy} />
      </div>
      {conflict && <section className="note-conflict" aria-label="编辑冲突" role="alert">另一窗口已修改便签，当前草稿已保留。
        <details className="conflict-preview"><summary>查看已保存内容</summary><p><StyledText text={entry.text} textStyles={entry.textStyles} /></p></details>
        <div><button type="button" className="plain-button" disabled={busy} onClick={() => { void useLatest(); }}>放弃此稿</button>
          <button type="button" className="plain-button" disabled={busy} onClick={() => { void keepDraft(); }}>保留此稿</button></div></section>}
      <footer className="note-footer">
        <small className="note-count">{[...text].length} 字</small>
        {rows.length > 0 && <small className="note-count">{rows.length} 项检查</small>}
        <span className="note-save-status" data-notice={Boolean(failure || notice)} role="status" title={failure || notice}>{failure ? '待保存' : notice || (currentDraft ? draftStatus : savedStatus)}</span>
        {currentDraft && <button className="primary-button" disabled={busy || conflict || !text.trim()} onClick={() => { void save(); }}>保存内容</button>}
        {!currentDraft && <button className="icon-button small" title="在工作台打开" aria-label="在工作台打开" onClick={() => { void api.openWorkbench(id).catch(announce); }}><Icon name="launch" size={15} /></button>}
      </footer>
    </>}</>}
  </main>;
}
