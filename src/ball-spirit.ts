import type { BallDesign, BallScenario } from './ball-design';
import type { BallShellMotion } from './ball-shell';
import type { FloatingBallAppearance } from './types';

export interface SpiritCompatibility {
  /** 是否暂停分片/球外挂件壳动效（与纸灵结构冲突） */
  suspendShellMotion: boolean;
  /** 是否柔化整球剧烈形变（避免按压双压扁及打盹弹跳违和） */
  dampShellSquish: boolean;
  /** 是否暂停自定义居中插画/无底壳/旧版 v1 全覆层球面 */
  suspendDesignLayers: boolean;
  /** 是否暂停旧版 v1 叠加球内动效 */
  suspendLegacyEffect: boolean;
  /** 是否暂停旧版待机装饰环 */
  suspendLegacyOrnament: boolean;
  /** 是否启用纸灵专属椭圆脸部避让遮罩 */
  useSpiritMask: boolean;
  /** 设置页展示的冲突避让说明（无冲突时为空数组） */
  notices: string[];
}

export function evaluateSpiritCompatibility(input: {
  spirit: boolean;
  design?: BallDesign;
  shellMotion?: BallShellMotion;
  appearance?: FloatingBallAppearance;
  effectDesign?: BallDesign;
}): SpiritCompatibility {
  const { spirit, design, shellMotion, appearance, effectDesign } = input;
  if (!spirit) {
    return {
      suspendShellMotion: false,
      dampShellSquish: false,
      suspendDesignLayers: false,
      suspendLegacyEffect: false,
      suspendLegacyOrnament: false,
      useSpiritMask: false,
      notices: [],
    };
  }
  const notices: string[] = [];
  let suspendShellMotion = false;
  let dampShellSquish = false;
  let suspendDesignLayers = false;
  let suspendLegacyEffect = false;
  let suspendLegacyOrnament = false;

  if (shellMotion) {
    const tracks = Object.values(shellMotion.states);
    const hasSplit = shellMotion.version === 3 && tracks.some(track => Boolean(track?.split));
    const hasOrnaments = shellMotion.version === 2 && tracks.some(track => Boolean(track?.ornaments?.length));
    if (hasSplit) {
      suspendShellMotion = true;
      notices.push('当前分片切割壳动效会裂开球面，纸灵模式下已自动避让');
    } else if (hasOrnaments) {
      suspendShellMotion = true;
      notices.push('当前球外挂件壳动效会缩窄球面，纸灵模式下已自动避让');
    } else {
      const heavyPressed = Boolean(shellMotion.states.pressed?.frames.some(
        frame => (frame.scaleY ?? 1) <= 0.88 || (frame.scaleX ?? 1) >= 1.08,
      ));
      const heavyIdle = Boolean(shellMotion.states.idle?.frames.some(
        frame => Math.abs(frame.lift ?? 0) >= 5 || (frame.scaleY ?? 1) <= 0.88,
      ));
      if (heavyPressed || heavyIdle) {
        dampShellSquish = true;
      }
    }
  }

  if (design) {
    const surfaceless = design.base?.showSurface === false;
    const hasImage = design.layers.some(layer => layer.geometry.kind === 'image');
    const legacyFullCover = design.version === 1 && design.layers.length > 0 && !design.motionMix;
    if (surfaceless) {
      suspendDesignLayers = true;
      notices.push('无底壳自定义球面与纸灵冲突，已自动恢复基础球面');
    } else if (hasImage) {
      suspendDesignLayers = true;
      notices.push('居中插画/贴图球面与纸灵五官重叠，已自动避让');
    } else if (legacyFullCover) {
      suspendDesignLayers = true;
      notices.push('旧版全覆面动效会遮挡纸灵双眼，已自动避让');
    }
  }

  if (effectDesign && effectDesign.version === 1) {
    suspendLegacyEffect = true;
    notices.push('旧版全覆盖球内动效会穿脸遮挡，已自动避让');
  }

  const effectiveOrnament = design ? design.legacyAppearance?.ornament : appearance?.ornament;
  if (effectiveOrnament && effectiveOrnament !== 'plain') {
    suspendLegacyOrnament = true;
  }

  return {
    suspendShellMotion,
    dampShellSquish,
    suspendDesignLayers,
    suspendLegacyEffect,
    suspendLegacyOrnament,
    useSpiritMask: true,
    notices,
  };
}

export type SpiritHoverMood = 'happy' | 'wink' | 'star' | 'shy' | 'pout' | 'smug' | 'love' | 'curious' | 'proud' | 'peek';

export type SpiritMood =
  | SpiritHoverMood
  | 'squish'
  | 'focus'
  | 'surprised'
  | 'worried'
  | 'teary'
  | 'yawn'
  | 'sleepy'
  | 'celebrate'
  | 'dizzy'
  | 'idea'
  | 'vibing'
  | 'thinking'
  | 'cool'
  | 'confused';

export type SpiritMoodGroup = 'daily' | 'joy' | 'playful' | 'state';

export interface SpiritMoodMeta {
  id: SpiritMood;
  label: string;
  group: SpiritMoodGroup;
}

/** 全应用唯一的 24 种纸灵神态真源目录（设置试演台、文档与单测共同消费）。 */
export const SPIRIT_MOOD_CATALOG: readonly SpiritMoodMeta[] = [
  { id: 'curious', label: '日常', group: 'daily' },
  { id: 'happy', label: '开心', group: 'joy' },
  { id: 'wink', label: '眨眼', group: 'playful' },
  { id: 'love', label: '贴贴', group: 'joy' },
  { id: 'star', label: '星星眼', group: 'joy' },
  { id: 'celebrate', label: '欢呼', group: 'joy' },
  { id: 'proud', label: '得意', group: 'joy' },
  { id: 'smug', label: '傲娇', group: 'playful' },
  { id: 'shy', label: '害羞', group: 'playful' },
  { id: 'pout', label: '倔强', group: 'playful' },
  { id: 'peek', label: '偷看', group: 'playful' },
  { id: 'vibing', label: '哼歌', group: 'daily' },
  { id: 'idea', label: '灵光', group: 'daily' },
  { id: 'thinking', label: '沉思', group: 'daily' },
  { id: 'cool', label: '酷酷', group: 'playful' },
  { id: 'confused', label: '困惑', group: 'state' },
  { id: 'focus', label: '专注', group: 'state' },
  { id: 'surprised', label: '惊觉', group: 'state' },
  { id: 'worried', label: '焦急', group: 'state' },
  { id: 'teary', label: '委屈', group: 'state' },
  { id: 'yawn', label: '哈欠', group: 'daily' },
  { id: 'sleepy', label: '犯困', group: 'daily' },
  { id: 'squish', label: '捏扁', group: 'state' },
  { id: 'dizzy', label: '眩晕', group: 'state' },
];

export type SpiritMouthKind = 'none' | 'gentle' | 'flat' | 'cat' | 'grin' | 'openO' | 'yawn' | 'frown' | 'wavy' | 'smirk';

export type SpiritInteraction = 'hover' | 'pressed' | 'dragging' | 'settled';

export const SPIRIT_HOVER_MOODS: readonly SpiritHoverMood[] = [
  'happy',
  'wink',
  'star',
  'shy',
  'pout',
  'smug',
  'love',
  'curious',
  'proud',
  'peek',
];

export const SPIRIT_IDLE_MICRO_MOODS: readonly SpiritMood[] = [
  'happy',
  'wink',
  'pout',
  'smug',
  'shy',
  'vibing',
  'peek',
  'idea',
  'thinking',
  'cool',
];
export const SPIRIT_DROWSY_DELAY_MS = 60_000;
export const SPIRIT_CELEBRATE_MS = 1_650;
export const SPIRIT_SETTLED_MS = 950;

export interface SpiritPose {
  gazeX: number;
  gazeY: number;
  openL: number;
  openR: number;
  widthL: number;
  widthR: number;
  tilt: number;
  squishX: number;
  squishY: number;
  browL: number;
  browR: number;
  /** 上眼睑下压幅度：0 为全开，0.5 为半闭 */
  lidTopL: number;
  lidTopR: number;
  /** 上眼睑斜切角度：正值向内斜切（认真/倔强 \ /），负值向外下垂（委屈 / \） */
  lidTiltL: number;
  lidTiltR: number;
  /** 下眼睑上推幅度：微笑苹果肌微抬 */
  lidBottom: number;
  blush: number;
  sparkle: number;
}

export interface SpiritSpringChannel {
  value: number;
  velocity: number;
}

export type SpiritSpringState = Record<keyof SpiritPose, SpiritSpringChannel>;

const POSE_KEYS: readonly (keyof SpiritPose)[] = [
  'gazeX',
  'gazeY',
  'openL',
  'openR',
  'widthL',
  'widthR',
  'tilt',
  'squishX',
  'squishY',
  'browL',
  'browR',
  'lidTopL',
  'lidTopR',
  'lidTiltL',
  'lidTiltR',
  'lidBottom',
  'blush',
  'sparkle',
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function pickNextHoverMood(previous?: SpiritHoverMood, randomValue = Math.random()): SpiritHoverMood {
  const pool = previous ? SPIRIT_HOVER_MOODS.filter(mood => mood !== previous) : SPIRIT_HOVER_MOODS;
  const normalized = Number.isFinite(randomValue) ? clamp(randomValue, 0, 0.999999) : 0;
  return pool[Math.floor(normalized * pool.length)] ?? SPIRIT_HOVER_MOODS[0];
}

export function pickNextIdleMicroMood(previous?: SpiritMood, randomValue = Math.random()): SpiritMood {
  const pool = previous ? SPIRIT_IDLE_MICRO_MOODS.filter(mood => mood !== previous) : SPIRIT_IDLE_MICRO_MOODS;
  const normalized = Number.isFinite(randomValue) ? clamp(randomValue, 0, 0.999999) : 0;
  return pool[Math.floor(normalized * pool.length)] ?? SPIRIT_IDLE_MICRO_MOODS[0];
}

export function spiritMouthForMood(mood: SpiritMood): SpiritMouthKind {
  switch (mood) {
    case 'happy':
    case 'love':
    case 'wink':
    case 'vibing':
      return 'cat';
    case 'celebrate':
    case 'star':
      return 'grin';
    case 'focus':
    case 'pout':
    case 'thinking':
      return 'flat';
    case 'smug':
    case 'proud':
    case 'cool':
      return 'smirk';
    case 'surprised':
    case 'sleepy':
    case 'idea':
      return 'openO';
    case 'yawn':
      return 'yawn';
    case 'worried':
      return 'frown';
    case 'squish':
    case 'dizzy':
    case 'teary':
    case 'confused':
      return 'wavy';
    case 'shy':
    case 'curious':
    case 'peek':
    default:
      return 'gentle';
  }
}

export function isSpiritDrowsyEligible(scenario: BallScenario, interaction?: SpiritInteraction): boolean {
  if (interaction === 'hover' || interaction === 'pressed' || interaction === 'dragging' || interaction === 'settled') {
    return false;
  }
  return scenario === 'idle' || scenario === 'empty';
}

export function resolveSpiritMood(input: {
  scenario: BallScenario;
  interaction?: SpiritInteraction;
  drowsy: boolean;
  celebrating: boolean;
  hoverMood?: SpiritHoverMood;
  idleMood?: SpiritMood;
}): SpiritMood {
  const { scenario, interaction, drowsy, celebrating, hoverMood, idleMood } = input;
  if (celebrating) return 'celebrate';
  if (interaction === 'pressed' || scenario === 'pressed') return 'squish';
  if (interaction === 'dragging') return 'curious';
  if (interaction === 'settled') return 'dizzy';
  if (scenario === 'overdue') return 'worried';
  if (scenario === 'due' || scenario === 'deadline') return 'surprised';
  if (scenario === 'focus') return 'focus';
  if (interaction === 'hover' || scenario === 'hover') return hoverMood ?? 'happy';
  if (drowsy && isSpiritDrowsyEligible(scenario, interaction)) return 'sleepy';
  if (scenario === 'upcoming') return 'curious';
  return idleMood ?? 'curious';
}

export function spiritTargetPose(
  mood: SpiritMood,
  options: {
    pointerX?: number;
    pointerY?: number;
    glanceX?: number;
    glanceY?: number;
    blink?: number;
    scenario?: BallScenario;
  } = {},
): SpiritPose {
  const px = clamp(options.pointerX ?? 0, -1, 1);
  const py = clamp(options.pointerY ?? 0, -1, 1);
  const gx = clamp(options.glanceX ?? 0, -1, 1);
  const gy = clamp(options.glanceY ?? 0, -1, 1);
  const blink = clamp(options.blink ?? 0, 0, 1);
  const hasPointer = Math.abs(px) > 0.02 || Math.abs(py) > 0.02;

  const base: SpiritPose = {
    gazeX: hasPointer ? px * 0.85 : gx * 0.65,
    gazeY: hasPointer ? py * 0.72 : gy * 0.5,
    openL: 1,
    openR: 1,
    widthL: 1,
    widthR: 1,
    tilt: hasPointer ? px * 1.2 : 0,
    squishX: 1,
    squishY: 1,
    browL: 0,
    browR: 0,
    lidTopL: 0,
    lidTopR: 0,
    lidTiltL: 0,
    lidTiltR: 0,
    lidBottom: 0,
    blush: 0,
    sparkle: 0,
  };

  switch (mood) {
    case 'happy':
      base.openL = 0.82;
      base.openR = 0.82;
      base.widthL = 1.1;
      base.widthR = 1.1;
      base.browL = 0.45;
      base.browR = 0.45;
      base.squishX = 1.04;
      base.squishY = 0.96;
      base.blush = 0.68;
      base.tilt = hasPointer ? px * 4.5 : -2;
      break;
    case 'love':
      base.openL = 1.06;
      base.openR = 1.06;
      base.widthL = 1.12;
      base.widthR = 1.12;
      base.browL = 0.42;
      base.browR = 0.42;
      base.lidBottom = 0.16;
      base.squishX = 1.05;
      base.squishY = 0.96;
      base.blush = 0.95;
      base.sparkle = 0.85;
      base.tilt = hasPointer ? px * 4 : 3;
      break;
    case 'wink':
      base.openL = 1.04;
      base.openR = 0.16;
      base.widthR = 1.12;
      base.browL = 0.35;
      base.browR = -0.15;
      base.lidBottom = 0.1;
      base.tilt = 4.5 + px * 2.5;
      base.blush = 0.45;
      break;
    case 'star':
      base.openL = 1.16;
      base.openR = 1.16;
      base.widthL = 1.1;
      base.widthR = 1.1;
      base.browL = 0.6;
      base.browR = 0.6;
      base.sparkle = 1;
      base.blush = 0.5;
      break;
    case 'shy':
      base.gazeX = hasPointer ? px * 0.55 : 0.35;
      base.gazeY = hasPointer ? clamp(py * 0.45 + 0.25, -1, 1) : 0.3;
      base.openL = 0.84;
      base.openR = 0.84;
      base.browL = 0.22;
      base.browR = 0.22;
      base.lidTopL = 0.14;
      base.lidTopR = 0.14;
      base.lidBottom = 0.18;
      base.tilt = -5.5;
      base.blush = 0.95;
      break;
    case 'pout':
      // 倔强斜切眼睑 + 扁嘴：像鼓腮认真盯着的灵动小表情。
      base.gazeX = hasPointer ? px * 0.55 : gx * 0.3;
      base.gazeY = hasPointer ? py * 0.4 : -0.05;
      base.openL = 1.04;
      base.openR = 1.04;
      base.widthL = 1.08;
      base.widthR = 1.08;
      base.browL = -0.58;
      base.browR = -0.58;
      base.lidTopL = 0.26;
      base.lidTopR = 0.26;
      base.lidTiltL = 0.95;
      base.lidTiltR = 0.95;
      base.squishX = 1.04;
      base.squishY = 0.96;
      base.blush = 0.28;
      base.tilt = -1.5;
      break;
    case 'smug':
      // 傲娇半眯斜眼 + 微扬嘴角。
      base.gazeX = hasPointer ? px * 0.65 : 0.42;
      base.gazeY = hasPointer ? py * 0.4 : -0.04;
      base.openL = 0.96;
      base.openR = 0.96;
      base.widthL = 1.08;
      base.widthR = 1.08;
      base.browL = -0.32;
      base.browR = 0.62;
      base.lidTopL = 0.36;
      base.lidTopR = 0.22;
      base.lidTiltL = 0.2;
      base.lidTiltR = -0.25;
      base.lidBottom = 0.14;
      base.tilt = 3.5;
      break;
    case 'squish':
      base.openL = 0.54;
      base.openR = 0.54;
      base.widthL = 1.16;
      base.widthR = 1.16;
      base.browL = -0.4;
      base.browR = -0.4;
      base.squishX = 1.15;
      base.squishY = 0.82;
      base.tilt = px >= 0 ? -5.5 : 5.5;
      base.blush = 0.38;
      break;
    case 'dizzy':
      base.gazeX = 0;
      base.gazeY = 0;
      base.openL = 1;
      base.openR = 1;
      base.widthL = 1.06;
      base.widthR = 1.06;
      base.browL = 0.2;
      base.browR = -0.25;
      base.squishX = 1.06;
      base.squishY = 0.94;
      base.tilt = -7;
      base.blush = 0.4;
      break;
    case 'focus':
      base.gazeX = hasPointer ? px * 0.45 : 0;
      base.gazeY = hasPointer ? py * 0.35 : -0.05;
      base.openL = 1.0;
      base.openR = 1.0;
      base.widthL = 1.08;
      base.widthR = 1.08;
      base.browL = -0.5;
      base.browR = -0.5;
      base.lidTopL = 0.24;
      base.lidTopR = 0.24;
      base.lidTiltL = 0.82;
      base.lidTiltR = 0.82;
      base.tilt = 0;
      break;
    case 'surprised':
      base.gazeX = hasPointer ? px * 0.6 : 0;
      base.gazeY = hasPointer ? py * 0.5 : -0.16;
      base.openL = 1.22;
      base.openR = 1.22;
      base.widthL = 1.12;
      base.widthR = 1.12;
      base.browL = 0.85;
      base.browR = 0.85;
      base.squishX = 0.95;
      base.squishY = 1.08;
      base.sparkle = 0.55;
      break;
    case 'worried':
      base.gazeX = hasPointer ? px * 0.5 : gx * 0.3;
      base.gazeY = 0.14;
      base.openL = 1.06;
      base.openR = 1.06;
      base.browL = 0.45;
      base.browR = 0.45;
      base.lidTopL = 0.26;
      base.lidTopR = 0.26;
      base.lidTiltL = -0.88;
      base.lidTiltR = -0.88;
      base.tilt = -2.5;
      break;
    case 'teary':
      base.gazeX = hasPointer ? px * 0.4 : 0;
      base.gazeY = 0.12;
      base.openL = 1.18;
      base.openR = 1.18;
      base.widthL = 1.12;
      base.widthR = 1.12;
      base.browL = 0.62;
      base.browR = 0.62;
      base.lidTopL = 0.24;
      base.lidTopR = 0.24;
      base.lidTiltL = -0.95;
      base.lidTiltR = -0.95;
      base.lidBottom = 0.16;
      base.squishX = 0.98;
      base.squishY = 1.03;
      base.tilt = -4;
      base.blush = 0.52;
      base.sparkle = 0.7;
      break;
    case 'yawn':
      base.gazeX = 0;
      base.gazeY = 0.08;
      base.openL = 0.22;
      base.openR = 0.22;
      base.widthL = 1.14;
      base.widthR = 1.14;
      base.browL = 0.5;
      base.browR = 0.5;
      base.squishX = 0.94;
      base.squishY = 1.08;
      base.tilt = 3.5;
      base.blush = 0.36;
      break;
    case 'proud':
      base.gazeX = hasPointer ? px * 0.45 : 0.12;
      base.gazeY = -0.18;
      base.openL = 0.88;
      base.openR = 0.88;
      base.widthL = 1.12;
      base.widthR = 1.12;
      base.browL = 0.65;
      base.browR = 0.65;
      base.lidBottom = 0.28;
      base.squishX = 1.04;
      base.squishY = 0.97;
      base.tilt = -4.5;
      base.blush = 0.62;
      base.sparkle = 0.8;
      break;
    case 'idea':
      base.gazeX = hasPointer ? px * 0.45 : 0.28;
      base.gazeY = -0.22;
      base.openL = 1.2;
      base.openR = 1.2;
      base.widthL = 1.1;
      base.widthR = 1.1;
      base.browL = 0.78;
      base.browR = 0.78;
      base.squishX = 0.96;
      base.squishY = 1.06;
      base.tilt = 4;
      base.blush = 0.35;
      base.sparkle = 0.95;
      break;
    case 'vibing':
      base.gazeX = 0;
      base.gazeY = 0.05;
      base.openL = 0.76;
      base.openR = 0.76;
      base.widthL = 1.12;
      base.widthR = 1.12;
      base.browL = 0.32;
      base.browR = 0.32;
      base.tilt = -5.5;
      base.blush = 0.56;
      break;
    case 'peek':
      base.gazeX = hasPointer ? clamp(px * 0.9, -0.9, 0.9) : 0.72;
      base.gazeY = hasPointer ? clamp(py * 0.6, -0.6, 0.6) : -0.1;
      base.openL = 1.08;
      base.openR = 1.08;
      base.widthL = 1.06;
      base.widthR = 1.06;
      base.browL = -0.05;
      base.browR = 0.55;
      base.tilt = 9.5;
      base.blush = 0.28;
      break;
    case 'sleepy':
      base.gazeX = 0;
      base.gazeY = 0.34;
      base.openL = 0.92;
      base.openR = 0.92;
      base.widthL = 1.08;
      base.widthR = 1.08;
      base.browL = -0.25;
      base.browR = -0.25;
      base.lidTopL = 0.56;
      base.lidTopR = 0.56;
      base.squishX = 1.03;
      base.squishY = 0.95;
      base.tilt = -4;
      break;
    case 'celebrate':
      base.gazeX = 0;
      base.gazeY = -0.1;
      base.openL = 1.08;
      base.openR = 1.08;
      base.widthL = 1.12;
      base.widthR = 1.12;
      base.browL = 0.65;
      base.browR = 0.65;
      base.squishX = 1.06;
      base.squishY = 1.04;
      base.blush = 0.88;
      base.sparkle = 1;
      break;
    case 'thinking':
      // 沉思：视线抬向右上、单侧挑眉、微抿小嘴并浮现省略号思考点。
      base.gazeX = hasPointer ? clamp(px * 0.5 + 0.35, -1, 1) : 0.45;
      base.gazeY = hasPointer ? clamp(py * 0.4 - 0.32, -1, 1) : -0.45;
      base.openL = 0.94;
      base.openR = 0.84;
      base.widthL = 1.02;
      base.widthR = 1.02;
      base.browL = -0.22;
      base.browR = 0.58;
      base.lidTopL = 0.14;
      base.lidTopR = 0.24;
      base.tilt = -5.0;
      break;
    case 'cool':
      // 酷酷：微眯双目配墨镜高光反光、微抬下巴、单侧扬嘴。
      base.gazeX = hasPointer ? px * 0.5 : 0.16;
      base.gazeY = hasPointer ? py * 0.3 : -0.06;
      base.openL = 0.72;
      base.openR = 0.72;
      base.widthL = 1.12;
      base.widthR = 1.12;
      base.browL = -0.18;
      base.browR = 0.46;
      base.lidTopL = 0.3;
      base.lidTopR = 0.28;
      base.tilt = 3.2;
      break;
    case 'confused':
      // 困惑：一大一小不对称眼、歪头 + 漂浮问号。
      base.gazeX = hasPointer ? px * 0.55 : -0.15;
      base.gazeY = hasPointer ? py * 0.4 : -0.08;
      base.openL = 1.18;
      base.openR = 0.74;
      base.widthL = 1.1;
      base.widthR = 0.96;
      base.browL = 0.72;
      base.browR = -0.34;
      base.lidTopR = 0.28;
      base.lidTiltR = 0.3;
      base.tilt = 8.5;
      break;
    case 'curious':
    default:
      if (options.scenario === 'upcoming' && !hasPointer) {
        base.gazeX = 0.35;
        base.gazeY = -0.18;
        base.openL = 1.02;
        base.openR = 1.02;
        base.browL = 0.16;
        base.browR = 0.16;
        base.tilt = 0;
      } else if (hasPointer) {
        base.openL = 1.02;
        base.openR = 1.02;
        base.browL = 0.18;
        base.browR = 0.18;
      }
      break;
  }

  if (blink > 0.01 && mood !== 'happy' && mood !== 'celebrate' && mood !== 'dizzy' && mood !== 'proud' && mood !== 'vibing' && mood !== 'yawn' && mood !== 'cool') {
    const factor = 1 - blink * 0.9;
    base.openL = Math.max(0.08, base.openL * factor);
    if (mood !== 'wink') {
      base.openR = Math.max(0.08, base.openR * factor);
    }
  }
  return base;
}

export function createSpiritSpringState(initial?: SpiritPose): SpiritSpringState {
  const pose = initial ?? spiritTargetPose('curious');
  const state = {} as SpiritSpringState;
  for (const key of POSE_KEYS) {
    state[key] = { value: pose[key], velocity: 0 };
  }
  return state;
}

export function stepSpringChannel(
  channel: SpiritSpringChannel,
  target: number,
  dt: number,
  stiffness: number,
  damping: number,
): SpiritSpringChannel {
  const stepDt = clamp(dt, 0.001, 0.05);
  const force = (target - channel.value) * stiffness;
  const accel = force - channel.velocity * damping;
  const velocity = channel.velocity + accel * stepDt;
  const value = channel.value + velocity * stepDt;
  return { value, velocity };
}

export function stepSpiritSpring(
  state: SpiritSpringState,
  target: SpiritPose,
  dt: number,
  mood: SpiritMood,
): { state: SpiritSpringState; pose: SpiritPose; settled: boolean } {
  const energetic = mood === 'squish' || mood === 'surprised' || mood === 'celebrate' || mood === 'dizzy';
  const stiffness = mood === 'sleepy' ? 95 : energetic ? 270 : 185;
  const damping = mood === 'sleepy' ? 17 : energetic ? 19 : 21;
  const next = {} as SpiritSpringState;
  const pose = {} as SpiritPose;
  let settled = true;
  for (const key of POSE_KEYS) {
    const isLid = key === 'openL' || key === 'openR' || key === 'lidTopL' || key === 'lidTopR' || key === 'lidTiltL' || key === 'lidTiltR';
    const channelStiffness = isLid ? stiffness * 1.25 : stiffness;
    const channelDamping = isLid ? damping * 1.15 : damping;
    const updated = stepSpringChannel(state[key], target[key], dt, channelStiffness, channelDamping);
    next[key] = updated;
    pose[key] = updated.value;
    if (Math.abs(updated.value - target[key]) > 0.004 || Math.abs(updated.velocity) > 0.01) {
      settled = false;
    }
  }
  return { state: next, pose, settled };
}
