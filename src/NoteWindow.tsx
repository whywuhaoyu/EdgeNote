import { useEffect, useRef, useState } from 'react';
import * as api from './api';
import { useSnapshot } from './state';
import { useDraftPersistence, useNativeDraftFlush } from './draft-persistence';
import { StitchIcon as Icon } from './icons';
import { PaperChecklist, type PaperRows } from './PaperChecklist';
import { FormattedTextarea, StyledText } from './TextFormatting';
import { useEntryEditOwners } from './entry-edit-ownership';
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
  const [editorGeneration, setEditorGeneration] = useState<number | null>(null);
  const [pendingCommitGeneration, setPendingCommitGeneration] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const composing = useRef(false);
  const bodyInput = useRef<HTMLTextAreaElement>(null);
  const sinceGeneration = useRef<number>();
  const snapshotRef = useRef(snapshot); snapshotRef.current = snapshot;
  const draftRef = useRef(draft); draftRef.current = draft;
  const entry = snapshot?.data.items.find(item => item.id === id);
  const category = snapshot?.data.categories.find(item => item.id === entry?.categoryId);
  const layout = snapshot?.workspace.windows[id];
  const collapsed = layout?.collapsed ?? false;
  const owners = useEntryEditOwners(snapshot?.generation);
  const workbenchOwns = owners[id] === 'workbench';
  const editing = editorGeneration !== null && editorGeneration === snapshot?.generation &&
    !workbenchOwns && layout?.visible !== false;
  const pendingCommit = pendingCommitGeneration !== null && pendingCommitGeneration === snapshot?.generation;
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
    setBusy(true);
    try {
      const result = await flush();
      const failure = result?.saveError || snapshotRef.current?.saveError;
      if (failure) throw new Error(failure);
      await api.closeAuxWindow(generation);
      setEditorGeneration(null);
      setPendingCommitGeneration(null);
    }
    catch (reason) { announce(reason); }
    finally { setBusy(false); }
  };
  const closeRef = useRef(close); closeRef.current = close;

  useEffect(() => {
    if (!snapshot || sinceGeneration.current === snapshot.generation) return;
    dismissConfirmation();
    sinceGeneration.current = snapshot.generation;
    setEditorGeneration(null);
    setPendingCommitGeneration(null);
    setDraft(snapshot.data.drafts?.[draftId] ?? null);
    setNotice('');
  }, [snapshot?.generation, draftId, dismissConfirmation]);

  useEffect(() => {
    if (layout?.visible === false || workbenchOwns || entry?.archived || entry?.trashed) setEditorGeneration(null);
  }, [layout?.visible, workbenchOwns, entry?.archived, entry?.trashed]);

  useEffect(() => {
    let active = true;
    let cancel: (() => void) | undefined;
    void api.onNative('request-aux-close', () => { void closeRef.current(); })
      .then(off => active ? cancel = off : off()).catch(announce);
    return () => { active = false; cancel?.(); };
  }, []);

  const currentDraft = draft?.editingId === id ? draft : null;
  const conflict = Boolean(currentDraft && entry && currentDraft.baseRevision !== (entry.revision ?? 0));
  const editingDraft = editing ? currentDraft : null;
  const text = editingDraft?.text ?? entry?.text ?? '';
  const textStyles = editingDraft ? editingDraft.textStyles : entry?.textStyles;
  // 旧独立便签的纯正文草稿会将缺失清单序列化为空数组。
  const draftRows = editingDraft?.checklist?.length ? editingDraft.checklist : undefined;
  const rows = draftRows ?? entry?.checklist ?? [];
  const startEditing = async () => {
    const generation = snapshot?.generation;
    if (generation === undefined || busy || editing || workbenchOwns) return;
    setBusy(true);
    setNotice('');
    try {
      await api.claimEntryEdit(id, generation);
      if (snapshotRef.current?.generation === generation) {
        setEditorGeneration(generation);
        requestAnimationFrame(() => bodyInput.current?.focus());
      }
    } catch (reason) { announce(reason); }
    finally { setBusy(false); }
  };
  const finishEditing = async (generation: number) => {
    await api.releaseEntryEdit(id, generation);
    setEditorGeneration(current => current === generation ? null : current);
  };
  const change = (value: string, baseRevision?: number, checklist = rows, formatting = remapTextStyles(text, value, textStyles)) => {
    if (!entry || !editing) return;
    const next: Draft = { text: value, kind: entry.kind, categoryId: entry.categoryId, schedule: entry.schedule ?? null, editingId: id,
      baseRevision: baseRevision ?? currentDraft?.baseRevision ?? entry.revision ?? 0, checklist, textStyles: formatting };
    setDraft(next); stage(next);
  };
  const updateChecklist = (checklist: PaperRows) => {
    if (!entry || !snapshot || busy || pendingCommit || workbenchOwns || conflict || (!editing && currentDraft)) return false;
    if (editing) { change(text, undefined, checklist); return true; }
    return mutate({ type: 'setChecklist', id, expectedRevision: entry.revision ?? 0, checklist }, snapshot.generation);
  };
  const save = async () => {
    const generation = snapshot?.generation;
    if (generation === undefined || !editing || !entry || !currentDraft || busy || conflict || composing.current || !text.trim()) return;
    setBusy(true);
    try {
      const stored = await flush();
      if (stored?.saveError) throw new Error(stored.saveError);
      const result = await dispatch({ type: 'saveEntry', id, expectedRevision: currentDraft.baseRevision ?? 0, kind: entry.kind,
        text, textStyles: currentDraft.textStyles ?? [], categoryId: currentDraft.categoryId, checklist: draftRows, schedule: entry.schedule ?? null, draftId }, generation);
      setDraft(null);
      if (result.saveError) {
        // 事项已更新到内存，写盘成功前继续持有编辑权。
        setPendingCommitGeneration(generation);
      } else {
        await finishEditing(generation);
      }
    } catch (reason) { announce(reason); }
    finally { setBusy(false); }
  };
  const retrySave = async () => {
    const generation = snapshot?.generation;
    if (generation === undefined || busy || composing.current) return;
    setBusy(true);
    setNotice('');
    try {
      const result = await dispatch({ type: 'retrySave' }, generation);
      if (result.saveError) throw new Error(result.saveError);
      if (pendingCommit) {
        await finishEditing(generation);
        setPendingCommitGeneration(null);
      }
    } catch (reason) { announce(reason); }
    finally { setBusy(false); }
  };
  const useLatest = async () => {
    const generation = snapshot?.generation;
    if (generation === undefined || !editing || busy || pendingCommit || composing.current) return;
    if (currentDraft && !await confirm({ title: '放弃当前草稿', message: '放弃后将显示已保存的内容。', action: '放弃草稿' })) return;
    if (draftRef.current !== currentDraft || snapshotRef.current?.generation !== generation) return;
    setBusy(true);
    try {
      if (currentDraft) {
        stage(null);
        const result = await flush();
        const sameDraft = draftRef.current === currentDraft && snapshotRef.current?.generation === generation;
        if (result?.saveError) {
          // 写盘失败时，内存快照可能已清除草稿。
          if (sameDraft) stage(currentDraft);
          throw new Error(result.saveError);
        }
        if (!sameDraft) return;
        setDraft(null);
      }
      setNotice('');
      await finishEditing(generation);
    } catch (reason) { announce(reason); }
    finally { setBusy(false); }
  };
  const keepDraft = async () => {
    if (!entry || !editing || !currentDraft || busy || composing.current) return;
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
  const openInWorkbench = async () => {
    const generation = snapshot?.generation;
    if (generation === undefined || busy || pendingCommit || composing.current || (editing && currentDraft)) return;
    setBusy(true);
    try {
      if (editing) await finishEditing(generation);
      await api.openWorkbench(id);
    } catch (reason) { announce(reason); }
    finally { setBusy(false); }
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
  const editAction = currentDraft ? '继续编辑草稿' : body.trim() ? '编辑正文' : '添加正文';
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
          if (editing && event.key === 'Enter' && event.ctrlKey && !event.nativeEvent.isComposing && !composing.current) {
            event.preventDefault(); void save();
          }
        }}>
        <div className="note-heading">
          {editing ? <textarea className="note-heading-text" aria-label="便签标题" rows={1} value={title}
            maxLength={Math.max(0, 20000 - (body ? body.length + 1 : 0))} disabled={busy || pendingCommit}
            onChange={event => change(noteText(event.target.value.replace(/\r?\n/g, ' '), body))} />
            : <h1 className="note-heading-title">{entryTitle}</h1>}
          {(category || Boolean(entry.tags?.length)) && <small className="note-category"><i aria-hidden="true" />{[category?.name, ...(entry.tags ?? [])].filter(Boolean).join(' / ')}</small>}
        </div>
        {failure && <aside className="note-save-error" role="alert"><Icon name="info" size={16} /><span>{failure}</span>
          {snapshot?.saveError && !pendingCommit &&
            <button className="text-button" type="button" disabled={busy} onClick={() => { void retrySave(); }}>重试</button>}
        </aside>}
        {workbenchOwns && <p className="note-ownership" role="status">此事项正在工作台编辑。</p>}
        <div className="note-body-heading">
          {editing ? <label className="note-body-label" htmlFor="note-body">正文</label>
            : <h2 className="note-body-label">正文</h2>}
          {!editing && body.trim() && <button type="button" className="text-button note-edit-action" disabled={busy || workbenchOwns}
            onClick={() => { void startEditing(); }}>{editAction}</button>}
        </div>
        {editing ? <FormattedTextarea key={snapshot?.generation} ref={bodyInput} className="note-text" id="note-body" placeholder="写下正文…"
          value={body} text={text} textStyles={textStyles} start={title.length + 1}
          maxLength={Math.max(0, 19999 - title.length)} disabled={busy || pendingCommit} writeText={value => noteText(title, value)}
          onEdit={(value, formatting) => change(value, undefined, rows, formatting)} />
          : body.trim() ? <div className="note-body-reader"><StyledText text={text} textStyles={textStyles} start={title.length + 1} /></div>
          : <button type="button" className="note-body-empty" disabled={busy || workbenchOwns}
            onClick={() => { void startEditing(); }}><Icon name="plus" size={15} />{editAction}</button>}
        {rows.length > 0 && <>
          <div className="note-check-heading"><span>待办核验项</span><span>{rows.filter(row => row.done).length} / {rows.length} 完成</span></div>
          <PaperChecklist rows={rows} onChange={updateChecklist}
            disabled={busy || pendingCommit || workbenchOwns || conflict || (!editing && Boolean(currentDraft))} />
        </>}
      </div>
      {editing && conflict && <section className="note-conflict" aria-label="编辑冲突" role="alert">此事项已有更新，当前草稿已保留。
        <details className="conflict-preview"><summary className="paper-disclosure">查看已保存内容</summary><p><StyledText text={entry.text} textStyles={entry.textStyles} /></p></details>
        <div><button type="button" className="plain-button" disabled={busy} onClick={() => { void useLatest(); }}>放弃此稿</button>
          <button type="button" className="plain-button" disabled={busy} onClick={() => { void keepDraft(); }}>保留此稿</button></div></section>}
      <footer className="note-footer">
        <div className="note-footer-status">
          <small className="note-count">{[...text].length} 字</small>
          <span className="note-save-status" data-notice={Boolean(failure || notice || pendingCommit)} role="status" title={failure || notice}>
            {failure || pendingCommit ? '待保存' : notice || (currentDraft ? draftStatus : editing ? '正在编辑' : savedStatus)}
          </span>
        </div>
        <div className="note-footer-actions">
          {(!editing || !currentDraft) && !pendingCommit && <button type="button" className="text-button note-workbench-action" disabled={busy}
            onClick={() => { void openInWorkbench(); }}>在工作台编辑 <Icon name="launch" size={13} /></button>}
          {pendingCommit ? <button type="button" className="primary-button" disabled={busy}
            onClick={() => { void retrySave(); }}>重试保存</button> : editing && <>
            <button type="button" className="plain-button" disabled={busy} onClick={() => { void useLatest(); }}>取消编辑</button>
            <button type="button" className="primary-button" disabled={!currentDraft || busy || conflict || !text.trim()}
              onClick={() => { void save(); }}>保存内容</button>
          </>}
        </div>
      </footer>
    </>}</>}
  </main>;
}
