// 运行：node tests/calendar-utils.test.cjs
// 使用项目已有的 TypeScript 转译源码，不生成文件、不启动浏览器或桌面窗口。
const fs = require('node:fs');
const assert = require('node:assert/strict');
const ts = require('typescript');
const { Solar } = require('lunar-javascript');

require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, file);
const utils = require('../src/calendar-utils.ts');
const { calendarDayPreview, isOverdueCalendarTask, orderCalendarAgenda } = require('../src/calendar-display.ts');

let assertions = 0;
function equal(actual, expected) {
  assert.deepEqual(actual, expected);
  assertions++;
}
const day = value => new Date(`${value}T12:00:00`);
const schedule = (date, repeat) => ({ date, time: '09:00', repeat, remind: true });

// 未来首期、普通事项、每周和月末/闰日的最近一期。
for (const [start, repeat, today, expected] of [
  ['2026-12-01', 'daily', '2026-11-17', '2026-12-01'],
  ['2026-01-31', 'monthly', '2026-02-27', '2026-01-31'],
  ['2026-01-31', 'monthly', '2026-02-28', '2026-02-28'],
  ['2026-01-31', 'monthly', '2026-03-30', '2026-02-28'],
  ['2026-01-31', 'monthly', '2026-03-31', '2026-03-31'],
  ['2024-02-29', 'yearly', '2025-02-27', '2024-02-29'],
  ['2024-02-29', 'yearly', '2025-02-28', '2025-02-28'],
  ['2024-02-29', 'yearly', '2028-02-28', '2027-02-28'],
  ['2024-02-29', 'yearly', '2028-02-29', '2028-02-29'],
  ['2026-11-02', 'weekly', '2026-11-17', '2026-11-16'],
  ['2026-11-02', 'none', '2026-11-17', '2026-11-02']
]) {
  equal(utils.currentOccurrenceDate(schedule(start, repeat), today), expected);
}
equal(utils.currentOccurrenceDate(schedule('2026-11-02', 'daily'), day('2026-11-17')), '2026-11-17');

for (const [start, repeat, target, expected] of [
  ['2026-01-31', 'monthly', '2026-02-28', true],
  ['2026-01-31', 'monthly', '2026-02-27', false],
  ['2024-02-29', 'yearly', '2025-02-28', true],
  ['2026-11-02', 'weekly', '2026-11-09', true],
  ['2026-11-02', 'weekly', '2026-11-10', false],
  ['2026-11-02', 'daily', '2026-11-01', false]
]) {
  equal(utils.occursOn(schedule(start, repeat), day(target)), expected);
}
equal(utils.parseDay('2026-02-30'), null);

// 保留辅助函数的周一起始默认，月历也可以使用周日起始。两种布局始终包含完整月份。
for (let month = 0; month < 12; month++) {
  const firstDay = new Date(2026, month, 1, 12);
  for (const [weekStart, weekday] of [[undefined, 1], ['sunday', 0]]) {
    const days = utils.monthDays(firstDay, weekStart);
    equal(days.length, 42);
    equal(days[0].getDay(), weekday);
    equal(new Set(days.map(utils.dateKey)).size, 42);
    equal(days.filter(value => value.getMonth() === month).length, new Date(2026, month + 1, 0).getDate());
  }
}

const novemberGrid = utils.monthDays(day('2026-11-01'), 'sunday');
equal(utils.dateKey(novemberGrid[0]), '2026-10-25');
equal(utils.dateKey(novemberGrid.at(-1)), '2026-12-05');

// 只完成当期，次日仍显示；归档事项不进入日历。
const item = {
  id: 'a', kind: 'task', text: 'repeat', done: false, archived: false,
  categoryId: null, schedule: schedule('2026-11-17', 'daily'),
  completedDates: ['2026-11-17'],
  createdAt: '2026-11-17T00:00:00Z', updatedAt: '2026-11-17T00:00:00Z'
};
equal(utils.isEntryDoneOn(item, day('2026-11-17')), true);
equal(utils.isEntryDoneOn(item, day('2026-11-18')), false);
equal(utils.entriesOn([item], day('2026-11-18')).length, 1);
equal(utils.entriesOn([{ ...item, archived: true }], day('2026-11-18')).length, 0);
const thursday = { ...item, schedule: { ...schedule('2026-11-19', 'weekly'), weekdays: [4] }, completedDates: ['2026-11-19'] };
const completedThursday = utils.occurrenceFor(thursday, '2026-11-19');
equal(utils.nextOccurrenceAfterCompletion(completedThursday, '2026-11-19')?.date, '2026-11-26');
equal(utils.nextOccurrenceAfterCompletion(utils.occurrenceFor(thursday, '2026-11-26'), '2026-11-19'), null);
const changedThursday = { ...thursday, overrides: { '2026-11-26': { date: '2026-11-27', time: '16:30', skipped: false } } };
const nextThursday = utils.nextOccurrenceAfterCompletion(utils.occurrenceFor(changedThursday, '2026-11-19'), '2026-11-19');
equal([nextThursday.originalDate, nextThursday.date, nextThursday.time], ['2026-11-26', '2026-11-27', '16:30']);
const delayedCompletion = { ...thursday, overrides: { '2026-11-19': { date: '2026-11-30', time: null, skipped: false } } };
equal(utils.nextOccurrenceAfterCompletion(utils.occurrenceFor(delayedCompletion, '2026-11-19'), '2026-11-19')?.date, '2026-11-26');
const single = { ...thursday, schedule: schedule('2026-11-19', 'none') };
equal(utils.nextOccurrenceAfterCompletion(utils.occurrenceFor(single, '2026-11-19'), '2026-11-19'), null);

// 两个期次可以延期到同一日，完成状态仍按原始日期独立。
const moved = {
  ...item,
  overrides: { '2026-11-17': { date: '2026-11-18', time: '08:00', skipped: false } }
};
equal(utils.occurrencesOn([moved], day('2026-11-17')).length, 0);
equal(utils.occurrencesOn([moved], day('2026-11-18')).map(event => [event.originalDate, event.done]), [
  ['2026-11-18', false], ['2026-11-17', true]
]);
equal(utils.upcomingOccurrence(moved, '2026-11-17').originalDate, '2026-11-18');
const split = {
  ...item, schedule: schedule('2026-11-20', 'weekly'), seriesFrom: '2026-11-19',
  previousSchedules: [{ schedule: item.schedule, from: '2026-11-17', until: '2026-11-19' }],
  overrides: { '2026-11-19': { date: '2026-11-21', time: '10:30', skipped: false } }
};
equal(utils.occurrenceFor(split, '2026-11-17').done, true);
equal(utils.occurrencesOn([split], day('2026-11-19')).length, 0);
equal(utils.occurrencesOn([split], day('2026-11-21'))[0].originalDate, '2026-11-19');
equal(utils.upcomingOccurrence(split, '2026-11-22').date, '2026-11-27');
const skipped = { ...item, overrides: { '2026-11-18': { date: '2026-11-18', time: '09:00', skipped: true } } };
equal(utils.upcomingOccurrence(skipped, '2026-11-17').date, '2026-11-19');
equal(utils.upcomingOccurrence({ ...item, schedule: schedule('2026-01-31', 'monthly'), completedDates: [] }, '2026-02-25').date, '2026-02-28');

// 周一作为隔周的锚，首周未选中的开始日期不产生期次。
const biweekly = { ...schedule('2026-11-18', 'weekly'), weekdays: [1, 5], interval: 2 };
const recurring = { ...item, schedule: biweekly, completedDates: [] };
equal(utils.occursOn(biweekly, day('2026-11-18')), false);
equal(utils.currentOccurrenceDate(biweekly, '2026-11-19'), '2026-11-20');
equal(utils.occursOn(biweekly, day('2026-11-27')), false);
equal(utils.occursOn(biweekly, day('2026-11-30')), true);
equal(utils.upcomingOccurrence(recurring, '2026-11-18').originalDate, '2026-11-20');
equal(utils.upcomingOccurrence(recurring, '2026-11-18', value => value.date > '2026-11-20').date, '2026-11-30');
equal(utils.upcomingOccurrence(recurring, '2026-11-18', () => true, () => false), null);
for (const [start, repeat, step, from, expected] of [
  ['2026-01-01', 'daily', 3, '2026-01-05', '2026-01-07'],
  ['2026-01-31', 'monthly', 3, '2026-02-01', '2026-04-30'],
  ['2024-02-29', 'yearly', 4, '2025-01-01', '2028-02-29'],
]) equal(utils.upcomingOccurrence({ ...recurring, schedule: { ...schedule(start, repeat), interval: step } }, from).date, expected);
const work = schedule('2026-01-01', 'workday');
for (const [date, expected] of [['2026-01-02', false], ['2026-01-04', true], ['2026-02-14', true],
  ['2027-01-31', true], ['2027-02-12', false], ['2027-02-14', true], ['2028-01-08', false]]) {
  equal(utils.occursOn(work, day(date)), expected);
}
equal(utils.hasWorkCalendar(2028), false);
for (const [date, state] of [
  ['2026-04-05', 'holiday'], ['2026-04-06', 'holiday'], ['2026-10-10', 'makeup'],
  ['2027-02-14', 'makeup'], ['2028-01-08', 'weekend'], ['2028-01-10', 'workday'],
]) equal(utils.calendarWorkStatus(day(date)), state);
const rolled = { ...recurring, schedule: { ...schedule('2026-10-01', 'daily'), shiftHolidays: true }, completedDates: ['2026-10-02'] };
equal(utils.occurrencesOn([rolled], day('2026-10-07')).length, 0);
equal(utils.occurrencesOn([rolled], day('2026-10-08')).length, 8);
equal(utils.occurrencesOn([rolled], day('2026-10-08')).filter(x => x.done).map(x => x.originalDate), ['2026-10-02']);
equal(utils.upcomingOccurrence(rolled, '2026-10-04').date, '2026-10-08');
equal(utils.occurrencesOn([{ ...rolled, trashed: true }], day('2026-10-08')), []);
equal(utils.effectiveDay(rolled.schedule, '2026-10-10'), '2026-10-10');
// 超出内置法定调休日历年份（2028）时，按周末兜底顺延至下周一
equal(utils.effectiveDay(rolled.schedule, '2028-01-08'), '2028-01-10');
const detached = { ...rolled, previousSchedules: [{ from: '2026-10-01', until: '2026-10-05', schedule: rolled.schedule }], schedule: null };
equal(utils.occurrencesOn([detached], day('2026-10-08')).map(x => x.originalDate).sort(), ['2026-10-01','2026-10-02','2026-10-03','2026-10-04']);
equal(utils.upcomingOccurrence(detached, '2026-10-08').date, '2026-10-08');

const lunar = require('../src/lunar.ts');
// 春节、除夕、清明日期另对照香港天文台 2026 年公历农历表：
// https://www.hko.gov.hk/tc/gts/time/calendar/pdf/files/2026.pdf
equal(lunar.lunarLabel(day('2026-02-16')), '除夕');
equal(lunar.lunarLabel(day('2026-02-17')), '春节');
equal(lunar.lunarFull(day('2026-02-17')), '正月初一');
equal(lunar.lunarLabel(day('2026-04-04')), '十七');
equal(lunar.lunarLabel(day('2026-04-05')), '清明');
equal(lunar.lunarFull(day('2026-11-17')), '十月初九');
const festivalWithTerm = lunar.calendarLunarDay(day('2027-08-08'));
equal(festivalWithTerm.solarTerm, '立秋');
equal(festivalWithTerm.festivals.includes('七夕节'), true);
equal(festivalWithTerm.lunarDate, '七月初七');

// 月历按实际排期排序。当天已完成的早班、普通纸笺和晚到期的重复待办可同时出现。
const calendarDate = '2026-11-21';
const rowFor = (id, time, properties = {}) => {
  const { done = false, ...entryProps } = properties;
  return { item: { ...item, id, ...entryProps }, date: calendarDate, originalDate: calendarDate, time, done };
};
const completedMorning = rowFor('completed-morning', '07:00', { done: true, priority: true });
const noteMorning = rowFor('note-morning', '08:00', { kind: 'note', priority: true });
const taskImportant = rowFor('task-important', '11:00', { priorityLevel: 'important' });
const taskUrgent = rowFor('task-urgent', '12:00', { priority: true });
const taskAllDay = rowFor('task-all-day', null);
const calendarAgenda = orderCalendarAgenda([taskUrgent, taskAllDay, noteMorning, taskImportant, completedMorning]);
const ids = values => values.map(value => value.item.id);
equal(ids(calendarAgenda), ['completed-morning', 'note-morning', 'task-important', 'task-urgent', 'task-all-day']);
equal(ids(calendarDayPreview(calendarAgenda, calendarDate, '09:00')), ['task-urgent', 'completed-morning']);
equal(ids(calendarDayPreview(calendarAgenda, calendarDate, '11:01')), ['task-important', 'completed-morning']);
equal(ids(calendarDayPreview(calendarAgenda.slice(0, 2), calendarDate, '09:00')), ['completed-morning', 'note-morning']);
equal(isOverdueCalendarTask(taskImportant, calendarDate, '11:00'), false);
equal(isOverdueCalendarTask(taskImportant, calendarDate, '11:01'), true);
equal(isOverdueCalendarTask(taskAllDay, calendarDate, '23:59'), false);
equal(isOverdueCalendarTask(taskAllDay, '2026-11-22', '00:00'), true);
equal(isOverdueCalendarTask(completedMorning, calendarDate, '11:01'), false);
equal(isOverdueCalendarTask(noteMorning, calendarDate, '11:01'), false);

// 2025–2026 全部 730 天与独立的 Intl Chinese Calendar 对照，包含闰月。
// “冬月/十一月”“腊月/十二月”“正月/一月”属于同义名称。
const intl = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'long', day: 'numeric' });
const normalizedMonth = value => value.replace('冬', '十一').replace('腊', '十二').replace('正', '一');
let lunarChecked = 0;
for (let index = 0; index < 730; index++) {
  const date = new Date(2025, 0, 1 + index, 12);
  const lunar = Solar.fromYmd(date.getFullYear(), date.getMonth() + 1, date.getDate()).getLunar();
  const parts = intl.formatToParts(date);
  equal(parts.find(part => part.type === 'day').value, String(lunar.getDay()));
  equal(normalizedMonth(parts.find(part => part.type === 'month').value), normalizedMonth(`${lunar.getMonthInChinese()}月`));
  lunarChecked++;
}

// 各重复方式的最近一期必须为有效发生日，且不能晚于查询当天。
for (const repeat of ['daily', 'weekly', 'monthly', 'yearly']) {
  const value = schedule('2024-02-29', repeat);
  for (let index = 0; index < 900; index += 7) {
    const date = new Date(2024, 1, 29 + index, 12);
    const occurrence = utils.currentOccurrenceDate(value, date);
    equal(utils.occursOn(value, day(occurrence)), true);
    equal(occurrence <= utils.dateKey(date), true);
  }
}

// 跨夏令时的每周重复不能因一天不是 24 小时而偏移。
const originalTimeZone = process.env.TZ;
try {
  process.env.TZ = 'America/New_York';
  equal(utils.occursOn(schedule('2026-03-02', 'weekly'), day('2026-03-09')), true);
  equal(utils.currentOccurrenceDate(schedule('2026-03-02', 'weekly'), '2026-03-10'), '2026-03-09');
} finally {
  if (originalTimeZone === undefined) delete process.env.TZ;
  else process.env.TZ = originalTimeZone;
}

console.log(JSON.stringify({
  status: 'passed', assertions, lunarChecked,
  coverage: [
    'future-first', 'monthly-clamp', 'leap-year', 'weekly', 'completed-occurrence',
    'monday-sunday-42-grid', 'Intl lunar cross-check 2025-2026 including leap month',
    'HKO 2026 new-year/qingming', 'DST weekly', 'moved and skipped occurrences', 'series history', 'intervals, holiday rollover, multiple weekdays, CN makeup days, multiple original ids'
  ]
}, null, 2));
