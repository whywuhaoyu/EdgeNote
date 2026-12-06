import { invoke } from '@tauri-apps/api/core';
import type { FloatingBallDesign, IslandPalette } from './types';
import type { BallDesign } from './ball-design';
import type { BallShellMotion } from './ball-shell';

export type AiTarget = 'palette' | 'ball' | 'shell';
export type GeneratedPalette = { name: string; colors: Required<IslandPalette> };
export type GeneratedBallPreset = FloatingBallDesign;

export type AiProvider = {
  id: string;
  label: string;
  models: { id: string; label: string }[];
  credentialSaved: boolean;
};

export type AiConnection = { provider: string; model: string };
export type AiBallSurfaceContext = {
  tone?: string;
  paperColor?: string;
  accentColor?: string;
  shape?: string;
};
export type AiRequest = AiConnection & {
  description: string;
  recentShells?: BallShellMotion[];
  ballContext?: AiBallSurfaceContext;
};
export type AiSuggestion = { description: string; directionId?: string };
export type AiPaperDraftResult = { title: string; body: string };

export const getAiProviders = () => invoke<AiProvider[]>('get_ai_providers');
export const saveAiCredential = (provider: string, apiKey: string) => invoke<boolean>('save_ai_credential', { provider, apiKey });
export const removeAiCredential = (provider: string) => invoke<boolean>('remove_ai_credential', { provider });
export const testAiConnection = (request: { provider: string; model: string; apiKey?: string }) =>
  invoke<string>('test_ai_connection', { request });
export function generateWithVariation<T>(command: string, request: AiRequest & { paperKind?: 'note' | 'template' }) {
  return invoke<T>(command, { request: { ...request, variation: crypto.randomUUID() } });
}
export const generateThemePalette = (request: AiRequest) => generateWithVariation<GeneratedPalette>('generate_theme_palette', request);
export const generatePaperDraft = (request: AiRequest & { paperKind: 'note' | 'template' }) =>
  generateWithVariation<AiPaperDraftResult>('generate_paper_draft', request);
export const generateBallPreset = (request: AiRequest) => generateWithVariation<GeneratedBallPreset>('generate_ball_preset', request);
export const generateBallDesign = (request: AiRequest) => generateWithVariation<BallDesign>('generate_ball_design', request);
export const suggestAiDescription = (request: AiRequest & { variation: string; previous?: string; target: AiTarget; recent?: AiSuggestion[] }) =>
  invoke<AiSuggestion>('suggest_ai_description', { request });

export function aiError(error: unknown, fallback: string) {
  return typeof error === 'string' && error ? error : fallback;
}
