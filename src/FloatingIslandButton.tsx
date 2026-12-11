import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { dragFloatingIsland, isDesktop } from './api';
import { Icon } from './icons';
import { useIslandWindowDrag } from './island-window-drag';
import { resolveBallInteraction } from './ball-design';
import BallDecoration from './BallDecoration';
import BallSpiritFace from './BallSpiritFace';
import { evaluateSpiritCompatibility, type SpiritMood } from './ball-spirit';
import { resolveSpiritReadoutLayout } from './spirit-shape-geometry';
import { useBallShellMotion } from './useBallShellMotion';
import BallShellArtwork from './BallShellArtwork';
import type { BallShellMotion } from './ball-shell';
import BallDesignVisual, { ballLayoutStyle, isBallCenterDark } from './BallDesignVisual';
import type { BallDeadlineScenario, BallDesign, BallScenario } from './ball-design';
import type { BallTipCardPayload } from './ball-summary';
import type { FloatingBallAppearance, FloatingIslandDisplay, FloatingIslandShape, FloatingIslandStyle, SpiritAccessory, SurfaceMaterial } from './types';
import './island.css';
import './island-activity.css';

type BallInteraction = 'hover' | 'pressed' | 'dragging' | 'settled';

export function useBallDevicePixel() {
  const [ratio, setRatio] = useState(() => window.devicePixelRatio || 1);
  useEffect(() => {
    const resolution = window.matchMedia(`(resolution: ${ratio}dppx)`);
    const sync = () => setRatio(window.devicePixelRatio || 1);
    sync();
    resolution.addEventListener('change', sync);
    window.addEventListener('resize', sync);
    return () => {
      resolution.removeEventListener('change', sync);
      window.removeEventListener('resize', sync);
    };
  }, [ratio]);
  return `${1 / ratio}px`;
}

type UpcomingReadout = { label: string; title: string; calendar?: { day: string; time: string } };

let lastPlayedRingCelebrateAt = 0;

export function FloatingBallFace({ value, count, totalCount = count, kind, deadlinePhase, timerAvailable = false, progress = 0,
  subject, label, upcoming, display = 'smart',
  shape = 'circle', feedbackKey, celebrateKey, celebrateAt = 0, motionEnabled = true, appearance, standby, design, scenario, playKey,
  resolvedScene, surfaceOpacity = 60, interaction, shellMotion, diameter, spirit = false, spiritAccessory, pointerRef,
  externalDrowsy, moodOverride }: {
  value: string | number;
  count: number;
  totalCount?: number;
  kind?: 'focus' | 'deadline';
  deadlinePhase?: BallDeadlineScenario;
  timerAvailable?: boolean;
  progress?: number;
  subject?: string;
  label?: string;
  upcoming?: UpcomingReadout;
  display?: FloatingIslandDisplay;
  shape?: FloatingIslandShape;
  feedbackKey?: string | number;
  celebrateKey?: number;
  celebrateAt?: number;
  motionEnabled?: boolean;
  appearance?: FloatingBallAppearance;
  standby?: boolean;
  design?: BallDesign;
  shellMotion?: BallShellMotion;
  diameter?: number;
  scenario?: BallScenario;
  playKey?: number;
  resolvedScene?: ReturnType<typeof resolveBallInteraction>;
  interaction?: BallInteraction;
  surfaceOpacity?: number;
  spirit?: boolean;
  spiritAccessory?: SpiritAccessory;
  pointerRef?: { current: { x: number; y: number } };
  externalDrowsy?: boolean;
  moodOverride?: SpiritMood;
}) {
  const face = useRef<HTMLSpanElement>(null);
  const sourceId = 'ball-skin-' + useId().replace(/:/g,'');
  const pulse = useRef<HTMLSpanElement>(null);
  const celebrate = useRef<HTMLSpanElement>(null);
  const previousFeedback = useRef(feedbackKey);
  const previousCelebrate = useRef(celebrateKey ?? 0);
  useEffect(() => {
    const changed = previousFeedback.current !== feedbackKey;
    previousFeedback.current = feedbackKey;
    if (!changed || feedbackKey === undefined || !motionEnabled || !pulse.current) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (reduced.matches) return;
    const animation = pulse.current.animate([
      { opacity: 0, transform: 'scale(.93)' },
      { opacity: .55, offset: .26, transform: 'scale(.98)' },
      { opacity: 0, transform: 'scale(1)' },
    ], { duration: 320, easing: 'cubic-bezier(.2, .65, .3, 1)' });
    const stop = () => { if (reduced.matches) animation.cancel(); };
    reduced.addEventListener('change', stop);
    return () => { animation.cancel(); reduced.removeEventListener('change', stop); };
  }, [feedbackKey, motionEnabled]);
  useEffect(() => {
    const current = celebrateKey ?? 0;
    const keyChanged = current > 0 && current !== previousCelebrate.current;
    previousCelebrate.current = current;
    const resumed = celebrateAt > lastPlayedRingCelebrateAt && Date.now() - celebrateAt <= 4_500;
    if ((!keyChanged && !resumed) || !motionEnabled || !celebrate.current) return;
    if (celebrateAt > lastPlayedRingCelebrateAt) lastPlayedRingCelebrateAt = celebrateAt;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (reduced.matches) return;
    const animation = celebrate.current.animate([
      { opacity: 0, transform: 'scale(.72)' },
      { opacity: .9, offset: .22, transform: 'scale(.94)' },
      { opacity: 0, transform: 'scale(1.04)' },
    ], { duration: 480, easing: 'cubic-bezier(.16, .84, .3, 1)' });
    const stop = () => { if (reduced.matches) animation.cancel(); };
    reduced.addEventListener('change', stop);
    return () => { animation.cancel(); reduced.removeEventListener('change', stop); };
  }, [celebrateKey, celebrateAt, motionEnabled]);

  const capsule = shape === 'capsule';
  const width = capsule ? 200 : 100;
  const radius = capsule ? 48 : 26;
  const left = 2 + radius;
  const right = width - 2;
  const bend = right - radius;
  const contour = `M${width / 2} 2 H${bend} A${radius} ${radius} 0 0 1 ${right} ${left}
    V${98 - radius} A${radius} ${radius} 0 0 1 ${bend} 98
    H${left} A${radius} ${radius} 0 0 1 2 ${98 - radius}
    V${left} A${radius} ${radius} 0 0 1 ${left} 2 Z`;
  const requested = scenario ?? kind ?? 'idle';
  const previewPointer = requested === 'hover' || requested === 'pressed' ? requested : undefined;
  const { scenario: visualScenario, effectScenario, effect: rawEffect, pauseDecoration } =
    resolvedScene ?? resolveBallInteraction(design, previewPointer ? 'idle' : requested, previewPointer);
  const spiritCompat = useMemo(
    () => evaluateSpiritCompatibility({ spirit, design, shellMotion, appearance, effectDesign: rawEffect?.design }),
    [spirit, design, shellMotion, appearance, rawEffect?.design],
  );
  const effectiveDesign = spiritCompat.suspendDesignLayers ? undefined : design;
  const effectiveShellMotion = spiritCompat.suspendShellMotion ? undefined : shellMotion;
  const effect = spiritCompat.suspendLegacyEffect ? undefined : rawEffect;
  const protectedReadout = kind === 'focus' || kind === 'deadline' && (timerAvailable || Boolean(deadlinePhase));
  const pointer = interaction ?? previewPointer;
  const pointerScene = pointer === 'hover' || pointer === 'pressed' ? pointer : undefined;
  const restingShell = pointerScene === 'hover' && effectiveShellMotion && effectiveShellMotion.version >= 2 && !effectiveShellMotion.states.hover;
  const shellScene = kind === 'focus' ? 'focus' : protectedReadout ? deadlinePhase ?? visualScenario
    : restingShell ? (previewPointer ? 'idle' : requested) : pointerScene ?? visualScenario;
  useBallShellMotion(face, effectiveShellMotion, shellScene, shape, motionEnabled, playKey, pointer === 'dragging', spiritCompat.dampShellSquish);
  const presentation = effectiveDesign?.states?.[visualScenario];
  const requestedContent = display === 'count' ? 'auto' : presentation?.content ?? 'auto';
  const content = requestedContent === 'title' && !subject && !upcoming ||
    requestedContent === 'timer' && !timerAvailable ||
    requestedContent === 'status' && !label ? 'auto' : requestedContent;
  const shownSubject = content === 'title' ? subject ?? upcoming?.title : subject;
  const showTitle = (content === 'title' || content === 'auto' && !upcoming) && Boolean(shownSubject && display !== 'count');
  const capsuleReadout = capsule && showTitle;
  const hasCount = count > 0;
  const showCountBadge = content === 'auto' && hasCount && !upcoming && !capsule && !kind && display !== 'count';
  const empty = content === 'auto' && !upcoming && !hasCount && !showTitle && !kind;
  const ring = display === 'count' || (content !== 'auto' && content !== 'timer') ? 0 : Math.max(0, Math.min(1, progress)) * 100;
  const styledReadout = Boolean(effectiveDesign?.layout || effectiveDesign?.layers.length || effectiveDesign?.base?.showSurface === false);
  const designTitleTimer = styledReadout && content === 'auto' && Boolean(kind) && showTitle;
  const shownValue = content === 'count' ? totalCount > 99 ? '99+' : totalCount : content === 'status' ? label : value;
  const showValue = content === 'count' || content === 'timer' || content === 'status' ||
    content === 'auto' && !upcoming && (hasCount || kind) && (!capsuleReadout || kind);
  const valueLength = String(shownValue).length;
  const layoutStyle = useMemo(() => styledReadout ? ballLayoutStyle(effectiveDesign, visualScenario, shape, surfaceOpacity) : undefined,
    [effectiveDesign, styledReadout, visualScenario, shape, surfaceOpacity]);
  const spiritSurfaceDark = useMemo(
    () => spirit ? isBallCenterDark(effectiveDesign, visualScenario, shape, surfaceOpacity) : undefined,
    [spirit, effectiveDesign, visualScenario, shape, surfaceOpacity],
  );
  const animateDecoration = motionEnabled && !pauseDecoration && interaction !== 'dragging';
  const defaultFinish = !effectiveDesign && !appearance;
  const plainPaper = defaultFinish || (effectiveDesign?.motionMix && !effectiveDesign.layers.length && !effectiveDesign.layout &&
    !effectiveDesign.states && !effectiveDesign.legacyAppearance && effectiveDesign.base?.showSurface !== false);
  const hasInteractionArt = (interaction === 'pressed' || interaction === 'hover') &&
    (effectiveDesign?.states?.[interaction] || effect?.design.states?.[interaction]);
  const showInteractionRim = (!effectiveShellMotion || ((interaction === 'hover' || interaction === 'pressed') && !effectiveShellMotion.states[interaction])) && !protectedReadout && interaction && !hasInteractionArt && effectiveDesign?.base?.showSurface !== false;
  const progressStyle = effectiveDesign?.layout?.progress;
  const progressPaint = progressStyle && { stroke: progressStyle.color, strokeWidth: progressStyle.width };
  const customIcon = presentation?.icon && presentation.icon !== 'auto' ? presentation.icon : undefined;
  const defaultIcon = kind === 'focus' ? 'hourglass' : deadlinePhase === 'due' ? 'alarm' :
    deadlinePhase === 'overdue' ? 'alert' : kind === 'deadline' ? 'clock' : 'note';
  const showIcon = customIcon ? customIcon !== 'none' && (display !== 'count' || empty)
    : (content === 'icon' || content === 'auto' && !upcoming && !capsuleReadout) && effectiveDesign?.layout?.icon?.visible !== false;
  const icon = customIcon && customIcon !== 'none' ? customIcon : defaultIcon;
  const split = effectiveShellMotion?.version === 3 && Object.values(effectiveShellMotion.states).some(track => track.split);
  const shellArtwork = effectiveShellMotion?.version === 3 && Object.values(effectiveShellMotion.states).some(track => track.layers?.length);
  const ornament = spiritCompat.suspendLegacyOrnament ? null : <BallDecoration key={playKey} appearance={effectiveDesign ? effectiveDesign.legacyAppearance : appearance}
    animate={(standby ?? (visualScenario === 'idle' || visualScenario === 'empty' || visualScenario === 'upcoming' ||
      visualScenario === 'due' || visualScenario === 'overdue')) && animateDecoration && !effect} />;
  return <>
    {split && [-1,1].map(side => <span aria-hidden="true" key={side} className="ball-split-piece" data-shell-piece={side}>
      <span className="ball-split-skin">
        {effectiveDesign && effectiveDesign.layers.length > 0 && <span className="ball-split-backdrop">
          <BallDesignVisual defsPrefix={sourceId + '-design'} omitDefs design={effectiveDesign} scenario={visualScenario}
            animate={motionEnabled && !effect} paused={pauseDecoration || interaction === 'dragging'} playKey={playKey} />
        </span>}
        {effect && <span className="ball-split-effect-overlay" data-effect-id={effect.id}>
          <BallDesignVisual defsPrefix={sourceId + '-effect'} omitDefs design={effect.design} scenario={effectScenario}
            animate={motionEnabled} effectId={effect.id} tuning={effectiveDesign?.motionMix?.tuning} diameter={diameter}
            paused={pauseDecoration || interaction === 'dragging'} playKey={playKey} overlay />
        </span>}
        {shellArtwork && <svg className="ball-split-shell-art" viewBox="0 0 100 100" preserveAspectRatio="none">
          <g data-shell-split-paint="" mask={`url(#${sourceId}-shell-mask)`} />
        </svg>}
        <svg className="island-ball-ring" data-plain-paper={plainPaper || undefined}
          viewBox={`0 0 ${width} 100`} preserveAspectRatio="none">
          {shape === 'circle' ? <circle cx="50" cy="50" r="48"/> : <path d={contour}/>}
        </svg>
        {ornament}
      </span>
    </span>)}
    {effectiveDesign && effectiveDesign.layers.length > 0 && <span className="ball-design-backdrop" aria-hidden="true">
      <BallDesignVisual defsPrefix={split ? sourceId + '-design' : undefined} design={effectiveDesign} scenario={visualScenario} animate={motionEnabled && !effect}
        paused={pauseDecoration || interaction === 'dragging'} playKey={playKey} />
    </span>}
    {effect && <span className="ball-effect-overlay" data-effect-id={effect.id} aria-hidden="true">
      <BallDesignVisual defsPrefix={split ? sourceId + '-effect' : undefined} design={effect.design} scenario={effectScenario} animate={motionEnabled}
        effectId={effect.id} tuning={effectiveDesign?.motionMix?.tuning} diameter={diameter}
        paused={pauseDecoration || interaction === 'dragging'} playKey={playKey} overlay />
    </span>}
    {shellArtwork && <BallShellArtwork maskId={split ? `${sourceId}-shell-mask` : undefined} />}
    {defaultFinish && !effectiveShellMotion && !(protectedReadout && ring > 0) && <span key={`glaze-${playKey ?? 0}`} className="ball-glaze-rim" data-scene={visualScenario}
      data-animate={motionEnabled || undefined}
      data-paused={(interaction === 'dragging' || (pauseDecoration && visualScenario !== 'due')) || undefined}
      aria-hidden="true" />}
    {effectiveDesign?.base?.showSurface !== false && <span className="ball-surface-specular" aria-hidden="true" />}
    <svg className="island-ball-ring" data-plain-paper={plainPaper || undefined} data-progress={ring > 0 || undefined}
      viewBox={`0 0 ${width} 100`} preserveAspectRatio="none" aria-hidden="true">
      {shape === 'circle' ? <>
        <circle cx="50" cy="50" r="48" />
        {ring > 0 && (() => {
          const angle = (ring / 100) * Math.PI * 2 - Math.PI / 2;
          const capX = 50 + 48 * Math.cos(angle);
          const capY = 50 + 48 * Math.sin(angle);
          return <>
            <circle className="island-ball-progress" cx="50" cy="50" r="48" pathLength="100"
              strokeDasharray={`${ring} 100`} strokeLinecap="round" transform="rotate(-90 50 50)" style={progressPaint} />
            {ring < 99.5 && <circle className="island-ball-progress-cap" cx={capX} cy={capY}
              r={Math.max(1.8, (progressStyle?.width ?? 3) * 0.68)}
              style={progressStyle?.color ? { fill: progressStyle.color } : undefined} />}
          </>;
        })()}
      </> : <>
        <path d={contour} />
        {ring > 0 && <path className="island-ball-progress" d={contour} pathLength="100" strokeDasharray={`${ring} 100`}
          strokeLinecap="round" style={progressPaint} />}
      </>}
    </svg>
    {ornament}
    {!protectedReadout && !effectiveShellMotion && !interaction && <span ref={pulse} className="island-ball-feedback" aria-hidden="true" />}
    <span ref={celebrate} className="island-ball-celebrate" aria-hidden="true" />
    {showInteractionRim && <svg key={`interaction-${playKey ?? 0}`} className="ball-interaction-rim" data-state={interaction}
      data-animate={motionEnabled || undefined} viewBox={`0 0 ${width} 100`} preserveAspectRatio="none"
      style={layoutStyle} aria-hidden="true">
      <rect x="5" y="5" width={width - 10} height="90" rx={shape === 'rounded' ? 23 : 45} pathLength="100" />
    </svg>}
    <span ref={face} className="island-ball-face" data-hold-readout={protectedReadout || undefined} data-has-title={showTitle || undefined} data-has-badge={showCountBadge || undefined} data-empty={empty || undefined}
      data-fit-copy={(Boolean(upcoming) && content === 'auto') || (showTitle && (capsule || content === 'title' ||
        display === 'title' || (!protectedReadout && (interaction === 'hover' || interaction === 'pressed')))) || undefined}
      data-ball-content={content !== 'auto' ? content : undefined} data-ball-icon={showIcon ? icon : undefined}
      data-custom-icon={showIcon && Boolean(customIcon) || undefined}
      data-interaction={interaction} data-design-readout={styledReadout || undefined} data-design-title-timer={designTitleTimer || undefined}
      style={layoutStyle} aria-hidden="true">
      {showIcon && <Icon name={icon} size={kind ? 12 : 20} splitEdge={split} />}
      {upcoming && content === 'auto' && <strong className="island-ball-upcoming">
        <small>{upcoming.calendar ? <>{upcoming.calendar.day}<span className="island-ball-upcoming-time"> {upcoming.calendar.time}</span></> : upcoming.label}</small>
        <b>{upcoming.title}</b>
      </strong>}
      {capsuleReadout && <strong className="island-ball-caption">{shownSubject}</strong>}
      {showValue && <span className="island-ball-value" data-wide={valueLength > (showCountBadge ? 1 : 4) || undefined}
        data-long-timer={(designTitleTimer && valueLength > 5) || undefined}>{shownValue}</span>}
      {content === 'auto' && capsuleReadout && hasCount && !designTitleTimer && <small className="island-ball-capsule-badge">{count > 99 ? '99+' : count}</small>}
      {!capsule && showTitle && <strong className="island-ball-caption"><small>{label || '纸笺'}</small><b>{shownSubject}</b></strong>}
      {(content === 'count' || !upcoming && hasCount && display === 'count') && <small className="island-ball-count-label">待办</small>}
    </span>
    {spirit && <BallSpiritFace shape={shape} scenario={visualScenario} interaction={interaction} celebrateKey={celebrateKey}
      celebrateAt={celebrateAt} motionEnabled={motionEnabled} pointerRef={pointerRef}
      surfaceDark={spiritSurfaceDark} style={layoutStyle} externalDrowsy={externalDrowsy} moodOverride={moodOverride}
      accessory={spiritAccessory}
      urgent={Boolean(deadlinePhase)} focus={kind === 'focus'}
      readout={kind === 'focus' ? String(shownValue)
        : deadlinePhase === 'due' ? '到期'
        : deadlinePhase === 'overdue' ? '逾期'
        : deadlinePhase === 'deadline' ? String(shownValue)
        : display === 'count' ? String(count > 99 ? '99+' : count)
        : hasCount ? String(count > 99 ? '99+' : count) : undefined} />}
  </>;
}

type Interaction = { hovering: boolean; interacting: boolean };

export default function FloatingIslandButton({ pendingTaskCount, totalCount, activity, subject, captionLabel, tipCard, proactiveTipCard, upcoming, material, skin, display, generation, appearance,
  design, shellMotion, scenario = 'idle', surfaceOpacity, diameter, spirit = false, spiritAccessory, backdropLayer, loadIssue,
  shape = 'circle', feedbackKey, celebrateKey, celebrateAt, externalDrowsy, moodOverride, motionEnabled = true, onInteractionChange, onSpiritPet, onExpand, onQuickActions, onQuickCapture, onResize, onError }: {
  pendingTaskCount: number;
  totalCount: number;
  activity?: { kind: 'focus' | 'deadline'; title: string; label: string; compactValue: string; progress?: number; urgent?: boolean;
    phase?: BallDeadlineScenario; timerAvailable?: boolean };
  subject?: string;
  captionLabel?: string;
  tipCard?: BallTipCardPayload;
  proactiveTipCard?: BallTipCardPayload;
  upcoming?: UpcomingReadout;
  material: SurfaceMaterial;
  skin: FloatingIslandStyle;
  display: FloatingIslandDisplay;
  generation?: number;
  shape?: FloatingIslandShape;
  feedbackKey?: string | number;
  celebrateKey?: number;
  celebrateAt?: number;
  externalDrowsy?: boolean;
  moodOverride?: SpiritMood;
  motionEnabled?: boolean;
  appearance?: FloatingBallAppearance;
  design?: BallDesign;
  shellMotion?: BallShellMotion;
  diameter?: number;
  scenario?: BallScenario;
  surfaceOpacity?: number;
  spirit?: boolean;
  spiritAccessory?: SpiritAccessory;
  backdropLayer?: ReactNode;
  loadIssue?: string | null;
  onInteractionChange?: (state: Interaction) => void;
  onSpiritPet?: () => void;
  onExpand: () => void;
  onQuickActions: () => void;
  onQuickCapture?: () => void;
  onResize: (steps: number) => void;
  onError: (reason: unknown) => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const releaseDelay = useRef(0);
  const openingAfterRelease = useRef<number>();
  const tilt = useRef({ x: 0, y: 0, raf: 0 });
  const scheduleTilt = (x: number, y: number) => {
    tilt.current.x = x;
    tilt.current.y = y;
    if (tilt.current.raf) return;
    tilt.current.raf = requestAnimationFrame(() => {
      tilt.current.raf = 0;
      const el = button.current;
      if (!el) return;
      el.style.setProperty('--ball-tilt-x', tilt.current.x.toFixed(3));
      el.style.setProperty('--ball-tilt-y', tilt.current.y.toFixed(3));
    });
  };
  useEffect(() => () => {
    window.clearTimeout(openingAfterRelease.current);
    if (tilt.current.raf) cancelAnimationFrame(tilt.current.raf);
  }, []);
  useEffect(() => {
    if (!motionEnabled) scheduleTilt(0, 0);
  }, [motionEnabled]);
  const devicePixel = useBallDevicePixel();
  const interaction = useRef<Interaction>({ hovering: false, interacting: false });
  const [pointerHover, setPointerHover] = useState(false);
  const [keyboardHover, setKeyboardHover] = useState(false);
  const [pressed, setPressed] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [settled, setSettled] = useState(false);
  const activeTipCard = proactiveTipCard ?? tipCard;
  const fullTitle = loadIssue ? `资料读取异常：${loadIssue}` : (activeTipCard?.title ?? (upcoming ? `${upcoming.title} · ${upcoming.label}` : display !== 'count' ? subject : undefined));
  const tipCardKey = activeTipCard
    ? `${activeTipCard.speech ? '1' : '0'}\0${activeTipCard.thought ? '1' : '0'}\0${activeTipCard.speaker ?? ''}\0${activeTipCard.title}\0${activeTipCard.meta ?? ''}\0${activeTipCard.countText ?? ''}\0${activeTipCard.paper}\0${activeTipCard.ink}\0${activeTipCard.accent}\0${activeTipCard.dotColor ?? ''}`
    : '';
  const [tipDismissed, setTipDismissed] = useState(false);
  const showProactiveTip = isDesktop && Boolean(proactiveTipCard) && !pressed && !dragging;
  const showHoverTip = isDesktop && !showProactiveTip && Boolean(fullTitle) && !tipDismissed && !pressed && !dragging && (pointerHover || keyboardHover);
  const showTitleTip = showProactiveTip || showHoverTip;
  const petState = useRef({ lastX: 0, dir: 0, flips: 0, startedAt: 0, cooldownUntil: 0 });
  useEffect(() => {
    if (!showTitleTip) return;
    let requested = false;
    const delay = showProactiveTip || keyboardHover ? 0 : 220;
    const timer = window.setTimeout(() => {
      requested = true;
      void invoke('set_ball_title_tip', { text: fullTitle, card: activeTipCard ?? null, proactive: showProactiveTip }).catch(onError);
    }, delay);
    return () => {
      window.clearTimeout(timer);
      if (requested) void invoke('set_ball_title_tip', { text: null, card: null, proactive: false }).catch(onError);
    };
    // 仅在卡片展示内容或配色实际变化时刷新原生分层提示，避免每秒空刷。
  }, [fullTitle, tipCardKey, keyboardHover, showProactiveTip, showTitleTip]);
  const interactionCallback = useRef(onInteractionChange);
  interactionCallback.current = onInteractionChange;
  const setInteraction = (field: keyof Interaction, value: boolean) => {
    const previous = interaction.current;
    if (previous[field] === value) return;
    interaction.current = { ...previous, [field]: value };
    if (field === 'interacting') button.current?.toggleAttribute('data-interacting', value);
    interactionCallback.current?.(interaction.current);
  };
  const drag = useIslandWindowDrag(isDesktop && generation !== undefined,
    (x, y, commit, nativePointer) => dragFloatingIsland(x, y, commit, generation, nativePointer), onError, active => {
      setInteraction('interacting', active);
      if (!active) setDragging(false);
      else setSettled(false);
    }, () => {
      if (motionEnabled) setSettled(true);
    });
  useEffect(() => {
    if (!settled) return;
    const timer = window.setTimeout(() => setSettled(false), 250);
    return () => window.clearTimeout(timer);
  }, [settled]);
  useEffect(() => () => {
    if (interaction.current.hovering || interaction.current.interacting) {
      interaction.current = { hovering: false, interacting: false };
      interactionCallback.current?.(interaction.current);
    }
  }, []);
  const shownActivity = display === 'count' ? undefined : activity;
  const interactionScenario = pressed ? 'pressed' : pointerHover || keyboardHover ? 'hover' : undefined;
  const rimInteraction = dragging ? 'dragging' : settled && motionEnabled ? 'settled' : interactionScenario;
  const timing = shownActivity?.kind === 'deadline' && (shownActivity.timerAvailable || Boolean(shownActivity.phase));
  const resolvedScene = resolveBallInteraction(design, scenario, dragging || timing ? undefined : interactionScenario);
  const selectedCount = display !== 'count' && design?.states?.[resolvedScene.scenario]?.content === 'count' ? totalCount : undefined;
  const resize = useRef(onResize);
  resize.current = onResize;
  useEffect(() => {
    const element = button.current;
    if (!isDesktop || !element) return;
    let steps = 0;
    let remainder = 0;
    let lastWheel = -Infinity;
    let adjustment: ReturnType<typeof setTimeout> | undefined;
    const onWheel = (event: WheelEvent) => {
      const mode = event.deltaMode;
      const { deltaX, deltaY } = event;
      if (event.ctrlKey || !deltaY || Math.abs(deltaX) > Math.abs(deltaY) || drag.isActive()) {
        remainder = 0;
        return;
      }
      event.preventDefault();
      const now = performance.now();
      if (now - lastWheel > 300) remainder = 0;
      lastWheel = now;
      // WebView can send either one wheel notch or many small touchpad deltas.
      // Normalize common Windows pixel notches (100/120), lines and pages.
      let distance = deltaY;
      if (mode === WheelEvent.DOM_DELTA_LINE) distance *= 100 / 3;
      else if (mode === WheelEvent.DOM_DELTA_PAGE) distance *= 100;
      else if (distance % 120 === 0) distance = distance / 120 * 100;
      remainder -= distance;
      const whole = Math.trunc(remainder / 100);
      remainder -= whole * 100;
      steps = Math.max(-12, Math.min(12, steps + whole));
      if (!steps || adjustment !== undefined) return;
      adjustment = setTimeout(() => {
        const change = steps;
        adjustment = undefined;
        steps = 0;
        if (change) resize.current(change);
      }, 70);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      clearTimeout(adjustment);
      element.removeEventListener('wheel', onWheel);
    };
  }, []);

  const spiritCompat = useMemo(
    () => evaluateSpiritCompatibility({ spirit, design, shellMotion, appearance, effectDesign: resolvedScene.effect?.design }),
    [spirit, design, shellMotion, appearance, resolvedScene.effect?.design],
  );
  const surfaceArtwork = !spiritCompat.suspendDesignLayers && design?.base?.showSurface === false;
  const hasSpiritOuterHalo = Boolean(
    spirit && spiritAccessory && spiritAccessory !== 'none' && spiritAccessory !== 'glasses',
  );
  const spiritHaloMode = hasSpiritOuterHalo ? 'full' : spirit && shape !== 'capsule' ? 'orb' : undefined;
  const spiritReadout = useMemo(() => {
    if (!spirit) return undefined;
    if (shownActivity?.kind === 'focus') return shownActivity.compactValue;
    if (shownActivity?.phase === 'due') return '到期';
    if (shownActivity?.phase === 'overdue') return '逾期';
    if (shownActivity?.phase === 'deadline') return shownActivity.compactValue;
    if (display === 'count') return String(pendingTaskCount > 99 ? '99+' : pendingTaskCount);
    if (pendingTaskCount > 0) return String(pendingTaskCount > 99 ? '99+' : pendingTaskCount);
    return undefined;
  }, [spirit, shownActivity?.kind, shownActivity?.phase, shownActivity?.compactValue, display, pendingTaskCount]);
  const spiritReadoutMode = useMemo(() => {
    if (!spirit) return 'none';
    const layout = resolveSpiritReadoutLayout(shape, spiritReadout, Boolean(shownActivity?.phase), shownActivity?.kind === 'focus');
    return layout === 'orb' || layout === 'pill' ? layout : 'none';
  }, [spirit, shape, spiritReadout, shownActivity?.phase, shownActivity?.kind]);
  useEffect(() => {
    if (!isDesktop) return;
    void invoke('set_spirit_readout_mode', { mode: spiritReadoutMode }).catch(() => {});
  }, [spiritReadoutMode]);

  return <button ref={button} type="button" className="island-floating-ball island-ball-frame" data-testid="floating-island-ball" data-island-motion-part
    style={{ '--ball-device-pixel': devicePixel } as CSSProperties}
    data-shape={shape} data-motion-enabled={motionEnabled || undefined} data-spirit-halo={spiritHaloMode}
    aria-label={['悬笺球', upcoming?.title ?? (display === 'count' ? undefined : subject), upcoming?.label ?? shownActivity?.title,
      selectedCount !== undefined ? `未完成 ${selectedCount} 项` :
        !upcoming && pendingTaskCount > 0 && (!shownActivity || (shape === 'capsule' && subject)) ? `未完成 ${pendingTaskCount} 项` : undefined,
      selectedCount === undefined && !upcoming && !shownActivity && !pendingTaskCount && (!subject || display === 'count')
        ? '空闲' : undefined, '展开纸笺面板'].filter(Boolean).join('，')}
    title={showTitleTip || tipDismissed ? undefined : fullTitle}
    aria-haspopup="menu"
    aria-keyshortcuts="Shift+F10 ContextMenu"
    onPointerEnter={event => {
      if (event.pointerType !== 'touch') {
        setInteraction('hovering', true);
        setPointerHover(true);
        setTipDismissed(false);
      }
    }}
    onPointerLeave={() => { setInteraction('hovering', false); setPointerHover(false); scheduleTilt(0, 0); }}
    onContextMenu={event => { event.preventDefault(); if (!drag.moved()) onQuickActions(); }}
    onAuxClick={event => {
      if (event.button === 1 && !drag.moved() && onQuickCapture) {
        event.preventDefault();
        onQuickCapture();
      }
    }}
    onFocus={event => { setKeyboardHover(event.currentTarget.matches(':focus-visible')); setTipDismissed(false); }}
    onBlur={() => { setKeyboardHover(false); setPressed(false); scheduleTilt(0, 0); }}
    onKeyDown={event => {
      if (event.key === 'Escape') setTipDismissed(true);
      if (event.key === 'Escape' && drag.cancel()) {
        event.preventDefault();
        event.stopPropagation();
        setPressed(false);
        return;
      }
      if (event.key === 'Enter' || event.key === ' ') setPressed(true);
      if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
        event.preventDefault();
        onQuickActions();
      } else if (event.key === '+' || event.key === '-') {
        event.preventDefault();
        onResize(event.key === '+' ? 1 : -1);
      }
    }}
    onKeyUp={event => { if (event.key === 'Enter' || event.key === ' ') setPressed(false); }}
    onPointerDown={event => {
      releaseDelay.current = 0;
      if (event.button === 1) { event.preventDefault(); return; }
      if (event.button === 0 && event.isPrimary) setPressed(true);
      drag.handle.onPointerDown(event);
    }}
    onPointerMove={event => {
      drag.handle.onPointerMove(event);
      if (drag.moved()) {
        window.clearTimeout(openingAfterRelease.current);
        openingAfterRelease.current = undefined;
        setDragging(true);
        scheduleTilt(0, 0);
      } else if (motionEnabled && event.pointerType !== 'touch' && !drag.isActive()) {
        const rect = event.currentTarget.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const nx = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width) * 2 - 1));
          const ny = Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height) * 2 - 1));
          scheduleTilt(nx, ny);
          // 纸灵摸头轻互动：在球面左右来回轻抚 3 次即可触发撒娇回应，不延迟单击展开。
          if (spirit && onSpiritPet) {
            const p = petState.current;
            const nowMs = performance.now();
            if (nowMs >= p.cooldownUntil) {
              const dx = event.clientX - p.lastX;
              if (Math.abs(dx) >= 5) {
                const dir = dx > 0 ? 1 : -1;
                if (nowMs - p.startedAt > 1_150) {
                  p.flips = 0;
                  p.startedAt = nowMs;
                  p.dir = dir;
                } else if (p.dir !== 0 && dir !== p.dir) {
                  p.flips += 1;
                  p.dir = dir;
                  if (p.flips >= 3) {
                    p.flips = 0;
                    p.dir = 0;
                    p.cooldownUntil = nowMs + 2_600;
                    onSpiritPet();
                  }
                }
                p.lastX = event.clientX;
              }
            }
          }
        }
      }
    }}
    onPointerUp={event => {
      const duration = shellMotion?.version === 3 ? shellMotion.states.pressed?.releaseMs : undefined;
      if (duration && event.button === 0 && event.isPrimary && event.pointerType === 'mouse' && !drag.moved() &&
        !timing && shownActivity?.kind !== 'focus' && motionEnabled &&
        !matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)').matches &&
        event.currentTarget.querySelector('.island-ball-surface')?.getAnimations().some(a => a.id === 'edgenote-ball-shell')) {
        releaseDelay.current = duration;
      }
      setPressed(false); drag.handle.onPointerUp(event);
    }}
    onPointerCancel={event => { setPressed(false); scheduleTilt(0, 0); drag.handle.onPointerCancel(event); }}
    onLostPointerCapture={event => { setPressed(false); scheduleTilt(0, 0); drag.handle.onLostPointerCapture(event); }}
    onClick={event => {
      if ((drag.suppressesClick() && event.detail > 0) || drag.moved()) return;
      const delay = event.detail > 0 ? releaseDelay.current : 0;
      releaseDelay.current = 0;
      if (delay) {
        if (openingAfterRelease.current !== undefined) return;
        openingAfterRelease.current = window.setTimeout(() => {
          openingAfterRelease.current = undefined;
          onExpand();
        }, delay);
      } else {
        window.clearTimeout(openingAfterRelease.current);
        openingAfterRelease.current = undefined;
        onExpand();
      }
    }}>
    <span className="island-ball-surface" data-shape={shape} data-surface={material} data-ball-style={skin} data-display={display}
      data-spirit={spirit ? 'true' : undefined}
      data-real-backdrop={Boolean(backdropLayer) || undefined}
      data-design-surface={surfaceArtwork ? 'artwork' : undefined}
      data-activity={shownActivity?.kind} data-urgent={(shownActivity?.urgent || Boolean(loadIssue)) || undefined}>
      {backdropLayer}
      <FloatingBallFace diameter={diameter} kind={shownActivity?.kind} deadlinePhase={shownActivity?.phase} count={pendingTaskCount} totalCount={totalCount} upcoming={upcoming}
        timerAvailable={shownActivity?.timerAvailable}
        value={loadIssue ? '异常' : shownActivity ? shownActivity.compactValue : pendingTaskCount > 99 ? '99+' : pendingTaskCount}
        progress={shownActivity?.progress} display={display} subject={subject} label={shownActivity?.label ?? captionLabel}
        shape={shape} feedbackKey={display === 'count' ? undefined : feedbackKey} celebrateKey={celebrateKey} celebrateAt={celebrateAt} motionEnabled={motionEnabled}
        appearance={appearance} design={design} shellMotion={shellMotion} scenario={scenario} resolvedScene={resolvedScene} interaction={rimInteraction}
        surfaceOpacity={surfaceOpacity} spirit={spirit} spiritAccessory={spiritAccessory} pointerRef={tilt} externalDrowsy={externalDrowsy} moodOverride={moodOverride} />
    </span>
  </button>;
}
