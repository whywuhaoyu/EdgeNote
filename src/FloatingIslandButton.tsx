import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { dragFloatingIsland, isDesktop } from './api';
import { Icon } from './icons';
import { useIslandWindowDrag } from './island-window-drag';
import BallDecoration from './BallDecoration';
import BallDesignVisual, { ballLayoutStyle } from './BallDesignVisual';
import type { BallDesign, BallScenario } from './ball-design';
import type { FloatingBallAppearance, FloatingIslandDisplay, FloatingIslandShape, FloatingIslandStyle, SurfaceMaterial } from './types';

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

export function FloatingBallFace({ value, count, kind, progress = 0, subject, label, display = 'smart',
  shape = 'circle', feedbackKey, motionEnabled = true, appearance, standby, design, scenario, playKey,
  decorationPaused = false, surfaceOpacity = 60 }: {
  value: string | number;
  count: number;
  kind?: 'focus' | 'deadline';
  progress?: number;
  subject?: string;
  label?: string;
  display?: FloatingIslandDisplay;
  shape?: FloatingIslandShape;
  feedbackKey?: string | number;
  motionEnabled?: boolean;
  appearance?: FloatingBallAppearance;
  standby?: boolean;
  design?: BallDesign;
  scenario?: BallScenario;
  playKey?: number;
  decorationPaused?: boolean;
  surfaceOpacity?: number;
}) {
  const pulse = useRef<HTMLSpanElement>(null);
  const previousFeedback = useRef(feedbackKey);
  useEffect(() => {
    const changed = previousFeedback.current !== feedbackKey;
    previousFeedback.current = feedbackKey;
    if (!changed || feedbackKey === undefined || !motionEnabled || !pulse.current) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (reduced.matches) return;
    const animation = pulse.current.animate([
      { opacity: 0 }, { opacity: .18, offset: .35 }, { opacity: 0 },
    ], { duration: 180, easing: 'ease-out' });
    const stop = () => { if (reduced.matches) animation.cancel(); };
    reduced.addEventListener('change', stop);
    return () => { animation.cancel(); reduced.removeEventListener('change', stop); };
  }, [feedbackKey, motionEnabled]);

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
  const showTitle = Boolean(subject && display !== 'count');
  const capsuleReadout = capsule && showTitle;
  const showCountBadge = !capsule && !kind && display !== 'count';
  const ring = display === 'count' ? 0 : Math.max(0, Math.min(1, progress)) * 100;
  const visualScenario = scenario ?? kind ?? 'idle';
  const hasArtwork = Boolean(design?.layout || design?.layers.length || design?.base?.showSurface === false);
  const designTitleTimer = hasArtwork && Boolean(kind) && showTitle;
  const valueLength = String(value).length;
  const layoutStyle = useMemo(() => hasArtwork ? ballLayoutStyle(design, visualScenario, shape, surfaceOpacity) : undefined,
    [design, hasArtwork, visualScenario, shape, surfaceOpacity]);
  const animateDecoration = motionEnabled && !decorationPaused;
  const progressStyle = design?.layout?.progress;
  const progressPaint = progressStyle && { stroke: progressStyle.color, strokeWidth: progressStyle.width };
  const showIcon = !capsuleReadout && (Boolean(kind) || design?.layout?.icon?.visible !== false);
  return <>
    {design && design.layers.length > 0 && <span className="ball-design-backdrop" aria-hidden="true">
      <BallDesignVisual design={design} scenario={visualScenario} animate={animateDecoration} playKey={playKey} />
    </span>}
    <svg className="island-ball-ring" viewBox={`0 0 ${width} 100`} preserveAspectRatio="none" aria-hidden="true">
      {shape === 'circle' ? <>
        <circle cx="50" cy="50" r="48" />
        {ring > 0 && <circle className="island-ball-progress" cx="50" cy="50" r="48" pathLength="100"
          strokeDasharray={`${ring} 100`} transform="rotate(-90 50 50)" style={progressPaint} />}
      </> : <>
        <path d={contour} />
        {ring > 0 && <path className="island-ball-progress" d={contour} pathLength="100" strokeDasharray={`${ring} 100`} style={progressPaint} />}
      </>}
    </svg>
    <BallDecoration key={playKey} appearance={design ? design.legacyAppearance : appearance}
      animate={(standby ?? visualScenario === 'idle') && animateDecoration} />
    <span ref={pulse} className="island-ball-feedback" aria-hidden="true" />
    <span className="island-ball-face" data-has-title={showTitle || undefined} data-has-badge={showCountBadge || undefined}
      data-design-readout={hasArtwork || undefined} data-design-title-timer={designTitleTimer || undefined}
      style={layoutStyle} aria-hidden="true">
      {showIcon && <Icon name={kind === 'focus' ? 'hourglass' : kind === 'deadline' ? 'clock' : 'note'} size={kind ? 12 : 20} />}
      {capsuleReadout && <strong className="island-ball-caption">{subject}</strong>}
      {(!capsuleReadout || kind) && <span className="island-ball-value" data-wide={valueLength > (showCountBadge ? 1 : 4) || undefined}
        data-long-timer={(designTitleTimer && valueLength > 5) || undefined}>{value}</span>}
      {capsuleReadout && !designTitleTimer && <small className="island-ball-capsule-badge">{count > 99 ? '99+' : count}</small>}
      {!capsule && showTitle && <strong className="island-ball-caption"><small>{label || '纸笺'}</small><b>{subject}</b></strong>}
      {display === 'count' && <small className="island-ball-count-label">待办</small>}
    </span>
  </>;
}

type Interaction = { hovering: boolean; interacting: boolean };

export default function FloatingIslandButton({ pendingTaskCount, activity, subject, material, skin, display, generation, appearance,
  design, scenario = 'idle', surfaceOpacity,
  shape = 'circle', feedbackKey, motionEnabled = true, onInteractionChange, onExpand, onQuickActions, onResize, onError }: {
  pendingTaskCount: number;
  activity?: { kind: 'focus' | 'deadline'; title: string; label: string; compactValue: string; progress?: number; urgent?: boolean };
  subject?: string;
  material: SurfaceMaterial;
  skin: FloatingIslandStyle;
  display: FloatingIslandDisplay;
  generation?: number;
  shape?: FloatingIslandShape;
  feedbackKey?: string | number;
  motionEnabled?: boolean;
  appearance?: FloatingBallAppearance;
  design?: BallDesign;
  scenario?: BallScenario;
  surfaceOpacity?: number;
  onInteractionChange?: (state: Interaction) => void;
  onExpand: () => void;
  onQuickActions: () => void;
  onResize: (steps: number) => void;
  onError: (reason: unknown) => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const devicePixel = useBallDevicePixel();
  const interaction = useRef<Interaction>({ hovering: false, interacting: false });
  const [pointerHover, setPointerHover] = useState(false);
  const [keyboardHover, setKeyboardHover] = useState(false);
  const [pressed, setPressed] = useState(false);
  const [dragging, setDragging] = useState(false);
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
    });
  useEffect(() => () => {
    if (interaction.current.hovering || interaction.current.interacting) {
      interaction.current = { hovering: false, interacting: false };
      interactionCallback.current?.(interaction.current);
    }
  }, []);
  const shownActivity = display === 'count' ? undefined : activity;
  const interactionScenario = pressed ? 'pressed' : pointerHover || keyboardHover ? 'hover' : undefined;
  const useInteractionScene = !dragging && interactionScenario && Boolean(design?.states?.[interactionScenario]);
  const visualScenario = useInteractionScene ? interactionScenario : scenario;
  const decorationPaused = dragging || Boolean(interactionScenario && !useInteractionScene);
  const resize = useRef(onResize);
  resize.current = onResize;
  useEffect(() => {
    const element = button.current;
    if (!isDesktop || !element) return;
    let steps = 0;
    let adjustment: ReturnType<typeof setTimeout> | undefined;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || !event.deltaY || drag.isActive()) return;
      event.preventDefault();
      steps = Math.max(-12, Math.min(12, steps - Math.sign(event.deltaY)));
      if (adjustment !== undefined) return;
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

  return <button ref={button} type="button" className="island-floating-ball island-ball-frame" data-testid="floating-island-ball" data-island-motion-part
    style={{ '--ball-device-pixel': devicePixel } as CSSProperties}
    data-shape={shape} data-motion-enabled={motionEnabled || undefined}
    aria-label={['悬笺球', display === 'count' ? undefined : subject, shownActivity?.title,
      !shownActivity || (shape === 'capsule' && subject) ? `未完成 ${pendingTaskCount} 项` : undefined, '展开纸笺面板'].filter(Boolean).join('，')}
    title={display !== 'count' ? subject : undefined}
    aria-haspopup="menu"
    aria-keyshortcuts="Shift+F10 ContextMenu"
    onPointerEnter={event => {
      if (event.pointerType !== 'touch') {
        setInteraction('hovering', true);
        setPointerHover(true);
      }
    }}
    onPointerLeave={() => { setInteraction('hovering', false); setPointerHover(false); }}
    onContextMenu={event => { event.preventDefault(); if (!drag.moved()) onQuickActions(); }}
    onFocus={event => setKeyboardHover(event.currentTarget.matches(':focus-visible'))}
    onBlur={() => { setKeyboardHover(false); setPressed(false); }}
    onKeyDown={event => {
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
      if (event.button === 0 && event.isPrimary) setPressed(true);
      drag.handle.onPointerDown(event);
    }}
    onPointerMove={event => {
      drag.handle.onPointerMove(event);
      if (drag.moved()) setDragging(true);
    }}
    onPointerUp={event => { setPressed(false); drag.handle.onPointerUp(event); }}
    onPointerCancel={event => { setPressed(false); drag.handle.onPointerCancel(event); }}
    onLostPointerCapture={event => { setPressed(false); drag.handle.onLostPointerCapture(event); }}
    onClick={event => {
      if (drag.suppressesClick() && event.detail > 0) return;
      if (!drag.moved()) onExpand();
    }}>
    <span className="island-ball-surface" data-shape={shape} data-surface={material} data-ball-style={skin} data-display={display}
      data-design-surface={design?.base?.showSurface === false ? 'artwork' : undefined}
      data-activity={shownActivity?.kind} data-urgent={shownActivity?.urgent || undefined}>
      <FloatingBallFace kind={shownActivity?.kind} count={pendingTaskCount}
        value={shownActivity ? shownActivity.compactValue : pendingTaskCount > 99 ? '99+' : pendingTaskCount}
        progress={shownActivity?.progress} display={display} subject={subject} label={shownActivity?.label}
        shape={shape} feedbackKey={display === 'count' ? undefined : feedbackKey} motionEnabled={motionEnabled}
        appearance={appearance} design={design} scenario={visualScenario} decorationPaused={decorationPaused}
        surfaceOpacity={surfaceOpacity} />
    </span>
  </button>;
}
