import { invoke } from '@tauri-apps/api/core';
import type { FloatingBallAppearance, FloatingBallDesign, FloatingBallEmptyMode, FloatingIslandDisplay, FloatingIslandShape,
  FloatingIslandStyle, SurfaceMaterial } from './types';

export const ballScenarios = ['idle', 'empty', 'upcoming', 'hover', 'pressed', 'focus', 'deadline', 'due', 'overdue'] as const;
export type BallScenario = typeof ballScenarios[number];
export type BallDeadlineScenario = 'deadline' | 'due' | 'overdue';
export type BallSceneContent = 'auto' | 'icon' | 'count' | 'title' | 'timer' | 'status';
export type BallSceneIcon = 'auto' | 'none' | 'note' | 'clock' | 'hourglass' | 'alarm' | 'calendar' | 'check' | 'spark' | 'alert' | 'bell';

export const ballDeadlineThreshold = 5 * 60_000;
export const ballDueFeedbackMs = 6_000;

export function ballTimerLabel(seconds: number) {
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

export function ballDeadlineScenario(at: number | undefined, now: number, overdue: boolean): BallDeadlineScenario | undefined {
  if (at === undefined) return overdue ? 'overdue' : undefined;
  const remaining = at - now;
  if (remaining > 0) return remaining <= ballDeadlineThreshold ? 'deadline' : undefined;
  return remaining > -ballDueFeedbackMs ? 'due' : 'overdue';
}

export type BallPathCommand =
  | { op: 'M' | 'L'; x: number; y: number }
  | { op: 'Q'; x1: number; y1: number; x: number; y: number }
  | { op: 'C'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  | { op: 'Z' };

type BallGeometry =
  | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number }
  | { kind: 'rect'; x: number; y: number; width: number; height: number; radius?: number }
  | { kind: 'path'; commands: BallPathCommand[] };
type ColorStop = { offset: number; color: string };
type BallPaint =
  | { type: 'solid'; color: string }
  | { type: 'linearGradient'; angle: number; stops: ColorStop[] }
  | { type: 'radialGradient'; stops: ColorStop[] };
export interface BallLayer {
  id: string;
  geometry: BallGeometry;
  paint?: BallPaint;
  stroke?: { color: string; width: number };
  glow?: { color: string; blur: number };
  opacity?: number;
}

type TrackOptions = {
  layerId: string;
  durationMs: number;
  repeat?: boolean;
  easing?: 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out';
};
export type BallTrack = TrackOptions & (
  | { property: 'opacity' | 'scale' | 'rotate' | 'translateX' | 'translateY'; keyframes: { offset: number; value: number }[] }
  | { property: 'color'; keyframes: { offset: number; value: string }[] }
);

type Slot = { x: number; y: number; scale: number; color?: string };
export interface BallDesign {
  format: 'edgenote.ball-design';
  version: 1;
  name: string;
  base?: {
    shape?: FloatingIslandShape;
    size?: number;
    material?: SurfaceMaterial;
    opacity?: number;
    display?: FloatingIslandDisplay;
    emptyMode?: FloatingBallEmptyMode;
    style?: FloatingIslandStyle;
    autoShape?: boolean;
    showSurface?: boolean;
  };
  layout?: {
    readout?: Slot;
    icon?: Slot & { visible?: boolean };
    badge?: Slot & { background?: string };
    progress?: { color?: string; width?: number };
  };
  layers: BallLayer[];
  states?: Partial<Record<BallScenario, { layerIds?: string[]; tracks?: BallTrack[];
    content?: BallSceneContent; icon?: BallSceneIcon }>>;
  legacyAppearance?: FloatingBallAppearance;
  motionMix?: BallMotionMix;
}

export type BallEffect = { id: string; design: BallDesign };
export interface BallMotionMix {
  effects: BallEffect[];
  defaultEffect?: string;
  states?: Partial<Record<BallScenario, string>>;
}

export function sameBallDesign(left: BallDesign, right: BallDesign) {
  const sorted = (_key: string, value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : value;
  return left === right || JSON.stringify(left, sorted) === JSON.stringify(right, sorted);
}

export function sceneEffect(design: BallDesign | undefined, scenario: BallScenario) {
  const mix = design?.motionMix;
  const id = mix?.states?.[scenario] ?? mix?.defaultEffect;
  return id ? mix?.effects.find(effect => effect.id === id) : undefined;
}

export function changeBallEffect(base: BallDesign, source: BallEffect, scope: BallScenario | 'all'): BallDesign {
  const { motionMix: previous, ...artwork } = base;
  const { motionMix: _nested, ...design } = source.design;
  if (scope === 'all') return { ...artwork, motionMix: { defaultEffect: source.id, effects: [{ id: source.id, design }] } };
  let id = source.id;
  let suffix = 1;
  while (previous?.effects.some(item => item.id === id && !sameBallDesign(item.design, design))) {
    id = source.id.slice(0, 59) + '-' + ++suffix;
  }
  const states = { ...previous?.states, [scope]: id };
  const used = new Set([previous?.defaultEffect, ...Object.values(states)]);
  const effects = (previous?.effects ?? []).filter(effect => used.has(effect.id) && effect.id !== id);
  effects.push({ id, design });
  return { ...artwork, motionMix: { defaultEffect: previous?.defaultEffect, states, effects } };
}

export function clearBallStateEffect(base: BallDesign, scene: BallScenario): BallDesign {
  const { motionMix, ...artwork } = base;
  if (!motionMix?.states?.[scene]) return base;
  const { [scene]: _removed, ...states } = motionMix.states;
  const remaining = Object.values(states);
  if (!motionMix.defaultEffect && !remaining.length) return artwork;
  const used = new Set([motionMix.defaultEffect, ...remaining]);
  const { states: _previous, ...rest } = motionMix;
  return { ...artwork, motionMix: { ...rest, ...(remaining.length ? { states } : {}),
    effects: motionMix.effects.filter(effect => used.has(effect.id)) } };
}

export function ballScene(design: BallDesign | undefined, scenario: BallScenario) {
  const states = design?.states;
  return states?.[scenario] ?? (scenario === 'empty' || scenario === 'upcoming' || scenario === 'due' || scenario === 'overdue'
    ? states?.idle : undefined);
}

export function resolveBallInteraction(design: BallDesign | undefined, scenario: BallScenario, interaction?: 'hover' | 'pressed') {
  // A decorative plugin may react to the pointer even when the original face keeps its focus timer or title.
  const baseDue = scenario === 'due' && Boolean(design?.states?.due);
  const baseInteraction = interaction && !baseDue && design?.states?.[interaction] ? interaction : undefined;
  const ordinaryEffect = sceneEffect(design, scenario);
  const effectDue = scenario === 'due' && Boolean(ordinaryEffect && (ordinaryEffect.design.states?.due || baseDue));
  const candidate = interaction && !effectDue ? sceneEffect(design, interaction) : undefined;
  const pointerEffect = interaction && candidate?.design.states?.[interaction] ? candidate : undefined;
  const effect = pointerEffect ?? (baseInteraction && !effectDue ? undefined : ordinaryEffect);
  return {
    scenario: baseInteraction ?? scenario,
    effectScenario: pointerEffect && interaction ? interaction : scenario,
    effect,
    pauseDecoration: Boolean(interaction && (effect ? !pointerEffect && !effectDue : !baseInteraction && !baseDue)),
  };
}

export type BallDesignPreset = { id: string; design: BallDesign };
export type ActiveBallDesign = { id?: string; design: BallDesign };
export type BallDesignAction =
  | { type: 'saveBallDesign'; id: string; design: BallDesign; finishDraft?: boolean; activate?: boolean }
  | { type: 'renameBallDesign'; id: string; name: string }
  | { type: 'applyBallDesign'; id?: string; design?: BallDesign; motionOnly?: boolean }
  | { type: 'applyBuiltinBallDesign'; shape: FloatingIslandShape; style: FloatingIslandStyle }
  | { type: 'restoreDefaultBallDesign' }
  | { type: 'deleteBallDesign'; id: string };

export const validateBallDesign = (json: string) => invoke<BallDesign>('validate_ball_design', { json });
export const importBallDesign = () => invoke<BallDesign | null>('import_ball_design');
export const exportBallDesign = (design: BallDesign) => invoke<string | null>('export_ball_design', { design });

export const ballDesignExample: BallDesign = {
  format: 'edgenote.ball-design',
  version: 1,
  name: '青瓷涟漪',
  layers: [
    { id: 'ring', geometry: { kind: 'ellipse', cx: 50, cy: 50, rx: 41, ry: 41 },
      stroke: { color: '#359686', width: 3 } },
    { id: 'arrival', geometry: { kind: 'ellipse', cx: 50, cy: 50, rx: 44, ry: 44 },
      stroke: { color: '#B95E36', width: 3 } },
  ],
  states: {
    idle: { layerIds: ['ring'], tracks: [
      { layerId: 'ring', property: 'scale', durationMs: 2500, repeat: true, easing: 'ease-in-out',
        keyframes: [{ offset: 0, value: .8 }, { offset: .55, value: 1 }, { offset: 1, value: .8 }] },
    ] },
    empty: { layerIds: ['ring'], content: 'icon', icon: 'spark' },
    upcoming: { layerIds: ['ring'], content: 'title', icon: 'calendar' },
    deadline: { layerIds: ['ring'], content: 'timer', icon: 'clock', tracks: [
      { layerId: 'ring', property: 'opacity', durationMs: 1900, repeat: true,
        keyframes: [{ offset: 0, value: .45 }, { offset: .5, value: 1 }, { offset: 1, value: .45 }] },
    ] },
    due: { layerIds: ['arrival'], content: 'status', icon: 'alarm', tracks: [
      { layerId: 'arrival', property: 'opacity', durationMs: 1200,
        keyframes: [{ offset: 0, value: .3 }, { offset: .4, value: 1 }, { offset: 1, value: .8 }] },
    ] },
    overdue: { layerIds: ['arrival'], content: 'status', icon: 'alert' },
  },
};

export function legacyBallDesign(legacy: FloatingBallDesign): BallDesign {
  return { format: 'edgenote.ball-design', version: 1, name: legacy.name, base: { style: legacy.style },
    layers: [], legacyAppearance: legacy.appearance };
}
