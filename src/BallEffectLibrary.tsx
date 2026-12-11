import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useAppConfirmation } from './AppConfirmation';
import { Pagination } from './Pagination';
import { ballEffectCatalog } from './ball-effects';
import { ballScenarios, ballTimerLabel, changeBallEffect, clearBallEffects, clearBallStateEffect, exportBallDesign } from './ball-design';
import type { BallDesign, BallDesignAction, BallEffect, BallEffectTuning, BallScenario } from './ball-design';
import { autoBallEffectTuning, useBuiltinBallEffect } from './ball-effect-tuning';
import { FloatingBallFace } from './FloatingIslandButton';
import BallDesignVisual from './BallDesignVisual';
import { Icon } from './icons';
import { activeBallShell } from './ball-shell';
import { getSurfaceAppearance } from './island-appearance';
import PaperSelect from './PaperSelect';
import type { Settings, Snapshot } from './types';

const sceneNames: Record<BallScenario, string> = {
  idle: '日常', empty: '空闲', upcoming: '下一件', hover: '悬停', pressed: '按下', focus: '专注',
  deadline: '临近截止', due: '到期', overdue: '逾期',
};

type Scope = BallScenario | 'all';

const swatchLayers: Partial<Record<string, readonly string[]>> = {
  'falling-petals': ['petal-west', 'petal-east-tip'],
  'optical-prism': ['facet-northwest'],
  'paper-crane': ['crane-indigo'],
  'lantern-firefly': ['ember-fern', 'ember-ochre'],
  'celadon-koi': ['koi-vermilion'],
  'ginkgo-breeze': ['ginkgo-honey'],
};

function EffectSwatch({ effect }: { effect: BallEffect }) {
  const motifs = swatchLayers[effect.id];
  return <span className="ball-effect-swatch" aria-hidden="true">
    {motifs ? motifs.map(id => {
      const geometry = effect.design.layers.find(layer => layer.id === id)?.geometry;
      return geometry?.kind === 'image' && <img key={id} alt="" draggable={false} src={'data:image/png;base64,' + geometry.png} />;
    }) : <BallDesignVisual design={effect.design} scenario="idle" animate={false} />}
  </span>;
}

export default function BallEffectLibrary({ settings, themeStyle, tone, backdrop, onBackdrop, motionEnabled, busy, onChange, studioMode, onPreviewEffect }: {
  settings: Settings; themeStyle: CSSProperties; tone: string; backdrop: 'light' | 'dark';
  onBackdrop: (backdrop: 'light' | 'dark') => void; motionEnabled: boolean; busy: boolean;
  onChange: (action: BallDesignAction) => Promise<Snapshot>;
  studioMode?: boolean;
  onPreviewEffect?: (design: BallDesign | undefined, scenario: BallScenario, playKey: number) => void;
}) {
  const { showToast, showAlert } = useAppConfirmation();
  const [scope, setScope] = useState<Scope>('all');
  const [scenario, setScenario] = useState<BallScenario>('idle');
  const [replay, setReplay] = useState(0);
  const [choice, setChoice] = useState<BallEffect>();
  const [effectPage, setEffectPage] = useState(0);
  const [tuningDraft, setTuningDraft] = useState<{id: string; value: BallEffectTuning | null}>();
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const applyControls = useRef<HTMLDivElement>(null);
  const [copyName, setCopyName] = useState<string>();
  const pending = useRef(false);
  const [working, setWorking] = useState(false);
  const active = settings.activeBallDesign?.design;
  const defaultFace = useMemo<BallDesign>(() => ({ format: 'edgenote.ball-design', version: 1,
    name: '当前球面', layers: [], legacyAppearance: settings.floatingBallAppearance }), [settings.floatingBallAppearance]);
  const base = active ?? defaultFace;
  const originals = useMemo(() => [...(settings.ballDesigns ?? []).map(preset => preset.design), defaultFace],
    [settings.ballDesigns, defaultFace]);
  const selectedMix = active?.motionMix;
  const current = selectedMix?.effects.find(effect => effect.id === selectedMix.defaultEffect);
  const currentBuiltin = useBuiltinBallEffect(current?.id, current?.design);
  const selected = choice ?? currentBuiltin ?? ballEffectCatalog[0];
  const diameter = settings.floatingIslandSize ?? 56;
  const savedTuning = selectedMix?.tuning?.[selected.id];
  const tuning = tuningDraft?.id === selected.id ? tuningDraft.value : savedTuning;
  const tuningChanged = motifControls.some(({key}) => tuning?.[key] !== savedTuning?.[key]);
  const values = tuning ?? autoBallEffectTuning(selected, diameter);
  const mixed = useMemo(() => changeBallEffect(base, selected, scope, tuning), [base, selected, scope, tuning]);
  const design = useMemo(() => changeBallEffect(base, selected, 'all', tuning), [base, selected, tuning]);
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (scenario !== 'deadline' && scenario !== 'focus') return;
    const period = scenario === 'deadline' ? 300 : 1500;
    const started = Date.now();
    const tick = () => setSeconds(period - Math.floor((Date.now() - started) / 1000) % period);
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [scenario, replay]);
  const shape = settings.floatingIslandShape ?? 'circle';
  const appearance = getSurfaceAppearance(settings, 'ball');
  const material = appearance.material;
  const opacity = appearance.opacity;
  const phase = scenario === 'deadline' || scenario === 'due' || scenario === 'overdue' ? scenario : undefined;
  const display = settings.floatingIslandDisplay ?? 'smart';
  const upcoming = scenario === 'upcoming' ? { label: '明天 10:00', title: '核对评审记录' } : undefined;
  const total = scenario === 'empty' ? 0 : upcoming ? 1 : 3;
  const subject = display === 'count' || scenario === 'empty' ? undefined : upcoming?.title ?? '整理本周工作';
  const locked = busy || working;
  useEffect(() => {
    if (!studioMode || !onPreviewEffect) return;
    onPreviewEffect(design, scenario, replay);
  }, [studioMode, onPreviewEffect, design, scenario, replay]);
  const effectsPerPage = 6;
  const totalEffectPages = Math.max(1, Math.ceil(ballEffectCatalog.length / effectsPerPage));
  const safeEffectPage = Math.min(effectPage, totalEffectPages - 1);
  const visibleEffects = ballEffectCatalog.slice(safeEffectPage * effectsPerPage, safeEffectPage * effectsPerPage + effectsPerPage);
  async function run(task: () => Promise<string | void>) {
    if (pending.current || busy) return;
    pending.current = true;
    setWorking(true);
    try {
      const message = await task();
      if (message) showToast({ message, tone: 'success' });
    } catch (error) {
      showAlert({ title: '球内动效操作未完成', message: error instanceof Error ? error.message : String(error) });
    } finally {
      pending.current = false;
      setWorking(false);
    }
  }
  function portableMix(): BallDesign {
    return { ...base, base: { ...base.base, ...appearance, size: settings.floatingIslandSize ?? 56,
      shape: settings.floatingIslandShape ?? 'circle', style: settings.floatingIslandStyle ?? 'paper',
      display: settings.floatingIslandDisplay ?? 'smart', emptyMode: settings.floatingBallEmptyMode ?? 'next',
      autoShape: settings.floatingIslandAutoShape ?? false } };
  }
  function choose(item: BallEffect) {
    setChoice(item);
    if (item.id !== selected.id) setTuningDraft(undefined);
    const idx = ballEffectCatalog.indexOf(item);
    if (idx >= 0) setEffectPage(Math.floor(idx / effectsPerPage));
  }
  function adjust(value: BallEffectTuning | null) {
    setTuningDraft({id:selected.id, value});
  }
  function bindingButton(target: Scope, id?: string) {
    const effect = selectedMix?.effects.find(item => item.id === id);
    if (!effect) return <span className="ball-effect-inherited">默认 · 原动效</span>;
    const label = (target === 'all' ? '默认' : sceneNames[target]) + ' · ' + effect.design.name;
    return <EffectBinding key={target} effect={effect} label={label} disabled={locked}
      onChoose={original => {
        choose(original);
        setScope(target);
        setScenario(target === 'all' ? 'idle' : target);
        requestAnimationFrame(() => previewHeading.current?.focus());
      }} />;
  }
  return <section className="island-appearance-options ball-preset-settings ball-effect-library" aria-label="球内动效">
    <header className="ball-preset-library-title"><div className="ball-preset-library-name"><h2>球内动效</h2><small>{ballEffectCatalog.length} 款内置</small></div>
    </header>
    <div className="ball-effect-browser">
      <div className="ball-effect-choices-wrap">
      <div className="ball-effect-choices" role="group" aria-label="选择动效" onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key) ||
          locked || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const buttons = [...event.currentTarget.querySelectorAll('button')];
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (index < 0) return;
        const nextRow = buttons.findIndex(button => button.offsetTop !== buttons[0].offsetTop);
        const columns = nextRow > 0 ? nextRow : buttons.length;
        const rowStart = index - index % columns;
        const next = ({ ArrowLeft: Math.max(index - 1, rowStart), ArrowRight: Math.min(index + 1, rowStart + columns - 1, buttons.length - 1),
          ArrowUp: rowStart > 0 ? index - columns : index,
          ArrowDown: rowStart + columns < buttons.length ? Math.min(index + columns, buttons.length - 1) : index,
          Home: 0, End: buttons.length - 1 } as Record<string, number>)[event.key];
        event.preventDefault();
        choose(visibleEffects[next]);
        buttons[next].focus();
      }}>{visibleEffects.map(item => <button
        type="button" key={item.id} aria-pressed={item === selected} tabIndex={item === selected ? 0 : -1}
        data-effect-choice={item.id} disabled={locked} aria-label={item.design.name} onClick={() => choose(item)}>
        <EffectSwatch effect={item} />
        <span>{item.design.name}</span></button>)}</div>
      <Pagination page={safeEffectPage} pageSize={effectsPerPage} totalItems={ballEffectCatalog.length}
        onPageChange={setEffectPage} itemLabel="款动效" ariaLabel="球内动效分页" />
      </div>
      <div className="ball-effect-detail">
        {!studioMode && <div className="ball-effect-stage">
        <header className="ball-effect-preview-heading"><h3 ref={previewHeading} tabIndex={-1}>{selected.design.name}</h3>
          <span>{sceneNames[scenario]}</span></header>
        <div className="ball-effect-preview island-preview appearance-subpreview" data-tone={tone} data-backdrop={backdrop}
          data-preview-effect={selected.id} style={{ ...themeStyle, '--island-ball-size': (settings.floatingIslandSize ?? 56) + 'px',
            '--material-alpha': opacity + '%' } as CSSProperties}>
          <div className="island-ball-frame island-preview-ball-frame" data-shape={shape} role="img" aria-label={selected.design.name + '动效预览'}>
            <span className="ball-subpreview-ball island-ball-surface" data-shape={shape} data-surface={material}
              data-ball-style={settings.floatingIslandStyle ?? 'paper'}
              data-design-surface={design.base?.showSurface === false ? 'artwork' : undefined}
              data-display={display} data-urgent={Boolean(phase) || undefined}
              data-activity={phase ? 'deadline' : scenario === 'focus' ? 'focus' : undefined}>
              <FloatingBallFace diameter={diameter} shellMotion={activeBallShell(settings)} design={design} shape={shape} scenario={scenario} kind={phase ? 'deadline' : scenario === 'focus' ? 'focus' : undefined}
                display={display} upcoming={display === 'smart' ? upcoming : undefined} playKey={replay}
                interaction={scenario === 'hover' || scenario === 'pressed' ? scenario : undefined}
                deadlinePhase={phase} timerAvailable={scenario === 'focus' || phase === 'deadline'} label={sceneNames[scenario]}
                value={phase === 'deadline' || scenario === 'focus' ? ballTimerLabel(seconds) : phase ? sceneNames[phase] : total}
                progress={scenario === 'deadline' ? seconds / 300 : scenario === 'focus' ? seconds / 1500 : 0}
                count={upcoming && display !== 'count' ? 0 : total} totalCount={total} subject={subject}
                surfaceOpacity={opacity} motionEnabled={motionEnabled} />
            </span>
          </div>
        </div>
        </div>}
        <div className="ball-effect-tools">
        <div className="ball-effect-controls">
          <label>试播状态 <PaperSelect value={scenario} onChange={event => setScenario(event.currentTarget.value as BallScenario)}>
            {ballScenarios.map(scene => <option key={scene} value={scene}>{sceneNames[scene]}</option>)}</PaperSelect></label>
          <button type="button" className="plain-button" disabled={!motionEnabled}
            aria-describedby={!motionEnabled ? 'ball-effect-motion-off-hint' : undefined}
            title={motionEnabled ? '重新播放当前状态' : '动效已关闭'}
            onClick={() => setReplay(value => value + 1)}><Icon name="repeat" size={13} /> 重播</button>
          {!motionEnabled && <span id="ball-effect-motion-off-hint" className="sr-only">当前已关闭动效，无法重播。</span>}
          {!studioMode && <div className="island-settings-segments" role="group" aria-label="动效预览背景">
            <button type="button" aria-pressed={backdrop === 'light'} onClick={() => onBackdrop('light')}>浅色</button>
            <button type="button" aria-pressed={backdrop === 'dark'} onClick={() => onBackdrop('dark')}>深色</button>
          </div>}
        </div>
        <div ref={applyControls} className="ball-effect-apply">
          <div className="ball-effect-target">
            <label>应用范围 <PaperSelect value={scope} disabled={locked} onChange={event => {
              const next = event.currentTarget.value as Scope;
              setScope(next); if (next !== 'all') setScenario(next);
            }}><option value="all">全部状态</option>{ballScenarios.map(scene =>
              <option key={scene} value={scene}>{sceneNames[scene]}</option>)}</PaperSelect></label>
            {scope !== 'all' && selectedMix?.states?.[scope] && <button type="button" className="plain-button" disabled={locked}
              title={'恢复' + sceneNames[scope] + '使用的默认动效'} onClick={() => void run(async () => {
                await onChange({ type: 'applyBallDesign', design: clearBallStateEffect(base, scope, originals), motionOnly: true });
                requestAnimationFrame(() => applyControls.current?.querySelector('select')?.focus());
                const fallback = selectedMix.effects.find(item => item.id === selectedMix.defaultEffect);
                return sceneNames[scope] + '已恢复为' + (fallback ? '「' + fallback.design.name + '」' : '球面原动效') + '。';
              })}>恢复此状态</button>}
          </div>
        </div>
        </div>
      </div>
    </div>
    <div className="ball-motif-tuning" role="group" aria-label="图案调节">
      <strong>图案调节</strong>
      <div className="island-settings-segments" role="group" aria-label="图案调节模式">
        <button type="button" disabled={locked} aria-pressed={!tuning} onClick={() => adjust(null)}>随球径</button>
        <button type="button" disabled={locked} aria-pressed={!!tuning} onClick={() => adjust(values)}>手动</button>
      </div>
      <div className="ball-motif-sliders">
        {motifControls.map(({key, label, min, max, step}) => <label key={key}>
          <span>{label}</span><span className="island-width-track"><input type="range" aria-label={label} min={min} max={max} step={step} value={values[key]}
            style={{'--island-width-fill': (values[key] - min) * 100 / (max - min) + '%'} as CSSProperties}
            disabled={locked} aria-valuetext={motifValue(key, values[key])}
            onChange={event => adjust({...values, [key]:event.currentTarget.valueAsNumber})} /></span>
          <output>{motifValue(key, values[key])}</output>
        </label>)}
      </div>
      <div className="ball-motif-submit">
        <small role="status">{tuningChanged ? '待应用' : ''}</small>
        <button type="button" className="primary-button" disabled={locked} onClick={() => void run(async () => {
          await onChange({ type: 'applyBallDesign', design: mixed, motionOnly: true });
          setTuningDraft(undefined);
          return '已将「' + selected.design.name + '」用于' + (scope === 'all' ? '全部状态' : sceneNames[scope]) + '。';
        })}>应用动效</button>
      </div>
    </div>
    {selectedMix && <div className="ball-effect-current"><div className="ball-effect-bindings" role="group" aria-label="当前搭配">
      <strong>当前搭配</strong>{bindingButton('all', selectedMix.defaultEffect)}
      {ballScenarios.filter(scene => selectedMix.states?.[scene]).map(scene => bindingButton(scene, selectedMix.states?.[scene]))}</div>
      <div className="ball-preset-actions">
        <button type="button" className="plain-button" disabled={locked} onClick={() => void run(async () => {
          await onChange({ type: 'applyBallDesign', design: clearBallEffects(base, originals), motionOnly: true });
          return '已恢复当前球面的原动效。';
        })}>恢复原动效</button>
        <button type="button" className="plain-button" disabled={locked} onClick={() =>
          setCopyName([...base.name].slice(0, 27).join('') + ' · 混搭')}>另存为个人方案</button>
        <button type="button" className="plain-button" disabled={locked} onClick={() => void run(async () =>
          await exportBallDesign(portableMix()) ? '当前搭配已导出。' : undefined)}>导出当前搭配</button>
      </div>
      {copyName !== undefined && <form className="ball-effect-save-copy" onSubmit={event => {
        event.preventDefault();
        void run(async () => {
          await onChange({ type: 'saveBallDesign', id: crypto.randomUUID(), design: { ...portableMix(), name: copyName.trim() } });
          setCopyName(undefined);
          return '搭配已存入我的球面方案。';
        });
      }}>
        <label>搭配名称 <input autoFocus maxLength={64} value={copyName} disabled={locked}
          aria-invalid={[...copyName.trim()].length > 32 || undefined}
          onChange={event => setCopyName(event.currentTarget.value)} /></label>
        <button type="button" className="plain-button" disabled={locked} onClick={() => setCopyName(undefined)}>取消</button>
        <button className="primary-button" disabled={locked || !copyName.trim() || [...copyName.trim()].length > 32}>保存副本</button>
        {[...copyName.trim()].length > 32 && <small className="island-setting-hint" role="alert">请输入 32 字以内的名称。</small>}
      </form>}
    </div>}
  </section>;
}

const motifControls = [
  {key:'count', label:'数量', min:1, max:12, step:1},
  {key:'size', label:'大小', min:50, max:180, step:1},
  {key:'speed', label:'速度', min:50, max:200, step:1},
] as const;

function motifValue(key: keyof BallEffectTuning, value: number) {
  if (key === 'count') return value + ' 个';
  return key === 'speed' ? value / 100 + '×' : value + '%';
}

function EffectBinding({effect, label, disabled, onChoose}: {
  effect: BallEffect; label: string; disabled: boolean; onChoose: (effect: BallEffect) => void;
}) {
  const builtin = useBuiltinBallEffect(effect.id, effect.design);
  return builtin
    ? <button type="button" className="plain-button" disabled={disabled} title={'查看' + label} onClick={() => onChoose(builtin)}>{label}</button>
    : <span className="ball-effect-inherited">{label}（旧版）</span>;
}
