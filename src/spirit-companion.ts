import type { SpiritMood } from './ball-spirit';
import type { WeatherSnapshot } from './api';

export type SpiritBubbleKind =
  | 'due-soon'
  | 'overdue'
  | 'focus-done'
  | 'task-done'
  | 'all-clear'
  | 'weather'
  | 'greeting'
  | 'wake'
  | 'pet';

export interface SpiritSpeech {
  id: string;
  kind: SpiritBubbleKind;
  mood: SpiritMood;
  title: string;
  meta: string;
  countText?: string;
  urgent?: boolean;
  focused?: boolean;
  durationMs: number;
}

export interface SpiritMemory {
  /** 已提醒过的临期事件键 -> 触发时间戳 */
  announcedDue: Record<string, number>;
  /** 上次逾期温和催促的时间戳 */
  lastOverdueAt: number;
  /** 上次天气主动播报的时间戳 */
  lastWeatherAt: number;
  /** 上次播报天气的关键签名（如 city|kind|advice） */
  lastWeatherKey: string;
  /** 已播报过的时段问候键（如 2026-12-10:morning） */
  greetedSlots: Record<string, true>;
  /** 上次唤醒问候时间戳 */
  lastWakeAt: number;
  /** 上次任意主动冒泡的时间戳（避免短时间连续轰炸） */
  lastBubbleAt: number;
}

export function createSpiritMemory(): SpiritMemory {
  return {
    announcedDue: {},
    lastOverdueAt: 0,
    lastWeatherAt: 0,
    lastWeatherKey: '',
    greetedSlots: {},
    lastWakeAt: 0,
    lastBubbleAt: 0,
  };
}

export const SPIRIT_SYSTEM_IDLE_DROWSY_MS = 3 * 60_000;
export const SPIRIT_OVERDUE_COOLDOWN_MS = 30 * 60_000;
export const SPIRIT_WEATHER_COOLDOWN_MS = 4 * 60 * 60_000;
export const SPIRIT_WAKE_COOLDOWN_MS = 20 * 60_000;
export const SPIRIT_GLOBAL_MIN_GAP_MS = 90_000;

export interface SpiritReminderHint {
  key: string;
  title: string;
  atMs: number;
}

export interface SpiritCompanionContext {
  now: Date;
  todayKey: string;
  pendingCount: number;
  todayCount: number;
  doneTodayCount: number;
  overdueCount: number;
  firstOverdueTitle?: string;
  nextReminder?: SpiritReminderHint;
  focusRunning: boolean;
  focusRemaining?: string;
  weather?: WeatherSnapshot | null;
  lunar?: { lunarDate?: string; solarTerm?: string; festivals?: string[] };
  workStatus?: 'makeup' | 'holiday' | 'weekend' | 'workday';
}

function clipText(text: string, limit = 24): string {
  const clean = text.trim().replace(/\s+/g, ' ');
  const chars = [...clean];
  return chars.length > limit ? `${chars.slice(0, limit - 1).join('')}…` : clean;
}

export function dayGreetingSlot(hour: number): 'morning' | 'noon' | 'evening' | null {
  if (hour >= 7 && hour < 11) return 'morning';
  if (hour >= 12 && hour < 14) return 'noon';
  if (hour >= 18 && hour < 22) return 'evening';
  return null;
}

/**
 * 定时巡检是否需要由纸灵主动冒出一个轻提醒气泡（遵循严格冷却与免轰炸预算）。
 * 返回新的气泡及更新后的记忆快照；无需冒泡时返回 null。
 */
export function evaluateProactiveSpiritSpeech(
  ctx: SpiritCompanionContext,
  memory: SpiritMemory,
): { speech: SpiritSpeech; nextMemory: SpiritMemory } | null {
  const nowMs = ctx.now.getTime();
  // 专注计时期间默认静默，除 5 分钟内临期提醒外不打断。
  const withinGlobalGap = memory.lastBubbleAt > 0 && nowMs - memory.lastBubbleAt < SPIRIT_GLOBAL_MIN_GAP_MS;

  // 1. 临期提醒（15 分钟档 & 5 分钟档，各提醒一次）
  if (ctx.nextReminder) {
    const remainingMs = ctx.nextReminder.atMs - nowMs;
    const tier = remainingMs > 0 && remainingMs <= 5 * 60_000
      ? '5m'
      : remainingMs > 5 * 60_000 && remainingMs <= 15 * 60_000
        ? '15m'
        : null;
    if (tier && (!ctx.focusRunning || tier === '5m')) {
      const announceKey = `${ctx.nextReminder.key}:${tier}`;
      if (!memory.announcedDue[announceKey]) {
        const mins = Math.max(1, Math.ceil(remainingMs / 60_000));
        const speech: SpiritSpeech = {
          id: `due:${announceKey}:${nowMs}`,
          kind: 'due-soon',
          mood: 'surprised',
          title: `还有 ${mins} 分钟：${clipText(ctx.nextReminder.title, 26)}`,
          meta: '纸灵 · 临期提醒',
          countText: ctx.pendingCount > 0 ? `待办 ${ctx.pendingCount} 项` : undefined,
          urgent: tier === '5m',
          durationMs: 7_500,
        };
        return {
          speech,
          nextMemory: {
            ...memory,
            announcedDue: { ...memory.announcedDue, [announceKey]: nowMs },
            lastBubbleAt: nowMs,
          },
        };
      }
    }
  }

  if (ctx.focusRunning || withinGlobalGap) return null;

  // 2. 逾期未处理温和复催（每 30 分钟最多轻拍一次）
  if (ctx.overdueCount > 0 && nowMs - memory.lastOverdueAt >= SPIRIT_OVERDUE_COOLDOWN_MS) {
    const subject = ctx.firstOverdueTitle ? `：${clipText(ctx.firstOverdueTitle, 22)}` : '';
    const speech: SpiritSpeech = {
      id: `overdue:${nowMs}`,
      kind: 'overdue',
      mood: 'worried',
      title: `有 ${ctx.overdueCount} 项待办已逾期${subject}`,
      meta: '纸灵 · 逾期提醒',
      countText: '点击悬笺球处理',
      urgent: true,
      durationMs: 7_500,
    };
    return {
      speech,
      nextMemory: {
        ...memory,
        lastOverdueAt: nowMs,
        lastBubbleAt: nowMs,
      },
    };
  }

  // 3. 天气主动提示（降雨/降雪/高低温预警或 4 小时首报）
  if (ctx.weather) {
    const w = ctx.weather;
    const weatherSig = `${w.city}|${w.kind}|${w.advice ?? ''}`;
    const hasAlert = Boolean(w.advice || w.precipitationProbability >= 50 || w.kind === 'rain' || w.kind === 'snow' || w.kind === 'thunder');
    const dueForReport = memory.lastWeatherAt === 0 || nowMs - memory.lastWeatherAt >= SPIRIT_WEATHER_COOLDOWN_MS;
    const alertChanged = hasAlert && weatherSig !== memory.lastWeatherKey;
    if (dueForReport || alertChanged) {
      const temp = Math.round(w.temperature);
      const minT = Math.round(w.tempMin);
      const maxT = Math.round(w.tempMax);
      const body = w.advice
        ? `${w.city} ${w.condition} ${temp}°C · ${w.advice}`
        : `${w.city}当前 ${w.condition} ${temp}°C（${minT}° ~ ${maxT}°）`;
      const speech: SpiritSpeech = {
        id: `weather:${nowMs}`,
        kind: 'weather',
        mood: w.kind === 'rain' || w.kind === 'thunder' ? 'curious' : 'happy',
        title: body,
        meta: '纸灵 · 天气',
        countText: w.precipitationProbability >= 30 ? `降水 ${w.precipitationProbability}%` : undefined,
        durationMs: 7_000,
      };
      return {
        speech,
        nextMemory: {
          ...memory,
          lastWeatherAt: nowMs,
          lastWeatherKey: weatherSig,
          lastBubbleAt: nowMs,
        },
      };
    }
  }

  // 4. 晨/午/晚、节气与调休问候（每时段每天最多 1 次）
  const slot = dayGreetingSlot(ctx.now.getHours());
  if (slot) {
    const slotKey = `${ctx.todayKey}:${slot}`;
    if (!memory.greetedSlots[slotKey]) {
      const solarTerm = ctx.lunar?.solarTerm;
      const festival = ctx.lunar?.festivals?.[0];
      const prefix = festival
        ? `${festival}安康！`
        : solarTerm
          ? `今日${solarTerm}，`
          : ctx.workStatus === 'makeup'
            ? '今天是调休补班日，辛苦啦！'
            : '';
      let line = '';
      if (slot === 'morning') {
        line = ctx.todayCount > 0
          ? `${prefix}早安，今天有 ${ctx.todayCount} 项待办，一步一步来。`
          : `${prefix}早安，今天暂时没有紧急排期，保持好节奏。`;
      } else if (slot === 'noon') {
        line = ctx.doneTodayCount > 0
          ? `${prefix}午安，上午已完成 ${ctx.doneTodayCount} 项，记得歇歇眼吃午饭。`
          : `${prefix}中午啦，适当放松一下眼睛再继续吧。`;
      } else {
        line = ctx.todayCount === 0
          ? `${prefix}傍晚好，今日待办已清空，下班好好放松！`
          : `${prefix}傍晚好，今天还有 ${ctx.todayCount} 项待收尾，别忘啦。`;
      }
      const metaTag = festival || solarTerm || (ctx.workStatus === 'makeup' ? '补班日' : '纸灵 · 问候');
      const speech: SpiritSpeech = {
        id: `greet:${slotKey}`,
        kind: 'greeting',
        mood: 'happy',
        title: line,
        meta: metaTag.startsWith('纸灵') ? metaTag : `纸灵 · ${metaTag}`,
        countText: ctx.lunar?.lunarDate,
        durationMs: 6_500,
      };
      return {
        speech,
        nextMemory: {
          ...memory,
          greetedSlots: { ...memory.greetedSlots, [slotKey]: true },
          lastBubbleAt: nowMs,
        },
      };
    }
  }

  return null;
}

export function buildTaskCompleteSpeech(doneTodayCount: number, remainingTodayCount: number, nowMs: number): SpiritSpeech {
  if (remainingTodayCount === 0) {
    return {
      id: `all-clear:${nowMs}`,
      kind: 'all-clear',
      mood: 'celebrate',
      title: '今日待办全部清零啦，干得漂亮！',
      meta: '纸灵 · 今日清空',
      countText: doneTodayCount > 0 ? `今日已完成 ${doneTodayCount} 项` : undefined,
      durationMs: 6_000,
    };
  }
  return {
    id: `task-done:${nowMs}`,
    kind: 'task-done',
    mood: 'celebrate',
    title: `搞定一项！今天还有 ${remainingTodayCount} 项待办。`,
    meta: '纸灵 · 进度更新',
    countText: doneTodayCount > 0 ? `今日已完成 ${doneTodayCount} 项` : undefined,
    durationMs: 5_000,
  };
}

export function buildFocusFinishedSpeech(minutes: number, nowMs: number): SpiritSpeech {
  return {
    id: `focus-done:${nowMs}`,
    kind: 'focus-done',
    mood: 'celebrate',
    title: `${minutes} 分钟专注达成！站起来伸个懒腰、喝口水吧。`,
    meta: '纸灵 · 专注完成',
    focused: true,
    durationMs: 8_000,
  };
}

export function buildWakeSpeech(ctx: SpiritCompanionContext, nowMs: number): SpiritSpeech {
  const hint = ctx.overdueCount > 0
    ? `有 ${ctx.overdueCount} 项待办逾期等着处理哦。`
    : ctx.todayCount > 0
      ? `今天还有 ${ctx.todayCount} 项待办陪你一起完成。`
      : '欢迎回来，随时记下新想法吧。';
  return {
    id: `wake:${nowMs}`,
    kind: 'wake',
    mood: 'happy',
    title: `醒啦！${hint}`,
    meta: '纸灵 · 欢迎回来',
    durationMs: 4_800,
  };
}

export function buildPetSpeech(ctx: SpiritCompanionContext, nowMs: number, count: number): SpiritSpeech {
  if (ctx.focusRunning) {
    return {
      id: `pet:${nowMs}`,
      kind: 'pet',
      mood: 'love',
      title: `嘿嘿别闹，专注还剩 ${ctx.focusRemaining ?? '一点时间'}，加油！`,
      meta: '纸灵 · 摸头回应',
      focused: true,
      durationMs: 4_500,
    };
  }
  const weatherBit = ctx.weather ? `${ctx.weather.city} ${ctx.weather.condition} ${Math.round(ctx.weather.temperature)}°C` : undefined;
  const lines = [
    ctx.overdueCount > 0
      ? `蹭蹭~ 先把逾期的 ${ctx.overdueCount} 件事搞定好不好？`
      : ctx.todayCount > 0
        ? `嘿嘿被摸头啦~ 今天还有 ${ctx.todayCount} 项待办陪着你。`
        : '嘿嘿真舒服~ 今日待办已经清空，可以偷个懒！',
    weatherBit
      ? `蹭蹭~ 外面 ${weatherBit}${ctx.weather?.advice ? `，${ctx.weather.advice}` : ''}。`
      : '蹭蹭~ 有灵感随时点我或者按 Ctrl+Alt+N 记下来哦。',
    ctx.nextReminder
      ? `收到摸头！下个提醒是「${clipText(ctx.nextReminder.title, 18)}」，我会替你盯着。`
      : '电量满满！点击我就能展开纸笺面板。',
  ];
  return {
    id: `pet:${nowMs}`,
    kind: 'pet',
    mood: count % 2 === 0 ? 'love' : 'happy',
    title: lines[count % lines.length],
    meta: '纸灵 · 互动',
    countText: weatherBit,
    durationMs: 5_000,
  };
}

export function buildIdleSpiritHoverSummary(ctx: SpiritCompanionContext): { title: string; meta: string; countText?: string } {
  const weatherText = ctx.weather
    ? `${ctx.weather.city} ${ctx.weather.condition} ${Math.round(ctx.weather.temperature)}°C`
    : undefined;
  const lunarText = ctx.lunar?.solarTerm || ctx.lunar?.festivals?.[0] || ctx.lunar?.lunarDate;
  return {
    title: ctx.doneTodayCount > 0 ? `今日待办已清空（完成 ${ctx.doneTodayCount} 项）` : '今日暂无待办，纸灵在岗守候中',
    meta: weatherText ?? (lunarText ? `农历 ${lunarText}` : '纸灵 · 空闲'),
    countText: weatherText && lunarText ? lunarText : '单击展开面板',
  };
}
