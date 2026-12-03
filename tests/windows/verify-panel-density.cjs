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
    const body = '请逐项检查本次讨论结论、后续步骤及相关记录。' + (i < 3 ? '\n交接表附录的图纸编号 Q42。' : '');
    return item('panel-row-' + i, title + '\n' + body, 'task',
    i % 3 === 0 ? rule(1, '14:30', 'none', i === 54) : null, {
      categoryId: categories[categoryIndex].id, done: i >= 40 && i < 54 || (i >= 54 && i < 62 ? i >= 57 : i % 7 === 0),
      priority: i % 11 === 0, priorityLevel: i % 11 === 0 ? 'important' : 'normal',
      tags: i === 2 ? ['交接图纸'] : [],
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
  const assertResizeDirection = async rising => {
    const cursor = rising ? 'nesw-resize' : 'nwse-resize';
    assert.equal(await grip().evaluate(node => getComputedStyle(node).cursor), cursor);
    assert.equal(await grip().locator('svg path').getAttribute('transform'), rising ? 'rotate(90 12 12)' : null);
  };
  const choose = async (name, query = name, isShortcut = true) => {
    await button(main, '全部分类').click();
    const dialog = main.getByRole('dialog', { name: '全部分类', exact: true });
    const field = dialog.getByRole('textbox', { name: '搜索分类' });
    await field.fill(query);
    await button(dialog, name).click();
    await dialog.waitFor({ state: 'hidden' });
    if (isShortcut) await wait(async () => await tab(name).getAttribute('aria-selected') === 'true', '选中 ' + name);
    else await main.getByRole('tabpanel', { name, exact: true }).waitFor();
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
        directory: rect('.island-all-categories'), tabs: rect('.island-feed-tabs'),
        title: rect('.island-feed-nav-title > span'), category: rect('.island-category-name'),
        titleIcon: rect('.island-feed-nav-title > .glyph'), categoryIcon: rect('.island-feed-tabs > button:first-child > .glyph'),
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
    if (placement === 'top') {
      assert(metrics.nav.bottom <= metrics.feed.top + 1, '分类与事项区域上下分开');
      assert(metrics.directory.right <= metrics.tabs.left, '顶部的全部分类入口位于可滚动分类前方');
    } else {
      if (placement === 'left') assert(metrics.nav.right <= metrics.feed.left + 1, '分类与事项区域左右分开');
      else assert(metrics.feed.right <= metrics.nav.left + 1, '事项与右分类区域分开');
      assert(Math.abs(metrics.title.left - metrics.category.left) <= 1 && metrics.titleIcon.width > 0 &&
        Math.abs(metrics.titleIcon.left - metrics.categoryIcon.left) <= 1, '分类标题和分类行的图标、文字分别对齐');
      assert(metrics.directory.bottom <= metrics.tabs.top, '侧栏的全部分类入口位于列表上方');
    }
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
  const [pendingCaret, completedCaret] = await Promise.all([toggle('pending').locator('.glyph').boundingBox(), toggle('completed').locator('.glyph').boundingBox()]);
  assert(Math.abs(pendingCaret.x - completedCaret.x) <= 1, '未完成与已完成分组的右侧箭头同列');
  assert.equal(await main.locator('.island-feed-head').getByRole('button', { name: '查找纸笺', exact: true }).count(), 1);
  assert.equal(await main.locator('.island-feed-group .island-feed-find').count(), 0);
  assert.equal(await group('pending').locator('.island-event').count(), 72 - completedCount);
  assert.equal(await main.getByRole('tablist', { name: '纸笺面板分类' }).getByRole('tab').count(), 6);
  await capture(main, 'panel-density-01-default');
  pass('28 个分类、72 张纸笺时常用分类可直达，分类图标和名称同列，未完成与已完成的箭头对齐，查找在独立顶栏操作区');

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

  const shortcuts = () => main.getByRole('tablist', { name: '纸笺面板分类' }).getByRole('tab');
  await set({ islandPanelCategoryMode: 'auto', islandPanelCategoryLimit: 2 });
  await wait(async () => await shortcuts().count() === 3, '仅显示两个常用分类与全部筛选');
  await choose('暂存讨论');
  assert.equal(await shortcuts().count(), 3, '从目录切换为其他分类后仍遵守上限');
  await tab('全部').click();
  await set({ islandPanelCategoryMode: 'selected', islandPanelCategoryIds: ['panel-cat-1', 'panel-cat-27'] });
  await wait(async () => await tab('暂存讨论').count() && await shortcuts().count() === 3, '自选分类显示两个保存的选择');
  assert.deepEqual(await shortcuts().evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label'))), ['全部', '会议纪要', '暂存讨论']);
  await choose('工作归档', '工作归档', false);
  assert.equal(await tab('工作归档').count(), 0);
  await main.locator('.island-feed-current-category').getByText('工作归档', { exact: true }).waitFor();
  await capture(main, 'panel-density-selected-categories');
  await tab('全部').click();
  await set({ islandPanelCategoryDirectory: 'hide' });
  await button(main, '全部分类').waitFor({ state: 'hidden' });
  await set({ islandPanelCategoryMode: 'all', islandPanelCategoryDirectory: 'show' });
  await wait(async () => await shortcuts().count() === 30, '显示全部分类');
  await button(main, '全部分类').waitFor();
  await capture(main, 'panel-density-all-categories');
  await set({ islandPanelCategoryMode: 'auto', islandPanelCategoryLimit: null, islandPanelCategoryIds: [], islandPanelCategoryDirectory: 'auto' });
  await wait(async () => await shortcuts().count() === 6, '恢复自动分类快捷入口');
  pass('分类快捷入口支持数量、自选和全量，目录可单独显示或隐藏；从目录进入未固定分类时保留当前分类提示');

  await choose('交付跟进');
  const searchButton = () => button(main, '查找纸笺');
  await searchButton().click();
  const lookup = main.getByRole('textbox', { name: '查找纸笺', exact: true });
  await lookup.fill('Q42');
  await wait(async () => await main.locator('.island-event:visible').count() === 2, '在当前分类中匹配正文，排除其他分类');
  assert.equal(await group('completed').locator('.island-event:visible').count(), 1);
  assert.equal(await main.locator('.order-grip').count(), 0);
  assert.equal(await main.locator('.island-event-excerpt mark').allTextContents().then(words => words.join(',')), 'Q42,Q42');
  assert.match(await main.locator('.island-focus-status').innerText(), /匹配 2 项/);
  await capture(main, 'panel-density-search');
  const readers = main.locator('#island-feed-results [data-island-reader-target]');
  const focused = target => target.evaluate(node => node === document.activeElement);
  await lookup.press('ArrowDown');
  assert(await focused(readers.first()), '向下键应从查找框进入首条匹配纸笺');
  await main.keyboard.press('ArrowDown');
  assert(await focused(readers.last()), '向下键应跨过分组到下一条匹配');
  await main.keyboard.press('Enter');
  const matchedReader = main.getByRole('dialog', { name: /核对交付清单/ });
  await matchedReader.waitFor();
  await capture(main, 'panel-density-read-match');
  await main.keyboard.press('Escape');
  await matchedReader.waitFor({ state: 'hidden' });
  assert(await focused(readers.last()), '退出正文后回到刚读过的纸笺');
  await main.keyboard.press('ArrowUp');
  await main.keyboard.press('ArrowUp');
  assert(await focused(lookup), '首条结果向上返回关键词');
  await lookup.press('Enter');
  await main.getByRole('dialog', { name: /跨部门设计验收/ }).waitFor();
  await main.keyboard.press('Escape');
  await main.keyboard.press('Control+f');
  await wait(async () => lookup.evaluate(node => document.activeElement === node &&
    node.selectionStart === 0 && node.selectionEnd === node.value.length), '再次查找选中现有关键词');
  await main.keyboard.type('Q');
  assert.equal(await lookup.inputValue(), 'Q', '直接输入会替换之前的完整查找词');
  await lookup.fill('#交接图纸');
  await main.locator('.island-event-excerpt mark').filter({ hasText: /^交接图纸$/ }).waitFor();
  assert.match(await main.locator('.island-event-excerpt').innerText(), /#交接图纸/);
  await lookup.fill('跨部门设计验收');
  await wait(async () => await main.locator('.island-event:visible').count() === 1, '以标题查找');
  await lookup.fill('没有匹配的事项');
  await main.getByText('没有找到纸笺', { exact: true }).waitFor();
  await lookup.press('ArrowDown');
  await lookup.press('Enter');
  assert(await focused(lookup), '没有匹配时保持查找框焦点');
  await button(main, '清除关键词').click();
  await wait(async () => await lookup.inputValue() === '' && await group('pending').locator('.island-event').count() === 17, '清空后恢复当前分类的待办');
  await lookup.press('Escape');
  await lookup.waitFor({ state: 'hidden' });
  await wait(async () => focused(searchButton()), '结束查找返回面板查找按钮');
  assert.equal(await group('pending').locator('.order-grip').count(), 17);
  await searchButton().press('Control+f');
  await lookup.fill('Q42');
  await tab('全部').click();
  await lookup.waitFor({ state: 'hidden' });
  assert.equal(await group('pending').locator('.island-event').count(), 72 - completedCount);
  pass('当前分类内可按标题、正文查找，自动打开匹配的已完成分组；查找时隐藏排序手柄，清空或退出后恢复列表');

  await invoke(main, 'open_workbench', { section: 'all' });
  const bench = await getPage('workbench');
  const listSearch = bench.getByRole('searchbox', { name: '搜索纸笺和标签' });
  await listSearch.fill('旧关键词');
  await listSearch.press('Control+f');
  await bench.keyboard.type('Q42');
  assert.equal(await listSearch.inputValue(), 'Q42', '纸笺中心再次查找也会替换旧关键词');
  await listSearch.fill('');
  pass('键盘可跨分组逐条读正文并返回原结果，在面板和中心按 Ctrl+F 都能直接替换关键词');
  await invoke(main, 'open_workbench', { section: 'settings' });
  await bench.getByRole('tab', { name: '外观', exact: true }).click();
  await button(bench.getByRole('group', { name: '外观对象' }), '纸笺面板').click();
  for (const [label, key, value] of [['纸笺面板宽度数值', 'islandPanelWidth', 360], ['纸笺面板高度数值', 'islandPanelHeight', 320]]) {
    const input = bench.getByRole('spinbutton', { name: label, exact: true });
    await input.fill(String(value));
    await input.press('Enter');
    await saved({ [key]: value });
  }
  const previewTabs = bench.locator('.island-preview-tab-list > span');
  assert.equal(await previewTabs.count(), 6);
  assert.equal(await previewTabs.first().innerText(), '全部');
  const previewCategoryLabel = await previewTabs.first().locator('span').evaluate(node => {
    const sidebar = node.closest('.island-preview-tabs');
    return { width: node.clientWidth, textWidth: node.scrollWidth, sidebar: sidebar.clientWidth,
      rows: node.closest('.island-preview-tab-list').clientWidth, basis: getComputedStyle(sidebar).flexBasis };
  });
  report.previewCategoryLabel = previewCategoryLabel;
  assert(previewCategoryLabel.width >= previewCategoryLabel.textWidth - 1,
    '最小尺寸预览仍完整显示全部分类文字：' + JSON.stringify(previewCategoryLabel));
  await bench.locator('.island-preview-category-heading .island-preview-directory').waitFor();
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
  const topBounds = await frame(624, 510);
  await assertResizeDirection(false);
  const handle = await grip().boundingBox();
  assert.ok(handle && handle.width > 0 && handle.height > 0);
  await grip().hover();
  assert.equal(await grip().getAttribute('title'), null, '闲置时不显示静态缩放说明');
  assert.equal(await main.locator('.panel-resize-readout').count(), 0);
  const x = handle.x + handle.width / 2, y = handle.y + handle.height / 2;
  await grip().focus();
  await main.mouse.move(x, y);
  await main.mouse.down();
  await main.mouse.move(x - 28, y - 10);
  await wait(async () => await main.evaluate(() => innerWidth < 624 && innerHeight < 510), '拖动中已显示临时尺寸');
  assert.match(await main.locator('.panel-resize-readout').innerText(), /\d+ × \d+/);
  assert.equal((await state()).data.settings.islandPanelWidth, 624);
  await main.keyboard.press('Escape');
  await main.mouse.up();
  await frame(624, 510);
  await main.locator('.panel-resize-readout').waitFor({ state: 'hidden' });
  pass('拖动中实时预览尺寸，Escape 回到原宽高和展开状态，临时值不写入资料库');
  await main.mouse.move(x, y);
  await main.mouse.down();
  await main.mouse.move(x - 56, y - 13, { steps: 5 });
  await main.mouse.up();
  const resized = await wait(async () => {
    const snap = await state();
    const { islandPanelWidth: width, islandPanelHeight: height } = snap.data.settings;
    return width < 624 && height < 510 && width >= 360 && height >= 320 && snap.savedRevision === snap.revision && { width, height };
  }, '拖动固定手柄保存宽高');
  const topResized = await frame(resized.width, resized.height);
  assert.equal(topResized.top, topBounds.top, '顶部固定时缩小面板，下沿移动，顶边保持原位');
  await grip().press('ArrowDown');
  const afterKey = await wait(async () => {
    const s = await state();
    return s.data.settings.islandPanelHeight > resized.height && s.savedRevision === s.revision && s.data.settings.islandPanelHeight;
  }, '方向键调整高度');
  await frame(resized.width, afterKey);
  report.panelDrag = { initial: [624, 510], afterPointer: resized, afterKeyboard: [resized.width, afterKey] };
  await capture(main, 'panel-density-05-resized');
  await grip().focus();
  for (let step = 0; step < 4; step++) await main.keyboard.press('ArrowRight');
  await saved({ islandPanelWidth: resized.width + 32, islandPanelHeight: afterKey });
  await frame(resized.width + 32, afterKey);
  await set({ islandPanelWidth: 360, islandPanelHeight: 320 });
  await frame(360, 320);
  await grip().press('ArrowLeft');
  await grip().press('ArrowUp');
  await main.locator('.panel-resize-readout').waitFor({ state: 'hidden' });
  await saved({ islandPanelWidth: 360, islandPanelHeight: 320 });
  await set({ islandPanelWidth: resized.width, islandPanelHeight: afterKey });
  await frame(resized.width, afterKey);
  await set({ islandPanelCategoryMode: 'selected', islandPanelCategoryLimit: 2,
    islandPanelCategoryIds: ['panel-cat-1'], islandPanelCategoryDirectory: 'hide' });
  main = await restart();
  await open();
  await frame(resized.width, afterKey);
  const reopened = await state();
  assert.equal(reopened.data.items.length, 72);
  assert.equal(reopened.data.categories.length, 29);
  assert.equal(reopened.data.settings.islandPanelCategoryMode, 'selected');
  assert.equal(reopened.data.settings.islandPanelCategoryLimit, 2);
  assert.deepEqual(reopened.data.settings.islandPanelCategoryIds, ['panel-cat-1']);
  assert.equal(reopened.data.settings.islandPanelCategoryDirectory, 'hide');
  await tab('会议纪要').waitFor();
  assert.equal(await shortcuts().count(), 2);
  assert.equal(await button(main, '全部分类').count(), 0);
  await set({ islandPanelCategoryMode: 'auto', islandPanelCategoryLimit: null, islandPanelCategoryIds: [], islandPanelCategoryDirectory: 'auto' });
  pass('真实 WebView 拖动与键盘均可调整 Win32 面板，重开仍沿用宽高和分类配置，原始事项与分类完整');

  const toolbar = () => main.locator('.island-feed-head');
  const gripInset = async () => toolbar().evaluate(node => {
    const grip = node.querySelector('.island-feed-window-actions > :last-child > .panel-resize-grip');
    const { x, y, width, height, right } = grip.getBoundingClientRect();
    return { x, y, width, height, rightInset: node.getBoundingClientRect().right - right };
  });
  const fixedInset = await gripInset();
  const assertFixedGrip = async () => {
    const current = await gripInset();
    assert(Math.abs(current.rightInset - fixedInset.rightInset) <= 1 && Math.abs(current.y - fixedInset.y) <= 1,
      '停靠或改变浮动落点后，窗口操作的最后一个按钮仍处于顶栏右侧同一位置');
  };
  for (const dock of ['left', 'right', 'float']) {
    await set({ dock });
    await wait(async () => (await app().getAttribute('class')).includes('dock-' + dock), '切换停靠 ' + dock);
    await open();
    const hwnd = await frame(resized.width, afterKey);
    await assertFixedGrip();
    if (dock !== 'float') await assertResizeDirection(dock === 'right');
    const work = probe('monitor-work', hwnd.hwnd);
    if (dock === 'float') {
      assert(hwnd.left >= work.left && hwnd.top >= work.top && hwnd.left + hwnd.width <= work.right && hwnd.top + hwnd.height <= work.bottom);
      for (const [corner, x, y] of [['bottom-right', 8500, 8000], ['bottom-left', 1500, 8000],
        ['top-right', 8500, 2000], ['top-left', 1500, 2000]]) {
        await button(main, '收起纸笺面板').click();
        await wait(async () => await app().getAttribute('data-mode') === 'compact', '收起浮动纸笺面板');
        await change(main, { type: 'setPaperPanelPosition', position: { x, y }, dock: 'float' });
        await open();
        await assertFixedGrip();
        const growsLeft = x > 5000, growsUp = y > 5000;
        await assertResizeDirection(growsLeft !== growsUp);
        const beforeGrow = await frame(resized.width, afterKey);
        const lineup = await toolbar().evaluate(node => [...node.querySelectorAll('.island-feed-actions > button, .island-feed-window-actions > button, .panel-resize-grip')]
          .map(button => { const { x, y, width, height } = button.getBoundingClientRect(); return { x, y, width, height }; }));
        assert.equal(lineup.length, 7);
        assert(lineup.every(rect => Math.abs(rect.y - lineup[0].y) <= 1 && rect.height === lineup[0].height), '固定缩放手柄与顶栏按钮共用同一纵向位置和高度');
        (report.floatingPanelToolbars ??= {})[corner] = lineup;
        await capture(main, 'panel-density-floating-toolbar-' + corner);
        const handle = await grip().boundingBox();
        const gripX = handle.x + handle.width / 2, gripY = handle.y + handle.height / 2;
        await main.mouse.move(gripX, gripY);
        await main.mouse.down();
        await main.mouse.move(gripX + (growsLeft ? -16 : 16), gripY + (growsUp ? -10 : 10));
        await main.mouse.up();
        const larger = await wait(async () => {
          const snap = await state();
          const { islandPanelWidth: width, islandPanelHeight: height } = snap.data.settings;
          return width > resized.width && height > afterKey && snap.savedRevision === snap.revision && { width, height };
        }, `${corner} 向桌面内侧拉大真实窗口`);
        const afterGrow = await frame(larger.width, larger.height);
        const edgeChange = {
          left: beforeGrow.left - afterGrow.left, top: beforeGrow.top - afterGrow.top,
          right: afterGrow.left + afterGrow.width - beforeGrow.left - beforeGrow.width,
          bottom: afterGrow.top + afterGrow.height - beforeGrow.top - beforeGrow.height,
        };
        assert(growsLeft ? edgeChange.left > edgeChange.right : edgeChange.right > edgeChange.left,
          `${corner} 拉动方向对应主要移动的水平边沿`);
        assert(growsUp ? edgeChange.top > edgeChange.bottom : edgeChange.bottom > edgeChange.top,
          `${corner} 拉动方向对应主要移动的垂直边沿`);
        await grip().press(growsLeft ? 'ArrowRight' : 'ArrowLeft');
        await grip().press(growsUp ? 'ArrowDown' : 'ArrowUp');
        await saved({ islandPanelWidth: larger.width - 8, islandPanelHeight: larger.height - 8 });
        await frame(larger.width - 8, larger.height - 8);
        (report.floatingPanelResize ??= {})[corner] = {
          cursor: growsLeft !== growsUp ? 'nesw-resize' : 'nwse-resize', grown: larger, edgeChange,
          shrunk: { width: larger.width - 8, height: larger.height - 8 },
        };
        await set({ islandPanelWidth: resized.width, islandPanelHeight: afterKey });
        await frame(resized.width, afterKey);
        for (const width of corner.startsWith('bottom') ? [360, 431, 480] : []) {
          await set({ islandPanelWidth: width });
          await frame(width, afterKey);
          const alignment = await toolbar().evaluate(node => {
            const title = node.querySelector('.island-focus-status');
            const actions = node.querySelector('.island-feed-actions');
            const bounds = title.getBoundingClientRect();
            const right = Math.max(bounds.right, ...[...title.children].map(child => child.getBoundingClientRect().right));
            return { titleRight: right, actionsLeft: actions.getBoundingClientRect().left,
              fontSize: parseFloat(getComputedStyle(title).fontSize) };
          });
          assert(Math.abs(alignment.fontSize - 16.8) <= 0.05, '使用 120% 字号');
          assert(alignment.titleRight + 1 <= alignment.actionsLeft,
            `${corner} ${width}px 时标题和操作区不重叠：${JSON.stringify(alignment)}`);
          (report.floatingPanelToolbarWidths ??= []).push({ corner, width, ...alignment });
          await capture(main, `panel-density-floating-${corner}-${width}`);
        }
        await set({ islandPanelWidth: resized.width });
        await frame(resized.width, afterKey);
      }
    } else assert.equal(dock === 'left' ? hwnd.left : hwnd.left + hwnd.width, dock === 'left' ? work.left : work.right);
  }
  pass('四种停靠与四种浮动落点下缩放固定在顶栏右端，图标、光标、拖动和方向键一致，360、431 和 480 像素宽、120% 字号下控件无重叠');

  await button(main, '收起纸笺面板').click();
  await wait(async () => await app().getAttribute('data-mode') === 'compact', '收起浮动纸笺面板');
  await main.evaluate(() => {
    const originalFetch = window.fetch;
    const url = window.__TAURI_INTERNALS__.convertFileSrc('drag_floating_island', 'ipc');
    window.fetch = (input, options) => {
      if (input !== url || JSON.parse(options.body).nativePointer !== 'start') return originalFetch(input, options);
      window.fetch = originalFetch;
      return new Promise(resolve => {
        window.completeStaleDrag = () => resolve(new Response('只有收起的悬笺球可以移动。', {
          headers: { 'Content-Type': 'text/plain', 'Tauri-Response': 'error' },
        }));
      });
    };
  });
  await open();
  await wait(() => main.evaluate(() => typeof window.completeStaleDrag === 'function'), '拦截迟到的悬笺球拖动响应');
  await main.evaluate(() => new Promise(resolve => {
    window.completeStaleDrag();
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  }));
  assert.equal(await main.getByText('只有收起的悬笺球可以移动。', { exact: true }).count(), 0);
  pass('模拟悬笺球拖动的原生错误在展开后迟到，面板底部没有显示旧提示');
}

module.exports = { seed, verify };
