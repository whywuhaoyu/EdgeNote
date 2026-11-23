import { useId, useLayoutEffect, useRef } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { BallDesign, BallScenario } from './ball-design';

type Layer = BallDesign['layers'][number];
type Geometry = Layer['geometry'];
type Scene = NonNullable<NonNullable<BallDesign['states']>[BallScenario]>;
type Track = NonNullable<Scene['tracks']>[number];
type Layout = NonNullable<BallDesign['layout']>;
type Slot = NonNullable<Layout['readout']> & { background?: string };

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

function drawLayer(layer: Layer, paintId: string, tracks: readonly Track[], index: number): ReactNode {
  const { geometry, paint, stroke, glow } = layer;
  const attributes = {
    fill: paint?.type === 'solid' ? paint.color : paint ? `url(#${paintId})` : 'none',
    stroke: stroke?.color,
    strokeWidth: stroke?.width,
    strokeLinejoin: 'round' as const,
    strokeLinecap: 'round' as const,
    'data-ball-track': tracks.some(track => track.property === 'color') ? `${index}-color` : undefined,
  };
  const shape = geometry.kind === 'ellipse'
    ? <ellipse {...attributes} cx={geometry.cx} cy={geometry.cy} rx={geometry.rx} ry={geometry.ry} />
    : geometry.kind === 'rect'
      ? <rect {...attributes} x={geometry.x} y={geometry.y} width={geometry.width} height={geometry.height} rx={geometry.radius} />
      : <path {...attributes} d={pathData(geometry.commands)} />;
  // Each transform has a separate SVG group, so simultaneous tracks compose independently.
  const animatedShape = (['scale', 'rotate', 'translateX', 'translateY'] as const).reduce<ReactNode>((child, property) =>
    tracks.some(track => track.property === property) ? <g data-ball-track={`${index}-${property}`}
      className={property === 'scale' || property === 'rotate' ? 'ball-design-transform-local' : undefined}>{child}</g> : child, shape);
  return <g key={layer.id} data-layer-id={layer.id} opacity={layer.opacity ?? 1}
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

export default function BallDesignVisual({ design, scenario, animate, playKey }: {
  design: BallDesign;
  scenario: BallScenario;
  animate: boolean;
  playKey?: number;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const paintPrefix = useId().replace(/:/g, '-');
  const scene = design.states?.[scenario];
  const layers = design.layers.map((layer, index) => ({ layer, index }))
    .filter(({ layer }) => !scene?.layerIds || scene.layerIds.includes(layer.id));

  useLayoutEffect(() => {
    const node = svg.current;
    if (!node || !animate || !scene?.tracks?.length) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const forced = matchMedia('(forced-colors: active)');
    let animations: Animation[] = [];
    const sync = () => {
      animations.forEach(animation => animation.cancel());
      animations = [];
      if (reduced.matches || forced.matches) return;
      const targets = new Map(Array.from(node.querySelectorAll<SVGElement>('[data-ball-track]'),
        element => [element.dataset.ballTrack, element]));
      const indices = new Map(design.layers.map((layer, index) => [layer.id, index]));
      for (const track of scene.tracks ?? []) {
        const target = targets.get(`${indices.get(track.layerId)}-${track.property}`);
        if (!target) continue;
        animations.push(target.animate(trackFrames(track), {
          duration: track.durationMs, iterations: track.repeat ? Infinity : 1,
          easing: track.easing ?? 'linear', fill: 'both',
        }));
      }
    };
    sync();
    reduced.addEventListener('change', sync);
    forced.addEventListener('change', sync);
    return () => {
      reduced.removeEventListener('change', sync);
      forced.removeEventListener('change', sync);
      animations.forEach(animation => animation.cancel());
    };
  }, [animate, design, scene, playKey]);

  if (!layers.length) return null;
  return <span className="ball-design-visual" aria-hidden="true">
    <svg ref={svg} viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false" data-ball-scenario={scenario}>
      <defs>{layers.map(({ layer, index }) => layer.paint && gradient(layer.paint, `${paintPrefix}-${index}`))}</defs>
      {layers.map(({ layer, index }) => drawLayer(layer, `${paintPrefix}-${index}`,
        scene?.tracks?.filter(track => track.layerId === layer.id) ?? [], index))}
    </svg>
  </span>;
}

function luminance(hex: string): number {
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  };
  return channel(1) * .2126 + channel(3) * .7152 + channel(5) * .0722;
}

function protectColors(slot: Slot): { color?: string; background?: string } {
  const { color, background } = slot;
  if (!color && !background) return {};
  const oppositeInk = (value: string) => luminance(value) > .179 ? '#000000' : '#FFFFFF';
  if (color && !background) return { color, background: oppositeInk(color) };
  if (!background) return {};
  if (!color) return { color: oppositeInk(background), background };
  const a = luminance(color) + .05;
  const b = luminance(background) + .05;
  return { color: Math.max(a, b) / Math.min(a, b) >= 4.5 ? color : oppositeInk(background), background };
}

export function ballLayoutStyle(layout: BallDesign['layout']): CSSProperties | undefined {
  if (!layout) return undefined;
  const variables: Record<string, string | number> = {};
  for (const role of ['readout', 'icon', 'badge'] as const) {
    const slot = layout[role];
    if (!slot) continue;
    const { color, background } = protectColors(slot);
    if (color) variables[`--design-${role}-ink`] = color;
    if (background) variables[`--design-${role}-paper`] = background;
    variables[`--design-${role}-scale`] = slot.scale;
    if (role === 'badge') {
      variables['--design-badge-x'] = `${slot.x}%`;
      variables['--design-badge-y'] = `${slot.y}%`;
    }
    const anchorX = role === 'badge' ? 71 : 50;
    const anchorY = role === 'badge' ? 27 : 50;
    variables[`--design-${role}-dx`] = `${slot.x - anchorX}cqw`;
    variables[`--design-${role}-dy`] = `${slot.y - anchorY}cqw`;
  }
  return variables as CSSProperties;
}
