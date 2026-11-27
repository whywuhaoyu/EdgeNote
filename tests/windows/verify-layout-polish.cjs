// @author why
const assert = require('node:assert/strict');

module.exports = async function verifyLayoutPolish({ main, bench, invoke, state, change, wait, shot, pass, windowFor, probe, day }) {
  await invoke(main, 'open_workbench', { section: 'all' });
  const list = bench.locator('.entry-list');
  await list.waitFor();
  const frame = windowFor('悬笺 · 纸笺中心');
  const originalSettings = (await state()).data.settings;
  const search = bench.getByRole('searchbox', { name: '搜索纸笺和标签' });
  const prefix = '栏宽验收';
  const titles = Array.from({ length: 12 }, (_, i) => prefix + (i === 0 ? '短题' : i === 1 ? '全天长标题用于核对换行与优先级控件的位置' : String(i)));
  for (const [i, text] of titles.entries()) {
    await change(main, { type: 'saveEntry', id: 'layout-polish-' + i, expectedRevision: null, kind: 'task', text,
      categoryId: null, schedule: i < 2 ? { date: day(0), time: i === 0 ? '08:00' : null, repeat: 'none', remind: false } : null });
  }
  const geometry = () => bench.evaluate(() => {
    const list = document.querySelector('.entry-list');
    const edges = selector => {
      const rect = document.querySelector(selector)?.getBoundingClientRect();
      return rect ? [rect.left, rect.right] : null;
    };
    return { header: edges('.workbench-heading'), conditions: edges('.saved-view-conditions'), card: edges('.workbench-entry'),
      scrolls: list.scrollHeight > list.clientHeight };
  });
  const aligned = (a, b) => {
    assert(a && b, '缺少要对齐的元素');
    a.forEach((value, i) => assert(Math.abs(value - b[i]) <= 1, '左右边线应相差至多 1 CSS 像素：' + [a, b]));
  };
  const resize = async (width, height) => {
    probe('resize', frame.hwnd, Math.round(width * frame.dpi / 96), Math.round(height * frame.dpi / 96));
    await wait(() => bench.evaluate(([w, h]) => Math.abs(innerWidth - w) < 3 && Math.abs(innerHeight - h) < 3, [width, height]), '纸笺中心窗口尺寸');
  };
  const menu = bench.locator('.entry-menu:popover-open');
  const assertMenuAt = async direction => {
    await menu.waitFor();
    const position = await menu.evaluate(node => {
      const box = node.getBoundingClientRect(), anchor = node.previousElementSibling.getBoundingClientRect();
      return {
        direction: box.bottom <= anchor.top ? '上' : box.top >= anchor.bottom ? '下' : '重叠',
        reachable: [...node.querySelectorAll('button')].every(b => {
          const r = b.getBoundingClientRect();
          return b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
        }),
      };
    });
    assert.equal(position.direction, direction);
    assert(position.reachable, '每一项菜单操作均可直接点击');
  };

  try {
    await search.fill(prefix);
    await wait(async () => await list.locator('article').count() === titles.length, '已筛出测试纸笺');
    const normal = await geometry();
    assert(normal.scrolls);
    aligned(normal.header, normal.card);
    await search.fill(titles[0]);
    await wait(async () => await list.locator('article').count() === 1, '切换至短列表');
    const short = await geometry();
    assert(!short.scrolls);
    aligned(short.header, short.card);
    aligned(short.card, normal.card);
    await search.fill('无结果匹配布局验收');
    await list.locator('.empty-state').waitFor();
    aligned((await geometry()).header, normal.header);

    await search.fill(prefix);
    await bench.getByRole('button', { name: '筛选纸笺', exact: true }).click();
    await bench.getByRole('button', { name: '应用筛选', exact: true }).click();
    await bench.locator('.saved-view-conditions').waitFor();
    await invoke(bench, 'aux_window_control', { action: 'toggleMaximize' });
    await wait(async () => await bench.locator('.workbench').getAttribute('data-maximized') === 'true', '最大化样式生效');
    const maximized = await geometry();
    aligned(maximized.header, maximized.conditions);
    aligned(maximized.header, maximized.card);
    await shot(bench, 'layout-list-maximized');
    await invoke(bench, 'aux_window_control', { action: 'toggleMaximize' });
    await wait(async () => await bench.locator('.workbench').getAttribute('data-maximized') !== 'true', '还原窗口');
    await resize(700, 520);
    const narrow = await geometry();
    aligned(narrow.header, narrow.conditions);
    aligned(narrow.header, narrow.card);
    await shot(bench, 'layout-list-aligned');
    pass('看板有滚动条、单条、空结果和窄窗筛选的内容边线一致');

    await list.evaluate(node => { node.scrollTop = 0; });
    const first = list.locator('.entry-more summary').first();
    await first.click();
    await assertMenuAt('下');
    await menu.locator('button').first().press('Shift+Tab');
    assert(await first.evaluate(el => el === document.activeElement));
    await first.press('Escape');
    await menu.waitFor({ state: 'hidden' });
    const trigger = list.locator('.entry-more summary').nth(6);
    await trigger.evaluate(async node => {
      node.scrollIntoView({ block: 'center' });
      await new Promise(requestAnimationFrame);
      const list = node.closest('.entry-list');
      list.scrollTop += node.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom + 12;
    });
    const actedId = await trigger.evaluate(node => node.closest('article').dataset.entryId);
    await trigger.press('ArrowDown');
    await assertMenuAt('上');
    await shot(bench, 'layout-last-row-menu');
    await menu.locator('button').first().press('End');
    assert(await menu.locator('button').last().evaluate(el => el === document.activeElement));
    await bench.keyboard.press('Escape');
    assert(await trigger.evaluate(el => el === document.activeElement));
    await trigger.press('Enter');
    await menu.getByRole('button', { name: /^列表置顶：/ }).click();
    await wait(async () => (await state()).data.items.find(item => item.id === actedId)?.pinned, '置顶命中了刚打开菜单的纸笺');
    pass('更多菜单按上下边缘避让，每项可点击，键盘可导航并回焦');

    await change(main, { type: 'setSettings', settings: { ...originalSettings, islandTheme: 'graphite', uiFontScale: 120 } });
    await bench.getByRole('button', { name: '月历', exact: true }).click();
    const calendar = bench.getByTestId('calendar-app');
    await calendar.getByTestId('calendar-today').click();
    await wait(async () => await calendar.getAttribute('data-tone') === 'dark', '暗色主题已同步');
    for (let i = 0; i < 2; i++) {
      const row = calendar.locator('.agenda-card').filter({ has: bench.getByText(titles[i], { exact: true }) });
      await row.waitFor();
      const result = await row.evaluate(el => {
        const box = s => el.querySelector(s).getBoundingClientRect();
        const title = box('.agenda-item-title'), time = box('.agenda-meta .agenda-time'), priority = box('.agenda-priority');
        return { wraps: title.height > parseFloat(getComputedStyle(el.querySelector('.agenda-item-title')).lineHeight) + 1,
          metaBelow: time.width > 0 && time.top >= title.bottom && priority.top >= title.bottom,
          priorityVisible: priority.right <= el.getBoundingClientRect().right };
      });
      assert.equal(result.wraps, i === 1);
      assert(result.metaBelow && result.priorityVisible);
      assert.equal(await row.locator('.agenda-meta .agenda-time').innerText(), i ? '全天' : '08:00');
      await row.getByRole('combobox').selectOption('important');
      await wait(async () => (await state()).data.items.find(item => item.id === 'layout-polish-' + i)?.priorityLevel === 'important', '仍可直接更改优先级');
    }
    await shot(bench, 'layout-calendar-narrow-120');
    pass('窄月历120%字号下短题单行、长题换行，时间和优先级另起一行且可操作');
  } finally {
    probe('resize', frame.hwnd, frame.width, frame.height);
    await change(main, { type: 'setSettings', settings: originalSettings });
  }
};
