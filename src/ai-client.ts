import { invoke } from '@tauri-apps/api/core';
import type { FloatingBallDesign, IslandPalette } from './types';
import type { BallDesign } from './ball-design';

export type AiTarget = 'palette' | 'ball';
export type GeneratedPalette = { name: string; colors: Required<IslandPalette> };
export type GeneratedBallPreset = FloatingBallDesign;

export type AiProvider = {
  id: string;
  label: string;
  models: { id: string; label: string }[];
  credentialSaved: boolean;
};

export type AiConnection = { provider: string; model: string };
export type AiRequest = AiConnection & { description: string; ballMotion?: 'static' };
export type AiSuggestion = { description: string; directionId?: string };
export type AiPaperDraftResult = { title: string; body: string };

export const getAiProviders = () => invoke<AiProvider[]>('get_ai_providers');
export const saveAiCredential = (provider: string, apiKey: string) => invoke<boolean>('save_ai_credential', { provider, apiKey });
export const removeAiCredential = (provider: string) => invoke<boolean>('remove_ai_credential', { provider });
export const generateThemePalette = (request: AiRequest) => invoke<GeneratedPalette>('generate_theme_palette', { request });
export const generatePaperDraft = (request: AiRequest) => invoke<AiPaperDraftResult>('generate_paper_draft', { request });
export const generateBallPreset = (request: AiRequest) => invoke<GeneratedBallPreset>('generate_ball_preset', { request });
export const generateBallDesign = ({ ballMotion, ...request }: AiRequest) =>
  invoke<BallDesign>('generate_ball_design', { request, motion: ballMotion });
export const suggestAiDescription = (request: AiRequest & { variation: string; previous?: string; target: AiTarget; recent?: AiSuggestion[] }) =>
  invoke<AiSuggestion>('suggest_ai_description', { request });

export function aiError(error: unknown, fallback: string) {
  return typeof error === 'string' && error ? error : fallback;
}
