import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ballEffectCatalog } from './ball-effects';
import { ballScenarios, ballTimerLabel, changeBallEffect, clearBallStateEffect, exportBallDesign, importBallDesign, sameBallDesign } from './ball-design';
import type { BallDesign, BallDesignAction, BallEffect, BallScenario } from './ball-design';
import { FloatingBallFace } from './FloatingIslandButton';
import BallDesignVisual from './BallDesignVisual';
import { Icon } from './icons';
import { getSurfaceAppearance } from './island-appearance';
import PaperSelect from './PaperSelect';
import type { Settings, Snapshot } from './types';

const categories = [...new Set(ballEffectCatalog.map(item => item.category))];
const sceneNames: Record<BallScenario, string> = {
  idle: '日常', empty: '空闲', upcoming: '下一件', hover: '悬停', pressed: '按下', focus: '专注',
  deadline: '临近截止', due: '到期', overdue: '逾期',
};

type Scope = BallScenario | 'all';
type LibraryItem = BallEffect & { category: string };

export default function BallEffectLibrary({ settings, themeStyle, tone, backdrop, onBackdrop, motionEnabled, busy, onChange }: {
  settings: Settings; themeStyle: CSSProperties; tone: string; backdrop: 'light' | 'dark';
  onBackdrop: (backdrop: 'light' | 'dark') => void; motionEnabled: boolean; busy: boolean;
  onChange: (action: BallDesignAction) => Promise<Snapshot>;
}) {
  const [scope, setScope] = useState<Scope>('all');
  const [scenario, setScenario] = useState<BallScenario>('idle');
  const [replay, setReplay] = useState(0);
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const choices = useRef<HTMLDivElement>(null);
  const applyControls = useRef<HTMLDivElement>(null);
  const [previewMix, setPreviewMix] = useState(true);
  const [imported, setImported] = useState<LibraryItem>();
  const [copyName, setCopyName] = useState<string>();
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean }>();
  const pending = useRef(false);
  const [working, setWorking] = useState(false);
  const active = settings.activeBallDesign?.design;
  const base = useMemo<BallDesign>(() => active ?? { format: 'edgenote.ball-design', version: 1,
    name: '当前球面', layers: [], legacyAppearance: settings.floatingBallAppearance }, [active, settings.floatingBallAppearance]);
  const personal = useMemo(() => {
    const items = new Map<string, LibraryItem>();
    for (const preset of settings.ballDesigns ?? []) {
      if (!preset.design.motionMix && Object.values(preset.design.states ?? {}).some(scene => scene?.tracks?.length))
        items.set(preset.id, { ...preset, category: '我的动效' });
    }
    for (const effect of active?.motionMix?.effects ?? []) {
      if (!ballEffectCatalog.some(item => item.id === effect.id && sameBallDesign(item.design, effect.design)))
        items.set(effect.id, { ...effect, category: '我的动效' });
    }
    if (imported) items.set(imported.id, imported);
    return [...items.values()];
  }, [settings.ballDesigns, active, imported]);
  const available = [...ballEffectCatalog, ...personal];
  const [choice, setChoice] = useState(() => {
    const mix = active?.motionMix;
    const current = mix?.effects.find(item => item.id === mix.defaultEffect);
    const initial = available.find(item => current ? item.id === current.id && sameBallDesign(item.design, current.design)
      : active && item.design.name === active.name && sameBallDesign(item.design, active)) ?? ballEffectCatalog[0];
    return { category: initial.category, id: initial.id };
  });
  const term = query.trim().toLocaleLowerCase();
  const visible = available.filter(item => term ? (item.category + ' ' + item.design.name).toLocaleLowerCase().includes(term)
    : item.category === choice.category);
  const selected = visible.find(item => item.id === choice.id && item.category === choice.category) ?? visible[0] ?? ballEffectCatalog[0];
  const mixed = useMemo(() => changeBallEffect(base, selected, scope), [base, selected, scope]);
  const audition = useMemo(() => changeBallEffect(base, selected, 'all'), [base, selected]);
  const design = previewMix ? audition : selected.design;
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
  const shape = (previewMix ? settings.floatingIslandShape : design.base?.shape ?? settings.floatingIslandShape) ?? 'circle';
  const appearance = getSurfaceAppearance(settings, 'ball');
  const material = previewMix ? appearance.material : design.base?.material ?? appearance.material;
  const opacity = previewMix ? appearance.opacity : design.base?.opacity ?? appearance.opacity;
  const phase = scenario === 'deadline' || scenario === 'due' || scenario === 'overdue' ? scenario : undefined;
  const display = (previewMix ? settings.floatingIslandDisplay : design.base?.display ?? settings.floatingIslandDisplay) ?? 'smart';
  const upcoming = scenario === 'upcoming' ? { label: '明天 10:00', title: '核对评审记录' } : undefined;
  const total = scenario === 'empty' ? 0 : upcoming ? 1 : 3;
  const subject = display === 'count' || scenario === 'empty' ? undefined : upcoming?.title ?? '整理本周工作';
  const locked = busy || working;
  async function run(task: () => Promise<string | void>) {
    if (pending.current || busy) return;
    pending.current = true;
    setWorking(true);
    setFeedback(undefined);
    try {
      const message = await task();
      if (message) setFeedback({ message });
    } catch (error) {
      setFeedback({ message: error instanceof Error ? error.message : String(error), error: true });
    } finally {
      pending.current = false;
      setWorking(false);
    }
  }
  function importEffect() {
    void run(async () => {
      const design = await importBallDesign();
      if (!design) return;
      if (design.motionMix || !Object.values(design.states ?? {}).some(scene => scene?.tracks?.length))
        throw new Error('请选择包含动画轨道的独立动效。完整搭配可在「自定义方案」中导入。');
      const id = crypto.randomUUID();
      setImported({ id, design, category: '我的动效' });
      setQuery('');
      setChoice({ category: '我的动效', id });
    });
  }
  const selectedMix = active?.motionMix;
  function portableMix(): BallDesign {
    return { ...base, base: { ...base.base, ...appearance, size: settings.floatingIslandSize ?? 56,
      shape: settings.floatingIslandShape ?? 'circle', style: settings.floatingIslandStyle ?? 'paper',
      display: settings.floatingIslandDisplay ?? 'smart', emptyMode: settings.floatingBallEmptyMode ?? 'next',
      autoShape: settings.floatingIslandAutoShape ?? false } };
  }
  function choose(item: LibraryItem) {
    setChoice({ category: item.category, id: item.id });
    setFeedback(undefined);
  }
  function bindingButton(target: Scope, id?: string) {
    const effect = selectedMix?.effects.find(item => item.id === id);
    if (!effect) return <span className="ball-effect-inherited">默认 · 原动效</span>;
    const label = (target === 'all' ? '默认' : sceneNames[target]) + ' · ' + effect.design.name;
    return <button type="button" key={target} className="plain-button" disabled={locked} title={'查看' + label}
      onClick={() => {
        const item = available.find(item => item.id === effect.id && sameBallDesign(item.design, effect.design));
        if (!item) return;
        setQuery('');
        choose(item);
        setScope(target);
        setScenario(target === 'all' ? 'idle' : target);
        setPreviewMix(true);
        requestAnimationFrame(() => choices.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus());
      }}>{label}</button>;
  }
  return <section className="ball-effect-library" aria-label="动态插件">
    <header className="ball-preset-library-title"><div className="ball-preset-library-name"><h3>动态插件</h3><small>{ballEffectCatalog.length} 款内置</small></div>
      <div className="ball-effect-library-tools">
        <label className="ball-effect-search"><Icon name="search" size={14} /><input type="search" ref={search}
          aria-label="搜索动效" placeholder="搜索名称或类别" value={query} disabled={locked} onChange={event => {
            setQuery(event.currentTarget.value); setFeedback(undefined);
          }} onKeyDown={event => {
            if (event.key === 'Escape' && query) { event.preventDefault(); event.stopPropagation(); setQuery(''); }
          }} /></label>
        <button type="button" className="plain-button" disabled={locked} onClick={importEffect}>导入动效</button>
      </div></header>
    <div className="island-settings-segments ball-effect-categories" role="group" aria-label="动效类别">
      {[...categories, ...(personal.length ? ['我的动效'] : [])].map(name => <button type="button" key={name}
        aria-pressed={!term && name === choice.category} disabled={locked} onClick={() => {
          setQuery('');
          setChoice({ ...choice, category: name });
          setFeedback(undefined);
        }}>{name}</button>)}
    </div>
    {visible.length === 0 ? <div className="ball-effect-empty"><span role="status">找不到匹配的动效</span>
      <button type="button" className="plain-button" onClick={() => { setQuery(''); search.current?.focus(); }}>清除搜索</button>
    </div> : <div className="ball-effect-browser">
      <div ref={choices} className="ball-effect-choices" role="group" aria-label="选择动效" onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key) ||
          locked || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const buttons = [...event.currentTarget.querySelectorAll('button')];
        const index = visible.indexOf(selected);
        const nextRow = buttons.findIndex(button => button.offsetTop !== buttons[0].offsetTop);
        const columns = nextRow > 0 ? nextRow : buttons.length;
        const rowStart = index - index % columns;
        const next = ({ ArrowLeft: Math.max(index - 1, rowStart), ArrowRight: Math.min(index + 1, rowStart + columns - 1, buttons.length - 1),
          ArrowUp: rowStart > 0 ? index - columns : index,
          ArrowDown: rowStart + columns < buttons.length ? Math.min(index + columns, buttons.length - 1) : index,
          Home: 0, End: buttons.length - 1 } as Record<string, number>)[event.key];
        event.preventDefault();
        choose(visible[next]);
        buttons[next].focus();
      }}>{visible.map(item => <button
        type="button" key={item.category + ':' + item.id} aria-pressed={item === selected} tabIndex={item === selected ? 0 : -1}
        data-effect-choice={item.id} disabled={locked} aria-label={item.design.name} onClick={() => choose(item)}>
        <span className="ball-effect-swatch" aria-hidden="true"><BallDesignVisual design={item.design} scenario="idle" animate={false} /></span>
        <span>{item.design.name}</span>{term && <small aria-hidden="true">{item.category}</small>}</button>)}</div>
      <div className="ball-effect-detail">
        <header className="ball-effect-preview-heading"><strong>{selected.design.name}</strong>
          <div className="island-settings-segments" role="group" aria-label="动效预览方式">
            <button type="button" aria-pressed={previewMix} onClick={() => setPreviewMix(true)}>叠在当前球面</button>
            <button type="button" aria-pressed={!previewMix} onClick={() => setPreviewMix(false)}>整套预览</button>
          </div></header>
        <div className="ball-effect-preview island-preview appearance-desktop-preview" data-tone={tone} data-backdrop={backdrop}
          data-preview-effect={selected.id} style={{ ...themeStyle, '--island-ball-size': (previewMix ? settings.floatingIslandSize ?? 56 : design.base?.size ?? settings.floatingIslandSize ?? 56) + 'px',
            '--material-alpha': opacity + '%' } as CSSProperties}>
          <div className="island-ball-frame island-preview-ball-frame" data-shape={shape} role="img" aria-label={selected.design.name + '动效预览'}>
            <span className="island-preview-ball island-ball-surface" data-shape={shape} data-surface={material}
              data-ball-style={previewMix ? settings.floatingIslandStyle ?? 'paper' : design.base?.style ?? 'paper'}
              data-design-surface={design.base?.showSurface === false ? 'artwork' : undefined}
              data-display={display} data-urgent={Boolean(phase) || undefined}
              data-activity={phase ? 'deadline' : scenario === 'focus' ? 'focus' : undefined}>
              <FloatingBallFace design={design} shape={shape} scenario={scenario} kind={phase ? 'deadline' : scenario === 'focus' ? 'focus' : undefined}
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
        <div className="ball-effect-controls">
          <label>试播状态 <PaperSelect value={scenario} onChange={event => setScenario(event.currentTarget.value as BallScenario)}>
            {ballScenarios.map(scene => <option key={scene} value={scene}>{sceneNames[scene]}</option>)}</PaperSelect></label>
          <button type="button" className="plain-button" disabled={!motionEnabled} title={motionEnabled ? '重新播放当前状态' : '动效已关闭'}
            onClick={() => setReplay(value => value + 1)}><Icon name="repeat" size={13} /> 重播</button>
          <div className="island-settings-segments" role="group" aria-label="动效预览背景">
            <button type="button" aria-pressed={backdrop === 'light'} onClick={() => onBackdrop('light')}>浅色</button>
            <button type="button" aria-pressed={backdrop === 'dark'} onClick={() => onBackdrop('dark')}>深色</button>
          </div>
        </div>
        <div ref={applyControls} className="ball-effect-apply">
          <div className="ball-effect-target">
            <label>应用范围 <PaperSelect value={scope} disabled={locked} onChange={event => {
              const next = event.currentTarget.value as Scope;
              setScope(next); if (next !== 'all') setScenario(next); setFeedback(undefined);
            }}><option value="all">全部状态</option>{ballScenarios.map(scene =>
              <option key={scene} value={scene}>{sceneNames[scene]}</option>)}</PaperSelect></label>
            {scope !== 'all' && selectedMix?.states?.[scope] && <button type="button" className="plain-button" disabled={locked}
              title={'恢复' + sceneNames[scope] + '使用的默认动效'} onClick={() => void run(async () => {
                await onChange({ type: 'applyBallDesign', design: clearBallStateEffect(base, scope), motionOnly: true });
                requestAnimationFrame(() => applyControls.current?.querySelector('select')?.focus());
                const fallback = selectedMix.effects.find(item => item.id === selectedMix.defaultEffect);
                return sceneNames[scope] + '已恢复为' + (fallback ? '「' + fallback.design.name + '」' : '球面原动效') + '。';
              })}>恢复此状态</button>}
          </div>
          <div className="ball-preset-actions">
            <button type="button" className="plain-button" title="应用此球面及其全部状态" disabled={locked} onClick={() => void run(async () => {
              await onChange({ type: 'applyBallDesign', design: selected.design }); setPreviewMix(false);
              return '已应用整套「' + selected.design.name + '」。';
            })}>应用整套</button>
            <button type="button" className="primary-button" disabled={locked} onClick={() => void run(async () => {
              await onChange({ type: 'applyBallDesign', design: mixed, motionOnly: true }); setPreviewMix(true);
              return '已将「' + selected.design.name + '」用于' + (scope === 'all' ? '全部状态' : sceneNames[scope]) + '。';
            })}>只用动效</button>
          </div>
        </div>
      </div>
    </div>}
    {selectedMix && <div className="ball-effect-current"><div className="ball-effect-bindings" role="group" aria-label="当前搭配">
      <strong>当前搭配</strong>{bindingButton('all', selectedMix.defaultEffect)}
      {ballScenarios.filter(scene => selectedMix.states?.[scene]).map(scene => bindingButton(scene, selectedMix.states?.[scene]))}</div>
      <div className="ball-preset-actions">
        <button type="button" className="plain-button" disabled={locked} onClick={() => void run(async () => {
          const { motionMix: _mix, ...original } = base;
          await onChange({ type: 'applyBallDesign', design: original, motionOnly: true });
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
          onChange={event => setCopyName(event.currentTarget.value)} /></label>
        <button type="button" className="plain-button" disabled={locked} onClick={() => setCopyName(undefined)}>取消</button>
        <button className="primary-button" disabled={locked || !copyName.trim() || [...copyName.trim()].length > 32}>保存副本</button>
      </form>}
    </div>}
    {feedback && <p className="ball-preset-feedback" data-error={feedback.error || undefined}
      role={feedback.error ? 'alert' : 'status'}>{feedback.message}</p>}
  </section>;
}
