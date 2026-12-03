import type { BallShellOrnament, BallShellScene } from './ball-shell';
import type { FloatingIslandShape } from './types';
import './ball-shell-ornaments.css';

const svgNamespace = 'http://www.w3.org/2000/svg';

// All silhouettes are local artwork. The plugin chooses a shape and color.
const silhouettes: Record<Exclude<BallShellOrnament['kind'],'cutout'>, string> = {
  comet: '<path fill="currentColor" d="m-7-5 7 2Q5-5 7 0Q8 4 4 5Q0 6-2 3l-5-1 5-1z"/><path fill="none" stroke="#174E79" stroke-width="1.15" d="m-6-2 5 2"/><circle cx="3.2" cy=".5" r="1.9" fill="#f4feff"/>',
  plane: '<path fill="currentColor" d="M-7-4 7-6 2 7-1 2-5 4-4 0z"/><path fill="none" stroke="#fffbec" stroke-width="1.3" d="m-5-3 4 4 6-5"/>',
  envelope: '<rect x="-7" y="-5" width="14" height="10" rx="1.5" fill="currentColor" stroke="#704920" stroke-width=".75"/><path fill="none" stroke="#593D22" stroke-width="1.45" d="m-6-4 6 5 6-5"/>',
  firefly: '<path d="M0 1C-7 2-7-3-4-4Q-1-5 0-1Q2-6 5-4Q8-1 2 2Z" fill="#e0f1c5"/><ellipse cx=".5" cy="2" rx="2.6" ry="3.9" fill="currentColor"/><circle cx="0" cy="-1.5" r="1.5" fill="#3d5543"/>',
  lantern: '<path d="M-2-4v-1a2 2 0 0 1 4 0v1" fill="none" stroke="#79512E" stroke-width="1.4"/><path fill="currentColor" stroke="#805125" stroke-width="1.2" d="M-5-4h10l1 2-1 6H-5l-1-6z"/><path stroke="#614735" stroke-width="1.4" d="M-5-3h10M-4 4h8M0 4v3"/><path stroke="#fff3b1" stroke-width="1.85" d="M-1-1v3"/>',
  key: '<path fill="currentColor" fill-rule="evenodd" d="M0-2Q-1-6-4-6a3 3 0 0 0-2 5q-3 4 0 6 4 2 6-3h7V0H5v-1H3v1H0ZM-4-4a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3Zm-1 5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3Z"/>',
  gear: '<path fill="currentColor" fill-rule="evenodd" d="m-1-7 2 0 .6 2 2 .9 2-.8 1.2 2-1.5 1.6.2 2 1.5 1.4-1 2-2.2-.4-1.8 1L1 7h-2l-.8-2.1-1.8-1-2 .5-1.2-2L-5.3.8V-.9L-7-2.5l1.2-2 2 .7 2-.9zM0-2.3a2.3 2.3 0 1 0 0 4.6A2.3 2.3 0 0 0 0-2.3Z"/>',
  spark: '<path fill="currentColor" d="m0-7 1.7 4.8L7 0 2 1.7 0 7l-1.8-5.2L-7 0l5.1-1.7z"/>',
};

function orbitFrames(item: BallShellOrnament, width: number): Keyframe[] {
  const frames: Keyframe[] = [];
  const rx = width / 2 - item.size / 2 - 1, ry = 49 - item.size / 2;
  // Short chords keep an orbit curved between authored poses, including full turns.
  for (let i = 1; i < item.frames.length; i++) {
    const a = item.frames[i - 1], b = item.frames[i];
    const steps = Math.max(1, Math.ceil(Math.abs(b.angle - a.angle) / 12));
    for (let step = i === 1 ? 0 : 1; step <= steps; step++) {
      const t = step / steps;
      const mix = (start: number, end: number) => start + (end - start) * t;
      const theta = mix(a.angle, b.angle) * Math.PI / 180;
      const x = width / 2 + rx * Math.cos(theta), y = 50 + ry * Math.sin(theta);
      const turn = mix(a.turn ?? 0, b.turn ?? 0);
      frames.push({offset:step === steps ? b.at : mix(a.at, b.at), opacity:mix(a.opacity ?? 1, b.opacity ?? 1),
        transform:`translate(${x}px, ${y}px) rotate(${turn}deg)`});
    }
  }
  return frames;
}

export function playShellOrnaments(surface: HTMLElement, scene: BallShellScene, shape: FloatingIslandShape, timing: KeyframeAnimationOptions) {
  const animations: Animation[] = [];
  const frame = surface.closest('.island-ball-frame');
  const items = scene.ornaments ?? [];
  const overlay = document.createElementNS(svgNamespace, 'svg');
  if (frame && items.length) {
    const width = shape === 'capsule' ? 200 : 100;
    overlay.classList.add('ball-shell-ornaments');
    overlay.setAttribute('aria-hidden', 'true');
    overlay.setAttribute('viewBox', `0 0 ${width} 100`);
    frame.append(overlay);
    items.forEach((item, index) => {
      const actor = document.createElementNS(svgNamespace, 'g');
      actor.dataset.shellOrnament = item.kind;
      const shape = document.createElementNS(svgNamespace, 'g');
      shape.setAttribute('transform', `scale(${item.size / 16})`);
      shape.style.color = item.color;
      if (item.kind === 'cutout') {
        // The 16 × 16 drawing shares the centered origin of the built-in artwork.
        const parts = item.parts ?? [];
        const radius = Math.max(8, ...parts.flatMap(part => part.points.map(([x,y]) => Math.hypot(x-8,y-8))));
        shape.setAttribute('transform', `scale(${item.size / (2 * radius)}) translate(-8 -8)`);
        for (const part of parts) {
          const polygon = document.createElementNS(svgNamespace, 'polygon');
          polygon.setAttribute('points', part.points.map(point => point.join(',')).join(' '));
          polygon.setAttribute('fill', part.color ?? item.color);
          shape.append(polygon);
        }
      } else shape.innerHTML = silhouettes[item.kind];
      actor.append(shape);
      overlay.append(actor);
      animations.push(actor.animate(orbitFrames(item, width), {...timing, id:`edgenote-shell-ornament-${index}`}));
    });
  }
  return {animations, remove: () => overlay.remove()};
}
