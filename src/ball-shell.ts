import { invoke } from '@tauri-apps/api/core';
import type { BallScenario } from './ball-design';
import { generateWithVariation, type AiRequest } from './ai-client';
import type { Settings } from './types';
import presets from './ball-shell-presets.json';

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
export interface BallShellScene { durationMs: number; frames: BallShellFrame[]; ornaments?: BallShellOrnament[] }
export interface BallShellMotion {
  format: 'edgenote.ball-shell-motion';
  version: 1 | 2;
  name: string;
  states: Partial<Record<BallScenario, BallShellScene>>;
}
export interface BallShellPlugin { id: string; motion: BallShellMotion }
export type BallShellAction =
  | { type: 'applyBallShell'; id?: string; motion?: BallShellMotion }
  | { type: 'deleteBallShell'; id: string };

export const builtinShells = presets as BallShellPlugin[];

export function activeBallShell(settings: Settings) {
  return builtinShells.find(plugin => plugin.id === settings.activeBallShell)?.motion ??
    settings.ballShellPlugins?.find(plugin => plugin.id === settings.activeBallShell)?.motion;
}

export const generateBallShell = (request: AiRequest) => generateWithVariation<BallShellMotion>('generate_ball_shell', request);
export const importBallShell = () => invoke<BallShellMotion | null>('import_ball_shell');
export const exportBallShell = (motion: BallShellMotion) => invoke<string | null>('export_ball_shell', { motion });
