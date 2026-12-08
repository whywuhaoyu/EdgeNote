import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { generateThemePalette } from './ai-client';
import { AiComposer } from './AiComposer';
import BallSpiritFace from './BallSpiritFace';
import { Icon } from './icons';
import { islandThemeStyle, islandThemeTone, readablePalette } from './island-appearance';
import { paletteNameLimit } from './types';
import type { NamedPalette, PaletteColors, PaletteEditorDraft } from './types';
import { useSettingsDrafts } from './settings-drafts';
import './palette-preview.css';

export function paletteNameAvailable(name: string, palettes: readonly NamedPalette[], id?: string) {
  const clean = name.trim();
  return Boolean(clean) && [...clean].length <= paletteNameLimit &&
    !/[\x00-\x1f\x7f-\x9f]/.test(clean) && !palettes.some(item => item.id !== id && item.name.toLowerCase() === clean.toLowerCase());
}

export function sameNamedPalette(saved: NamedPalette, candidate: NamedPalette): boolean {
  return saved.name === candidate.name.trim() && Object.keys(saved.colors).length === Object.keys(candidate.colors).length &&
    Object.entries(saved.colors).every(([role, value]) => candidate.colors[role as keyof PaletteColors] === value);
}

function availableThemeName(value: string, palettes: readonly NamedPalette[]): string {
  const base = paletteNameAvailable(value, []) ? value.trim() : '新主题';
  let name = base;
  for (let index = 2; !paletteNameAvailable(name, palettes); index += 1) {
    const suffix = ` ${index}`;
    name = [...base].slice(0, paletteNameLimit - suffix.length).join('') + suffix;
  }
  return name;
}

function ThemePalettePreview({ colors }: { colors: PaletteColors }) {
  const tone = islandThemeTone('custom', colors);
  return <div className="theme-palette-preview" data-tone={tone} style={islandThemeStyle('custom', colors)} role="img"
    aria-label="主题效果示意，包括侧栏、纸笺正文、按钮、输入框、下拉框、开关、复选框、滑杆、状态标签和悬笺球纸灵">
    <aside aria-hidden="true">
      <strong>纸笺看板</strong>
      <span className="theme-sample-selected"><Icon name="note" size={14} />全部纸笺</span>
      <span className="theme-sample-hover">常用视图</span>
      <span className="theme-sample-muted">归档</span>
    </aside>
    <div className="theme-sample-main" aria-hidden="true">
      <header className="theme-sample-title"><strong>本周工作安排</strong><span className="theme-sample-primary">新建纸笺</span></header>
      <div className="theme-sample-card">
        <span>核对本周纸笺与待办</span>
        <small className="theme-sample-muted">更新于 09:15</small>
        <div className="theme-sample-statuses">
          <span data-status="success">已完成</span><span data-status="warning">即将到期</span><span data-status="danger">已逾期</span>
        </div>
      </div>
      <div className="theme-sample-controls">
        <span className="theme-sample-field theme-sample-focus">搜索纸笺</span>
        <span className="theme-sample-field">截止时间 <Icon name="down" size={14} /></span>
        <span className="theme-sample-secondary">筛选</span>
      </div>
      <div className="theme-sample-states">
        <span className="theme-sample-toggle" data-on /><span className="theme-sample-toggle" />
        <span className="theme-sample-check"><Icon name="check" size={12} /></span><span className="theme-sample-check" />
        <span className="theme-sample-slider" />
        <span className="theme-sample-spirit" title="悬笺球纸灵预览">
          <BallSpiritFace shape="circle" scenario="idle" motionEnabled={false} />
        </span>
      </div>
    </div>
  </div>;
}

export default function PaletteGenerator({ palettes, settingsOnDisk, onApply, onSave, onSaved, onOpenServices }: {
  palettes: readonly NamedPalette[];
  settingsOnDisk: boolean;
  onApply: (palette: PaletteColors) => void;
  onSave: (scheme: NamedPalette) => Promise<unknown>;
  onSaved: (id: string) => void;
  onOpenServices: () => void;
}) {
  const id = useId();
  const { drafts, setDraft, flush, error: draftError } = useSettingsDrafts();
  const [open, setOpen] = useState(() => Boolean(drafts.palette));
  const draft = drafts.palette;
  const result = draft?.candidate;
  function setResult(candidate?: NamedPalette) {
    setDraft('palette', current => current && ({ ...current, candidate }));
  }
  const submitting = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const name = result?.name ?? '';
  const saved = result && palettes.find(item => item.id === result.id);
  const inLibrary = Boolean(saved && result && sameNamedPalette(saved, result));
  const duplicate = Boolean(name.trim() && !paletteNameAvailable(name, palettes, result?.id));
  const finishDraft = useCallback(async (completed: PaletteEditorDraft) => {
    let cleared = false;
    setDraft('palette', current => {
      if (current !== completed) return current;
      cleared = true;
      return undefined;
    });
    if (!cleared) return;
    try {
      await flush();
    }
    catch (reason) {
      // 配色已入库，清理草稿失败时仍可重试；用户新写的草稿优先。
      setDraft('palette', current => current ?? completed);
      throw reason;
    }
  }, [flush, setDraft]);
  // 资料库顶部的“重试保存”也能完成当前这套方案。
  useEffect(() => {
    if (!draft || !result || !saved || saving) return;
    if (!inLibrary) {
      setDraft('palette', current => current?.candidate === result
        ? { ...current, candidate: { ...current.candidate, id: crypto.randomUUID() } } : current);
    } else if (settingsOnDisk && !draftError) {
      void finishDraft(draft).then(() => {
        if (error) { setError(''); onSaved(result.id); }
      }).catch(reason => setError(reason instanceof Error ? reason.message : String(reason)));
    }
  }, [draft, saved, error, result, saving, inLibrary, settingsOnDisk, draftError, onSaved, setDraft, finishDraft]);

  async function save() {
    if (!draft || !result || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    setError('');
    try {
      await flush();
      await onSave({ ...result, name: name.trim() });
      await finishDraft(draft);
      onSaved(result.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return <section className="island-appearance-options palette-generator" aria-labelledby={id}>
    <div className="island-motion-heading">
      <h2 id={id}>AI 配色</h2>
      <button className="plain-button" type="button" aria-expanded={open} aria-controls={id + '-form'} onClick={() => setOpen(!open)}>
        {open ? '收起' : <><Icon name="spark" size={15} />生成配色</>}
      </button>
    </div>
    <div id={id + '-form'} hidden={!open}>
      <div className="ai-palette-workspace" data-has-result={Boolean(result) || undefined}>
        <AiComposer target="palette" disabled={!open || saving}
          placeholder="例如：暖白像旧书纸，正文用深墨色，主按钮用松绿，边框和输入框压低饱和度，选中项用浅绿"
          generate={generateThemePalette} onOpenServices={onOpenServices} onPromptInvalidated={() => { setError(''); setResult(undefined); }}
          onGenerated={({ name, colors }) => {
            setError('');
            setResult({ id: crypto.randomUUID(), name: availableThemeName(name, palettes), colors: readablePalette(colors) });
          }} />
        {result && <div className="palette-generator-result" aria-label="配色预览" role="group">
          <strong className="ai-result-title">配色预览</strong>
          <ThemePalettePreview colors={result.colors} />
          <div className="ai-palette-save">
            {(error || duplicate) && <div className="ai-palette-save-feedback">
              {error && <p role="alert" className="palette-generator-error">{error}</p>}
              {duplicate && <small>请使用 24 字以内、未使用过的名称。</small>}
            </div>}
            <label>方案名称<input value={name} maxLength={paletteNameLimit * 2} placeholder="例如：雨后的松林"
              readOnly={saving || inLibrary} aria-invalid={duplicate || undefined} onChange={event => {
                setError(''); setResult({ ...result, name: event.target.value });
              }} /></label>
            <div className="ai-palette-save-actions">
              <button type="button" className="plain-button" disabled={saving || inLibrary} onClick={() => onApply(result.colors)}>仅应用</button>
              <button type="button" className="primary-button" disabled={saving || !name.trim() || duplicate}
                onClick={() => { void save(); }}>{saving ? '正在保存…' : inLibrary ? '重试保存' : '保存并应用'}</button>
            </div>
          </div>
        </div>}
      </div>
    </div>
  </section>;
}
