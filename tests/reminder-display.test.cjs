const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText, file);
const { effectiveReminderAt, nextReminderAfter, scheduledReminderEnabled } = require('../src/reminder-display.ts');
const { occurrenceFor, occurrencesOn } = require('../src/calendar-utils.ts');
const local = (date, time) => new Date(`${date}T${time}:00`);
const today = '2026-11-18';
const yesterday = '2026-11-17';
const task = {
  id: 'a', kind: 'task', text: '周会', completedDates: [], createdAt: yesterday,
  schedule: { date: yesterday, time: '09:00', repeat: 'daily', remind: true }
};
const snoozed = {
  key: 'a|2026-11-17', itemId: 'a', occurrenceDate: yesterday, status: 'snoozed',
  occurrence: local(yesterday, '09:00').toISOString(), snoozeUntil: +local(today, '08:30') / 1000
};
const reminder = (items, receipts, time) => nextReminderAfter(items, receipts, local(today, time));
assert.equal(+reminder([task], [snoozed], '08:10').at, +local(today, '08:30'));
assert.equal(reminder([task], [snoozed], '08:31').originalDate, today);
assert.equal(+reminder([task], [{ ...snoozed, snoozeUntil: +local(today, '10:00') / 1000 }], '08:10').at, +local(today, '09:00'));
const todayReceipt = { ...snoozed, occurrenceDate: today, occurrence: local(today, '09:00').toISOString(), snoozeUntil: +local(today, '09:15') / 1000 };
assert.equal(+reminder([task], [todayReceipt], '09:02').at, +local(today, '09:15'));
assert.equal(+effectiveReminderAt(task, occurrenceFor(task, today), [{ ...todayReceipt, status: 'pending' }]), +local(today, '09:15'));
assert.equal(effectiveReminderAt(task, occurrenceFor(task, today), [{ ...todayReceipt, status: 'dismissed' }]), null);
const moved = { ...task, overrides: { [today]: { date: today, time: '11:00' } } };
assert.equal(+reminder([moved], [todayReceipt], '09:02').at, +local(today, '11:00'));
const rearmed = { ...todayReceipt, status: 'cancelled', occurrence: local(today, '11:00').toISOString(), snoozeUntil: null };
assert.equal(+effectiveReminderAt(moved, occurrenceFor(moved, today), [rearmed]), +local(today, '11:00'));
assert.equal(+reminder([moved], [rearmed], '09:02').at, +local(today, '11:00'));
assert.equal(reminder([moved], [{ ...rearmed, status: 'dismissed' }], '11:02').originalDate, '2026-11-19');
const doubled = { ...task, overrides: { [yesterday]: { date: today, time: '11:30' } } };
const undated = Array.from({ length: 897 }, (_, i) => ({ ...task, id: `undated-${i}`, schedule: null }));
const all = [doubled, ...undated, { ...task, id: 'trashed', trashed: true }];
const open = items => occurrencesOn(items, local(today, '08:00')).filter(value => !value.done);
assert.deepEqual(open(all).map(value => value.originalDate), [today, yesterday]);
assert.deepEqual(open([{ ...doubled, completedDates: [today] }]).map(value => value.originalDate), [yesterday]);
assert.equal(reminder([doubled], [], '09:01').originalDate, yesterday);
assert.equal(reminder(undated, [], '08:00'), undefined);
assert.equal(reminder([{ ...task, schedule: { ...task.schedule, remind: false } }], [], '08:00'), undefined);
// 单期覆盖可独立开启或关闭提醒（系列关闭但单期开启，或系列开启但单期关闭）。
const singleEnabled = {
  ...task,
  schedule: { ...task.schedule, remind: false },
  overrides: { [today]: { date: today, time: '11:15', skipped: false, remind: true } },
};
assert.equal(scheduledReminderEnabled(singleEnabled, occurrenceFor(singleEnabled, today)), true);
assert.equal(+reminder([singleEnabled], [], '11:00').at, +local(today, '11:15'));
const singleMuted = {
  ...task,
  overrides: { [today]: { date: today, time: '11:15', skipped: false, remind: false } },
};
assert.equal(scheduledReminderEnabled(singleMuted, occurrenceFor(singleMuted, today)), false);
assert.equal(reminder([singleMuted], [], '08:00').originalDate, '2026-11-19');
assert.equal(reminder([task], [{ ...todayReceipt, status: 'dismissed' }], '08:00').originalDate, '2026-11-19');

// 未来的单次已完成时，较早且仍在生效的重复期照常显示。
const completedFuture = {
  ...task,
  done: true,
  schedule: { ...task.schedule, date: '2026-12-01', repeat: 'none' },
  seriesFrom: '2026-12-01',
  previousSchedules: [{ schedule: task.schedule, from: yesterday, until: '2026-12-01' }],
};
const stillActive = reminder([completedFuture], [], '08:00');
assert.equal(stillActive?.originalDate, today);
assert.equal(+stillActive.at, +local(today, '09:00'));
assert.equal(nextReminderAfter([completedFuture], [], local('2026-11-30', '10:00')), undefined);

const originalTimeZone = process.env.TZ;
try {
  process.env.TZ = 'America/New_York';
  const date = '2026-03-08';
  const spring = { ...task, schedule: { ...task.schedule, date, time: '02:30', repeat: 'none' } };
  const event = occurrenceFor(spring, date);
  const scheduled = new Date('2026-03-08T07:00:00Z');
  const snoozedAt = new Date('2026-03-08T07:15:00Z');
  const now = local(date, '01:00');
  assert.equal(now.getTimezoneOffset(), 300);
  assert.equal(+nextReminderAfter([spring], [], now).at, +scheduled);
  const springReceipt = {
    key: `a/${date}`, itemId: 'a', occurrenceDate: date, status: 'snoozed',
    occurrence: scheduled.toISOString(), snoozeUntil: +snoozedAt / 1000,
  };
  assert.equal(+effectiveReminderAt(spring, event, [springReceipt]), +snoozedAt);
  assert.equal(+nextReminderAfter([spring], [springReceipt], now).at, +snoozedAt);

  // 回拨时 01:30 出现两次，沿用后台的第一次。
  const autumnDate = '2026-11-01';
  const autumn = { ...task, schedule: { ...task.schedule, date: autumnDate, time: '01:30', repeat: 'none' } };
  assert.equal(+effectiveReminderAt(autumn, occurrenceFor(autumn, autumnDate), []), Date.parse('2026-11-01T05:30:00Z'));
} finally {
  if (originalTimeZone === undefined) delete process.env.TZ;
  else process.env.TZ = originalTimeZone;
}
console.log('提醒时间与同日期次用例通过');
