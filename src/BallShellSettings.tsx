import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { AiComposer } from './AiComposer';
import { useAppConfirmation } from './AppConfirmation';
import { Pagination } from './Pagination';
import { FloatingBallFace } from './FloatingIslandButton';
import { Icon } from './icons';
import { getSurfaceAppearance } from './island-appearance';
import { ballScenarios, type BallScenario } from './ball-design';
import { listedBuiltinShells, exportBallShell, generateBallShell, importBallShell, recolorShellMotion, scaleShellAmplitude, scaleShellSpeed, summarizeShellForRefine, validateBallShellJson } from './ball-shell';
import type { BallShellAction, BallShellMotion } from './ball-shell';
import { useSettingsDrafts } from './settings-drafts';
import type { Settings, Snapshot } from './types';
import './ball-shell-settings.css';

function MotionTrace({motion}: {motion: BallShellMotion}) {
  const scene = motion.states.idle ?? Object.values(motion.states)[0];
  if (!scene) return <Icon name="collapse" size={16} />;
  // 横轴是关键帧时间，纵轴取相对于格式允许范围变化最大的动作维度。
  const channels = [
    scene.frames.map(frame => ((frame.scale ?? 1) - 1) / 0.14),
    scene.frames.map(frame => (frame.lift ?? 0) / (motion.version === 3 ? 12 : 4)),
    scene.frames.map(frame => (frame.turn ?? 0) / 8),
  ];
  if (motion.version >= 2) {
    const stretch = (value = 1, shrink = 0.12, grow = 0.08) => (value - 1) / (value < 1 ? shrink : grow);
    channels.push(scene.frames.map(frame => (frame.shift ?? 0) / 4),
      scene.frames.map(frame => stretch(frame.scaleX)),
      scene.frames.map(frame => motion.version === 3 ? stretch(frame.scaleY, 0.28, 0.15) : stretch(frame.scaleY)));
  }
  const amplitude = (values: number[]) => Math.max(...values.map(Math.abs));
  const trace = channels.reduce((strongest, values) => amplitude(values) > amplitude(strongest) ? values : strongest);
  let samples = scene.frames.map((frame, i) => ({at:frame.at, value:trace[i]}));
  const span = (values: number[]) => Math.max(...values) - Math.min(...values);
  if (scene.split) {
    const splitFrames = scene.split.frames;
    const splitTracks = [
      splitFrames.map(frame => (frame.gap ?? 0) / 12),
      splitFrames.map(frame => (frame.slide ?? 0) / 10),
      splitFrames.map(frame => (frame.fold ?? 0) / 45),
    ];
    const strongest = splitTracks.reduce((a, b) => span(a) >= span(b) ? a : b);
    if (span(strongest) > span(trace)) samples = splitFrames.map(({at}, i) => ({at, value:strongest[i]}));
  }
  if (scene.layers?.length) {
    // 新作品的主动作可能完全发生在球面图层，整球本身可以静止。
    const layerTracks = scene.layers.flatMap(({frames}) => [
      frames.map(f => (f.x ?? 0) / 20), frames.map(f => (f.y ?? 0) / 20),
      frames.map(f => (f.turn ?? 0) / 90), frames.map(f => (f.scaleX ?? 1) - 1),
      frames.map(f => (f.scaleY ?? 1) - 1), frames.map(f => (f.opacity ?? 1) - 1),
      frames.map(f => (f.reveal ?? 1) - 1),
    ].map(values => ({frames, values, range:span(values)})));
    const strongest = layerTracks.reduce((a,b) => a.range >= b.range ? a : b);
    if (strongest.range > span(samples.map(sample => sample.value))) {
      const extent = Math.max(1, amplitude(strongest.values));
      samples = strongest.frames.map(({at}, i) => ({at, value:strongest.values[i]/extent}));
    }
  }
  const ornament = scene.ornaments?.flatMap(({frames}) => (['angle','turn','opacity'] as const).map(axis => {
    const values = frames.map(frame => frame[axis] ?? (axis === 'opacity' ? 1 : 0));
    return {frames, values, axis, range:span(values)/(axis === 'opacity' ? 1 : 180)};
  })).sort((a,b) => b.range-a.range)[0];
  if (ornament && ornament.range > 0 && amplitude(trace) < 0.15) {
    // 当球保持静止时，沿物件真实的轨道取样，显示其纵向位置或明暗变化。
    const {frames, values, axis} = ornament;
    samples = Array.from({length:17}, (_, i) => {
      const at = i/16;
      const end = Math.max(1, frames.findIndex(frame => frame.at >= at));
      const a = frames[end-1], b = frames[end], t = (at-a.at)/(b.at-a.at);
      const value = values[end-1] + (values[end]-values[end-1])*t;
      return {at, value:axis === 'opacity' ? value-1 : Math.sin(value*Math.PI/180)};
    });
  }
  const points = samples.map(({at,value}) => `${(1 + at * 16).toFixed(2)},${(9 + value * 7).toFixed(2)}`).join(' ');
  return <svg className="ball-shell-trace" viewBox="0 0 18 18" width="16" height="16" fill="none" aria-hidden="true">
    <path d="M1 9h16" stroke="currentColor" strokeOpacity=".28" strokeDasharray="1 2" />
    <polyline points={points} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
  </svg>;
}

export default function BallShellSettings({settings, onChange, onOpenAiSettings, motionEnabled, requestEpoch, themeStyle, tone, backdrop, onBackdrop, studioMode, onPreviewMotion}: {
  settings: Settings;
  onChange: (action: BallShellAction) => Promise<Snapshot>;
  onOpenAiSettings: () => void;
  motionEnabled: boolean;
  requestEpoch?: number;
  themeStyle: CSSProperties;
  tone: string;
  backdrop: 'light' | 'dark';
  onBackdrop?: (backdrop: 'light' | 'dark') => void;
  studioMode?: boolean;
  onPreviewMotion?: (motion: BallShellMotion | undefined, scene: BallScenario, playKey: number) => void;
}) {
  const { drafts, setDraft } = useSettingsDrafts();
  const { confirm, showToast, showAlert } = useAppConfirmation();
  const draft = drafts.shell;
  const [selected, setSelected] = useState(draft?.candidate ? 'proposal' : settings.activeBallShell ?? '');
  const [shellPage, setShellPage] = useState(0);
  const [showAi, setShowAi] = useState(Boolean(draft?.composer));
  const [showJson, setShowJson] = useState(false);
  const [jsonText, setJsonText] = useState('');
  const [busy, setBusy] = useState('');
  const [replay, setReplay] = useState(0);
  const [pointer, setPointer] = useState<'hover' | 'pressed' | 'outside'>();
  const setNotice = (next?: { text: string; error?: boolean }) => {
    if (!next) return;
    if (next.error) showAlert({ title: '球体动效操作未完成', message: next.text });
    else showToast({ message: next.text, tone: 'success' });
  };
  const mounted = useRef(true);
  const lock = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const groupId = useId();
  const list = useRef<HTMLDivElement>(null);
  const previewArea = useRef<HTMLDivElement>(null);
  const personal = settings.ballShellPlugins ?? [];
  const proposal = selected === 'proposal' ? draft?.candidate : undefined;
  const choices = [
    { id: '', name: '经典反馈', motion: undefined, source: '默认' },
    ...listedBuiltinShells(settings).map(({id, motion}) => ({id, name: motion.name, motion, source: '内置'})),
    ...personal.map(({id, motion}) => ({id, name: motion.name, motion, source: '已安装'})),
    ...(draft?.candidate ? [{id: 'proposal', name: draft.candidate.name, motion: draft.candidate, source: '待应用'}] : []),
  ];
  const current = choices.find(choice => choice.id === selected) ?? choices[0];
  const {motion} = current;
  const activeId = settings.activeBallShell ?? '';
  const shape = settings.floatingIslandShape ?? 'circle';
  const diameter = settings.floatingIslandSize ?? 56;
  const design = settings.activeBallDesign?.design;
  const {material, opacity} = getSurfaceAppearance(settings, 'ball');
  const playable = motion ? ballScenarios.filter(state => !!motion.states[state]) : ballScenarios;
  const [chosenScene, setChosenScene] = useState<BallScenario>();
  const scene = chosenScene && playable.includes(chosenScene) ? chosenScene : playable[0] ?? 'idle';
  const sceneLabel = playable.length ? sceneNames[scene] : '静止';
  const previewScene = pointer === 'outside' && (scene === 'hover' || scene === 'pressed') ? 'idle' : scene;
  const shellsPerPage = 6;
  const selectedIndex = choices.findIndex(choice => choice.id === current.id);
  const totalShellPages = Math.max(1, Math.ceil(choices.length / shellsPerPage));
  const safeShellPage = Math.min(shellPage, totalShellPages - 1);
  const visibleChoices = choices.slice(safeShellPage * shellsPerPage, safeShellPage * shellsPerPage + shellsPerPage);
  useLayoutEffect(() => {
    if (selectedIndex >= 0) {
      const targetPage = Math.floor(selectedIndex / shellsPerPage);
      setShellPage(prev => (prev === targetPage ? prev : targetPage));
    }
  }, [selectedIndex]);
  const phase = scene === 'deadline' || scene === 'due' || scene === 'overdue' ? scene : undefined;
  const activity = phase ? 'deadline' : scene === 'focus' ? 'focus' : undefined;
  useEffect(() => {
    if (!studioMode || !onPreviewMotion) return;
    onPreviewMotion(motion, scene, replay);
  }, [studioMode, onPreviewMotion, motion, scene, replay]);

  function choose(id: string) {
    setSelected(id);
    setChosenScene(undefined);
    setPointer(undefined);
    setNotice(undefined);
    setReplay(key => key + 1);
  }

  async function run(task: string, action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(task);
    setNotice(undefined);
    try { await action(); }
    catch (error) {
      if (mounted.current) setNotice({ text: typeof error === 'string' ? error : error instanceof Error ? error.message : '球体动效操作失败，请重试。', error: true });
    } finally {
      lock.current = false;
      if (mounted.current) setBusy('');
    }
  }

  function preview(candidate: BallShellMotion, fromAi = false) {
    if (!mounted.current) return;
    setDraft('shell', old => ({ ...old, candidate, fromAi: fromAi || undefined }));
    choose('proposal');
    setNotice({text: '正在试播「' + candidate.name + '」，应用后加入插件列表。'});
    requestAnimationFrame(() => {
      const area = previewArea.current;
      const toolbar = area?.closest('.workbench-settings')?.querySelector('.settings-sticky-bar');
      if (!area) return;
      const bounds = area.getBoundingClientRect();
      if (bounds.top < (toolbar?.getBoundingClientRect().bottom ?? 0) || bounds.bottom > innerHeight) {
        area.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
    });
  }
  function currentBallContext() {
    const vars = themeStyle as Record<string, string | undefined>;
    return {
      tone,
      paperColor: vars['--island-paper'],
      accentColor: vars['--island-brass'] ?? vars['--island-button'],
      shape,
    };
  }
  function cloneForTweak(source: BallShellMotion) {
    const baseName = source.name.replace(/\s*·\s*副本$/u, '');
    const copyName = (baseName + ' · 副本').slice(0, 32);
    preview({ ...structuredClone(source), name: copyName }, false);
    setNotice({ text: `已克隆「${source.name}」，可自由调节奏、幅度、配色或改名后应用。` });
  }
  function openJsonEditor() {
    if (showJson) { setShowJson(false); return; }
    setJsonText(motion ? JSON.stringify(motion, null, 2) : '');
    setShowJson(true);
  }
  function previewRawJson() {
    void run('json', async () => {
      const parsed = await validateBallShellJson(jsonText, currentBallContext());
      preview(parsed, false);
      setShowJson(false);
      setNotice({ text: `已解析并试播「${parsed.name}」，确认后点击应用保存。` });
    });
  }
  function copyCurrentJson() {
    if (!motion) return;
    void navigator.clipboard.writeText(JSON.stringify(motion, null, 2)).then(
      () => { if (mounted.current) setNotice({ text: `已复制「${motion.name}」的插件 JSON。` }); },
      () => { if (mounted.current) setNotice({ text: '无法写入剪贴板，请手动复制下方 JSON。', error: true }); },
    );
  }
  function tweakProposal(next: BallShellMotion, text: string) {
    if (!proposal || !mounted.current) return;
    setDraft('shell', old => ({ ...old, candidate: next }));
    setPointer(undefined);
    setReplay(key => key + 1);
    setNotice({ text });
  }
  function refineProposal() {
    if (!proposal || !mounted.current) return;
    const seed = summarizeShellForRefine(proposal);
    setDraft('shell', old => ({ ...old, composer: { ...old?.composer, description: seed, authoredDirection: seed, suggestion: undefined } }));
    setShowAi(true);
    setNotice({ text: '已带入当前动效基调，请在下方补充微调要求后重新生成。' });
  }
  function apply() {
    void run('apply', async () => {
      const result = await onChange({type:'applyBallShell', id: proposal ? 'user-' + crypto.randomUUID() : current.id || undefined, motion:proposal});
      if (!mounted.current) return;
      if (proposal) setDraft('shell', old => old && { ...old, candidate: undefined, fromAi: undefined });
      choose(result.data.settings.activeBallShell ?? '');
      setNotice({text:'已应用「' + (motion?.name ?? '经典反馈') + '」。'});
    });
  }
  function remove() {
    if (!current.id) return;
    void run('remove', async () => {
      if (proposal) {
        if (!await confirm({ title:'放弃当前预览？', message:'「' + proposal.name + '」的预览将被移除，已填写的描述会保留。', action:'放弃预览' })) return;
        setDraft('shell', old => old && { ...old, candidate: undefined, fromAi: undefined });
        choose(activeId);
        return;
      }
      if (!await confirm({title:'移除球体插件', message:'从列表移除「' + current.name + '」？' +
        (activeId === current.id ? '桌面球将恢复经典反馈。' : ''), action:'移除插件'})) return;
      const result = await onChange({type:'deleteBallShell',id:current.id});
      if (mounted.current) {
        choose(result.data.settings.activeBallShell ?? '');
        setNotice({text:'已移除「' + current.name + '」。'});
      }
    });
  }

  return <section className={`island-appearance-options ball-preset-settings ball-shell-settings${studioMode ? ' ball-shell-studio-mode' : ''}`} aria-label="球体动效">
    <header className="ball-preset-library-title">
      <div className="ball-preset-library-name"><h2>球体动效</h2></div>
      <div className="ball-shell-tools">
        <button type="button" className="plain-button" aria-expanded={showAi} aria-controls={groupId+'-composer'}
          onClick={() => setShowAi(open => !open)}><Icon name="spark" size={14} />AI 生成</button>
        <button type="button" className="plain-button" disabled={!!busy} onClick={() => void run('import', async () => {
          const candidate = await importBallShell(); if (candidate) preview(candidate);
        })}><Icon name="folderOpen" size={14} />导入</button>
      </div>
    </header>
    <div className="ball-shell-browser">
      <div className="ball-shell-choices-wrap">
      <div className="ball-shell-choices" role="radiogroup" aria-label="选择球体动效" ref={list} onKeyDown={e => {
        if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key) || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
        const radios = [...e.currentTarget.querySelectorAll('input')];
        const index = radios.indexOf(e.target as HTMLInputElement);
        if (index < 0) return;
        const columns = getComputedStyle(e.currentTarget).gridTemplateColumns.split(' ').length;
        const next = e.key === 'Home' ? 0 : e.key === 'End' ? radios.length - 1
          : Math.min(radios.length - 1, Math.max(0, index + (e.key === 'ArrowDown' ? columns : -columns)));
        e.preventDefault();
        radios[next].focus();
        radios[next].click();
      }}>
        {visibleChoices.map(item => <label key={item.id} className="ball-shell-choice" title={item.name+' · '+item.source}>
          <input type="radio" name={groupId} checked={current.id === item.id} disabled={!!busy} value={item.id}
            aria-label={item.name} aria-description={item.source+(item.id === activeId ? '，使用中' : '')} onChange={() => choose(item.id)} />
          {item.motion && (item.source !== '内置' || item.motion.version >= 2) ? <MotionTrace motion={item.motion} /> :
            <Icon name={item.id === 'still' ? 'collapse' : item.id === 'spring-return' ? 'restore' : item.id === 'paper-breath' ? 'clock' : 'layers'} size={16} />}
          <span className="ball-shell-name">{item.name}</span>
          {item.id === activeId ? <small>使用中</small> : item.id === 'proposal' && <small>待应用</small>}
        </label>)}
      </div>
      <Pagination page={safeShellPage} pageSize={shellsPerPage} totalItems={choices.length}
        onPageChange={setShellPage} itemLabel="款动效" ariaLabel="球体动效分页" />
      </div>
      <div className="ball-shell-detail" ref={previewArea}>
        {!studioMode && <div className="ball-shell-stage island-preview appearance-subpreview" data-tone={tone} data-backdrop={backdrop} data-preview-scene={scene}
          style={{...themeStyle, '--island-ball-size':diameter+'px', '--material-alpha':opacity+'%'} as CSSProperties}>
          <span className="ball-shell-stage-name">{current.name === sceneLabel ? current.name : current.name + ' · ' + sceneLabel}</span>
          {onBackdrop && <button type="button" className="ball-shell-stage-backdrop"
            title={backdrop === 'dark' ? '切换浅色预览底' : '切换深色预览底'}
            onClick={() => onBackdrop(backdrop === 'dark' ? 'light' : 'dark')}>
            {backdrop === 'dark' ? '深底' : '浅底'}
          </button>}
          <div className="island-ball-frame island-preview-ball-frame" data-shape={shape} role="img" aria-label={current.name + '球体预览'}
            onPointerEnter={() => setPointer('hover')} onPointerLeave={() => setPointer('outside')}
            onPointerDown={() => setPointer('pressed')} onPointerUp={() => setPointer('hover')} onPointerCancel={() => setPointer('outside')}>
            <span className="ball-subpreview-ball island-ball-surface" data-shape={shape} data-surface={material}
              data-ball-style={settings.floatingIslandStyle ?? 'paper'} data-display={settings.floatingIslandDisplay ?? 'smart'}
              data-design-surface={design?.base?.showSurface === false ? 'artwork' : undefined}
              data-activity={activity} data-urgent={phase ? true : undefined}>
              <FloatingBallFace diameter={diameter} design={design} appearance={design?.legacyAppearance ?? settings.floatingBallAppearance}
                display={settings.floatingIslandDisplay} surfaceOpacity={opacity} shellMotion={motion} shape={shape} count={scene === 'empty' ? 0 : 3} scenario={previewScene}
                value={phase === 'deadline' ? '00:30' : phase ? sceneNames[phase] : activity === 'focus' ? '24:59' : scene === 'empty' ? 0 : 3}
                label={sceneNames[scene]} kind={activity} deadlinePhase={phase} timerAvailable={phase === 'deadline' || scene === 'focus'}
                progress={phase === 'deadline' ? 0.1 : 0} interaction={pointer === 'outside' ? undefined : pointer}
                playKey={replay} motionEnabled={motionEnabled} />
            </span>
          </div>
          <span className="ball-shell-stage-tip" aria-hidden="true">悬停/按住预览球可实测手感</span>
        </div>}
        <div className="ball-shell-tools ball-shell-playback">
          {playable.length > 1 ? <div className="ball-shell-scenes" role="radiogroup" aria-label="球体试播状态" onKeyDown={e => {
            if (e.key !== 'Home' && e.key !== 'End') return;
            e.preventDefault();
            const radios = e.currentTarget.querySelectorAll('input');
            const target = radios[e.key === 'Home' ? 0 : radios.length - 1];
            target.focus(); target.click();
          }}>
            {playable.map(state => <label key={state}>
              <input type="radio" name={groupId+'-scene'} value={state} checked={scene === state} onChange={() => {
                setChosenScene(state); setPointer(undefined); setReplay(key => key + 1);
              }} />{sceneNames[state]}
            </label>)}
          </div> : <span className="ball-shell-single-scene">{sceneLabel}</span>}
          <div className="ball-shell-tools ball-shell-replay">
          <button type="button" className="plain-button" disabled={!motionEnabled || !playable.length} onClick={() => { setPointer(undefined); setReplay(key => key + 1); }}>
            <Icon name="repeat" size={14} />重播</button>
          <button type="button" className="primary-button" disabled={!!busy || !proposal && current.id === activeId}
            onClick={apply}>{proposal ? '保存并应用' : '应用'}</button>
          </div>
        </div>
        {proposal && <div className="ball-shell-tweak-panel" role="group" aria-label="微调预览">
          <div className="ball-shell-tweak-name">
            <label htmlFor={groupId + '-name'}>名称</label>
            <input id={groupId + '-name'} type="text" maxLength={32} value={proposal.name} disabled={!!busy}
              aria-describedby={groupId + '-name-limit'}
              onChange={event => {
                const name = event.currentTarget.value.replace(/[\r\n]+/g, ' ');
                setDraft('shell', old => old?.candidate ? { ...old, candidate: { ...old.candidate, name } } : old);
              }} />
            <small id={groupId + '-name-limit'} className="island-setting-hint">{[...proposal.name].length}/32</small>
          </div>
          <div className="ball-shell-tools ball-shell-tweaks">
            <button type="button" className="plain-button" disabled={!!busy}
              onClick={() => tweakProposal(scaleShellSpeed(proposal, 1.3), '已调慢节奏。')}>更舒缓</button>
            <button type="button" className="plain-button" disabled={!!busy}
              onClick={() => tweakProposal(scaleShellSpeed(proposal, 0.77), '已加快节奏。')}>更利落</button>
            <button type="button" className="plain-button" disabled={!!busy}
              onClick={() => tweakProposal(scaleShellAmplitude(proposal, 0.78), '已收小幅度。')}>更克制</button>
            <button type="button" className="plain-button" disabled={!!busy}
              onClick={() => tweakProposal(scaleShellAmplitude(proposal, 1.25), '已加大幅度。')}>更明显</button>
            <button type="button" className="plain-button" disabled={!!busy} onClick={() => {
              const ctx = currentBallContext();
              const accent = ctx.accentColor ?? '#537E78';
              const highlight = tone === 'dark' ? '#E6FBF6' : '#F4FCF8';
              tweakProposal(recolorShellMotion(proposal, accent, highlight), '已按当前主题重配颜色。');
            }}>贴合主题色</button>
            <button type="button" className="plain-button" disabled={!!busy} onClick={refineProposal}>基于此款改写</button>
          </div>
        </div>}
        {motion && <div className="ball-shell-tools ball-shell-files">
          {!proposal && <button type="button" className="plain-button" disabled={!!busy}
            onClick={() => cloneForTweak(motion)}><Icon name="edit" size={13} />微调/克隆</button>}
          <button type="button" className="plain-button" disabled={!!busy} aria-expanded={showJson}
            onClick={openJsonEditor}><Icon name="layers" size={13} />JSON 源码</button>
          <button type="button" className="plain-button" disabled={!!busy} onClick={() => void run('export', async () => {
            if (await exportBallShell(motion) && mounted.current) setNotice({text:'球体动效插件已导出。'});
          })}><Icon name="launch" size={13} />导出</button>
          <button type="button" className="plain-button" disabled={!!busy} onClick={remove}><Icon name="trash" size={13} />{proposal ? '放弃预览' : '移除'}</button>
        </div>}
        {showJson && <div className="ball-shell-json-editor" role="region" aria-label="球体动效插件 JSON 编辑器">
          <textarea value={jsonText} onChange={event => setJsonText(event.currentTarget.value)} spellCheck={false} rows={8}
            placeholder="粘贴或编辑球体动效 JSON（支持标准 v1/v2/v3 及含 recipes 原语的精简配置）" disabled={!!busy} />
          <div className="ball-shell-tools ball-shell-json-actions">
            {motion && <button type="button" className="plain-button" disabled={!!busy} onClick={copyCurrentJson}>复制当前 JSON</button>}
            <button type="button" className="plain-button" disabled={!!busy} onClick={() => setShowJson(false)}>收起</button>
            <button type="button" className="primary-button" disabled={!!busy || !jsonText.trim()} onClick={previewRawJson}>预览此 JSON</button>
          </div>
        </div>}
      </div>
    </div>
    <button type="button" className="plain-button ball-shell-composer-toggle" aria-expanded={showAi} aria-controls={groupId+'-composer'}
      onClick={() => setShowAi(open => !open)}><Icon name="down" size={13} />AI 动效描述与生成</button>
    {showAi && <div className="ball-shell-composer" id={groupId+'-composer'}>
      <div className="ball-shell-quick-prompts" role="group" aria-label="快捷灵感风格">
        <span className="ball-shell-quick-label">一键灵感</span>
        <div className="ball-shell-quick-chips">
          {SHELL_QUICK_PROMPTS.map(item => (
            <button key={item.label} type="button" className="ball-shell-quick-chip" disabled={Boolean(busy)}
              onClick={() => {
                setDraft('shell', old => ({ ...old, composer: { ...old?.composer, description: item.prompt, authoredDirection: item.prompt, suggestion: undefined } }));
                setNotice({ text: `已填入「${item.label}」详细多态描述，可直接点「生成预览」或点「AI 帮我写描述」继续延展。` });
              }}>
              {item.label}
            </button>
          ))}
        </div>
      </div>
      <AiComposer target="shell" requestEpoch={requestEpoch} disabled={Boolean(busy)}
        recentShells={personal.slice(-8).reverse().map(entry => entry.motion)}
        placeholder="写下你想看到的变化，或点上方灵感标签一键填充。"
        generate={request => generateBallShell({ ...request, ballContext: currentBallContext() })} onGenerated={candidate => preview(candidate, true)} onOpenServices={onOpenAiSettings}
        onPromptInvalidated={() => {
          setNotice(undefined);
          if (draft?.fromAi) {
            setDraft('shell', old => old && {...old, candidate: undefined, fromAi: undefined});
            if (selected === 'proposal') choose(settings.activeBallShell ?? '');
          }
        }}
        onDiscard={() => { if (selected === 'proposal') choose(settings.activeBallShell ?? ''); }} />
    </div>}
  </section>;
}

const SHELL_QUICK_PROMPTS: ReadonlyArray<{ label: string; prompt: string }> = [
  {
    label: '星轨流光',
    prompt: '日常循环约 3.4 秒一轮，一道青玉冷光配冰白亮芯的拖尾光弧紧贴球缘外圈匀速顺时针绕行一圈，尾迹柔和渐隐且首尾自然衔接，所有光效留在外圈不侵占中心图标、纸灵与右上角数字。悬停时整球轻快上浮并沿球缘一笔画勾亮一段细光弧定格，移开后平稳回位。按下时球身干脆向下轻沉微收，松手后短促弹性回弹站稳，浅色宣纸与深色磨砂球面均清透分明。',
  },
  {
    label: '双色极光',
    prompt: '日常循环约 3.8 秒一轮，球面相对两侧外圈泛起青绿与琥珀金两道双色柔光极光带，错拍沿球缘弧度轻盈流动并交替明暗吐纳，中段留出柔和呼吸感后再无缝接回起点，中心读数区始终保持纯净留白。悬停时球身微微上浮，外圈收亮一圈柔光环保持定格，移开后柔和恢复。按下时球身柔润下沉蓄力，松手带轻微过冲弹性回位，浅深主题下色彩过渡自然不刺眼。',
  },
  {
    label: '水波涟漪',
    prompt: '日常循环约 3.2 秒一轮，两圈清透湖蓝配浅银高光的细亮水波涟漪从球面内环依次错拍向外扩散，掠过球缘时由亮转柔并渐隐消散，末拍留短暂停顿再开启下一轮，细环避开中心文字与右上角徽标。悬停时外圈泛起单圈清晰细亮波纹并伴球身轻浮定格，移开后顺滑褪去回位。按下时球身利落下沉微收，松手轻快弹回原位，小尺寸桌面球上层次干脆耐看。',
  },
  {
    label: '琉璃掠光',
    prompt: '日常循环约 3.2 秒一轮，两条斜向琉璃曲面高光切面与呼应细弧贴着球缘曲率错拍掠过，采用冷青配冰白亮边，掠至高点时光泽收细渐隐并在尾段留白停顿，绝不遮挡中心读数与纸灵表情。悬停时球身轻抬微亮，斜向曲面高光定格在球缘一侧形成晶莹反光感，移开后柔和退回。按下时球身沉稳下压并横向略展，松手干脆回弹归位，浅深底色下都具通透玻璃质感。',
  },
  {
    label: '雷达扫光',
    prompt: '日常循环约 3.0 秒一轮，一道柔和青蓝扇形光束带着锋利领航亮弧沿球缘外圈顺时针匀速扫过一整圈，光束明暗层次克制且完全贴边展开，保留中心区域清晰可读。悬停时球身微微抬升，扫光放缓并在球缘亮弧处定格提亮，移开后平稳回到巡扫节奏。按下时球身短促收紧下沉并给出明确按键反馈，松手后利落弹回站稳，在深色磨砂球与浅色宣纸球上同样辨识度出众。',
  },
  {
    label: '果冻弹跳',
    prompt: '日常循环约 2.8 秒一轮，整颗球身像轻盈果冻般做柔和的体积守恒弹性起伏，伴随球缘外圈一抹暖玉柔光呼吸呼应，起落间有舒缓停顿、绝不晃花中心文字。悬停时整球活泼上抬并纵向轻舒，边缘勾起细亮光环保持浮起姿态，移开后轻巧落回。按下时整球带着真实重量感明显向下压扁并横向舒展，松手瞬间短促 Q 弹并带一拍轻柔过冲回稳，手感饱满治愈。',
  },
  {
    label: '斜切合拢',
    prompt: '日常循环约 3.4 秒一轮，真实球面沿对角线斜切缓缓错开一线精致细缝并轻微错位，在缝口停顿半拍透出微弱冷光层次后精准合拢复原，末段留静置呼吸间隙，中心读数保持单层连贯清晰。悬停时球面沿斜向轻巧错开半步定格展示结构感，移开后沿原路顺滑合拢。按下时球身干脆压实下沉并在松手后利落回弹，兼具精密机械秩序感与柔和克制的桌面陪伴气质。',
  },
  {
    label: '呼吸光环',
    prompt: '日常循环约 3.6 秒一轮，球缘外圈一道青玉细光环随呼吸节奏柔和微胀再轻缓收放，底部贴边承托一抹温润柔边光晕与之错拍呼应，明暗交替舒缓克制且完全避开中心图标、纸灵与右上角数字。悬停时整球轻浮微抬，外圈细光环提亮至清晰定格态，移开后慢慢回落收敛。按下时球身轻沉微收并给予清晰按压触感，松手后平稳弹性回位，浅色宣纸与深色磨砂主题下皆温柔耐看。',
  },
];

const sceneNames: Record<BallScenario,string> = {idle:'日常', empty:'空闲', upcoming:'下一件', hover:'悬停', pressed:'按下',
  focus:'专注', deadline:'临近截止', due:'到期', overdue:'逾期'};
