import type { SpiritMood } from './ball-spirit';
import type { WeatherSnapshot } from './api';
import {
  defaultSpiritProactiveConfig,
  type SpiritAccessory,
  type SpiritPersona,
  type SpiritProactiveConfig,
  type SpiritStats,
} from './types';

export type SpiritBubbleKind =
  | 'due-soon'
  | 'overdue'
  | 'focus-done'
  | 'task-done'
  | 'all-clear'
  | 'weather'
  | 'greeting'
  | 'wake'
  | 'pet'
  | 'rest';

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
  /** 仅提醒一次模式下已催促过的逾期计数签名 */
  lastOverdueSig?: string;
  /** 上次天气主动播报的时间戳 */
  lastWeatherAt: number;
  /** 上次播报天气的关键签名（如 city|kind|advice） */
  lastWeatherKey: string;
  /** 已播报过的时段问候键（如 2026-12-10:morning） */
  greetedSlots: Record<string, true>;
  /** 上次唤醒问候时间戳 */
  lastWakeAt: number;
  /** 上次久坐/喝水关怀时间戳 */
  lastRestAt?: number;
  /** 上次任意主动冒泡的时间戳（避免短时间连续轰炸） */
  lastBubbleAt: number;
}

export function createSpiritMemory(): SpiritMemory {
  return {
    announcedDue: {},
    lastOverdueAt: 0,
    lastOverdueSig: '',
    lastWeatherAt: 0,
    lastWeatherKey: '',
    greetedSlots: {},
    lastWakeAt: 0,
    lastRestAt: 0,
    lastBubbleAt: 0,
  };
}

export const SPIRIT_SYSTEM_IDLE_DROWSY_MS = 3 * 60_000;
export const SPIRIT_OVERDUE_COOLDOWN_MS = 30 * 60_000;
export const SPIRIT_WEATHER_COOLDOWN_MS = 4 * 60 * 60_000;
export const SPIRIT_WAKE_COOLDOWN_MS = 20 * 60_000;
export const SPIRIT_GLOBAL_MIN_GAP_MS = 90_000;

export const SPIRIT_PERSONAS: readonly { id: SpiritPersona; label: string; tag: string; sample: string }[] = [
  { id: 'scholar', label: '温润书童', tag: '温和纸笺风', sample: '今日还有 2 项待办，缓步推进即可。' },
  { id: 'cheerful', label: '元气搭档', tag: '活泼爱鼓励', sample: '冲鸭！搞定这一条就能早点收工啦～' },
  { id: 'concise', label: '冷静效率', tag: '极简只报重点', sample: '15 分钟后截止：提交周报。' },
  { id: 'strict', label: '毒舌督工', tag: '专治拖延症', sample: '还摸鱼呢？逾期 2 项都快长草了。' },
];

export const SPIRIT_ACCESSORIES: readonly { id: SpiritAccessory; label: string }[] = [
  { id: 'none', label: '无配饰' },
  { id: 'sprout', label: '嫩芽' },
  { id: 'headphones', label: '耳机' },
  { id: 'glasses', label: '墨镜' },
  { id: 'crown', label: '小冠' },
  { id: 'ribbon', label: '蝴蝶结' },
];

export interface SpiritLevelInfo {
  level: number;
  title: string;
  score: number;
  nextScore: number | null;
  progress: number;
}

const SPIRIT_LEVELS = [
  { level: 1, title: '初砚纸灵', min: 0 },
  { level: 2, title: '墨韵小童', min: 80 },
  { level: 3, title: '案头知己', min: 260 },
  { level: 4, title: '司辰墨客', min: 650 },
  { level: 5, title: '掌笺仙吏', min: 1400 },
] as const;

export function resolveSpiritLevel(stats?: Partial<SpiritStats> | null): SpiritLevelInfo {
  const completed = Math.max(0, stats?.totalCompleted ?? 0);
  const focusMinutes = Math.max(0, stats?.totalFocusMinutes ?? 0);
  const pets = Math.max(0, stats?.totalPets ?? 0);
  const score = completed * 10 + Math.floor(focusMinutes / 5) * 4 + pets * 2;
  let currentIdx = 0;
  for (let i = SPIRIT_LEVELS.length - 1; i >= 0; i -= 1) {
    if (score >= SPIRIT_LEVELS[i].min) {
      currentIdx = i;
      break;
    }
  }
  const cur = SPIRIT_LEVELS[currentIdx];
  const next = SPIRIT_LEVELS[currentIdx + 1] ?? null;
  const progress = next
    ? Math.max(0, Math.min(1, (score - cur.min) / Math.max(1, next.min - cur.min)))
    : 1;
  return {
    level: cur.level,
    title: cur.title,
    score,
    nextScore: next ? next.min : null,
    progress,
  };
}

export function resolveSpiritProactiveConfig(raw?: Partial<SpiritProactiveConfig> | null): SpiritProactiveConfig {
  return {
    ...defaultSpiritProactiveConfig,
    ...(raw ?? {}),
  };
}

function parseMinutesOfDay(hhmm: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function isInQuietHours(now: Date, config: SpiritProactiveConfig): boolean {
  if (!config.quietHoursEnabled) return false;
  const start = parseMinutesOfDay(config.quietStart);
  const end = parseMinutesOfDay(config.quietEnd);
  if (start === null || end === null || start === end) return false;
  const cur = now.getHours() * 60 + now.getMinutes();
  return start < end ? (cur >= start && cur < end) : (cur >= start || cur < end);
}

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
  persona?: SpiritPersona;
  proactiveConfig?: Partial<SpiritProactiveConfig> | null;
  /** 连续操作电脑的活跃时长（毫秒），用于久坐起身关怀 */
  activeWorkMs?: number;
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

function bubbleMs(cfg: SpiritProactiveConfig, boostMs = 0): number {
  const base = Math.max(2, Math.min(15, cfg.bubbleDurationSeconds || 5)) * 1000;
  return Math.max(base, base + boostMs);
}

function locationShortName(weather: WeatherSnapshot): string {
  return weather.resolvedName || weather.city;
}

/**
 * 定时巡检是否需要由纸灵主动冒出一个轻提醒气泡（遵循自定义时间/间隔/免打扰时段与冷却预算）。
 */
export function evaluateProactiveSpiritSpeech(
  ctx: SpiritCompanionContext,
  memory: SpiritMemory,
): { speech: SpiritSpeech; nextMemory: SpiritMemory } | null {
  const nowMs = ctx.now.getTime();
  const cfg = resolveSpiritProactiveConfig(ctx.proactiveConfig);
  const persona: SpiritPersona = ctx.persona ?? 'scholar';

  if (isInQuietHours(ctx.now, cfg)) return null;

  const minGapMs = Math.max(1, cfg.minGapMinutes) * 60_000;
  const withinGlobalGap = memory.lastBubbleAt > 0 && nowMs - memory.lastBubbleAt < minGapMs;

  // 1. 临期提醒（按自定义提前分钟数，若 > 5 分钟则额外保留 5 分钟紧急档）
  if (cfg.dueSoon && ctx.nextReminder) {
    const remainingMs = ctx.nextReminder.atMs - nowMs;
    const leadMs = Math.max(5, Math.min(60, cfg.dueSoonMinutes)) * 60_000;
    let tier: string | null = null;
    if (remainingMs > 0 && remainingMs <= 5 * 60_000) {
      tier = '5m';
    } else if (leadMs > 5 * 60_000 && remainingMs > 5 * 60_000 && remainingMs <= leadMs) {
      tier = `${cfg.dueSoonMinutes}m`;
    }
    if (tier && (!ctx.focusRunning || tier === '5m')) {
      const announceKey = `${ctx.nextReminder.key}:${tier}`;
      if (!memory.announcedDue[announceKey]) {
        const mins = Math.max(1, Math.ceil(remainingMs / 60_000));
        const subject = clipText(ctx.nextReminder.title, 26);
        const title = persona === 'concise'
          ? `${mins} 分钟后截止：${subject}`
          : persona === 'strict'
            ? `只剩 ${mins} 分钟啦，快搞定：${subject}`
            : persona === 'cheerful'
              ? `还有 ${mins} 分钟就要到点啦：${subject}`
              : `还有 ${mins} 分钟：${subject}`;
        const speech: SpiritSpeech = {
          id: `due:${announceKey}:${nowMs}`,
          kind: 'due-soon',
          mood: 'surprised',
          title,
          meta: '纸灵 · 临期提醒',
          countText: ctx.pendingCount > 0 ? `待办 ${ctx.pendingCount} 项` : undefined,
          urgent: tier === '5m',
          durationMs: bubbleMs(cfg, 1500),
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

  // 2. 逾期复催（支持 0 = 仅提醒一次，或按自定义分钟间隔）
  if (cfg.overdue && ctx.overdueCount > 0) {
    const overdueSig = `${ctx.todayKey}:${ctx.overdueCount}:${ctx.firstOverdueTitle ?? ''}`;
    const shouldTrigger = cfg.overdueIntervalMinutes === 0
      ? memory.lastOverdueSig !== overdueSig
      : (memory.lastOverdueAt === 0 || nowMs - memory.lastOverdueAt >= cfg.overdueIntervalMinutes * 60_000);
    if (shouldTrigger) {
      const subject = ctx.firstOverdueTitle ? `：${clipText(ctx.firstOverdueTitle, 22)}` : '';
      const title = persona === 'concise'
        ? `已逾期 ${ctx.overdueCount} 项${subject}`
        : persona === 'strict'
          ? `已经逾期 ${ctx.overdueCount} 项了，别再拖啦${subject}`
          : persona === 'cheerful'
            ? `叮咚~ 有 ${ctx.overdueCount} 项逾期等你收尾${subject}`
            : `有 ${ctx.overdueCount} 项待办已逾期${subject}`;
      const speech: SpiritSpeech = {
        id: `overdue:${nowMs}`,
        kind: 'overdue',
        mood: 'worried',
        title,
        meta: '纸灵 · 逾期提醒',
        countText: '点击悬笺球处理',
        urgent: true,
        durationMs: bubbleMs(cfg, 1500),
      };
      return {
        speech,
        nextMemory: {
          ...memory,
          lastOverdueAt: nowMs,
          lastOverdueSig: overdueSig,
          lastBubbleAt: nowMs,
        },
      };
    }
  }

  // 3. 久坐/喝水健康关怀（连续活跃达到设定间隔触发）
  if (cfg.rest && cfg.restIntervalMinutes > 0 && (ctx.activeWorkMs ?? 0) >= cfg.restIntervalMinutes * 60_000) {
    const restCooldownMs = cfg.restIntervalMinutes * 60_000;
    const lastRest = memory.lastRestAt ?? 0;
    if (nowMs - lastRest >= restCooldownMs) {
      const mins = cfg.restIntervalMinutes;
      const title = persona === 'concise'
        ? `已连续操作 ${mins} 分钟，建议起身活动并补水。`
        : persona === 'strict'
          ? `坐满 ${mins} 分钟一动不动了！快起身喝口水、转转脖子。`
          : persona === 'cheerful'
            ? `辛苦啦！已经连续工作 ${mins} 分钟，起来伸个大懒腰喝口水吧～`
            : `案头久坐已满 ${mins} 分钟，不妨起身远眺片刻、饮茶润喉。`;
      const speech: SpiritSpeech = {
        id: `rest:${nowMs}`,
        kind: 'rest',
        mood: 'curious',
        title,
        meta: '纸灵 · 久坐关怀',
        countText: `连续 ${mins} 分钟`,
        durationMs: bubbleMs(cfg, 1000),
      };
      return {
        speech,
        nextMemory: {
          ...memory,
          lastRestAt: nowMs,
          lastBubbleAt: nowMs,
        },
      };
    }
  }

  // 4. 区县精准天气主动播报
  if (cfg.weather && ctx.weather) {
    const w = ctx.weather;
    const placeName = locationShortName(w);
    const weatherSig = `${placeName}|${w.kind}|${w.advice ?? ''}`;
    const hasAlert = Boolean(w.advice || w.precipitationProbability >= 50 || w.kind === 'rain' || w.kind === 'snow' || w.kind === 'thunder');
    const dueForReport = memory.lastWeatherAt === 0 || nowMs - memory.lastWeatherAt >= SPIRIT_WEATHER_COOLDOWN_MS;
    const alertChanged = hasAlert && weatherSig !== memory.lastWeatherKey;
    if (dueForReport || alertChanged) {
      const temp = Math.round(w.temperature);
      const minT = Math.round(w.tempMin);
      const maxT = Math.round(w.tempMax);
      const body = w.advice
        ? `${placeName} ${w.condition} ${temp}°C · ${w.advice}`
        : `${placeName} ${w.condition} ${temp}°C（${minT}° ~ ${maxT}°）`;
      const speech: SpiritSpeech = {
        id: `weather:${nowMs}`,
        kind: 'weather',
        mood: w.kind === 'rain' || w.kind === 'thunder' ? 'curious' : 'happy',
        title: body,
        meta: '纸灵 · 天气',
        countText: w.precipitationProbability >= 30 ? `降水 ${w.precipitationProbability}%` : undefined,
        durationMs: bubbleMs(cfg, 1000),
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

  // 5. 晨/午/晚、节气与调休问候（每时段每天最多 1 次）
  const slot = cfg.greeting ? dayGreetingSlot(ctx.now.getHours()) : null;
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
        line = persona === 'concise'
          ? `${prefix}今日待办 ${ctx.todayCount} 项。`
          : persona === 'strict'
            ? (ctx.todayCount > 0 ? `${prefix}早安，今天有 ${ctx.todayCount} 项待办，趁精神好先啃最难的！` : `${prefix}早安，今日清单空着，别忘了规划重点。`)
            : persona === 'cheerful'
              ? (ctx.todayCount > 0 ? `${prefix}早安呀！今天有 ${ctx.todayCount} 项待办，一起元气推进吧～` : `${prefix}早安！今天日程好轻松，保持好心情～`)
              : (ctx.todayCount > 0 ? `${prefix}早安，今天有 ${ctx.todayCount} 项待办，一步一步来。` : `${prefix}早安，今天暂时没有紧急排期，保持好节奏。`);
      } else if (slot === 'noon') {
        line = persona === 'concise'
          ? `${prefix}午间小结：已完成 ${ctx.doneTodayCount} 项，余 ${ctx.todayCount} 项。`
          : ctx.doneTodayCount > 0
            ? `${prefix}午安，上午已完成 ${ctx.doneTodayCount} 项，记得歇歇眼吃午饭。`
            : `${prefix}中午啦，适当放松一下眼睛再继续吧。`;
      } else {
        line = persona === 'concise'
          ? `${prefix}今日已完成 ${ctx.doneTodayCount} 项，剩余 ${ctx.todayCount} 项。`
          : ctx.todayCount === 0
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
        durationMs: bubbleMs(cfg, 500),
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

export function buildTaskCompleteSpeech(
  doneTodayCount: number,
  remainingTodayCount: number,
  nowMs: number,
  persona: SpiritPersona = 'scholar',
  durationSeconds = 5,
): SpiritSpeech {
  const durationMs = Math.max(2, Math.min(15, durationSeconds)) * 1000;
  if (remainingTodayCount === 0) {
    const title = persona === 'concise'
      ? `今日待办已清零（完成 ${doneTodayCount} 项）。`
      : persona === 'strict'
        ? '难得啊，今天居然全清了！给你点个赞。'
        : persona === 'cheerful'
          ? '耶！今日待办全部清空，今晚可以安心玩耍啦！'
          : '今日待办全部清零啦，干得漂亮！';
    return {
      id: `all-clear:${nowMs}`,
      kind: 'all-clear',
      mood: 'celebrate',
      title,
      meta: '纸灵 · 今日清空',
      countText: doneTodayCount > 0 ? `今日已完成 ${doneTodayCount} 项` : undefined,
      durationMs: durationMs + 1000,
    };
  }
  const title = persona === 'concise'
    ? `已完成 1 项，剩余 ${remainingTodayCount} 项。`
    : persona === 'strict'
      ? `又勾掉一项，不错，还剩 ${remainingTodayCount} 项继续冲！`
      : persona === 'cheerful'
        ? `太棒啦！再完成 ${remainingTodayCount} 项就能全清咯～`
        : `搞定一项！今天还有 ${remainingTodayCount} 项待办。`;
  return {
    id: `task-done:${nowMs}`,
    kind: 'task-done',
    mood: 'celebrate',
    title,
    meta: '纸灵 · 进度更新',
    countText: doneTodayCount > 0 ? `今日已完成 ${doneTodayCount} 项` : undefined,
    durationMs,
  };
}

export function buildFocusFinishedSpeech(
  minutes: number,
  nowMs: number,
  persona: SpiritPersona = 'scholar',
  durationSeconds = 5,
): SpiritSpeech {
  const title = persona === 'concise'
    ? `专注 ${minutes} 分钟已结束，建议休息 5 分钟。`
    : persona === 'strict'
      ? `${minutes} 分钟稳稳拿下！离座喝水拉伸，不许赖在椅子上。`
      : persona === 'cheerful'
        ? `好厉害！${minutes} 分钟专注达成，快伸个懒腰奖励一下自己～`
        : `${minutes} 分钟专注达成！站起来伸个懒腰、喝口水吧。`;
  return {
    id: `focus-done:${nowMs}`,
    kind: 'focus-done',
    mood: 'celebrate',
    title,
    meta: '纸灵 · 专注完成',
    focused: true,
    durationMs: Math.max(5000, Math.min(15, durationSeconds) * 1000 + 2000),
  };
}

export function buildWakeSpeech(ctx: SpiritCompanionContext, nowMs: number): SpiritSpeech {
  const persona: SpiritPersona = ctx.persona ?? 'scholar';
  const cfg = resolveSpiritProactiveConfig(ctx.proactiveConfig);
  const hint = ctx.overdueCount > 0
    ? `有 ${ctx.overdueCount} 项待办逾期等着处理哦。`
    : ctx.todayCount > 0
      ? `今天还有 ${ctx.todayCount} 项待办陪你一起完成。`
      : '欢迎回来，随时记下新想法吧。';
  const title = persona === 'concise'
    ? (ctx.overdueCount > 0 ? `已恢复活跃，逾期 ${ctx.overdueCount} 项。` : `已恢复活跃，今日余 ${ctx.todayCount} 项。`)
    : persona === 'strict'
      ? (ctx.overdueCount > 0 ? `终于回来啦！逾期 ${ctx.overdueCount} 项还在等你交代呢。` : `欢迎归位，还有 ${ctx.todayCount} 项待办盯着呢。`)
      : `醒啦！${hint}`;
  return {
    id: `wake:${nowMs}`,
    kind: 'wake',
    mood: 'happy',
    title,
    meta: '纸灵 · 欢迎回来',
    durationMs: bubbleMs(cfg),
  };
}

export function buildPetSpeech(ctx: SpiritCompanionContext, nowMs: number, count: number): SpiritSpeech {
  const persona: SpiritPersona = ctx.persona ?? 'scholar';
  const cfg = resolveSpiritProactiveConfig(ctx.proactiveConfig);
  if (ctx.focusRunning) {
    return {
      id: `pet:${nowMs}`,
      kind: 'pet',
      mood: 'love',
      title: persona === 'strict'
        ? `专注还剩 ${ctx.focusRemaining ?? '一会儿'}，手别乱摸快干活！`
        : `嘿嘿别闹，专注还剩 ${ctx.focusRemaining ?? '一点时间'}，加油！`,
      meta: '纸灵 · 摸头回应',
      focused: true,
      durationMs: bubbleMs(cfg),
    };
  }
  const weatherBit = ctx.weather ? `${locationShortName(ctx.weather)} ${ctx.weather.condition} ${Math.round(ctx.weather.temperature)}°C` : undefined;
  const lines = persona === 'concise'
    ? [
        `在岗中。今日剩余 ${ctx.todayCount} 项，逾期 ${ctx.overdueCount} 项。`,
        weatherBit ? `当前天气：${weatherBit}。` : '按 Ctrl+Alt+N 可随时快记。',
        ctx.nextReminder ? `下个提醒：${clipText(ctx.nextReminder.title, 18)}。` : '暂无即将到期的提醒。',
      ]
    : persona === 'strict'
      ? [
          ctx.overdueCount > 0 ? `别光顾着撸我，那 ${ctx.overdueCount} 条逾期的先清了好不好？` : `摸头管用吗？今天还剩 ${ctx.todayCount} 项等着呢！`,
          weatherBit ? `外面 ${weatherBit}${ctx.weather?.advice ? `，${ctx.weather.advice}` : ''}，别忘了照顾自己。` : '行吧给你摸两下，摸完记得继续高效产出！',
          ctx.nextReminder ? `下个提醒「${clipText(ctx.nextReminder.title, 18)}」我替你盯死着呢。` : '今天难得清净，趁机把灵感记下来吧。',
        ]
      : [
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
    durationMs: bubbleMs(cfg),
  };
}

export function buildIdleSpiritHoverSummary(ctx: SpiritCompanionContext): { title: string; meta: string; countText?: string } {
  const weatherText = ctx.weather
    ? `${locationShortName(ctx.weather)} ${ctx.weather.condition} ${Math.round(ctx.weather.temperature)}°C`
    : undefined;
  const lunarText = ctx.lunar?.solarTerm || ctx.lunar?.festivals?.[0] || ctx.lunar?.lunarDate;
  return {
    title: ctx.doneTodayCount > 0 ? `今日待办已清空（完成 ${ctx.doneTodayCount} 项）` : '今日暂无待办，纸灵在岗守候中',
    meta: weatherText ?? (lunarText ? `农历 ${lunarText}` : '纸灵 · 空闲'),
    countText: weatherText && lunarText ? lunarText : '单击展开面板',
  };
}
