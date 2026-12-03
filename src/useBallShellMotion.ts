import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { BallScenario } from './ball-design';
import type { BallShellMotion, BallShellScene } from './ball-shell';
import type { FloatingIslandShape } from './types';

function loops(scene: BallScenario) {
  return scene === 'idle' || scene === 'empty' || scene === 'upcoming' || scene === 'focus' || scene === 'deadline';
}

export function ballShellScene(motion: BallShellMotion | undefined, scene: BallScenario) {
  if (scene === 'overdue') return undefined;
  return motion?.states[scene] ?? (loops(scene) ? motion?.states.idle : undefined);
}

// 只变换球体表面，命中区域和原生拖动窗口始终保持原尺寸。
export function useBallShellMotion(face: RefObject<HTMLSpanElement | null>, motion: BallShellMotion | undefined,
  scene: BallScenario, shape: FloatingIslandShape, enabled: boolean, playKey?: number) {
  const looping = loops(scene);
  const definition = ballShellScene(motion, scene);
  // 保存纸笺后后端会返回新的设置对象，内容相同的循环应当继续原来的进度。
  const stable = useRef<BallShellScene | undefined>(definition);
  if (definition !== stable.current && JSON.stringify(definition) !== JSON.stringify(stable.current)) stable.current = definition;
  const track = stable.current;
  useLayoutEffect(() => {
    const surface = face.current?.closest<HTMLElement>('.island-ball-surface');
    if (!surface || !enabled || !track) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const forced = matchMedia('(forced-colors: active)');
    let playback: Animation | undefined;
    const synchronize = () => {
      if (reduced.matches || forced.matches) {
        playback?.cancel();
        playback = undefined;
        return;
      }
      if (!playback) {
        const aspect = shape === 'capsule' ? 2 : 1;
        const frames = track.frames.map(frame => {
          const lift = frame.lift ?? 0;
          const degrees = frame.turn ?? 0;
          // 为非圆形旋转和竖直位移预留空间，避免窄窗切掉球缘。
          const turnSpace = shape === 'circle' ? 0 : aspect * Math.abs(Math.sin(degrees * Math.PI / 180));
          const scale = Math.min(frame.scale ?? 1, (1 - 2 * Math.abs(lift) / 100) / (1 + turnSpace));
          return {offset: frame.at, transform: `translateY(${lift}%) rotate(${degrees}deg) scale(${scale})`};
        });
        playback = surface.animate(frames, { duration: track.durationMs, iterations: looping ? Infinity : 1,
          easing: 'linear', fill: 'both', id: 'edgenote-ball-shell' });
      }
      if (document.hidden) playback.pause();
      else if (playback.playState === 'paused') playback.play();
    };
    synchronize();
    reduced.addEventListener('change', synchronize);
    forced.addEventListener('change', synchronize);
    document.addEventListener('visibilitychange', synchronize);
    return () => {
      playback?.cancel();
      reduced.removeEventListener('change', synchronize);
      forced.removeEventListener('change', synchronize);
      document.removeEventListener('visibilitychange', synchronize);
    };
  }, [face, track, scene, shape, looping, enabled, playKey]);
}
