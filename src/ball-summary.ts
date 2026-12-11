import type { BallDeadlineScenario, BallScenario } from './ball-design';
import type { FloatingIslandDisplay, FloatingIslandShape, IslandPalette, IslandTheme, PriorityLevel } from './types';
import { islandThemes } from './island-appearance';

/** 悬浮球「智能摘要」模式下，只有距截止 <= 60 分钟（或已到期/逾期/专注中）才进入倒计时保护读数。 */
export const SMART_COUNTDOWN_TAKEOVER_MS = 60 * 60_000;

export interface BallActivityReadout {
  kind: 'focus' | 'deadline';
  label: string;
  title: string;
  compactValue: string;
  progress?: number;
  urgent?: boolean;
  phase?: BallDeadlineScenario;
  timerAvailable?: boolean;
}

export interface BallTipCardPayload {
  title: string;
  speaker?: string;
  meta?: string;
  countText?: string;
  paper: string;
  ink: string;
  muted: string;
  border: string;
  accent: string;
  pillBg: string;
  dotColor?: string;
  speech?: boolean;
  thought?: boolean;
}

export interface BallSummaryInput {
  display: FloatingIslandDisplay;
  shape: FloatingIslandShape;
  pendingCount: number;
  hasSubject: boolean;
  isUpcomingFallback: boolean;
  floatIdleEmpty: boolean;
  focusGlance?: Omit<BallActivityReadout, 'phase' | 'timerAvailable'>;
  deadlineGlance?: Omit<BallActivityReadout, 'phase' | 'timerAvailable'>;
  deadlinePhase?: BallDeadlineScenario;
  dueAtMs?: number;
  nowMs: number;
  overdue: boolean;
  hasCountdown: boolean;
}

export interface BallSummaryResult {
  /** 是否应锁定球面读数（屏蔽常态计数徽章与悬停球内切标题） */
  holdReadout: boolean;
  /** 传给 FloatingIslandButton 的活动读数；常态非临期圆球为 undefined，以展示计数/纸灵与悬停摘要 */
  activity?: BallActivityReadout;
  /** 传给球体动效与纸灵的场景状态 */
  scenario: BallScenario;
}

export function isImminentDeadline(dueAtMs: number | undefined, nowMs: number, overdue: boolean): boolean {
  if (overdue) return true;
  if (dueAtMs === undefined) return false;
  return dueAtMs - nowMs <= SMART_COUNTDOWN_TAKEOVER_MS;
}

export function resolveBallSummary(input: BallSummaryInput): BallSummaryResult {
  const {
    display,
    shape,
    pendingCount,
    hasSubject,
    isUpcomingFallback,
    floatIdleEmpty,
    focusGlance,
    deadlineGlance,
    deadlinePhase,
    dueAtMs,
    nowMs,
    overdue,
    hasCountdown,
  } = input;

  if (display === 'count') {
    return {
      holdReadout: false,
      activity: undefined,
      scenario: pendingCount > 0 ? 'idle' : 'empty',
    };
  }

  if (focusGlance) {
    return {
      holdReadout: true,
      activity: { ...focusGlance, timerAvailable: true },
      scenario: 'focus',
    };
  }

  if (deadlinePhase === 'due' || deadlinePhase === 'overdue') {
    return {
      holdReadout: true,
      activity: {
        kind: 'deadline',
        label: deadlinePhase === 'due' ? '已到期' : '已逾期',
        title: deadlinePhase === 'due' ? '已到期' : '已逾期',
        compactValue: deadlinePhase === 'due' ? '到期' : '逾期',
        urgent: true,
        phase: deadlinePhase,
        timerAvailable: true,
      },
      scenario: deadlinePhase,
    };
  }

  const imminent = isImminentDeadline(dueAtMs, nowMs, overdue);
  if (imminent && deadlineGlance) {
    return {
      holdReadout: true,
      activity: {
        ...deadlineGlance,
        phase: deadlinePhase,
        timerAvailable: hasCountdown,
      },
      scenario: deadlinePhase ?? 'idle',
    };
  }

  if (floatIdleEmpty || !hasSubject) {
    return {
      holdReadout: false,
      activity: undefined,
      scenario: pendingCount > 0 ? 'idle' : 'empty',
    };
  }

  if (isUpcomingFallback) {
    return {
      holdReadout: false,
      activity: undefined,
      scenario: 'upcoming',
    };
  }

  // 常态（距截止 > 60 分钟 / 全天 / 无排期）：
  // 圆形/方圆球体交还给未完成计数 + 纸灵 + 悬停标题/浮卡；
  // 宽胶囊球体保留右侧简洁时间胶囊，不锁死标题显示。
  if (shape === 'capsule' && deadlineGlance) {
    return {
      holdReadout: false,
      activity: {
        ...deadlineGlance,
        phase: undefined,
        timerAvailable: false,
      },
      scenario: 'idle',
    };
  }

  return {
    holdReadout: false,
    activity: undefined,
    scenario: 'idle',
  };
}

function parseRgb(hex: string): [number, number, number] {
  const clean = /^#[0-9a-fA-F]{6}$/u.test(hex) ? hex : '#F8F5EB';
  return [
    parseInt(clean.slice(1, 3), 16),
    parseInt(clean.slice(3, 5), 16),
    parseInt(clean.slice(5, 7), 16),
  ];
}

function toHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${clamp(r)}${clamp(g)}${clamp(b)}`;
}

function mixHex(a: string, b: string, ratio: number): string {
  const [ar, ag, ab] = parseRgb(a);
  const [br, bg, bb] = parseRgb(b);
  return toHex(ar + (br - ar) * ratio, ag + (bg - ag) * ratio, ab + (bb - ab) * ratio);
}

function isDarkHex(hex: string): boolean {
  const [r, g, b] = parseRgb(hex);
  return (r * 0.299 + g * 0.587 + b * 0.114) < 132;
}

export function buildBallTipCard({
  title,
  speaker,
  meta,
  countText,
  theme,
  palette,
  priority,
  urgent,
  focused,
  speech,
  thought,
}: {
  title: string;
  speaker?: string;
  meta?: string;
  countText?: string;
  theme: IslandTheme;
  palette?: IslandPalette;
  priority?: PriorityLevel;
  urgent?: boolean;
  focused?: boolean;
  speech?: boolean;
  thought?: boolean;
}): BallTipCardPayload {
  const base = islandThemes[theme] ?? islandThemes.warm;
  const paper = palette?.paper ?? base.paper;
  const ink = palette?.ink ?? base.ink;
  const muted = palette?.muted ?? base.muted;
  const accent = palette?.accent ?? base.accent;
  const dark = isDarkHex(paper);
  const border = palette?.border ?? mixHex(paper, ink, dark ? 0.22 : 0.16);
  const pillBg = palette?.surface ?? mixHex(paper, ink, dark ? 0.12 : 0.065);
  const danger = palette?.danger ?? (dark ? '#F0786C' : '#BE3E34');
  const warning = palette?.warning ?? (dark ? '#E8B36B' : '#B97822');

  let dotColor: string | undefined;
  if (focused) dotColor = accent;
  else if (urgent || priority === 'urgent') dotColor = danger;
  else if (priority === 'important') dotColor = warning;

  return {
    title,
    speaker: speaker?.trim() || undefined,
    meta: meta?.trim() || undefined,
    countText: countText?.trim() || undefined,
    paper,
    ink,
    muted,
    border,
    accent,
    pillBg,
    dotColor,
    speech: speech || undefined,
    thought: thought || undefined,
  };
}
