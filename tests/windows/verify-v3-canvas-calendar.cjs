const assert = require('node:assert/strict');

module.exports = async function verifyCanvasCalendar({ main, bench, invoke, state, change, wait, shot, pass, probe, windowFor }) {
  const storedDraftText = '隔离验收：保留中的事项草稿';
  const paperTitle = editor => editor.getByRole('textbox', { name: '纸笺标题', exact: true });
  const initial = await state();
  assert.equal(initial.data.drafts?.main, undefined, '隔离资料没有既有工作台草稿');
  const draftEntry = initial.data.items.find(item => item.id === 'paper-b');
  assert.ok(draftEntry, '隔离资料包含用于恢复草稿的事项');
  await change(main, { type: 'saveDraft', id: 'main', draft: {
    text: storedDraftText, kind: draftEntry.kind, editingId: draftEntry.id, baseRevision: draftEntry.revision,
    categoryId: draftEntry.categoryId ?? null, schedule: draftEntry.schedule ?? null,
  } });
  const persistedDraft = (await state()).data.drafts.main;
  try {
    await bench.reload();
    const restoredEditor = bench.getByRole('form', { name: '编辑纸笺', exact: true });
    await restoredEditor.waitFor();
    assert.equal(await paperTitle(restoredEditor).inputValue(), storedDraftText);
    await invoke(main, 'open_workbench', { section: 'calendar' });
    const calendar = bench.getByTestId('calendar-app');
    await calendar.waitFor();
    assert.equal(await bench.locator('dialog[open]').count(), 0, '托盘使用的月历路由不弹出已有草稿');
    await calendar.getByTestId('calendar-today').click();
    assert.deepEqual((await state()).data.drafts.main, persistedDraft, '使用月历不清除或改写工作台草稿');
    await bench.getByRole('button', { name: '纸笺看板', exact: true }).click();
    await restoredEditor.waitFor();
    assert.equal(await paperTitle(restoredEditor).inputValue(), storedDraftText);
    pass('从有已保存编辑草稿的工作台进入月历时无阻挡弹窗，返回看板仍可续写原草稿');
  } finally {
    await change(main, { type: 'saveDraft', id: 'main', draft: null });
    await bench.reload();
  }

  const openCalendar = bench.getByRole('navigation', { name: '纸笺中心导航' }).getByRole('button', { name: '月历', exact: true });
  await openCalendar.click();
  const inlineCalendar = bench.getByTestId('calendar-app');
  await inlineCalendar.waitFor();
  const workbenchWindow = windowFor('悬笺 · 纸笺中心');
  assert.equal(await openCalendar.getAttribute('aria-pressed'), 'true');
  assert.equal(await bench.locator('.calendar-titlebar').count(), 0);
  assert.equal(windowFor('悬笺 · 月历'), undefined);
  await inlineCalendar.getByTestId('calendar-today').click();
  const todayCell = inlineCalendar.locator('[aria-current="date"]');
  const daySelection = inlineCalendar.getByRole('gridcell', { selected: true });
  assert.equal(await todayCell.getAttribute('aria-selected'), 'true');
  assert.equal(await todayCell.locator('.calendar-today-tag').innerText(), '今天');
  assert.ok(await todayCell.evaluate(node => {
    const physicalBorder = parseFloat(getComputedStyle(node, '::before').borderTopWidth) * devicePixelRatio;
    return physicalBorder >= Math.floor(2 * devicePixelRatio) - .01;
  }));
  await todayCell.focus();
  await bench.keyboard.press('ArrowRight');
  await wait(() => daySelection.evaluate(node => node === document.activeElement), '方向键将选中状态和焦点一起移到新日期');
  assert.equal(await todayCell.getAttribute('aria-selected'), 'false');
  assert.equal(await daySelection.evaluate(node => getComputedStyle(node).outlineStyle), 'dashed');
  await inlineCalendar.getByTestId('calendar-today').click();
  await shot(bench, 'workbench-calendar-today');
  pass('今天有独立的日期标识，选中格有强调边框，键盘焦点使用虚线');

  const inlineSettings = inlineCalendar.getByTestId('calendar-settings');
  const preferenceDialog = inlineCalendar.getByRole('dialog', { name: '视图偏好', exact: true });
  const originalPreferences = (await state()).calendarPreferences;
  await inlineSettings.click();
  await preferenceDialog.waitFor();
  assert.equal(await preferenceDialog.evaluate(node => node.matches(':modal')), true);
  assert.equal(await preferenceDialog.getByRole('heading', { name: '月历图例' }).count(), 1);
  assert.equal(await preferenceDialog.getByText('打开桌面月历').count(), 0);
  const firstDay = preferenceDialog.getByTestId('calendar-week-start');
  const alternateStart = originalPreferences.weekStart === 'sunday' ? 'monday' : 'sunday';
  await firstDay.selectOption(alternateStart);
  await wait(async () => (await state()).calendarPreferences.weekStart === alternateStart, '工作台月历已保存每周起始日');
  assert.deepEqual((await state()).calendarPreferences, { ...originalPreferences, weekStart: alternateStart });
  await wait(async () => await inlineCalendar.locator('[role="columnheader"]').first().innerText() === (alternateStart === 'monday' ? '周一' : '周日'), '月历按新偏好排列周标题');
  assert.equal(windowFor('悬笺 · 月历'), undefined);
  await shot(bench, 'workbench-calendar-preferences');
  await wait(() => firstDay.isEnabled(), '月历周起始日保存完成');
  await firstDay.selectOption(originalPreferences.weekStart);
  await wait(async () => (await state()).calendarPreferences.weekStart === originalPreferences.weekStart, '恢复原每周起始日');
  await bench.keyboard.press('Escape');
  await preferenceDialog.waitFor({ state: 'hidden' });
  assert.equal(await inlineSettings.evaluate(node => node === document.activeElement), true);
  pass('视图偏好用独立弹窗显示，可保存一周起始日，Esc 关闭后焦点返回原入口');
  const categoryId = 'inline-calendar-qa';
  const calendarNote = '工作台月历选中日期';
  await change(main, { type: 'saveCategory', id: categoryId, name: '月历工作台验收' });
  await inlineCalendar.getByTestId('next-month').click();
  const selectedDay = inlineCalendar.getByRole('gridcell', { selected: true });
  const selectedDate = (await selectedDay.getAttribute('data-testid')).replace('calendar-day-', '');
  await inlineSettings.click();
  await inlineCalendar.getByTestId('calendar-category').selectOption(categoryId);
  await bench.keyboard.press('Escape');
  const quickText = '月历快填纸笺';
  const quickInput = inlineCalendar.getByTestId('calendar-quick-entry');
  assert.equal(await inlineCalendar.getByRole('group', { name: '快填类型' }).count(), 0);
  await quickInput.fill(quickText);
  await quickInput.press('Enter');
  const quickEntry = await wait(async () => (await state()).data.items.find(item => item.text === quickText), '快填写入所选日期');
  assert.equal(quickEntry.kind, 'task');
  assert.equal(quickEntry.categoryId, categoryId);
  assert.equal(quickEntry.schedule.date, selectedDate);
  await inlineCalendar.getByTestId(`agenda-entry-${quickEntry.id}-${selectedDate}`).waitFor();
  await bench.getByRole('button', { name: '新建纸笺', exact: true }).click();
  const createDialog = bench.getByRole('dialog', { name: '新建纸笺', exact: true });
  await createDialog.waitFor();
  assert.equal(await createDialog.getByLabel('归属分类').inputValue(), categoryId);
  await paperTitle(createDialog).fill(calendarNote);
  await createDialog.getByRole('button', { name: '创建纸笺', exact: true }).click();
  const entry = await wait(async () => (await state()).data.items.find(item => item.text === calendarNote), '工作台月历创建事项');
  assert.equal(entry.schedule.date, selectedDate);
  assert.equal(entry.categoryId, categoryId);
  const quickTemplateName = '月历排期模板';
  const quickTemplateText = '选中日期的纸笺\n## 会议记录';
  await change(main, { type: 'saveTemplate', expectedRevision: null, template: {
    id: 'inline-calendar-template', name: quickTemplateName, text: quickTemplateText, kind: 'note',
    bodyFormat: 'markdown', tags: [], checklist: [], priorityLevel: 'normal', categoryId, favorite: false,
  } });
  await inlineCalendar.getByRole('button', { name: '插入模板纸笺' }).click();
  const quickTemplateDialog = inlineCalendar.getByRole('dialog', { name: '插入模板', exact: true });
  await quickTemplateDialog.getByRole('button', { name: new RegExp(quickTemplateName) }).click();
  assert.equal(await quickInput.inputValue(), quickTemplateText);
  await quickInput.press('Control+Enter');
  const savedFromTemplate = await wait(async () => (await state()).data.items.find(item => item.text === quickTemplateText), '月历模板纸笺已保存');
  assert.equal(savedFromTemplate.kind, 'note');
  assert.equal(savedFromTemplate.bodyFormat, 'markdown');
  assert.equal(savedFromTemplate.schedule.date, selectedDate);
  await inlineCalendar.locator('.agenda-count').getByText('3 张纸笺', { exact: true }).waitFor();
  pass('快填保留排期和完成规则，模板保留内部类型和 Markdown 标记，当天统一统计纸笺总数');
  const inlineSearch = bench.getByRole('searchbox', { name: '搜索日历纸笺' });
  await inlineSearch.fill(calendarNote);
  await inlineCalendar.getByTestId(`agenda-entry-${entry.id}-${selectedDate}`).click();
  const editDialog = bench.getByRole('dialog', { name: '编辑纸笺', exact: true });
  await editDialog.waitFor();
  assert.equal(await paperTitle(editDialog).inputValue(), calendarNote);
  await editDialog.getByRole('button', { name: '关闭编辑', exact: true }).click();
  await editDialog.waitFor({ state: 'hidden' });
  assert.equal(await selectedDay.getAttribute('data-testid'), `calendar-day-${selectedDate}`);
  await bench.getByRole('button', { name: '纸笺看板', exact: true }).click();
  await bench.locator('.category-rail-actions').getByRole('button', { name: '归档', exact: true }).click();
  await inlineCalendar.waitFor({ state: 'hidden' });
  await invoke(main, 'open_workbench', { section: 'calendar' });
  await inlineCalendar.waitFor();
  assert.equal(await selectedDay.getAttribute('data-testid'), `calendar-day-${selectedDate}`);
  assert.equal(await inlineSearch.inputValue(), calendarNote);
  await inlineSettings.click();
  assert.equal(await inlineCalendar.getByTestId('calendar-category').inputValue(), categoryId);
  await inlineCalendar.getByTestId('calendar-category').selectOption('all');
  await bench.keyboard.press('Escape');
  await inlineSearch.fill('');
  assert.equal(windowFor('悬笺 · 纸笺中心').hwnd, workbenchWindow.hwnd);
  assert.equal(windowFor('悬笺 · 月历'), undefined);
  await shot(bench, 'workbench-calendar-inline');
  pass('归档索引进入月历沿用工作台 HWND，按选中日期和分类创建、编辑，返回月历保留选中日期与筛选');

  const resizeWorkbench = async (width, height) => {
    probe('resize', workbenchWindow.hwnd, width, height);
    let measured;
    await wait(async () => {
      const frame = windowFor('悬笺 · 纸笺中心');
      const [viewportWidth, viewportHeight] = await bench.evaluate(() => [
        Math.round(innerWidth * devicePixelRatio), Math.round(innerHeight * devicePixelRatio),
      ]);
      measured = { window: [frame?.width, frame?.height], viewport: [viewportWidth, viewportHeight] };
      return frame?.width === width && frame?.height === height &&
        Math.abs(viewportWidth - width) <= 2 && Math.abs(viewportHeight - height) <= 2;
    }, '月历工作台在原生窗口与 WebView 中均已完成缩放').catch(reason => {
      throw new Error(`${reason.message}，目标 ${width} × ${height}，实测 ${JSON.stringify(measured)}`);
    });
  };
  try {
    const scale = workbenchWindow.dpi / 96;
    await resizeWorkbench(Math.round(700 * scale), Math.round(520 * scale));
    await inlineCalendar.getByTestId('calendar-today').click();
    assert.equal(await inlineCalendar.getByRole('gridcell').count(), 42);
    assert.equal(await inlineCalendar.getByRole('gridcell', { selected: true }).getAttribute('aria-current'), 'date');
    assert.equal(await inlineCalendar.locator('.calendar-today-tag').isVisible(), true);
    assert.ok(await todayCell.locator('.calendar-today-date').evaluate(node => {
      const marker = node.getBoundingClientRect();
      const grid = node.closest('.calendar-grid-area');
      return marker.top >= grid.querySelector('.calendar-weekdays').getBoundingClientRect().bottom &&
        marker.bottom <= grid.getBoundingClientRect().bottom;
    }));
    assert.ok(await todayCell.locator('.more-events').evaluate(node => {
      const bottom = node.getBoundingClientRect().bottom;
      return bottom <= node.closest('.calendar-day').getBoundingClientRect().bottom + 0.5 &&
        bottom <= node.closest('.calendar-grid-area').getBoundingClientRect().bottom + 0.5;
    }), '窄窗当天的额外纸笺数量应完整可见');
    assert.equal(await inlineCalendar.evaluate(node => node.scrollWidth === node.clientWidth), true);
    const quickInput = inlineCalendar.getByPlaceholder('添加纸笺…', { exact: true });
    assert.equal(await quickInput.isVisible(), true);
    assert.equal(await quickInput.evaluate(node => getComputedStyle(node).scrollbarWidth === 'none'), true);
    await shot(bench, 'workbench-calendar-inline-narrow');
  } finally {
    await resizeWorkbench(workbenchWindow.width, workbenchWindow.height);
  }
  pass('原生工作台缩至 700×520 仍显示全月和当日日程，恢复原尺寸沿用同一窗口');

  const defaults = (await state()).calendarPreferences;
  await change(main, { type: 'setCalendarPreferences', preferences: { ...defaults, embedded: true, topmost: false } });
  await invoke(main, 'open_workbench', { section: 'calendar' });
  await inlineCalendar.waitFor();
  assert.equal((await state()).calendarPreferences.embedded, true);
  assert.equal(windowFor('悬笺 · 月历'), undefined);
  await assert.rejects(invoke(main, 'open_calendar'), /not found/i);
  await change(main, { type: 'setCalendarPreferences', preferences: defaults });
  pass('旧资料保留桌面月历字段，打开月历沿用纸笺中心且独立窗口命令已下线');

  const inlineDraftId = 'calendar-inline';
  const legacyDraftId = 'calendar-window';
  const currentText = '内嵌月历当前草稿';
  const legacyText = '从旧窗口继续保存的纸笺';
  const inlineDraft = { text: currentText, kind: 'task', categoryId: null, schedule: null };
  const legacyDraft = { text: legacyText, kind: 'note', categoryId, schedule: { date: selectedDate, time: null, repeat: 'none', remind: false } };
  await change(main, { type: 'saveDraft', id: inlineDraftId, draft: inlineDraft });
  await change(main, { type: 'saveDraft', id: legacyDraftId, draft: legacyDraft });
  await bench.reload();
  await invoke(main, 'open_workbench', { section: 'calendar' });
  await quickInput.waitFor();
  await wait(async () => await quickInput.inputValue() === currentText, '两份草稿同时存在时优先编辑当前草稿');
  const recoverLegacy = inlineCalendar.getByRole('button', { name: '恢复旧月历草稿', exact: true });
  await quickInput.fill(currentText + '（继续写）');
  await recoverLegacy.click();
  await wait(async () => await quickInput.inputValue() === legacyText, '显式恢复旧窗口草稿');
  assert.equal((await state()).data.drafts[inlineDraftId].text, currentText + '（继续写）');
  assert.equal(await inlineCalendar.locator('#calendar-quick-target time').getAttribute('datetime'), selectedDate);
  await inlineCalendar.getByRole('button', { name: '返回当前草稿', exact: true }).click();
  await wait(async () => await quickInput.inputValue() === currentText + '（继续写）', '切回已保留的当前草稿');
  assert.equal((await state()).data.drafts[legacyDraftId].text, legacyText);
  await recoverLegacy.click();
  await wait(async () => await quickInput.inputValue() === legacyText, '重新打开旧窗口草稿');
  await quickInput.press('Enter');
  const recovered = await wait(async () => (await state()).data.items.find(item => item.text === legacyText), '旧窗口草稿写入保留的日期');
  assert.equal(recovered.kind, 'note');
  assert.equal(recovered.schedule.date, selectedDate);
  assert.equal(recovered.categoryId, categoryId);
  await wait(async () => await quickInput.inputValue() === currentText + '（继续写）', '旧草稿保存后自动恢复当前草稿');
  assert.equal((await state()).data.drafts[legacyDraftId], undefined);
  assert.equal((await state()).data.drafts[inlineDraftId].text, currentText + '（继续写）');
  await quickInput.fill('');
  await wait(async () => (await state()).data.drafts[inlineDraftId] === undefined, '清空测试草稿');
  pass('旧窗口与当前月历草稿独立保留，按原日期和分类保存旧稿后，仍能继续当前草稿');
  await invoke(main, 'open_workbench', { section: 'archive' });

  const layoutSwitch = bench.getByRole('group', { name: '显示方式', exact: true });
  await change(main, { type: 'setArchived', id: 'paper-b', archived: true });
  await bench.getByRole('button', { name: '书单', exact: true }).waitFor();
  assert.equal(await layoutSwitch.count(), 0);
  assert.equal(await bench.getByRole('heading', { name: '归档', exact: true }).count(), 1);
  await shot(bench, 'workbench-layout-archive');
  const categoryRail = bench.getByRole('complementary', { name: '分类与视图', exact: true });
  await categoryRail.getByRole('button', { name: /^废纸篓/ }).click();
  assert.equal(await layoutSwitch.count(), 0);
  await categoryRail.getByRole('button', { name: '今日与逾期', exact: true }).click();
  assert.equal(await layoutSwitch.count(), 0);
  const board = bench.getByRole('button', { name: '纸笺看板', exact: true });
  await board.click();
  for (const { label, condition, choose } of [
    { label: '已完成', condition: '已完成', choose: dialog => dialog.getByText('已完成', { exact: true }).click() },
    { label: '逾期', condition: '截止 · 逾期', choose: dialog => dialog.getByRole('combobox', { name: '截止范围', exact: true }).selectOption('overdue') },
  ]) {
    await board.click();
    await bench.getByLabel('筛选纸笺', { exact: true }).click();
    const filters = bench.getByRole('dialog', { name: '筛选纸笺', exact: true });
    await choose(filters);
    await filters.getByRole('button', { name: '应用筛选', exact: true }).click();
    await bench.locator('.saved-view-conditions').getByText(condition, { exact: true }).waitFor();
    assert.equal(await layoutSwitch.count(), 0);
    assert.match(await bench.locator('.workbench-heading').innerText(), /筛选结果/, label);
    const scopedSearch = bench.getByRole('searchbox', { name: '搜索纸笺和标签' });
    await scopedSearch.fill('验收不存在的纸笺');
    await bench.getByRole('heading', { name: '没有匹配的纸笺', exact: true }).waitFor();
    await bench.getByRole('button', { name: '清除搜索', exact: true }).click();
    assert.equal(await scopedSearch.inputValue(), '');
    await bench.locator('.saved-view-conditions').getByText(condition, { exact: true }).waitFor();
  }
  pass('归档、废纸篓、今日与逾期及状态筛选不显示会跳出原范围的画布入口');

  const category = 'canvas-lab';
  const item = 'canvas-offscreen';
  const title = '画布位置演练';
  await change(main, { type: 'saveCategory', id: category, name: '画布实验' });
  await change(main, { type: 'saveEntry', id: item, expectedRevision: null, kind: 'note',
    text: title + '\n拖动后确认位置仍然保存。', categoryId: category, schedule: null });
  const initialNode = { x: 5000, y: 4100, width: 240, height: 158, groupId: null };
  await change(main, { type: 'setNodes', nodes: { [item]: initialNode } });
  await invoke(main, 'open_workbench', { section: 'all', categoryId: category });
  const benchMain = bench.locator('.workbench');
  await benchMain.getByText(title, { exact: true }).waitFor();
  const railStyle = () => benchMain.evaluate(element => [
    '.workbench-titlebar', '.category-rail', '.category-choice[aria-pressed=true]',
  ].map(selector => getComputedStyle(element.querySelector(selector)).backgroundColor));
  const listStyle = await railStyle();
  await bench.getByRole('button', { name: '画布', exact: true }).click();
  assert.equal(await categoryRail.getByRole('button', { name: '画布实验', exact: true }).getAttribute('aria-pressed'), 'true');
  const canvas = bench.getByRole('region', { name: '自由画布' });
  const search = bench.getByRole('searchbox', { name: '搜索纸笺和标签' });
  const savedCamera = (await state()).workspace.viewport;
  await bench.keyboard.press('Control+f');
  await wait(() => search.evaluate(node => node === document.activeElement), '画布搜索获得焦点');
  await search.fill('隔离验收不存在的关键词');
  await canvas.getByRole('heading', { name: '没有匹配的纸笺' }).waitFor();
  const clearSearch = canvas.getByRole('button', { name: '清除搜索' });
  const canvasSettings = (await state()).data.settings;
  const dpiScale = workbenchWindow.dpi / 96;
  try {
    for (const [width, height] of [[1060, 760], [700, 520]]) {
      await resizeWorkbench(Math.round(width * dpiScale), Math.round(height * dpiScale));
      for (const fontScale of [100, 120]) {
        const theme = fontScale === 120 ? 'graphite' : 'rice';
        await change(main, { type: 'setSettings', settings: { ...canvasSettings, islandTheme: theme, uiFontScale: fontScale } });
        await wait(() => benchMain.getAttribute('data-theme').then(value => value === theme), '画布应用主题');
        assert(await clearSearch.evaluate(node => {
          const bounds = node.getBoundingClientRect();
          const stage = node.closest('.canvas-stage').getBoundingClientRect();
          return bounds.left >= stage.left && bounds.right <= stage.right && bounds.top >= stage.top &&
            bounds.bottom <= stage.bottom && node.scrollWidth <= node.clientWidth + 1;
        }), '空状态按钮完整显示在画布内');
        await shot(bench, `canvas-search-empty-${width}-${fontScale}`);
      }
    }
  } finally {
    await resizeWorkbench(workbenchWindow.width, workbenchWindow.height);
    await change(main, { type: 'setSettings', settings: canvasSettings });
  }
  await clearSearch.click();
  assert.equal(await search.inputValue(), '');
  assert(await search.evaluate(node => node === document.activeElement));
  assert.equal(await categoryRail.getByRole('button', { name: '画布实验', exact: true }).getAttribute('aria-pressed'), 'true');
  assert.deepEqual((await state()).workspace.viewport, savedCamera);
  await search.click();
  await search.fill(title);
  await canvas.getByRole('button', { name: title, exact: true }).waitFor({ state: 'attached' });
  await search.fill('');
  pass('画布内快捷键与点击搜索一致，清除无匹配关键词后原分类、缩放和位置保留');
  const locate = canvas.getByRole('button', { name: '查看当前纸笺' });
  await locate.waitFor();
  assert.deepEqual(await railStyle(), listStyle);
  await shot(bench, 'canvas-find-offscreen');
  await locate.click();
  await locate.waitFor({ state: 'hidden' });

  const help = canvas.getByRole('button', { name: '画布用法', exact: true });
  await help.click();
  await canvas.getByRole('region', { name: '画布用法' }).waitFor();
  await shot(bench, 'canvas-usage');
  await help.press('Escape');
  await canvas.getByRole('region', { name: '画布用法' }).waitFor({ state: 'hidden' });

  const navigator = canvas.getByRole('button', { name: '定位纸笺', exact: true });
  await help.click();
  await navigator.click();
  assert.equal(await canvas.getByRole('region', { name: '画布用法' }).count(), 0);
  const locatorSearch = canvas.getByRole('textbox', { name: '搜索要定位的纸笺' });
  assert(await locatorSearch.evaluate(node => document.activeElement === node));
  await locatorSearch.fill('不存在的定位结果');
  await canvas.getByText('当前范围没有匹配的纸笺', { exact: true }).waitFor();
  await locatorSearch.press('Escape');
  assert(await navigator.evaluate(node => document.activeElement === node));
  await navigator.click();
  await locatorSearch.fill('确认位置');
  await shot(bench, 'canvas-locate-by-body');
  await locatorSearch.press('ArrowDown');
  await bench.keyboard.press('Enter');
  await locatorSearch.waitFor({ state: 'hidden' });
  assert.equal(await search.inputValue(), '');
  assert(await canvas.locator('.canvas-stage').evaluate(node => document.activeElement === node));
  pass('定位窗口支持正文搜索、方向键和回车，Esc 还原焦点，更换工具时只打开一处');

  const cardTitle = canvas.getByRole('button', { name: title, exact: true });
  const box = await cardTitle.boundingBox();
  const locatedArea = await canvas.locator('.canvas-stage').boundingBox();
  assert.ok(box && box.x >= locatedArea.x && box.y >= locatedArea.y && box.y + box.height <= locatedArea.y + locatedArea.height);
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await bench.mouse.move(x, y);
  await bench.mouse.down();
  await bench.mouse.move(x + 58, y + 35, { steps: 6 });
  await bench.mouse.up();
  await wait(async () => (await state()).workspace.nodes[item].x > initialNode.x, '拖动标题后写入坐标');
  const storedNode = (await state()).workspace.nodes[item];
  const storedViewport = (await state()).workspace.viewport;
  await canvas.getByRole('button', { name: '拖动画布', exact: true }).click();
  const panBox = await cardTitle.boundingBox();
  await bench.mouse.move(panBox.x + panBox.width / 2, panBox.y + panBox.height / 2);
  await bench.mouse.down();
  await bench.mouse.move(panBox.x + panBox.width / 2 + 44, panBox.y + panBox.height / 2 + 20, { steps: 4 });
  await bench.mouse.up();
  await wait(async () => (await state()).workspace.viewport.x !== storedViewport.x, '平移模式拖过卡片可移动视口');
  assert.deepEqual((await state()).workspace.nodes[item], storedNode);
  const beforeZoom = (await state()).workspace.viewport.zoom;
  const beforeDpr = await bench.evaluate(() => devicePixelRatio);
  await bench.keyboard.down('Control');
  try { await bench.mouse.wheel(0, -120); }
  finally { await bench.keyboard.up('Control'); }
  await wait(async () => (await state()).workspace.viewport.zoom > beforeZoom, 'Ctrl 加滚轮缩放画布');
  assert.equal(await bench.evaluate(() => devicePixelRatio), beforeDpr);
  await canvas.getByRole('button', { name: '拖动画布', exact: true }).click();
  pass('画布出界可定位，导览可展开，拖卡保存位置，平移和 Ctrl 加滚轮只调整视口');

  const keyboardItem = 'canvas-keyboard-offscreen';
  const keyboardTitle = '键盘视口演练';
  await change(main, { type: 'saveEntry', id: keyboardItem, expectedRevision: null, kind: 'note',
    text: keyboardTitle, categoryId: category, schedule: null });
  await change(main, { type: 'setNodes', nodes: { [keyboardItem]: { x: -4600, y: -3200, width: 230, height: 150, groupId: null } } });
  const keyboardCard = canvas.getByRole('button', { name: keyboardTitle, exact: true });
  await keyboardCard.waitFor({ state: 'attached' });
  const stage = canvas.locator('.canvas-stage');
  const isFocused = () => keyboardCard.evaluate(element => element === document.activeElement);
  const beforeFocus = (await state()).workspace.viewport;
  await stage.focus();
  for (let step = 0; step < 10 && !await isFocused(); step++) await bench.keyboard.press('Tab');
  assert.ok(await isFocused(), '视野外卡片可用 Tab 到达');
  await wait(async () => (await state()).workspace.viewport.x !== beforeFocus.x, '键盘焦点更新画布视口');
  const focusCamera = (await state()).workspace.viewport;
  assert.equal(focusCamera.zoom, beforeFocus.zoom);
  assert.deepEqual(await stage.evaluate(element => [element.scrollLeft, element.scrollTop]), [0, 0]);
  const keyboardBox = await keyboardCard.boundingBox();
  const bounds = await stage.boundingBox();
  assert.ok(keyboardBox && bounds && keyboardBox.x >= bounds.x && keyboardBox.y >= bounds.y &&
    keyboardBox.x + keyboardBox.width <= bounds.x + bounds.width && keyboardBox.y + keyboardBox.height <= bounds.y + bounds.height);
  await shot(bench, 'canvas-keyboard-focus');
  await canvas.getByRole('button', { name: '定位视野外纸笺', exact: true }).click();
  await wait(async () => (await state()).workspace.viewport.x !== focusCamera.x, '在新的键盘视口定位另一张卡片');
  assert.deepEqual(await stage.evaluate(element => [element.scrollLeft, element.scrollTop]), [0, 0]);
  pass('Tab 聚焦远端卡片时只平移画布，相机缩放不变，定位按钮仍可找到其他卡片');

  for (const [id, text, tag, x] of [
    ['canvas-locate-east', '下周一盘点东区物料', '待盘点-东区', -2100],
    ['canvas-locate-west', '下周三盘点西区物料', '待盘点-西区', 2900],
  ]) {
    await change(main, { type: 'saveEntry', id, expectedRevision: null, kind: 'note',
      text: '物料清单\n' + text, tags: [tag], categoryId: category, schedule: null });
    await change(main, { type: 'setNodes', nodes: { [id]: { x, y: -1300, width: 180, height: 108, groupId: null } } });
  }
  const targetCard = canvas.locator('.canvas-note').filter({ hasText: '下周三盘点西区物料' });
  const originalTarget = (await state()).workspace.nodes['canvas-locate-west'];
  const navigatorResults = canvas.locator('.canvas-location-list button');
  await change(main, { type: 'saveEntry', id: 'canvas-locate-tag-only', expectedRevision: null, kind: 'note',
    text: '物料清单', tags: ['临时清单'], categoryId: category, schedule: null });
  await navigator.click();
  for (const term of ['', '物料清单']) {
    await locatorSearch.fill(term);
    const duplicates = navigatorResults.filter({ hasText: '物料清单' });
    await wait(() => duplicates.count().then(count => count === 3), '定位显示三个同名结果');
    for (const clue of ['下周一盘点东区物料', '下周三盘点西区物料', '#临时清单']) {
      assert.equal(await duplicates.filter({ hasText: clue }).count(), 1, '搜索同一标题或浏览全部时，可凭正文或标签区分');
    }
  }
  await shot(bench, 'canvas-location-same-title');
  await locatorSearch.press('Escape');
  for (const [zoomButton, clicks, query, evidence, screenshot] of [
    ['放大画布', 1, '下周', '下周三盘点西区物料', 'canvas-location-matching-body'],
    ['缩小画布', 4, '#待盘点', '#待盘点-西区', 'canvas-location-matching-tags'],
  ]) {
    for (let i = 0; i < clicks; i++) await canvas.getByRole('button', { name: zoomButton, exact: true }).click();
    const zoomPercent = await canvas.getByRole('status', { name: '画布缩放' }).textContent();
    await navigator.click();
    // 标题完全相同，正文和标签的信息必须能单独辨认。
    await locatorSearch.fill(query);
    await wait(() => navigatorResults.count().then(count => count === 2), '定位显示两张同名纸笺');
    const result = navigatorResults.filter({ hasText: evidence });
    assert.equal(await result.count(), 1, '正文或标签摘要能区分同名纸笺');
    assert.equal(await result.locator('mark').textContent(), query.replace(/^#/, ''));
    await shot(bench, screenshot);
    await result.focus();
    await result.press('Enter');
    await locatorSearch.waitFor({ state: 'hidden' });
    await wait(() => targetCard.locator('.canvas-title').getAttribute('aria-pressed').then(value => value === 'true'), '西区纸笺已选中');
    const geometry = async () => targetCard.evaluate(card => {
      const rect = card.getBoundingClientRect(), stage = card.closest('.canvas-stage').getBoundingClientRect();
      const toolbar = document.querySelector('.canvas-selection-tools').getBoundingClientRect();
      return { belowTools: rect.top > toolbar.bottom, centeredX: Math.abs((rect.left + rect.right - stage.left - stage.right) / 2),
        centerY: (rect.top + rect.bottom) / 2, stageCenterY: (stage.top + stage.bottom) / 2, safeBottom: rect.bottom < stage.bottom };
    });
    assert.equal(await canvas.getByRole('status', { name: '画布缩放' }).textContent(), zoomPercent, '定位能完整放下的纸笺时保留当前缩放');
    await wait(async () => {
      const placement = await geometry();
      return placement.belowTools && placement.safeBottom && placement.centeredX < 2 &&
        Math.abs(placement.centerY - placement.stageCenterY) < 55;
    }, '定位后卡片在可用区域居中，工具条避让正文');
    assert.deepEqual((await state()).workspace.nodes['canvas-locate-west'], originalTarget);
  }
  const readingZoom = (await state()).workspace.viewport.zoom;
  const largeTarget = { ...originalTarget, width: 2150, height: 820 };
  await change(main, { type: 'setNodes', nodes: { 'canvas-locate-west': largeTarget } });
  await navigator.click();
  await locatorSearch.fill('#待盘点-西区');
  await locatorSearch.press('Enter');
  await wait(async () => (await state()).workspace.viewport.zoom < readingZoom, '超出视口的纸笺按需要缩小');
  const largeBox = await targetCard.boundingBox();
  const viewportBox = await stage.boundingBox();
  assert.ok(largeBox.x >= viewportBox.x && largeBox.y >= viewportBox.y &&
    largeBox.x + largeBox.width <= viewportBox.x + viewportBox.width + 1 &&
    largeBox.y + largeBox.height <= viewportBox.y + viewportBox.height + 1, '大纸笺定位后四边可见');
  assert.deepEqual((await state()).workspace.nodes['canvas-locate-west'], largeTarget);
  pass('两张同名纸笺可凭高亮正文或标签定位，跳转保留缩放并将卡片居中，纸笺坐标未改写');

  const savedSettings = (await state()).data.settings;
  await change(main, { type: 'setSettings', settings: { ...savedSettings, islandTheme: 'aurora' } });
  await wait(() => benchMain.getAttribute('data-theme').then(theme => theme === 'aurora'), '画布切换极光主题');
  const darkCanvas = await railStyle();
  await bench.getByRole('button', { name: '列表', exact: true }).click();
  assert.deepEqual(await railStyle(), darkCanvas);
  assert.notDeepEqual(darkCanvas, listStyle);
  await bench.getByRole('button', { name: '画布', exact: true }).click();
  await shot(bench, 'canvas-theme-aurora');
  pass('暖白和极光主题下，列表与画布顶栏、分类栏和选中分类颜色一致');

  await openCalendar.click();
  const calendarApp = inlineCalendar;
  await wait(async () => await calendarApp.getAttribute('data-theme') === 'aurora', '工作台月历同步极光主题');
  assert.equal(await calendarApp.evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(45, 41, 68)');
  await shot(bench, 'workbench-calendar-theme-aurora');
  await change(main, { type: 'setSettings', settings: { ...savedSettings, paperPreset: 'rice', islandTheme: 'custom',
    islandPalette: { ...savedSettings.islandPalette, custom: { paper: '#25364B', ink: '#F6F3EB', button: '#9DDCCC', buttonText: '#152C26' } } } });
  await wait(async () => await calendarApp.getAttribute('data-theme') === 'custom', '月历同步自定义主题');
  assert.equal(await calendarApp.evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(37, 54, 75)');
  assert.equal(await calendarApp.getAttribute('data-tone'), 'dark');
  await shot(bench, 'workbench-calendar-theme-custom');
  pass('打开的月历随主题即时切换，极光和自定义纸色均生效');

  const emptyCategory = 'canvas-empty';
  await change(main, { type: 'saveCategory', id: emptyCategory, name: '空白画布' });
  await invoke(main, 'open_workbench', { section: 'all', categoryId: emptyCategory });
  await bench.getByRole('button', { name: '画布', exact: true }).click();
  await canvas.getByRole('button', { name: '新建纸笺' }).click();
  const create = bench.getByRole('dialog', { name: '新建纸笺', exact: true });
  await create.waitFor();
  assert.equal(await create.getByRole('combobox', { name: '归属分类' }).inputValue(), emptyCategory);
  pass('无搜索词的空画布可以新建纸笺，归属分类自动沿用');
};
