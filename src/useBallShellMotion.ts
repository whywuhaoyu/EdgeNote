import { useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import type { BallScenario } from './ball-design';
import type { BallShellFrame, BallShellMotion } from './ball-shell';
import { playShellOrnaments } from './ball-shell-ornaments';
import type { FloatingIslandShape } from './types';

function loops(scene: BallScenario) {
  return scene === 'idle' || scene === 'empty' || scene === 'upcoming' || scene === 'focus' || scene === 'deadline';
}

export function ballShellScene(motion: BallShellMotion | undefined, scene: BallScenario) {
  if (scene === 'overdue') return undefined;
  return motion?.states[scene] ?? (loops(scene) ? motion?.states.idle : undefined);
}

function shellKeyframe(frame: BallShellFrame, version: BallShellMotion['version'], shape: FloatingIslandShape): Keyframe {
  const aspect = shape === 'capsule' ? 2 : 1;
  const scale = frame.scale ?? 1, lift = frame.lift ?? 0, turn = frame.turn ?? 0;
  if (version === 1) {
    const turnSpace = shape === 'circle' ? 0 : aspect * Math.abs(Math.sin(turn * Math.PI / 180));
    const bounded = Math.min(scale, (1 - 2 * Math.abs(lift) / 100) / (1 + turnSpace));
    return {offset:frame.at, transform:`translateY(${lift}%) rotate(${turn}deg) scale(${bounded})`};
  }
  const shift = frame.shift ?? 0;
  const x = scale * (frame.scaleX ?? 1), y = scale * (frame.scaleY ?? 1);
  const sine = Math.abs(Math.sin(turn * Math.PI / 180)), cosine = Math.cos(turn * Math.PI / 180);
  // 按实际轮廓预留横纵位移与转角。胶囊的横移单位也取短边球径。
  const width = shape === 'circle' ? Math.hypot(x*cosine, y*sine) : aspect*x*cosine + y*sine;
  const height = shape === 'circle' ? Math.hypot(x*sine, y*cosine) : aspect*x*sine + y*cosine;
  const fit = Math.min(1, (aspect - 2*Math.abs(shift)/100)/width, (1 - 2*Math.abs(lift)/100)/height);
  return {offset:frame.at, easing:frame.easing ?? 'linear',
    transform:`translate(${shift/aspect}%, ${lift}%) rotate(${turn}deg) scale(${x*fit}, ${y*fit})`};
}

interface ShellPlayback {
  animation: Animation;
  ornaments: ReturnType<typeof playShellOrnaments>;
  motion: BallShellMotion;
  scene: BallScenario;
  shape: FloatingIslandShape;
  playKey?: number;
  returning: boolean;
}

// 只变换球面。整个挂载期间最多持有一个动画，包括沿悬停轨迹返回的过程。
export function useBallShellMotion(face: RefObject<HTMLSpanElement | null>, motion: BallShellMotion | undefined,
  scene: BallScenario, shape: FloatingIslandShape, enabled: boolean, playKey?: number, dragging = false) {
  // IPC 保存可能返回同一插件的新对象，计时更新和保存均应保留播放进度。
  const signature = useMemo(() => JSON.stringify(motion), [motion]);
  const stable = useRef({signature, motion});
  if (stable.current.signature !== signature) stable.current = {signature, motion};
  const plugin = stable.current.motion;
  const active = useRef<ShellPlayback | undefined>(undefined);
  function stop() {
    const playback = active.current;
    if (!playback) return;
    playback.animation.onfinish = null;
    playback.animation.cancel();
    playback.ornaments.animations.forEach(animation => animation.cancel());
    playback.ornaments.remove();
    active.current = undefined;
  }
  useLayoutEffect(() => stop, []);
  const needsStage = enabled && plugin?.version === 2 && Object.values(plugin.states).some(track => track.ornaments?.length);
  useLayoutEffect(() => {
    const frame = face.current?.closest('.island-ball-frame');
    frame?.toggleAttribute('data-shell-stage', Boolean(needsStage));
    return () => { frame?.removeAttribute('data-shell-stage'); };
  }, [face, needsStage]);
  useLayoutEffect(() => {
    const surface = face.current?.closest<HTMLElement>('.island-ball-surface');
    if (!surface || !enabled || !plugin || dragging) { stop(); return; }
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const forced = matchMedia('(forced-colors: active)');
    const track = ballShellScene(plugin, scene);

    function synchronize() {
      if (reduced.matches || forced.matches) { stop(); return; }
      const previous = active.current;
      const same = previous && previous.motion === plugin && previous.shape === shape && previous.playKey === playKey;
      const rest = scene === 'idle' || scene === 'empty' || scene === 'upcoming';
      const last = plugin?.states.hover?.frames.at(-1);
      const holds = plugin?.states.hover?.ornaments?.length || last && ((last.scale ?? 1) !== 1 || last.lift || last.turn || last.shift ||
        (last.scaleX ?? 1) !== 1 || (last.scaleY ?? 1) !== 1);
      if (same && previous.scene === 'hover' && rest && holds) {
        if (!previous.returning) {
          previous.returning = true;
          for (const animation of [previous.animation, ...previous.ornaments.animations]) {
            animation.playbackRate = -1;
            if (Number(animation.currentTime) > 0) animation.play();
          }
        }
        previous.animation.onfinish = () => {
          if (active.current !== previous || !previous.returning) return;
          stop();
          synchronize();
        };
        if (Number(previous.animation.currentTime) <= 0) { stop(); synchronize(); return; }
      } else if (same && previous.scene === scene) {
        if (previous.returning) {
          previous.animation.onfinish = null;
          previous.returning = false;
          for (const animation of [previous.animation, ...previous.ornaments.animations]) {
            animation.playbackRate = 1;
            animation.play();
          }
        }
      } else {
        stop();
        if (!track || !surface || !plugin) return;
        const frames = track.frames.map(frame => shellKeyframe(frame, plugin.version, shape));
        const timing: KeyframeAnimationOptions = {duration:track.durationMs, iterations:loops(scene) ? Infinity : 1,
          easing:'linear', fill:'both'};
        const animation = surface.animate(frames, {...timing, id:'edgenote-ball-shell'});
        const ornaments = playShellOrnaments(surface, track, shape, timing);
        active.current = { animation, ornaments, motion:plugin, scene, shape, playKey, returning:false };
      }
      const playback = active.current;
      if (!playback) return;
      for (const animation of [playback.animation, ...playback.ornaments.animations]) {
        if (document.hidden && animation.playState === 'running') animation.pause();
        else if (!document.hidden && animation.playState === 'paused') animation.play();
      }
    }
    synchronize();
    reduced.addEventListener('change', synchronize);
    forced.addEventListener('change', synchronize);
    document.addEventListener('visibilitychange', synchronize);
    return () => {
      if (active.current) active.current.animation.onfinish = null;
      reduced.removeEventListener('change', synchronize);
      forced.removeEventListener('change', synchronize);
      document.removeEventListener('visibilitychange', synchronize);
    };
  }, [face, plugin, scene, shape, enabled, playKey, dragging]);
}
