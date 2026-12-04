import { invoke } from '@tauri-apps/api/core';
import type { BallScenario } from './ball-design';
import { generateWithVariation, type AiBallSurfaceContext, type AiRequest } from './ai-client';
import type { Settings } from './types';
import presets from './ball-shell-presets.json';
import retiredPresets from './ball-shell-retired.json';

export type BallShellEasing = 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'spring' | 'snappy';

export function resolveShellEasing(easing?: BallShellEasing): string {
  if (easing === 'spring') return 'cubic-bezier(0.34, 1.56, 0.64, 1)';
  if (easing === 'snappy') return 'cubic-bezier(0.22, 1, 0.36, 1)';
  return easing ?? 'linear';
}

export interface BallShellFrame {
  at: number; scale?: number; lift?: number; turn?: number;
  shift?: number; scaleX?: number; scaleY?: number; easing?: BallShellEasing;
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
  blend?: 'normal' | 'screen' | 'overlay';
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
export const validateBallShellJson = (raw: string, ballContext?: AiBallSurfaceContext) =>
  invoke<BallShellMotion>('validate_ball_shell_json', { raw, ballContext });
export const importBallShell = () => invoke<BallShellMotion | null>('import_ball_shell');
export const exportBallShell = (motion: BallShellMotion) => invoke<string | null>('export_ball_shell', { motion });

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const round3 = (value: number) => Math.round(value * 1000) / 1000;

export function scaleShellSpeed(motion: BallShellMotion, factor: number): BallShellMotion {
  const states: BallShellMotion['states'] = {};
  for (const [key, scene] of Object.entries(motion.states) as [BallScenario, BallShellScene][]) {
    const maxDuration = key === 'due' ? 6000 : 8000;
    const durationMs = Math.round(clamp(scene.durationMs * factor, 120, maxDuration));
    const releaseMs = scene.releaseMs !== undefined ? Math.round(clamp(scene.releaseMs * factor, 1, 100)) : undefined;
    states[key] = { ...scene, durationMs, ...(releaseMs !== undefined ? { releaseMs } : {}) };
  }
  return { ...motion, states };
}

export function scaleShellAmplitude(motion: BallShellMotion, factor: number): BallShellMotion {
  const liftMax = motion.version === 3 ? 12 : 4;
  const syMin = motion.version === 3 ? 0.72 : 0.88;
  const syMax = motion.version === 3 ? 1.15 : 1.08;
  const states: BallShellMotion['states'] = {};
  for (const [key, scene] of Object.entries(motion.states) as [BallScenario, BallShellScene][]) {
    const frames = scene.frames.map(frame => ({
      ...frame,
      ...(frame.shift !== undefined ? { shift: round3(clamp(frame.shift * factor, -4, 4)) } : {}),
      ...(frame.lift !== undefined ? { lift: round3(clamp(frame.lift * factor, -liftMax, liftMax)) } : {}),
      ...(frame.turn !== undefined ? { turn: round3(clamp(frame.turn * factor, -8, 8)) } : {}),
      ...(frame.scale !== undefined ? { scale: round3(clamp(1 + (frame.scale - 1) * factor, 0.86, 1)) } : {}),
      ...(frame.scaleX !== undefined ? { scaleX: round3(clamp(1 + (frame.scaleX - 1) * factor, 0.88, 1.08)) } : {}),
      ...(frame.scaleY !== undefined ? { scaleY: round3(clamp(1 + (frame.scaleY - 1) * factor, syMin, syMax)) } : {}),
    }));
    const layers = scene.layers?.map(layer => ({
      ...layer,
      frames: layer.frames.map(pose => ({
        ...pose,
        ...(pose.x !== undefined ? { x: round3(clamp(pose.x * factor, -100, 100)) } : {}),
        ...(pose.y !== undefined ? { y: round3(clamp(pose.y * factor, -100, 100)) } : {}),
        ...(pose.turn !== undefined ? { turn: round3(clamp(pose.turn * factor, -360, 360)) } : {}),
        ...(pose.scaleX !== undefined ? { scaleX: round3(clamp(1 + (pose.scaleX - 1) * factor, 0.1, 3)) } : {}),
        ...(pose.scaleY !== undefined ? { scaleY: round3(clamp(1 + (pose.scaleY - 1) * factor, 0.1, 3)) } : {}),
      })),
    }));
    const split = scene.split && {
      ...scene.split,
      frames: scene.split.frames.map(frame => ({
        ...frame,
        ...(frame.gap !== undefined ? { gap: round3(clamp(frame.gap * factor, 0, 12)) } : {}),
        ...(frame.slide !== undefined ? { slide: round3(clamp(frame.slide * factor, -10, 10)) } : {}),
        ...(frame.fold !== undefined ? { fold: round3(clamp(frame.fold * factor, 0, 45)) } : {}),
      })),
    };
    states[key] = { ...scene, frames, ...(layers ? { layers } : {}), ...(split ? { split } : {}) };
  }
  return { ...motion, states };
}

export function recolorShellMotion(motion: BallShellMotion, accent: string, highlight: string): BallShellMotion {
  const validHex = (hex: string) => /^#[0-9a-fA-F]{6}$/.test(hex);
  if (!validHex(accent) || !validHex(highlight)) return motion;
  const states: BallShellMotion['states'] = {};
  for (const [key, scene] of Object.entries(motion.states) as [BallScenario, BallShellScene][]) {
    const layers = scene.layers?.map((layer, index) => ({
      ...layer,
      color: layer.blend === 'screen' || (layer.kind === 'facet' && index > 0) ? highlight : accent,
      ...(layer.highlight ? { highlight } : {}),
    }));
    const ornaments = scene.ornaments?.map(item => ({ ...item, color: accent }));
    states[key] = { ...scene, ...(layers ? { layers } : {}), ...(ornaments ? { ornaments } : {}) };
  }
  return { ...motion, states };
}

const scenarioLabels: Partial<Record<BallScenario, string>> = {
  idle: '日常', empty: '空闲', upcoming: '下一件', hover: '悬停', pressed: '按下', focus: '专注', deadline: '临期', due: '到期',
};

export function summarizeShellForRefine(motion: BallShellMotion): string {
  const parts = (Object.entries(motion.states) as [BallScenario, BallShellScene][]).map(([key, scene]) => {
    const mechanisms = [
      scene.split ? `${scene.split.axis === 'horizontal' ? '横切' : scene.split.axis === 'vertical' ? '竖切' : '斜切'}分片` : '',
      scene.layers?.length ? `${scene.layers.length}层球面图形` : '',
      scene.frames.length > 2 ? '整球形变' : '',
    ].filter(Boolean).join('与');
    return `${scenarioLabels[key] ?? key}（约 ${(scene.durationMs / 1000).toFixed(1)} 秒，${mechanisms || '微动'}）`;
  });
  return `保留「${motion.name}」的整体基调（${parts.join('、')}），请在此基础上微调：`;
}
