const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => {
  const { outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  module._compile(outputText, filename);
};

const { defaultSavedViewFilters, missingSavedViewCategory, savedViewRows } = require('../src/saved-views.ts');
const categories = [{ id: 'work', name: '工作' }];
const schedule = (date, time = null, repeat = 'none') => ({ date, time, repeat, remind: false });
const entry = (id, details = {}) => ({
  id, text: `发布计划\n附带正文`, kind: 'task', done: false, archived: false, categoryId: null, completedDates: [],
  createdAt: '2026-11-15T00:00:00Z', updatedAt: '2026-11-16T00:00:00Z', ...details,
});
const query = (items, filters, sort = 'date', catalog = categories, today = '2026-11-21', localTime = '13:00') =>
  savedViewRows(items, catalog, { ...defaultSavedViewFilters, ...filters }, sort, today, localTime);
const ids = rows => rows.map(({ item }) => item.id);
const periods = rows => rows.map(({ item, occurrence }) => [item.id, occurrence?.originalDate, occurrence?.date, occurrence?.done]);

test('组合条件同时满足，标签精确匹配，正文关键词和分类改名正常，归档及废纸篓排除', () => {
  const details = { categoryId: 'work', tags: ['客户', 'UI'], priority: true };
  const items = [
    entry('match', details), entry('partial-tag', { ...details, tags: ['客户支持', 'UI'] }),
    entry('single-tag', { ...details, tags: ['客户'] }), entry('note', { ...details, kind: 'note' }),
    entry('other-category', { ...details, categoryId: null }), entry('ordinary', { ...details, priority: false }),
    entry('complete', { ...details, done: true }), entry('archive', { ...details, archived: true }),
    entry('trash', { ...details, trashed: true }), entry('other-text', { ...details, text: '个人计划' }),
  ];
  const filters = { keyword: ' 正文 ', categoryId: 'work', tags: ['客户', 'ui'], priority: 'urgent', status: 'open', kind: 'task' };
  assert.deepEqual(ids(query(items, filters)), ['match']);
  assert.deepEqual(ids(query(items, filters, 'date', [{ id: 'work', name: '项目' }])), ['match']);
  assert.equal(missingSavedViewCategory(filters, []), true);
  assert.deepEqual(ids(query(items, filters, 'date', [])), []);
  assert.deepEqual(ids(query(items, { categoryId: 'uncategorized' }, 'date', [])), ['other-category']);
  assert.deepEqual(ids(query([entry('tagged', { tags: ['Ｗeb', 'Frontend'] }), entry('plain', { text: 'Frontend' })],
    { keyword: '#front' })), ['tagged']);
});

test('按实际日期在今天或未来七天范围内取首个符合状态的周期，正确处理改期、跳过和同日多期', () => {
  const repeating = entry('series', {
    schedule: schedule('2026-11-18', '09:00', 'daily'), completedDates: ['2026-11-19', '2026-11-21'],
    overrides: {
      '2026-11-18': { date: '2026-11-22', time: '07:00', skipped: false },
      '2026-11-19': { date: '2026-11-21', time: '08:00', skipped: false },
      '2026-11-20': { date: '2026-11-22', time: '06:00', skipped: true },
    },
  });
  const items = [repeating, entry('included-end', { schedule: schedule('2026-11-27') }),
    entry('excluded-end', { schedule: schedule('2026-11-28') }), entry('no-date'),
    entry('note-today', { kind: 'note', schedule: schedule('2026-11-21') })];
  assert.deepEqual(periods(query(items, { deadline: 'today', status: 'completed' })), [
    ['series', '2026-11-19', '2026-11-21', true],
  ]);
  assert.deepEqual(ids(query(items, { deadline: 'today', status: 'open' })), ['note-today']);
  assert.deepEqual(periods(query(items, { deadline: 'next-seven', status: 'open' })), [
    ['note-today', '2026-11-21', '2026-11-21', false],
    ['series', '2026-11-18', '2026-11-22', false],
    ['included-end', '2026-11-27', '2026-11-27', false],
  ]);
  assert.deepEqual(periods(query(items, { deadline: 'next-seven' }).slice(0, 1)), [
    ['series', '2026-11-19', '2026-11-21', true],
  ]);
});

test('中文输入法的全角井号和半角井号均只搜索标签，单独输入井号时结果为空', () => {
  const tagged = entry('tagged', { tags: ['进度跟踪'] });
  const literal = entry('literal', { text: '正文内有 #进度 与 ＃进度' });
  for (const keyword of ['#进度', '＃进度', '＃ 进度 ']) {
    assert.deepEqual(ids(query([tagged, literal], { keyword })), ['tagged']);
  }
  for (const keyword of ['#', '＃ ']) {
    assert.deepEqual(ids(query([tagged, literal], { keyword })), []);
  }
  assert.deepEqual(new Set(ids(query([tagged, literal], { keyword: '进度' }))), new Set(['tagged', 'literal']));
});

test('逾期取最早未完成期，跨规则、改期与跳过，定时分界准确，全天到次日才逾期', () => {
  const recurring = entry('series', {
    schedule: schedule('2026-11-22', null, 'daily'), seriesFrom: '2026-11-22',
    previousSchedules: [{ schedule: schedule('2026-11-16', '08:00', 'daily'), from: '2026-11-16', until: '2026-11-22' }],
    completedDates: ['2026-11-16'], overrides: {
      '2026-11-17': { date: '2026-11-19', time: '08:00', skipped: true },
      '2026-11-18': { date: '2026-11-20', time: '07:00', skipped: false },
    },
  });
  const today = entry('today', {
    schedule: schedule('2026-11-21', null, 'daily'),
    overrides: { '2026-11-22': { date: '2026-11-21', time: '12:59', skipped: false } },
  });
  const items = [recurring, today, entry('exactly-now', { schedule: schedule('2026-11-21', '13:00') }),
    entry('all-day', { schedule: schedule('2026-11-21') }), entry('unscheduled'),
    entry('note', { kind: 'note', schedule: schedule('2026-11-19') }),
    entry('done', { schedule: schedule('2026-11-19'), done: true })];
  assert.deepEqual(periods(query(items, { deadline: 'overdue' })), [
    ['series', '2026-11-19', '2026-11-19', false],
    ['today', '2026-11-22', '2026-11-21', false],
  ]);
  assert.deepEqual(ids(query(items, { deadline: 'overdue', status: 'completed' })), []);
});

test('不限截止时保留普通列表当期，完成与未完成状态可分别匹配，旧式已完成单次待办仍显示', () => {
  const items = [
    entry('repeat', { schedule: schedule('2026-11-15', '10:00', 'daily'), completedDates: ['2026-11-19', '2026-11-21'] }),
    entry('single', { schedule: schedule('2026-11-30'), done: true }), entry('no-date', { done: true }),
  ];
  assert.deepEqual(periods(query(items, {})), [
    ['repeat', '2026-11-21', '2026-11-21', true],
    ['single', undefined, undefined, undefined], ['no-date', undefined, undefined, undefined],
  ]);
  assert.deepEqual(periods(query(items, { status: 'open' })), [['repeat', '2026-11-22', '2026-11-22', false]]);
  assert.deepEqual(periods(query(items, { status: 'completed' })), [
    ['repeat', '2026-11-21', '2026-11-21', true],
    ['single', '2026-11-30', '2026-11-30', true], ['no-date', undefined, undefined, undefined],
  ]);
});

test('沿用置顶顺序及截止、更新、标题三个排序方式，条件随资料变更重新计算', () => {
  const items = [
    entry('later', { text: 'ABC', updatedAt: '2026-11-17T00:00:00Z', schedule: schedule('2026-11-25') }),
    entry('earlier', { text: 'XYZ', updatedAt: '2026-11-18T00:00:00Z', schedule: schedule('2026-11-22') }),
    entry('pinned', { text: 'Pinned', pinned: true }),
  ];
  assert.deepEqual(ids(query(items, {}, 'date')), ['pinned', 'earlier', 'later']);
  assert.deepEqual(ids(query(items, {}, 'new')), ['pinned', 'earlier', 'later']);
  assert.deepEqual(ids(query(items, {}, 'title')), ['pinned', 'later', 'earlier']);
  assert.deepEqual(ids(query([...items, entry('new', { schedule: schedule('2026-11-21') })], { deadline: 'today' })), ['new']);
  assert.deepEqual(ids(query(items, { deadline: 'today' })), []);
});
