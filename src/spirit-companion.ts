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
  | 'hourly-chime'
  | 'level-up'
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
  /** 已播报过的整点报时键（如 2026-12-10:15） */
  chimeSlots?: Record<string, true>;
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
    chimeSlots: {},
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
  { id: 'catEars', label: '猫耳' },
  { id: 'headphones', label: '耳机' },
  { id: 'glasses', label: '墨镜' },
  { id: 'crown', label: '小冠' },
  { id: 'ribbon', label: '蝴蝶结' },
  { id: 'halo', label: '光环' },
  { id: 'beret', label: '贝雷帽' },
  { id: 'starClip', label: '星发卡' },
];

export function resolveSpiritName(name?: string | null): string {
  const clean = (name ?? '').trim().replace(/\s+/g, ' ');
  if (!clean) return '纸灵';
  return [...clean].slice(0, 10).join('');
}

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

export function resolveSpiritCompanionDays(stats?: Partial<SpiritStats> | null, now = new Date()): number {
  const raw = stats?.firstActiveDate;
  if (!raw) return 0;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!match) return 0;
  const start = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  if (today < start) return 1;
  return Math.floor((today - start) / 86_400_000) + 1;
}

export interface SpiritMilestone {
  id: 'meet' | 'diligent' | 'flow' | 'bond' | 'master';
  label: string;
  requirement: string;
  progressText?: string;
  unlocked: boolean;
}

export function resolveSpiritMilestones(
  stats?: Partial<SpiritStats> | null,
  spiritEnabled = false,
): SpiritMilestone[] {
  const completed = Math.max(0, stats?.totalCompleted ?? 0);
  const focusMinutes = Math.max(0, stats?.totalFocusMinutes ?? 0);
  const pets = Math.max(0, stats?.totalPets ?? 0);
  const level = resolveSpiritLevel(stats).level;
  return [
    {
      id: 'meet',
      label: '初见',
      requirement: '启用纸灵相伴桌面',
      progressText: '启用纸灵',
      unlocked: spiritEnabled || Boolean(stats?.firstActiveDate) || completed > 0 || pets > 0,
    },
    {
      id: 'diligent',
      label: '勤勉',
      requirement: `累计完成 10 项待办（${Math.min(10, completed)}/10）`,
      progressText: `${Math.min(10, completed)}/10`,
      unlocked: completed >= 10,
    },
    {
      id: 'flow',
      label: '心流',
      requirement: `累计专注满 60 分钟（${Math.min(60, focusMinutes)}/60）`,
      progressText: `${Math.min(60, focusMinutes)}/60`,
      unlocked: focusMinutes >= 60,
    },
    {
      id: 'bond',
      label: '贴贴',
      requirement: `摸头互动满 20 次（${Math.min(20, pets)}/20）`,
      progressText: `${Math.min(20, pets)}/20`,
      unlocked: pets >= 20,
    },
    {
      id: 'master',
      label: '满级',
      requirement: '成长至 Lv.5 掌笺仙吏',
      progressText: `Lv.${level}/5`,
      unlocked: level >= 5,
    },
  ];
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
  spiritName?: string | null;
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

function formatHourLabel(hour: number): string {
  if (hour === 0) return '午夜 12 点';
  if (hour < 6) return `凌晨 ${hour} 点`;
  if (hour < 12) return `上午 ${hour} 点`;
  if (hour === 12) return '中午 12 点';
  if (hour < 18) return `下午 ${hour - 12} 点`;
  return `晚上 ${hour - 12} 点`;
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
  const name = resolveSpiritName(ctx.spiritName);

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
          meta: `${name} · 临期提醒`,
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
        meta: `${name} · 逾期提醒`,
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
        meta: `${name} · 久坐关怀`,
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
      const core = w.advice
        ? `${placeName} ${w.condition} ${temp}°C · ${w.advice}`
        : `${placeName} ${w.condition} ${temp}°C（${minT}° ~ ${maxT}°）`;
      const body = persona === 'cheerful'
        ? `天气播报来啦：${core}`
        : persona === 'strict'
          ? (w.advice ? `出门留心点：${core}` : `当前 ${core}，别找天气借口拖延。`)
          : core;
      const speech: SpiritSpeech = {
        id: `weather:${nowMs}`,
        kind: 'weather',
        mood: w.kind === 'rain' || w.kind === 'thunder' ? 'curious' : 'happy',
        title: body,
        meta: `${name} · 天气`,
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

  // 5. 晨/午/晚、节气与调休问候（每时段每天最多 1 次，4 种性格完整差异化）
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
          : persona === 'strict'
            ? (ctx.doneTodayCount > 0 ? `${prefix}上午拿下了 ${ctx.doneTodayCount} 项，还算在线！吃完午饭继续冲剩余 ${ctx.todayCount} 项。` : `${prefix}都中午了还没开张呢？快干饭回血，下午把进度追回来！`)
            : persona === 'cheerful'
              ? (ctx.doneTodayCount > 0 ? `${prefix}午安呀！上午已经搞定 ${ctx.doneTodayCount} 项啦，快去吃顿好的充充电～` : `${prefix}午安！先去好好吃午饭、闭眼歇会儿，下午再元气出发～`)
              : (ctx.doneTodayCount > 0 ? `${prefix}午安，上午已完成 ${ctx.doneTodayCount} 项，记得歇歇眼吃午饭。` : `${prefix}中午啦，适当放松一下眼睛再继续吧。`);
      } else {
        line = persona === 'concise'
          ? `${prefix}今日已完成 ${ctx.doneTodayCount} 项，剩余 ${ctx.todayCount} 项。`
          : persona === 'strict'
            ? (ctx.todayCount === 0 ? `${prefix}今天竟然全清空了，准你体面收工！` : `${prefix}天都快黑了还有 ${ctx.todayCount} 项挂着，赶紧收尾别留给明天！`)
            : persona === 'cheerful'
              ? (ctx.todayCount === 0 ? `${prefix}傍晚好呀！今日待办全部清空，今晚尽情享受自由时光～` : `${prefix}傍晚好～今天只剩 ${ctx.todayCount} 项小尾巴啦，搞定就能舒心收工！`)
              : (ctx.todayCount === 0 ? `${prefix}傍晚好，今日待办已清空，下班好好放松！` : `${prefix}傍晚好，今天还有 ${ctx.todayCount} 项待收尾，别忘啦。`);
      }
      const metaTag = festival || solarTerm || (ctx.workStatus === 'makeup' ? '补班日' : '问候');
      const speech: SpiritSpeech = {
        id: `greet:${slotKey}`,
        kind: 'greeting',
        mood: 'happy',
        title: line,
        meta: `${name} · ${metaTag}`,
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

  // 6. 整点轻报时（可选开关，整点后 5 分钟内温和触发一次，防止时间流逝无感）
  if (cfg.hourlyChime && ctx.now.getMinutes() <= 5) {
    const hour = ctx.now.getHours();
    const chimeKey = `${ctx.todayKey}:${hour}`;
    const chimes = memory.chimeSlots ?? {};
    if (!chimes[chimeKey]) {
      const clock = formatHourLabel(hour);
      const title = persona === 'concise'
        ? `整点提示：${clock}，今日余 ${ctx.todayCount} 项。`
        : persona === 'strict'
          ? `${clock}整了！这一小时产出怎么样，还有 ${ctx.todayCount} 项等着收割呢。`
          : persona === 'cheerful'
            ? `当当当～${clock}啦！喝口水眨眨眼，${ctx.todayCount > 0 ? `还剩 ${ctx.todayCount} 项一起加油～` : '今天状态超轻松！'}`
            : `已至${clock}，${ctx.todayCount > 0 ? `今日尚余 ${ctx.todayCount} 项待办，松弛有度即可。` : '案头清静，顺心自在。'}`;
      const speech: SpiritSpeech = {
        id: `chime:${chimeKey}`,
        kind: 'hourly-chime',
        mood: 'wink',
        title,
        meta: `${name} · 整点报时`,
        countText: `${String(hour).padStart(2, '0')}:00`,
        durationMs: bubbleMs(cfg),
      };
      return {
        speech,
        nextMemory: {
          ...memory,
          chimeSlots: { ...chimes, [chimeKey]: true },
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
  spiritName?: string | null,
): SpiritSpeech {
  const name = resolveSpiritName(spiritName);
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
      meta: `${name} · 今日清空`,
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
    meta: `${name} · 进度更新`,
    countText: doneTodayCount > 0 ? `今日已完成 ${doneTodayCount} 项` : undefined,
    durationMs,
  };
}

export function buildFocusFinishedSpeech(
  minutes: number,
  nowMs: number,
  persona: SpiritPersona = 'scholar',
  durationSeconds = 5,
  spiritName?: string | null,
): SpiritSpeech {
  const name = resolveSpiritName(spiritName);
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
    meta: `${name} · 专注完成`,
    focused: true,
    durationMs: Math.max(5000, Math.min(15, durationSeconds) * 1000 + 2000),
  };
}

export function buildLevelUpSpeech(
  nextLevel: SpiritLevelInfo,
  nowMs: number,
  persona: SpiritPersona = 'scholar',
  durationSeconds = 6,
  spiritName?: string | null,
): SpiritSpeech {
  const name = resolveSpiritName(spiritName);
  const title = persona === 'concise'
    ? `已晋升至 Lv.${nextLevel.level}「${nextLevel.title}」。`
    : persona === 'strict'
      ? `升级到 Lv.${nextLevel.level}「${nextLevel.title}」啦！继续保持这股效率。`
      : persona === 'cheerful'
        ? `哇塞！我升级成 Lv.${nextLevel.level}「${nextLevel.title}」啦，谢谢你一直带着我成长～`
        : `承蒙相伴，已进阶 Lv.${nextLevel.level}「${nextLevel.title}」，愿续守案头。`;
  return {
    id: `level-up:${nextLevel.level}:${nowMs}`,
    kind: 'level-up',
    mood: 'star',
    title,
    meta: `${name} · 成长进阶`,
    countText: `Lv.${nextLevel.level} ${nextLevel.title}`,
    durationMs: Math.max(5000, Math.min(15, durationSeconds) * 1000 + 1500),
  };
}

export function buildWakeSpeech(ctx: SpiritCompanionContext, nowMs: number): SpiritSpeech {
  const persona: SpiritPersona = ctx.persona ?? 'scholar';
  const cfg = resolveSpiritProactiveConfig(ctx.proactiveConfig);
  const name = resolveSpiritName(ctx.spiritName);
  const hint = ctx.overdueCount > 0
    ? `有 ${ctx.overdueCount} 项待办逾期等着处理哦。`
    : ctx.todayCount > 0
      ? `今天还有 ${ctx.todayCount} 项待办陪你一起完成。`
      : '欢迎回来，随时记下新想法吧。';
  const title = persona === 'concise'
    ? (ctx.overdueCount > 0 ? `已恢复活跃，逾期 ${ctx.overdueCount} 项。` : `已恢复活跃，今日余 ${ctx.todayCount} 项。`)
    : persona === 'strict'
      ? (ctx.overdueCount > 0 ? `终于回来啦！逾期 ${ctx.overdueCount} 项还在等你交代呢。` : `欢迎归位，还有 ${ctx.todayCount} 项待办盯着呢。`)
      : persona === 'cheerful'
        ? (ctx.overdueCount > 0 ? `哇你回来啦！有 ${ctx.overdueCount} 项逾期等你搭救哦～` : `嘿嘿睡醒啦！${ctx.todayCount > 0 ? `一起把剩下 ${ctx.todayCount} 项搞定吧～` : '今天超级轻松，随时召唤我！'}`)
        : `醒啦！${hint}`;
  return {
    id: `wake:${nowMs}`,
    kind: 'wake',
    mood: 'happy',
    title,
    meta: `${name} · 欢迎回来`,
    durationMs: bubbleMs(cfg),
  };
}

export function buildPetSpeech(
  ctx: SpiritCompanionContext,
  nowMs: number,
  count: number,
  combo = 1,
): SpiritSpeech {
  const persona: SpiritPersona = ctx.persona ?? 'scholar';
  const cfg = resolveSpiritProactiveConfig(ctx.proactiveConfig);
  const name = resolveSpiritName(ctx.spiritName);
  if (ctx.focusRunning) {
    return {
      id: `pet:${nowMs}`,
      kind: 'pet',
      mood: 'love',
      title: persona === 'strict'
        ? `专注还剩 ${ctx.focusRemaining ?? '一会儿'}，手别乱摸快干活！`
        : persona === 'concise'
          ? `专注进行中，剩余 ${ctx.focusRemaining ?? '倒计时'}。`
          : persona === 'cheerful'
            ? `嘿嘿给你一点元气贴贴！专注还剩 ${ctx.focusRemaining ?? '一会儿'}，冲呀～`
            : `嘿嘿别闹，专注还剩 ${ctx.focusRemaining ?? '一点时间'}，加油！`,
      meta: `${name} · 摸头回应`,
      focused: true,
      durationMs: bubbleMs(cfg),
    };
  }
  const weatherBit = ctx.weather ? `${locationShortName(ctx.weather)} ${ctx.weather.condition} ${Math.round(ctx.weather.temperature)}°C` : undefined;

  // 连摸彩蛋（短时间内连续互动 3 次以上触发专属反应）
  if (combo >= 5) {
    const title = persona === 'concise'
      ? `连续互动 ${combo} 次，状态满格。`
      : persona === 'strict'
        ? '够了够了头发都要被你揉乱了！…咳，干活前准你再摸最后一下。'
        : persona === 'cheerful'
          ? '哇啊啊呼噜呼噜开心到起飞啦～今天好运全分给你！'
          : '被连连轻抚得脸都红了，多谢偏爱，今日诸事顺遂。';
    return {
      id: `pet-combo:${nowMs}`,
      kind: 'pet',
      mood: persona === 'strict' ? 'shy' : 'star',
      title,
      meta: `${name} · 连摸彩蛋 ×${combo}`,
      countText: weatherBit,
      durationMs: bubbleMs(cfg, 800),
    };
  }
  if (combo >= 3) {
    const title = persona === 'concise'
      ? '收到连续互动，保持当前节奏。'
      : persona === 'strict'
        ? '摸一次就够了，再摸我要把你的待办标红加急啦！'
        : persona === 'cheerful'
          ? '嘿嘿贴贴三连击！元气值瞬间充到 100% 啦～'
          : '连续轻抚怪痒的，歇口气再继续吧。';
    return {
      id: `pet-combo:${nowMs}`,
      kind: 'pet',
      mood: persona === 'strict' ? 'pout' : 'love',
      title,
      meta: `${name} · 开心贴贴`,
      countText: weatherBit,
      durationMs: bubbleMs(cfg, 400),
    };
  }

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
      : persona === 'cheerful'
        ? [
            ctx.overdueCount > 0
              ? `贴贴收到！先一起把 ${ctx.overdueCount} 条逾期消灭掉，我给你打气～`
              : ctx.todayCount > 0
                ? `哇被摸头啦～今天还剩 ${ctx.todayCount} 项待办，一起轻轻松松拿下！`
                : '呼噜呼噜好舒服～今天待办全清空，快给自己点杯好喝的！',
            weatherBit
              ? `外面现在 ${weatherBit}${ctx.weather?.advice ? `，${ctx.weather.advice}` : ''}，出门记得留意呀～`
              : '灵感闪现的时候点我或者按 Ctrl+Alt+N，秒速帮你接住！',
            ctx.nextReminder
              ? `放心交给我！「${clipText(ctx.nextReminder.title, 18)}」到点我一定喊你～`
              : '元气满格在岗中！点我就能展开纸笺面板。',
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
    meta: `${name} · 互动`,
    countText: weatherBit,
    durationMs: bubbleMs(cfg),
  };
}

export function buildSpiritPreviewSamples(
  persona: SpiritPersona = 'scholar',
  spiritName?: string | null,
): { meta: string; text: string; mood: SpiritMood }[] {
  const name = resolveSpiritName(spiritName);
  const byPersona: Record<SpiritPersona, { tag: string; text: string; mood: SpiritMood }[]> = {
    scholar: [
      { tag: '日常陪伴', text: '今日还有 2 项待办，缓步推进即可。', mood: 'happy' },
      { tag: '临期提醒', text: '还有 15 分钟：提交产品周报，别错过啦。', mood: 'surprised' },
      { tag: '久坐关怀', text: '案头久坐已满 60 分钟，不妨起身远眺片刻、饮茶润喉。', mood: 'curious' },
      { tag: '摸头回应', text: '被连连轻抚得脸都红了，多谢偏爱，今日诸事顺遂。', mood: 'love' },
      { tag: '整点报时', text: '已至下午 3 点，今日尚余 2 项待办，松弛有度即可。', mood: 'wink' },
    ],
    cheerful: [
      { tag: '日常陪伴', text: '冲鸭！搞定这一条就能早点收工啦～', mood: 'happy' },
      { tag: '临期提醒', text: '还有 15 分钟就要到点啦：提交产品周报！', mood: 'surprised' },
      { tag: '专注完成', text: '好厉害！25 分钟专注达成，快伸个懒腰奖励一下自己～', mood: 'celebrate' },
      { tag: '摸头回应', text: '嘿嘿贴贴三连击！元气值瞬间充到 100% 啦～', mood: 'love' },
      { tag: '整点报时', text: '当当当～下午 3 点啦！喝口水眨眨眼，继续元气推进～', mood: 'wink' },
    ],
    concise: [
      { tag: '临期提醒', text: '15 分钟后截止：提交产品周报。', mood: 'surprised' },
      { tag: '逾期提醒', text: '已逾期 1 项：回复客户邮件。', mood: 'worried' },
      { tag: '专注完成', text: '专注 25 分钟已结束，建议休息 5 分钟。', mood: 'focus' },
      { tag: '整点报时', text: '整点提示：下午 3 点，今日余 2 项。', mood: 'curious' },
      { tag: '今日清空', text: '今日待办已清零（完成 5 项）。', mood: 'celebrate' },
    ],
    strict: [
      { tag: '逾期提醒', text: '还摸鱼呢？逾期 2 项都快长草了！', mood: 'worried' },
      { tag: '临期提醒', text: '只剩 15 分钟啦，快搞定：提交产品周报！', mood: 'surprised' },
      { tag: '久坐关怀', text: '坐满 60 分钟一动不动了！快起身喝口水、转转脖子。', mood: 'pout' },
      { tag: '连摸彩蛋', text: '够了够了头发都要被你揉乱了！…咳，准你再摸最后一下。', mood: 'shy' },
      { tag: '今日清空', text: '难得啊，今天居然全清了！给你点个赞。', mood: 'celebrate' },
    ],
  };
  return byPersona[persona].map(item => ({
    meta: `${name} · ${item.tag}`,
    text: item.text,
    mood: item.mood,
  }));
}

export function buildSpiritTaskHoverSpeech(
  ctx: SpiritCompanionContext,
  input: {
    subjectTitle: string;
    scheduleMeta?: string;
    countText?: string;
    urgent?: boolean;
    focused?: boolean;
  },
): { speaker: string; title: string; meta?: string; countText?: string; thought?: boolean } {
  const name = resolveSpiritName(ctx.spiritName);
  const persona: SpiritPersona = ctx.persona ?? 'scholar';
  const subject = clipText(input.subjectTitle, 32);
  const countLine = input.countText ? `${input.countText} · 单击展开处理` : '单击展开纸笺面板';

  if (input.focused) {
    const line = persona === 'concise'
      ? `正在专注「${subject}」。`
      : persona === 'strict'
        ? `专注中！盯紧「${subject}」，别分心乱切窗口。`
        : persona === 'cheerful'
          ? `心流模式全开！正在陪你攻克「${subject}」，加油鸭～`
          : `静心专注「${subject}」中，我替你守着时间。`;
    return {
      speaker: `${name} · 陪你专注`,
      title: line,
      meta: input.scheduleMeta,
      countText: countLine,
    };
  }

  if (input.urgent) {
    const line = persona === 'concise'
      ? `紧急待办：「${subject}」。`
      : persona === 'strict'
        ? `都快火烧眉毛啦！「${subject}」赶紧点开处理掉！`
        : persona === 'cheerful'
          ? `滴滴～「${subject}」正等着你搭救呢，快点我处理吧！`
          : `提醒一下，「${subject}」已经很紧急了，先处理它更稳妥。`;
    return {
      speaker: `${name} · 急事提醒`,
      title: line,
      meta: input.scheduleMeta,
      countText: countLine,
    };
  }

  const line = persona === 'concise'
    ? `下一项：「${subject}」。`
    : persona === 'strict'
      ? `别忘了还有「${subject}」，趁现在顺手推进吧！`
      : persona === 'cheerful'
        ? `记着呢～下一件是「${subject}」，一步步来超轻松！`
        : `记着呢，下一件是「${subject}」，按节奏推进就好。`;
  return {
    speaker: `${name} · 记挂着`,
    title: line,
    meta: input.scheduleMeta,
    countText: countLine,
  };
}

export function buildIdleSpiritHoverSummary(ctx: SpiritCompanionContext): { speaker: string; title: string; meta?: string; countText?: string; thought?: boolean } {
  const name = resolveSpiritName(ctx.spiritName);
  const persona: SpiritPersona = ctx.persona ?? 'scholar';
  const weatherText = ctx.weather
    ? `${locationShortName(ctx.weather)} ${ctx.weather.condition} ${Math.round(ctx.weather.temperature)}°C`
    : undefined;
  const lunarText = ctx.lunar?.solarTerm || ctx.lunar?.festivals?.[0] || ctx.lunar?.lunarDate;
  const line = ctx.doneTodayCount > 0
    ? (persona === 'strict'
        ? `今天已经清空 ${ctx.doneTodayCount} 项了，表现不错，准你摸会鱼。`
        : persona === 'cheerful'
          ? `耶！今日 ${ctx.doneTodayCount} 项全清零啦，我正在桌面开心地晃悠呢～`
          : persona === 'concise'
            ? `今日已完成 ${ctx.doneTodayCount} 项，暂无待办。`
            : `今日 ${ctx.doneTodayCount} 项已全部清零，案头清净，安心歇会儿吧。`)
    : (persona === 'strict'
        ? '今日清单还空着呢，有新想法赶紧记下来别漏了。'
        : persona === 'cheerful'
          ? '今天好轻松呀～有新灵感随时点我或者按 Ctrl+Alt+N 告诉我！'
          : persona === 'concise'
            ? '今日暂无待办，随时可新建纸笺。'
            : '今日暂无待办，我正在案头静静守候着你。');
  return {
    speaker: `${name} · 悠闲守候`,
    title: line,
    meta: weatherText ?? (lunarText ? `农历 ${lunarText}` : undefined),
    countText: weatherText && lunarText ? `农历 ${lunarText} · 单击展开` : '单击展开纸笺面板',
    thought: true,
  };
}
