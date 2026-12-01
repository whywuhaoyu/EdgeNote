import { invoke } from '@tauri-apps/api/core';
import type { FloatingBallAppearance, FloatingBallDesign, FloatingIslandDisplay, FloatingIslandShape,
  FloatingIslandStyle, SurfaceMaterial } from './types';

export const ballScenarios = ['idle', 'hover', 'pressed', 'focus', 'deadline'] as const;
export type BallScenario = typeof ballScenarios[number];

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
  states?: Partial<Record<BallScenario, { layerIds?: string[]; tracks?: BallTrack[] }>>;
  legacyAppearance?: FloatingBallAppearance;
}

export type BallDesignPreset = { id: string; design: BallDesign };
export type ActiveBallDesign = { id?: string; design: BallDesign };
export type BallDesignAction =
  | { type: 'saveBallDesign'; id: string; design: BallDesign; finishDraft?: boolean }
  | { type: 'renameBallDesign'; id: string; name: string }
  | { type: 'applyBallDesign'; id?: string; design?: BallDesign }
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
  ],
  states: { idle: { tracks: [
    { layerId: 'ring', property: 'scale', durationMs: 2500, repeat: true, easing: 'ease-in-out',
      keyframes: [{ offset: 0, value: .8 }, { offset: .55, value: 1 }, { offset: 1, value: .8 }] },
  ] } },
};

export function legacyBallDesign(legacy: FloatingBallDesign): BallDesign {
  return { format: 'edgenote.ball-design', version: 1, name: legacy.name, base: { style: legacy.style },
    layers: [], legacyAppearance: legacy.appearance };
}
