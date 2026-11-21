const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const ts = require('typescript');

process.env.TZ = 'America/New_York';
require.extensions['.ts'] = (module, filename) => {
  const { outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  module._compile(outputText, filename);
};

const { weeklyReview } = require('../src/weekly-review.ts');
const now = new Date(2026, 10, 21, 13);
const entry = (id, details = {}) => ({
  id, text: id, kind: 'task', done: false, archived: false, categoryId: null, completedDates: [],
  createdAt: '2026-11-10T12:00:00-05:00', updatedAt: '2026-11-20T12:00:00-05:00', ...details,
});
const schedule = (date, time = null, repeat = 'none') => ({ date, time, repeat, remind: false });
const record = (entryId, completedOn, occurrenceDate = null) => ({ entryId, completedOn, occurrenceDate });
const report = (data, period = 'this', clock = now) => weeklyReview({ items: [], completionRecords: [], ...data }, period, clock);
const datedRows = rows => rows.map(row => [row.item.id, row.date, row.occurrenceDate]);

test('本地周一凌晨切换本周和上周，跨夏令时和年末按日历天算', () => {
  const springSunday = report({}, 'this', new Date('2026-03-09T03:59:59Z'));
  assert.deepEqual(springSunday.week, { start: '2026-03-02', end: '2026-03-08' });
  assert.deepEqual(springSunday.nextWeek, { start: '2026-03-09', end: '2026-03-15' });
  const springMonday = new Date('2026-03-09T04:00:00Z');
  assert.deepEqual(report({}, 'this', springMonday).week, springSunday.nextWeek);
  assert.deepEqual(report({}, 'last', springMonday).week, springSunday.week);
  const yearEnd = report({}, 'this', new Date('2027-01-01T17:00:00Z'));
  assert.deepEqual(yearEnd.week, { start: '2026-12-28', end: '2027-01-03' });
});

test('旧周未记录、第一周部分记录和后来完整记录各自有准确状态', () => {
  const old = entry('legacy', { done: true });
  assert.deepEqual(report({ items: [old] }).coverage, { kind: 'unknown', startedOn: null });
  const current = { items: [old], completionTrackingStartedOn: '2026-11-21' };
  assert.deepEqual(report(current).coverage, { kind: 'partial', startedOn: '2026-11-21' });
  assert.deepEqual(report(current, 'last').coverage, { kind: 'unknown', startedOn: '2026-11-21' });
  assert.deepEqual(report(current, 'this', new Date(2026, 10, 23, 9)).coverage, { kind: 'complete', startedOn: '2026-11-21' });
  const mondayStart = report({ completionTrackingStartedOn: '2026-11-16' });
  assert.equal(mondayStart.coverage.kind, 'complete');
  assert.deepEqual(report(current).completed, []);
  assert.deepEqual(mondayStart.completed, []);
});

test('新增用本地创建日，完成只按记录日，移动的期次保留原日期，归档仍可定位', () => {
  const items = [
    entry('before-midnight', { createdAt: '2026-11-16T04:59:59Z' }),
    entry('first-of-week', { createdAt: '2026-11-16T05:00:00Z', archived: true, done: true }),
    entry('at-end-of-week', { createdAt: '2026-11-23T04:59:59Z', done: true }),
    entry('after-end-of-week', { createdAt: '2026-11-23T05:00:00Z' }),
    entry('trashed', { createdAt: '2026-11-20T20:59:00Z', done: true, trashed: true }),
    entry('done-without-record', { done: true, updatedAt: now.toISOString() }),
    entry('series', {
      completedDates: ['2026-11-11', '2026-11-12'],
      schedule: schedule('2026-11-01', '09:00', 'daily'),
      overrides: { '2026-11-12': { date: '2026-11-24', time: '10:00', skipped: false } },
    }),
  ];
  const completionRecords = [
    record('series', '2026-11-19', '2026-11-11'),
    record('series', '2026-11-20', '2026-11-12'),
    record('first-of-week', '2026-11-21'),
    record('trashed', '2026-11-21'),
    record('missing', '2026-11-21'),
    record('at-end-of-week', '2026-11-15'),
  ];
  const data = { items, completionRecords, completionTrackingStartedOn: '2026-11-14' };
  assert.deepEqual(datedRows(report(data).created), [
    ['at-end-of-week', '2026-11-22', null], ['first-of-week', '2026-11-16', null],
  ]);
  assert.deepEqual(datedRows(report(data).completed), [
    ['first-of-week', '2026-11-21', null], ['series', '2026-11-20', '2026-11-12'], ['series', '2026-11-19', '2026-11-11'],
  ]);
  assert.deepEqual(datedRows(report(data, 'last').completed), [['at-end-of-week', '2026-11-15', null]]);
  assert.deepEqual(datedRows(report({ ...data, completionRecords: completionRecords.slice(0, 1) }).completed),
    [['series', '2026-11-19', '2026-11-11']]);
  const retry = { ...data, completionRecords: [...completionRecords.slice(0, 1), record('series', '2026-11-23', '2026-11-12')] };
  assert.deepEqual(datedRows(report(retry, 'this', new Date(2026, 10, 23, 13)).completed),
    [['series', '2026-11-23', '2026-11-12']]);
});

test('待处理保留最早未完成期，下周按改期和跳过后的真实日期分组', () => {
  const repeating = entry('series', {
    schedule: schedule('2026-11-24', '09:00', 'weekly'), seriesFrom: '2026-11-24',
    previousSchedules: [{ schedule: schedule('2026-11-14', '08:00', 'daily'), from: '2026-11-14', until: '2026-11-18' }],
    completedDates: ['2026-11-14'],
    overrides: {
      '2026-11-15': { date: '2026-11-25', time: '16:00', skipped: false },
      '2026-11-16': { date: '2026-11-23', time: '11:30', skipped: true },
      '2026-11-17': { date: '2026-11-20', time: '08:00', skipped: false },
    },
  });
  const items = [
    repeating, entry('overdue', { schedule: schedule('2026-11-05') }),
    entry('before-clock', { schedule: schedule('2026-11-21', '12:59') }),
    entry('at-clock', { schedule: schedule('2026-11-21', '13:00') }),
    entry('all-day', { schedule: schedule('2026-11-21') }),
    entry('sunday', { schedule: schedule('2026-11-22') }),
    entry('next-monday', { schedule: schedule('2026-11-23') }),
    entry('next-sunday', { schedule: schedule('2026-11-29') }),
    entry('outside', { schedule: schedule('2026-11-30') }),
    entry('done-next-week', { schedule: schedule('2026-11-24'), done: true }),
    entry('archived', { schedule: schedule('2026-11-24'), archived: true }),
    entry('trashed', { schedule: schedule('2026-11-24'), trashed: true }),
    entry('undated'),
  ];
  const current = report({ items });
  assert.deepEqual(current.pending.map(row => [row.item.id, row.overdue]), [
    ['overdue', true], ['series', true], ['before-clock', true], ['at-clock', false], ['all-day', false], ['sunday', false],
  ]);
  assert.deepEqual(datedRows(current.upcoming), [
    ['next-monday', '2026-11-23', '2026-11-23'],
    ['series', '2026-11-24', '2026-11-24'],
    ['series', '2026-11-25', '2026-11-15'],
    ['next-sunday', '2026-11-29', '2026-11-29'],
  ]);
  assert.deepEqual(datedRows(report({ items }, 'last').pending), [['overdue', '2026-11-05', '2026-11-05']]);
  assert.deepEqual(datedRows(report({ items }, 'last').upcoming)[0], ['series', '2026-11-20', '2026-11-17']);
});
