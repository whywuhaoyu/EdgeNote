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
  | { kind: 'image'; x: number; y: number; width: number; height: number; png: string }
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
  version: 1 | 2;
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
export interface BallEffectTuning { count: number; size: number; speed: number }
export interface BallMotionMix {
  effects: BallEffect[];
  defaultEffect?: string;
  states?: Partial<Record<BallScenario, string>>;
  tuning?: Record<string, BallEffectTuning>;
}

// Snapshots from IPC can omit undefined fields or order keys differently.
// Compare the stored values directly so large PNG strings are never re-serialized.
function equalDesignValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left) || Array.isArray(right))
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((value, index) => equalDesignValue(value, right[index]));
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  return Object.keys(a).every(key => equalDesignValue(a[key], b[key])) &&
    Object.keys(b).every(key => b[key] === undefined || Object.hasOwn(a, key));
}

export function sameBallDesign(left: BallDesign, right: BallDesign) {
  return equalDesignValue(left, right);
}

const normalizedBuiltins = new WeakMap<BallDesign, BallDesign>();
const parsingBuiltins = new WeakMap<BallDesign, Promise<BallDesign>>();

export function sameBuiltinArtwork(builtin: BallDesign, saved: BallDesign) {
  const native = normalizedBuiltins.get(builtin);
  return sameBallDesign(builtin, saved) || Boolean(native && sameBallDesign(native, saved));
}

export function normalizeBuiltinArtwork(builtin: BallDesign) {
  let request = parsingBuiltins.get(builtin);
  if (!request) {
    // JSON 小数经两个解析器舍入时可能相差一位，仅与真实解析器的结果精确比对。
    request = validateBallDesign(JSON.stringify(builtin)).then(value => {
      normalizedBuiltins.set(builtin, value);
      return value;
    }).catch(error => { parsingBuiltins.delete(builtin); throw error; });
    parsingBuiltins.set(builtin, request);
  }
  return request;
}

export function builtinIdMatches(builtin: string, saved?: string) {
  return saved === builtin || Boolean(saved?.startsWith(builtin + '-') && /^\d+$/.test(saved.slice(builtin.length + 1)));
}

export function sceneEffect(design: BallDesign | undefined, scenario: BallScenario) {
  const mix = design?.motionMix;
  const id = mix?.states?.[scenario] ?? mix?.defaultEffect;
  return id ? mix?.effects.find(effect => effect.id === id) : undefined;
}

export function changeBallEffect(base: BallDesign, source: BallEffect, scope: BallScenario | 'all', adjustment?: BallEffectTuning | null): BallDesign {
  const { motionMix: previous, ...artwork } = base;
  const { motionMix: _nested, ...design } = source.design;
  const tuning = { ...previous?.tuning };
  if (adjustment === null) delete tuning[source.id];
  else if (adjustment) tuning[source.id] = adjustment;
  const savedTuning = Object.keys(tuning).length ? { tuning } : {};
  if (design.version === 2) artwork.version = 2;
  if (scope === 'all') return { ...artwork, motionMix: { ...savedTuning, defaultEffect: source.id, effects: [{ id: source.id, design }] } };
  let id = source.id;
  let suffix = 1;
  while (previous?.effects.some(item => item.id === id && !sameBuiltinArtwork(source.design, item.design))) {
    id = source.id.slice(0, 59) + '-' + ++suffix;
  }
  const states = { ...previous?.states, [scope]: id };
  const used = new Set([previous?.defaultEffect, ...Object.values(states)]);
  const effects = (previous?.effects ?? []).filter(effect => used.has(effect.id) && effect.id !== id);
  effects.push({ id, design });
  return { ...artwork, motionMix: { ...savedTuning, defaultEffect: previous?.defaultEffect, states, effects } };
}

export function clearBallEffects(base: BallDesign, originals: readonly BallDesign[] = []): BallDesign {
  const { motionMix, ...artwork } = base;
  if (!motionMix) return base;
  if (artwork.version !== 2 || artwork.layers.some(layer => layer.geometry.kind === 'image')) return artwork;
  const previousVersion = { ...artwork, version: 1 as const };
  // A v2 plugin may have lifted a saved v1 face to v2 just for the mix.
  return originals.find(original => sameBallDesign(original, artwork)) ??
    originals.find(original => sameBallDesign(original, previousVersion)) ?? artwork;
}

export function clearBallStateEffect(base: BallDesign, scene: BallScenario, originals: readonly BallDesign[] = []): BallDesign {
  const { motionMix, ...artwork } = base;
  if (!motionMix?.states?.[scene]) return base;
  const { [scene]: _removed, ...states } = motionMix.states;
  const remaining = Object.values(states);
  if (!motionMix.defaultEffect && !remaining.length) return clearBallEffects(base, originals);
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
  | { type: 'saveBallDesign'; id: string; design: BallDesign; finishDraft?: boolean; activate?: boolean; createOnly?: boolean }
  | { type: 'renameBallDesign'; id: string; name: string }
  | { type: 'applyBallDesign'; id?: string; design?: BallDesign; motionOnly?: boolean }
  | { type: 'applyBuiltinBallDesign'; shape: FloatingIslandShape; style: FloatingIslandStyle }
  | { type: 'restoreDefaultBallDesign' }
  | { type: 'deleteBallDesign'; id: string };

export const validateBallDesign = (json: string) => invoke<BallDesign>('validate_ball_design', { json });
export const importBallDesign = () => invoke<BallDesign | null>('import_ball_design');
export const exportBallDesign = (design: BallDesign) => invoke<string | null>('export_ball_design', { design });

// 外部文件生成新球面时仅取静态外观。旧资料及用户保存的原件保留完整轨道。
export function staticBallSurface(source: BallDesign): BallDesign {
  let design = source;
  for (const scene of ballScenarios) {
    const state = source.states?.[scene];
    if (state?.tracks?.length) {
      const { tracks: _tracks, ...still } = state;
      design = { ...design, states: { ...design.states, [scene]: still } };
    }
  }
  if (source.legacyAppearance && source.legacyAppearance.motion !== 'none')
    design = { ...design, legacyAppearance: { ...source.legacyAppearance, motion: 'none' } };
  return design;
}

export async function importedBallSurface(source: BallDesign): Promise<BallDesign> {
  if (source.motionMix) {
    const { ballEffectCatalog } = await import('./ball-effects');
    for (const entry of source.motionMix.effects) {
      const builtin = ballEffectCatalog.find(item => builtinIdMatches(item.id, entry.id));
      if (!builtin || (!sameBuiltinArtwork(builtin.design, entry.design) &&
          !sameBallDesign(await normalizeBuiltinArtwork(builtin.design), entry.design)))
        throw new Error('这份搭配含有自定义球内动效。请移除 motionMix 后导入球面，再从「球内动效」选择内置款式。');
    }
  }
  return staticBallSurface(source);
}

export const ballDesignExample: BallDesign = {
  format: 'edgenote.ball-design',
  version: 1,
  name: '青瓷水线',
  base: { shape: 'circle', style: 'paper', material: 'frosted' },
  layers: [
    { id: 'waterline', geometry: { kind: 'path', commands: [
      { op: 'M', x: 13, y: 70 },
      { op: 'C', x1: 27, y1: 89, x2: 70, y2: 92, x: 85, y: 73 },
    ] }, stroke: { color: '#6B9C90', width: 1.4 }, opacity: .58 },
    { id: 'wake', geometry: { kind: 'path', commands: [
      { op: 'M', x: 17, y: 75 },
      { op: 'C', x1: 36, y1: 98, x2: 71, y2: 97, x: 84, y: 77 },
    ] }, stroke: { color: '#4D877A', width: 2 } },
    { id: 'arrival', geometry: { kind: 'path', commands: [
      { op: 'M', x: 30, y: 86 },
      { op: 'Q', x1: 50, y1: 95, x: 70, y: 86 },
    ] }, stroke: { color: '#A96847', width: 2.6 } },
  ],
  states: {
    idle: { layerIds: ['waterline', 'wake'] },
    empty: { layerIds: ['waterline', 'wake'], content: 'icon', icon: 'spark' },
    upcoming: { layerIds: ['waterline', 'wake'], content: 'title', icon: 'calendar' },
    focus: { layerIds: ['waterline'], content: 'timer' },
    deadline: { layerIds: ['waterline', 'wake', 'arrival'], content: 'timer', icon: 'clock' },
    due: { layerIds: ['arrival'], content: 'status', icon: 'alarm' },
    overdue: { layerIds: ['arrival'], content: 'status', icon: 'alert' },
  },
};

export function legacyBallDesign(legacy: FloatingBallDesign): BallDesign {
  return { format: 'edgenote.ball-design', version: 1, name: legacy.name, base: { style: legacy.style },
    layers: [], legacyAppearance: legacy.appearance };
}
