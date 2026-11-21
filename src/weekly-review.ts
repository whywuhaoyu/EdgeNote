import { dateKey, occurrencesOn, parseDay, type Occurrence } from './calendar-utils';
import { defaultSavedViewFilters, savedViewRows } from './saved-views';
import type { AppData, Entry } from './types';

export type WeeklyReviewPeriod = 'this' | 'last';

type WeekRange = { start: string; end: string };

export interface WeeklyReviewRow {
  item: Entry;
  date: string;
  time: string | null;
  occurrenceDate: string | null;
  overdue?: boolean;
}

export interface WeeklyReviewData {
  week: WeekRange;
  nextWeek: WeekRange;
  coverage: { kind: 'unknown' | 'partial' | 'complete'; startedOn: string | null };
  created: WeeklyReviewRow[];
  completed: WeeklyReviewRow[];
  pending: WeeklyReviewRow[];
  upcoming: WeeklyReviewRow[];
}

type ReviewSource = Pick<AppData, 'items' | 'completionRecords' | 'completionTrackingStartedOn'>;

function offsetDay(day: Date, offset: number) {
  const result = new Date(day);
  result.setDate(result.getDate() + offset);
  return result;
}

function scheduledInWeek(items: Entry[], monday: Date) {
  return Array.from({ length: 7 }, (_, index) => occurrencesOn(items, offsetDay(monday, index)))
    .flat().filter(occurrence => !occurrence.done);
}

function scheduleRow({ item, originalDate, date, time }: Occurrence): WeeklyReviewRow {
  return { item, date, time, occurrenceDate: originalDate };
}

function scheduleOrder(left: WeeklyReviewRow, right: WeeklyReviewRow) {
  return left.date.localeCompare(right.date) || (left.time ?? '99:99').localeCompare(right.time ?? '99:99')
    || (left.occurrenceDate ?? '').localeCompare(right.occurrenceDate ?? '');
}

export function weeklyReview(data: ReviewSource, period: WeeklyReviewPeriod, now: Date): WeeklyReviewData {
  const today = dateKey(now);
  const localTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  // 在本地正午按日历日移动，避免跨夏令时的一周出现重复或漏读。
  const monday = offsetDay(parseDay(today)!, 1 - (now.getDay() || 7) - (period === 'last' ? 7 : 0));
  const nextMonday = offsetDay(monday, 7);
  const week = { start: dateKey(monday), end: dateKey(offsetDay(monday, 6)) };
  const nextWeek = { start: dateKey(nextMonday), end: dateKey(offsetDay(nextMonday, 6)) };
  const inWeek = (date: string) => date >= week.start && date <= week.end;
  const startedOn = data.completionTrackingStartedOn && parseDay(data.completionTrackingStartedOn)
    ? data.completionTrackingStartedOn : null;
  const coverage: WeeklyReviewData['coverage'] = {
    kind: !startedOn || startedOn > week.end ? 'unknown' : startedOn > week.start ? 'partial' : 'complete',
    startedOn,
  };
  const entries = data.items.filter(item => !item.trashed);
  const itemsById = new Map(entries.map(item => [item.id, item]));
  const scheduledTasks = entries.filter(item => !item.archived && item.kind === 'task' &&
    (item.schedule || item.previousSchedules?.length || Object.keys(item.overrides ?? {}).length));
  const created = entries.flatMap(item => {
    const date = dateKey(new Date(item.createdAt));
    return inWeek(date) ? [{ item, date, time: null, occurrenceDate: null }] : [];
  }).sort((left, right) => Date.parse(right.item.createdAt) - Date.parse(left.item.createdAt));
  const completed = [...(data.completionRecords ?? [])].reverse().flatMap(record => {
    const item = itemsById.get(record.entryId);
    return item && inWeek(record.completedOn)
      ? [{ item, date: record.completedOn, time: null, occurrenceDate: record.occurrenceDate }]
      : [];
  }).sort((left, right) => right.date.localeCompare(left.date));

  const overdue = savedViewRows(scheduledTasks, [], {
    ...defaultSavedViewFilters, deadline: 'overdue', status: 'open',
  }, 'date', today, localTime).flatMap(({ occurrence }) =>
    occurrence && occurrence.date <= week.end ? [occurrence] : []);
  const overdueIds = new Set(overdue.map(occurrence => occurrence.item.id));
  const remaining = scheduledTasks.filter(item => !overdueIds.has(item.id));
  const outstanding = [...overdue, ...scheduledInWeek(remaining, monday)].map(scheduleRow).sort(scheduleOrder);
  const pending = new Map<string, WeeklyReviewRow>();
  for (const row of outstanding) {
    if (pending.has(row.item.id)) continue;
    pending.set(row.item.id, {
      ...row, overdue: row.date < today || row.date === today && !!row.time && row.time < localTime,
    });
  }

  return {
    week, nextWeek, coverage, created, completed,
    pending: [...pending.values()],
    upcoming: scheduledInWeek(scheduledTasks, nextMonday).map(scheduleRow).sort(scheduleOrder),
  };
}
