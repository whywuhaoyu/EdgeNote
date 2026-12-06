import { dateKey, parseDay } from './calendar-utils';

export interface QuickReminderChoice { date: string; time: string }
interface QuickReminder { title: string; choices: QuickReminderChoice[] }

const dayOffsets: Record<string, number> = {
  今天: 0, 今日: 0, 今早: 0, 今晚: 0, 明天: 1, 明日: 1, 明早: 1, 明晚: 1, 后天: 2,
};
const weekdays: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 };
const digits = '零一二三四五六七八九';
const morning = ['早晨', '早上', '上午'];
const evening = ['傍晚', '晚上', '夜里'];
const numberPattern = '[0-9]{1,2}|[零〇一二两三四五六七八九十]{1,3}';
const relativeDay = /^(今天|今日|今早|今晚上?|明天|明日|明早|明晚上?|后天)/u;
const weekday = /^(本|这|下)?(?:周|星期)([一二三四五六日天])/u;
const absoluteDay = /^\d{4}-\d{2}-\d{2}(?!\d)/u;
const monthDay = /^(?<m>[01]?[0-9])月(?<d>[0-3]?[0-9])[日号]/u;
const relativeOffset = /^(?:(?<halfHour>半个?小时)|(?<relHours>[0-9]{1,2}|[一二两三四五六七八九十])(?:(?<plusHalf>个半)?小时)|(?<relMinutes>[0-9]{1,3}|[一二两三四五六七八九十]{1,3})分钟?)后/u;
const reminderRequest = /^(?:请)?提醒我[\s，,：:]*/u;
const periodPattern = '凌晨|早晨|早上|上午|中午|下午|傍晚|晚上|夜里';
const periodPrefix = new RegExp(`^(?:${periodPattern})[\\s，,：:]*`, 'u');
const clockHint = /^[\s0-9０-９零〇一二两三四五六七八九十:：.．点时钟分半刻]+/u;
const clock = new RegExp(
  `^[\\s,，]*(?<period>${periodPattern})?\\s*(?:(?<hour24>[0-9]{1,2}):(?<minute24>[0-9]{2}|[0-9](?=\\s*(?:请)?提醒我))(?![0-9:])|(?<hour>${numberPattern})\\s*(?:点钟?|时)(?:\\s*(?<fraction>半|一刻|三刻)|\\s*(?<minute>${numberPattern})\\s*分钟?)?)`,
  'u',
);

function numberValue(value: string): number {
  if (/^[0-9]+$/.test(value)) return Number(value);
  const normalized = value.replaceAll('〇', '零').replaceAll('两', '二');
  if (normalized.length === 1 && normalized !== '十') return digits.indexOf(normalized);
  if (/^零[一二三四五六七八九]$/u.test(normalized)) return digits.indexOf(normalized[1]);
  const tens = /^([一二三四五六七八九])?十([一二三四五六七八九])?$/u.exec(normalized);
  if (!tens) return -1;
  return (tens[1] ? digits.indexOf(tens[1]) : 1) * 10 + (tens[2] ? digits.indexOf(tens[2]) : 0);
}

function clockHours(hour: number, period: string | undefined, colon: boolean): number[] {
  if (hour < 0 || hour > 23) return [];
  if (!period) {
    if (colon || hour === 0 || hour > 12) return [hour];
    return hour === 12 ? [0, 12] : [hour, hour + 12];
  }
  if (period === '凌晨') return hour === 12 ? [0] : hour <= 5 ? [hour] : [];
  if (morning.includes(period)) return hour <= 12 ? [hour] : [];
  if (period === '中午') return hour >= 11 && hour <= 14 ? [hour] : hour === 1 || hour === 2 ? [hour + 12] : [];
  const afternoon = hour >= 1 && hour < 12 ? hour + 12 : hour;
  if (period === '下午') return afternoon >= 12 ? [afternoon] : [];
  // “晚上十二点”可能指次日零点，留给用户手动选择日期。
  return afternoon >= 17 ? [afternoon] : [];
}

function stripClockHint(text: string) {
  return text.replace(/^[\s，,：:]*/u, '').replace(periodPrefix, '')
    .replace(clockHint, '').replace(/^[\s，,：:]*/u, '');
}

function unresolvedReminder(text: string, withoutRequest: string, dateLength?: number): QuickReminder | null {
  if (dateLength !== undefined) {
    const afterTime = stripClockHint(withoutRequest.slice(dateLength));
    const title = afterTime.replace(reminderRequest, '');
    if (title && title !== afterTime) return { title, choices: [] };
  }
  if (withoutRequest && withoutRequest !== text) return { title: withoutRequest, choices: [] };

  // 末尾独立的「明早九点提醒我」有明确提醒意图，保留事项并让用户选时间。
  const trailing = /^(.+)[，,；;]\s*([^，,；;]+?)\s*提醒我[。！!\s]*$/u.exec(text);
  if (!trailing) return null;
  const when = trailing[2].trim();
  const date = relativeDay.exec(when) ?? weekday.exec(when) ?? absoluteDay.exec(when);
  if (!date) return null;
  const title = trailing[1].trim();
  return title && !stripClockHint(when.slice(date[0].length)) ? { title, choices: [] } : null;
}

/**
 * 识别快记句首排期。未写日期的明确时刻按今天计算。
 */
export function parseQuickReminder(text: string, now = new Date()): QuickReminder | null {
  const input = text.trim();
  const raw = input.replace(reminderRequest, '');
  // 只转换等长的数字和冒号，便于从原文截取标题。
  const normalized = raw.replace(/[０-９：]/gu, char => String.fromCharCode(char.charCodeAt(0) - 0xfee0));
  const relative = relativeDay.exec(normalized);
  const weekly = weekday.exec(normalized);
  const absolute = absoluteDay.exec(normalized);
  const dateMatch = relative ?? weekly ?? absolute;
  if (Number.isNaN(now.getTime())) return null;
  const relSpan = relativeOffset.exec(normalized);
  if (relSpan?.groups) {
    const afterRel = raw.slice(relSpan[0].length).replace(/^[\s，,：:；;。]+/u, '');
    const relTitle = afterRel.replace(reminderRequest, '').trim();
    if (relTitle) {
      let deltaMinutes = 0;
      if (relSpan.groups.halfHour) {
        deltaMinutes = 30;
      } else if (relSpan.groups.relHours) {
        const h = numberValue(relSpan.groups.relHours);
        if (h > 0 && h <= 48) deltaMinutes = h * 60 + (relSpan.groups.plusHalf ? 30 : 0);
      } else if (relSpan.groups.relMinutes) {
        const m = numberValue(relSpan.groups.relMinutes);
        if (m > 0 && m <= 720) deltaMinutes = m;
      }
      if (deltaMinutes > 0) {
        const target = new Date(now.getTime() + deltaMinutes * 60_000);
        return {
          title: relTitle,
          choices: [{
            date: dateKey(target),
            time: `${String(target.getHours()).padStart(2, '0')}:${String(target.getMinutes()).padStart(2, '0')}`,
          }],
        };
      }
    }
  }
  const md = !relative && !weekly && !absolute ? monthDay.exec(normalized) : null;
  const anyDateMatch = dateMatch ?? md;
  const dateLength = anyDateMatch?.[0].length;
  const timeMatch = clock.exec(normalized.slice(dateLength ?? 0));
  if (!timeMatch?.groups) return unresolvedReminder(input, raw, dateLength);
  const { hour24, minute24, hour, fraction, minute, period: typedPeriod } = timeMatch.groups;
  const end = (dateLength ?? 0) + timeMatch[0].length;
  const suffix = raw.slice(end);
  const afterTime = suffix.replace(/^[\s，,：:；;。]+/u, '');
  if (!anyDateMatch && !typedPeriod && hour24 === undefined && raw === input && !reminderRequest.test(afterTime)) return null;
  const title = afterTime.replace(reminderRequest, '').trim();
  if (!title || /^\.[A-Za-z0-9]+(?:\s|$)/u.test(suffix) || /^[0-9０-９:：]/u.test(suffix)) {
    return unresolvedReminder(input, raw, dateLength);
  }

  const note = relative?.[0].replace(/晚上$/u, '晚');
  const fixedPeriod = note?.endsWith('早') ? '早上' : note?.endsWith('晚') ? '晚上' : undefined;
  const choices: QuickReminderChoice[] = [];
  if (fixedPeriod && typedPeriod && !(fixedPeriod === '早上' ? morning : evening).includes(typedPeriod)) return { title, choices };
  const hours = clockHours(numberValue(hour24 ?? hour), typedPeriod ?? fixedPeriod, hour24 !== undefined);
  const minutes = numberValue(minute24 ?? minute ?? (fraction === '半' ? '30' : fraction === '一刻' ? '15' : fraction === '三刻' ? '45' : '0'));
  if (minutes < 0 || minutes > 59 || !hours.length) return { title, choices };

  const base = new Date(now.getTime());
  base.setHours(12, 0, 0, 0);
  const offset = (days: number) => {
    const target = new Date(base.getTime());
    target.setDate(target.getDate() + days);
    return target;
  };
  const dayGroups: Date[] = [];
  if (!anyDateMatch) dayGroups.push(base);
  else if (note) dayGroups.push(offset(dayOffsets[note]));
  if (weekly) {
    const delta = weekdays[weekly[2]] - (base.getDay() || 7);
    if (!weekly[1]) {
      const first = (delta + 7) % 7;
      for (const week of [0, 1, 2]) dayGroups.push(offset(first + week * 7));
    } else dayGroups.push(offset(delta + (weekly[1] === '下' ? 7 : 0)));
  }
  const absoluteDate = absolute ? parseDay(absolute[0]) : null;
  if (absoluteDate) dayGroups.push(absoluteDate);
  if (md?.groups) {
    const monthNum = Number(md.groups.m);
    const dayNum = Number(md.groups.d);
    if (monthNum >= 1 && monthNum <= 12 && dayNum >= 1 && dayNum <= 31) {
      let year = now.getFullYear();
      let candidateDay = parseDay(`${year}-${String(monthNum).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`);
      if (candidateDay && dateKey(candidateDay) < dateKey(now)) {
        year += 1;
        candidateDay = parseDay(`${year}-${String(monthNum).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`);
      }
      if (candidateDay) dayGroups.push(candidateDay);
    }
  }

  let acceptedDays = 0;
  for (const date of dayGroups) {
    if (date.getFullYear() > 9999) break;
    const key = dateKey(date);
    const length = choices.length;
    for (const hour of hours) {
      const when = new Date(date.getTime());
      when.setHours(hour, minutes, 0, 0);
      if (when <= now || when.getHours() !== hour || when.getMinutes() !== minutes || dateKey(when) !== key) continue;
      choices.push({ date: key, time: `${String(hour).padStart(2, '0')}:${String(minutes).padStart(2, '0')}` });
    }
    if (choices.length > length && ++acceptedDays === 2) break;
  }
  return { title, choices };
}
