import { useEffect, useRef } from 'react';
import type { CSSProperties, PointerEvent } from 'react';
import { dragFloatingIsland, isDesktop } from './api';
import { Icon } from './icons';
import type { FloatingIslandStyle } from './types';

export function FloatingBallFace({ value, kind }: { value: string | number; kind?: 'focus' | 'deadline' }) {
  return <span className="island-ball-face" aria-hidden="true">
    <Icon name={kind === 'focus' ? 'hourglass' : kind === 'deadline' ? 'clock' : 'note'} size={kind ? 12 : 20} />
    <span data-wide={String(value).length > 4 || undefined}>{value}</span>
  </span>;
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

export default function FloatingIslandButton({ count, activity, subject, skin, hoverDelay, generation, onExpand, onQuickActions, onResize, onError }: {
  count: number;
  activity?: { kind: 'focus' | 'deadline'; title: string; compactValue: string; progress?: number; urgent?: boolean };
  subject?: string;
  skin: FloatingIslandStyle;
  hoverDelay?: number;
  generation?: number;
  onExpand: (activate: boolean) => void;
  onQuickActions: () => void;
  onResize: (steps: number) => void;
  onError: (reason: unknown) => void;
}) {
  const gesture = useRef<Gesture>();
  const button = useRef<HTMLButtonElement>(null);
  const suppressClick = useRef(false);
  const hover = useRef<ReturnType<typeof setTimeout>>();
  const suppressHoverUntil = useRef(0);
  const resize = useRef(onResize);
  resize.current = onResize;
  const clearHover = () => { clearTimeout(hover.current); hover.current = undefined; };
  useEffect(() => clearHover, [hoverDelay]);
  useEffect(() => {
    const element = button.current;
    if (!isDesktop || !element) return;
    let steps = 0;
    let adjustment: ReturnType<typeof setTimeout> | undefined;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || !event.deltaY || gesture.current) return;
      event.preventDefault();
      clearHover();
      suppressHoverUntil.current = performance.now() + 450;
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

  const hoverCenter = (event: PointerEvent<HTMLButtonElement>) => {
    if (hoverDelay === undefined || event.pointerType !== 'mouse' || event.buttons || gesture.current || performance.now() < suppressHoverUntil.current) return;
    const {left, top, width, height} = event.currentTarget.getBoundingClientRect();
    // 圆边留给慢速抓取，鼠标在球心停留才展开。
    if (Math.hypot(event.clientX - left - width / 2, event.clientY - top - height / 2) > width / 3) {
      clearHover();
      return;
    }
    if (!hover.current) hover.current = setTimeout(() => { hover.current = undefined; if (!gesture.current) onExpand(false); }, hoverDelay);
  };

  const sendOffset = async (active: Gesture, offset: Offset) => {
    active.pending = offset;
    if (active.sending) return;
    active.sending = true;
    try {
      while (active.pending) {
        const next = active.pending;
        active.pending = undefined;
        await dragFloatingIsland(next.x, next.y, next.commit, generation);
      }
    } catch (reason) {
      onError(reason);
    } finally {
      active.sending = false;
      if (active.ended) gesture.current = undefined;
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
    }
  };

  return <button ref={button} type="button" className="island-floating-ball" data-testid="floating-island-ball" data-island-motion-part
    aria-label={['悬浮球', subject, activity?.title ?? `未完成 ${count} 项`, '展开事务岛'].filter(Boolean).join('，')}
    aria-keyshortcuts="Shift+F10 ContextMenu"
    style={{ '--ball-progress': `${Math.max(0, Math.min(1, activity?.progress ?? 0)) * 360}deg` } as CSSProperties}
    onPointerEnter={hoverCenter} onPointerLeave={clearHover}
    onContextMenu={event => { event.preventDefault(); clearHover(); if (!gesture.current?.moved) onQuickActions(); }}
    onKeyDown={event => {
      if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
        event.preventDefault();
        clearHover();
        onQuickActions();
      } else if (event.key === '+' || event.key === '-') {
        event.preventDefault();
        clearHover();
        onResize(event.key === '+' ? 1 : -1);
      }
    }}
    onPointerDown={event => {
      clearHover();
      if (event.button !== 0 || !event.isPrimary || gesture.current || !isDesktop || generation === undefined) return;
      suppressClick.current = false;
      gesture.current = { pointer: event.pointerId, screenX: event.screenX, screenY: event.screenY, moved: false, ended: false, sending: false };
      event.currentTarget.setPointerCapture(event.pointerId);
    }} onPointerMove={event => {
      const active = gesture.current;
      if (!active) { hoverCenter(event); return; }
      if (active.pointer !== event.pointerId || active.ended) return;
      const x = event.screenX - active.screenX;
      const y = event.screenY - active.screenY;
      if (!active.moved && Math.hypot(x, y) < 5) return;
      active.moved = true;
      suppressClick.current = true;
      void sendOffset(active, { x, y, commit: false });
    }} onPointerUp={event => end(event)} onPointerCancel={event => end(event, true)} onLostPointerCapture={event => end(event, true)}
    onClick={event => {
      if (suppressClick.current && event.detail > 0) return;
      if (!gesture.current?.moved) onExpand(true);
    }}>
    <span className="island-ball-surface" data-ball-style={skin} data-activity={activity?.kind} data-urgent={activity?.urgent || undefined}>
      <FloatingBallFace kind={activity?.kind} value={activity ? activity.compactValue : count > 99 ? '99+' : count} />
    </span>
  </button>;
}
