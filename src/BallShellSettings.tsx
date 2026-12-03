import { useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useAiServices } from './AiServiceSettings';
import { useAppConfirmation } from './AppConfirmation';
import { FloatingBallFace } from './FloatingIslandButton';
import PaperSelect from './PaperSelect';
import type { BallScenario } from './ball-design';
import { builtinShells, exportBallShell, generateBallShell, importBallShell } from './ball-shell';
import type { BallShellAction, BallShellMotion } from './ball-shell';
import { useSettingsDrafts } from './settings-drafts';
import type { Settings, Snapshot } from './types';
import './ball-shell-settings.css';

export default function BallShellSettings({settings, onChange, onOpenAiSettings, motionEnabled}: {
  settings: Settings;
  onChange: (action: BallShellAction) => Promise<Snapshot>;
  onOpenAiSettings: () => void;
  motionEnabled: boolean;
}) {
  const { current, connection, loading } = useAiServices();
  const { drafts, setDraft } = useSettingsDrafts();
  const { confirm } = useAppConfirmation();
  const draft = drafts.shell;
  const [selected, setSelected] = useState(draft?.candidate ? 'proposal' : settings.activeBallShell ?? '');
  const [showAi, setShowAi] = useState(Boolean(draft?.description));
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState<{text: string; error?: boolean}>();
  const [replay, setReplay] = useState(0);
  const [pointer, setPointer] = useState<'hover' | 'pressed'>();
  const mounted = useRef(true);
  const lock = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const personal = settings.ballShellPlugins ?? [];
  const proposal = selected === 'proposal' ? draft?.candidate : undefined;
  const saved = personal.find(entry => entry.id === selected);
  const motion = proposal ?? saved?.motion ?? builtinShells.find(entry => entry.id === selected)?.motion;
  const shape = settings.floatingIslandShape ?? 'circle';
  const playable = Object.keys(motion?.states ?? {}) as BallScenario[];
  const [chosenScene, setChosenScene] = useState<BallScenario>();
  const scene = chosenScene && playable.includes(chosenScene) ? chosenScene
    : playable.includes('idle') ? 'idle' : playable.includes('hover') ? 'hover' : playable[0] ?? 'idle';
  const phase = scene === 'deadline' || scene === 'due' || scene === 'overdue' ? scene : undefined;
  const activity = phase ? 'deadline' : scene === 'focus' ? 'focus' : undefined;
  const service = current?.models.find(model => model.id === connection?.model)?.label ?? connection?.model;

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

  function preview(candidate: BallShellMotion) {
    if (!mounted.current) return;
    setDraft('shell', old => ({ ...old, candidate }));
    choose('proposal');
    setNotice({text: '正在试播「' + candidate.name + '」，应用后加入插件列表。'});
  }
  function apply() {
    void run('apply', async () => {
      const result = await onChange({type:'applyBallShell', id: proposal ? 'user-' + crypto.randomUUID() : selected || undefined, motion:proposal});
      if (!mounted.current) return;
      if (proposal) setDraft('shell', old => old && { ...old, candidate: undefined });
      choose(result.data.settings.activeBallShell ?? '');
      setNotice({text:'已应用「' + (motion?.name ?? '经典反馈') + '」。'});
    });
  }
  function remove() {
    if (!saved) return;
    void run('remove', async () => {
      if (!await confirm({title:'移除球体插件', message:'移除「' + saved.motion.name + '」？' +
        (settings.activeBallShell === saved.id ? '桌面球将恢复经典反馈。' : ''), action:'移除插件'})) return;
      const result = await onChange({type:'deleteBallShell',id:saved.id});
      if (mounted.current) choose(result.data.settings.activeBallShell ?? '');
    });
  }

  return <section className="island-appearance-options ball-preset-settings ball-shell-settings" aria-label="球体动效">
    <div className="ball-shell-main">
      <header className="ball-preset-library-name"><h2>球体动效</h2><small>整颗球的呼吸、轻弹等反馈</small></header>
      <div className="ball-shell-tools">
        <PaperSelect aria-label="选择球体动效" value={selected} disabled={!!busy} onChange={e => choose(e.currentTarget.value)}>
          <option value="">经典反馈</option>
          <optgroup label="内置球体动效">{builtinShells.map(plugin => <option value={plugin.id} key={plugin.id}>{plugin.motion.name}</option>)}</optgroup>
          {personal.length > 0 && <optgroup label="已安装插件">{personal.map(plugin => <option value={plugin.id} key={plugin.id}>{plugin.motion.name}</option>)}</optgroup>}
          {draft?.candidate && <option value="proposal">{draft.candidate.name}（试播）</option>}
        </PaperSelect>
        <button type="button" className="plain-button" onClick={() => setReplay(key => key + 1)}>预览</button>
        <button type="button" className="primary-button" disabled={!!busy || !proposal && selected === (settings.activeBallShell ?? '')}
          onClick={apply}>{proposal ? '保存并应用' : '应用'}</button>
        <span className="ball-shell-files">
          <button type="button" className="plain-button" aria-expanded={showAi} onClick={() => setShowAi(open => !open)}>AI 生成</button>
          <button type="button" className="plain-button" disabled={!!busy} onClick={() => void run('import', async () => {
            const candidate = await importBallShell(); if (candidate) preview(candidate);
          })}>导入</button>
          <button type="button" className="plain-button" disabled={!!busy || !motion} onClick={() => motion && void run('export', async () => {
            if (await exportBallShell(motion) && mounted.current) setNotice({text:'球体动效插件已导出。'});
          })}>导出</button>
          {saved && <button type="button" className="plain-button" disabled={!!busy} onClick={remove}>移除</button>}
        </span>
      </div>
    </div>
    <div className="ball-shell-stage island-preview" style={{'--island-ball-size':'44px', '--material-alpha':'100%'} as CSSProperties}>
      <div className="island-ball-frame island-preview-ball-frame" data-shape={shape} role="img" aria-label={(motion?.name ?? '经典反馈') + '球体预览'}
        onPointerEnter={() => setPointer('hover')} onPointerLeave={() => setPointer(undefined)}
        onPointerDown={() => setPointer('pressed')} onPointerUp={() => setPointer('hover')} onPointerCancel={() => setPointer(undefined)}>
        <span className="island-preview-ball island-ball-surface" data-shape={shape} data-surface="paper" data-ball-style={settings.floatingIslandStyle ?? 'paper'}
          data-activity={activity} data-urgent={phase ? true : undefined}>
          <FloatingBallFace shellMotion={motion} shape={shape} count={3} scenario={scene}
            value={phase === 'deadline' ? '00:30' : phase ? sceneNames[phase] : activity === 'focus' ? '24:59' : 3}
            label={sceneNames[scene]} kind={activity} deadlinePhase={phase} timerAvailable={phase === 'deadline' || scene === 'focus'}
            progress={phase === 'deadline' ? 0.1 : 0} interaction={pointer ?? (scene === 'hover' || scene === 'pressed' ? scene : undefined)}
            playKey={replay} motionEnabled={motionEnabled} />
        </span>
      </div>
    </div>
    {showAi && <div className="ball-shell-composer">
      <label>球体动效描述<textarea rows={2} maxLength={800} disabled={!!busy} value={draft?.description ?? ''}
        placeholder="例如，平时缓缓呼吸，临近截止时加快，按下时轻轻收紧。"
        onChange={e => { const description = e.currentTarget.value; setDraft('shell', old => ({...old, description})); }} /></label>
      <div className="ball-shell-tools">
        <small>{loading ? '正在读取模型…' : service ? [current?.label, service].filter(Boolean).join(' · ') : '尚未设置模型'}</small>
        <button type="button" className="plain-button" onClick={onOpenAiSettings}>模型设置</button>
        <button type="button" className="primary-button" disabled={!!busy || !current?.credentialSaved || !connection || !draft?.description?.trim()}
          onClick={() => connection && draft?.description && void run('ai', async () => {
            preview(await generateBallShell({...connection, description: draft.description!}));
          })}>{busy === 'ai' ? '正在生成…' : '生成预览'}</button>
        {playable.length > 1 && <label>试播状态 <PaperSelect aria-label="球体试播状态" value={scene} onChange={e => {
          setChosenScene(e.currentTarget.value as BallScenario); setReplay(key => key + 1);
        }}>{playable.map(state => <option key={state} value={state}>{sceneNames[state]}</option>)}</PaperSelect></label>}
      </div>
    </div>}
    {notice && <p className="ball-shell-notice" role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
  </section>;
}

const sceneNames: Record<BallScenario,string> = {idle:'日常', empty:'空闲', upcoming:'下一件', hover:'悬停', pressed:'按下',
  focus:'专注', deadline:'临近截止', due:'到期', overdue:'逾期'};
