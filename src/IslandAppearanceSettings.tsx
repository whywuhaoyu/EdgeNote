import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { StitchIcon as Icon } from './icons';
import { islandThemes, islandThemeStyle, islandThemeTone, playIslandMotion } from './island-appearance';
import { categoryNameLengthRange, floatingIslandSizeRange, floatingIslandStyles, islandOpacityRange, islandPanelHeightRange, islandSideLengthRange, islandThemeIds, islandWidthRange } from './types';
import type { Category, DefaultCategories, Dock, IslandPalette, Settings } from './types';
import { FloatingBallFace } from './FloatingIslandButton';
import './island-settings.css';

type PreviewMode = 'compact' | 'peek' | 'capture';
type IslandDock = Exclude<Dock, 'float'>;
const locations = { top: '顶部', left: '左侧', right: '右侧' } as const;
const previewModes = { compact: '收起', peek: '展开', capture: '快记' } as const;
const exampleTitle = '周五技术方案评审';
const exampleAgenda = [
  { time: '20:30', title: '整理接口评审记录', status: '即将到期' },
  { time: '16:00', title: '核对纸笺色阶', status: '紧急' },
  { time: '14:30', title: '组内技术对齐', status: '今日' },
];
const exampleNotes = [{ time: '', title: '周会笔记', status: '' }, { time: '', title: '纸笺色阶记录', status: '' }];
const contentOptions = [['auto', '自动'], ['today', '今日待办'], ['category', '指定分类']] as const;
const motionOptions = [
  ['system', '跟随系统'], ['soft', '轻柔'], ['swift', '利落'], ['spring', '轻弹'],
  ['reveal', '揭页'], ['cascade', '回落'], ['halo', '光晕'], ['off', '关闭'],
] as const;

function ThemeColorControl({ label, value, onSave }: { label: string; value: string; onSave: (color: string) => void }) {
  const control = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const input = control.current;
    if (!input) return;
    const commit = () => onSave(input.value.toUpperCase());
    input.addEventListener('change', commit);
    return () => input.removeEventListener('change', commit);
  }, [onSave]);
  return <label className="island-theme-color">
    <span>{label}</span><span className="island-theme-color-value">
      <input type="color" ref={control} defaultValue={value} aria-label={label} /><code>{value}</code>
    </span>
  </label>;
}

function AppearanceOptions<T extends string>({ legend, hint, options, value, disabled, inline, hideLegend, onChange }: {
  legend: string; hint?: string; options: readonly (readonly [T, string])[]; value: T; disabled?: boolean;
  inline?: boolean; hideLegend?: boolean; onChange: (value: T) => void;
}) {
  return <fieldset className={`island-appearance-row${inline ? ' island-appearance-inline' : ''}`} disabled={disabled}>
    <legend className={hideLegend ? 'sr-only' : undefined}>{legend}{hint && <small>{hint}</small>}</legend>
    <div className="island-settings-segments">
      {options.map(([key, label]) => <label key={key}>
        <input type="radio" className="sr-only" name={legend} value={key} checked={value === key}
          onClick={value === key ? () => onChange(key) : undefined} onChange={() => onChange(key)} />
        <span>{label}</span>
      </label>)}
    </div>
  </fieldset>;
}

function IslandSizeSetting({ id, label, resetLabel, range, value, unit = '像素', onPreview, onSave }: {
  id: string; label: string; resetLabel: string; range: { min: number; max: number; default: number };
  value: number; unit?: '像素' | '%'; onPreview: (value: number) => void; onSave: (value: number) => void;
}) {
  const slider = useRef<HTMLInputElement>(null);
  const beforeInput = useRef(value);
  const [numberText, setNumberText] = useState<string | null>(null);
  const { min, max } = range;
  const valueUnit = unit === '%' ? '%' : ' 像素';
  const fill = { '--island-width-fill': `${(value - min) / (max - min) * 100}%` } as CSSProperties;

  useEffect(() => {
    const input = slider.current;
    if (!input) return;
    // 变化中的滑杆只更新预览，提交选择时保存一次。
    const save = () => onSave(input.valueAsNumber);
    input.addEventListener('change', save);
    return () => input.removeEventListener('change', save);
  }, [onSave]);

  return <div className="island-width-setting">
    <div className="island-width-label">
      <label htmlFor={id}>{label}</label>
      <small className="sr-only" id={`${id}-hint`}>{min} 至 {max}{valueUnit}，默认 {range.default}{valueUnit}</small>
    </div>
    <div className="island-width-track">
      <input id={id} ref={slider} type="range" min={min} max={max} value={value} style={fill}
        aria-describedby={`${id}-hint`} onChange={event => onPreview(event.currentTarget.valueAsNumber)} />
    </div>
    <div className="island-width-actions">
        <label className="island-size-input">
          <input type="number" min={min} max={max} step={1} value={numberText ?? value}
            aria-label={`${label}数值`} aria-describedby={`${id}-hint`}
            onFocus={() => { beforeInput.current = value; onPreview(value); }}
            onChange={event => {
              const { value: text, valueAsNumber: number } = event.currentTarget;
              setNumberText(text);
              if (Number.isInteger(number) && number >= min && number <= max) onPreview(number);
            }}
            onBlur={event => {
              setNumberText(null);
              const number = event.currentTarget.valueAsNumber;
              if (!Number.isFinite(number)) { onPreview(beforeInput.current); return; }
              const next = Math.min(max, Math.max(min, Math.round(number)));
              onPreview(next);
              if (beforeInput.current !== next) onSave(next);
            }}
            onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} />
          <span aria-hidden="true">{unit}</span>
        </label>
        <button type="button" className="plain-button" aria-label={resetLabel} onClick={() => {
          onPreview(range.default);
          onSave(range.default);
        }}>恢复</button>
    </div>
  </div>;
}

export default function IslandAppearanceSettings({ settings, categories, defaultCategories, systemReduced, update }: {
  settings: Settings; categories: Category[]; defaultCategories?: DefaultCategories;
  systemReduced: boolean;
  update: (patch: Partial<Settings> | ((current: Settings) => Partial<Settings>)) => void;
}) {
  const [surface, setSurface] = useState<'island' | 'ball'>(settings.dock === 'float' ? 'ball' : 'island');
  const [chosenPreview, setChosenPreview] = useState<IslandDock | null>(null);
  const [islandMode, setIslandMode] = useState<PreviewMode>('peek');
  const [ballMode, setBallMode] = useState<PreviewMode>('compact');
  const [backdrop, setBackdrop] = useState<'light' | 'dark'>('dark');
  const [playback, setPlayback] = useState(0);
  const isBall = surface === 'ball';
  const mode = isBall ? ballMode : islandMode;
  const setMode = isBall ? setBallMode : setIslandMode;
  const savedWidth = settings.islandWidth ?? islandWidthRange.default;
  const savedSideLength = settings.islandSideLength ?? islandSideLengthRange.default;
  const savedPanelHeight = settings.islandPanelHeight ?? islandPanelHeightRange.default;
  const savedCompactOpacity = settings.islandCompactOpacity ?? islandOpacityRange.default;
  const savedPanelOpacity = settings.islandPanelOpacity ?? islandOpacityRange.default;
  const savedBallSize = settings.floatingIslandSize ?? floatingIslandSizeRange.default;
  const ballStyle = settings.floatingIslandStyle ?? 'paper';
  const categoryNameLimit = settings.categoryNameLimit ?? categoryNameLengthRange.default;
  const [width, setWidth] = useState<number>(savedWidth);
  const [sideLength, setSideLength] = useState<number>(savedSideLength);
  const [panelHeight, setPanelHeight] = useState<number>(savedPanelHeight);
  const [compactOpacity, setCompactOpacity] = useState<number>(savedCompactOpacity);
  const [panelOpacity, setPanelOpacity] = useState<number>(savedPanelOpacity);
  const [ballSize, setBallSize] = useState<number>(savedBallSize);
  const preview = useRef<HTMLDivElement>(null);
  const previousPreviewMode = useRef(mode);
  const previewSpeed = (mode === 'compact' ? settings.islandCollapseSpeed : settings.islandExpandSpeed) ?? 'standard';
  const dock = isBall ? 'float' : chosenPreview ?? (settings.dock === 'float' ? 'top' : settings.dock);
  const sidePreviewDock = dock === 'left' || (dock === 'top' && settings.dock === 'left') ? 'left' : 'right';
  const theme = settings.islandTheme ?? 'warm';
  const placement = settings.islandCategoryPlacement ?? 'left';
  const base = islandThemes[theme];
  const themeColors = settings.islandPalette?.[theme];
  const themeTone = islandThemeTone(theme, themeColors);
  const colorFields: [keyof IslandPalette, string, string][] = [
    ['button', '主按钮背景', base.accent], ['buttonText', '主按钮文字', base.onAccent],
  ];
  if (theme === 'custom') colorFields.unshift(['paper', '纸面颜色', base.paper], ['ink', '正文颜色', base.ink]);
  const motion = settings.islandMotion ?? (settings.reducedMotion ? 'off' : 'system');
  const effectiveMotion = settings.reducedMotion || systemReduced ? 'off' : motion;
  const summary = settings.islandCompactContent === 'summary';
  const explicitCategory = categories.find(category => category.id === settings.islandCategoryId);
  const legacyCategoryId = settings.islandContent === 'tasks' ? defaultCategories?.task
    : settings.islandContent === 'notes' ? defaultCategories?.note : undefined;
  const legacyCategory = categories.find(category => category.id === legacyCategoryId);
  const selectedCategory = settings.islandContent === 'category' ? explicitCategory : legacyCategory;
  const content = settings.islandContent === 'category' || legacyCategory ? 'category' : settings.islandContent === 'today' ? 'today' : 'auto';
  const categoryIsNotes = selectedCategory !== undefined && selectedCategory.id === defaultCategories?.note;
  const focusedPreview = content === 'auto';
  const previewSummary = selectedCategory?.name ?? `今日 ${exampleAgenda.length} 件待办`;
  const previewRows = categoryIsNotes ? exampleNotes : exampleAgenda;
  const panelRows = isBall ? previewRows.slice(0, 2) : previewRows;
  const compactCaption = summary ? (focusedPreview ? '专注中' : previewSummary) : previewRows[0].title;
  const compactTimer = (summary ? focusedPreview : Boolean(previewRows[0].time)) ? '24:15' : undefined;
  const ballPreviewActivity = !compactTimer ? undefined : summary ? 'focus' : 'deadline';
  const previewStyle = {
    ...islandThemeStyle(theme, themeColors, mode === 'compact' ? compactOpacity : mode === 'peek' ? panelOpacity : 100),
    '--preview-capsule-width': `${width / islandWidthRange.max * 96}%`,
    '--preview-side-length': `${sideLength / islandSideLengthRange.max * 60}%`,
    '--preview-panel-height': `${48 + (panelHeight - islandPanelHeightRange.min) / (islandPanelHeightRange.max - islandPanelHeightRange.min) * 46}%`,
    '--island-compact-opacity': `${compactOpacity}%`,
    '--island-panel-opacity': `${panelOpacity}%`,
    '--preview-ball-size': `${ballSize}px`,
    '--ball-progress': '220deg',
  } as CSSProperties;
  const solid = !!settings.solidIslandFallback;
  const fixedSolid = base.solid;
  const customOpacity = compactOpacity < islandOpacityRange.default;

  function changeThemeColor(key: keyof IslandPalette, color: string) {
    update(current => ({ islandPalette: { ...current.islandPalette,
      [theme]: { ...current.islandPalette?.[theme], [key]: color },
    } }));
  }

  function restoreThemeColors() {
    update(current => {
      const islandPalette = { ...current.islandPalette };
      delete islandPalette[theme];
      return { islandPalette };
    });
  }

  useLayoutEffect(() => {
    const compact = mode === 'compact';
    const modeChanged = previousPreviewMode.current !== mode;
    previousPreviewMode.current = mode;
    if (preview.current && (!compact || modeChanged)) return playIslandMotion(preview.current, effectiveMotion, dock, previewSpeed, compact);
  }, [mode, effectiveMotion, dock, playback, previewSpeed]);

  useEffect(() => setWidth(savedWidth), [savedWidth]);
  useEffect(() => setSideLength(savedSideLength), [savedSideLength]);
  useEffect(() => setPanelHeight(savedPanelHeight), [savedPanelHeight]);
  useEffect(() => setCompactOpacity(savedCompactOpacity), [savedCompactOpacity]);
  useEffect(() => setPanelOpacity(savedPanelOpacity), [savedPanelOpacity]);
  useEffect(() => setBallSize(savedBallSize), [savedBallSize]);

  const stepCategoryNameLimit = (step: number) => update(current => ({
    categoryNameLimit: Math.max(categoryNameLengthRange.min, Math.min(categoryNameLengthRange.max,
      (current.categoryNameLimit ?? categoryNameLengthRange.default) + step)),
  }));

  const previewStates = <div className="island-settings-segments" aria-label="预览状态" role="group">
    {(Object.keys(previewModes) as PreviewMode[]).map(state => <button type="button" key={state} aria-label={`预览${previewModes[state]}`}
      aria-pressed={mode === state} onClick={() => setMode(state)}>{previewModes[state]}</button>)}
  </div>;
  const previewBackdrop = <div className="island-settings-segments" role="group" aria-label="预览桌面">
    <button type="button" aria-pressed={backdrop === 'light'} onClick={() => setBackdrop('light')}>浅色桌面</button>
    <button type="button" aria-pressed={backdrop === 'dark'} onClick={() => setBackdrop('dark')}>深色桌面</button>
  </div>;

  const visualPreview = <div className="island-preview" ref={preview} style={previewStyle} data-theme={theme} data-tone={themeTone}
    data-category-placement={placement} data-dock={dock} data-state={mode}
    data-compact-translucent={customOpacity || undefined} data-panel-translucent={panelOpacity < islandOpacityRange.default || undefined}
    data-backdrop={backdrop} data-material={solid || fixedSolid || customOpacity ? 'solid' : 'auto'} aria-hidden="true">
    {mode === 'compact' && dock === 'float' ? <div className="island-preview-ball island-ball-surface" data-island-motion-part
      data-ball-style={ballStyle} data-activity={ballPreviewActivity}>
      <FloatingBallFace kind={ballPreviewActivity} value={ballPreviewActivity === 'deadline' ? '3时08分' : compactTimer ?? previewRows.length} />
    </div> : mode === 'compact' ? <div className="island-preview-capsule" data-island-motion-part>
      <i />
      {dock !== 'top' ? <>
        <Icon name="down" size={12} />
        <div className="island-preview-side-readout"><span>{compactCaption}</span>{compactTimer && <time>{compactTimer}</time>}</div>
      </> : <>
        <span>{compactCaption}</span>
        {compactTimer && <time>{summary ? compactTimer : `还有 ${compactTimer}`}</time>}
        {!summary && !categoryIsNotes && <b>完成</b>}
      </>}
    </div> : <div className="island-preview-expanded" data-island-motion-surface>
      <header data-island-motion-part><i /><span>{mode === 'capture' ? '快记' : focusedPreview ? '专注中 · 番茄钟' : '悬笺 · 事务岛'}</span><Icon name="pin" size={12} /><Icon name="down" size={12} /></header>
      <div className="island-preview-workspace">
        {mode === 'peek' && <div className="island-preview-tabs" data-island-motion-part>
          <span data-selected={!selectedCategory || undefined}>全部</span>
          {categories.map(category => <span key={category.id} data-selected={category === selectedCategory || undefined}>{category.name}</span>)}
        </div>}
        <div className="island-preview-list">
          {mode === 'capture' ? <div className="island-preview-inline-capture" data-island-motion-part>
            <div className="island-preview-entry">明早九点提醒我提交报价</div>
            <div className="island-preview-capture-actions"><span>明天 09:00</span><b>存入纸笺</b></div>
          </div> : focusedPreview && <div className="island-preview-current" data-island-motion-part>
            <div><strong>{exampleTitle}</strong><time>24:15</time></div><i />
          </div>}
          {mode === 'peek' && <div className="island-preview-agenda" data-island-motion-part>
            {panelRows.map(({ time, title, status }) => <div key={title}>
              {time ? <time className="island-preview-row-meta">{time}</time> : <Icon name="note" size={11} />}
              <span>{title}</span>{status && <small data-urgent={status === '紧急' || undefined}>{status}</small>}
            </div>)}
          </div>}
        </div>
      </div>
      {focusedPreview && mode === 'peek' && <footer className="island-preview-actions" data-island-motion-part><b>完成本次</b><span>推迟 15 分钟</span></footer>}
    </div>}
  </div>;

  const islandSettings = <div className="island-appearance-pane">
    <div className="island-appearance-form">
      <fieldset className="island-appearance-row">
        <legend>事务岛主题<small>{base.label} · {customOpacity ? '可调纸面' : solid || fixedSolid ? '实底' : '自动材质'}</small></legend>
        <div className="island-theme-swatches">
          {islandThemeIds.map(id => {
            const sample = islandThemes[id];
            return <label key={id} style={islandThemeStyle(id, settings.islandPalette?.[id])}>
              <input className="sr-only" type="radio" name="事务岛风格" value={id} checked={id === theme}
                onClick={id === theme ? () => update({ islandTheme: id }) : undefined} onChange={() => update({ islandTheme: id })} />
              <i className="island-swatch-preview" aria-hidden="true"><i /><i /></i>
              <span>{sample.label}{id === theme && <Icon name="check" size={14} />}</span>
            </label>;
          })}
        </div>
      </fieldset>
      <section className="island-appearance-options island-theme-color-settings" aria-labelledby="island-color-heading">
        <div className="island-motion-heading">
          <h2 id="island-color-heading">{base.label}配色</h2>
          <button className="text-button" type="button" disabled={!themeColors} onClick={restoreThemeColors}>恢复当前主题</button>
        </div>
        <div className="island-theme-color-grid">
          {colorFields.map(([key, label, fallback]) => {
            const value = themeColors?.[key] ?? fallback;
            return <ThemeColorControl key={`${theme}-${key}-${value}`} label={label} value={value}
              onSave={color => changeThemeColor(key, color)} />;
          })}
        </div>
        <p className="island-setting-hint">字色对比不足时自动调整。</p>
      </section>
      <section className="island-appearance-options island-content-options" aria-label="显示、材质和收起内容">
        <AppearanceOptions legend="显示内容" hint="用于收起与展开" options={contentOptions} value={content}
          onChange={islandContent => update(islandContent === 'category'
            ? { islandContent, islandCategoryId: selectedCategory?.id ?? explicitCategory?.id ?? null }
            : { islandContent })} />
        {content === 'category' && <label className="island-content-target">
          <span>展示目标</span><strong>{selectedCategory?.name ?? '选择分类'}</strong><i className="paper-select-indicator" aria-hidden="true" />
          <select aria-label="事务岛展示分类" value={selectedCategory?.id ?? ''} onChange={event => update({
            islandContent: 'category', islandCategoryId: event.target.value || null,
          })}>
            <option value="">{categories.length ? '选择分类' : '尚无分类'}</option>
            {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select>
        </label>}
        <AppearanceOptions inline legend="分类栏位置" options={[[ 'left', '左侧' ], [ 'top', '顶部' ], [ 'right', '右侧' ]]}
          value={placement} onChange={islandCategoryPlacement => update({ islandCategoryPlacement })} />
        <div className="island-category-limit-setting">
          <span><label htmlFor="category-name-limit">分类名称字数上限</label>
            <small id="category-name-limit-tip">{categoryNameLengthRange.min}–{categoryNameLengthRange.max} 字，仅用于新建和改名</small>
          </span>
          <div className="island-category-stepper">
            <button type="button" aria-label="减少分类名称字数上限" disabled={categoryNameLimit <= categoryNameLengthRange.min}
              onClick={() => stepCategoryNameLimit(-1)}><Icon name="collapse" size={14} /></button>
            <span className="island-size-input">
              <input key={categoryNameLimit} id="category-name-limit" type="number" aria-describedby="category-name-limit-tip"
                min={categoryNameLengthRange.min} max={categoryNameLengthRange.max} step={1} defaultValue={categoryNameLimit}
                onBlur={event => {
                  const target = event.currentTarget;
                  if (!target.validity.valid || !Number.isInteger(target.valueAsNumber)) { target.value = String(categoryNameLimit); return; }
                  if (target.valueAsNumber !== categoryNameLimit) update({ categoryNameLimit: target.valueAsNumber });
                }} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} />
              <span aria-hidden="true">字</span>
            </span>
            <button type="button" aria-label="增加分类名称字数上限" disabled={categoryNameLimit >= categoryNameLengthRange.max}
              onClick={() => stepCategoryNameLimit(1)}><Icon name="plus" size={14} /></button>
          </div>
        </div>
        <AppearanceOptions inline legend="顶部材质" hint={customOpacity ? '使用自定义不透明度' : undefined}
          disabled={fixedSolid || customOpacity} options={[[ 'auto', '自动' ], [ 'solid', '实底' ]]} value={solid || fixedSolid ? 'solid' : 'auto'}
          onChange={material => update({ solidIslandFallback: material === 'solid' })} />
        <AppearanceOptions inline legend="收起内容" options={[[ 'detail', '事项与提醒' ], [ 'summary', '仅显示概况' ]]}
          value={summary ? 'summary' : 'detail'} onChange={islandCompactContent => update({ islandCompactContent })} />
      </section>
      <section className="island-appearance-options island-dimension-settings" aria-labelledby="island-opacity-title">
        <h2 id="island-opacity-title">纸面不透明度</h2>
        <IslandSizeSetting id="island-compact-opacity" label="收起岛不透明度" resetLabel="恢复收起不透明度" unit="%"
          range={islandOpacityRange} value={compactOpacity}
          onPreview={value => { setCompactOpacity(value); setMode('compact'); }}
          onSave={islandCompactOpacity => update({ islandCompactOpacity })} />
        <IslandSizeSetting id="island-panel-opacity" label="展开面板不透明度" resetLabel="恢复面板不透明度" unit="%"
          range={islandOpacityRange} value={panelOpacity}
          onPreview={value => { setPanelOpacity(value); setMode('peek'); }}
          onSave={islandPanelOpacity => update({ islandPanelOpacity })} />
        <p className="island-setting-hint island-opacity-system-hint">系统偏好实底，当前预览使用实底。</p>
      </section>
    </div>
    <div className="island-appearance-aside">
      <section className="island-preview-settings" aria-label="事务岛预览">
        <div className="island-preview-header">
          <strong>事务岛预览</strong>
          <div className="island-preview-controls">
            <div className="island-settings-segments" aria-label="预览位置" role="group">
              {(Object.keys(locations) as IslandDock[]).map(position => <button type="button" key={position} aria-label={`预览${locations[position]}`}
                aria-pressed={dock === position} onClick={() => setChosenPreview(position)}>{locations[position]}</button>)}
            </div>
            {previewStates}
          </div>
        </div>
        {visualPreview}
        <div className="island-preview-footer">{previewBackdrop}<small>位置与状态仅供预览</small></div>
      </section>
      <section className="island-appearance-options island-motion-settings" aria-labelledby="island-motion-heading">
          <div className="island-motion-heading">
            <h2 id="island-motion-heading">展开动效</h2>
            <button type="button" className="plain-button island-preview-replay" disabled={effectiveMotion === 'off'}
              onClick={() => { if (mode === 'compact') setMode('peek'); setPlayback(value => value + 1); }}><Icon name="play" size={14} />播放动效</button>
          </div>
          <AppearanceOptions hideLegend legend="展开动效" options={motionOptions} value={motion}
            onChange={islandMotion => update({ islandMotion })} />
          {motion !== 'off' && (settings.reducedMotion || systemReduced) &&
            <p className="island-setting-hint">{systemReduced ? '系统已关闭动画' : '减少动效已开启'}</p>}
      </section>
      <section className="island-appearance-options island-dimension-settings" aria-labelledby="island-dimension-title">
        <h2 id="island-dimension-title">尺寸调节</h2>
        <IslandSizeSetting id="island-width" label="顶部胶囊宽度" resetLabel="恢复默认宽度" range={islandWidthRange} value={width}
          onPreview={value => { setWidth(value); setChosenPreview('top'); setMode('compact'); }}
          onSave={islandWidth => update({ islandWidth })} />
        <IslandSizeSetting id="island-panel-height" label="展开面板高度" resetLabel="恢复默认面板高度" range={islandPanelHeightRange} value={panelHeight}
          onPreview={value => { setPanelHeight(value); setMode('peek'); }}
          onSave={islandPanelHeight => update({ islandPanelHeight })} />
        <IslandSizeSetting id="island-side-length" label="侧边收起条长度" resetLabel="恢复默认侧边长度" range={islandSideLengthRange} value={sideLength}
          onPreview={value => { setSideLength(value); setChosenPreview(sidePreviewDock); setMode('compact'); }}
          onSave={islandSideLength => update({ islandSideLength })} />
      </section>
    </div>
  </div>;

  return <div className="island-appearance-page">
    <div className="island-surface-picker" role="group" aria-label="外观对象">
      <button type="button" aria-pressed={!isBall} onClick={() => setSurface('island')}><i aria-hidden="true" />事务岛</button>
      <button type="button" aria-pressed={isBall} onClick={() => setSurface('ball')}><i aria-hidden="true" />悬浮球</button>
    </div>
    {isBall ? <div className="island-appearance-pane island-ball-appearance">
      <section className="island-appearance-options island-preview-settings island-ball-preview-settings" aria-label="悬浮球预览">
        <div className="island-preview-header">
          <strong>悬浮球预览</strong>
          <div className="island-preview-controls">{previewStates}</div>
        </div>
        {visualPreview}
        <div className="island-preview-footer">{previewBackdrop}<small>位置与状态仅供预览</small></div>
      </section>
      <section className="island-appearance-options island-ball-controls" aria-labelledby="island-ball-title">
        <h2 id="island-ball-title">桌面悬浮球</h2>
        <fieldset className="island-appearance-row">
          <legend>球面样式</legend>
          <div className="island-ball-style-options" data-tone={themeTone} style={previewStyle}>
            {floatingIslandStyles.map(([key, label]) => <label className="island-ball-style-choice" key={key}>
              <input type="radio" className="sr-only" name="球面样式" value={key} checked={ballStyle === key}
                onClick={ballStyle === key ? () => setBallMode('compact') : undefined}
                onChange={() => { setBallMode('compact'); update({ floatingIslandStyle: key }); }} />
              <span className="island-ball-style-sample island-ball-surface" data-ball-style={key} data-activity="deadline" aria-hidden="true">
                <FloatingBallFace kind="deadline" value="24:15" />
              </span>
              <span>{label}</span>
            </label>)}
          </div>
        </fieldset>
        <IslandSizeSetting id="floating-island-size" label="悬浮球大小" resetLabel="恢复默认球大小" range={floatingIslandSizeRange}
          value={ballSize} onPreview={value => { setBallSize(value); setBallMode('compact'); }}
          onSave={floatingIslandSize => update({ floatingIslandSize })} />
        <p className="island-setting-hint">桌面球面支持滚轮缩放，右键打开快捷操作。</p>
      </section>
    </div> : islandSettings}
  </div>;
}
