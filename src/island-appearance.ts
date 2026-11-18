import type { CSSProperties } from 'react';
import type { Dock, IslandMotion, IslandTheme } from './types';

export const islandThemes = {
  warm: { label: '暖白', paper: '#F8F5EB', ink: '#252A25', accent: '#765424', muted: '#666458', onAccent: '#FFFFFF', solid: false },
  rice: { label: '生宣', paper: '#F6F5ED', ink: '#2D3528', accent: '#526044', muted: '#575F51', onAccent: '#FFFFFF', solid: false },
  mist: { label: '雾青', paper: '#ECF2EF', ink: '#253731', accent: '#346355', muted: '#4E625A', onAccent: '#FFFFFF', solid: false },
  graphite: { label: '石墨', paper: '#242A34', ink: '#F0F4FA', accent: '#A8C1DE', muted: '#B5C3D2', onAccent: '#172332', solid: true },
  aurora: { label: '极光', paper: '#2D2944', ink: '#F4F0FE', accent: '#83DDCB', muted: '#C2B8DA', onAccent: '#172D30', solid: true },
  ice: { label: '冰蓝', paper: '#EAF3FC', ink: '#1A3046', accent: '#245C93', muted: '#425E79', onAccent: '#FFFFFF', solid: true },
} satisfies Record<IslandTheme, { label: string; paper: string; ink: string; accent: string; muted: string; onAccent: string; solid: boolean }>;

export function islandThemeStyle(theme: IslandTheme): CSSProperties {
  const { paper, ink, accent, muted, onAccent } = islandThemes[theme];
  return {
    '--island-paper': paper,
    '--island-ink': ink,
    '--island-brass': accent,
    '--island-muted': muted,
    '--island-on-accent': onAccent,
  } as CSSProperties;
}

export function playIslandMotion(root: HTMLElement, motion: IslandMotion, dock: Dock): () => void {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  if (motion === 'off' || reduced.matches) return () => {};

  const shift = (pixels: number) => dock === 'left' ? `${-pixels}px 0` : dock === 'right' ? `${pixels}px 0` : `0 ${-pixels}px`;
  const settle = { opacity: 1, translate: '0' };
  const motions = {
    system: { duration: 110, easing: 'ease-out', frames: [{ opacity: .84 }, { opacity: 1 }] },
    soft: { duration: 160, easing: 'cubic-bezier(.2,.75,.3,1)', frames: [{ opacity: .72, translate: shift(3) }, settle] },
    swift: { duration: 90, easing: 'ease-out', frames: [{ opacity: .85, translate: shift(2) }, settle] },
    spring: { duration: 220, easing: 'cubic-bezier(.2,.68,.3,1)',
      frames: [{ opacity: .77, translate: shift(5) }, { opacity: 1, translate: shift(-1.5), offset: .67 }, settle] },
  };
  const { frames, duration, easing } = motions[motion];
  const animations = Array.from(root.querySelectorAll<HTMLElement>('[data-island-motion-part]'), part => {
    const animation = part.animate(frames, { duration, easing });
    animation.id = `island-motion-${motion}`;
    return animation;
  });
  const cancel = () => animations.forEach(animation => animation.cancel());
  const stopOnReduced = () => { if (reduced.matches) cancel(); };
  reduced.addEventListener('change', stopOnReduced);
  void Promise.allSettled(animations.map(animation => animation.finished))
    .then(() => reduced.removeEventListener('change', stopOnReduced));
  return cancel;
}
