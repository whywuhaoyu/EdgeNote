import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as api from './api';
import { useSnapshot } from './state';
import { useDraftPersistence, useNativeDraftFlush } from './draft-persistence';
import { StitchIcon as Icon } from './icons';
import { PaperChecklist, type PaperRows } from './PaperChecklist';
import DraftConflict from './DraftConflict';
import TemplatePicker from './TemplatePicker';
import { applyTemplate } from './templates';
import { StyledText } from './TextFormatting';
import { canSavePaperText, PaperBody, PaperBodyEditor, PaperTitleInput, paperTextParts, templateInsertOffset } from './PaperMarkdown';
import { useEntryEditOwners } from './entry-edit-ownership';
import { remapTextStyles, sameTextStyles } from './text-styles';
import { useAppConfirmation } from './AppConfirmation';
import { islandThemeStyle, islandThemeTone, windowTheme } from './island-appearance';
import { computeMarkdownStats } from './markdown-editor-ops';
import { entryTitleOf, resolveWikiTarget } from './wiki-links';
import type { Draft } from './types';
import './main-panel.css';
import './note-edge.css';

const noteTime = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });

function matchesNoteDraft(saved: Draft, current: Draft) {
  if (saved.editingId !== current.editingId || saved.baseRevision !== current.baseRevision || saved.text !== current.text || saved.bodyFormat !== current.bodyFormat ||
      !sameTextStyles(saved.textStyles, current.textStyles)) return false;
  const stored = saved.checklist ?? [];
  const checklist = current.checklist ?? [];
  return stored.length === checklist.length && checklist.every((row, index) => {
    const original = stored[index];
    return original.id === row.id && original.text === row.text && original.done === row.done;
  });
}

export default function NoteWindow({ id }: { id: string }) {
  const { snapshot, error, mutate, dispatch, reload, retryLoad, retrying } = useSnapshot();
  const { confirm, dismissConfirmation } = useAppConfirmation();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [checklistTouched, setChecklistTouched] = useState(false);
  const [editorGeneration, setEditorGeneration] = useState<number | null>(null);
  const [pendingCommitGeneration, setPendingCommitGeneration] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const composing = useRef(false);
  const bodyInput = useRef<HTMLTextAreaElement>(null);
  const lastTextField = useRef<'title' | 'body'>('body');
  const bodyFocused = useRef(false);
  const sinceGeneration = useRef<number>();
  const snapshotRef = useRef(snapshot); snapshotRef.current = snapshot;
  const draftRef = useRef(draft); draftRef.current = draft;
  const entry = snapshot?.data.items.find(item => item.id === id);
  const category = snapshot?.data.categories.find(item => item.id === entry?.categoryId);
  const layout = snapshot?.workspace.windows[id];
  const collapsed = layout?.collapsed ?? false;
  const dockSide = layout?.dockSide ?? 'right';
  const [edgePeek, setEdgePeek] = useState(false);
  const edgeHoverTimer = useRef<ReturnType<typeof setTimeout>>();
  const edgeLeaveTimer = useRef<ReturnType<typeof setTimeout>>();
  const settings = snapshot?.data.settings;
  const { theme, palette } = windowTheme(settings);
  const tone = islandThemeTone(theme, palette);
  const owners = useEntryEditOwners(snapshot?.generation);
  const workbenchOwns = owners[id] === 'workbench';
  const editing = (api.isDesktop ? owners[id] === 'note' : editorGeneration === snapshot?.generation) &&
    layout?.visible !== false && Boolean(entry && !entry.archived && !entry.trashed);
  const pendingCommit = pendingCommitGeneration !== null && pendingCommitGeneration === snapshot?.generation;
  const draftId = `note-${id}`;
  const { stage, flush } = useDraftPersistence(dispatch, draftId, snapshot?.generation);
  const announce = (reason: unknown) => setNotice(String(reason));

  useLayoutEffect(() => {
    const root = document.documentElement;
    const colors = Object.entries(islandThemeStyle(theme, palette));
    root.dataset.noteTone = tone;
    for (const [name, value] of colors) root.style.setProperty(name, String(value));
    return () => {
      delete root.dataset.noteTone;
      for (const [name] of colors) root.style.removeProperty(name);
    };
  }, [theme, palette, tone]);

  useEffect(() => {
    const resetComposing = () => { composing.current = false; };
    window.addEventListener('blur', resetComposing);
    return () => {
      window.removeEventListener('blur', resetComposing);
      clearTimeout(edgeHoverTimer.current);
      clearTimeout(edgeLeaveTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!collapsed) {
      clearTimeout(edgeHoverTimer.current);
      clearTimeout(edgeLeaveTimer.current);
      setEdgePeek(false);
    }
  }, [collapsed]);

  useEffect(() => {
    if (!editing || (collapsed && !edgePeek)) bodyFocused.current = false;
    else if (!busy && !pendingCommit && !bodyFocused.current && bodyInput.current) {
      bodyInput.current.focus();
      bodyFocused.current = true;
    }
  }, [busy, collapsed, edgePeek, editing, pendingCommit]);

  useNativeDraftFlush(async () => {
    if (composing.current || busy) throw new Error('请先完成当前正文输入。');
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
  const bodyFormat = editingDraft ? editingDraft.bodyFormat : entry?.bodyFormat;
  const { title, body } = paperTextParts(text);
  // 旧独立便签的纯正文草稿可能缺少清单；仅在本次编辑显式改动清单时才将空数组 [] 透传覆盖保存。
  const draftRows = editingDraft
    ? (checklistTouched ? (editingDraft.checklist ?? []) : (editingDraft.checklist?.length ? editingDraft.checklist : undefined))
    : undefined;
  const rows = draftRows ?? entry?.checklist ?? [];
  const startEditing = async () => {
    const generation = snapshot?.generation;
    if (generation === undefined || busy || editing || workbenchOwns) return;
    setBusy(true);
    setNotice('');
    try {
      await api.claimEntryEdit(id, generation);
      if (!api.isDesktop && snapshotRef.current?.generation === generation) {
        setEditorGeneration(generation);
      }
    } catch (reason) { announce(reason); }
    finally { setBusy(false); }
  };
  const finishEditing = async (generation: number) => {
    await api.releaseEntryEdit(id, generation);
    setChecklistTouched(false);
    setEditorGeneration(current => current === generation ? null : current);
  };
  const change = (value: string, baseRevision?: number, checklist = rows, formatting = remapTextStyles(text, value, textStyles), format = bodyFormat) => {
    if (!entry || !editing) return;
    const next: Draft = { text: value, kind: entry.kind, categoryId: entry.categoryId, schedule: entry.schedule ?? null, editingId: id,
      baseRevision: baseRevision ?? currentDraft?.baseRevision ?? entry.revision ?? 0, checklist, textStyles: formatting, bodyFormat: format };
    setDraft(next); stage(next);
  };
  const updateChecklist = (checklist: PaperRows) => {
    if (!entry || !snapshot || busy || pendingCommit || workbenchOwns || conflict || (!editing && currentDraft)) return false;
    if (editing) { setChecklistTouched(true); change(text, undefined, checklist); return true; }
    return mutate({ type: 'setChecklist', id, expectedRevision: entry.revision ?? 0, checklist }, snapshot.generation);
  };
  const save = async () => {
    const generation = snapshot?.generation;
    if (generation === undefined || !editing || !entry || !currentDraft || busy || conflict || composing.current ||
        !canSavePaperText(text, currentDraft.bodyFormat)) return;
    setBusy(true);
    try {
      const stored = await flush();
      if (stored?.saveError) throw new Error(stored.saveError);
      const result = await dispatch({ type: 'saveEntry', id, expectedRevision: currentDraft.baseRevision ?? 0, kind: entry.kind,
        text, textStyles: currentDraft.textStyles ?? [], bodyFormat: currentDraft.bodyFormat,
        categoryId: currentDraft.categoryId, checklist: checklistTouched ? (currentDraft.checklist ?? []) : draftRows, schedule: entry.schedule ?? null, draftId }, generation);
      setDraft(null);
      setChecklistTouched(false);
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
  const cancelEdit = async () => {
    const generation = snapshot?.generation;
    if (generation === undefined || !editing || busy || pendingCommit || composing.current) return;
    if (currentDraft && !await confirm({ title: '放弃当前草稿', message: '本次正文修改会丢失，已保存的纸笺会保留。',
      action: '放弃草稿', appearance: 'discard-draft' })) return;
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
      setNotice('纸笺已再次更新，请查看已保存的内容后重新确认。');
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
  const setLayout = async (topmost?: boolean, folded?: boolean, dockSideOverride?: 'left' | 'right') => {
    if (busy || composing.current) { setNotice('请先完成当前正文输入。'); return; }
    dismissConfirmation();
    clearTimeout(edgeHoverTimer.current);
    clearTimeout(edgeLeaveTimer.current);
    try {
      const result = await flush();
      const failure = result?.saveError || snapshotRef.current?.saveError;
      if (failure) throw new Error(failure);
      if (folded !== undefined) setEdgePeek(false);
      await api.setNoteWindow(topmost, folded, snapshot?.generation, dockSideOverride ? { dockSide: dockSideOverride } : undefined);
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
  const openWikiTarget = (targetTitle: string) => {
    const latest = snapshotRef.current;
    if (!latest) return;
    const hit = resolveWikiTarget(targetTitle, latest.data.items, id);
    if (hit) {
      void api.openWorkbench(hit.id).catch(announce);
    } else {
      setNotice(`未找到名为「${targetTitle}」的纸笺。`);
    }
  };
  const wikiTargets = (snapshot?.data.items ?? [])
    .filter(item => !item.trashed && item.id !== id)
    .map(item => ({ id: item.id, title: entryTitleOf(item) }));
  const entryTitle = title.trim() || '未命名纸笺';
  const savedTime = entry?.updatedAt ? new Date(entry.updatedAt) : null;
  const savedStatus = savedTime && Number.isFinite(savedTime.getTime()) ? `${noteTime.format(savedTime)} 已保存` : '已保存';
  const savedDraft = snapshot?.data.drafts?.[draftId];
  const draftRetained = snapshot && snapshot.savedRevision >= snapshot.revision &&
    currentDraft && savedDraft && matchesNoteDraft(savedDraft, currentDraft);
  const draftStatus = draftRetained ? '草稿已保留' : '编辑草稿';
  const editAction = currentDraft ? '继续编辑草稿' : body.trim() ? '编辑正文' : '添加正文';
  const failure = snapshot?.saveError || error;

  if (collapsed && !edgePeek) return <main className="note-window folded note-edge-slip" data-dock-side={dockSide} data-theme={theme} data-tone={tone} aria-label="已收起的正文窗口"
    onPointerEnter={() => {
      clearTimeout(edgeLeaveTimer.current);
      clearTimeout(edgeHoverTimer.current);
      edgeHoverTimer.current = setTimeout(() => {
        void api.setNoteWindow(undefined, undefined, snapshot?.generation, { peek: true })
          .then(() => setEdgePeek(true))
          .catch(() => {});
      }, 260);
    }}
    onPointerLeave={() => { clearTimeout(edgeHoverTimer.current); }}>
    <button className="note-edge-open" type="button" aria-label="展开窗口" title={notice || `展开正文窗口 · ${entryTitle}（悬停速览，单击展开，Alt+M）`}
      onClick={() => { clearTimeout(edgeHoverTimer.current); void setLayout(undefined, false); }}>
      <Icon name="down" size={16} /><i className="note-edge-rule" aria-hidden="true" />
      <span className="note-edge-title">{entryTitle}</span>
    </button>
  </main>;

  return <main className={`note-window ${settings?.reducedMotion ? 'motion-reduced' : ''}`} data-theme={theme} data-tone={tone} data-editing={editing || undefined} data-edge-peek={edgePeek || undefined}
    aria-label="正文编辑"
    onPointerEnter={() => { if (collapsed && edgePeek) clearTimeout(edgeLeaveTimer.current); }}
    onPointerLeave={event => {
      if (event.buttons !== 0) return;
      const hasFocusInEditor = Boolean(document.activeElement?.closest('input, textarea, [contenteditable="true"]'));
      if (!collapsed || !edgePeek || Boolean(currentDraft) || hasFocusInEditor || composing.current || busy) return;
      clearTimeout(edgeLeaveTimer.current);
      edgeLeaveTimer.current = setTimeout(() => {
        const stillFocused = Boolean(document.activeElement?.closest('input, textarea, [contenteditable="true"]'));
        const hasSelection = Boolean(window.getSelection()?.toString());
        if (Boolean(draftRef.current) || stillFocused || hasSelection || composing.current || busy) return;
        void api.setNoteWindow(undefined, undefined, snapshot?.generation, { peek: false })
          .then(() => setEdgePeek(false))
          .catch(() => {});
      }, 450);
    }}>
    <header className="note-titlebar">
      <div data-tauri-drag-region className="note-drag">
        <Icon name="edit" size={18} />
        <strong data-tauri-drag-region title={entry ? entryTitle : undefined}>{entry ? entryTitle : '正文编辑'}</strong>
      </div>
      {collapsed && edgePeek ? <button className="icon-button small note-pin" aria-pressed={false} aria-label="固定展开"
        title="固定展开到桌面" onClick={() => { void setLayout(undefined, false); }}>
        <Icon name="pin" size={16} />
      </button> : <button className="icon-button small note-pin" aria-pressed={layout?.topmost ?? false} aria-label="窗口置顶"
        title={layout?.topmost ? '取消置顶' : '窗口置顶'} onClick={() => { void setLayout(!layout?.topmost); }}>
        <Icon name="pin" size={16} />
      </button>}
      <button className="icon-button small" aria-label="收起窗口" title={collapsed && edgePeek ? '立即收回边缘' : '收起到屏幕边缘（Alt+M，也可拖至左右屏边自动吸附）'}
        onClick={() => {
          if (collapsed && edgePeek) {
            if (composing.current || busy) { setNotice('请先完成当前正文输入。'); return; }
            clearTimeout(edgeLeaveTimer.current);
            void flush().then(() => api.setNoteWindow(undefined, undefined, snapshot?.generation, { peek: false }))
              .then(() => setEdgePeek(false)).catch(announce);
          } else {
            void setLayout(undefined, true);
          }
        }}><Icon name="arrow" size={16} /></button>
      <button className="icon-button small" aria-label="关闭窗口" title="关闭窗口" onClick={() => { void close(); }}><Icon name="close" size={16} /></button>
    </header>
    {!entry || entry.archived || entry.trashed ? <div className="note-status">
      <p role={error ? 'alert' : 'status'}>{error || (entry?.trashed ? '这张纸笺已移入废纸篓' : snapshot ? '这张纸笺已归档或不存在' : '正在读取…')}</p>
      {!snapshot && error && <div className="note-recovery-actions">
        <button type="button" className="primary-button" disabled={retrying} onClick={() => { void retryLoad(); }}>{retrying ? '正在读取…' : '重新读取'}</button>
        <button type="button" className="plain-button" onClick={() => { void api.openWorkbenchSection('all').catch(announce); }}>打开纸笺中心</button>
      </div>}
    </div> : <>
      <div className="note-content" onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onBlur={() => { composing.current = false; }}
        onKeyDown={event => {
          if (!editing || event.nativeEvent.isComposing || composing.current) return;
          if ((event.ctrlKey || event.metaKey) && (event.key === 'Enter' || event.key.toLowerCase() === 's')) {
            event.preventDefault();
            void save();
          } else if (event.key === 'Escape' && !event.defaultPrevented) {
            event.preventDefault();
            void cancelEdit();
          }
        }}>
        <div className="note-heading">
          {editing ? <PaperTitleInput className="note-heading-title" text={text} textStyles={textStyles} bodyFormat={bodyFormat} disabled={busy || pendingCommit}
            onFocus={() => { lastTextField.current = 'title'; }}
            onEdit={(value, formatting) => change(value, undefined, rows, formatting)} /> :
            <h1 className="note-heading-title">{title.trim() ? <StyledText text={text} textStyles={textStyles} end={title.length} /> : entryTitle}</h1>}
          {(category || Boolean(entry.tags?.length)) && <small className="note-category"><i aria-hidden="true" /><span>
            {[category?.name, ...(entry.tags ?? [])].filter(Boolean).join(' / ')}</span></small>}
        </div>
        {failure && <aside className="note-save-error" role="alert"><Icon name="info" size={16} /><span>{failure}</span>
          {snapshot?.saveError && !pendingCommit &&
            <button className="text-button" type="button" disabled={busy} onClick={() => { void retrySave(); }}>重试</button>}
        </aside>}
        {workbenchOwns && <p className="note-ownership" role="status">这张纸笺正在纸笺中心编辑。</p>}
        <section className="note-writing" aria-labelledby="note-body-label">
          {editing ? <label id="note-body-label" className="sr-only" htmlFor="note-body">正文</label>
            : <h2 id="note-body-label" className="sr-only">正文</h2>}
          {editing ? <PaperBodyEditor key={snapshot?.generation} ref={bodyInput} className="note-text" id="note-body" aria-label="正文"
            text={text} textStyles={textStyles} bodyFormat={bodyFormat} disabled={busy || pendingCommit}
            wikiTargets={wikiTargets}
            onOpenWikiLink={openWikiTarget}
            onFocus={() => { lastTextField.current = 'body'; }}
            onEnableMarkdown={() => {
              if (composing.current) return;
              change(text, undefined, rows, textStyles, 'markdown');
              requestAnimationFrame(() => bodyInput.current?.focus({ preventScroll: true }));
            }}
            toolbarActions={snapshot && <TemplatePicker templates={snapshot.data.templates} categories={snapshot.data.categories}
              defaultCategories={snapshot.data.defaultCategories} disabled={busy || pendingCommit} textOnly shortLabel="模板"
              onApply={template => {
                if (composing.current) throw new Error('请先结束当前输入。');
                const active = draftRef.current ?? { text, textStyles, bodyFormat, kind: entry.kind, categoryId: entry.categoryId, editingId: id };
                const offset = templateInsertOffset(active.text, lastTextField.current, bodyInput.current);
                const applied = applyTemplate(template, active, snapshot.data, 20000, offset);
                change(applied.draft.text, undefined, rows, applied.draft.textStyles, applied.draft.bodyFormat);
                requestAnimationFrame(() => {
                  const position = applied.cursor - paperTextParts(applied.draft.text).bodyStart;
                  bodyInput.current?.focus();
                  bodyInput.current?.setSelectionRange(Math.max(0, position), Math.max(0, position));
                });
              }} />}
            onEdit={(value, formatting) => change(value, undefined, rows, formatting)} />
            : body.trim() ? <div className="note-body-reader-wrap" title={!busy && !workbenchOwns ? '双击进入编辑' : undefined}
              onDoubleClick={event => {
                if (busy || workbenchOwns || (event.target as HTMLElement)?.closest('a,button,input')) return;
                void startEditing();
              }}><PaperBody text={text} textStyles={textStyles} bodyFormat={bodyFormat} className="note-body-reader"
              onOpenWikiLink={openWikiTarget}
              onToggleTask={(!busy && !pendingCommit && !workbenchOwns && !conflict && !currentDraft && snapshot && entry) ? (nextText, nextStyles) => {
                setBusy(true);
                void dispatch({
                  type: 'saveEntry',
                  id,
                  expectedRevision: entry.revision ?? 0,
                  kind: entry.kind,
                  text: nextText,
                  textStyles: nextStyles,
                  bodyFormat: entry.bodyFormat,
                  categoryId: entry.categoryId,
                  checklist: entry.checklist ?? [],
                  schedule: entry.schedule ?? null,
                }, snapshot.generation).catch(announce).finally(() => setBusy(false));
              } : undefined} /></div>
            : <button type="button" className="note-body-empty" disabled={busy || workbenchOwns}
              onClick={() => { void startEditing(); }}><Icon name="plus" size={17} />{editAction}</button>}
        </section>
        {rows.length > 0 && <section className="note-checks" aria-labelledby="note-check-label">
          <div className="note-check-heading"><h2 id="note-check-label">待办清单</h2><span>{rows.filter(row => row.done).length} / {rows.length} 完成</span></div>
          <PaperChecklist rows={rows} onChange={updateChecklist}
            disabled={busy || pendingCommit || workbenchOwns || conflict || (!editing && Boolean(currentDraft))} />
        </section>}
        {editing && conflict && <DraftConflict saved={entry} disabled={busy}
          onDiscard={() => { void cancelEdit(); }} onKeep={() => { void keepDraft(); }} />}
      </div>
      <footer className="note-footer">
        <div className="note-footer-status">
          <small className="note-count">{bodyFormat === 'markdown' ? computeMarkdownStats(body).words : [...body].length} 字</small>
          <span className="note-save-status" data-notice={Boolean(failure || notice || pendingCommit)} role="status" title={failure || notice}>
            {failure || pendingCommit ? '待保存' : notice || (currentDraft ? draftStatus : editing ? '正在编辑' : savedStatus)}
          </span>
        </div>
        <div className="note-footer-actions">
          {(!editing || !currentDraft) && !pendingCommit && <button type="button" className="text-button note-workbench-action" disabled={busy}
            onClick={() => { void openInWorkbench(); }}>编辑纸笺 <Icon name="launch" size={13} /></button>}
          {!editing && !pendingCommit && body.trim() && <button type="button" className="primary-button note-edit-action" disabled={busy || workbenchOwns}
            onClick={() => { void startEditing(); }}>{editAction}</button>}
          {pendingCommit ? <button type="button" className="primary-button" disabled={busy}
            onClick={() => { void retrySave(); }}>重试保存</button> : editing && <>
            <button type="button" className="plain-button" disabled={busy} onClick={() => { void cancelEdit(); }}>取消编辑</button>
            <button type="button" className="primary-button"
              disabled={!currentDraft || busy || conflict || !canSavePaperText(text, currentDraft.bodyFormat)}
              onClick={() => { void save(); }}>保存内容</button>
          </>}
        </div>
      </footer>
    </>}
  </main>;
}
