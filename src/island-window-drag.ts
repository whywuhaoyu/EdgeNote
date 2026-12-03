import { useEffect, useRef } from 'react';
import type { PointerEvent } from 'react';

export type NativeDragPointer = 'start' | 'move' | 'cancel';
type Offset = { x: number; y: number; commit: boolean; nativePointer?: NativeDragPointer };
type Gesture = {
  target: HTMLElement;
  pointer: number;
  screenX: number;
  screenY: number;
  moved: boolean;
  ended: boolean;
  sending: boolean;
  trackMouse: boolean;
  pending?: Offset;
};

export function useIslandWindowDrag(enabled: boolean, move: (x: number, y: number, commit: boolean, nativePointer?: NativeDragPointer) => Promise<void>,
  onError: (reason: unknown) => void, onActivity?: (active: boolean) => void, onDrop?: () => void) {
  const gesture = useRef<Gesture>();
  const suppressClick = useRef(false);
  useEffect(() => () => { gesture.current = undefined; }, []);

  const clear = () => {
    gesture.current = undefined;
    onActivity?.(false);
  };
  const sendOffset = async (active: Gesture, offset: Offset) => {
    active.pending = offset;
    if (active.sending) return;
    active.sending = true;
    try {
      while (gesture.current === active && active.pending) {
        const next = active.pending;
        active.pending = undefined;
        try {
          await move(next.x, next.y, next.commit, next.nativePointer);
        } catch (reason) {
          if (gesture.current === active) onError(reason);
          // 预览失败时仍需处理已排队的松手或取消。
          continue;
        }
        if (gesture.current === active && next.commit && next.nativePointer !== 'cancel') onDrop?.();
      }
    } finally {
      active.sending = false;
      if (gesture.current === active && active.ended) clear();
    }
  };

  const finish = (active: Gesture, x: number, y: number, cancelled = false) => {
    if (active.ended) return;
    active.ended = true;
    if (active.moved) void sendOffset(active, { x, y, commit: true, nativePointer: cancelled ? 'cancel' : active.trackMouse ? 'move' : undefined });
    else clear();
  };
  const end = (event: PointerEvent, cancelled = false) => {
    const active = gesture.current;
    if (active?.pointer !== event.pointerId) return;
    finish(active, cancelled ? 0 : event.screenX - active.screenX, cancelled ? 0 : event.screenY - active.screenY, cancelled);
  };
  return {
    isActive: () => Boolean(gesture.current),
    suppressesClick: () => suppressClick.current,
    moved: () => Boolean(gesture.current?.moved),
    release: () => {
      const active = gesture.current;
      if (!active) return;
      clear();
      if (active.target.hasPointerCapture(active.pointer)) active.target.releasePointerCapture(active.pointer);
    },
    cancel: () => {
      const active = gesture.current;
      if (!active || active.ended) return false;
      suppressClick.current = true;
      finish(active, 0, 0, true);
      if (active.target.hasPointerCapture(active.pointer)) active.target.releasePointerCapture(active.pointer);
      return true;
    },
    handle: {
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        if (event.button !== 0 || !event.isPrimary || gesture.current || !enabled) return;
        suppressClick.current = false;
        const active: Gesture = { target: event.currentTarget, pointer: event.pointerId, screenX: event.screenX,
          screenY: event.screenY, moved: false, ended: false, sending: false, trackMouse: event.pointerType === 'mouse' && event.isTrusted };
        gesture.current = active;
        onActivity?.(true);
        event.currentTarget.setPointerCapture(event.pointerId);
        if (active.trackMouse) void sendOffset(active, { x: 0, y: 0, commit: false, nativePointer: 'start' });
      },
      onPointerMove: (event: PointerEvent) => {
        const active = gesture.current;
        if (!active || active.pointer !== event.pointerId || active.ended) return;
        const x = event.screenX - active.screenX;
        const y = event.screenY - active.screenY;
        if (!active.moved && Math.hypot(x, y) < 5) return;
        active.moved = true;
        suppressClick.current = true;
        void sendOffset(active, { x, y, commit: false, nativePointer: active.trackMouse ? 'move' : undefined });
      },
      onPointerUp: (event: PointerEvent) => end(event),
      onPointerCancel: (event: PointerEvent) => end(event, true),
      onLostPointerCapture: (event: PointerEvent) => end(event, true),
    },
  };
}
