import { years as calendarData } from './china-workdays.json';
import { Solar } from 'lunar-javascript';
import type { Entry, Schedule, WeekStart } from './types';

export function dateKey(date: Date): string {
  return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export const localDateKey = dateKey;

function localDay(year: number, month: number, day: number): Date {
  const result = new Date(0);
  result.setHours(12, 0, 0, 0);
  result.setFullYear(year, month, day);
  return result;
}

export function parseDay(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const result = localDay(year, month - 1, day);
  return dateKey(result) === value ? result : null;
}

function dayNumber(date: Date): number {
  const utc = new Date(0);
  utc.setUTCFullYear(date.getFullYear(), date.getMonth(), date.getDate());
  return utc.getTime() / 86400000;
}

function monthLength(year: number, month: number): number {
  return localDay(year, month + 1, 0).getDate();
}

const years: Record<string, { holidays: string[][]; workdays: string[] }> = calendarData;

export function hasWorkCalendar(year: number): boolean {
  return Object.hasOwn(years, String(year));
}

export function calendarWorkStatus(date: Date): 'makeup' | 'holiday' | 'weekend' | 'workday' {
  const year = years[date.getFullYear()];
  const md = dateKey(date).slice(5);
  if (year?.workdays.includes(md)) return 'makeup';
  if (year?.holidays.some(([from, to]) => from <= md && md <= to)) return 'holiday';
  return date.getDay() === 0 || date.getDay() === 6 ? 'weekend' : 'workday';
}

export function isChinaWorkday(date: Date): boolean {
  const status = calendarWorkStatus(date);
  return status === 'workday' || status === 'makeup';
}

function offsetDay(date: Date, days: number): Date {
  return localDay(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

export function effectiveDay(schedule: Schedule, original: string): string {
  if (!schedule.shiftHolidays) return original;
  let day = parseDay(original);
  if (!day) return original;
  while (hasWorkCalendar(day.getFullYear()) && !isChinaWorkday(day)) day = offsetDay(day, 1);
  return dateKey(day);
}

// Dates immediately preceding a working day can share its effective date.
function shiftFloor(date: Date): Date {
  let floor = date;
  let prior = offsetDay(floor, -1);
  while (hasWorkCalendar(prior.getFullYear()) && !isChinaWorkday(prior)) {
    floor = prior;
    prior = offsetDay(prior, -1);
  }
  return floor;
}

function originalNear(schedule: Schedule, bound: Date, direction: 1 | -1): string | null {
  const base = parseDay(schedule.date);
  if (!base) return null;
  if (direction < 0 && dayNumber(bound) < dayNumber(base)) return null;
  const target = dayNumber(bound) < dayNumber(base) ? base : bound;
  const interval = Math.max(1, Math.floor(schedule.interval || 1));
  const delta = dayNumber(target) - dayNumber(base);
  const iso = (day: Date) => day.getDay() || 7;
  const valid = (day: Date) => dayNumber(day) >= dayNumber(base) &&
    (dayNumber(day) - dayNumber(target)) * direction >= 0 && day.getFullYear() <= 9999;
  const choose = (day: Date) => valid(day) ? dateKey(day) : null;
  switch (schedule.repeat) {
    case 'none': return choose(base);
    case 'workday': {
      let candidate = target;
      while (!isChinaWorkday(candidate)) candidate = offsetDay(candidate, direction);
      return choose(candidate);
    }
    case 'daily': {
      const periods = direction === 1 ? Math.ceil(delta / interval) : Math.floor(delta / interval);
      return choose(offsetDay(base, periods * interval));
    }
    case 'weekly': {
      const monday = offsetDay(base, 1 - iso(base));
      const week = Math.floor((dayNumber(target) - dayNumber(monday)) / 7);
      const block = Math.floor(week / interval) * interval;
      const days = schedule.weekdays?.length ? [...schedule.weekdays].sort((a, b) => (a - b) * direction) : [iso(base)];
      for (const weekIndex of [block, block + direction * interval]) {
        for (const day of days) {
          const id = choose(offsetDay(monday, weekIndex * 7 + day - 1));
          if (id) return id;
        }
      }
      return null;
    }
    case 'monthly':
    case 'yearly': {
      const months = (target.getFullYear() - base.getFullYear()) * 12 + target.getMonth() - base.getMonth();
      const stride = interval * (schedule.repeat === 'yearly' ? 12 : 1);
      const block = Math.floor(months / stride) * stride;
      for (const distance of [block, block + direction * stride]) {
        const month = base.getMonth() + distance;
        const day = localDay(base.getFullYear(), month, Math.min(base.getDate(), monthLength(base.getFullYear(), month)));
        if (valid(day)) return dateKey(day);
      }
      return null;
    }
  }
}

export function currentOccurrenceDate(schedule: Schedule, current: Date | string): string {
  const day = typeof current === 'string' ? parseDay(current) : current;
  return day && (originalNear(schedule, day, -1) ?? originalNear(schedule, day, 1)) || schedule.date;
}

export function isEntryDoneOn(item: Entry, date: Date): boolean {
  return item.done || (item.completedDates || []).includes(dateKey(date));
}

export function occursOn(schedule: Schedule | null | undefined, date: Date): boolean {
  return !!schedule && originalNear(schedule, date, 1) === dateKey(date);
}

export function entriesOn(items: Entry[], date: Date): Entry[] {
  return Array.from(new Set(occurrencesOn(items, date).map(value => value.item)));
}

export interface Occurrence { item: Entry; originalDate: string; date: string; time: string | null; done: boolean }

export function compareOccurrenceTime(a: Occurrence, b: Occurrence) {
  return (a.time ?? '99:99').localeCompare(b.time ?? '99:99') || a.item.createdAt.localeCompare(b.item.createdAt);
}

function scheduleSpans(item: Entry) {
  const history = item.previousSchedules ?? [];
  return item.schedule
    ? [...history, { schedule: item.schedule, from: item.seriesFrom || item.schedule.date, until: null }]
    : history;
}

export function scheduleForOccurrence(item: Entry, originalDate: string): Schedule | null {
  const day = parseDay(originalDate);
  if (!day) return null;
  return scheduleSpans(item).find(range => originalDate >= range.from &&
    (!range.until || originalDate < range.until) && occursOn(range.schedule, day))?.schedule ?? null;
}

export function occurrenceFor(item: Entry, originalDate: string): Occurrence | null {
  if (item.archived || item.trashed) return null;
  const schedule = scheduleForOccurrence(item, originalDate);
  const exception = item.overrides?.[originalDate];
  if ((!schedule && !exception) || exception?.skipped) return null;
  return {
    item, originalDate, date: exception?.date ?? effectiveDay(schedule!, originalDate),
    time: exception ? exception.time : schedule?.time ?? null,
    done: item.completedDates.includes(originalDate) || Boolean(item.done && schedule?.repeat === 'none' && schedule === item.schedule),
  };
}

export function occurrencesOn(items: Entry[], day: Date): Occurrence[] {
  const date = dateKey(day);
  const rolledDates: string[] = [];
  for (let prior = shiftFloor(day); dateKey(prior) < date; prior = offsetDay(prior, 1)) rolledDates.push(dateKey(prior));
  return items.flatMap(item => {
    if (item.archived || item.trashed) return [];
    const rolls = item.schedule?.shiftHolidays || item.previousSchedules?.some(span => span.schedule.shiftHolidays);
    const ids = new Set(rolls ? [date, ...rolledDates] : [date]);
    for (const [id, exception] of Object.entries(item.overrides ?? {})) {
      if (exception.date === date) ids.add(id);
    }
    return Array.from(ids, id => occurrenceFor(item, id)).filter((event): event is Occurrence => event !== null && event.date === date);
  }).sort((a, b) => Number(a.done) - Number(b.done) || compareOccurrenceTime(a, b));
}

export function upcomingOccurrence(item: Entry, from: string, accept: (value: Occurrence) => boolean = () => true,
  allowSchedule: (schedule: Schedule) => boolean = () => true): Occurrence | null {
  const today = parseDay(from);
  if (!today || item.archived || item.trashed) return null;
  const exceptions = Object.keys(item.overrides ?? {}).map(id => occurrenceFor(item, id));
  const candidates = exceptions.filter((value): value is Occurrence => value !== null && !value.done && value.date >= from && accept(value));
  for (const span of scheduleSpans(item)) {
    if (!allowSchedule(span.schedule)) continue;
    const earliest = span.schedule.shiftHolidays ? shiftFloor(today) : today;
    let bound = span.from > dateKey(earliest) ? parseDay(span.from) : earliest;
    while (bound) {
      const id = originalNear(span.schedule, bound, 1);
      if (!id || (span.until && id >= span.until)) break;
      if (!item.overrides?.[id]) {
        const value = occurrenceFor(item, id);
        if (value && !value.done && value.date >= from && accept(value)) {
          candidates.push(value);
          break;
        }
      }
      bound = offsetDay(parseDay(id)!, 1);
      if (bound.getFullYear() > 9999) break;
    }
  }
  return candidates.sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''))[0] ?? null;
}

export function nextOccurrenceAfterCompletion(occurrence: Occurrence | null, today: string): Occurrence | null {
  if (!occurrence?.done) return null;
  const { item, originalDate } = occurrence;
  const rule = scheduleForOccurrence(item, originalDate);
  if (!rule || rule.repeat === 'none') return null;
  return upcomingOccurrence(item, today);
}

export function displayOccurrence(item: Entry, today: string): Occurrence | null {
  const dueToday = occurrencesOn([item], parseDay(today) ?? new Date());
  if (dueToday.length) return dueToday[0];
  const previous = scheduleSpans(item).flatMap(span => {
    if (span.from > today) return [];
    const cutoff = span.until && span.until <= today ? parseDay(span.until) : null;
    if (cutoff) cutoff.setDate(cutoff.getDate() - 1);
    const id = currentOccurrenceDate(span.schedule, cutoff || today);
    if (id < span.from || id > today) return [];
    const candidate = occurrenceFor(item, id);
    return candidate && candidate.date <= today ? [candidate] : [];
  });
  for (const id of Object.keys(item.overrides ?? {})) {
    const event = occurrenceFor(item, id);
    if (event && event.date < today) previous.push(event);
  }
  const latest = previous.sort((a, b) => b.date.localeCompare(a.date) || Number(a.done) - Number(b.done))[0];
  if (latest && !latest.done) return latest;
  return upcomingOccurrence(item, today) ?? latest ?? null;
}

export function monthDays(month: Date, weekStart: WeekStart = 'monday'): Date[] {
  const start = localDay(month.getFullYear(), month.getMonth(), 1);
  const firstWeekday = weekStart === 'monday' ? 1 : 0;
  const leadingDays = (start.getDay() - firstWeekday + 7) % 7;
  start.setDate(1 - (leadingDays || 7));
  return Array.from({ length: 42 }, (_, index) => localDay(start.getFullYear(), start.getMonth(), start.getDate() + index));
}

export function calendarLunarDay(date: Date) {
  const solar = Solar.fromYmd(date.getFullYear(), date.getMonth() + 1, date.getDate());
  const lunar = solar.getLunar();
  const solarTerm = lunar.getJieQi();
  const festivals = [...lunar.getFestivals(), ...solar.getFestivals().filter(name =>
    name === '元旦节' || name === '劳动节' || name === '国庆节')];
  const month = `${lunar.getMonthInChinese()}月`;
  const day = lunar.getDayInChinese();
  return {
    lunarDate: `${month}${day}`, ganZhi: lunar.getDayInGanZhi(), solarTerm, festivals,
    label: solarTerm || festivals[0] || (lunar.getDay() === 1 ? month : day),
    phenology: solarTerm ? lunar.getWuHou() : '',
  };
}

export function lunarLabel(date: Date): string {
  return calendarLunarDay(date).label;
}

export function lunarFull(date: Date): string {
  return calendarLunarDay(date).lunarDate;
}

export const categoryColors = ['#547a9a', '#8a8b64', '#9b7d91', '#7b9690', '#ad8a62', '#808caa'];

export function categoryColor(id: string | null | undefined): string {
  if (!id) return '#8c98a4';
  let hash = 0;
  for (const char of id) hash = ((hash << 5) - hash + char.charCodeAt(0)) | 0;
  return categoryColors[Math.abs(hash) % categoryColors.length];
}
