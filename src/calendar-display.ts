import { compareOccurrenceTime, type Occurrence } from './calendar-utils';
import { entryPriority } from './types';

export function orderCalendarAgenda(items: Occurrence[]): Occurrence[] {
  return [...items].sort(compareOccurrenceTime);
}

export function isOverdueCalendarTask(value: Occurrence, today: string, localTime: string): boolean {
  return value.item.kind === 'task' && !value.done && !value.item.trashed && !value.item.archived &&
    (value.date < today || value.date === today && value.time !== null && value.time < localTime);
}

export function calendarDayPreview(items: Occurrence[], today: string, localTime: string): Occurrence[] {
  if (items.length <= 2) return items;
  let featured: Occurrence | undefined;
  let rank = 0;
  for (const value of items) {
    if (value.done || value.item.kind !== 'task') continue;
    const priority = entryPriority(value.item);
    const next = isOverdueCalendarTask(value, today, localTime) ? 3 : priority === 'urgent' ? 2 : priority === 'important' ? 1 : 0;
    if (next > rank) { featured = value; rank = next; }
    if (rank === 3) break;
  }
  return featured ? [featured, items[featured === items[0] ? 1 : 0]] : items.slice(0, 2);
}
