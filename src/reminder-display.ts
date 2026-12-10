import { dateKey, occurrenceFor, parseDay, scheduleForOccurrence, upcomingOccurrence } from './calendar-utils';
import type { Occurrence } from './calendar-utils';
import type { Entry, OccurrenceOverride, ReminderReceipt } from './types';

export function occurrenceTime(occurrence: Pick<Occurrence, 'date' | 'time'>): Date | null {
  if (!occurrence.time) return null;
  const day = parseDay(occurrence.date);
  if (!day) return null;
  const [hours, minutes] = occurrence.time.split(':').map(Number);
  const date = day.getDate();
  day.setHours(hours, minutes, 0, 0);
  if (day.getDate() === date && day.getHours() === hours && day.getMinutes() === minutes) return day;

  // UTC 仅用于逐分钟推进墙钟值。夏令时跳跃时，取后台调度使用的第一个有效本地时刻。
  const wallClock = new Date(`${occurrence.date}T${occurrence.time}:00Z`);
  for (let offset = 1; offset <= 180; offset += 1) {
    wallClock.setUTCMinutes(wallClock.getUTCMinutes() + 1);
    const year = wallClock.getUTCFullYear();
    const month = wallClock.getUTCMonth();
    const date = wallClock.getUTCDate();
    const hour = wallClock.getUTCHours();
    const minute = wallClock.getUTCMinutes();
    day.setFullYear(year, month, date);
    day.setHours(hour, minute, 0, 0);
    if (day.getFullYear() === year && day.getMonth() === month && day.getDate() === date
      && day.getHours() === hour && day.getMinutes() === minute) return day;
  }
  return null;
}

export function scheduledReminderEnabled(item: Entry, occurrence: Occurrence): boolean {
  if (item.archived || item.trashed || !occurrence.time) return false;
  const rule = scheduleForOccurrence(item, occurrence.originalDate);
  const exception = item.overrides?.[occurrence.originalDate];
  if (exception?.skipped) return false;
  return Boolean(exception?.remind ?? rule?.remind ?? (exception ? exception.originalRemind ?? item.schedule?.remind : false));
}

function scheduledReminderAt(item: Entry, occurrence: Occurrence): Date | null {
  if (occurrence.done || !scheduledReminderEnabled(item, occurrence)) return null;
  return occurrenceTime(occurrence);
}

function receiptTime(scheduled: Date | null, receipt?: ReminderReceipt): Date | null {
  if (!scheduled || receipt?.status === 'dismissed') return null;
  // 后台也按原排期时间识别过期的推迟记录，重新排期立即使用新时间。
  if (receipt?.snoozeUntil != null && Date.parse(receipt.occurrence) === scheduled.getTime()
    && (receipt.status === 'snoozed' || receipt.status === 'pending')) {
    return new Date(receipt.snoozeUntil * 1000);
  }
  return scheduled;
}

export function effectiveReminderAt(item: Entry, occurrence: Occurrence, receipts: ReminderReceipt[]): Date | null {
  const receipt = receipts.find(value => value.itemId === item.id && value.occurrenceDate === occurrence.originalDate);
  return receiptTime(scheduledReminderAt(item, occurrence), receipt);
}

export function nextReminderAfter(items: Entry[], receipts: ReminderReceipt[], now: Date) {
  let next: { item: Entry; originalDate: string; at: Date } | undefined;
  const today = dateKey(now);
  const byItem = new Map<string, Map<string, ReminderReceipt>>();
  for (const receipt of receipts) {
    const ledger = byItem.get(receipt.itemId) ?? new Map<string, ReminderReceipt>();
    ledger.set(receipt.occurrenceDate, receipt);
    byItem.set(receipt.itemId, ledger);
  }
  function consider(item: Entry, originalDate: string, at: Date | null) {
    if (at && at >= now && (!next || at < next.at)) next = { item, originalDate, at };
  }
  for (const item of items) {
    if (item.archived || item.trashed) continue;
    const ledger = byItem.get(item.id);
    // 推迟的原期与单期覆盖提醒单独参与全局比较（避免系列未开提醒但单期开启时漏算）。
    for (const receipt of ledger?.values() ?? []) {
      if (receipt.snoozeUntil == null) continue;
      const event = occurrenceFor(item, receipt.occurrenceDate);
      if (event) consider(item, event.originalDate, receiptTime(scheduledReminderAt(item, event), receipt));
    }
    for (const originalDate of Object.keys(item.overrides ?? {})) {
      const event = occurrenceFor(item, originalDate);
      if (event) consider(item, event.originalDate, receiptTime(scheduledReminderAt(item, event), ledger?.get(event.originalDate)));
    }
    const event = upcomingOccurrence(item, today, value => {
      const scheduled = scheduledReminderAt(item, value);
      const actual = receiptTime(scheduled, ledger?.get(value.originalDate));
      return !!actual && actual >= now && actual.getTime() === scheduled?.getTime();
    }, schedule => schedule.remind && !!schedule.time);
    if (event) consider(item, event.originalDate, scheduledReminderAt(item, event));
  }
  return next;
}
