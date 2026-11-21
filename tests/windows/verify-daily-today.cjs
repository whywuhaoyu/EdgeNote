const assert = require('node:assert/strict');

module.exports = async function verifyDailyToday({ main, bench, invoke, state, change, wait, shot, pass, probe, windowFor, getPage, day }) {
  const prefix = 'daily-today-';
  const today = day();
  const defaults = (await state()).data.defaultCategories;
  const button = name => bench.getByRole('button', { name, exact: true });
  const search = bench.getByRole('searchbox', { name: '搜索纸笺和标签', exact: true });
  const row = name => bench.locator(`article[data-entry-id="${prefix}${name}"]`);
  const visibleIds = () => bench.locator(`article[data-entry-id^="${prefix}"]`).evaluateAll(
    nodes => nodes.map(node => node.dataset.entryId.slice('daily-today-'.length)),
  );
  const create = (name, kind, text, scheduled, priority = 'normal') => change(main, {
    type: 'saveEntry', id: prefix + name, expectedRevision: null, kind, text, categoryId: defaults[kind], priority,
    schedule: scheduled == null ? null : { date: day(scheduled), time: null, remind: false, repeat: 'none' },
  });
  await create('pinned', 'task', 'B 到期验收', 0);
  await change(main, { type: 'setPinned', id: prefix + 'pinned', pinned: true });
  await create('task', 'task', 'A 今日核对', 0);
  await create('note', 'note', '月末沟通小记', 0);
  await change(main, { type: 'setDone', id: prefix + 'note', date: today, done: true });
  await create('past-note', 'note', '上周会议小记', -2, 'urgent');
  await create('overdue', 'task', 'C 逾期单次待办', -1, 'urgent');
  await create('done', 'task', '已处理的到期待办', 0);
  await change(main, { type: 'setDone', id: prefix + 'done', date: today, done: true });
  await create('archive', 'note', '供测试的归档纸笺', null);
  await change(main, { type: 'setArchived', id: prefix + 'archive', archived: true });

  await button('今日事务').click();
  await row('note').waitFor();
  const scope = bench.locator('.entry-scope-group-heading');
  assert.deepEqual(await visibleIds(), ['pinned', 'task', 'note']);
  assert.deepEqual(await scope.allTextContents(), ['待办2 项', '今日纸笺1 项']);
  await shot(bench, 'daily-today-groups-light');

  await button('筛选纸笺').click();
  const filter = bench.getByRole('dialog', { name: '筛选纸笺', exact: true });
  assert.equal(await filter.getByRole('combobox', { name: '类型', exact: true }).inputValue(), 'all');
  assert.equal(await filter.getByRole('combobox', { name: '截止范围', exact: true }).inputValue(), 'today');
  await filter.getByRole('button', { name: '应用筛选', exact: true }).click();
  await row('note').waitFor();
  assert.ok((await visibleIds()).includes('task'), '当天筛选保留普通纸笺和待办');

  await button('今日与逾期').click();
  await row('overdue').waitFor();
  assert.deepEqual(await visibleIds(), ['pinned', 'overdue', 'task', 'note'], '逾期不会挤掉置顶待办');
  assert.equal(await row('overdue').locator('.entry-overdue-tag').count(), 1);
  assert.equal(await row('past-note').count(), 0, '过往普通纸笺不算逾期');
  const sort = bench.getByRole('combobox', { name: '排序', exact: true });
  await sort.selectOption('title');
  await wait(async () => (await visibleIds()).join() === 'pinned,task,overdue,note', '逾期不改变用户所选排序');
  await shot(bench, 'daily-agenda-order-light');
  await sort.selectOption('date');
  await button('筛选逾期待办').click();
  await wait(async () => (await visibleIds()).join() === 'overdue', '逾期待办范围仅显示任务');
  await button('今日事务').click();
  await button('新建待办').click();
  const createDialog = bench.locator('.create-entry-dialog[open]');
  const newText = '在今日事务新建的验收待办';
  await createDialog.getByRole('textbox', { name: '纸笺内容' }).fill(newText);
  await createDialog.getByRole('button', { name: '创建纸笺', exact: true }).click();
  const saved = await wait(async () => (await state()).data.items.find(item => item.text === newText), '今日预填待办写入');
  assert.equal(saved.kind, 'task');
  assert.equal(saved.schedule.date, today);
  await bench.locator(`article[data-entry-id="${saved.id}"]`).waitFor();
  pass('今日事务分组计数、当天双类型筛选、逾期仅待办、用户排序与新建预填均通过');

  await button('纸笺看板').click();
  await bench.keyboard.press('Control+f');
  await wait(() => search.evaluate(node => node === document.activeElement), 'Ctrl+F 聚焦当前范围');
  assert.match(await search.getAttribute('title'), /搜索当前范围（Ctrl\+F）/);
  await search.fill('不会命中归档的关键词');
  await button('归档').click();
  assert.equal(await search.inputValue(), '');
  await row('archive').waitFor();
  await shot(bench, 'daily-archive-cleared');
  await button('归档').click();

  const sameTitle = '季度复盘定位';
  await create('find-exact', 'note', sameTitle, null);
  await create('find-partial', 'note', sameTitle + '正文摘录', null);
  const filters = { keyword: '', categoryId: null, kind: 'all', tags: [], priority: 'all', status: 'all', deadline: 'all' };
  for (const [id, name] of [['daily-partial-view', sameTitle + '常用'], ['daily-exact-view', sameTitle]]) {
    await change(main, { type: 'saveView', view: { id, name, filters, sortMode: 'date' }, expectedRevision: null });
  }
  const globalSearch = button('全局快速定位');
  assert.match(await globalSearch.getAttribute('title'), /Ctrl\+Alt\+F/);
  assert.equal(await search.locator('..').locator('.stitch-symbol').textContent(), 'search');
  assert.match(await globalSearch.locator('svg path').getAttribute('d'), /M12 10v4/);
  await globalSearch.click();
  const find = await getPage('quick-find');
  await find.getByRole('combobox', { name: '搜索纸笺' }).fill(sameTitle);
  const found = find.getByRole('option');
  await wait(async () => await found.count() === 4, '搜索命中两条纸笺及两个视图');
  assert.deepEqual(await found.locator('.quick-find-row-title').allTextContents(),
    [sameTitle, sameTitle, sameTitle + '正文摘录', sameTitle + '常用']);
  const { data } = await state();
  const noteCategory = data.categories.find(category => category.id === data.defaultCategories.note).name;
  assert.deepEqual(await found.locator('.quick-find-row-meta').allTextContents(),
    [noteCategory, '常用视图', noteCategory, '常用视图']);
  await shot(find, 'daily-lookup-same-name');
  await find.getByRole('combobox', { name: '搜索纸笺' }).press('Enter');
  await wait(async () => await row('find-exact').getAttribute('data-quick-located') === 'true', '默认命中精确纸笺');
  pass('归档清空上一范围的关键词，当前搜索与全局定位有独立入口，同名结果默认定位纸笺');

  const previousSettings = (await state()).data.settings;
  await change(main, { type: 'setSettings', settings: { ...previousSettings, islandTheme: 'graphite', uiFontScale: 120 } });
  const frame = await wait(() => windowFor('悬笺 · 事务中心'), '事务中心原生窗口');
  probe('resize', frame.hwnd, Math.round(700 * frame.dpi / 96), Math.round(520 * frame.dpi / 96));
  await wait(() => bench.evaluate(() => innerWidth <= 704 && innerHeight <= 524), '700×520 窄窗');
  await button('今日事务').click();
  await row('note').waitFor();
  assert.equal(await bench.locator('.workbench-titlebar').evaluate(bar => bar.scrollWidth <= bar.clientWidth + 1), true);
  const entryList = bench.locator('.entry-list');
  assert.equal(await entryList.evaluate(list => list.scrollWidth <= list.clientWidth + 1), true);
  await entryList.evaluate(list => list.scrollTo({ top: 0, behavior: 'instant' }));
  await shot(bench, 'daily-today-dark-narrow');
  await row('note').scrollIntoViewIfNeeded();
  await shot(bench, 'daily-today-dark-narrow-notes');
  await change(main, { type: 'setSettings', settings: previousSettings });
  probe('resize', frame.hwnd, frame.width, frame.height);
  await button('纸笺看板').click();
  pass('今日分组在 700×520、120% 字号、石墨色窗口仍能读到两种搜索入口与列表');
};
