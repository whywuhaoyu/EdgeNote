import { memo, useId, useLayoutEffect, useMemo, useRef } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { ballScene, sameBallDesign } from './ball-design';
import type { BallDesign, BallScenario } from './ball-design';
import type { FloatingIslandShape } from './types';
import BallReadoutMask from './BallReadoutMask';
import { autoBallEffectTuning, placeBallMotifs, useBuiltinBallEffect } from './ball-effect-tuning';
import type { MotifPlacement, PlacedLayer } from './ball-effect-tuning';
import type { BallMotionMix } from './ball-design';

type Layer = BallDesign['layers'][number];
type Geometry = Layer['geometry'];
type Scene = NonNullable<NonNullable<BallDesign['states']>[BallScenario]>;
type Track = NonNullable<Scene['tracks']>[number];
type Bounds = { left: number; top: number; right: number; bottom: number };
type Rgb = [number, number, number];
type ColorRange = { low: Rgb; high: Rgb };
const readoutCenter: Bounds = { left: 34, right: 66, top: 34, bottom: 66 };

function isAccentLayer(layer: Layer): boolean {
  return (!layer.paint && layer.geometry.kind !== 'image') || !covers(layer.geometry, readoutCenter, 0);
}

function boundsFor(geometry: Geometry): Bounds {
  if (geometry.kind === 'ellipse') {
    return { left: geometry.cx - geometry.rx, right: geometry.cx + geometry.rx,
      top: geometry.cy - geometry.ry, bottom: geometry.cy + geometry.ry };
  }
  if (geometry.kind === 'rect' || geometry.kind === 'image') {
    return { left: geometry.x, right: geometry.x + geometry.width, top: geometry.y, bottom: geometry.y + geometry.height };
  }
  const points = geometry.commands.flatMap(command => {
    if (command.op === 'Z') return [];
    const end = [command.x, command.y];
    if (command.op === 'Q') return [end, [command.x1, command.y1]];
    if (command.op === 'C') return [end, [command.x1, command.y1], [command.x2, command.y2]];
    return [end];
  });
  const xs = points.map(point => point[0]);
  const ys = points.map(point => point[1]);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}

function designViewBox(design: BallDesign): string {
  const original = '0 0 100 100';
  if (design.base?.showSurface !== false) return original;
  const layers = design.layers.filter(layer => (layer.opacity ?? 1) >= .1);
  const bounds = layers.map(layer => boundsFor(layer.geometry));
  if (!layers.some(layer => layer.paint || layer.geometry.kind === 'image') || !bounds.length) return original;
  const left = Math.min(...bounds.map(box => box.left));
  const right = Math.max(...bounds.map(box => box.right));
  const top = Math.min(...bounds.map(box => box.top));
  const bottom = Math.max(...bounds.map(box => box.bottom));
  const extent = Math.max(right - left, bottom - top);
  const x = (left + right) / 2;
  const y = (top + bottom) / 2;
  // Fit small, centered artwork as a whole. A common frame prevents jumps between scenarios.
  if (extent < 18 || extent >= 68 || Math.abs(x - 50) > 16 || Math.abs(y - 50) > 16) return original;
  const size = Math.max(34, extent / .76);
  return `${x - size / 2} ${y - size / 2} ${size} ${size}`;
}

function pathData(commands: Extract<Geometry, { kind: 'path' }>['commands']): string {
  return commands.map(command => {
    switch (command.op) {
      case 'M':
      case 'L': return `${command.op} ${command.x} ${command.y}`;
      case 'Q': return `Q ${command.x1} ${command.y1} ${command.x} ${command.y}`;
      case 'C': return `C ${command.x1} ${command.y1} ${command.x2} ${command.y2} ${command.x} ${command.y}`;
      case 'Z': return 'Z';
    }
  }).join(' ');
}

function gradient(paint: NonNullable<Layer['paint']>, id: string) {
  if (paint.type === 'solid') return null;
  const stops = paint.stops.map(stop => <stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />);
  if (paint.type === 'radialGradient') return <radialGradient key={id} id={id}>{stops}</radialGradient>;
  const angle = paint.angle * Math.PI / 180;
  const x = 50 * Math.sin(angle);
  const y = 50 * Math.cos(angle);
  return <linearGradient key={id} id={id} x1={`${50 - x}%`} x2={`${50 + x}%`}
    y1={`${50 + y}%`} y2={`${50 - y}%`}>{stops}</linearGradient>;
}

const PngLayer = memo(function PngLayer({ geometry }: { geometry: Extract<Geometry, { kind: 'image' }> }) {
  return <image href={`data:image/png;base64,${geometry.png}`} x={geometry.x} y={geometry.y}
    width={geometry.width} height={geometry.height} preserveAspectRatio="none" />;
});

function drawLayer(layer: Layer, paintId: string, tracks: readonly Track[], index: number, mask?: string, motif?: MotifPlacement): ReactNode {
  const { geometry, paint, stroke, glow } = layer;
  const attributes = {
    fill: paint?.type === 'solid' ? paint.color : paint ? `url(#${paintId})` : 'none',
    stroke: stroke?.color,
    strokeWidth: stroke?.width,
    strokeLinejoin: 'round' as const,
    strokeLinecap: 'round' as const,
    'data-ball-track': tracks.some(track => track.property === 'color') ? `${index}-color` : undefined,
  };
  let shape: ReactNode;
  switch (geometry.kind) {
    case 'ellipse':
      shape = <ellipse {...attributes} cx={geometry.cx} cy={geometry.cy} rx={geometry.rx} ry={geometry.ry} />;
      break;
    case 'rect':
      shape = <rect {...attributes} x={geometry.x} y={geometry.y} width={geometry.width} height={geometry.height} rx={geometry.radius} />;
      break;
    case 'image':
      shape = <PngLayer geometry={geometry} />;
      break;
    case 'path':
      shape = <path {...attributes} d={pathData(geometry.commands)} />;
  }
  if (motif) shape = <g data-motif-scale={motif.scale}
    transform={`translate(${motif.cx} ${motif.cy}) scale(${motif.scale}) translate(${-motif.cx} ${-motif.cy})`}>{shape}</g>;
  // Each transform has a separate SVG group, so simultaneous tracks compose independently.
  const animatedShape = (['scale', 'rotate', 'translateX', 'translateY'] as const).reduce<ReactNode>((child, property) =>
    tracks.some(track => track.property === property) ? <g data-ball-track={`${index}-${property}`}
      className={property === 'scale' || property === 'rotate' ? 'ball-design-transform-local' : undefined}>{child}</g> : child, shape);
  return <g key={layer.id} data-layer-id={layer.id} data-ball-motif={motif ? layer.id : undefined} opacity={layer.opacity ?? 1} mask={mask}
    transform={motif && (motif.dx || motif.dy) ? `translate(${motif.dx} ${motif.dy})` : undefined}
    data-ball-track={tracks.some(track => track.property === 'opacity') ? `${index}-opacity` : undefined}
    style={glow ? { filter: `drop-shadow(0 0 ${glow.blur}px ${glow.color})` } : undefined}>
    {animatedShape}
  </g>;
}

function trackFrames(track: Track): Keyframe[] {
  return track.keyframes.map(({ offset, value }) => {
    switch (track.property) {
      case 'opacity': return { offset, opacity: value };
      case 'color': return { offset, fill: value };
      case 'scale': return { offset, transform: `scale(${value})` };
      case 'rotate': return { offset, transform: `rotate(${value}deg)` };
      case 'translateX': return { offset, transform: `translateX(${value}%)` };
      case 'translateY': return { offset, transform: `translateY(${value}%)` };
    }
  });
}

type VisualProps = {
  artworkId?: string;
  defsPrefix?: string;
  omitDefs?: boolean;
  design: BallDesign;
  scenario: BallScenario;
  animate: boolean;
  paused?: boolean;
  overlay?: boolean;
  effectId?: string;
  tuning?: BallMotionMix['tuning'];
  diameter?: number;
  playKey?: number;
};

function BallDesignVisual({ design: source, scenario, animate, paused = false, playKey, overlay = false, effectId, tuning,
  diameter = 56, artworkId, defsPrefix, omitDefs = false }: VisualProps) {
  // The snapshot is deserialized again when another note is saved. Preserve the
  // artwork identity even when the next pointer event changes the other props.
  const previous = useRef(source);
  const design = useMemo(() => {
    if (!sameBallDesign(previous.current, source)) previous.current = source;
    return previous.current;
  }, [source]);
  const svg = useRef<SVGSVGElement>(null);
  const playing = useRef<Animation[]>([]);
  const hold = useRef(paused);
  const generatedPrefix = useId().replace(/:/g, '-');
  const paintPrefix = defsPrefix ?? generatedPrefix;
  const viewBox = useMemo(() => designViewBox(design), [design]);
  const scene = ballScene(design, scenario);
  const builtin = useBuiltinBallEffect(effectId, design);
  const adjustment = builtin && (tuning?.[builtin.id] ?? autoBallEffectTuning(builtin, diameter));
  const layers = useMemo(() => {
    const visible = design.layers.filter(layer => (!scene?.layerIds || scene.layerIds.includes(layer.id)) && (!overlay || isAccentLayer(layer)));
    const placed: PlacedLayer[] = builtin && adjustment ? placeBallMotifs(visible, builtin.id, adjustment, boundsFor) :
      visible.map(layer => ({ layer, sourceId: layer.id }));
    return placed.map((item, index) => ({ ...item, index, tracks: scene?.tracks?.filter(track => track.layerId === item.sourceId) ?? [] }));
  }, [design, scene, overlay, builtin, adjustment?.count, adjustment?.size]);
  const maskId = `${paintPrefix}-readout`;
  const mask = `url(#${maskId})`;
  const protectReadout = overlay || design.version === 2 && layers.some(({ layer }) => isAccentLayer(layer));

  useLayoutEffect(() => {
    hold.current = paused;
    const update = () => {
      for (const animation of playing.current) {
        if (hold.current || document.hidden) {
          if (animation.playState === 'running') animation.pause();
        } else if (animation.playState === 'paused') {
          animation.play();
        }
      }
    };
    update();
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, [paused]);

  useLayoutEffect(() => {
    const node = svg.current;
    if (!node || !animate || !scene?.tracks?.length) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const forced = matchMedia('(forced-colors: active)');
    const sync = () => {
      playing.current.forEach(animation => animation.cancel());
      playing.current = [];
      if (reduced.matches || forced.matches) return;
      const targets = new Map(Array.from(node.querySelectorAll<SVGElement>('[data-ball-track]'),
        element => [element.dataset.ballTrack, element]));
      for (const { index, tracks, placement } of layers) {
        for (const track of tracks) {
          const target = targets.get(`${index}-${track.property}`);
          if (!target) continue;
          const duration = track.durationMs * 100 / (adjustment?.speed ?? 100);
          const animation = target.animate(trackFrames(track), {
            duration: scenario === 'due' && adjustment ? Math.min(6000, duration) : duration,
            delay: track.repeat && placement ? -duration * placement.phase : 0,
            iterations: track.repeat ? Infinity : 1, easing: track.easing ?? 'linear', fill: 'both',
          });
          if (hold.current || document.hidden) animation.pause();
          playing.current.push(animation);
        }
      }
    };
    sync();
    reduced.addEventListener('change', sync);
    forced.addEventListener('change', sync);
    return () => {
      reduced.removeEventListener('change', sync);
      forced.removeEventListener('change', sync);
      playing.current.forEach(animation => animation.cancel());
      playing.current = [];
    };
  }, [animate, layers, scene, scenario, playKey, adjustment?.speed]);

  if (!layers.length) return null;
  return <span className="ball-design-visual" aria-hidden="true">
    <svg id={omitDefs ? undefined : artworkId} ref={svg} viewBox={viewBox} preserveAspectRatio="none" focusable="false"
      data-ball-scenario={scenario} data-ball-artwork={design.name} data-ball-motif-count={adjustment?.count}
      data-ball-motif-size={adjustment?.size} data-ball-motif-speed={adjustment?.speed}>
      {!omitDefs && <defs>
        {layers.map(({ layer, index }) => layer.paint && gradient(layer.paint, `${paintPrefix}-${index}`))}
        {protectReadout && <BallReadoutMask svg={svg} id={maskId} />}
      </defs>}
      <g mask={overlay ? mask : undefined}>
        {layers.map(({ layer, index, tracks, placement }) => drawLayer(layer, `${paintPrefix}-${index}`,
          tracks, index, !overlay && protectReadout && isAccentLayer(layer) ? mask : undefined, placement))}
      </g>
    </svg>
  </span>;
}

export default memo(BallDesignVisual);

function rgb(hex: string): Rgb {
  return [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16)) as Rgb;
}

function luminance(color: Rgb): number {
  const [r, g, b] = color.map(channel => {
    const value = channel / 255;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  });
  return r * .2126 + g * .7152 + b * .0722;
}

function blend(base: Rgb, top: Rgb, opacity: number): Rgb {
  return base.map((channel, i) => channel + (top[i] - channel) * opacity) as Rgb;
}

function hex(color: Rgb): string {
  return '#' + color.map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('');
}

function colorRange(colors: Rgb[]): ColorRange {
  return { low: [0, 1, 2].map(channel => Math.min(...colors.map(color => color[channel]))) as Rgb,
    high: [0, 1, 2].map(channel => Math.max(...colors.map(color => color[channel]))) as Rgb };
}

function blendRange(base: ColorRange, top: ColorRange, minimum: number, maximum: number): ColorRange {
  return { low: blend(base.low, top.low, minimum).map((channel, i) =>
    Math.min(channel, blend(base.low, top.low, maximum)[i])) as Rgb,
  high: blend(base.high, top.high, minimum).map((channel, i) =>
    Math.max(channel, blend(base.high, top.high, maximum)[i])) as Rgb };
}

function contrastWithRange(ink: string, background: ColorRange, ratio = 4.5): boolean {
  const value = luminance(rgb(ink)) + .05;
  return value >= (luminance(background.high) + .05) * ratio || (luminance(background.low) + .05) >= value * ratio;
}

function legibleInk(background: Rgb): string {
  const dark = luminance(background) > .179;
  const muted = dark ? '#151715' : '#FCFCF8';
  return contrastWithRange(muted, { low: background, high: background }) ? muted : dark ? '#000000' : '#FFFFFF';
}

function readPaint(paint: NonNullable<Layer['paint']>): Rgb {
  if (paint.type === 'solid') return rgb(paint.color);
  const offset = paint.type === 'radialGradient' ? .2 : .5;
  const right = paint.stops.findIndex(stop => stop.offset >= offset);
  if (right < 0) return rgb(paint.stops[paint.stops.length - 1].color);
  if (right === 0) return rgb(paint.stops[0].color);
  const start = paint.stops[right - 1];
  const end = paint.stops[right];
  return blend(rgb(start.color), rgb(end.color), (offset - start.offset) / (end.offset - start.offset));
}

function covers(geometry: Geometry, region: Bounds, inset: number): boolean {
  if (geometry.kind === 'path') return pathCovers(geometry, region, inset);
  if (geometry.kind === 'ellipse') {
    const rx = geometry.rx - inset;
    const ry = geometry.ry - inset;
    if (rx <= 0 || ry <= 0) return false;
    const x = Math.max(Math.abs(region.left - geometry.cx), Math.abs(region.right - geometry.cx)) / rx;
    const y = Math.max(Math.abs(region.top - geometry.cy), Math.abs(region.bottom - geometry.cy)) / ry;
    return x * x + y * y < 1;
  }
  const left = geometry.x + inset;
  const right = geometry.x + geometry.width - inset;
  const top = geometry.y + inset;
  const bottom = geometry.y + geometry.height - inset;
  if (region.left < left || region.right > right || region.top < top || region.bottom > bottom) return false;
  if (geometry.kind === 'image') return true;
  const curve = Math.min(geometry.radius ?? 0, (right - left) / 2, (bottom - top) / 2);
  return (region.left >= left + curve && region.right <= right - curve) ||
    (region.top >= top + curve && region.bottom <= bottom - curve);
}

const desktops: ColorRange = { low: [0, 0, 0], high: [255, 255, 255] };
const centerTintOpacity = .88;
const coverageSize = 100;
const pathCoverage = new WeakMap<Geometry, Uint8ClampedArray>();
let coverageContext: CanvasRenderingContext2D | null | undefined;

function pathCovers(geometry: Extract<Geometry, { kind: 'path' }>, region: Bounds, inset: number): boolean {
  const left = Math.floor(region.left - inset);
  const top = Math.floor(region.top - inset);
  const right = Math.ceil(region.right + inset);
  const bottom = Math.ceil(region.bottom + inset);
  if (left < 0 || top < 0 || right > coverageSize || bottom > coverageSize) return false;

  let pixels = pathCoverage.get(geometry);
  if (!pixels) {
    if (coverageContext === undefined) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = coverageSize;
      coverageContext = canvas.getContext('2d', { willReadFrequently: true });
    }
    if (!coverageContext) return false;
    coverageContext.clearRect(0, 0, coverageSize, coverageSize);
    coverageContext.fill(new Path2D(pathData(geometry.commands)));
    pixels = coverageContext.getImageData(0, 0, coverageSize, coverageSize).data;
    pathCoverage.set(geometry, pixels);
  }
  // only count continuous, fully filled coverage as a known backdrop
  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) {
      if (pixels[(y * coverageSize + x) * 4 + 3] !== 255) return false;
    }
  }
  return true;
}

function paintedCenter(design: BallDesign, scenario: BallScenario, shape: FloatingIslandShape, surfaceOpacity: number) {
  const scene = ballScene(design, scenario);
  const [left, top, width, height] = designViewBox(design).split(' ').map(Number);
  const capsule = shape === 'capsule';
  const region: Bounds = {
    left: left + width * (capsule ? .15 : .16), right: left + width * (capsule ? .85 : .84),
    top: top + height * .23, bottom: top + height * .77,
  };
  const layers = design.layers.filter(layer => !scene?.layerIds || scene.layerIds.includes(layer.id));
  const centerFill = layers.find(layer => layer.paint && (layer.opacity ?? 1) >= .35 && covers(layer.geometry, region, 0))?.paint;
  const mainPaint = centerFill ?? layers.find(layer => layer.paint && (layer.opacity ?? 1) >= .35)?.paint;
  const accent = layers.find(layer => layer.stroke)?.stroke?.color ?? design.layout?.badge?.background ?? '#5C655E';
  const pigment = mainPaint ? readPaint(mainPaint) : rgb(accent);

  // Bound each channel across the central area, including partially covered pixels, motion, and gradient stops.
  let range = desktops;
  let hasCenterImage = false;
  for (const layer of layers) {
    if (design.version === 2 && isAccentLayer(layer)) continue;
    const tracks = scene?.tracks?.filter(track => track.layerId === layer.id) ?? [];
    const moves = tracks.some(track => track.property !== 'color' && track.property !== 'opacity');
    const box = boundsFor(layer.geometry);
    const margin = (layer.stroke?.width ?? 0) / 2 + (layer.glow?.blur ?? 0) * 3;
    if (!moves && (box.right + margin < region.left || box.left - margin > region.right ||
      box.bottom + margin < region.top || box.top - margin > region.bottom)) continue;

    const opacityValues = tracks.flatMap(track => track.property === 'opacity' ? track.keyframes.map(frame => frame.value) : []);
    const opacity = layer.opacity ?? 1;
    const upper = Math.max(opacity, ...opacityValues);
    if (layer.geometry.kind === 'image') {
      // The remaining image covers the readout. Allow every PNG color and alpha
      // without decoding pixels on the UI thread.
      if (upper > 0) {
        hasCenterImage = true;
        range = blendRange(range, desktops, 0, upper);
      }
      continue;
    }
    const fillsBox = !moves && covers(layer.geometry, region, (layer.stroke?.width ?? 0) / 2);
    const fills = layer.paint?.type === 'solid' ? [layer.paint.color] : layer.paint?.stops.map(stop => stop.color) ?? [];
    const animatedFills = tracks.flatMap(track => track.property === 'color' ? track.keyframes.map(frame => frame.value) : []);
    const paints = [...fills, ...animatedFills];
    if (paints.length) {
      const minimum = fills.length && fillsBox ? Math.min(opacity, ...opacityValues) : 0;
      range = blendRange(range, colorRange(paints.map(rgb)), minimum, upper);
    }
    const glowReachesReadout = layer.glow && (moves || !covers(layer.geometry, region, margin));
    const trim = [!fillsBox ? layer.stroke?.color : undefined, glowReachesReadout ? layer.glow?.color : undefined]
      .filter((value): value is string => Boolean(value));
    if (trim.length) range = blendRange(range, colorRange(trim.map(rgb)), 0, upper);
  }
  const opacity = surfaceOpacity / 100;
  return { pigment, range: blendRange(desktops, range, opacity, opacity), hasCustomCenter: Boolean(centerFill) || hasCenterImage };
}

function readableCenter(pigment: Rgb, range: ColorRange, preferred: string | undefined) {
  const standard = legibleInk(pigment);
  for (const ink of [preferred, standard]) {
    if (ink && contrastWithRange(ink, range)) return { ink, range };
  }
  const darkInk = luminance(rgb(standard)) < .18;
  const paper = rgb(darkInk ? '#FFFDF8' : '#141717');
  for (const amount of [.16, .38, .64, 1]) {
    const tint = rgb(hex(blend(pigment, paper, amount)));
    const protectedRange = blendRange(range, { low: tint, high: tint }, centerTintOpacity, centerTintOpacity);
    for (const ink of [preferred, standard]) {
      if (ink && contrastWithRange(ink, protectedRange)) return { ink, tint: hex(tint), range: protectedRange };
    }
  }
  return { ink: standard, tint: hex(paper), range: { low: paper, high: paper } };
}

// Measure the central chord inside the painted silhouette at the top and bottom of the text block.
function safeCopyWidth(design: BallDesign, scenario: BallScenario, shape: FloatingIslandShape) {
  const limit = shape === 'circle' ? 70 : 82;
  if (design.base?.showSurface !== false) return limit;
  const scene = ballScene(design, scenario);
  const fills = design.layers.filter(layer => layer.paint && (layer.opacity ?? 1) >= .35 &&
    (!scene?.layerIds || scene.layerIds.includes(layer.id)));
  const [x, y, w, h] = designViewBox(design).split(' ').map(Number);
  for (let width = limit; width >= 46; width -= 2) {
    const side = (100 - width) / 200;
    const box = { left: x + side * w, right: x + (1 - side) * w, top: y + .23 * h, bottom: y + .77 * h };
    if (fills.some(layer => covers(layer.geometry, box, 2))) return width;
  }
  // Artwork made entirely of strokes has no measurable fill enclosing the readout.
  return Math.min(56, limit);
}

export function isBallCenterDark(design: BallDesign | undefined, scenario: BallScenario, shape: FloatingIslandShape,
  surfaceOpacity: number): boolean | undefined {
  if (!design || !design.layers.length) return undefined;
  const { pigment, hasCustomCenter } = paintedCenter(design, scenario, shape, surfaceOpacity);
  if (!hasCustomCenter) return undefined;
  return luminance(pigment) < 0.32;
}

export function ballLayoutStyle(design: BallDesign | undefined, scenario: BallScenario, shape: FloatingIslandShape,
  surfaceOpacity: number): CSSProperties | undefined {
  if (!design) return undefined;
  const layout = design.layout;
  const { pigment, range, hasCustomCenter } = paintedCenter(design, scenario, shape, surfaceOpacity);
  const center = readableCenter(pigment, range, layout?.readout?.color ?? layout?.icon?.color);
  const icon = layout?.icon?.color;
  // With a system-drawn surface and peripheral artwork the existing theme already supplies the readout contrast.
  const themeInk = design.base?.showSurface !== false && !hasCustomCenter && !layout?.readout?.color && !icon;
  const badge = layout?.badge;
  const badgePigment = badge?.background ? rgb(badge.background) : blend(pigment, rgb(center.ink), .16);
  const badgePaper = hex(badgePigment);
  const badgeRange = { low: rgb(badgePaper), high: rgb(badgePaper) };
  const variables: Record<string, string | number> = {
    '--ball-safe-copy': `${safeCopyWidth(design, scenario, shape)}%`,
    '--design-readout-ink': themeInk ? 'var(--ball-readout)' : center.ink,
    '--design-icon-ink': themeInk ? 'var(--ball-readout)' : icon && contrastWithRange(icon, center.range, 3) ? icon : center.ink,
    '--design-badge-paper': badgePaper,
    '--design-badge-ink': badge?.color && contrastWithRange(badge.color, badgeRange) ? badge.color : legibleInk(rgb(badgePaper)),
  };
  if (!themeInk) {
    const paper = center.tint ?? hex(pigment);
    const backdrop = {low:rgb(paper),high:rgb(paper)};
    const iconInk = variables['--design-icon-ink'] as string;
    variables['--split-readout-paper'] = contrastWithRange(center.ink,backdrop) ? paper : legibleInk(rgb(center.ink));
    variables['--split-icon-paper'] = contrastWithRange(iconInk,backdrop,3) ? paper : legibleInk(rgb(iconInk));
  }
  if (center.tint && !themeInk) {
    variables['--design-readout-tint'] = center.tint;
    if (design.version === 2) {
      variables['--design-readout-tint-strength'] = '28%';
      variables['--design-ink-edge'] = `clamp(1.5px, 2.6cqw, 2.5px) color-mix(in srgb, ${center.tint} 78%, transparent)`;
      variables['--design-icon-edge'] = `drop-shadow(0 0 1px ${center.tint})`;
    } else variables['--design-readout-tint-strength'] = `${centerTintOpacity * 100}%`;
  }
  for (const role of ['readout', 'icon', 'badge'] as const) {
    const slot = layout?.[role];
    if (!slot) continue;
    variables[`--design-${role}-scale`] = slot.scale;
    if (role === 'badge') {
      variables['--design-badge-x'] = `${slot.x}%`;
      variables['--design-badge-y'] = `${slot.y}%`;
    }
    const anchorX = role === 'badge' ? 71 : 50;
    const anchorY = role === 'badge' ? 27 : 50;
    variables[`--design-${role}-dx`] = `calc(${slot.x - anchorX} * var(--design-short-unit))`;
    variables[`--design-${role}-dy`] = `calc(${slot.y - anchorY} * var(--design-short-unit))`;
  }
  return variables as CSSProperties;
}
