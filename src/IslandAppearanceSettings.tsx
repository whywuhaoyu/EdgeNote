import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { StitchIcon as Icon } from './icons';
import { islandThemes, islandThemeStyle, playIslandMotion } from './island-appearance';
import { islandThemeIds } from './types';
import type { Dock, Settings } from './types';
import './island-settings.css';

type PreviewMode = 'compact' | 'peek' | 'capture';
const locations = { top: '顶部', left: '左侧', right: '右侧' } as const;
const previewModes = { compact: '收起', peek: '展开', capture: '快记' } as const;
const exampleTitle = '周五技术方案评审';
const exampleAgenda = [['14:30', '组内技术对齐'], ['16:00', '核对纸笺色阶'], ['17:15', '更新接口说明'], ['18:30', '整理借阅记录']];

function AppearanceOptions<T extends string>({ legend, hint, options, value, disabled, onChange }: {
  legend: string; hint?: string; options: readonly (readonly [T, string])[]; value: T; disabled?: boolean; onChange: (value: T) => void;
}) {
  return <fieldset className="island-appearance-row" disabled={disabled}>
    <legend>{legend}{hint && <small>{hint}</small>}</legend>
    <div className="island-settings-segments">
      {options.map(([key, label]) => <label key={key}>
        <input type="radio" className="sr-only" name={legend} value={key} checked={value === key}
          onClick={value === key ? () => onChange(key) : undefined} onChange={() => onChange(key)} />
        <span>{label}</span>
      </label>)}
    </div>
  </fieldset>;
}

export default function IslandAppearanceSettings({ settings, update }: { settings: Settings; update: (patch: Partial<Settings>) => void }) {
  const [chosenPreview, setChosenPreview] = useState<Dock | null>(null);
  const [mode, setMode] = useState<PreviewMode>('peek');
  const [backdrop, setBackdrop] = useState<'light' | 'dark'>('dark');
  const [playback, setPlayback] = useState(0);
  const [systemReduced, setSystemReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const preview = useRef<HTMLDivElement>(null);
  const dock = chosenPreview ?? settings.dock;
  const theme = settings.islandTheme ?? 'warm';
  const motion = settings.islandMotion ?? (settings.reducedMotion ? 'off' : 'system');
  const effectiveMotion = settings.reducedMotion || systemReduced ? 'off' : motion;
  const summary = settings.islandCompactContent === 'summary';
  const solid = !!settings.solidIslandFallback;
  const fixedSolid = islandThemes[theme].solid;

  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setSystemReduced(preference.matches);
    preference.addEventListener('change', sync);
    sync();
    return () => preference.removeEventListener('change', sync);
  }, []);

  useLayoutEffect(() => {
    if (mode !== 'compact' && preview.current) return playIslandMotion(preview.current, effectiveMotion, dock);
  }, [mode, effectiveMotion, dock, playback]);

  return <div className="island-appearance-pane">
    <div className="island-appearance-form">
      <fieldset className="island-appearance-row">
        <legend>事务岛风格</legend>
        <div className="island-theme-swatches">
          {islandThemeIds.map(id => {
            const sample = islandThemes[id];
            return <label key={id} style={islandThemeStyle(id)}>
              <input className="sr-only" type="radio" name="事务岛风格" value={id} checked={id === theme}
                onClick={id === theme ? () => update({ islandTheme: id }) : undefined} onChange={() => update({ islandTheme: id })} />
              <i className="island-swatch-preview" aria-hidden="true"><i /><i /></i>
              <span>{sample.label}{id === theme && <Icon name="check" size={14} />}</span>
            </label>;
          })}
        </div>
      </fieldset>
      <div className="island-appearance-options">
        <AppearanceOptions legend="顶部材质" hint={fixedSolid ? '科技风格使用实底' : undefined}
          disabled={fixedSolid} options={[[ 'auto', '自动' ], [ 'solid', '实底' ]]} value={solid || fixedSolid ? 'solid' : 'auto'}
          onChange={material => update({ solidIslandFallback: material === 'solid' })} />
        <AppearanceOptions legend="顶部收起内容" options={[[ 'detail', '事项与提醒' ], [ 'summary', '仅显示概况' ]]}
          value={summary ? 'summary' : 'detail'} onChange={islandCompactContent => update({ islandCompactContent })} />
        <AppearanceOptions legend="展开动效"
          options={[[ 'system', '跟随系统' ], [ 'soft', '轻柔' ], [ 'swift', '利落' ], [ 'spring', '轻弹' ], [ 'off', '关闭' ]]}
          value={motion} onChange={islandMotion => update({ islandMotion })} />
        {motion !== 'off' && (settings.reducedMotion || systemReduced) &&
          <div className="island-setting-hint">{systemReduced ? '系统已关闭动画' : '减少动效已开启'}</div>}
      </div>
    </div>
    <section className="island-preview-settings" aria-label="事务岛预览">
      <div className="island-preview-header">
        <strong>事务岛预览</strong>
        <div className="island-preview-controls">
          <div className="island-settings-segments" aria-label="预览位置" role="group">
            {(Object.keys(locations) as Dock[]).map(position => <button type="button" key={position} aria-label={`预览${locations[position]}`}
              aria-pressed={dock === position} onClick={() => setChosenPreview(position)}>{locations[position]}</button>)}
          </div>
          <div className="island-settings-segments" aria-label="预览状态" role="group">
            {(Object.keys(previewModes) as PreviewMode[]).map(state => <button type="button" key={state} aria-label={`预览${previewModes[state]}`}
              aria-pressed={mode === state} onClick={() => setMode(state)}>{previewModes[state]}</button>)}
          </div>
        </div>
      </div>
      <div className="island-preview" ref={preview} style={islandThemeStyle(theme)} data-theme={theme} data-dock={dock} data-state={mode}
        data-backdrop={backdrop} data-material={solid || fixedSolid ? 'solid' : 'auto'} aria-hidden="true">
        {mode === 'compact' ? <div className="island-preview-capsule">
          <i />
          {dock === 'top' ? <>
            <span>{summary ? '专注中' : exampleTitle}</span><time>24:15</time>
            {!summary && <><small>14:30 组内对齐</small><b>完成</b></>}
          </> : <><Icon name="down" size={12} /><span>4 件待办</span></>}
        </div> : mode === 'capture' ? <div className="island-preview-capture">
          <div className="island-preview-entry" data-island-motion-part><small>待办⌄</small><span>明早九点提醒我提交报价</span><Icon name="down" size={12} /></div>
          <div className="island-preview-reminder" data-island-motion-part><small>识别到的提醒</small><time>11月19日 09:00</time><span>事项　提交报价</span></div>
          <div className="island-preview-capture-actions" data-island-motion-part><small>分类　标签　添加文件</small><span>不设提醒</span><b>保存并设提醒</b></div>
        </div> : <div className="island-preview-expanded">
          <header data-island-motion-part><i /><span>{dock === 'top' ? '专注中' : '事务岛 · 4 项'}</span><Icon name="pin" size={12} /><Icon name="more" size={12} /><Icon name="down" size={12} /></header>
          <div className="island-preview-current" data-island-motion-part>
            <div>{exampleTitle}<time>24:15</time></div><small>核对本周里程碑</small><i />
            <div className="island-preview-actions"><b>✓ 完成本次</b><span>推迟 15 分钟</span></div>
          </div>
          <div className="island-preview-agenda" data-island-motion-part>
            <strong>今日余下事项（4）</strong>
            {exampleAgenda.map(([time, title]) => <div key={time}><time>{time}</time><i />{title}</div>)}
          </div>
        </div>}
      </div>
      <div className="island-preview-footer">
        <div className="island-settings-segments" role="group" aria-label="预览桌面">
          <button type="button" aria-pressed={backdrop === 'light'} onClick={() => setBackdrop('light')}>浅色桌面</button>
          <button type="button" aria-pressed={backdrop === 'dark'} onClick={() => setBackdrop('dark')}>深色桌面</button>
        </div>
        <button type="button" className="plain-button island-preview-replay" disabled={effectiveMotion === 'off'}
          onClick={() => { if (mode === 'compact') setMode('peek'); setPlayback(value => value + 1); }}>
          <Icon name="play" size={15} />播放动效
        </button>
      </div>
      <p className="island-setting-hint">风格即时生效，位置与状态仅供预览</p>
    </section>
  </div>;
}
