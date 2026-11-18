const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const ts = require('typescript');

// 复用项目已有 TypeScript 编译器，测试真实函数，不额外引入测试依赖。
require.extensions['.ts'] = (module, filename) => {
  const output = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  module._compile(output, filename);
};
const { completionAfterScheduleChange } = require('../src/entry-completion.ts');
const { isEntryDoneOn } = require('../src/calendar-utils.ts');
const schedule = (date, repeat = 'daily') => ({ date, time: '09:00', repeat, remind: true });
const repeating = { schedule: schedule('2026-11-15'), done: false, completedDates: ['2026-11-16', '2026-11-17'] };
const convert = (entry, next, today = '2026-11-17') => completionAfterScheduleChange(entry, next, today);

test('重复转单次：新日期已完成，迁移到 done 并清空循环历史', () => {
  const next = convert(repeating, schedule('2026-11-16', 'none'));
  assert.deepEqual(next, { done: true, completedDates: [] });
  assert.equal(isEntryDoneOn({ ...repeating, ...next }, new Date('2026-11-16T12:00:00')), true);
});

test('重复转单次：新日期未完成，不沿用其他日期的完成结果', () => {
  const next = convert(repeating, schedule('2026-11-18', 'none'));
  assert.deepEqual(next, { done: false, completedDates: [] });
  assert.equal(isEntryDoneOn({ ...repeating, ...next }, new Date('2026-11-18T12:00:00')), false);
});

test('取消重复事项的日期：保留当前期已完成状态', () => {
  assert.deepEqual(convert(repeating, null), { done: true, completedDates: [] });
});

test('取消日期：上一期完成不能导致下一期也完成', () => {
  assert.deepEqual(convert(repeating, null, '2026-11-18'), { done: false, completedDates: [] });
});

test('取消月末重复日期：按最近的有效周期迁移', () => {
  const entry = { schedule: schedule('2026-01-31', 'monthly'), done: false, completedDates: ['2026-02-28'] };
  assert.deepEqual(convert(entry, null, '2026-03-10'), { done: true, completedDates: [] });
});

test('单次转重复：取消永久完成状态，也不带入遗留循环历史', () => {
  const entry = { schedule: schedule('2026-11-17', 'none'), done: true, completedDates: ['2026-11-17'] };
  assert.deepEqual(convert(entry, schedule('2026-11-17')), { done: false, completedDates: [] });
});

test('修改重复事项的其他内容：已有周期记录保留且不修改原对象', () => {
  const before = JSON.stringify(repeating);
  assert.deepEqual(convert(repeating, { ...repeating.schedule, time: '10:00' }), { done: false, completedDates: ['2026-11-16', '2026-11-17'] });
  assert.equal(JSON.stringify(repeating), before);
});

test('单次事项保存：保持完成状态并清除遗留循环字段', () => {
  const entry = { schedule: null, done: true, completedDates: ['2026-11-17'] };
  assert.deepEqual(convert(entry, null), { done: true, completedDates: [] });
});
