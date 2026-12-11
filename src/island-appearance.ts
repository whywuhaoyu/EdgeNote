import type { CSSProperties } from 'react';
import { surfaceOpacityRange } from './types';
import type { AppearanceSurface, Dock, IslandMotion, IslandPalette, IslandSpeed, IslandTheme, PaletteColors, Settings, SurfaceMaterial } from './types';

export const islandThemes = {
  warm: { label: '暖白', paper: '#F8F5EB', ink: '#252A25', accent: '#765424', muted: '#666458', onAccent: '#FFFFFF', solid: false },
  rice: { label: '生宣', paper: '#F6F5ED', ink: '#2D3528', accent: '#526044', muted: '#575F51', onAccent: '#FFFFFF', solid: false },
  mist: { label: '雾青', paper: '#ECF2EF', ink: '#253731', accent: '#346355', muted: '#4E625A', onAccent: '#FFFFFF', solid: false },
  graphite: { label: '石墨', paper: '#242A34', ink: '#F0F4FA', accent: '#A8C1DE', muted: '#B5C3D2', onAccent: '#172332', solid: true },
  aurora: { label: '极光', paper: '#2D2944', ink: '#F4F0FE', accent: '#83DDCB', muted: '#C2B8DA', onAccent: '#172D30', solid: true },
  ice: { label: '冰蓝', paper: '#EAF3FC', ink: '#1A3046', accent: '#245C93', muted: '#425E79', onAccent: '#FFFFFF', solid: true },
  amber: { label: '琥珀夜', paper: '#2C211A', ink: '#FCF0E3', accent: '#E0A96D', muted: '#D6BCA6', onAccent: '#302018', solid: true },
  berry: { label: '莓紫', paper: '#2C1B29', ink: '#FFF0F8', accent: '#E59CBD', muted: '#DEC0D1', onAccent: '#321C2C', solid: true },
  blueprint: { label: '蓝图', paper: '#162B47', ink: '#F0F5FF', accent: '#83BBFF', muted: '#BDCCE3', onAccent: '#16263C', solid: true },
  sandstone: { label: '砂岩', paper: '#F3EBE0', ink: '#342923', accent: '#85523C', muted: '#6B584D', onAccent: '#FFFFFF', solid: true },
  rosePaper: { label: '浅绯', paper: '#FAEEF0', ink: '#392630', accent: '#864465', muted: '#6B5160', onAccent: '#FFFFFF', solid: true },
  pineNight: { label: '松烟', paper: '#202D2A', ink: '#E8F2EC', accent: '#9BC8AC', muted: '#BACFC5', onAccent: '#1F3429', solid: true },
  slateNight: { label: '暮灰', paper: '#292C34', ink: '#F3F0ED', accent: '#D9AD97', muted: '#CCC2C2', onAccent: '#32241F', solid: true },
  custom: { label: '自定义', paper: '#F8F5EB', ink: '#252A25', accent: '#765424', muted: '#666458', onAccent: '#FFFFFF', solid: true },
} satisfies Record<IslandTheme, { label: string; paper: string; ink: string; accent: string; muted: string; onAccent: string; solid: boolean }>;

export const surfaceMaterials = {
  paper: { label: '纸面', legacyOpacity: 100 },
  frosted: { label: '磨砂玻璃', legacyOpacity: 84 },
  clear: { label: '清透玻璃', legacyOpacity: 76 },
  acrylic: { label: '亚克力', legacyOpacity: 90 },
  gradient: { label: '渐变玻璃', legacyOpacity: 86 },
} satisfies Record<SurfaceMaterial, { label: string; legacyOpacity: number }>;

function savedMaterial(settings: Settings | undefined, target: AppearanceSurface): SurfaceMaterial {
  const island = settings?.islandSurface ?? 'paper';
  if (target === 'ball') return settings?.floatingIslandSurface ?? island;
  if (target === 'quickPanel') return settings?.quickPanelSurface ?? island;
  return target === 'workbench' ? settings?.workbenchSurface ?? 'paper' : island;
}

export function getSurfaceAppearance(settings: Settings | undefined, target: AppearanceSurface): { material: SurfaceMaterial; opacity: number } {
  const material = savedMaterial(settings, target);
  const explicit = settings?.surfaceOpacities?.[target];
  if (explicit !== undefined) return { material, opacity: explicit };
  // 原版以材质推算缺省透明度。旧库首次显示保留原值，切换材质前将当前数值独立保存。
  const legacy = (target === 'quickPanel' ? settings?.islandPanelOpacity :
    target === 'workbench' ? undefined : settings?.islandCompactOpacity) ?? surfaceOpacityRange.default;
  return { material, opacity: material === 'paper' ? legacy : Math.round(surfaceMaterials[material].legacyOpacity - (100 - legacy) / 5) };
}

export function preserveOpacityOnMaterialChange(current: Settings, patch: Partial<Settings>): Partial<Settings> {
  if (!['islandSurface', 'floatingIslandSurface', 'quickPanelSurface', 'workbenchSurface'].some(key => key in patch)) return patch;
  const next = { ...current, ...patch };
  const independent = { ...next.surfaceOpacities };
  let changed = false;
  for (const target of ['island', 'ball', 'quickPanel', 'workbench'] as const) {
    if (independent[target] !== undefined || savedMaterial(current, target) === savedMaterial(next, target)) continue;
    independent[target] = getSurfaceAppearance(current, target).opacity;
    changed = true;
  }
  return changed ? { ...patch, surfaceOpacities: independent } : patch;
}

function luminance(hex: string): number {
  const linear = (offset: number) => {
    const channel = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
  };
  return linear(1) * .2126 + linear(3) * .7152 + linear(5) * .0722;
}

function contrast(color: string, background: string): number {
  const light = luminance(color) + .05;
  const surface = luminance(background) + .05;
  return Math.max(light, surface) / Math.min(light, surface);
}

function mixColor(from: string, to: string, amount: number): string {
  return '#' + [1, 3, 5].map(offset => {
    const start = parseInt(from.slice(offset, offset + 2), 16);
    const end = parseInt(to.slice(offset, offset + 2), 16);
    return Math.round(start + (end - start) * amount).toString(16).padStart(2, '0');
  }).join('');
}

function paperBackgrounds(paper: string, opacity: number): string[] {
  if (opacity === 100) return [paper];
  const through = 1 - opacity / 100;
  return [paper, mixColor(paper, '#000000', through), mixColor(paper, '#FFFFFF', through)];
}

function readable(color: string, background: string, fallback: string, opacity = 100): string {
  const alpha = opacity / 100;
  const blend = (desk: number) => '#' + [1, 3, 5].map(offset => {
    const paper = parseInt(background.slice(offset, offset + 2), 16);
    return Math.round(paper * alpha + desk * (1 - alpha)).toString(16).padStart(2, '0');
  }).join('');
  const backgrounds = opacity === 100 ? [background] : [blend(0), blend(255)];
  const worstContrast = (foreground: string) => Math.min(...backgrounds.map(paper => contrast(foreground, paper)));
  if (worstContrast(color) >= 4.5) return color;
  if (worstContrast(fallback) >= 4.5) return fallback;
  return worstContrast('#FFFFFF') > worstContrast('#000000') ? '#FFFFFF' : '#000000';
}

const paletteVariables = {
  surface: '--palette-surface',
  border: '--palette-border',
  control: '--palette-control',
  controlBorder: '--palette-control-border',
  hover: '--palette-hover',
  selected: '--palette-selected',
  focus: '--palette-focus',
  checked: '--palette-checked',
  checkedText: '--palette-checked-text',
  success: '--palette-success',
  warning: '--palette-warning',
  danger: '--palette-danger',
  spiritEye: '--palette-spirit-eye',
} as const;
const paletteRoles = Object.keys(paletteVariables) as (keyof typeof paletteVariables)[];
const backgroundRoles = ['surface', 'control', 'hover', 'selected'] as const;
const statusRoles = ['success', 'warning', 'danger'] as const;

function hasExtendedColors(palette: IslandPalette): boolean {
  return palette.muted !== undefined || palette.accent !== undefined || paletteRoles.some(role => palette[role] !== undefined);
}

function adjustColor(color: string, toward: string, accepted: (candidate: string) => boolean): string {
  if (accepted(color)) return color;
  let low = 0;
  let high = 1;
  for (let iteration = 0; iteration < 9; iteration += 1) {
    const middle = (low + high) / 2;
    if (accepted(mixColor(color, toward, middle))) high = middle;
    else low = middle;
  }
  return mixColor(color, toward, high);
}

function matchesContrast(color: string, backgrounds: readonly string[], ratio: number): boolean {
  const value = luminance(color) + .05;
  return backgrounds.every(background => {
    const base = luminance(background) + .05;
    return Math.max(value, base) / Math.min(value, base) >= ratio;
  });
}

function protectPalette(palette: PaletteColors, paperOpacity: number): PaletteColors {
  const dark = luminance(palette.paper) < .179;
  const backgroundEnd = dark ? '#000000' : '#FFFFFF';
  const foregroundEnd = dark ? '#FFFFFF' : '#000000';
  const result = { ...palette };

  // Keep paper/surface well away from the contrast boundary so ink, muted, accent and status colors keep their natural hue.
  result.paper = adjustColor(palette.paper, backgroundEnd, color => matchesContrast(foregroundEnd, paperBackgrounds(color, paperOpacity), 6.0));
  const primaryBackgrounds = paperBackgrounds(result.paper, paperOpacity);
  const interactiveBackgrounds = [...primaryBackgrounds];
  for (const role of backgroundRoles) {
    const color = palette[role];
    if (!color) continue;
    // Surface/control/hover/selected keep enough luminance headroom so a tinted selection never collapses global ink/accent to pure black.
    const minRoom = role === 'surface' ? 6.0 : dark ? 5.2 : 6.8;
    result[role] = adjustColor(color, backgroundEnd, next => matchesContrast(foregroundEnd, [next], minRoom));
    if (role === 'surface') primaryBackgrounds.push(result[role]);
    interactiveBackgrounds.push(result[role]);
  }

  const onPrimary = (color: string, ratio: number) => adjustColor(color, foregroundEnd, next => matchesContrast(next, primaryBackgrounds, ratio));
  const onAll = (color: string, ratio: number) => adjustColor(color, foregroundEnd, next => matchesContrast(next, interactiveBackgrounds, ratio));

  result.ink = onAll(palette.ink, 4.5);
  result.buttonText = readable(palette.buttonText, palette.button, palette.buttonText);
  if (palette.muted) result.muted = onPrimary(palette.muted, 3.4);
  for (const role of ['accent', ...statusRoles] as const) {
    if (palette[role]) result[role] = onPrimary(palette[role], 3.2);
  }
  for (const role of ['controlBorder', 'focus', 'checked', 'spiritEye'] as const) {
    if (palette[role]) result[role] = onPrimary(palette[role], 2.8);
  }
  if (palette.checkedText) {
    result.checkedText = readable(palette.checkedText, result.checked ?? palette.button, palette.checkedText);
  }
  return result;
}

function statusFill(foreground: string, surface: string): string {
  const fills = [.1, .06, .03].map(amount => mixColor(surface, foreground, amount));
  return fills.find(fill => contrast(foreground, fill) >= 4.5) ?? surface;
}

export function activeNamedPalette(settings?: Settings) {
  return settings?.islandTheme === 'custom'
    ? settings.namedPalettes?.find(palette => palette.id === settings.activeNamedPalette) : undefined;
}

export function activeIslandPalette(settings: Settings | undefined, theme: IslandTheme) {
  return (theme === 'custom' ? activeNamedPalette(settings)?.colors : undefined) ?? settings?.islandPalette?.[theme];
}

// Native supplies only the active colors, so a new WebView can paint before loading the library.
export interface WindowAppearance {
  islandTheme: IslandTheme;
  islandPalette: NonNullable<Settings['islandPalette']>;
}

declare global {
  interface Window { __EDGENOTE_WINDOW_APPEARANCE__?: WindowAppearance }
}

export function windowTheme(settings: Settings | undefined, opening = window.__EDGENOTE_WINDOW_APPEARANCE__) {
  if (settings) {
    const theme = settings.islandTheme ?? settings.paperPreset ?? 'warm';
    return { theme, palette: activeIslandPalette(settings, theme) };
  }
  const theme = opening?.islandTheme ?? 'warm';
  return { theme, palette: opening?.islandPalette[theme] };
}

export function islandThemeTone(theme: IslandTheme, palette?: IslandPalette): 'light' | 'dark' {
  const paper = palette?.paper ?? islandThemes[theme].paper;
  return luminance(paper) < .179 ? 'dark' : 'light';
}

export function readablePalette(palette: PaletteColors): PaletteColors {
  if (hasExtendedColors(palette)) return protectPalette(palette, 100);
  return { ...palette, ink: readable(palette.ink, palette.paper, palette.ink),
    buttonText: readable(palette.buttonText, palette.button, palette.buttonText) };
}

export function islandThemeStyle(theme: IslandTheme, palette?: IslandPalette, paperOpacity = 100): CSSProperties {
  const base = islandThemes[theme];
  const paper = palette?.paper ?? base.paper;
  const button = palette?.button ?? base.accent;
  const full = palette && hasExtendedColors(palette) ? protectPalette({ ...palette, paper, button, ink: palette.ink ?? base.ink,
    buttonText: palette.buttonText ?? base.onAccent, accent: palette.accent ?? button, muted: palette.muted ?? base.muted }, paperOpacity) : undefined;
  const ink = full?.ink ?? readable(palette?.ink ?? base.ink, paper, base.ink, paperOpacity);
  const style: Record<string, string> = {
    '--island-paper': full?.paper ?? paper,
    '--island-ink': ink,
    '--island-brass': full?.accent ?? readable(button, paper, base.accent, paperOpacity),
    '--island-muted': full?.muted ?? readable(base.muted, paper, ink, paperOpacity),
    '--island-button': button,
    '--island-on-accent': full?.buttonText ?? readable(palette?.buttonText ?? base.onAccent, button, base.onAccent),
  };
  // Reset the optional tokens on nested previews and swatches that may inherit a different active scheme.
  for (const role of paletteRoles) style[paletteVariables[role]] = full?.[role] ?? 'initial';
  for (const role of statusRoles) {
    const color = full?.[role];
    style[`${paletteVariables[role]}-bg`] = color ? statusFill(color, full?.surface ?? full?.paper ?? paper) : 'initial';
  }
  return style as CSSProperties;
}

// Use the paper center's actual styles when a role has no saved override.
export const workbenchThemeColorSamples = {
  paper: '--paper', ink: '--ink', button: '--island-button', buttonText: '--island-on-accent',
  surface: '--surface', muted: '--muted', accent: '--accent', border: '--line',
  control: '--workbench-control', controlBorder: '--workbench-control-line', hover: '--workbench-hover',
  selected: '--soft', focus: '--workbench-focus', checked: '--workbench-checked', checkedText: '--workbench-on-green',
  success: '--green', warning: '--priority-important', danger: '--error', spiritEye: '--workbench-spirit-eye',
} satisfies Record<keyof IslandPalette, string>;

export function readWorkbenchThemeColors(reference: HTMLElement): IslandPalette {
  const pixel = document.createElement('canvas');
  pixel.width = pixel.height = 1;
  const context = pixel.getContext('2d', { willReadFrequently: true });
  if (!context) return {};
  const colors: IslandPalette = {};
  for (const sample of reference.querySelectorAll<HTMLElement>('[data-color-role]')) {
    const role = sample.dataset.colorRole as keyof IslandPalette;
    context.fillStyle = getComputedStyle(sample).color;
    context.fillRect(0, 0, 1, 1);
    const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
    colors[role] = '#' + [red, green, blue].map(channel => channel.toString(16).padStart(2, '0')).join('').toUpperCase();
  }
  return colors;
}

export const islandSpeedTiming = {
  fast: { expandDelay: 100, collapseDelay: 250, durationScale: .65 },
  standard: { expandDelay: 200, collapseDelay: 550, durationScale: 1 },
  slow: { expandDelay: 400, collapseDelay: 900, durationScale: 1.5 },
} satisfies Record<IslandSpeed, { expandDelay: number; collapseDelay: number; durationScale: number }>;

export function playIslandMotion(root: HTMLElement, motion: IslandMotion, dock: Dock, speed: IslandSpeed, compact: boolean): () => void {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  if (motion === 'off' || reduced.matches) return () => {};

  const shift = (pixels: number) => dock === 'left' ? `${-pixels}px 0` : dock === 'right' ? `${pixels}px 0` :
    dock === 'float' ? `${pixels}px ${pixels}px` : `0 ${-pixels}px`;
  const clippedEdge = dock === 'left' ? 'inset(0 100% 0 0)' : dock === 'right' ? 'inset(0 0 0 100%)' :
    dock === 'float' ? 'circle(0% at 92% 92%)' : 'inset(0 0 100% 0)';
  const openedEdge = dock === 'float' ? 'circle(150% at 92% 92%)' : 'inset(0)';
  const origin = { top: 'center top', left: 'left center', right: 'right center', float: 'right bottom' }[dock];
  const settle = { opacity: 1, translate: '0' };
  const motions: Record<Exclude<IslandMotion, 'off'>, { duration: number; easing: string; frames: Keyframe[]; stagger?: number }> = {
    system: { duration: 110, easing: 'ease-out', frames: [{ opacity: .84 }, { opacity: 1 }] },
    soft: { duration: 160, easing: 'cubic-bezier(.2,.75,.3,1)', frames: [{ opacity: .72, translate: shift(3) }, settle] },
    swift: { duration: 90, easing: 'ease-out', frames: [{ opacity: .85, translate: shift(2) }, settle] },
    spring: { duration: 220, easing: 'cubic-bezier(.2,.68,.3,1)',
      frames: [{ opacity: .77, translate: shift(5) }, { opacity: 1, translate: shift(-1.5), offset: .67 }, settle] },
    reveal: { duration: 185, easing: 'cubic-bezier(.16,.75,.25,1)',
      frames: [{ opacity: .86, clipPath: clippedEdge }, { opacity: 1, clipPath: openedEdge }] },
    cascade: { duration: 170, stagger: 18, easing: 'cubic-bezier(.16,.7,.3,1)',
      frames: [{ opacity: 0, translate: shift(7) }, settle] },
    halo: { duration: 235, easing: 'cubic-bezier(.18,.76,.28,1)',
      frames: [{ opacity: .65, translate: shift(4), scale: '.98', transformOrigin: origin }, { ...settle, scale: '1', transformOrigin: origin }] },
  };
  // 收起轮廓较窄，使用短渐显承接展开动效。
  const profile = compact && (motion === 'swift' || motion === 'spring' || motion === 'halo') ? 'system' : motion;
  const { frames, duration, easing, stagger = 0 } = motions[profile];
  const scale = islandSpeedTiming[speed].durationScale;
  const animations = Array.from(root.querySelectorAll<HTMLElement>('[data-island-motion-part]'), (part, index) => {
    const animation = part.animate(frames, { duration: duration * scale, easing, delay: Math.min(index, 4) * stagger * scale, fill: 'backwards' });
    animation.id = `island-motion-${motion}`;
    return animation;
  });
  if (profile === 'halo' && !window.matchMedia('(forced-colors: active)').matches) {
    const selector = '[data-island-motion-surface]';
    const surface = root.matches(selector) ? root : root.querySelector<HTMLElement>(selector);
    if (surface) {
      const outline = { outlineStyle: 'solid', outlineWidth: '1px', outlineOffset: '-1px' };
      const animation = surface.animate([
        { ...outline, outlineColor: 'color-mix(in srgb, var(--island-brass) 76%, transparent)' },
        { ...outline, outlineColor: 'transparent' },
      ], { duration: duration * scale, easing });
      animation.id = 'island-motion-halo-edge';
      animations.push(animation);
    }
  }
  const cancel = () => animations.forEach(animation => animation.cancel());
  const stopOnReduced = () => { if (reduced.matches) cancel(); };
  reduced.addEventListener('change', stopOnReduced);
  void Promise.allSettled(animations.map(animation => animation.finished))
    .then(() => reduced.removeEventListener('change', stopOnReduced));
  return cancel;
}
