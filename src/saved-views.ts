import { dateKey, displayOccurrence, occurrenceFor, occurrencesOn, parseDay, upcomingOccurrence, type Occurrence } from './calendar-utils';
import { entryPriority, type Category, type Entry, type EntryKind, type PriorityLevel } from './types';

export type SavedViewSort = 'date' | 'new' | 'title';

export interface SavedViewFilters {
  keyword: string;
  categoryId: string | null;
  kind: 'all' | EntryKind;
  tags: string[];
  priority: 'all' | PriorityLevel;
  status: 'all' | 'open' | 'completed';
  deadline: 'all' | 'today' | 'next-seven' | 'overdue';
}

export interface SavedView {
  id: string;
  name: string;
  filters: SavedViewFilters;
  sortMode: SavedViewSort;
  revision: number;
}

export interface SavedViewRow {
  item: Entry;
  occurrence: Occurrence | null;
  upcoming: Occurrence | null;
}

export const defaultSavedViewFilters: SavedViewFilters = {
  keyword: '', categoryId: null, kind: 'all', tags: [], priority: 'all', status: 'all', deadline: 'all',
};

export function missingSavedViewCategory(filters: SavedViewFilters, categories: readonly Category[]) {
  const { categoryId } = filters;
  return categoryId !== null && categoryId !== 'uncategorized' && !categories.some(category => category.id === categoryId);
}

function statusMatches(status: SavedViewFilters['status'], done: boolean) {
  return status === 'all' || done === (status === 'completed');
}

function occurrenceOrder(left: Occurrence, right: Occurrence) {
  return left.date.localeCompare(right.date) || (left.time ?? '99:99').localeCompare(right.time ?? '99:99')
    || left.originalDate.localeCompare(right.originalDate);
}

function isScheduled(item: Entry) {
  return Boolean(item.schedule || item.previousSchedules?.length || Object.keys(item.overrides ?? {}).length);
}

function firstScheduledDay(item: Entry) {
  const dates = [
    ...(item.previousSchedules ?? []).map(period => period.from),
    ...Object.values(item.overrides ?? {}).filter(override => !override.skipped).map(override => override.date),
  ];
  if (item.schedule) dates.push(item.seriesFrom ?? item.schedule.date);
  return dates.sort()[0];
}

function earliestOpenOccurrence(item: Entry, noLaterThan: string) {
  const start = firstScheduledDay(item);
  if (!start || start > noLaterThan) return null;
  const first = upcomingOccurrence(item, start);
  if (!first || first.date > noLaterThan) return null;
  // 排期跨度由现有周期算法定位。再检查该日全部期次，让全天、定时和改期同日的排序统一。
  return occurrencesOn([item], parseDay(first.date)!).filter(occurrence => !occurrence.done).sort(occurrenceOrder)[0] ?? null;
}

function representativeOccurrence(item: Entry, today: string, status: SavedViewFilters['status']) {
  const current = displayOccurrence(item, today);
  if (current && statusMatches(status, current.done)) return current;
  if (status === 'open') return upcomingOccurrence(item, today) ?? earliestOpenOccurrence(item, today);
  if (status === 'completed') {
    const ids = new Set(item.completedDates);
    if (item.done && item.schedule?.repeat === 'none') ids.add(item.schedule.date);
    return Array.from(ids, id => occurrenceFor(item, id))
      .filter((occurrence): occurrence is Occurrence => Boolean(occurrence?.done)).sort(occurrenceOrder).at(-1) ?? null;
  }
  return null;
}

function localDays(today: string, count: number) {
  const day = parseDay(today);
  if (!day) return [];
  return Array.from({ length: count }, (_, offset) => {
    const date = new Date(day);
    date.setDate(day.getDate() + offset);
    return date;
  });
}

export function savedViewRows(items: readonly Entry[], categories: readonly Category[], filters: SavedViewFilters,
  sort: SavedViewSort, today: string, localTime: string): SavedViewRow[] {
  if (missingSavedViewCategory(filters, categories)) return [];
  const query = filters.keyword.trim().toLocaleLowerCase('zh-CN');
  const tagsOnly = query.startsWith('#');
  const keyword = tagsOnly ? query.slice(1) : query;
  const exactTags = filters.tags.map(tag => tag.toLocaleLowerCase('zh-CN'));
  const days = filters.deadline === 'next-seven' ? localDays(today, 7) : localDays(today, 1);
  const rows: SavedViewRow[] = [];

  for (const item of items) {
    if (item.archived || item.trashed) continue;
    if (filters.categoryId === 'uncategorized' ? Boolean(item.categoryId)
      : filters.categoryId !== null && item.categoryId !== filters.categoryId) continue;
    if (filters.kind !== 'all' && item.kind !== filters.kind) continue;
    if (filters.priority !== 'all' && entryPriority(item) !== filters.priority) continue;
    if (query || exactTags.length > 0) {
      const itemTags = (item.tags ?? []).map(tag => tag.toLocaleLowerCase('zh-CN'));
      if (!exactTags.every(tag => itemTags.includes(tag))) continue;
      if (query && !itemTags.some(tag => tag.includes(keyword)) &&
        (tagsOnly || !item.text.toLocaleLowerCase('zh-CN').includes(keyword))) continue;
    }

    let occurrence: Occurrence | null = null;
    const scheduled = isScheduled(item);
    if (filters.deadline === 'all') {
      if (scheduled) occurrence = representativeOccurrence(item, today, filters.status);
      if (!statusMatches(filters.status, occurrence?.done ?? item.done)) continue;
    } else {
      if (!scheduled) continue;
      if (filters.deadline === 'overdue') {
        if (item.kind !== 'task' || filters.status === 'completed') continue;
        occurrence = earliestOpenOccurrence(item, today);
        if (!occurrence || !(occurrence.date < today || occurrence.time && occurrence.time < localTime)) continue;
      } else {
        for (const day of days) {
          occurrence = occurrencesOn([item], day).filter(value => statusMatches(filters.status, value.done)).sort(occurrenceOrder)[0] ?? null;
          if (occurrence) break;
        }
        if (!occurrence) continue;
      }
    }
    rows.push({ item, occurrence, upcoming: occurrence?.done ? upcomingOccurrence(item, today) : occurrence });
  }

  return rows.sort((left, right) => {
    const pinned = Number(Boolean(right.item.pinned)) - Number(Boolean(left.item.pinned));
    if (pinned) return pinned;
    if (sort === 'title') return left.item.text.localeCompare(right.item.text, 'zh-CN');
    const byUpdate = right.item.updatedAt.localeCompare(left.item.updatedAt);
    if (sort === 'new') return byUpdate;
    const due = (row: SavedViewRow) => `${row.occurrence?.date ?? '9999-99-99'}${row.occurrence?.time ?? '99:99'}`;
    return due(left).localeCompare(due(right)) || byUpdate;
  });
}
