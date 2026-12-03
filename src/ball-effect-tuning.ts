import { useEffect, useMemo, useState } from 'react';
import { builtinIdMatches, normalizeBuiltinArtwork, sameBuiltinArtwork } from './ball-design';
import type { BallDesign, BallEffect, BallEffectTuning, BallLayer } from './ball-design';

const motifPrefixes: Record<string, string> = {
  'falling-petals': 'petal-', 'celadon-koi': 'koi-', 'paper-crane': 'crane-', 'ginkgo-breeze': 'ginkgo-',
  'lantern-firefly': 'ember-', 'optical-prism': 'facet-', 'phosphor-scope': 'motif-', 'eink-matrix': 'motif-',
};

let loaded: readonly BallEffect[] | undefined;

// 文件落盘经 Rust 十进制解析；保留精确的图稿比较，避免同名第三方作品被当成内置。
export function useBuiltinBallEffect(id?: string, design?: BallDesign) {
  const builtinId = id && Object.keys(motifPrefixes).find(key => builtinIdMatches(key, id));
  const [catalog, setCatalog] = useState(loaded);
  useEffect(() => {
    if (!builtinId || catalog) return;
    let active = true;
    import('./ball-effects').then(module => {
      loaded = module.ballEffectCatalog;
      if (active) setCatalog(loaded);
    });
    return () => { active = false; };
  }, [builtinId, catalog]);
  const candidate = catalog?.find(item => item.id === builtinId);
  const [normalized, setNormalized] = useState<BallDesign>();
  const matches = useMemo(() => candidate && design && sameBuiltinArtwork(candidate.design, design), [candidate, design, normalized]);
  useEffect(() => {
    if (!candidate || matches) return;
    let active = true;
    normalizeBuiltinArtwork(candidate.design).then(stored => { if (active) setNormalized(stored); }, () => {});
    return () => { active = false; };
  }, [candidate, matches]);
  return matches ? candidate : undefined;
}

export function autoBallEffectTuning(effect: BallEffect, diameter: number): BallEffectTuning {
  const native = effect.design.layers.filter(layer => layer.id.startsWith(motifPrefixes[effect.id])).length || 1;
  const radiusRatio = (Math.min(96, Math.max(48, diameter)) - 48) / 48;
  return {
    count: Math.max(1, Math.min(12, Math.round(native * (.85 + .65 * radiusRatio)))),
    size: Math.round(120 - 30 * radiusRatio),
    speed: Math.round(104 - 16 * radiusRatio),
  };
}

export interface MotifPlacement {
  cx: number; cy: number; dx: number; dy: number; scale: number; phase: number;
}
export interface PlacedLayer {
  layer: BallLayer; sourceId: string; placement?: MotifPlacement;
}

type Box = { left: number; right: number; top: number; bottom: number };

export function placeBallMotifs(layers: BallLayer[], id: string, tuning: BallEffectTuning,
  bounds: (geometry: BallLayer['geometry']) => Box): PlacedLayer[] {
  const prefix = motifPrefixes[id];
  const originals = layers.filter(layer => layer.id.startsWith(prefix));
  if (!originals.length) return layers.map(layer => ({ layer, sourceId: layer.id }));
  const others = layers.filter(layer => !layer.id.startsWith(prefix)).map(layer => ({ layer, sourceId: layer.id }));
  const motifs: PlacedLayer[] = [];
  const angles: number[] = [];
  for (let i = 0; i < tuning.count; i++) {
    const layer = originals[tuning.count < originals.length ? Math.floor(i * originals.length / tuning.count) : i % originals.length];
    const box = bounds(layer.geometry);
    const cx = (box.left + box.right) / 2, cy = (box.top + box.bottom) / 2;
    const clone = i >= originals.length;
    let theta = Math.atan2(cy - 50, cx - 50);
    let dx = 0, dy = 0;
    if (clone) {
      // 将额外的图案放到球缘最大的空隙，保留原作的位置及行进路径。
      angles.sort((a, b) => a - b);
      let widest = 0;
      for (let k = 0; k < angles.length; k++) {
        const gap = (angles[k + 1] ?? angles[0] + Math.PI * 2) - angles[k];
        if (gap > widest) { widest = gap; theta = angles[k] + gap / 2; }
      }
      const radius = Math.min(40, Math.max(31, Math.hypot(cx - 50, cy - 50)));
      dx = 50 + Math.cos(theta) * radius - cx;
      dy = 50 + Math.sin(theta) * radius - cy;
    }
    angles.push(Math.atan2(Math.sin(theta), Math.cos(theta)));
    motifs.push({ layer: clone ? { ...layer, id: layer.id + '-copy-' + i } : layer, sourceId: layer.id,
      placement: { cx, cy, dx, dy, scale: tuning.size / 100, phase: clone ? (i * .382) % 1 : 0 } });
  }
  return [...others, ...motifs];
}
