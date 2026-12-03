import { invoke } from '@tauri-apps/api/core';
import type { BallScenario } from './ball-design';
import { generateWithVariation, type AiRequest } from './ai-client';
import type { Settings } from './types';
import presets from './ball-shell-presets.json';

export interface BallShellFrame { at: number; scale?: number; lift?: number; turn?: number }
export interface BallShellScene { durationMs: number; frames: BallShellFrame[] }
export interface BallShellMotion {
  format: 'edgenote.ball-shell-motion';
  version: 1;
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
