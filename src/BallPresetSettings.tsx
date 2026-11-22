import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { AiComposer } from './AiComposer';
import { generateBallPreset, type GeneratedBallPreset } from './ai-client';
import { useAppConfirmation } from './AppConfirmation';
import { defaultBallAppearance } from './BallDecoration';
import { FloatingBallFace } from './FloatingIslandButton';
import { StitchIcon as Icon } from './icons';
import { ballOrnaments, ballPresetLimit, ballStandbyMotions, floatingIslandStyles } from './types';
import type { FloatingBallAppearance, FloatingBallDesign, FloatingBallPreset, Settings, SurfaceMaterial } from './types';
import './ball-presets.css';

const emptyPresets: FloatingBallPreset[] = [];

export default function BallPresetSettings({ settings, update, preview, onPreview, onOpenAiSettings,
  themeStyle, tone, material, themeAccent, motionEnabled }: {
  settings: Settings;
  update: (patch: Partial<Settings> | ((current: Settings) => Partial<Settings>)) => void;
  preview?: FloatingBallDesign;
  onPreview: (draft?: FloatingBallDesign) => void;
  onOpenAiSettings: () => void;
  themeStyle: CSSProperties;
  tone: string;
  material: SurfaceMaterial;
  themeAccent: string;
  motionEnabled: boolean;
}) {
  const id = useId();
  const { confirm } = useAppConfirmation();
  const [selected, setSelected] = useState<string>();
  const [notice, setNotice] = useState('');
  const previewHeading = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!preview) setSelected(undefined); }, [preview]);
  const presets = settings.floatingBallPresets ?? emptyPresets;
  const existing = presets.find(item => item.id === selected);
  const design: FloatingBallDesign = preview ?? {
    name: '', style: settings.floatingIslandStyle ?? 'paper', appearance: settings.floatingBallAppearance ?? defaultBallAppearance,
  };
  const { motion, ornament, intensity, accent } = design.appearance;
  const name = design.name.trim();
  const validName = Boolean(name && Array.from(name).length <= 32 && !/[\u0000-\u001F\u007F-\u009F]/.test(name));
  const duplicate = presets.some(item => item.id !== selected && item.name.toLowerCase() === name.toLowerCase());
  const full = presets.length >= ballPresetLimit && !existing;
  const editEffect = (patch: Partial<FloatingBallAppearance>) => {
    setNotice('');
    onPreview({ ...design, appearance: { ...design.appearance, ...patch } });
  };
  const active = settings.floatingBallAppearance ?? defaultBallAppearance;
  const applied = presets.find(item => item.style === (settings.floatingIslandStyle ?? 'paper') &&
    item.appearance.motion === active.motion && item.appearance.ornament === active.ornament &&
    item.appearance.intensity === active.intensity && item.appearance.accent === active.accent);

  const select = (preset: FloatingBallPreset) => {
    setNotice('');
    setSelected(preset.id);
    onPreview({ name: preset.name, style: preset.style, appearance: preset.appearance });
  };
  const discard = () => {
    setSelected(undefined);
    setNotice('');
    onPreview(undefined);
  };
  const apply = () => {
    update({ floatingIslandStyle: design.style, floatingBallAppearance: design.appearance });
  };
  const save = () => {
    if (!validName || duplicate || full) return;
    const preset = { ...design, id: selected ?? crypto.randomUUID(), name };
    update(current => ({
      floatingBallPresets: current.floatingBallPresets?.some(item => item.id === preset.id)
        ? current.floatingBallPresets.map(item => item.id === preset.id ? preset : item)
        : [...(current.floatingBallPresets ?? []), preset],
    }));
    setSelected(preset.id);
    onPreview({ ...design, name });
    setNotice('');
  };
  const remove = async (preset: FloatingBallPreset) => {
    if (!await confirm({ title: '移除悬笺球方案', message: '将移除「' + preset.name + '」。当前正在使用的球面效果会保留。',
      action: '移除方案' })) return;
    update(current => ({ floatingBallPresets: (current.floatingBallPresets ?? []).filter(item => item.id !== preset.id) }));
    if (selected === preset.id) discard();
  };

  return <details className="island-appearance-options ball-preset-settings">
    <summary id={id} className="ball-preset-toggle">球面方案与待机动效<Icon name="down" size={15} /></summary>
    <section aria-labelledby={id}>
    <div className="ball-preset-columns">
      <div className="ball-preset-editor">
        <div className="ball-preset-editor-top">
          <div className="ball-preset-editor-heading" ref={previewHeading} tabIndex={-1}>
            <strong>方案预览</strong>
            <small>{motionEnabled ? '专注或临近截止时暂停待机动效。' : '当前已减少动效，预览只显示球面。'}</small>
          </div>
          <div className="island-preview ball-preset-sample" style={themeStyle} data-tone={tone} aria-label="球面方案预览" role="img">
            <div className="island-ball-frame"><span className="island-ball-surface" data-shape="circle" data-surface={material}
              data-ball-style={design.style} data-display="smart">
              <FloatingBallFace count={3} value={3} appearance={design.appearance} motionEnabled={motionEnabled} />
            </span></div>
          </div>
        </div>
        <fieldset className="island-appearance-row">
          <legend>方案的球面样式</legend>
          <div className="island-settings-segments">
            {floatingIslandStyles.map(([value, label]) => <button type="button" key={value} aria-pressed={design.style === value}
              onClick={() => { setNotice(''); onPreview({ ...design, style: value }); }}>{label}</button>)}
          </div>
        </fieldset>
        <fieldset className="island-appearance-row">
          <legend>待机动效</legend>
          <div className="island-settings-segments">
            {ballStandbyMotions.map(([value, label]) => <button type="button" key={value} aria-pressed={motion === value}
              onClick={() => editEffect({ motion: value })}>{label}</button>)}
          </div>
        </fieldset>
        <fieldset className="island-appearance-row">
          <legend>球面饰边</legend>
          <div className="island-settings-segments">
            {ballOrnaments.map(([value, label]) => <button type="button" key={value} aria-pressed={ornament === value}
              onClick={() => editEffect({ ornament: value })}>{label}</button>)}
          </div>
        </fieldset>
        <div className="ball-preset-color">
          <label>饰边与动效颜色<input type="color" value={accent ?? themeAccent}
            onChange={event => editEffect({ accent: event.currentTarget.value.toUpperCase() })} /></label>
          <button type="button" className="plain-button" disabled={!accent} onClick={() => editEffect({ accent: undefined })}>跟随主题</button>
        </div>
        <label className="ball-preset-intensity"><span>效果强度</span>
          <input type="range" min={20} max={80} value={intensity} onChange={event => editEffect({ intensity: event.currentTarget.valueAsNumber })} />
          <output>{intensity}%</output>
        </label>
        <div className="ball-preset-actions">
          <button type="button" className="plain-button" disabled={!preview} onClick={discard}>取消预览</button>
          <button type="button" className="primary-button" disabled={!preview} onClick={apply}>应用到悬笺球</button>
        </div>
      </div>
      <div className="ball-preset-library">
        <div className="ball-preset-library-title">
          <strong>我的球面方案</strong>
          {presets.length > 0 && <small>{presets.length} / {ballPresetLimit}</small>}
        </div>
        {presets.length > 0 ? <ul>
          {presets.map(item => <li key={item.id} data-selected={selected === item.id || undefined}>
            <button type="button" className="ball-preset-item" aria-pressed={selected === item.id} onClick={() => select(item)}>
              <span>{item.name}</span>
              <small>{item.id === applied?.id ? '使用中' : ballStandbyMotions.find(([value]) => value === item.appearance.motion)?.[1]}</small>
            </button>
            <button type="button" className="icon-button small" aria-label={'移除方案 ' + item.name}
              title="移除方案" onClick={() => { void remove(item); }}><Icon name="trash" size={15} /></button>
          </li>)}
        </ul> : <p className="island-setting-hint">暂无已保存的球面方案。</p>}
        <div className="ball-preset-save">
          <label>方案名称<input value={design.name} maxLength={64} placeholder="例如：暖纸轻环"
            onChange={event => { setNotice(''); onPreview({ ...design, name: event.currentTarget.value }); }} /></label>
          <button type="button" className="plain-button" disabled={!validName || duplicate || full} onClick={save}>
            {existing ? '更新方案' : '保存方案'}
          </button>
          {existing && <button type="button" className="text-button" onClick={() => { setSelected(undefined); setNotice(''); onPreview({ ...design, name: '' }); }}>另存副本</button>}
        </div>
        {(duplicate || full || notice) && <p className="island-setting-hint" role="status">
          {duplicate ? '已有同名方案。' : full ? '方案库已满，请先移除一套。' : notice}
        </p>}
        <AiComposer<GeneratedBallPreset> target="ball" placeholder="例如：深绿色细双环，轻微呼吸"
          generate={generateBallPreset} onOpenServices={onOpenAiSettings}
          onGenerated={draft => {
            setSelected(undefined);
            setNotice('AI 方案已生成，可预览、保存或应用。');
            onPreview(draft);
            requestAnimationFrame(() => previewHeading.current?.focus());
          }} />
      </div>
    </div>
    </section>
  </details>;
}
