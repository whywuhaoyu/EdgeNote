import type { BallScenario } from './ball-design';

export type SpiritHoverMood = 'happy' | 'wink' | 'star' | 'shy' | 'pout' | 'smug' | 'love' | 'curious';

export type SpiritMood =
  | SpiritHoverMood
  | 'squish'
  | 'focus'
  | 'surprised'
  | 'worried'
  | 'sleepy'
  | 'celebrate'
  | 'dizzy';

export type SpiritMouthKind = 'none' | 'gentle' | 'flat' | 'cat' | 'grin' | 'openO' | 'frown' | 'wavy' | 'smirk';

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
];

export const SPIRIT_IDLE_MICRO_MOODS: readonly SpiritMood[] = ['happy', 'wink', 'pout', 'smug', 'shy'];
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
      return 'cat';
    case 'celebrate':
    case 'star':
      return 'grin';
    case 'focus':
    case 'pout':
      return 'flat';
    case 'smug':
      return 'smirk';
    case 'surprised':
    case 'sleepy':
      return 'openO';
    case 'worried':
      return 'frown';
    case 'squish':
    case 'dizzy':
      return 'wavy';
    case 'shy':
    case 'curious':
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
    tilt: hasPointer ? px * 3.5 : gx * 2,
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
      base.lidBottom = 0.1;
      base.tilt = 4.5 + px * 2.5;
      base.blush = 0.45;
      break;
    case 'star':
      base.openL = 1.16;
      base.openR = 1.16;
      base.widthL = 1.1;
      base.widthR = 1.1;
      base.sparkle = 1;
      base.blush = 0.5;
      break;
    case 'shy':
      base.gazeX = hasPointer ? px * 0.55 : 0.35;
      base.gazeY = hasPointer ? clamp(py * 0.45 + 0.25, -1, 1) : 0.3;
      base.openL = 0.84;
      base.openR = 0.84;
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
      base.widthL = 1.1;
      base.widthR = 1.06;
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
      base.squishX = 1.15;
      base.squishY = 0.82;
      base.tilt = px >= 0 ? -5.5 : 5.5;
      base.blush = 0.38;
      break;
    case 'dizzy':
      base.gazeX = 0;
      base.gazeY = 0;
      base.openL = 1.04;
      base.openR = 0.88;
      base.widthL = 1.06;
      base.widthR = 1.06;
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
      base.squishX = 0.95;
      base.squishY = 1.08;
      base.sparkle = 0.55;
      break;
    case 'worried':
      base.gazeX = hasPointer ? px * 0.5 : gx * 0.3;
      base.gazeY = 0.14;
      base.openL = 1.06;
      base.openR = 1.06;
      base.lidTopL = 0.26;
      base.lidTopR = 0.26;
      base.lidTiltL = -0.88;
      base.lidTiltR = -0.88;
      base.tilt = -2.5;
      break;
    case 'sleepy':
      base.gazeX = 0;
      base.gazeY = 0.34;
      base.openL = 0.92;
      base.openR = 0.92;
      base.widthL = 1.08;
      base.widthR = 1.08;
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
      base.squishX = 1.06;
      base.squishY = 1.04;
      base.blush = 0.88;
      base.sparkle = 1;
      break;
    case 'curious':
    default:
      if (options.scenario === 'upcoming' && !hasPointer) {
        base.gazeX = 0.45;
        base.gazeY = -0.25;
        base.openL = 1.08;
        base.openR = 0.94;
        base.tilt = 3;
      } else if (hasPointer) {
        base.openL = px < -0.15 ? 1.08 : 0.96;
        base.openR = px > 0.15 ? 1.08 : 0.96;
      }
      break;
  }

  if (blink > 0.01 && mood !== 'happy' && mood !== 'celebrate' && mood !== 'dizzy') {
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
