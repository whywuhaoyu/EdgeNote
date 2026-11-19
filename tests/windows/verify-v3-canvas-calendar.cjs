const assert = require('node:assert/strict');

module.exports = async function verifyCanvasCalendar({ main, bench, invoke, state, change, wait, shot, pass, probe, windowFor, getPage, report }) {
  const openCalendar = bench.getByRole('navigation', { name: '工作台导航' }).getByRole('button', { name: '月历', exact: true });
  await openCalendar.click();
  const calendar = await getPage('calendar');
  await calendar.getByTestId('calendar-app').waitFor();
  const calendarWindow = await wait(() => windowFor('悬笺 · 月历'), '首次打开月历真实窗口');
  await calendar.getByRole('button', { name: '最小化月历' }).click();
  await wait(() => probe('window-state', calendarWindow.hwnd).minimized, '月历已最小化');
  await openCalendar.click();
  await wait(() => !probe('window-state', calendarWindow.hwnd).minimized, '从归档索引重新打开并恢复已最小化的月历', 6500);
  assert.equal(probe('window-state', calendarWindow.hwnd).visible, true);
  assert.equal(probe('window-state', calendarWindow.hwnd).topmost, false);
  await shot(calendar, 'calendar-reopened-from-archive');
  pass('归档页首次打开和恢复最小化沿用同一月历 HWND');
  await invoke(calendar, 'close_calendar');

  const workbenchWindow = windowFor('悬笺 · 工作台');
  const isPinned = () => (probe('info', workbenchWindow.hwnd).exStyle & 8) !== 0;
  if (!isPinned()) assert.equal(await invoke(bench, 'aux_window_control', { action: 'toggleTopmost' }), true);
  // 非输入桌面上 Win32 可接受置顶请求，但不提交顶层 Z 序。告知验收缺口。
  if (!isPinned()) {
    (report.limitations ??= []).push('隔离非输入桌面接受置顶请求但未设置 WS_EX_TOPMOST，未验证置顶工作台的真实窗口层级。');
  } else {
    await openCalendar.click();
    await wait(() => probe('window-state', calendarWindow.hwnd).visible, '工作台置顶时月历窗口显示');
    const measure = () => {
      const order = probe('z-order', calendarWindow.hwnd, workbenchWindow.hwnd);
      report.calendarZOrder = { order, calendar: probe('window-state', calendarWindow.hwnd), workbench: probe('window-state', workbenchWindow.hwnd) };
      return order.length === 2 && order[0] === calendarWindow.hwnd;
    };
    await wait(measure, '从置顶的工作台打开月历，月历位于工作台前', 6500);
    assert.ok(isPinned());
    assert.equal((await invoke(calendar, 'get_calendar_preferences')).topmost, false);
    await shot(calendar, 'calendar-open-from-pinned-workbench');
    await invoke(calendar, 'close_calendar');
    assert.equal(probe('window-state', calendarWindow.hwnd).topmost, false);
    assert.ok(isPinned());
    await invoke(bench, 'aux_window_control', { action: 'toggleTopmost' });
    pass('工作台置顶时主动打开月历位于前方，隐藏后撤销临时置顶并保留工作台置顶');
  }

  const defaults = (await state()).calendarPreferences;
  await change(main, { type: 'setCalendarPreferences', preferences: { ...defaults, embedded: true, topmost: false } });
  await openCalendar.click();
  await calendar.getByRole('button', { name: '返回桌面', exact: true }).waitFor();
  assert.equal((await state()).calendarPreferences.embedded, true);
  assert.equal((await invoke(calendar, 'get_calendar_preferences')).embedded, false);
  await shot(calendar, 'calendar-open-with-desktop-preference');
  await calendar.getByRole('button', { name: '日历设置' }).click();
  const opacity = calendar.getByTestId('calendar-opacity');
  await wait(() => opacity.isEnabled(), '浮出月历的透明度可调整');
  await opacity.press('Home');
  await wait(async () => (await state()).calendarPreferences.opacity === 0.35, '保存浮出月历的透明度');
  assert.equal((await state()).calendarPreferences.embedded, true);
  assert.equal((await invoke(calendar, 'get_calendar_preferences')).embedded, false);
  assert.equal(await calendar.getByTestId('calendar-embedded').isChecked(), true);
  await calendar.keyboard.press('Escape');
  pass('归档页可浮出记为嵌入桌面的月历，调透明度后仍保留原嵌入偏好和返回桌面入口');
  await invoke(calendar, 'close_calendar');
  await change(main, { type: 'setCalendarPreferences', preferences: defaults });

  const layoutSwitch = bench.getByRole('group', { name: '显示方式', exact: true });
  await change(main, { type: 'setArchived', id: 'paper-b', archived: true });
  await bench.getByRole('button', { name: '书单', exact: true }).waitFor();
  assert.equal(await layoutSwitch.count(), 0);
  assert.equal(await bench.getByRole('heading', { name: '归档', exact: true }).count(), 1);
  await shot(bench, 'workbench-layout-archive');
  const categoryRail = bench.getByRole('complementary', { name: '分类', exact: true });
  await categoryRail.getByRole('button', { name: /^废纸篓/ }).click();
  assert.equal(await layoutSwitch.count(), 0);
  await categoryRail.getByRole('button', { name: '今日与逾期', exact: true }).click();
  assert.equal(await layoutSwitch.count(), 0);
  const board = bench.getByRole('button', { name: '便签看板', exact: true });
  await board.click();
  for (const scope of ['已完成', '逾期']) {
    await bench.getByLabel('筛选事项', { exact: true }).click();
    await bench.getByRole('navigation', { name: '事项状态', exact: true }).getByRole('button', { name: scope, exact: true }).click();
    assert.equal(await layoutSwitch.count(), 0);
    assert.equal(await bench.locator('.workbench-scope-label').textContent(), scope);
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
  const locate = canvas.getByRole('button', { name: '查看当前事项' });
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

  const cardTitle = canvas.getByRole('button', { name: title, exact: true });
  const box = await cardTitle.boundingBox();
  assert.ok(box && box.x >= 0 && box.y >= 0 && box.y < 260);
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
  await canvas.getByRole('button', { name: '定位视野外事项', exact: true }).click();
  await wait(async () => (await state()).workspace.viewport.x !== focusCamera.x, '在新的键盘视口定位另一张卡片');
  assert.deepEqual(await stage.evaluate(element => [element.scrollLeft, element.scrollTop]), [0, 0]);
  pass('Tab 聚焦远端卡片时只平移画布，相机缩放不变，定位按钮仍可找到其他卡片');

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
  const calendarApp = calendar.getByTestId('calendar-app');
  await wait(async () => await calendarApp.getAttribute('data-theme') === 'aurora', '独立月历同步极光主题');
  assert.equal(await calendarApp.evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(45, 41, 68)');
  await shot(calendar, 'calendar-theme-aurora');
  await change(main, { type: 'setSettings', settings: { ...savedSettings, paperPreset: 'rice', islandTheme: 'custom',
    islandPalette: { ...savedSettings.islandPalette, custom: { paper: '#25364B', ink: '#F6F3EB', button: '#9DDCCC', buttonText: '#152C26' } } } });
  await wait(async () => await calendarApp.getAttribute('data-theme') === 'custom', '月历同步自定义主题');
  assert.equal(await calendarApp.evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(37, 54, 75)');
  assert.equal(await calendarApp.getAttribute('data-tone'), 'dark');
  await shot(calendar, 'calendar-theme-custom');
  pass('打开的月历随主题即时切换，极光和自定义纸色均生效');
};
