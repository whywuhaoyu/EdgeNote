import type { BallDesign } from '../ball-design';

const designs = import.meta.glob<BallDesign>('./*.json', { eager: true, import: 'default' });

const groups = [
  { category: '环绕', ids: ['cinnabar-orbit', 'chasing-stars', 'comet-tail', 'crossing-satellites', 'bead-relay'] },
  { category: '扫描', ids: ['radar-sweep', 'graduation-reader', 'aurora-ribbon', 'moving-louvers', 'descending-raster'] },
  { category: '水波', ids: ['water-ripples', 'rising-tide', 'raindrop-pool', 'meeting-waves', 'rising-bubbles'] },
  { category: '机械', ids: ['clock-hand', 'meshing-gears', 'swinging-pendulum', 'sandglass', 'flip-clock'] },
  { category: '纸墨', ids: ['ink-bloom', 'brush-tip', 'folded-corner', 'seal-impression', 'folding-fan'] },
  { category: '微景', ids: ['firefly-walk', 'passing-meteor', 'falling-petals', 'layered-clouds', 'equalizer'] },
];

export const ballEffectCatalog = groups.flatMap(({ category, ids }) =>
  ids.map(id => ({ id, category, design: designs[`./${id}.json`] })));
