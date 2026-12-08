import type { BallShellSplit } from './ball-shell';
import type { FloatingIslandShape } from './types';
import './ball-shell-split.css';

export function playShellSplit(surface: HTMLElement, split: BallShellSplit, shape: FloatingIslandShape, timing: KeyframeAnimationOptions) {
  const aspect = shape === 'capsule' ? 2 : 1;
  const diagonal = split.axis === 'diagonal';
  const tx = diagonal ? Math.SQRT1_2 : split.axis === 'horizontal' ? 1 : 0;
  const ty = diagonal ? Math.SQRT1_2 : split.axis === 'vertical' ? 1 : 0;
  const nx = ty, ny = -tx;
  surface.dataset.shellSplit = split.axis;
  const animations = Array.from(surface.querySelectorAll<HTMLElement>(':scope > [data-shell-piece]'), piece => {
    const side = Number(piece.dataset.shellPiece);
    const frames = split.frames.map(({at,gap = 0,slide = 0,fold = 0}) => {
      // 两片共享同一条切线。位移按短边计算，适量内缩给移动后的轮廓留出窗口空间。
      const x = side * (nx * gap + tx * slide) / (2 * aspect);
      const y = side * (ny * gap + ty * slide) / 2;
      const fit = 1 - Math.max(Math.abs(x),Math.abs(y)) / 50;
      const brightness = side > 0 ? 1 + fold / 750 : 1 - fold / 320;
      return {offset:at, transform:`translate(${x}%, ${y}%) scale(${fit}) rotate3d(${tx}, ${ty}, 0, ${side * fold}deg)`,
        filter:`brightness(${brightness})`};
    });
    return piece.animate(frames, {...timing,id:'edgenote-shell-piece-' + side});
  });
  return {animations, remove: () => { delete surface.dataset.shellSplit; }};
}
