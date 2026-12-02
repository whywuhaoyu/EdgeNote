const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const principal = '未来七天交付';
const detached = '客户资料检查';
const renamed = '客户资料备查与项目交付后续回访记录';
const extraCategories = [{ id: 'c2-detached', name: '客户资料' },
  ...Array.from({ length: 33 }, (_, index) => ({ id: `c2-category-${index}`, name: `验收分类 ${index + 1}` }))];

function fixtures(item, rule, day) {
  const match = { tags: ['交付', '复核'], priorityLevel: 'urgent' };
  return [
    item('c2-single', '准备发布说明\n发布核对清单。', 'task', rule(1, '09:20'), match),
    item('c2-repeat', '校对周期交付\n发布核对与签字。', 'task', rule(-2, '16:00', 'daily'), {
      ...match, overrides: {
        [day(-2)]: { date: day(0), time: '08:00', skipped: false },
        [day(-1)]: { date: day(-1), time: '16:00', skipped: true },
      },
    }),
    item('c2-wrong-tag', '发布核对的其他项目', 'task', rule(1, null), { ...match, tags: ['交付中', '复核'] }),
    item('c2-archived', '发布核对归档', 'task', rule(0, null), { ...match, archived: true }),
    item('c2-trashed', '发布核对废纸篓', 'task', rule(0, null), { ...match, trashed: true }),
    item('c2-no-date', '发布核对未排期', 'task', null, match),
    item('c2-old-completion', '升级前已完成', 'task', rule(-15, null), { done: true }),
    item('c2-note', '发布核对纸笺', 'note', rule(0, null), match),
  ];
}

function blockSnapshotWrite(filename) {
  const code = [
    'import ctypes as c, ctypes.wintypes as w, sys',
    'kernel = c.WinDLL("kernel32", use_last_error=True)',
    'kernel.CreateFileW.argtypes = [w.LPCWSTR,w.DWORD,w.DWORD,c.c_void_p,w.DWORD,w.DWORD,w.HANDLE]',
    'kernel.CreateFileW.restype = w.HANDLE',
    'kernel.CloseHandle.argtypes = [w.HANDLE]',
    'handle = kernel.CreateFileW(sys.argv[1], 0x80000000, 3, None, 3, 0, None)',
    'assert handle != c.c_void_p(-1).value, c.WinError(c.get_last_error())',
    'print("ready", flush=True)',
    'try: sys.stdin.readline()',
    'finally: kernel.CloseHandle(handle)',
  ].join('\n');
  const child = spawn('python', ['-X', 'utf8', '-c', code, filename], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdin.on('error', () => {});
  let output = '';
  let error = '';
  child.stdout.on('data', bytes => { output += bytes; });
  child.stderr.on('data', bytes => { error += bytes; });
  const check = () => {
    assert.equal(child.exitCode, null, error);
    return output.includes('ready');
  };
  return { check, release: () => {
    if (child.exitCode !== null) return Promise.resolve();
    return new Promise(resolve => {
      child.once('close', resolve);
      child.stdin.end('\n');
    });
  } };
}

module.exports = async function verifySavedViews({ main, bench, invoke, state, change, wait, shot, pass, probe,
  windowFor, getPage, restart, run, dataDir, day, getPid }) {
  const button = (scope, name) => scope.getByRole('button', { name, exact: true });
  const filterButton = () => bench.locator('.saved-view-filter-button');
  const sidebar = () => bench.locator('.category-rail');
  const railTab = name => button(sidebar(), name);
  const categoryList = () => sidebar().locator('.category-options');
  const rail = () => bench.getByRole('region', { name: '常用视图', exact: true });
  const manager = () => bench.getByRole('dialog', { name: '全部视图', exact: true });
  const managerTrigger = () => button(rail(), '管理视图');
  const viewActions = name => button(manager(), `视图操作：${name}`);
  const viewMenu = () => manager().getByRole('menu');
  const filter = () => bench.getByRole('dialog', { name: '筛选纸笺', exact: true });
  const heading = name => bench.getByRole('heading', { name, exact: true, level: 1 });
  const card = id => bench.locator(`article[data-entry-id="${id}"]`);
  const getView = async name => (await state()).data.savedViews.find(value => value.name === name);
  const apply = async (controls = filter()) => {
    await button(controls, '应用筛选').click();
    await controls.waitFor({ state: 'hidden' });
  };
  const openFilters = async () => {
    await filterButton().click();
    await filter().waitFor();
    return filter();
  };
  const expectRailTab = async name => {
    await wait(async () => await railTab(name).getAttribute('aria-pressed') === 'true', '侧栏已切到' + name);
  };
  const selectRailTab = async name => {
    const tab = railTab(name);
    if (await tab.getAttribute('aria-pressed') !== 'true') await tab.click();
    await expectRailTab(name);
  };
  const openManager = async () => {
    await selectRailTab('常用视图');
    await managerTrigger().click();
    await manager().waitFor();
    return manager();
  };
  const chooseViewAction = async (name, action) => {
    await viewActions(name).click();
    await viewMenu().getByRole('menuitem', { name: `${action}视图：${name}`, exact: true }).click();
  };
  const openRailView = async name => {
    await selectRailTab('常用视图');
    await button(rail(), name).click();
    await heading(name).waitFor();
  };
  const nameView = async (dialog, name, savingLabel = '保存为视图…') => {
    await button(dialog, savingLabel).click();
    await dialog.getByRole('textbox', { name: '视图名称', exact: true }).fill(name);
    await button(dialog, '保存视图').click();
    await dialog.waitFor({ state: 'hidden' });
    return wait(() => getView(name), '保存视图 ' + name);
  };
  const field = (controls, name) => controls.getByRole('combobox', { name, exact: true });
  const record = async (entryId, occurrenceDate) => (await state()).data.completionRecords.find(value =>
    value.entryId === entryId && value.occurrenceDate === occurrenceDate);
  const visibleIds = () => bench.locator('article[data-entry-id]').evaluateAll(nodes => nodes.map(node => node.dataset.entryId));
  const matchResults = async ids => wait(async () => JSON.stringify(await visibleIds()) === JSON.stringify(ids), '列表显示 ' + ids.join(', '));
  const expectFocused = control => wait(() => control.evaluate(node => node === document.activeElement), '焦点返回预期入口');
  const resize = async (width, height) => {
    const originalWindow = windowFor('悬笺 · 纸笺中心');
    assert(originalWindow);
    const dpiScale = originalWindow.dpi / 96;
    probe('resize', originalWindow.hwnd, Math.round(width * dpiScale), Math.round(height * dpiScale));
    await wait(() => bench.evaluate(([width, height]) => Math.abs(innerWidth - width) <= 2 && Math.abs(innerHeight - height) <= 2,
      [width, height]), `实际 ${width}×${height} 窗口`);
  };
  const checkRail = async count => {
    assert.equal(await rail().locator('.saved-views-rail-choice:visible').count(), Math.min(count, 4));
    assert.equal((await managerTrigger().innerText()).trim(), '管理视图', '管理入口不重复显示视图总数');
    if (count) assert.equal(await sidebar().getByText(`${count} 个视图`, { exact: true }).count(), 1);
    const reachable = control => control.evaluate(node => {
      const rect = node.getBoundingClientRect();
      return node.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
    });
    const manager = managerTrigger();
    const managerStart = await manager.boundingBox();
    assert(managerStart && await reachable(manager), '管理视图按钮始终在首屏完整可点');
    const choices = rail().locator('.saved-views-rail-choice');
    for (const choice of await choices.all()) {
      await choice.scrollIntoViewIfNeeded();
      assert(await reachable(choice), '滚动后每条常用视图均能打开');
    }
    const managerEnd = await manager.boundingBox();
    assert(managerEnd && Math.abs(managerStart.y - managerEnd.y) <= 1 && await reachable(manager),
      '常用视图滚动时管理入口固定在原位');
    if (count) await rail().locator('.saved-views-rail-rows').evaluate(node => { node.scrollTop = 0; });
  };

  const initial = await state();
  assert.deepEqual(initial.data.savedViews, []);
  assert.deepEqual(initial.data.completionRecords, []);
  assert.equal(initial.data.completionTrackingStartedOn, day(0));
  assert.equal(initial.data.items.find(value => value.id === 'c2-old-completion').done, true);
  await openManager();
  await manager().getByRole('heading', { name: '还没有常用视图' }).waitFor();
  await shot(bench, 'saved-views-01-empty');
  await bench.keyboard.press('Escape');
  await manager().waitFor({ state: 'hidden' });
  const initialSize = await bench.evaluate(() => [innerWidth, innerHeight]);
  if (await bench.evaluate(() => screen.availHeight >= 760)) {
    assert(Math.abs(initialSize[1] - 760) <= 2, '纸笺看板默认窗口高为 760 像素');
  }
  await shot(bench, 'saved-views-sidebar-default-height');
  pass('纸笺看板首次打开尺寸为 ' + initialSize.join('×'));
  await resize(700, 520);
  await checkRail(0);
  assert(await rail().locator('.saved-views-rail-empty small').evaluate(node => node.getClientRects().length === 1 &&
    node.getBoundingClientRect().height <= parseFloat(getComputedStyle(node).lineHeight) + 1), '短提示保持一行');
  await bench.evaluate(() => new Promise(resolve => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  }));
  await shot(bench, 'saved-views-16-sidebar-narrow-empty');
  await resize(...initialSize);
  pass('旧库默认空视图，原有完成状态保留，只记录功能启用后的真实完成日期');

  const controls = await openFilters();
  const keyword = controls.getByRole('searchbox', { name: '关键词', exact: true });
  assert(await keyword.evaluate(node => node === document.activeElement));
  await keyword.fill('发布核对');
  await field(controls, '归属分类').selectOption('work');
  await field(controls, '类型').selectOption('task');
  await field(controls, '优先级').selectOption('urgent');
  await controls.getByText('未完成', { exact: true }).click();
  await field(controls, '截止范围').selectOption('next-seven');
  await field(controls, '添加筛选标签').selectOption('交付');
  await field(controls, '添加筛选标签').selectOption('复核');
  await shot(bench, 'saved-views-02-filter-light');
  await apply(controls);
  await matchResults(['c2-repeat', 'c2-single']);
  assert.equal(await card('c2-repeat').getAttribute('data-occurrence'), day(-2));
  await selectRailTab('分类');
  const saved = await nameView(await openFilters(), principal);
  assert.deepEqual(saved.filters, { keyword: '发布核对', categoryId: 'work', kind: 'task', tags: ['交付', '复核'],
    priority: 'urgent', status: 'open', deadline: 'next-seven' });
  assert.equal(saved.sortMode, 'date');
  await heading(principal).waitFor();
  await expectRailTab('常用视图');
  await shot(bench, 'saved-views-03-selected-light');
  await resize(700, 520);
  await checkRail(1);
  assert.equal(await button(rail(), principal).getAttribute('aria-pressed'), 'true');
  await shot(bench, 'saved-views-17-sidebar-narrow-single');
  await resize(...initialSize);
  pass('组合条件保存为视图，生效日期内只显示一条最早匹配周期，精确标签、类型与归档隔离正确');

  const wrongTag = (await state()).data.items.find(item => item.id === 'c2-wrong-tag');
  for (const tags of [['交付', '复核'], wrongTag.tags]) {
    const current = (await state()).data.items.find(item => item.id === wrongTag.id);
    await change(bench, { type: 'saveEntry', id: current.id, expectedRevision: current.revision, kind: current.kind,
      text: current.text, categoryId: current.categoryId, schedule: current.schedule,
      priorityLevel: current.priorityLevel, tags });
    await matchResults(tags === wrongTag.tags ? ['c2-repeat', 'c2-single'] : ['c2-repeat', 'c2-single', 'c2-wrong-tag']);
  }
  pass('已有纸笺修改标签后立即进入或离开常用视图');

  await card('c2-repeat').getByRole('checkbox', { name: /^完成本次：/ }).click();
  assert.deepEqual(await wait(() => record('c2-repeat', day(-2)), '改期周期完成记录'),
    { entryId: 'c2-repeat', occurrenceDate: day(-2), completedOn: day(0) });
  await wait(async () => await card('c2-repeat').getAttribute('data-occurrence') === day(0), '本日第二期进入视图');
  await card('c2-single').getByRole('checkbox', { name: /^完成本次：/ }).click();
  assert.deepEqual(await wait(() => record('c2-single', null), '单次完成记录'),
    { entryId: 'c2-single', occurrenceDate: null, completedOn: day(0) });
  await matchResults(['c2-repeat']);

  await openFilters();
  await filter().getByText('已完成', { exact: true }).click();
  await apply();
  await matchResults(['c2-repeat', 'c2-single']);
  assert.equal(await card('c2-repeat').getAttribute('data-occurrence'), day(-2));
  await bench.getByText('未保存修改', { exact: true }).waitFor();
  assert.equal((await getView(principal)).filters.status, 'open');
  await card('c2-single').getByRole('checkbox', { name: /^撤销完成：/ }).click();
  await wait(async () => !await record('c2-single', null), '撤销单次完成删除记录');
  await card('c2-repeat').getByRole('checkbox', { name: /^撤销完成：/ }).click();
  await wait(async () => !await record('c2-repeat', day(-2)), '撤销周期完成删除记录');
  await matchResults([]);
  const retryView = await nameView(await openFilters(), '最近已完成', '另存视图…');
  assert.equal(retryView.filters.status, 'completed');
  assert.equal((await getView(principal)).filters.status, 'open');
  await openRailView(principal);
  await card('c2-single').getByRole('checkbox', { name: /^完成本次：/ }).click();
  await wait(() => record('c2-single', null), '重新完成记录');
  await card('c2-repeat').getByRole('checkbox', { name: /^完成本次：/ }).click();
  await wait(() => record('c2-repeat', day(-2)), '重新完成改期周期记录');
  pass('单次和改期周期的完成日是实际本地日期，撤销立即删除记录，临时筛选可另存且原视图保持');

  async function createFromBoard(name, categoryId = '') {
    await button(bench, '纸笺看板').click();
    const controls = await openFilters();
    if (categoryId) await field(controls, '归属分类').selectOption(categoryId);
    return nameView(controls, name);
  }
  await createFromBoard(detached, 'c2-detached');
  await createFromBoard('归档前核对');
  await createFromBoard('最近收集');
  await expectRailTab('常用视图');
  await heading('最近收集').waitFor();
  assert.equal(await rail().locator('.saved-views-rail-choice').count(), 4);
  await managerTrigger().waitFor();
  await selectRailTab('分类');
  await rail().waitFor({ state: 'hidden' });
  await categoryList().waitFor();
  await heading('最近收集').waitFor();
  await selectRailTab('常用视图');
  await heading('最近收集').waitFor();
  await openManager();
  assert.equal(await manager().getByRole('button', { name: /^打开视图：/ }).count(), 5);
  assert.equal(await manager().getByText('在侧栏显示', { exact: true }).count(), 1);
  assert.equal(await manager().getByText('其他视图', { exact: true }).count(), 1);
  await viewActions(detached).press('Enter');
  await viewMenu().waitFor();
  await shot(bench, 'saved-views-18-management-menu');
  await bench.keyboard.press('Escape');
  await viewMenu().waitFor({ state: 'hidden' });
  await manager().waitFor();
  await expectFocused(viewActions(detached));
  const editConditions = button(manager(), `编辑筛选条件：${detached}`);
  await editConditions.click();
  await filter().waitFor();
  await bench.keyboard.press('Escape');
  await filter().waitFor({ state: 'hidden' });
  await expectFocused(editConditions);
  await chooseViewAction(detached, '重命名');
  await manager().getByRole('textbox', { name: '视图名称', exact: true }).fill(renamed);
  await button(manager(), '保存').click();
  await wait(() => getView(renamed), '保存重命名后视图');
  const moveUp = button(manager(), '上移视图：最近收集');
  await wait(async () => !await moveUp.isDisabled(), '重命名界面解锁排序');
  await moveUp.press('Enter');
  await wait(async () => (await state()).data.savedViews[3].name === '最近收集', '键盘激活上移第 5 项');
  await expectFocused(moveUp);
  await shot(bench, 'saved-views-04-manager-light');
  await button(manager(), '打开视图：' + renamed).click();
  await heading(renamed).waitFor();
  await expectRailTab('常用视图');
  pass('侧栏独立切换分类和常用视图，查看入口时保留当前结果；全部视图支持打开、重命名和排序');

  const categoryAction = async (category, action) => {
    await selectRailTab('分类');
    const trigger = button(bench, `分类操作：${category}`);
    const row = bench.locator('.category-order-row').filter({ has: trigger });
    await row.scrollIntoViewIfNeeded();
    await row.hover();
    await trigger.click();
    await bench.getByRole('menu', { name: `${category}的分类操作`, exact: true })
      .getByRole('menuitem', { name: action, exact: true }).click();
  };
  await categoryAction('客户资料', '重命名');
  const categoryRename = bench.getByRole('dialog', { name: '重命名分类', exact: true });
  await categoryRename.getByRole('textbox', { name: '分类名称', exact: true }).fill('客户资料新名');
  await button(categoryRename, '保存').click();
  await categoryRename.waitFor({ state: 'hidden' });
  await bench.locator('.saved-view-conditions').getByText('分类 · 客户资料新名', { exact: true }).waitFor();
  assert.equal((await getView(renamed)).filters.categoryId, 'c2-detached');
  await categoryAction('客户资料新名', '删除分类');
  const remove = bench.getByRole('dialog', { name: '删除分类「客户资料新名」', exact: true });
  await button(remove, '删除分类').click();
  await remove.waitFor({ state: 'hidden' });
  const chooseAgain = button(bench, '重新选择分类');
  await chooseAgain.waitFor();
  await matchResults([]);
  assert.equal((await getView(renamed)).filters.categoryId, 'c2-detached');
  await shot(bench, 'saved-views-05-missing-category');
  await chooseAgain.click();
  await field(filter(), '归属分类').selectOption('work');
  await button(filter(), '更新视图').click();
  await filter().waitFor({ state: 'hidden' });
  await wait(async () => (await getView(renamed)).filters.categoryId === 'work', '更换失效分类');
  await card('c2-repeat').waitFor();
  pass('分类改名按 ID 跟随，分类删除后结果为空并引导重新选择，明确更新才保存替代分类');

  await openFilters();
  await field(filter(), '排序').selectOption('title');
  const snapshot = path.join(dataDir, 'edgenote-v3.json');
  const blocked = blockSnapshotWrite(snapshot);
  try {
    await wait(blocked.check, '只锁定隔离资料库的快照');
    await button(filter(), '更新视图').click();
    const alert = bench.getByRole('alertdialog', { name: /^(操作未完成|视图未保存)$/ });
    const failure = filter().getByRole('alert').filter({ hasText: '可以重试' });
    await alert.waitFor();
    await failure.waitFor();
    assert.equal((await getView(renamed)).sortMode, 'date');
    assert.equal(await field(filter(), '排序').inputValue(), 'title');
    await button(alert, '知道了').click();
    await alert.waitFor({ state: 'hidden', timeout: 2000 });
  } finally { await blocked.release(); }
  await button(filter(), '更新视图').click();
  await filter().waitFor({ state: 'hidden' });
  await wait(async () => (await getView(renamed)).sortMode === 'title', '释放锁后保存同一份条件');
  pass('真实写盘失败保留原视图和正在填写的条件，释放锁后直接重试成功');

  await selectRailTab('分类');
  await button(bench, '全局快速定位').click();
  const find = await getPage('quick-find');
  const search = find.getByRole('combobox', { name: '搜索纸笺', exact: true });
  await search.fill(principal);
  const viewResult = find.getByRole('option').filter({ hasText: principal });
  await viewResult.waitFor();
  assert.match(await viewResult.innerText(), /常用视图/);
  await shot(find, 'saved-views-06-global-find');
  await search.press('Enter');
  const finderOpen = () => Boolean(windowFor('悬笺 · 全局快速定位'));
  try {
    await wait(async () => !finderOpen() && await heading(principal).isVisible(), '定位浮窗关闭并打开对应视图', 5000);
    await expectRailTab('常用视图');
    pass('全局快速定位按视图名称命中，在当前资料库直接打开对应视图并显示视图侧栏');
  } catch (error) {
    const [title, dialogs, issue] = await Promise.all([
      bench.locator('.workbench-heading h1').allTextContents(), bench.getByRole('alertdialog').getByRole('heading').allTextContents(),
      find.getByRole('alert').allTextContents(),
    ]);
    throw Error(`${error.message}，纸笺中心=${title.join('、')}，弹窗=${dialogs.join('、')}，定位提示=${issue.join('、')}，浮窗还在=${finderOpen()}`, { cause: error });
  }

  const checkBottomActions = async (buttonHeight = 30) => {
    const rows = await sidebar().locator('.rail-bottom .rail-action:visible').evaluateAll(nodes => nodes.map(node => {
      const { left, right, top, bottom, width, height } = node.getBoundingClientRect();
      const glyph = node.querySelector(':scope > .glyph')?.getBoundingClientRect();
      const labels = [...node.querySelectorAll(':scope > span:not(.glyph), :scope > small')];
      return { left, right, top, bottom, width, height, iconVisible: Boolean(glyph?.width && glyph?.height),
        fits: node.scrollWidth <= node.clientWidth + 1 && labels.every(label => label.scrollWidth <= label.clientWidth + 1),
        reachable: node.contains(document.elementFromPoint(left + width / 2, top + height / 2)) };
    }));
    assert.equal(rows.length, 4, '主题、设置、版本记录和使用说明均可直接访问');
    for (const [index, row] of rows.entries()) {
      assert(Math.abs(row.left - rows[0].left) <= 1 && Math.abs(row.right - rows[0].right) <= 1,
        '四个入口都占满底栏宽度');
      if (index) assert(row.top >= rows[index - 1].bottom + 5, '底栏各入口分别占一行，行间留空');
      assert(row.height >= buttonHeight - 1 && row.width >= 64 && row.fits && row.reachable && row.iconVisible,
        `底栏第 ${index + 1} 个入口应完整可点且图标和文字不裁切，实测 ${JSON.stringify(row)}`);
    }
  };
  await resize(700, 520);
  await change(bench, { type: 'setSettings', settings: { ...(await state()).data.settings, islandTheme: 'graphite', uiFontScale: 120 } });
  await wait(() => bench.evaluate(() => document.querySelector('.workbench')?.dataset.theme === 'graphite'
    && document.documentElement.style.getPropertyValue('--ui-font-scale') === '1.2'), '石墨主题和 120% 字号');
  const currentOrder = await visibleIds();
  await selectRailTab('分类');
  assert(await categoryList().locator('.category-order-row').count() >= 30, '窄窗验收至少包含 30 个可排序分类');
  const categoryTab = railTab('分类');
  const viewTab = railTab('常用视图');
  const startTop = (await viewTab.boundingBox()).y;
  const categoryScroll = await categoryList().evaluate(node => {
    node.scrollTop = node.scrollHeight;
    return node.scrollTop;
  });
  assert(categoryScroll > 100, '分类列表必须实际滚动到末尾');
  const headerReachable = tab => tab.evaluate(node => {
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.left >= 0 && rect.right <= innerWidth
      && rect.top >= 0 && rect.bottom <= innerHeight
      && node.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
  });
  assert(await headerReachable(categoryTab), '滚到分类末尾后分类入口仍可见可点');
  assert(await headerReachable(viewTab), '滚到分类末尾后无需向上滚动即可打开常用视图');
  assert(Math.abs((await viewTab.boundingBox()).y - startTop) <= 1, '分类滚动不会移动常用视图入口');
  assert(await headerReachable(button(sidebar(), '新建分类')), '窄窗滚动时仍可新建分类');
  await checkBottomActions();
  await shot(bench, 'saved-views-09-sidebar-narrow-categories-dark');
  await viewTab.press('Enter');
  await expectRailTab('常用视图');
  await heading(principal).waitFor();
  await matchResults(currentOrder);
  await checkRail(5);
  await resize(700, 560);
  await checkBottomActions(38);
  await checkRail(5);
  await shot(bench, 'saved-views-sidebar-560-taller-actions');
  await resize(700, 600);
  await checkBottomActions(38);
  await checkRail(5);
  await shot(bench, 'saved-views-sidebar-600-separate-actions');
  await resize(700, 520);
  pass('700×560 和 700×600 均为四行底栏，按钮加高至 38 像素，常用视图可滚动且管理入口固定');
  const counts = await rail().locator('.saved-views-rail-choice small').evaluateAll(nodes =>
    nodes.map(node => node.getBoundingClientRect().right));
  assert.equal(counts.length, 4, '四条视图各有一列匹配数量');
  assert(Math.max(...counts) - Math.min(...counts) <= 1, '长短标题的匹配数量右对齐');
  assert(await button(rail(), renamed).evaluate(node => {
    const label = [...node.children].find(child => child.textContent === node.getAttribute('aria-label'));
    const count = node.querySelector('small');
    return label && count && label.scrollWidth > label.clientWidth
      && label.getBoundingClientRect().right <= count.getBoundingClientRect().left;
  }), '窄窗长标题省略并给匹配数量留出独立空间');
  assert(await headerReachable(viewTab), '进入常用视图后两个入口仍可用');
  assert(await headerReachable(categoryTab), '进入常用视图后仍可返回分类');
  await openFilters();
  assert(await filter().evaluate(node => {
    const rect = node.getBoundingClientRect();
    return rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight
      && node.scrollWidth <= node.clientWidth + 1;
  }));
  await shot(bench, 'saved-views-07-filter-narrow-dark');
  await bench.keyboard.press('Escape');
  await filter().waitFor({ state: 'hidden' });
  await openManager();
  await shot(bench, 'saved-views-08-manager-narrow-dark');
  await bench.keyboard.press('Escape');
  await manager().waitFor({ state: 'hidden' });
  assert.equal(await rail().locator('.saved-views-rail-choice').count(), 4);
  await bench.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await shot(bench, 'saved-views-09-sidebar-narrow-dark');
  pass('700×520 石墨窄窗及 120% 字号下，滚到 30 多个分类末尾仍看得到两个入口；键盘切换不改当前结果，可滚动访问全部四条视图，管理入口固定');

  const infoNames = ['版本更新记录', '使用说明'];
  const closeInfo = async (name, returnTo) => {
    const dialog = bench.getByRole('dialog', { name, exact: true });
    await dialog.waitFor();
    if (name === '使用说明') {
      const tone = await bench.locator('.workbench').getAttribute('data-tone');
      const presentation = tone === 'dark' ? 'narrow-dark' : 'light';
      const tabs = dialog.getByRole('tablist', { name: '说明主题' });
      const guide = title => dialog.getByRole('tabpanel', { name: title, exact: true });
      const topic = title => tabs.getByRole('tab', { name: title, exact: true });
      assert.equal(await tabs.getByRole('tab').count(), 7);
      assert.equal(await tabs.getAttribute('aria-orientation'), 'vertical');
      await guide('快速记录').getByText('Ctrl+Alt+N', { exact: true }).waitFor();
      await shot(bench, `guide-01-capture-${presentation}`);
      await topic('快速记录').press('ArrowDown');
      await expectFocused(topic('查找与阅读'));
      await topic('查找与阅读').press('End');
      assert.equal(await topic('数据与备份').getAttribute('aria-selected'), 'true');
      await expectFocused(topic('数据与备份'));
      await guide('数据与备份').getByText('当前资料会先保存为恢复前备份。', { exact: false }).waitFor();
      assert(await dialog.evaluate(node => {
        const bounds = node.getBoundingClientRect();
        const content = node.querySelector('[role="tabpanel"]:not([hidden])');
        const steps = content.querySelector('.workbench-guide-steps');
        const action = node.querySelector('.workbench-guide-settings').getBoundingClientRect();
        return bounds.left >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight
          && steps.scrollWidth <= steps.clientWidth + 1 && action.top >= steps.getBoundingClientRect().bottom
          && action.bottom <= bounds.bottom;
      }), '窄窗和大字体下指南无横溢，备份入口始终在视窗内');
      await shot(bench, `guide-02-backup-${presentation}`);
      await topic('数据与备份').press('ArrowDown');
      assert.equal(await topic('快速记录').getAttribute('aria-selected'), 'true');
      await topic('分类与视图').click();
      await guide('分类与视图').getByText('未来七天（含今天）', { exact: false }).waitFor();
      pass(`使用说明七个主题可鼠标切换，键盘可直达备份并循环回到快记，${tone === 'dark' ? '石墨窄窗大字体' : '暖白窗口'}无横溢`);
    }
    await bench.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await expectFocused(returnTo);
  };
  await shot(bench, 'saved-views-14-sidebar-help-narrow-dark');
  for (const name of infoNames) {
    const trigger = railTab(name);
    assert(await headerReachable(trigger), `${name}能从底栏直接打开`);
    await trigger.click();
    await closeInfo(name, trigger);
  }
  await railTab('归档').click();
  await heading('归档').waitFor();
  await matchResults(['c2-archived']);
  await railTab('使用说明').click();
  const guideDialog = bench.getByRole('dialog', { name: '使用说明', exact: true });
  await guideDialog.getByRole('tab', { name: '数据与备份', exact: true }).click();
  await button(guideDialog, '前往数据与备份').click();
  await guideDialog.waitFor({ state: 'hidden' });
  await heading('全局设置').waitFor();
  assert.equal(await bench.getByRole('tab', { name: '数据与备份', exact: true }).getAttribute('aria-selected'), 'true');
  pass('窄窗底栏四项独立成行且均可直达，归档保留独立入口');

  const backupFile = path.join(run, '常用视图整库备份.json');
  const selectFile = async (control, title, filename, save = false) => {
    const clicked = control.click();
    clicked.catch(() => {});
    await wait(() => {
      const result = spawnSync('python', [path.join(__dirname, 'select-owned-file.py'),
        String(getPid()), title, filename, ...(save ? ['--save'] : [])], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      if (result.status === 2) return false;
      assert.equal(result.status, 0, result.error?.message || result.stderr);
      return true;
    }, title, 10000);
    await clicked;
  };
  async function openDataSettings() {
    await invoke(main, 'open_workbench', { section: 'settings' });
    await bench.getByRole('tab', { name: '数据与备份', exact: true }).click();
  }
  await bench.getByRole('tab', { name: '数据与备份', exact: true }).click();
  await selectFile(button(bench, '导出资料库备份'), '保存悬笺备份', backupFile, true);
  const backup = await wait(() => {
    try { return JSON.parse(fs.readFileSync(backupFile, 'utf8')).data; }
    catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
      return false;
    }
  }, '已写出整库备份');
  const compareData = async data => {
    assert.deepEqual(data.savedViews, backup.savedViews);
    assert.deepEqual(data.completionRecords, backup.completionRecords);
    assert.equal(data.completionTrackingStartedOn, backup.completionTrackingStartedOn);
  };
  await compareData((await state()).data);
  await button(bench, '返回纸笺中心').click();
  await openManager();
  await chooseViewAction('归档前核对', '删除');
  await wait(async () => !await getView('归档前核对'), '删除视图');
  assert.equal((await state()).data.items.length, initial.data.items.length);
  await bench.keyboard.press('Escape');
  await manager().waitFor({ state: 'hidden' });
  await openDataSettings();
  await selectFile(button(bench, '恢复备份'), '选择悬笺备份', backupFile);
  const restore = bench.getByRole('dialog', { name: '恢复备份', exact: true });
  await button(restore, '确认恢复').click();
  await restore.waitFor({ state: 'hidden' });
  await wait(() => getView('归档前核对'), '恢复被删除的视图');
  await compareData((await state()).data);
  main = await restart();
  await compareData((await state()).data);
  await invoke(main, 'open_workbench', { section: 'all' });
  bench = await getPage('workbench');
  await resize(800, 540);
  await change(bench, { type: 'setSettings', settings: { ...(await state()).data.settings,
    paperPreset: 'warm', islandTheme: 'warm', uiFontScale: 100 } });
  await wait(async () => await bench.locator('.workbench').getAttribute('data-theme') === 'warm', '800×540 暖白主题');
  await expectRailTab('分类');
  await shot(bench, 'saved-views-10-stitch-categories');
  await resize(800, 640);
  await checkBottomActions(38);
  await shot(bench, 'saved-views-15-sidebar-full-light');
  for (const name of infoNames) {
    const trigger = railTab(name);
    await trigger.click();
    await closeInfo(name, trigger);
  }
  pass('800×640 暖白模式下四个底栏入口分别占一行，版本记录和使用说明可分别打开');
  await resize(800, 540);
  await openRailView(principal);
  await rail().locator('.saved-views-rail-more').scrollIntoViewIfNeeded();
  await shot(bench, 'saved-views-11-stitch-selected');
  await openFilters();
  await shot(bench, 'saved-views-12-stitch-filter');
  await bench.keyboard.press('Escape');
  await filter().waitFor({ state: 'hidden' });
  await openManager();
  await shot(bench, 'saved-views-13-stitch-manager');
  await bench.keyboard.press('Escape');
  await manager().waitFor({ state: 'hidden' });
  await wait(async () => await card('c2-repeat').getAttribute('data-occurrence') === day(0), '重启后仍显示周期下一条匹配期次');
  pass('Windows 原生文件对话框整库恢复及实际进程重启后，视图顺序、条件和完成记录一致');

  const otherDirectory = path.join(run, '隔离资料库二');
  fs.mkdirSync(otherDirectory);
  const oldLibrary = path.join(otherDirectory, 'edgenote.json');
  const legacy = JSON.parse(fs.readFileSync(path.join(dataDir, 'edgenote-v2.json'), 'utf8')).data;
  legacy.items = [{ ...legacy.items[0], id: 'c2-other-library', text: '切换资料库验收', schedule: null }];
  fs.writeFileSync(oldLibrary, JSON.stringify(legacy));
  await openDataSettings();
  const originalGeneration = (await state()).generation;
  await selectFile(button(bench, '选择旧库'), '选择旧库文件', oldLibrary);
  const switchDialog = bench.getByRole('dialog', { name: '切换数据目录', exact: true });
  await button(switchDialog, '备份并切换').click();
  await switchDialog.waitFor({ state: 'hidden' });
  const switched = await wait(async () => {
    const snapshot = await state();
    return snapshot.generation > originalGeneration && snapshot;
  }, '切换到第二个隔离库');
  assert.deepEqual(switched.data.savedViews, []);
  assert.deepEqual(switched.data.completionRecords, []);
  assert.deepEqual(switched.data.items.map(item => item.id), ['c2-other-library']);
  await button(bench, '回退到上一个目录').click();
  const rollback = bench.getByRole('dialog', { name: '回退数据目录', exact: true });
  await button(rollback, '备份并回退').click();
  await rollback.waitFor({ state: 'hidden' });
  await wait(() => getView(principal), '切回第一个隔离库');
  await compareData((await state()).data);
  pass('切换另一旧资料库时无原库视图和完成记录，回退后原库数据完整可用');

  await button(bench, '返回纸笺中心').click();
  const original = (await state()).data.items.find(value => value.id === 'c2-no-date');
  await change(bench, { type: 'setTrashed', id: original.id, trashed: true });
  await sidebar().locator('.trash-choice').click();
  await heading('废纸篓').waitFor();
  const restoreEntry = button(card(original.id), `还原：${original.text}`);
  assert(await restoreEntry.evaluate(node => node.getAttribute('type') === 'button'
    && Boolean(node.querySelector('.glyph')) && parseFloat(getComputedStyle(node).borderTopWidth) >= 1));
  await shot(bench, 'saved-views-19-trash-restore');
  await restoreEntry.press('Enter');
  await card(original.id).waitFor({ state: 'hidden' });
  const items = (await state()).data.items;
  const restored = items.find(value => value.id === original.id);
  assert(!restored.trashed && items.find(value => value.id === 'c2-trashed').trashed);
  assert.deepEqual([restored.text, restored.tags, restored.categoryId, restored.checklist],
    [original.text, original.tags, original.categoryId, original.checklist]);
  await selectRailTab('分类');
  await railTab('全部纸笺').click();
  await card(original.id).waitFor();
  pass('带边框和图标的还原按钮支持键盘操作，仅还原对应纸笺并保留原文、分类、标签及清单');
};

module.exports.extraCategories = extraCategories;
module.exports.fixtures = fixtures;
