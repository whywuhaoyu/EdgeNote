import { useCallback, useEffect, useRef, useState } from 'react';
import type { FloatingIslandShape, Focus } from './types';

const deadlineThreshold = 5 * 60_000;
export const floatingCapsuleDuration = 6_000;

type Approach = { key: string; near: boolean };
export type FloatingInteraction = { hovering: boolean; interacting: boolean };

export function deadlineApproach(key: string, at: number, now: number): Approach {
  return { key, near: at > now && at - now <= deadlineThreshold };
}

export function enteredDeadlineRange(previous: Approach | undefined, next: Approach) {
  return previous?.key === next.key && !previous.near && next.near;
}

export function useFloatingEntryMotion({ generation, enabled, visible, motion, autoShape, baseShape, occurrenceKey, dueAt, now, focus }: {
  generation?: number;
  enabled: boolean;
  visible: boolean;
  motion: boolean;
  autoShape: boolean;
  baseShape: FloatingIslandShape;
  occurrenceKey?: string;
  dueAt?: number;
  now: number;
  focus?: Focus | null;
}) {
  const interaction = useRef<FloatingInteraction>({ hovering: false, interacting: false });
  const previousDeadline = useRef<Approach>();
  const notified = useRef(new Set<string>());
  const previousFocus = useRef<Pick<Focus, 'entryId' | 'status'> | null>();
  const pendingFocus = useRef<string>();
  const activePreview = useRef<{ key: string; expired: boolean }>();
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const [preview, setPreview] = useState(false);
  const [feedbackKey, setFeedbackKey] = useState(0);

  const stopPreview = useCallback(() => {
    clearTimeout(timer.current);
    activePreview.current = undefined;
    setPreview(false);
  }, []);

  const onInteractionChange = useCallback((next: FloatingInteraction) => {
    interaction.current = next;
    if (!next.hovering && !next.interacting && activePreview.current?.expired) stopPreview();
  }, [stopPreview]);

  useEffect(() => {
    previousDeadline.current = undefined;
    notified.current.clear();
    previousFocus.current = undefined;
    pendingFocus.current = undefined;
    stopPreview();
  }, [generation, stopPreview]);

  useEffect(() => () => { clearTimeout(timer.current); }, []);
  useEffect(stopPreview, [baseShape, stopPreview]);
  useEffect(() => {
    if (!visible || !motion || !autoShape || activePreview.current?.key !== occurrenceKey) stopPreview();
  }, [visible, motion, autoShape, occurrenceKey, stopPreview]);

  useEffect(() => {
    if (generation === undefined || !occurrenceKey || dueAt === undefined) {
      previousDeadline.current = undefined;
      return;
    }
    const next = deadlineApproach(occurrenceKey, dueAt, now);
    const becameNear = enteredDeadlineRange(previousDeadline.current, next) && !notified.current.has(next.key);
    previousDeadline.current = next;
    if (next.near) notified.current.add(next.key);
    if (!becameNear || !visible || !motion || interaction.current.interacting) return;
    setFeedbackKey(value => value + 1);
    if (!autoShape) return;
    const current = { key: next.key, expired: false };
    activePreview.current = current;
    setPreview(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (activePreview.current !== current) return;
      current.expired = true;
      if (!interaction.current.hovering && !interaction.current.interacting) stopPreview();
    }, floatingCapsuleDuration);
  }, [generation, occurrenceKey, dueAt, now, visible, motion, autoShape, stopPreview]);

  const focusId = focus?.entryId;
  const focusStatus = focus?.status;
  useEffect(() => {
    if (generation === undefined) return;
    const previous = previousFocus.current;
    previousFocus.current = focusId && focusStatus ? { entryId: focusId, status: focusStatus } : null;
    const started = previous !== undefined && focusStatus === 'running' &&
      (previous?.entryId !== focusId || previous?.status === 'finished');
    if (!enabled || !motion || focusStatus !== 'running') {
      pendingFocus.current = undefined;
      return;
    }
    if (started) pendingFocus.current = focusId;
    if (visible && focusId && pendingFocus.current === focusId) {
      pendingFocus.current = undefined;
      if (!interaction.current.interacting) setFeedbackKey(value => value + 1);
    }
  }, [generation, enabled, focusId, focusStatus, visible, motion]);

  return { preview, feedbackKey, onInteractionChange };
}
