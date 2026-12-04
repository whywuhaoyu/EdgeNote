import { resolveShellEasing, type BallShellLayer } from './ball-shell';

const ns = 'http://www.w3.org/2000/svg';
type Point = [number, number];
const midpoint = (a: Point, b: Point) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
let sequence = 0;

function drawing({ points, kind }: BallShellLayer) {
  if (kind === 'facet' || kind === 'contour') {
    return 'M' + points.join(' L') + (kind === 'facet' ? ' Z' : '');
  }
  const closed = kind === 'wash';
  const last = points.length - 1;
  let d = 'M' + (closed ? midpoint(points[last], points[0]) : points[0]);
  for (let i = closed ? 0 : 1; i < last; i++) {
    d += ` Q${points[i]} ${midpoint(points[i], points[i + 1])}`;
  }
  return d + (closed ? ` Q${points[last]} ${midpoint(points[last], points[0])} Z` : ` T${points[last]}`);
}

function paint(layer: BallShellLayer, defs: SVGDefsElement) {
  if (!layer.highlight) return layer.color;
  const gradient = document.createElementNS(ns, 'linearGradient');
  gradient.id = 'shell-paint-' + (++sequence);
  const xs = layer.points.map(p => p[0]), ys = layer.points.map(p => p[1]);
  gradient.setAttribute('gradientUnits', 'userSpaceOnUse');
  gradient.setAttribute('x1', String(Math.min(...xs)));
  gradient.setAttribute('x2', String(Math.max(...xs)));
  gradient.setAttribute('y1', String(Math.max(...ys)));
  gradient.setAttribute('y2', String(Math.min(...ys)));
  for (const [offset, color] of [['0%',layer.color], ['78%',layer.highlight], ['100%',layer.highlight]]) {
    const stop = document.createElementNS(ns, 'stop');
    stop.setAttribute('offset', offset);
    stop.setAttribute('stop-color', color);
    gradient.append(stop);
  }
  defs.append(gradient);
  return `url(#${gradient.id})`;
}

export function playShellLayers(surface: HTMLElement, layers: BallShellLayer[], timing: KeyframeAnimationOptions) {
  const stage = surface.querySelector<SVGGElement>('[data-shell-paint]');
  const artwork = document.createElementNS(ns, 'g');
  const defs = document.createElementNS(ns, 'defs');
  const animations: Animation[] = [];
  if (stage && layers.length) {
    artwork.append(defs);
    stage.append(artwork);
    layers.forEach((layer, index) => {
      const path = document.createElementNS(ns, 'path');
      const stroke = layer.kind === 'ribbon' || layer.kind === 'contour';
      const color = paint(layer, defs);
      path.dataset.shellLayer = layer.kind;
      path.setAttribute('d', drawing(layer));
      path.setAttribute('fill', stroke ? 'none' : color);
      if (stroke) {
        path.setAttribute('pathLength', '100');
        path.setAttribute('stroke', color);
        path.setAttribute('stroke-width', String(layer.width ?? 4));
        path.setAttribute('stroke-linecap', layer.frames.some(pose => pose.reveal === 0) ? 'butt' : 'round');
        path.setAttribute('stroke-linejoin', 'round');
        path.setAttribute('stroke-dasharray', '100 101');
      }
      const softness = layer.kind === 'wash' ? .95
        : layer.kind === 'ribbon' && (layer.width ?? 4) >= 8 ? (layer.width ?? 4) * .16 : 0;
      if (softness) {
        // The wide light band and ink bleed have a soft boundary. Thin highlights stay sharp.
        const filter = document.createElementNS(ns, 'filter');
        filter.id = 'shell-softness-' + (++sequence);
        filter.setAttribute('filterUnits','userSpaceOnUse');
        for (const axis of ['x','y']) filter.setAttribute(axis, '-8');
        for (const length of ['width','height']) filter.setAttribute(length, '116');
        if (layer.kind === 'wash') {
          const grain = document.createElementNS(ns, 'feTurbulence');
          grain.setAttribute('type','fractalNoise');
          grain.setAttribute('baseFrequency','.16 .24');
          grain.setAttribute('numOctaves','1');
          grain.setAttribute('seed',String(index + 7));
          grain.setAttribute('result','fibers');
          const bleed = document.createElementNS(ns, 'feDisplacementMap');
          bleed.setAttribute('in','SourceGraphic');
          bleed.setAttribute('in2','fibers');
          bleed.setAttribute('scale','4.8');
          bleed.setAttribute('xChannelSelector','R');
          bleed.setAttribute('yChannelSelector','G');
          filter.append(grain, bleed);
        }
        const blur = document.createElementNS(ns, 'feGaussianBlur');
        blur.setAttribute('stdDeviation', String(softness));
        filter.append(blur);
        defs.append(filter);
        path.setAttribute('filter', `url(#${filter.id})`);
      }
      artwork.append(path);
      if (layer.blend && layer.blend !== 'normal') path.style.mixBlendMode = layer.blend;
      const xs = layer.points.map(point => point[0]), ys = layer.points.map(point => point[1]);
      path.style.transformOrigin = `${(Math.min(...xs) + Math.max(...xs)) / 2}px ${(Math.min(...ys) + Math.max(...ys)) / 2}px`;
      const poses: Keyframe[] = layer.frames.map(pose => ({
        offset:pose.at, easing:resolveShellEasing(pose.easing),
        opacity:pose.opacity ?? 1,
        transform:`translate(${pose.x ?? 0}px, ${pose.y ?? 0}px) rotate(${pose.turn ?? 0}deg) scale(${pose.scaleX ?? 1}, ${pose.scaleY ?? 1})`,
        ...(stroke && { strokeDashoffset: String((1 - (pose.reveal ?? 1)) * 100) }),
      }));
      animations.push(path.animate(poses, {...timing, id:`edgenote-shell-layer-${index}`}));
    });
  }
  return {animations, remove: () => artwork.remove()};
}
