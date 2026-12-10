import { useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import type { BallScenario } from './ball-design';
import { resolveShellEasing, type BallShellFrame, type BallShellMotion } from './ball-shell';
import { playShellOrnaments } from './ball-shell-ornaments';
import { playShellLayers } from './ball-shell-layers';
import { playShellSplit } from './ball-shell-split';
import type { FloatingIslandShape } from './types';

function loops(scene: BallScenario) {
  return scene === 'idle' || scene === 'empty' || scene === 'upcoming' || scene === 'focus' || scene === 'deadline';
}

export function ballShellScene(motion: BallShellMotion | undefined, scene: BallScenario) {
  if (scene === 'overdue') return undefined;
  return motion?.states[scene] ?? (loops(scene) ? motion?.states.idle : undefined);
}

function shellKeyframe(frame: BallShellFrame, version: BallShellMotion['version'], shape: FloatingIslandShape, damp = false): Keyframe {
  const aspect = shape === 'capsule' ? 2 : 1;
  const rawScale = frame.scale ?? 1, rawLift = frame.lift ?? 0, rawTurn = frame.turn ?? 0;
  const scale = damp ? 1 + (rawScale - 1) * 0.45 : rawScale;
  const lift = damp ? rawLift * 0.45 : rawLift;
  const turn = damp ? rawTurn * 0.5 : rawTurn;
  if (version === 1) {
    const turnSpace = shape === 'circle' ? 0 : aspect * Math.abs(Math.sin(turn * Math.PI / 180));
    const bounded = Math.min(scale, (1 - 2 * Math.abs(lift) / 100) / (1 + turnSpace));
    return {offset:frame.at, transform:`translateY(${lift}%) rotate(${turn}deg) scale(${bounded})`};
  }
  const shift = damp ? (frame.shift ?? 0) * 0.45 : (frame.shift ?? 0);
  const rawSX = frame.scaleX ?? 1, rawSY = frame.scaleY ?? 1;
  const x = scale * (damp ? 1 + (rawSX - 1) * 0.45 : rawSX);
  const y = scale * (damp ? 1 + (rawSY - 1) * 0.45 : rawSY);
  const sine = Math.abs(Math.sin(turn * Math.PI / 180)), cosine = Math.cos(turn * Math.PI / 180);
  // 按实际轮廓预留横纵位移与转角。胶囊的横移单位也取短边球径。
  const width = shape === 'circle' ? Math.hypot(x*cosine, y*sine) : aspect*x*cosine + y*sine;
  const height = shape === 'circle' ? Math.hypot(x*sine, y*cosine) : aspect*x*sine + y*cosine;
  const fit = Math.min(1, (aspect - 2*Math.abs(shift)/100)/width, (1 - 2*Math.abs(lift)/100)/height);
  return {offset:frame.at, easing:resolveShellEasing(frame.easing),
    transform:`translate(${shift/aspect}%, ${lift}%) rotate(${turn}deg) scale(${x*fit}, ${y*fit})`};
}

interface ShellPlayback {
  animation: Animation;
  artwork: ReturnType<typeof playShellOrnaments>;
  motion: BallShellMotion;
  scene: BallScenario;
  shape: FloatingIslandShape;
  playKey?: number;
  returning: boolean;
}

// 只变换球面。整个挂载期间最多持有一个动画，包括沿悬停轨迹返回的过程。
export function useBallShellMotion(face: RefObject<HTMLSpanElement | null>, motion: BallShellMotion | undefined,
  scene: BallScenario, shape: FloatingIslandShape, enabled: boolean, playKey?: number, dragging = false, spiritDamp = false) {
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
    playback.artwork.animations.forEach(animation => animation.cancel());
    playback.artwork.remove();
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
    const track = spiritDamp && scene === 'pressed' ? undefined : ballShellScene(plugin, scene);

    function synchronize() {
      if (reduced.matches || forced.matches) { stop(); return; }
      const previous = active.current;
      const same = previous && previous.motion === plugin && previous.shape === shape && previous.playKey === playKey;
      const rest = scene === 'idle' || scene === 'empty' || scene === 'upcoming';
      const last = plugin?.states.hover?.frames.at(-1);
      const holds = plugin?.states.hover?.split || plugin?.states.hover?.layers?.length || plugin?.states.hover?.ornaments?.length || last && ((last.scale ?? 1) !== 1 || last.lift || last.turn || last.shift ||
        (last.scaleX ?? 1) !== 1 || (last.scaleY ?? 1) !== 1);
      const release = previous?.scene === 'pressed' && (rest || scene === 'hover') ? plugin?.states.pressed?.releaseMs : undefined;
      if (same && ((previous.scene === 'hover' && rest && holds) || release)) {
        if (!previous.returning) {
          previous.returning = true;
          // Even a tap shorter than one paint has a contact pose before it springs back.
          const time = Number(previous.animation.currentTime);
          const contact = release ? Math.max(time, Math.min(32, Number(previous.animation.effect?.getTiming().duration) * .28)) : time;
          for (const animation of [previous.animation, ...previous.artwork.animations]) {
            if (release && contact > time) animation.currentTime = contact;
            animation.playbackRate = release ? -Math.max(1, contact / release) : -1;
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
          for (const animation of [previous.animation, ...previous.artwork.animations]) {
            animation.playbackRate = 1;
            animation.play();
          }
        }
      } else {
        stop();
        if (!track || !surface || !plugin) return;
        const frames = track.frames.map(frame => shellKeyframe(frame, plugin.version, shape, spiritDamp));
        const timing: KeyframeAnimationOptions = {duration:track.durationMs, iterations:loops(scene) ? Infinity : 1,
          easing:'linear', fill:'both'};
        const animation = surface.animate(frames, {...timing, id:'edgenote-ball-shell'});
        const drawing = plugin.version === 3 ? playShellLayers(surface, track.layers ?? [], timing)
          : playShellOrnaments(surface, track, shape, timing);
        const split = track.split && playShellSplit(surface, track.split, shape, timing);
        const artwork = split ? {animations:[...drawing.animations,...split.animations],
          remove: () => { drawing.remove(); split.remove(); }} : drawing;
        active.current = { animation, artwork, motion:plugin, scene, shape, playKey, returning:false };
      }
      const playback = active.current;
      if (!playback) return;
      for (const animation of [playback.animation, ...playback.artwork.animations]) {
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
  }, [face, plugin, scene, shape, enabled, playKey, dragging, spiritDamp]);
}
