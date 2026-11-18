import { currentOccurrenceDate } from './calendar-utils';
import type { Entry, Schedule } from './types';

/** 修改重复规则时，将完成状态转入新规则对应的字段。 */
export function completionAfterScheduleChange(
  entry: Pick<Entry, 'schedule' | 'done' | 'completedDates'>,
  schedule: Schedule | null,
  today: string
): Pick<Entry, 'done' | 'completedDates'> {
  const wasRepeating = entry.schedule && entry.schedule.repeat !== 'none';
  const willRepeat = schedule && schedule.repeat !== 'none';
  if (willRepeat) {
    return { done: false, completedDates: wasRepeating ? entry.completedDates : [] };
  }
  if (wasRepeating) {
    const date = schedule?.date ?? currentOccurrenceDate(entry.schedule!, today);
    return { done: entry.completedDates.includes(date), completedDates: [] };
  }
  return { done: entry.done, completedDates: [] };
}
