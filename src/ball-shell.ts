import { invoke } from '@tauri-apps/api/core';
import type { BallScenario } from './ball-design';
import { generateWithVariation, type AiRequest } from './ai-client';
import type { Settings } from './types';
import presets from './ball-shell-presets.json';
import retiredPresets from './ball-shell-retired.json';

export interface BallShellFrame {
  at: number; scale?: number; lift?: number; turn?: number;
  shift?: number; scaleX?: number; scaleY?: number; easing?: 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out';
}
export interface BallShellOrnamentFrame { at: number; angle: number; opacity?: number; turn?: number }
export interface BallShellOrnament {
  kind: 'comet' | 'plane' | 'envelope' | 'firefly' | 'lantern' | 'key' | 'gear' | 'spark' | 'cutout';
  color: string;
  size: number;
  parts?: { points: [number, number][]; color?: string }[];
  frames: BallShellOrnamentFrame[];
}
export interface BallShellLayerFrame {
  at: number;
  x?: number;
  y?: number;
  scaleX?: number;
  scaleY?: number;
  turn?: number;
  opacity?: number;
  reveal?: number;
  easing?: BallShellFrame['easing'];
}
export interface BallShellLayer {
  kind: 'ribbon' | 'contour' | 'facet' | 'wash';
  points: [number, number][];
  color: string;
  highlight?: string;
  width?: number;
  frames: BallShellLayerFrame[];
}
export interface BallShellSplit {
  axis: 'diagonal' | 'horizontal' | 'vertical';
  frames: { at: number; gap?: number; slide?: number; fold?: number }[];
}
export interface BallShellScene {
  durationMs: number;
  releaseMs?: number;
  frames: BallShellFrame[];
  ornaments?: BallShellOrnament[];
  layers?: BallShellLayer[];
  split?: BallShellSplit;
}
export interface BallShellMotion {
  format: 'edgenote.ball-shell-motion';
  version: 1 | 2 | 3;
  name: string;
  states: Partial<Record<BallScenario, BallShellScene>>;
}
export interface BallShellPlugin { id: string; motion: BallShellMotion }
export type BallShellAction =
  | { type: 'applyBallShell'; id?: string; motion?: BallShellMotion }
  | { type: 'deleteBallShell'; id: string };

export const builtinShells = presets as BallShellPlugin[];
const retiredShells = retiredPresets as BallShellPlugin[];

export function listedBuiltinShells(settings: Settings) {
  return [
    ...builtinShells.filter(plugin => !settings.hiddenBallShells?.includes(plugin.id)),
    ...retiredShells.filter(plugin => plugin.id === settings.activeBallShell),
  ];
}

export function activeBallShell(settings: Settings) {
  return builtinShells.find(plugin => plugin.id === settings.activeBallShell)?.motion ??
    retiredShells.find(plugin => plugin.id === settings.activeBallShell)?.motion ??
    settings.ballShellPlugins?.find(plugin => plugin.id === settings.activeBallShell)?.motion;
}

export const generateBallShell = (request: AiRequest) => generateWithVariation<BallShellMotion>('generate_ball_shell', request);
export const importBallShell = () => invoke<BallShellMotion | null>('import_ball_shell');
export const exportBallShell = (motion: BallShellMotion) => invoke<string | null>('export_ball_shell', { motion });
