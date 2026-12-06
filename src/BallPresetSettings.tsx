import type { BallShellAction, BallShellMotion } from './ball-shell';
import { lazy, Suspense, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { AiComposer } from './AiComposer';
import { generateBallDesign, type AiRequest } from './ai-client';
import { useAppConfirmation } from './AppConfirmation';
import { ballDesignExample, exportBallDesign, importBallDesign, importedBallSurface, legacyBallDesign, sameBallDesign as sameDesign, staticBallSurface, validateBallDesign } from './ball-design';
import type { BallDesign, BallDesignAction, BallDesignPreset, BallScenario } from './ball-design';
import { StitchIcon as Icon } from './icons';
import { ballPresetLimit, floatingIslandShapes, floatingIslandStyles } from './types';
import type { BallEditorDraft, FloatingBallPreset, Settings, Snapshot } from './types';
import { useSettingsDrafts } from './settings-drafts';
import './ball-presets.css';
import './named-palette-library.css';

const noPresets: BallDesignPreset[] = [];
const BallShellSettings = lazy(() => import('./BallShellSettings'));
const BallEffectLibrary = lazy(() => import('./BallEffectLibrary'));
const presetsPerPage = 5;
const designNameLimit = 32;
const designFileLimit = 1024 * 1024;
const jsonEncoder = new TextEncoder();

type BusyAction = 'validate' | 'import' | 'export' | 'save' | 'apply' | 'rename' | 'remove' | 'builtin' | 'restore';
type Feedback = { text: string; error?: boolean; builtin?: boolean };

function isValidDesignName(name: string) {
  return Boolean(name) && [...name].length <= designNameLimit && !/[\u0000-\u001F\u007F-\u009F]/.test(name);
}

function readDesignText(design: BallDesign) {
  const formatted = JSON.stringify(design, null, 2);
  const limit = design.motionMix ? designFileLimit : (design.version === 2 ? 256 : 64) * 1024;
  return jsonEncoder.encode(formatted).length <= limit ? formatted : JSON.stringify(design);
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message || fallback : typeof error === 'string' && error ? error : fallback;
}

function PresetPagination({ label, listId, page, pageCount, onPage }: {
  label: string; listId: string; page: number; pageCount: number; onPage: (page: number) => void;
}) {
  if (pageCount < 2) return null;
  return <nav className="ball-preset-pagination" aria-label={label}>
    <span className="sr-only" role="status">第 {page + 1} 页，共 {pageCount} 页</span>
    <button type="button" className="plain-button" aria-controls={listId} disabled={page === 0}
      onClick={() => onPage(page - 1)}>上一页</button>
    {Array.from({ length: pageCount }, (_, index) => <button key={index} type="button" className="plain-button"
      aria-controls={listId} aria-label={`第 ${index + 1} 页`} aria-current={index === page ? 'page' : undefined}
      onClick={() => onPage(index)}>{index + 1}</button>)}
    <button type="button" className="plain-button" aria-controls={listId} disabled={page === pageCount - 1}
      onClick={() => onPage(page + 1)}>下一页</button>
  </nav>;
}

export default function BallPresetSettings({
  settings, preview, previewStage, themeStyle, tone, backdrop, onBackdrop, motionEnabled,
  appearanceResetKey, onPreview, onOpenAiSettings, onChange, onRevealPreview, onBuiltinApplied,
  studioTab, onPreviewMotion, onPreviewEffect,
}: {
  settings: Settings;
  themeStyle: CSSProperties;
  tone: string;
  backdrop: 'light' | 'dark';
  onBackdrop: (backdrop: 'light' | 'dark') => void;
  motionEnabled: boolean;
  preview?: BallDesign;
  previewStage?: ReactNode;
  appearanceResetKey?: number;
  onPreview: (draft?: BallDesign) => void;
  onOpenAiSettings: () => void;
  onChange: (action: BallDesignAction | BallShellAction) => Promise<Snapshot>;
  onRevealPreview: (trigger: HTMLButtonElement) => void;
  onBuiltinApplied: () => void;
  studioTab?: 'basic' | 'shell' | 'effect' | 'custom';
  onPreviewMotion?: (motion: BallShellMotion | undefined, scene: BallScenario, playKey: number) => void;
  onPreviewEffect?: (design: BallDesign | undefined, scenario: BallScenario, playKey: number) => void;
}) {
  const id = useId();
  const { confirm } = useAppConfirmation();
  const mounted = useRef(true);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const { drafts, setDraft, flush } = useSettingsDrafts();
  const slot = drafts.ball;
  const reopenEditor = useRef(Boolean(slot));
  const [savedSelection, setSavedSelection] = useState<BallEditorDraft>();
  const editor = slot?.candidate || slot?.rawJson !== undefined ? slot : savedSelection;
  const source = slot?.source ?? 'ai';
  const setSource = (value: 'ai' | 'json') => setDraft('ball', current => ({ ...current, source: value === 'ai' ? undefined : value }));
  const { selected, candidate, fromAi } = editor ?? {};
  const validatedJson = useMemo(() => candidate ? readDesignText(candidate) : '', [candidate]);
  const json = editor?.rawJson ?? validatedJson;
  const name = editor?.name ?? candidate?.name ?? '';
  const [busy, setBusy] = useState<BusyAction>();
  const [feedback, setFeedback] = useState<Feedback>();
  const [renaming, setRenaming] = useState<{ id: string; name: string }>();
  const focusRenameInput = useRef<string>();
  const focusRenameButton = useRef<string>();
  const inlinePreview = useRef<HTMLDivElement>(null);
  const revealInlinePreview = useRef(false);
  const candidateRevision = useRef(0);
  const pendingAction = useRef(false);
  useLayoutEffect(() => { candidateRevision.current += 1; }, [appearanceResetKey]);

  const presets = settings.ballDesigns ?? noPresets;
  const linked = selected?.legacy ? undefined : presets.find(item => item.id === selected?.id);
  const existing = linked && selected?.baseDesign && sameDesign(linked.design, selected.baseDesign) ? linked : undefined;
  const changedOriginal = selected && !selected.legacy && !existing;
  const active = settings.activeBallDesign;
  const activeIndex = presets.findIndex(item => item.id === active?.id);
  const [page, setPage] = useState(() => Math.max(0, Math.floor(activeIndex / presetsPerPage)));
  const pageCount = Math.max(1, Math.ceil(presets.length / presetsPerPage));
  const visiblePage = Math.min(page, pageCount - 1);
  const firstIndex = visiblePage * presetsPerPage;
  const legacy = settings.floatingBallPresets ?? [];
  const [legacyPage, setLegacyPage] = useState(0);
  const legacyPageCount = Math.ceil(legacy.length / presetsPerPage);
  const visibleLegacyPage = Math.max(0, Math.min(legacyPage, legacyPageCount - 1));
  const firstLegacyIndex = visibleLegacyPage * presetsPerPage;
  const focusAfterRemoval = useRef(false);
  const firstVisiblePreset = useRef<HTMLButtonElement>(null);
  const importButton = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    if (page !== visiblePage) setPage(visiblePage);
    if (!busy && focusAfterRemoval.current) {
      focusAfterRemoval.current = false;
      (firstVisiblePreset.current ?? importButton.current)?.focus({ preventScroll: true });
    }
  }, [busy, page, visiblePage]);

  const artwork = active?.design;
  const defaultBase = artwork?.motionMix && !active?.id && artwork.name === '当前球面' && !artwork.layers.length &&
    !artwork.base && !artwork.layout && !artwork.states && !artwork.legacyAppearance;
  const builtin = (!active || Boolean(defaultBase)) && !settings.floatingBallAppearance;
  const builtinShape = builtin ? settings.floatingIslandShape ?? 'circle' : 'circle';
  const builtinStyle = builtin ? settings.floatingIslandStyle ?? 'paper' : 'paper';
  const nameForSave = name.trim();
  const validName = isValidDesignName(nameForSave);
  const duplicate = Boolean(nameForSave) && presets.some(item =>
    item.id !== existing?.id && item.design.name.toLowerCase() === nameForSave.toLowerCase());
  const full = presets.length >= ballPresetLimit && !existing;
  const uncheckedJson = json !== validatedJson;
  const canValidate = Boolean(json.trim()) && jsonEncoder.encode(json).length <= designFileLimit;
  const jsonSizeError = Boolean(json.trim()) && !canValidate;
  const nameError = duplicate || Boolean(nameForSave) && !validName;
  const jsonErrorId = id + '-json-error';
  const nameErrorId = id + '-name-error';
  const canApply = Boolean(candidate && !uncheckedJson && !busy);
  const canSave = canApply && validName && !duplicate && !full;
  const candidateForExport = uncheckedJson ? undefined : candidate ?? active?.design;

  function editCandidate(patch: Partial<BallEditorDraft>) {
    setDraft('ball', current => ({ ...savedSelection, ...current, ...patch }));
  }

  function replaceCandidate(value?: BallEditorDraft) {
    setDraft('ball', current => ({ composer: current?.composer, source: current?.source, ...value }));
  }

  function showCandidate(design: BallDesign, selection?: BallEditorDraft['selected'], ai = false, saved = false, reveal = true) {
    candidateRevision.current += 1;
    revealInlinePreview.current = reveal;
    const value = { candidate: design, selected: selection, fromAi: ai || undefined, preview: true };
    setSavedSelection(saved ? value : undefined);
    replaceCandidate(saved ? undefined : value);
    onPreview(design);
  }

  function cancelPreview() {
    candidateRevision.current += 1;
    revealInlinePreview.current = false;
    setSavedSelection(undefined);
    replaceCandidate();
    setFeedback(undefined);
    onPreview(undefined);
  }

  async function run(action: BusyAction, fallback: string, task: () => Promise<void>) {
    if (pendingAction.current) return;
    pendingAction.current = true;
    candidateRevision.current += 1;
    setBusy(action);
    setFeedback(undefined);
    try {
      await task();
    } catch (error) {
      setFeedback({ text: errorMessage(error, fallback), error: true, builtin: action === 'builtin' || action === 'restore' });
    } finally {
      pendingAction.current = false;
      setBusy(undefined);
    }
  }

  function selectPreset(preset: BallDesignPreset) {
    setFeedback(undefined);
    showCandidate(preset.design, { id: preset.id, baseDesign: preset.design }, false, true);
  }

  function selectLegacy(preset: FloatingBallPreset) {
    setFeedback({ text: '可以应用旧方案，也可以保存到插件库。' });
    showCandidate(legacyBallDesign(preset), { id: preset.id, legacy: true });
  }

  async function generate(request: AiRequest) {
    const revision = ++candidateRevision.current;
    const design = await importedBallSurface(await generateBallDesign(request));
    return { design, revision };
  }

  async function reviewDraftSurface(design: BallDesign) {
    if (existing && sameDesign(existing.design, design) ||
        legacy.some(item => item.id === selected?.id && sameDesign(legacyBallDesign(item), design))) return true;
    const still = await importedBallSurface(design);
    if (still === design) return true;
    if (mounted.current) {
      showCandidate(still);
      setFeedback({ text: '已从旧草稿提取静态球面。请查看预览后再应用或保存。' });
    }
    return false;
  }

  function applyDesign(action: Extract<BallDesignAction, { type: 'applyBallDesign' }>, showApplied = false) {
    void run('apply', '应用未完成，请重试。', async () => {
      if (action.design && !await reviewDraftSurface(action.design)) return;
      const { data } = await onChange(action);
      if (!mounted.current) return;
      if (showApplied) {
        if (slot?.preview) setDraft('ball', current => current && ({ ...current, preview: undefined }));
        onPreview(undefined);
      }
      setFeedback({ text: data.settings.dock === 'float' ? '已应用到悬笺球。' : '已应用，切换到桌面悬笺球后可见。' });
    });
  }

  function applyBuiltin(action: Extract<BallDesignAction, { type: 'applyBuiltinBallDesign' | 'restoreDefaultBallDesign' }>) {
    const restore = action.type === 'restoreDefaultBallDesign';
    void run(restore ? 'restore' : 'builtin', restore ? '恢复默认未完成，请重试。' : '应用未完成，请重试。', async () => {
      await onChange(action);
      if (!mounted.current) return;
      if (slot?.preview) setDraft('ball', current => current && ({ ...current, preview: undefined }));
      onPreview(undefined);
      onBuiltinApplied();
      if (restore) setFeedback({ text: '已恢复默认圆球。', builtin: true });
    });
  }

  function apply() {
    if (!candidate || !canApply) return;
    const saved = existing && sameDesign(existing.design, candidate);
    applyDesign(saved ? { type: 'applyBallDesign', id: existing.id } : { type: 'applyBallDesign', design: candidate });
  }

  function saveAndApply() {
    if (!candidate || !canSave) return;
    const presetId = existing?.id ?? crypto.randomUUID();
    const design = { ...candidate, name: nameForSave };
    void run('save', '保存并应用未完成，请重试。', async () => {
      if (!await reviewDraftSurface(candidate)) return;
      await flush();
      const snapshot = await onChange({ type: 'saveBallDesign', id: presetId, design, activate: true,
        finishDraft: slot?.candidate ? true : undefined });
      const saved = snapshot.data.settings.ballDesigns ?? noPresets;
      const index = saved.findIndex(item => item.id === presetId);
      if (index < 0 || snapshot.data.settings.activeBallDesign?.id !== presetId) throw new Error('保存并应用未完成，请重试。');
      if (!mounted.current) {
        setDraft('ball', current => current?.candidate === slot?.candidate && current?.name === slot?.name &&
          current?.rawJson === slot?.rawJson ? { composer: current?.composer, source: current?.source } : current);
        return;
      }
      setPage(Math.floor(index / presetsPerPage));
      showCandidate(saved[index].design, { id: presetId, baseDesign: saved[index].design }, fromAi, true, false);
      setFeedback({ text: '方案已保存并应用。' });
    });
  }

  function endRename(id: string) {
    focusRenameButton.current = id;
    setRenaming(undefined);
  }

  function rename(preset: BallDesignPreset, newName: string) {
    void run('rename', '重命名未完成，请重试。', async () => {
      const { data } = await onChange({ type: 'renameBallDesign', id: preset.id, name: newName });
      if (!mounted.current) return;
      const renamed = data.settings.ballDesigns?.find(item => item.id === preset.id);
      if (!renamed) throw new Error('这套球面方案已不存在。');
      if (existing?.id === preset.id && !slot?.candidate && slot?.rawJson === undefined) {
        const updated = { candidate: renamed.design, selected: { id: renamed.id, baseDesign: renamed.design }, fromAi, preview: preview ? true : undefined };
        setSavedSelection(updated);
        if (preview) onPreview(renamed.design);
      }
      endRename(preset.id);
    });
  }

  function remove(preset: BallDesignPreset) {
    void run('remove', '移除未完成，请重试。', async () => {
      const using = active?.id === preset.id;
      if (!await confirm({ title: '移除悬笺球方案', message: '将移除「' + preset.design.name + '」。' +
        (using ? '桌面上正在使用的效果会保留。' : ''), action: '移除方案' })) return;
      await onChange({ type: 'deleteBallDesign', id: preset.id });
      if (!mounted.current) return;
      focusAfterRemoval.current = true;
      if (selected?.id === preset.id && !selected.legacy && !slot?.candidate && slot?.rawJson === undefined) cancelPreview();
      setFeedback({ text: '方案已移除。' });
    });
  }

  async function resolveImportedSurface(original: BallDesign): Promise<{ design: BallDesign; strippedCustomMix?: boolean }> {
    try {
      return { design: await importedBallSurface(original) };
    } catch (cause) {
      if (original.motionMix && cause instanceof Error && cause.message.includes('自定义球内动效')) {
        const { motionMix: _mix, ...withoutMix } = original;
        return { design: staticBallSurface(withoutMix), strippedCustomMix: true };
      }
      throw cause;
    }
  }

  function validate() {
    if (!canValidate) return;
    void run('validate', '方案验证失败，请检查 JSON。', async () => {
      const original = await validateBallDesign(json);
      const { design, strippedCustomMix } = await resolveImportedSurface(original);
      if (!mounted.current) return;
      showCandidate(design, !strippedCustomMix && original === design ? selected : undefined);
      setFeedback({ text: strippedCustomMix ? '已忽略未内置的球内动效并提取静态球面，可在下方另选球内动效。'
        : original === design ? '验证通过。' : '已提取静态球面。自定义球内动效仅保留在原稿中。' });
    });
  }

  function importFile() {
    void run('import', '导入未完成，请检查方案文件。', async () => {
      const original = await importBallDesign();
      if (!original) return;
      const { design, strippedCustomMix } = await resolveImportedSurface(original);
      if (!mounted.current) return;
      setSource('json');
      showCandidate(design);
      setFeedback({ text: strippedCustomMix ? '已忽略未内置的球内动效并导入静态球面，可在下方另选球内动效。'
        : original === design ? '已导入预览。' : '已导入静态球面。自定义球内动效仅保留在原文件中。' });
    });
  }

  function exportFile() {
    if (!candidateForExport) return;
    void run('export', '导出未完成，请重试。', async () => {
      if (await exportBallDesign(candidateForExport)) setFeedback({ text: 'JSON 方案已导出。' });
    });
  }

  useLayoutEffect(() => {
    const target = inlinePreview.current;
    if (!target || !revealInlinePreview.current) return;
    revealInlinePreview.current = false;
    const scroller = target.closest<HTMLElement>('.workbench-settings');
    if (!scroller) return;
    const viewport = scroller.getBoundingClientRect();
    const sticky = scroller.querySelector('.settings-sticky-bar');
    const top = Math.max(viewport.top, sticky?.getBoundingClientRect().bottom ?? viewport.top) + 8;
    const bottom = viewport.bottom - 8;
    const previewBounds = target.getBoundingClientRect();
    const resultBounds = target.parentElement?.getBoundingClientRect();
    const bounds = resultBounds && resultBounds.height <= bottom - top ? resultBounds : previewBounds;
    if (bounds.bottom > bottom) scroller.scrollTop += bounds.bottom - bottom;
    else if (bounds.top < top) scroller.scrollTop += bounds.top - top;
  });

  const showBuiltins = !studioTab || studioTab === 'basic';
  const showCustom = !studioTab || studioTab === 'custom';
  const showShell = !studioTab || studioTab === 'shell';
  const showEffect = !studioTab || studioTab === 'effect';

  return <>{(showBuiltins || showCustom) && <section className={`island-appearance-options ball-preset-settings${studioTab === 'basic' ? ' ball-preset-builtins-only' : ''}`} aria-labelledby={id}>
    <header className="ball-preset-heading">
      <div className="ball-preset-library-name">
        <h2 id={id}>{studioTab === 'custom' ? '自定义球面方案' : '基础与形态'}</h2>
        {active && <small className="ball-preset-current" title={active.design.name}>使用中 · {active.design.name}</small>}
      </div>
      <button type="button" className="plain-button" disabled={Boolean(busy)}
        onClick={() => applyBuiltin({ type: 'restoreDefaultBallDesign' })}>恢复默认圆球</button>
    </header>
    {showBuiltins && <>
    <div className="ball-preset-builtins">
      <fieldset className="island-appearance-row" disabled={Boolean(busy)}>
        <legend>球体形态</legend>
        <div className="island-ball-style-options island-ball-shape-options">
          {floatingIslandShapes.map(([shape, label]) => <label key={shape} className="island-ball-style-choice">
            <input type="radio" className="sr-only" name="悬笺球形态" value={shape} checked={builtin && builtinShape === shape}
              onChange={() => applyBuiltin({ type: 'applyBuiltinBallDesign', shape, style: builtinStyle })} />
            <span className="island-ball-shape-sample" data-shape={shape} aria-hidden="true" />
            <span>{label}</span>
          </label>)}
        </div>
      </fieldset>
      <fieldset className="island-appearance-row" disabled={Boolean(busy)}>
        <legend>球面材质</legend>
        <div className="island-ball-style-options">
          {floatingIslandStyles.map(([style, label]) => <label key={style} className="island-ball-style-choice">
            <input type="radio" className="sr-only" name="球面样式" value={style} checked={builtin && builtinStyle === style}
              onChange={() => applyBuiltin({ type: 'applyBuiltinBallDesign', shape: builtinShape, style })} />
            <span className="ball-preset-material-sample" data-style={style} aria-hidden="true" />
            <span>{label}</span>
          </label>)}
        </div>
      </fieldset>
    </div>
    {feedback?.builtin && <p className="ball-preset-feedback" role={feedback.error ? 'alert' : 'status'}
      data-error={feedback.error || undefined}>{feedback.text}</p>}
    </>}
    {showCustom && <details className="ball-preset-custom" open={studioTab === 'custom' ? true : undefined} ref={node => { if (node && reopenEditor.current) { node.open = true; reopenEditor.current = false; } }}>
      <summary id={id + '-custom'} className="ball-preset-toggle"><span>自定义方案 <small>AI 设计与文件导入</small></span><Icon name="down" size={15} /></summary>
      <div className="ball-preset-content" role="region" aria-labelledby={id + '-custom'}>
      <section className="ball-preset-library" aria-labelledby={id + '-library'}>
        <div className="ball-preset-library-title">
          <div className="ball-preset-library-name">
            <h3 id={id + '-library'}>我的球面方案</h3>
            <small>{presets.length} / {ballPresetLimit}</small>
          </div>
          <div className="ball-preset-file-actions">
            <button ref={importButton} type="button" className="plain-button" disabled={Boolean(busy)} onClick={importFile}>
              {busy === 'import' ? '正在导入…' : '导入 JSON'}
            </button>
            <button type="button" className="plain-button" disabled={Boolean(busy) || !candidateForExport} onClick={exportFile}>
              {busy === 'export' ? '正在导出…' : '导出 JSON'}
            </button>
          </div>
        </div>
        {presets.length > 0 && <ul id={id + '-presets'} className="ball-preset-list" aria-labelledby={id + '-library'}>
          {presets.slice(firstIndex, firstIndex + presetsPerPage).map((preset, index) => {
            const applied = active?.id === preset.id && sameDesign(active.design, preset.design);
            const newName = renaming?.id === preset.id ? renaming.name.trim() : undefined;
            const canRename = newName !== undefined && isValidDesignName(newName) && newName !== preset.design.name &&
              !presets.some(item => item.id !== preset.id && item.design.name.toLowerCase() === newName.toLowerCase());
            return <li key={preset.id} data-selected={existing?.id === preset.id || undefined} data-applied={applied || undefined}>
              {renaming?.id === preset.id ? <form className="appearance-library-rename" onSubmit={event => {
                event.preventDefault();
                if (newName !== undefined && canRename && !busy) rename(preset, newName);
              }}>
                <input aria-label="新的球面方案名称" value={renaming.name} maxLength={designNameLimit * 2} readOnly={Boolean(busy)}
                  ref={input => {
                    if (input && focusRenameInput.current === preset.id) {
                      focusRenameInput.current = undefined;
                      input.focus({ preventScroll: true });
                      input.select();
                    }
                  }} onChange={event => setRenaming({ id: preset.id, name: event.currentTarget.value })}
                  aria-invalid={newName !== preset.design.name && !canRename || undefined}
                  onKeyDown={event => {
                    if (event.key !== 'Escape' || event.nativeEvent.isComposing || busy) return;
                    event.preventDefault();
                    event.stopPropagation();
                    endRename(preset.id);
                  }} />
                <button type="submit" className="primary-button" disabled={!canRename || Boolean(busy)}>保存名称</button>
                <button type="button" className="plain-button" data-library-action="edit" disabled={Boolean(busy)}
                  onClick={() => endRename(preset.id)}>取消</button>
              </form> : <>
                <button ref={index === 0 ? firstVisiblePreset : undefined} type="button" className="ball-preset-item"
                  aria-pressed={existing?.id === preset.id} title={preset.design.name} disabled={Boolean(busy)} onClick={() => selectPreset(preset)}>
                  <span>{preset.design.name}</span>
                </button>
                <div className="appearance-library-actions">
                  <button type="button" className={applied ? 'plain-button' : 'primary-button'} data-library-action="apply"
                    aria-label={'应用方案 ' + preset.design.name} aria-pressed={applied} disabled={Boolean(busy) || applied}
                    onClick={() => applyDesign({ type: 'applyBallDesign', id: preset.id }, true)}>
                    {applied ? <><Icon name="check" size={14} />使用中</> : '应用'}
                  </button>
                  <button type="button" className="plain-button" data-library-action="edit" disabled={Boolean(busy)}
                    aria-label={'重命名方案 ' + preset.design.name} onClick={() => {
                      focusRenameInput.current = preset.id;
                      setRenaming({ id: preset.id, name: preset.design.name });
                    }} ref={button => {
                      if (button && focusRenameButton.current === preset.id) {
                        focusRenameButton.current = undefined;
                        button.focus({ preventScroll: true });
                      }
                    }}>重命名</button>
                  <button type="button" className="plain-button" data-library-action="remove" disabled={Boolean(busy)}
                    aria-label={'移除方案 ' + preset.design.name} onClick={() => remove(preset)}>移除</button>
                </div>
              </>}
            </li>;
          })}
        </ul>}
        <PresetPagination label="球面方案分页" listId={id + '-presets'} page={visiblePage} pageCount={pageCount} onPage={setPage} />

        {legacy.length > 0 && <div className="ball-preset-legacy">
          <h4 id={id + '-legacy'}>旧版球面方案</h4>
          <ul id={id + '-legacy-presets'} aria-labelledby={id + '-legacy'}>
            {legacy.slice(firstLegacyIndex, firstLegacyIndex + presetsPerPage).map(preset => {
              const chosen = selected?.legacy && selected.id === preset.id;
              return <li key={preset.id} data-selected={chosen || undefined}>
                <button className="ball-preset-item" type="button" aria-pressed={Boolean(chosen)}
                  title={preset.name} disabled={Boolean(busy)} onClick={() => selectLegacy(preset)}><span>{preset.name}</span></button>
              </li>;
            })}
          </ul>
          <PresetPagination label="旧版球面方案分页" listId={id + '-legacy-presets'} page={visibleLegacyPage}
            pageCount={legacyPageCount} onPage={setLegacyPage} />
        </div>}

      </section>

      <section className="ball-preset-editor" aria-labelledby={id + '-editor'}>
        <div className="ball-preset-editor-heading">
          <h3 id={id + '-editor'}>编辑方案</h3>
          <div className="island-settings-segments" role="group" aria-label="方案编辑方式">
            {([['ai', 'AI 生成'], ['json', 'JSON 编辑']] as const).map(([value, label]) =>
              <button type="button" key={value} aria-pressed={source === value} disabled={Boolean(busy)}
                onClick={() => { if (source !== value) candidateRevision.current += 1; setSource(value); }}>{label}</button>)}
          </div>
        </div>
        <div hidden={source !== 'ai'}><AiComposer target="ball" disabled={source !== 'ai' || Boolean(busy)} requestEpoch={appearanceResetKey}
          placeholder="例如：蓝灰色磨砂圆球，外围一圈细铜刻度，中央留给白色读数，临近截止时改用琥珀色边线。"
          generate={generate} onOpenServices={onOpenAiSettings}
          onPromptInvalidated={() => { if (fromAi) cancelPreview(); }} onDiscard={cancelPreview}
          onGenerated={({ design, revision }) => {
            if (revision !== candidateRevision.current) return;
            showCandidate(design, undefined, true);
            setFeedback({ text: 'AI 方案已生成。' });
          }} /></div>
        {source === 'json' && <div className="ball-preset-json">
          <label htmlFor={id + '-json'}>方案 JSON</label>
          <textarea id={id + '-json'} rows={9} value={json} readOnly={Boolean(busy)} spellCheck={false}
            maxLength={designFileLimit} aria-invalid={jsonSizeError || undefined}
            aria-describedby={jsonSizeError ? jsonErrorId : undefined}
            placeholder="粘贴方案 JSON，也可以载入示例后修改" onChange={event => {
              candidateRevision.current += 1;
              const text = event.currentTarget.value;
              editCandidate({ rawJson: text === validatedJson ? undefined : text, fromAi: undefined });
              setFeedback(undefined);
            }} />
          <div className="ball-preset-file-actions">
            <button type="button" className="plain-button" disabled={Boolean(busy)} onClick={() => {
              candidateRevision.current += 1;
              editCandidate({ selected: undefined, rawJson: readDesignText(ballDesignExample), fromAi: undefined });
              setFeedback(undefined);
            }}>载入示例</button>
            <button type="button" className="plain-button" disabled={Boolean(busy) || !canValidate} onClick={validate}>
              {busy === 'validate' ? '正在验证…' : '验证并预览'}
            </button>
          </div>
          {jsonSizeError && <p id={jsonErrorId} className="island-setting-hint">搭配文件最大 1 MiB，独立方案第 1 版最大 64 KiB，第 2 版最大 256 KiB。</p>}
        </div>}

        {(candidate || uncheckedJson) && <div className="ball-preset-result" aria-label="方案预览与保存" role="group">
          <div className="ball-preset-result-preview" ref={inlinePreview}>
            <div className="ball-preset-result-heading">
              <strong className="ai-result-title">{uncheckedJson ? 'JSON 已修改，等待验证' : preview ? '当前方案预览' : '方案草稿已保留'}</strong>
              {candidate && !uncheckedJson &&
                <button type="button" className="plain-button" disabled={Boolean(busy)} onClick={event => {
                  if (preview) {
                    onRevealPreview(event.currentTarget);
                  } else {
                    revealInlinePreview.current = true;
                    editCandidate({ preview: true });
                    onPreview(candidate);
                  }
                }}>{preview ? '查看完整预览' : '预览草稿'}</button>}
            </div>
            {!uncheckedJson && previewStage}
          </div>
          <div className="ball-preset-save">
            <label className="ball-preset-name">方案名称
              <input value={name} maxLength={designNameLimit * 2} placeholder="例如：松墨环光"
                disabled={Boolean(busy) || uncheckedJson}
                aria-invalid={nameError || undefined} aria-describedby={nameError ? nameErrorId : undefined} onChange={event => {
                  editCandidate({ name: event.currentTarget.value });
                  setFeedback(undefined);
                }} />
            </label>
            <div className="ball-preset-actions">
              <button type="button" className="plain-button" disabled={Boolean(busy)} onClick={cancelPreview}>取消预览</button>
              {existing && <button type="button" className="plain-button" disabled={!canApply} onClick={() => {
                editCandidate({ selected: undefined, name: '' }); setFeedback(undefined);
              }}>另存副本</button>}
              <button type="button" className="plain-button" disabled={!canApply} onClick={apply}>
                {busy === 'apply' ? '正在应用…' : '仅应用'}
              </button>
              <button type="button" className="primary-button" disabled={!canSave} onClick={saveAndApply}>
                {busy === 'save' ? '正在保存…' : '保存并应用'}
              </button>
            </div>
          </div>
          {(duplicate || full || (nameForSave && !validName)) && <p id={nameError ? nameErrorId : undefined} className="island-setting-hint">
            {duplicate ? '已有同名方案。' : full ? '方案库已满，可先移除一套。' : '请输入 32 字以内的名称。'}
          </p>}
          {changedOriginal && <p className="island-setting-hint">原方案已更改或移除，可将当前草稿另存为新方案。</p>}
        </div>}
        {feedback && !feedback.builtin && <p className="ball-preset-feedback" role={feedback.error ? 'alert' : 'status'}
          data-error={feedback.error || undefined}>{feedback.text}</p>}
      </section>
      </div>
    </details>}
  </section>}
    {showShell && <Suspense fallback={<p role="status">正在载入球体动效…</p>}>
      <BallShellSettings themeStyle={themeStyle} tone={tone} backdrop={backdrop} onBackdrop={onBackdrop}
        studioMode={Boolean(studioTab)} onPreviewMotion={onPreviewMotion}
        requestEpoch={appearanceResetKey} settings={settings} onChange={onChange} onOpenAiSettings={onOpenAiSettings} motionEnabled={motionEnabled} />
    </Suspense>}
    {showEffect && <Suspense fallback={<p role="status">正在载入球内动效…</p>}><BallEffectLibrary settings={settings} themeStyle={themeStyle} tone={tone}
        backdrop={backdrop} onBackdrop={onBackdrop} motionEnabled={motionEnabled} busy={Boolean(busy)}
        studioMode={Boolean(studioTab)} onPreviewEffect={onPreviewEffect}
      onChange={async action => {
        const snapshot = await onChange(action);
        if (mounted.current && action.type === 'applyBallDesign') {
          if (slot?.preview) setDraft('ball', current => current && ({ ...current, preview: undefined }));
          onPreview(undefined);
        }
        return snapshot;
      }} /></Suspense>}
  </>;
}
