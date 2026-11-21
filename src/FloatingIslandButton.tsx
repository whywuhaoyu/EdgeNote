import { useEffect, useRef } from 'react';
import type { PointerEvent } from 'react';
import { dragFloatingIsland, isDesktop } from './api';
import { Icon } from './icons';
import type { FloatingIslandDisplay, FloatingIslandShape, FloatingIslandStyle, SurfaceMaterial } from './types';

export function FloatingBallFace({ value, count, kind, progress = 0, subject, label, display = 'smart',
  shape = 'circle', feedbackKey, motionEnabled = true }: {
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
  return <>
    <svg className="island-ball-ring" viewBox={`0 0 ${width} 100`} preserveAspectRatio="none" aria-hidden="true">
      {shape === 'circle' ? <>
        <circle cx="50" cy="50" r="48" />
        {ring > 0 && <circle className="island-ball-progress" cx="50" cy="50" r="48" pathLength="100"
          strokeDasharray={`${ring} 100`} transform="rotate(-90 50 50)" />}
      </> : <>
        <path d={contour} />
        {ring > 0 && <path className="island-ball-progress" d={contour} pathLength="100" strokeDasharray={`${ring} 100`} />}
      </>}
    </svg>
    <span ref={pulse} className="island-ball-feedback" aria-hidden="true" />
    <span className="island-ball-face" data-has-title={showTitle || undefined} data-has-badge={showCountBadge || undefined} aria-hidden="true">
      {!capsuleReadout && <Icon name={kind === 'focus' ? 'hourglass' : kind === 'deadline' ? 'clock' : 'note'} size={kind ? 12 : 20} />}
      {capsuleReadout && <strong className="island-ball-caption">{subject}</strong>}
      {(!capsuleReadout || kind) && <span data-wide={String(value).length > (showCountBadge ? 1 : 4) || undefined}>{value}</span>}
      {capsuleReadout && <small className="island-ball-capsule-badge">{count > 99 ? '99+' : count}</small>}
      {!capsule && showTitle && <strong className="island-ball-caption"><small>{label || '纸笺'}</small><b>{subject}</b></strong>}
      {display === 'count' && <small className="island-ball-count-label">待办</small>}
    </span>
  </>;
}

type Offset = { x: number; y: number; commit: boolean };
type Gesture = {
  pointer: number;
  screenX: number;
  screenY: number;
  moved: boolean;
  ended: boolean;
  sending: boolean;
  pending?: Offset;
};
type Interaction = { hovering: boolean; interacting: boolean };

export default function FloatingIslandButton({ count, activity, subject, material, skin, display, generation,
  shape = 'circle', feedbackKey, motionEnabled = true, onInteractionChange, onExpand, onQuickActions, onResize, onError }: {
  count: number;
  activity?: { kind: 'focus' | 'deadline'; title: string; label: string; compactValue: string; progress?: number; urgent?: boolean };
  subject?: string;
  material: SurfaceMaterial;
  skin: FloatingIslandStyle;
  display: FloatingIslandDisplay;
  generation?: number;
  shape?: FloatingIslandShape;
  feedbackKey?: string | number;
  motionEnabled?: boolean;
  onInteractionChange?: (state: Interaction) => void;
  onExpand: () => void;
  onQuickActions: () => void;
  onResize: (steps: number) => void;
  onError: (reason: unknown) => void;
}) {
  const gesture = useRef<Gesture>();
  const button = useRef<HTMLButtonElement>(null);
  const suppressClick = useRef(false);
  const interaction = useRef<Interaction>({ hovering: false, interacting: false });
  const interactionCallback = useRef(onInteractionChange);
  interactionCallback.current = onInteractionChange;
  const setInteraction = (field: keyof Interaction, value: boolean) => {
    const previous = interaction.current;
    if (previous[field] === value) return;
    interaction.current = { ...previous, [field]: value };
    interactionCallback.current?.(interaction.current);
  };
  useEffect(() => () => {
    gesture.current = undefined;
    if (interaction.current.hovering || interaction.current.interacting) {
      interaction.current = { hovering: false, interacting: false };
      interactionCallback.current?.(interaction.current);
    }
  }, []);
  const shownActivity = display === 'count' ? undefined : activity;
  const resize = useRef(onResize);
  resize.current = onResize;
  useEffect(() => {
    const element = button.current;
    if (!isDesktop || !element) return;
    let steps = 0;
    let adjustment: ReturnType<typeof setTimeout> | undefined;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || !event.deltaY || gesture.current) return;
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

  const sendOffset = async (active: Gesture, offset: Offset) => {
    active.pending = offset;
    if (active.sending) return;
    active.sending = true;
    try {
      while (gesture.current === active && active.pending) {
        const next = active.pending;
        active.pending = undefined;
        await dragFloatingIsland(next.x, next.y, next.commit, generation);
      }
    } catch (reason) {
      onError(reason);
    } finally {
      active.sending = false;
      if (gesture.current === active && active.ended) {
        gesture.current = undefined;
        setInteraction('interacting', false);
      }
    }
  };

  const end = (event: PointerEvent, cancelled = false) => {
    const active = gesture.current;
    if (!active || active.pointer !== event.pointerId || active.ended) return;
    active.ended = true;
    if (active.moved) {
      void sendOffset(active, {
        x: cancelled ? 0 : event.screenX - active.screenX,
        y: cancelled ? 0 : event.screenY - active.screenY,
        commit: true,
      });
    } else {
      gesture.current = undefined;
      setInteraction('interacting', false);
    }
  };

  return <button ref={button} type="button" className="island-floating-ball island-ball-frame" data-testid="floating-island-ball" data-island-motion-part
    data-shape={shape} data-motion-enabled={motionEnabled || undefined}
    aria-label={['悬浮球', display === 'count' ? undefined : subject, shownActivity?.title,
      !shownActivity || (shape === 'capsule' && subject) ? `未完成 ${count} 项` : undefined, '展开快捷面板'].filter(Boolean).join('，')}
    title={shape === 'capsule' && display !== 'count' ? subject : undefined}
    aria-haspopup="menu"
    aria-keyshortcuts="Shift+F10 ContextMenu"
    onPointerEnter={event => { if (event.pointerType !== 'touch') setInteraction('hovering', true); }}
    onPointerLeave={() => setInteraction('hovering', false)}
    onContextMenu={event => { event.preventDefault(); if (!gesture.current?.moved) onQuickActions(); }}
    onKeyDown={event => {
      if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
        event.preventDefault();
        onQuickActions();
      } else if (event.key === '+' || event.key === '-') {
        event.preventDefault();
        onResize(event.key === '+' ? 1 : -1);
      }
    }}
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary || gesture.current || !isDesktop || generation === undefined) return;
      suppressClick.current = false;
      gesture.current = { pointer: event.pointerId, screenX: event.screenX, screenY: event.screenY, moved: false, ended: false, sending: false };
      setInteraction('interacting', true);
      event.currentTarget.setPointerCapture(event.pointerId);
    }} onPointerMove={event => {
      const active = gesture.current;
      if (!active || active.pointer !== event.pointerId || active.ended) return;
      const x = event.screenX - active.screenX;
      const y = event.screenY - active.screenY;
      if (!active.moved && Math.hypot(x, y) < 5) return;
      active.moved = true;
      suppressClick.current = true;
      void sendOffset(active, { x, y, commit: false });
    }} onPointerUp={event => end(event)} onPointerCancel={event => end(event, true)} onLostPointerCapture={event => end(event, true)}
    onClick={event => {
      if (suppressClick.current && event.detail > 0) return;
      if (!gesture.current?.moved) onExpand();
    }}>
    <span className="island-ball-surface" data-shape={shape} data-surface={material} data-ball-style={skin} data-display={display} data-activity={shownActivity?.kind} data-urgent={shownActivity?.urgent || undefined}>
      <FloatingBallFace kind={shownActivity?.kind} count={count} value={shownActivity ? shownActivity.compactValue : count > 99 ? '99+' : count}
        progress={shownActivity?.progress} display={display} subject={subject} label={shownActivity?.label}
        shape={shape} feedbackKey={display === 'count' ? undefined : feedbackKey} motionEnabled={motionEnabled} />
    </span>
  </button>;
}
