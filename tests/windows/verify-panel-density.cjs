const assert = require('node:assert/strict');

const categories = [
  '交付跟进', '会议纪要', '工作归档', '产品体验', '设计评审', '个人计划', '阅读笔记', '协作分工',
  '发布检查', '客户反馈', '项目排期', '日常复盘', '流程优化', '创意收集', '周报月报', '交接记录',
  '学习笔记', '资料整理', '沟通记录', '合同校对', '会议排期', '回访安排', '跨组合作', '风险跟踪',
  '图片审稿', '内测回访', '上线复盘', '暂存讨论',
].map((name, i) => ({ id: 'panel-cat-' + i, name }));

function seed(item, rule) {
  const titles = ['核对交付清单与负责人', '整理本周需求评审纪要', '确认界面字体与排版细节', '跟进上线后的回访安排'];
  const items = Array.from({ length: 72 }, (_, i) => {
    const categoryIndex = i < 40 ? (i % 2 ? 1 : 0) : i < 54 ? 2 : i < 62 ? 3 : 4 + i - 62;
    const title = i === 2 ? '跨部门设计验收前请逐项核对所有版本的界面规范、交接说明和关联项目负责人，并确认可以交付' : titles[i % 4] + ' ' + (i + 1);
    const body = '请逐项检查本次讨论结论、后续步骤及相关记录。' + (i < 3 ? ' 图纸编号 Q42。' : '');
    return item('panel-row-' + i, title + '\n' + body, 'task',
    i % 3 === 0 ? rule(1, '14:30', 'none', i === 54) : null, {
      categoryId: categories[categoryIndex].id, done: i >= 40 && i < 54 || (i >= 54 && i < 62 ? i >= 57 : i % 7 === 0),
      priority: i % 11 === 0, priorityLevel: i % 11 === 0 ? 'important' : 'normal',
    });
  });
  return {
    version: 3, generation: 1, revision: 1,
    data: {
      version: 1, items, categories, defaultCategories: { note: categories[0].id, task: categories[1].id },
      settings: { dock: 'top', monitor: null, hideFullscreen: true, islandExpandTrigger: 'click', reducedMotion: true },
      draft: { text: '', kind: 'note', categoryId: null },
    },
    workspace: { currentEntryId: null, nodes: {}, groups: {}, windows: {}, viewport: { x: 0, y: 0, zoom: 1 } },
    calendarPreferences: { opacity: 1, embedded: false, topmost: false, showLunar: true, weekStart: 'sunday' },
    reminders: { receipts: [] }, focus: null,
  };
}

async function verify({ main, invoke, state, change, wait, shot, pass, restart, getPage, report, probe, windowFor }) {
  const app = () => main.getByTestId('app');
  const button = (scope, name) => scope.getByRole('button', { name, exact: true });
  const tab = name => main.getByRole('tab', { name, exact: true });
  const group = id => main.locator('[data-feed-group="' + id + '"]');
  const toggle = id => group(id).locator('h2 > button');
  const grip = () => button(main, '调整纸笺面板大小');
  const set = async patch => {
    const snap = await state();
    await change(main, { type: 'setSettings', settings: { ...snap.data.settings, ...patch } });
  };
  const saved = async patch => wait(async () => {
    const snap = await state();
    return Object.entries(patch).every(([key, value]) => snap.data.settings[key] === value) && snap.savedRevision === snap.revision;
  }, '设置写盘 ' + JSON.stringify(patch));
  const open = async () => {
    if (await app().getAttribute('data-mode') === 'compact') {
      const capsule = main.getByTestId('capsule');
      if (await capsule.count()) await capsule.dispatchEvent('click');
      else await main.locator('.island-floating-ball').click();
    }
    await wait(async () => await app().getAttribute('data-mode') === 'peek', '纸笺面板展开');
    if (await main.locator('.island-pin').getAttribute('aria-pressed') !== 'true') {
      await button(main, '固定展开').click();
    }
  };
  const frame = async (width, height) => wait(async () => {
    const native = windowFor('悬笺 EdgeNote');
    if (!native) return;
    const size = await main.evaluate(() => [innerWidth, innerHeight]);
    return size[0] === width && size[1] === height &&
      native.width === Math.round(size[0] * native.dpi / 96) && native.height === Math.round(size[1] * native.dpi / 96) && native;
  }, 'Win32 与 WebView 均为 ' + width + ' × ' + height);
  const capture = async (page, name) => {
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await shot(page, name);
    const capture = report.captures.at(-1);
    assert.ok(capture.native, name + ' 缺少原生窗口');
    capture.windowFile = name + '-hwnd.png';
  };
  const choose = async (name, query = name) => {
    await button(main, '全部分类').click();
    const dialog = main.getByRole('dialog', { name: '全部分类', exact: true });
    const field = dialog.getByRole('textbox', { name: '搜索分类' });
    await field.fill(query);
    await button(dialog, name).click();
    await dialog.waitFor({ state: 'hidden' });
    await wait(async () => await tab(name).getAttribute('aria-selected') === 'true', '选中 ' + name);
  };
  const assertLayout = async placement => {
    const layout = main.locator('.island-feed-layout');
    await wait(async () => await layout.getAttribute('data-category-placement') === placement, '分类方向 ' + placement);
    const measure = () => layout.evaluate(node => {
      const rect = selector => node.querySelector(selector).getBoundingClientRect().toJSON();
      const rail = node.querySelector('.island-feed-nav');
      const tab = rail.querySelector('[role=tab][aria-selected=true]');
      const scroll = node.querySelector('.island-feed-scroll') ?? node.querySelector('.island-feed-empty');
      return {
        nav: rect('.island-feed-nav'), feed: rect('.island-feed-content'), create: rect('.island-feed-add-category'),
        active: tab.getBoundingClientRect().toJSON(), overflow: document.documentElement.scrollWidth - innerWidth,
        width: innerWidth, height: innerHeight, scrollHeight: scroll.scrollHeight, clientHeight: scroll.clientHeight,
      };
    });
    const metrics = await wait(async () => {
      const sample = await measure();
      return sample.feed.width >= 165 && sample.clientHeight >= 90 && sample;
    }, '分栏切换后的最终几何尺寸', 3000).catch(measure);
    (report.panelLayouts ??= []).push({ placement, ...metrics });
    if (metrics.feed.width < 165 || metrics.clientHeight < 90) await capture(main, 'panel-density-unexpected-' + placement);
    assert(metrics.overflow <= 1, '整个面板出现横向溢出 ' + metrics.overflow);
    assert(metrics.create.right <= metrics.width + 1 && metrics.create.bottom <= metrics.height + 1 && metrics.create.left >= 0, '新建分类可见');
    if (placement === 'top') assert(metrics.nav.bottom <= metrics.feed.top + 1, '分类与事项区域上下分开');
    else if (placement === 'left') assert(metrics.nav.right <= metrics.feed.left + 1, '分类与事项区域左右分开');
    else assert(metrics.feed.right <= metrics.nav.left + 1, '事项与右分类区域分开');
    assert(metrics.feed.width >= 165 && metrics.clientHeight >= 90, '事项仍有可用阅读空间：' + placement + ' ' + metrics.feed.width + ' × ' + metrics.clientHeight);
    return metrics;
  };

  const original = await state();
  assert.equal(original.data.items.length, 72);
  assert.equal(original.data.categories.length, 28);
  const completedCount = original.data.items.filter(i => i.done).length;
  await open();
  await frame(576, 510);
  const left = await assertLayout('left');
  assert(left.scrollHeight > left.clientHeight + 50, '长事项列表可独立滚动');
  assert.equal(await toggle('pending').getAttribute('aria-expanded'), 'true');
  assert.equal(await toggle('completed').getAttribute('aria-expanded'), 'false');
  assert.equal(await group('pending').locator('.island-event').count(), 72 - completedCount);
  assert.equal(await main.getByRole('tablist', { name: '纸笺面板分类' }).getByRole('tab').count(), 6);
  await capture(main, 'panel-density-01-default');
  pass('28 个分类、72 张纸笺时常用分类可直达，优先显示未完成，已完成默认折叠');

  await toggle('pending').press('Enter');
  await toggle('completed').press('Space');
  assert.equal(await toggle('pending').getAttribute('aria-expanded'), 'false');
  assert.equal(await toggle('completed').getAttribute('aria-expanded'), 'true');
  assert.equal(await group('completed').locator('.island-event:visible').count(), completedCount);
  await toggle('pending').press('Enter');
  await choose('产品体验');
  assert.equal(await group('pending').locator('.island-event').count(), 3);
  assert.equal(await toggle('completed').getAttribute('aria-expanded'), 'false');
  await main.locator('.island-reminder-preview').waitFor();
  await capture(main, 'panel-density-03-pending-five-done');
  await choose('会议纪要');
  assert.equal(await toggle('completed').getAttribute('aria-expanded'), 'true');
  assert.equal(await group('completed').locator('.island-event:visible').count(), 3);
  await choose('工作归档');
  assert.equal(await group('pending').count(), 0);
  assert.equal(await toggle('completed').getAttribute('aria-expanded'), 'true');
  assert.equal(await group('completed').locator('.island-event:visible').count(), 14);
  await choose('暂存讨论');
  await main.getByRole('heading', { name: '这个分类还没有纸笺' }).waitFor();
  await button(main, '新建纸笺').click();
  await button(main, '快记分类').waitFor();
  assert.match(await button(main, '快记分类').innerText(), /暂存讨论/);
  await button(main, '返回纸笺').click();
  await tab('全部').click();
  assert.equal(await toggle('completed').getAttribute('aria-expanded'), 'false');
  pass('键盘可折叠或展开事项分组；只有已完成的分类直接展开，空分类内快记沿用所选分类');

  await button(main, '全部分类').click();
  const picker = main.getByRole('dialog', { name: '全部分类', exact: true });
  const search = picker.getByRole('textbox', { name: '搜索分类' });
  await search.fill('没有这个分类');
  assert.equal(await button(picker, '工作归档').count(), 0);
  await picker.getByText('没有匹配的分类', { exact: true }).waitFor();
  await search.fill('回访');
  assert.equal(await button(picker, '内测回访').count(), 1);
  assert.equal(await button(picker, '回访安排').count(), 1);
  await capture(main, 'panel-density-02-picker');
  await search.press('Escape');
  await picker.waitFor({ state: 'hidden' });
  await wait(async () => await button(main, '全部分类').evaluate(el => el === document.activeElement), '关闭分类恢复焦点');
  await button(main, '新建分类').click();
  const create = main.getByRole('dialog', { name: '新建分类', exact: true });
  await create.getByRole('textbox', { name: '分类名称' }).fill('验收新分类');
  await button(create, '保存').click();
  await wait(async () => (await state()).data.categories.some(c => c.name === '验收新分类'), '新建分类写入隔离资料库');
  await tab('验收新分类').waitFor();
  await tab('全部').click();
  pass('全部分类支持检索、无匹配与 Escape 返回。新建分类在多分类布局中仍能选中并写盘');

  await choose('交付跟进');
  const searchButton = () => button(main, '查找纸笺');
  await searchButton().click();
  const lookup = main.getByRole('textbox', { name: '查找纸笺', exact: true });
  await lookup.fill('Q42');
  await wait(async () => await main.locator('.island-event:visible').count() === 2, '在当前分类中匹配正文，排除其他分类');
  assert.equal(await group('completed').locator('.island-event:visible').count(), 1);
  assert.equal(await main.locator('.order-grip').count(), 0);
  await capture(main, 'panel-density-search');
  await lookup.fill('跨部门设计验收');
  await wait(async () => await main.locator('.island-event:visible').count() === 1, '以标题查找');
  await lookup.fill('没有匹配的事项');
  await main.getByText('没有找到纸笺', { exact: true }).waitFor();
  await button(main, '清除关键词').click();
  await wait(async () => await lookup.inputValue() === '' && await group('pending').locator('.island-event').count() === 17, '清空后恢复当前分类的待办');
  await lookup.press('Escape');
  await lookup.waitFor({ state: 'hidden' });
  assert.equal(await group('pending').locator('.order-grip').count(), 17);
  await searchButton().press('Control+f');
  await lookup.fill('Q42');
  await tab('全部').click();
  await lookup.waitFor({ state: 'hidden' });
  assert.equal(await group('pending').locator('.island-event').count(), 72 - completedCount);
  pass('当前分类内可按标题、正文查找，自动打开匹配的已完成分组；查找时隐藏排序手柄，清空或退出后恢复列表');

  await invoke(main, 'open_workbench', { section: 'settings' });
  const bench = await getPage('workbench');
  await bench.getByRole('tab', { name: '外观', exact: true }).click();
  await button(bench.getByRole('group', { name: '外观对象' }), '纸笺面板').click();
  for (const [label, key, value] of [['纸笺面板宽度数值', 'islandPanelWidth', 360], ['纸笺面板高度数值', 'islandPanelHeight', 320]]) {
    const input = bench.getByRole('spinbutton', { name: label, exact: true });
    await input.fill(String(value));
    await input.press('Enter');
    await saved({ [key]: value });
  }
  const previewTabs = bench.locator('.island-preview-tab-list > span');
  assert.equal(await previewTabs.count(), 7);
  assert.equal(await previewTabs.first().innerText(), '全部');
  assert.equal(await previewTabs.last().evaluate(node => [...node.childNodes]
    .filter(child => child.nodeType === Node.TEXT_NODE).map(child => child.textContent).join('').trim()), '全部分类');
  report.settingsPreview = await wait(async () => {
    const rect = await bench.locator('.quick-panel-appearance .island-preview-expanded').boundingBox();
    return rect && rect.height > 0 && Math.abs(rect.width - rect.height * 360 / 320) <= 1 && { width: rect.width, height: rect.height };
  }, '设置预览保持 360 × 320 实际宽高比', 5000);
  await capture(bench, 'panel-density-03-size-settings');
  await set({ uiFontScale: 120, islandTheme: 'graphite' });
  await invoke(bench, 'close_aux_window');
  await open();
  await frame(360, 320);
  const errorsBeforeLayout = report.errors.length;
  for (const placement of ['left', 'right', 'top']) {
    await set({ islandCategoryPlacement: placement });
    try {
      await assertLayout(placement);
      const longRow = main.locator('.island-event').filter({ hasText: '跨部门设计验收' });
      const toolbar = longRow.locator('.island-event-labels');
      await toolbar.hover();
      const bounds = await longRow.evaluate(node => {
        const title = node.querySelector(':scope > button'), actions = node.querySelector('.island-event-labels');
        const box = el => el.getBoundingClientRect().toJSON();
        return { title: box(title), font: parseFloat(getComputedStyle(title).fontSize), lineHeight: parseFloat(getComputedStyle(title).lineHeight),
          region: box(node), action: box(actions), drag: box(actions.querySelector('.order-grip')), reader: box(actions.querySelector('.island-event-preview')) };
      });
      assert(bounds.title.height > bounds.lineHeight && bounds.title.height <= 2 * bounds.lineHeight + 1, '长标题最多两行');
      assert(bounds.title.right <= bounds.action.left + 1 && bounds.drag.right <= bounds.reader.left + 1, '标题、排序手柄和正文入口分列');
      assert(Math.abs(bounds.drag.y + bounds.drag.height / 2 - bounds.reader.y - bounds.reader.height / 2) <= 1 &&
        bounds.reader.right <= bounds.region.right, '排序与正文按钮在同一水平线上');
      assert(Math.abs(bounds.font - 15.6) < 0.05 && await app().getAttribute('data-tone') === 'dark', '实际深色和120%字号已生效');
      (report.panelRowControls ??= []).push({ placement, ...bounds });
      await capture(main, 'panel-density-04-narrow-' + placement);
      const times = await group('pending').locator('.island-event[data-priority=important] .island-event-time time').evaluateAll(nodes =>
        nodes.map(node => ({ text: node.textContent, width: node.clientWidth, scroll: node.scrollWidth })));
      assert(times.length && times.every(time => time.width >= time.scroll - 1), placement + ' 优先级、正文并列时完整显示截止时间 ' + JSON.stringify(times));
    } catch (error) {
      report.errors.push('分类栏 ' + placement + '：' + error.message);
    }
  }
  if (report.errors.length === errorsBeforeLayout) {
    pass('设置页可精确调整宽高；360 × 320、120% 字号下左、右、顶三种导航均无整窗横向溢出，长标题与按钮不重叠，带优先级的截止日期时间完整');
  }

  await choose('交付跟进');
  const pendingRows = group('pending').locator('.island-event');
  const first = pendingRows.first();
  const title = await first.locator('input[type=checkbox]').getAttribute('aria-label');
  await first.locator('.island-event-preview').click();
  const reader = main.getByRole('dialog').last();
  await reader.waitFor();
  assert.match(await reader.innerText(), /请逐项检查/);
  await button(reader, '关闭正文预览').click();
  await reader.waitFor({ state: 'hidden' });
  await main.getByRole('checkbox', { name: title, exact: true }).click();
  const entry = original.data.items.find(i => '完成纸笺：' + i.text.split('\n')[0] === title);
  assert.ok(entry);
  await wait(async () => (await state()).data.items.find(i => i.id === entry.id).done, '完成事项写盘');
  pass('窄窗查看正文、关闭并完成纸笺均有效');

  // CDP 给隔离 WebView 发送真实鼠标序列，不移动 Windows 系统鼠标。向内拖动可让轨迹留在小窗内。
  await set({ islandPanelWidth: 624, islandPanelHeight: 510 });
  await frame(624, 510);
  const handle = await grip().boundingBox();
  assert.ok(handle && handle.width > 0 && handle.height > 0);
  const x = handle.x + handle.width / 2, y = handle.y + handle.height / 2;
  await grip().focus();
  await main.mouse.move(x, y);
  await main.mouse.down();
  await main.mouse.move(x - 28, y - 22);
  await wait(async () => await main.evaluate(() => innerWidth < 624 && innerHeight < 510), '拖动中已显示临时尺寸');
  assert.equal((await state()).data.settings.islandPanelWidth, 624);
  await main.keyboard.press('Escape');
  await main.mouse.up();
  await frame(624, 510);
  pass('拖动中实时预览尺寸，Escape 回到原宽高和展开状态，临时值不写入资料库');
  await main.mouse.move(x, y);
  await main.mouse.down();
  await main.mouse.move(x - 56, y - 44, { steps: 5 });
  await main.mouse.up();
  const resized = await wait(async () => {
    const snap = await state();
    const { islandPanelWidth: width, islandPanelHeight: height } = snap.data.settings;
    return width < 624 && height < 510 && width >= 360 && height >= 320 && snap.savedRevision === snap.revision && { width, height };
  }, '拖动底角保存宽高');
  await frame(resized.width, resized.height);
  await grip().press('ArrowDown');
  const afterKey = await wait(async () => {
    const s = await state();
    return s.data.settings.islandPanelHeight > resized.height && s.savedRevision === s.revision && s.data.settings.islandPanelHeight;
  }, '方向键调整高度');
  await frame(resized.width, afterKey);
  report.panelDrag = { initial: [624, 510], afterPointer: resized, afterKeyboard: [resized.width, afterKey] };
  await capture(main, 'panel-density-05-resized');
  main = await restart();
  await open();
  await frame(resized.width, afterKey);
  assert.equal((await state()).data.items.length, 72);
  assert.equal((await state()).data.categories.length, 29);
  pass('真实 WebView 拖动与键盘均可调整 Win32 面板，关闭重开仍沿用宽高，原始事项与分类完整');

  for (const dock of ['left', 'right', 'float']) {
    await set({ dock });
    await wait(async () => (await app().getAttribute('class')).includes('dock-' + dock), '切换停靠 ' + dock);
    await open();
    const hwnd = await frame(resized.width, afterKey);
    const work = probe('monitor-work', hwnd.hwnd);
    if (dock === 'float') {
      assert(hwnd.left >= work.left && hwnd.top >= work.top && hwnd.left + hwnd.width <= work.right && hwnd.top + hwnd.height <= work.bottom);
    } else assert.equal(dock === 'left' ? hwnd.left : hwnd.left + hwnd.width, dock === 'left' ? work.left : work.right);
  }
  pass('左、右停靠使用记住的面板尺寸，原生边缘贴合工作区；悬笺球展开沿用同一尺寸且完整位于屏幕内');
}

module.exports = { seed, verify };
