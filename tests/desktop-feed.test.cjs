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

const { resolveDesktopFeed, comparePendingRows } = require('../src/desktop-feed.ts');

function makeEntry(id, text, overrides = {}) {
  return {
    id,
    kind: 'task',
    text,
    done: false,
    archived: false,
    createdAt: '2026-12-01T09:00:00+08:00',
    updatedAt: '2026-12-08T09:00:00+08:00',
    categoryId: 'cat-work',
    ...overrides,
  };
}

function makeRow(id, text, date, time, overrides = {}) {
  const item = makeEntry(id, text, overrides);
  const occurrence = date
    ? { item, date, originalDate: date, time: time ?? null, done: false }
    : null;
  return { item, occurrence };
}

const today = '2026-12-08';
const now = new Date('2026-12-08T10:25:00+08:00');

test('默认未手动排序时，按截止时间由近到远排列（今日优先于未来，无排期在后）', () => {
  const rows = [
    makeRow('e-30', '年度总结', '2026-12-30', '17:00'),
    makeRow('e-none', '短信通道切换', null, null, { priorityLevel: 'important' }),
    makeRow('e-today', '五局附件上传接口问题排查', '2026-12-08', '16:00'),
    makeRow('e-09', '中台短信原型评审', '2026-12-09', '10:00'),
    makeRow('e-overdue', '昨日遗留缺陷', '2026-12-07', '18:00'),
  ];
  const sorted = [...rows].sort(comparePendingRows).map(row => row.item.id);
  assert.deepEqual(sorted, ['e-overdue', 'e-today', 'e-09', 'e-30', 'e-none']);
});

test('auto 模式下，面板第 1 条与悬浮球展示项严格一致，且完全尊重手动拖拽顺序', () => {
  const todayRows = [makeRow('e-today', '五局附件上传接口问题排查', '2026-12-08', '16:00')];
  const otherRows = [
    makeRow('e-thu', '每周四完成周报发给张总', '2026-12-10', '11:00', { priorityLevel: 'important' }),
    makeRow('e-30', '年度总结', '2026-12-30', '17:00'),
  ];
  // 用户手动将“每周四完成周报”拖到第 1 位，“五局附件”留在最后
  const savedOrder = ['e-thu', 'e-30', 'e-today'];
  const feed = resolveDesktopFeed({
    todayRows,
    otherRows,
    doneRows: [],
    activeCategory: null,
    content: 'auto',
    savedOrder,
    today,
    now,
    dock: 'float',
    floatingBallEmptyMode: 'next',
  });
  assert.equal(feed.feedGroups[0].id, 'pending');
  assert.deepEqual(feed.feedGroups[0].rows.map(r => r.item.id), ['e-thu', 'e-30', 'e-today']);
  assert.equal(feed.compactRow.item.id, 'e-thu');
  assert.equal(feed.compactCount, 3);
});

test('今日无待办时，悬浮球在 next 模式下仍严格遵循手动顺序，不再退化为忽略顺序的日期扫描', () => {
  const otherRows = [
    makeRow('e-09', '明天评审', '2026-12-09', '10:00'),
    makeRow('e-30', '年度总结', '2026-12-30', '17:00'),
  ];
  const feed = resolveDesktopFeed({
    todayRows: [],
    otherRows,
    doneRows: [],
    activeCategory: null,
    content: 'auto',
    savedOrder: ['e-30', 'e-09'],
    today,
    now,
    dock: 'float',
    floatingBallEmptyMode: 'next',
  });
  assert.equal(feed.feedGroups[0].rows[0].item.id, 'e-30');
  assert.equal(feed.compactRow.item.id, 'e-30');
  assert.equal(feed.isUpcomingFallback, false);
});

test('today 模式下，纸笺面板首组与悬浮球同源均优先“今日待办”，手动调序同步生效', () => {
  const todayRows = [
    makeRow('t-1', '今日任务 A', '2026-12-08', '14:00'),
    makeRow('t-2', '今日任务 B', '2026-12-08', '16:00'),
  ];
  const otherRows = [makeRow('f-1', '周四任务', '2026-12-10', '11:00')];
  const feed = resolveDesktopFeed({
    todayRows,
    otherRows,
    doneRows: [],
    activeCategory: null,
    content: 'today',
    savedOrder: ['f-1', 't-2', 't-1'],
    today,
    now,
    dock: 'float',
    floatingBallEmptyMode: 'next',
  });
  assert.equal(feed.feedGroups[0].id, 'today');
  assert.deepEqual(feed.feedGroups[0].rows.map(r => r.item.id), ['t-2', 't-1']);
  assert.equal(feed.feedGroups[1].id, 'later');
  assert.deepEqual(feed.feedGroups[1].rows.map(r => r.item.id), ['f-1']);
  assert.equal(feed.compactRow.item.id, 't-2');
  assert.equal(feed.compactCount, 2);
});

test('today 模式今日为空且配置为 idle 时悬浮球静默；配置为 next 时预告后续首条且面板自动展开后续组', () => {
  const otherRows = [
    makeRow('f-2', '后天任务', '2026-12-10', '10:00'),
    makeRow('f-1', '明天任务', '2026-12-09', '10:00'),
  ];
  const idleFeed = resolveDesktopFeed({
    todayRows: [],
    otherRows,
    doneRows: [],
    activeCategory: null,
    content: 'today',
    savedOrder: ['f-2', 'f-1'],
    today,
    now,
    dock: 'float',
    floatingBallEmptyMode: 'idle',
  });
  assert.equal(idleFeed.floatIdleEmpty, true);
  assert.equal(idleFeed.compactRow, undefined);
  assert.equal(idleFeed.compactCount, 0);

  const nextFeed = resolveDesktopFeed({
    todayRows: [],
    otherRows,
    doneRows: [],
    activeCategory: null,
    content: 'today',
    savedOrder: ['f-2', 'f-1'],
    today,
    now,
    dock: 'float',
    floatingBallEmptyMode: 'next',
  });
  assert.equal(nextFeed.isUpcomingFallback, true);
  assert.equal(nextFeed.compactRow.item.id, 'f-2');
  assert.equal(nextFeed.feedGroups[1].defaultOpen, true);
});

test('专注进行中时，悬浮球优先展示当前专注事项', () => {
  const focusRow = makeRow('e-focus', '当前专注任务', '2026-12-09', '10:00');
  const todayRows = [makeRow('e-today', '今日任务', '2026-12-08', '16:00')];
  const feed = resolveDesktopFeed({
    todayRows,
    otherRows: [focusRow],
    doneRows: [],
    activeCategory: null,
    content: 'auto',
    savedOrder: ['e-today', 'e-focus'],
    today,
    now,
    dock: 'float',
    floatingBallEmptyMode: 'next',
    focusedRow: focusRow,
  });
  assert.equal(feed.compactRow.item.id, 'e-focus');
});
