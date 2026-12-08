import { resolveShellEasing, type BallShellLayer } from './ball-shell';

const ns = 'http://www.w3.org/2000/svg';
type Point = [number, number];
const midpoint = (a: Point, b: Point) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
let sequence = 0;

function isClosedRibbon(points: Point[], kind: BallShellLayer['kind']) {
  return kind === 'ribbon' && points.length >= 6 &&
    Math.hypot(points[0][0] - points[points.length - 1][0], points[0][1] - points[points.length - 1][1]) < 1.0;
}

function drawing({ points, kind }: BallShellLayer) {
  if (kind === 'facet' || kind === 'contour') {
    return 'M' + points.join(' L') + (kind === 'facet' ? ' Z' : '');
  }
  const closedLoop = isClosedRibbon(points, kind);
  const pts = closedLoop ? points.slice(0, -1) : points;
  const closed = kind === 'wash' || closedLoop;
  const last = pts.length - 1;
  let d = 'M' + (closed ? midpoint(pts[last], pts[0]) : pts[0]);
  for (let i = closed ? 0 : 1; i < last; i++) {
    d += ` Q${pts[i]} ${midpoint(pts[i], pts[i + 1])}`;
  }
  return d + (closed ? ` Q${pts[last]} ${midpoint(pts[last], pts[0])} Z` : ` T${pts[last]}`);
}

function paint(layer: BallShellLayer, defs: SVGDefsElement, isAuraWash: boolean) {
  if (!layer.highlight) return layer.color;
  if (isAuraWash) {
    const gradient = document.createElementNS(ns, 'radialGradient');
    gradient.id = 'shell-paint-' + (++sequence);
    const xs = layer.points.map(p => p[0]), ys = layer.points.map(p => p[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const r = Math.max(12, Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * 0.58);
    gradient.setAttribute('gradientUnits', 'userSpaceOnUse');
    gradient.setAttribute('cx', String(cx));
    gradient.setAttribute('cy', String(cy));
    gradient.setAttribute('r', String(r));
    for (const [offset, color, opacity] of [['0%', layer.highlight, '0.92'], ['55%', layer.color, '0.68'], ['100%', layer.color, '0']]) {
      const stop = document.createElementNS(ns, 'stop');
      stop.setAttribute('offset', offset);
      stop.setAttribute('stop-color', color);
      stop.setAttribute('stop-opacity', opacity);
      gradient.append(stop);
    }
    defs.append(gradient);
    return `url(#${gradient.id})`;
  }
  const gradient = document.createElementNS(ns, 'linearGradient');
  gradient.id = 'shell-paint-' + (++sequence);
  const xs = layer.points.map(p => p[0]), ys = layer.points.map(p => p[1]);
  gradient.setAttribute('gradientUnits', 'userSpaceOnUse');
  gradient.setAttribute('x1', String(Math.min(...xs)));
  gradient.setAttribute('x2', String(Math.max(...xs)));
  gradient.setAttribute('y1', String(Math.max(...ys)));
  gradient.setAttribute('y2', String(Math.min(...ys)));
  const isWideRibbon = layer.kind === 'ribbon' && (layer.width ?? 4) >= 6;
  const stops: [string, string][] = isWideRibbon
    ? [['0%', layer.color], ['52%', layer.highlight], ['100%', layer.color]]
    : [['0%', layer.color], ['76%', layer.highlight], ['100%', layer.highlight]];
  for (const [offset, color] of stops) {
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
  const splitStages = Array.from(surface.querySelectorAll<SVGGElement>('[data-shell-split-paint]'));
  const artwork = document.createElementNS(ns, 'g');
  const splitArtworks = splitStages.map(() => document.createElementNS(ns, 'g'));
  const defs = document.createElementNS(ns, 'defs');
  const animations: Animation[] = [];
  const darkSurface = surface.closest('[data-tone]')?.getAttribute('data-tone') === 'dark';
  if (stage && layers.length) {
    artwork.append(defs);
    stage.append(artwork);
    splitStages.forEach((splitStage, idx) => splitStage.append(splitArtworks[idx]));
    layers.forEach((layer, index) => {
      const path = document.createElementNS(ns, 'path');
      const stroke = layer.kind === 'ribbon' || layer.kind === 'contour';
      // 10+ 顶点的手工晕染保留宣纸洇墨纤维（如内置「洇墨」），其余 AI/原语光晕使用顺滑径向柔光。
      const isInkWash = layer.kind === 'wash' && layer.points.length >= 10;
      const isAuraWash = layer.kind === 'wash' && !isInkWash;
      const color = paint(layer, defs, isAuraWash);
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
      const softness = isInkWash ? .95
        : isAuraWash ? 2.1
        : layer.kind === 'ribbon' && (layer.width ?? 4) >= 8 ? (layer.width ?? 4) * .16 : 0;
      const luminousStroke = stroke && Boolean(layer.highlight) && !softness;
      if (softness) {
        const filter = document.createElementNS(ns, 'filter');
        filter.id = 'shell-softness-' + (++sequence);
        filter.setAttribute('filterUnits', 'userSpaceOnUse');
        for (const axis of ['x', 'y']) filter.setAttribute(axis, '-12');
        for (const length of ['width', 'height']) filter.setAttribute(length, '124');
        if (isInkWash) {
          const grain = document.createElementNS(ns, 'feTurbulence');
          grain.setAttribute('type', 'fractalNoise');
          grain.setAttribute('baseFrequency', '.16 .24');
          grain.setAttribute('numOctaves', '1');
          grain.setAttribute('seed', String(index + 7));
          grain.setAttribute('result', 'fibers');
          const bleed = document.createElementNS(ns, 'feDisplacementMap');
          bleed.setAttribute('in', 'SourceGraphic');
          bleed.setAttribute('in2', 'fibers');
          bleed.setAttribute('scale', '4.8');
          bleed.setAttribute('xChannelSelector', 'R');
          bleed.setAttribute('yChannelSelector', 'G');
          filter.append(grain, bleed);
        }
        const blur = document.createElementNS(ns, 'feGaussianBlur');
        blur.setAttribute('stdDeviation', String(softness));
        filter.append(blur);
        defs.append(filter);
        path.setAttribute('filter', `url(#${filter.id})`);
      } else if (luminousStroke) {
        const glowColor = darkSurface ? (layer.highlight ?? layer.color) : layer.color;
        path.style.filter = `drop-shadow(0 0 ${darkSurface ? 1.8 : 0.9}px ${glowColor})`;
      }
      artwork.append(path);
      // 浅色纸面使用 screen 滤色会近乎隐身，自动回落为 normal 保证轮廓与流光清晰可读。
      const effectiveBlend = layer.blend === 'screen' && !darkSurface ? 'normal' : layer.blend;
      if (effectiveBlend && effectiveBlend !== 'normal') path.style.mixBlendMode = effectiveBlend;
      const xs = layer.points.map(point => point[0]), ys = layer.points.map(point => point[1]);
      path.style.transformOrigin = `${(Math.min(...xs) + Math.max(...xs)) / 2}px ${(Math.min(...ys) + Math.max(...ys)) / 2}px`;
      const poses: Keyframe[] = layer.frames.map(pose => ({
        offset:pose.at, easing:resolveShellEasing(pose.easing),
        opacity:pose.opacity ?? 1,
        transform:`translate(${pose.x ?? 0}px, ${pose.y ?? 0}px) rotate(${pose.turn ?? 0}deg) scale(${pose.scaleX ?? 1}, ${pose.scaleY ?? 1})`,
        ...(stroke && { strokeDashoffset: String((1 - (pose.reveal ?? 1)) * 100) }),
      }));
      animations.push(path.animate(poses, {...timing, id:`edgenote-shell-layer-${index}`}));
      // 分片壳内的矢量图层独立驱动 WAAPI，避免 Chromium <use> 影子克隆冻结帧动画。
      splitArtworks.forEach((splitArtwork, splitIndex) => {
        const mirror = path.cloneNode(false) as SVGPathElement;
        delete mirror.dataset.shellLayer;
        splitArtwork.append(mirror);
        animations.push(mirror.animate(poses, {...timing, id:`edgenote-shell-split-layer-${splitIndex}-${index}`}));
      });
    });
  }
  return {animations, remove: () => { artwork.remove(); splitArtworks.forEach(node => node.remove()); }};
}
