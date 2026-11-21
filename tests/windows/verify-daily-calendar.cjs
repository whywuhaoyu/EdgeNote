const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { isolatedSnapshotPath, withSnapshotSharingFailure } = require('./verify-v3-paper.cjs');

module.exports = async function verifyDailyCalendar({
  main, bench, invoke, state, change, wait, shot, pass, probe, windowFor, getPage, restart, run, getPid, day,
}) {
  const today = day(0);
  const tomorrow = day(1);
  const inlineId = 'calendar-inline';
  const windowId = 'calendar-window';
  const onDay = (surface, date) => surface.getByTestId(`calendar-day-${date}`);
  const selectDay = (surface, date) => onDay(surface, date).locator('.day-number').click();
  const quickInput = surface => surface.getByTestId('calendar-quick-entry');
  const targetDay = surface => surface.locator('#calendar-quick-target time').getAttribute('datetime');
  const dayDraft = (text, kind, date) => ({
    text, kind, categoryId: null, schedule: { date, time: null, repeat: 'none', remind: false },
  });
  const openInline = async () => {
    await invoke(main, 'open_workbench', { section: 'calendar' });
    bench = await getPage('workbench');
    const surface = bench.getByTestId('calendar-app');
    await surface.waitFor();
    await wait(() => quickInput(surface).isEnabled(), '内嵌月历资料库已载入');
    return surface;
  };
  const openDesktop = async () => {
    await invoke(main, 'open_calendar');
    const page = await getPage('calendar');
    const surface = page.getByTestId('calendar-app');
    await surface.waitFor();
    await wait(() => quickInput(surface).isEnabled(), '独立月历资料库已载入');
    return { page, surface };
  };
  const waitSaved = (text, label) => wait(async () => {
    const current = await state();
    return current.savedRevision === current.revision && current.data.items.find(item => item.text === text);
  }, label);
  const pickFile = async (command, args, title, file) => {
    const choice = invoke(bench, command, args);
    choice.catch(() => {});
    await wait(() => {
      const selected = spawnSync('python', [
        path.join(__dirname, 'select-owned-file.py'), String(getPid()), title, file,
      ], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      if (selected.status === 2) return false;
      assert.equal(selected.status, 0, selected.error?.message || selected.stderr);
      return true;
    }, '已在原生文件对话框中选择隔离资料', 10000);
    return choice;
  };

  const openOpacitySettings = async () => {
    await invoke(main, 'open_workbench', { section: 'settings' });
    await bench.getByRole('tab', { name: '运行', exact: true }).click();
    assert.equal(await bench.getByText('月历透明度', { exact: true }).count(), 0);
    await bench.getByRole('tab', { name: '外观', exact: true }).click();
    await bench.getByRole('group', { name: '外观对象', exact: true })
      .getByRole('button', { name: '月历', exact: true }).click();
    return bench.getByRole('slider', { name: '月历不透明度', exact: true });
  };
  await invoke(main, 'open_workbench', { section: 'settings' });
  await bench.getByRole('tab', { name: '通用', exact: true }).click();
  const limit = bench.getByRole('spinbutton', { name: '分类名称字数上限', exact: true });
  const oldLimit = Number(await limit.inputValue());
  const otherLimit = oldLimit === 32 ? 31 : oldLimit + 1;
  await limit.fill(String(otherLimit));
  await limit.press('Enter');
  await wait(async () => (await state()).data.settings.categoryNameLimit === otherLimit, '通用页保存分类字数');
  await shot(bench, 'general-category-limit');
  await limit.fill(String(oldLimit));
  await limit.press('Enter');
  await wait(async () => (await state()).data.settings.categoryNameLimit === oldLimit, '恢复隔离库分类字数');
  await bench.getByRole('tab', { name: '外观', exact: true }).click();
  const themeChoice = name => bench.getByRole('radio', { name, exact: true });
  assert(await themeChoice('暖白').isChecked());
  await shot(bench, 'appearance-global-theme');
  await themeChoice('石墨').evaluate(node => node.click());
  await wait(async () => await main.getByTestId('app').getAttribute('data-theme') === 'graphite', '设置主题同步到纸笺岛');
  await themeChoice('暖白').evaluate(node => node.click());
  await wait(async () => await main.getByTestId('app').getAttribute('data-theme') === 'warm', '恢复隔离库暖白主题');
  pass('通用设置可调整分类上限，全局主题独立展示并同步桌面入口');
  let slider = await openOpacitySettings();
  await slider.focus();
  await slider.press('Home');
  await wait(async () => (await state()).calendarPreferences.opacity === .35, '原页保存月历不透明度');
  assert(!windowFor('悬笺 · 月历'), '从偏好设置调整不透明度不会打开独立月历');
  await shot(bench, 'appearance-calendar-opacity');
  let { page: desktop, surface: windowSurface } = await openDesktop();
  await wait(() => windowSurface.evaluate(node => getComputedStyle(node).opacity === '0.35'), '独立月历采用设置的不透明度');
  slider = await openOpacitySettings();
  await slider.focus();
  await slider.press('End');
  await wait(() => windowSurface.evaluate(node => getComputedStyle(node).opacity === '1'), '已开月历同步不透明度');
  await desktop.getByTestId('calendar-close').click();
  await wait(() => !windowFor('悬笺 · 月历'), '关闭验收月历');
  pass('月历不透明度在全局外观原页保存，不弹独立窗口，已开月历同步更新');

  let inline = await openInline();
  await inline.getByTestId('calendar-today').click();
  const inlineInput = quickInput(inline);
  assert.equal(await targetDay(inline), today);
  assert.equal(await inline.getByRole('button', { name: '待办', exact: true }).getAttribute('aria-pressed'), 'true');
  await inline.getByRole('button', { name: '纸笺', exact: true }).click();
  const first = '换日后仍按原日期记录';
  await inlineInput.fill(first);
  await selectDay(inline, tomorrow);
  assert.equal(await targetDay(inline), today);
  await inline.getByRole('button', { name: '改为选中日期' }).waitFor();
  await shot(bench, 'daily-calendar-01-locked-day');
  await inlineInput.press('Enter');
  const firstSaved = await waitSaved(first, '无需模板即可写入今日普通纸笺');
  assert.equal(firstSaved.kind, 'note');
  assert.equal(firstSaved.schedule.date, today);
  await wait(async () => await inlineInput.inputValue() === '', '已清除提交完成的日历草稿');
  assert.equal(await targetDay(inline), tomorrow);
  assert.equal((await state()).data.drafts?.[inlineId], undefined);
  pass('内嵌月历空白跟随选中日，普通纸笺录入后锁定原日期且与换日解耦');

  await onDay(inline, today).focus();
  assert.equal(await onDay(inline, today).getAttribute('aria-current'), 'date');
  assert.equal(await inline.getByRole('grid').getByRole('row').count(), 7);
  assert.equal(await inline.locator('.calendar-grid [tabindex="0"]').count(), 1);
  const dayEntry = onDay(inline, today).getByRole('button', { name: /换日后仍按原日期记录/ });
  assert.equal(await dayEntry.getAttribute('tabindex'), '-1');
  await bench.keyboard.press('ArrowRight');
  await wait(() => onDay(inline, tomorrow).evaluate(day => day === document.activeElement), '右方向键选中并聚焦次日');
  assert.equal(await onDay(inline, tomorrow).getAttribute('aria-selected'), 'true');
  assert.equal(await onDay(inline, tomorrow).getAttribute('aria-current'), null);
  assert(await onDay(inline, tomorrow).evaluate(node => {
    const style = getComputedStyle(node);
    const width = parseFloat(style.outlineWidth);
    return style.outlineStyle === 'dashed' && width > 0 && width <= 1;
  }), '键盘焦点仍可见，细线允许随 DPI 对齐到实际像素');
  await bench.keyboard.press('Tab');
  assert.equal(await inline.locator('.calendar-agenda').evaluate(agenda => agenda.contains(document.activeElement)), true);
  await dayEntry.click();
  const editor = bench.getByRole('dialog', { name: '编辑纸笺', exact: true });
  await editor.waitFor();
  await editor.getByRole('button', { name: '关闭编辑', exact: true }).click();
  await editor.waitFor({ state: 'hidden' });
  pass('月历日期格有语义周行且只有一个 Tab 停靠，格内纸笺仍可用鼠标打开');

  const keepInline = '内嵌月历继续核对';
  await inline.getByTestId('calendar-today').click();
  await inlineInput.fill(keepInline);
  await selectDay(inline, tomorrow);
  await inline.getByRole('button', { name: '改为选中日期' }).click();
  await wait(async () => (await state()).data.drafts?.[inlineId]?.schedule?.date === tomorrow, '明确改期已写入内嵌草稿');
  ({ page: desktop, surface: windowSurface } = await openDesktop());
  assert.equal(await quickInput(windowSurface).inputValue(), '');
  const template = {
    id: 'daily-calendar-qa-template', name: '快填验收模板', favorite: true, kind: 'note',
    categoryId: (await state()).data.defaultCategories.note,
    text: '独立月历记录草稿\n复核资料', tags: ['验收'],
    textStyles: [{ start: 0, end: 2, bold: true }], priorityLevel: 'important',
    checklist: [{ id: 'calendar-qa-step', text: '复核步骤', done: false }],
  };
  await change(main, { type: 'saveTemplate', expectedRevision: null, template });
  await windowSurface.getByRole('button', { name: '插入模板纸笺', exact: true }).click();
  await windowSurface.getByRole('dialog', { name: '插入模板' }).getByRole('button', { name: /^快填验收模板/ }).click();
  const keepDesktop = template.text;
  await wait(async () => (await state()).data.drafts?.[windowId]?.text === keepDesktop, '独立月历写入自身草稿');
  assert.equal(await inlineInput.inputValue(), keepInline);
  await desktop.getByTestId('calendar-close').click();
  await wait(() => !windowFor('悬笺 · 月历'), '快填草稿保存后隐藏独立月历窗口');
  ({ page: desktop, surface: windowSurface } = await openDesktop());
  assert.equal(await quickInput(windowSurface).inputValue(), keepDesktop);
  assert.equal(await targetDay(windowSurface), today);
  await shot(desktop, 'daily-calendar-02-window-draft');
  main = await restart();
  inline = await openInline();
  ({ page: desktop, surface: windowSurface } = await openDesktop());
  assert.equal(await quickInput(inline).inputValue(), keepInline);
  assert.equal(await targetDay(inline), tomorrow);
  assert.equal(await quickInput(windowSurface).inputValue(), keepDesktop);
  assert.equal(await targetDay(windowSurface), today);
  assert.equal(await windowSurface.getByRole('button', { name: '纸笺', exact: true }).getAttribute('aria-pressed'), 'true');
  const reopenedDraft = (await state()).data.drafts[windowId];
  assert.deepEqual(reopenedDraft.tags, template.tags);
  assert.deepEqual(reopenedDraft.textStyles, template.textStyles);
  assert.equal(reopenedDraft.priorityLevel, template.priorityLevel);
  assert.equal(reopenedDraft.checklist[0].text, template.checklist[0].text);
  pass('独立、内嵌各自保存草稿，重新打开与整进程重启能还原日期、类型、正文和模板字段');

  const saveCalendarEntry = (id, text, kind, priority, date, time, repeat = 'none') => change(main, {
    type: 'saveEntry', id, expectedRevision: null, text, kind, priority, categoryId: null,
    schedule: { date, time, repeat, remind: false },
  });
  await saveCalendarEntry('calendar-early-note', '08 点的纸笺', 'note', 'normal', tomorrow, '08:00');
  await saveCalendarEntry('calendar-important', '重要的交稿待办', 'task', 'important', tomorrow, '09:30');
  await saveCalendarEntry('calendar-urgent', '下午的紧急待办', 'task', 'urgent', tomorrow, '16:00', 'daily');
  const upcomingCell = onDay(windowSurface, tomorrow);
  await selectDay(windowSurface, tomorrow);
  const rows = windowSurface.locator('.agenda-card');
  const lateTodo = rows.filter({ hasText: '下午的紧急待办' });
  await lateTodo.waitFor();
  assert.deepEqual(await upcomingCell.locator('.calendar-event').evaluateAll(nodes => nodes.map(node => node.dataset.priority)), ['urgent', 'normal']);
  assert.equal(await upcomingCell.locator('.more-events').innerText(), '+1');
  assert.deepEqual(await rows.locator('.agenda-item-title').allTextContents(), ['08 点的纸笺', '重要的交稿待办', '下午的紧急待办']);
  assert.equal(await rows.filter({ hasText: '08 点的纸笺' }).getByRole('checkbox').count(), 0);
  assert.match(await windowSurface.locator('.agenda-summary').innerText(), /2 项待办.*1 张纸笺/s);
  const priority = lateTodo.getByRole('combobox', { name: /优先级/ });
  for (const value of ['important', 'normal', 'urgent']) {
    await priority.selectOption(value);
    await wait(async () => {
      const item = (await state()).data.items.find(entry => entry.id === 'calendar-urgent');
      return (item.priorityLevel ?? (item.priority ? 'urgent' : 'normal')) === value;
    }, `重复待办精确设置优先级 ${value}`);
  }
  const lateCheckbox = lateTodo.getByRole('checkbox');
  await lateCheckbox.click();
  await wait(async () => (await state()).data.items.find(entry => entry.id === 'calendar-urgent').completedDates.includes(tomorrow), '完成只写入当前期');
  await wait(() => lateCheckbox.isChecked(), '已完成状态同步到月历');
  assert.deepEqual((await state()).data.items.find(entry => entry.id === 'calendar-urgent').completedDates, [tomorrow]);
  await lateCheckbox.click();
  await wait(async () => !(await state()).data.items.find(entry => entry.id === 'calendar-urgent').completedDates.includes(tomorrow), '撤销本期完成');
  const yesterday = day(-1);
  await saveCalendarEntry('calendar-past-note', '历史普通纸笺', 'note', 'normal', yesterday, '08:00');
  await saveCalendarEntry('calendar-past-task', '原排期已逾期', 'task', 'normal', yesterday, '09:00');
  await change(main, { type: 'setDone', id: 'calendar-past-note', date: yesterday, done: true });
  await selectDay(windowSurface, yesterday);
  const pastTask = rows.filter({ hasText: '原排期已逾期' });
  const pastNote = rows.filter({ hasText: '历史普通纸笺' });
  const noteToggle = pastNote.getByRole('button', { name: '历史普通纸笺完成状态', exact: true });
  await pastTask.locator('.agenda-overdue').waitFor();
  assert.equal(await noteToggle.getAttribute('aria-pressed'), 'true');
  assert.match(await pastNote.innerText(), /已完成/);
  assert.equal(await pastNote.locator('.agenda-overdue').count(), 0);
  await noteToggle.click();
  await wait(async () => await noteToggle.getAttribute('aria-pressed') === 'false', '普通纸笺可撤销完成，保留原记录');
  await pastNote.getByRole('button', { name: '跳过本次' }).waitFor();
  await noteToggle.click();
  await wait(async () => await noteToggle.getAttribute('aria-pressed') === 'true', '可从纸笺图标再次标记完成');
  assert.match(await windowSurface.locator('.agenda-summary').innerText(), /1 项待办.*1 张纸笺/s);
  await pastTask.getByRole('checkbox').click();
  await wait(async () => !(await pastTask.locator('.agenda-overdue').isVisible()), '已完成待办移除逾期标记');
  await selectDay(windowSurface, tomorrow);
  await shot(desktop, 'refined-calendar-standalone-light');
  pass('月格最多两张并保留优先待办，详情按原排期排序、分计数，支持三档优先级与按期完成撤销');

  const mode = (surface, title) => surface.getByRole('button', { name: title, exact: true });
  inline = await openInline();
  await mode(inline, '仅公历').click();
  await wait(async () => await mode(windowSurface, '仅公历').getAttribute('aria-pressed') === 'true', '仅公历同步到独立月历');
  assert.equal(await windowSurface.locator('.lunar-date').count(), 0);
  await mode(windowSurface, '干支节气').click();
  await wait(async () => await mode(inline, '干支节气').getAttribute('aria-pressed') === 'true', '干支节气同步到内嵌月历');
  assert.equal(await upcomingCell.locator('.day-number').innerText(), String(Number(tomorrow.slice(-2))));
  const browse = async (surface, year, month) => {
    const heading = surface.getByTestId('calendar-month');
    const target = year * 12 + month;
    const parts = (await heading.innerText()).match(/(\d+)年\s+(\d+)月/);
    const current = Number(parts[1]) * 12 + Number(parts[2]);
    const move = surface.getByTestId(target > current ? 'next-month' : 'previous-month');
    for (let index = 0; index < Math.abs(target - current); index++) await move.click();
    assert.equal(await heading.innerText(), `${year}年 ${month}月`);
  };
  await browse(windowSurface, 2026, 10);
  assert.equal(await onDay(windowSurface, '2026-10-01').locator('.calendar-day-flag').innerText(), '休');
  assert.equal(await onDay(windowSurface, '2026-10-10').locator('.calendar-day-flag').innerText(), '班');
  assert.equal(await onDay(windowSurface, '2026-10-11').locator('.calendar-day-flag').count(), 0);
  const stitchDay = '2026-10-07';
  await saveCalendarEntry('calendar-stitch-urgent', '交付校样', 'task', 'urgent', stitchDay, '09:00');
  await saveCalendarEntry('calendar-stitch-important', '校对目录\n对照影宋本页码进行双人交叉核对', 'task', 'important', stitchDay, '14:30');
  await saveCalendarEntry('calendar-stitch-done', '寄出样张', 'task', 'normal', stitchDay, '16:00');
  await change(main, { type: 'setDone', id: 'calendar-stitch-done', date: stitchDay, done: true });
  await saveCalendarEntry('calendar-stitch-note', '纸张验收说明\n确认纸张克重与颜色，对照样张记录。', 'note', 'normal', stitchDay, null);
  await mode(windowSurface, '公历·农历').click();
  await selectDay(windowSurface, stitchDay);
  await rows.filter({ hasText: '纸张验收说明' }).waitFor();
  assert.equal(await onDay(windowSurface, stitchDay).locator('.more-events').innerText(), '+2');
  const stitchFrame = windowFor('悬笺 · 月历');
  const stitchScale = stitchFrame.dpi / 96;
  probe('resize', stitchFrame.hwnd, Math.round(1180 * stitchScale), Math.round(760 * stitchScale));
  await wait(async () => await desktop.evaluate(() => innerWidth > 1100), '月历定稿宽窗对照尺寸');
  await shot(desktop, 'refined-calendar-stitch-october');
  probe('resize', stitchFrame.hwnd, stitchFrame.width, stitchFrame.height);
  await browse(windowSurface, 2027, 8);
  await selectDay(windowSurface, '2027-08-08');
  const lunarDetails = windowSurface.locator('.agenda-calendar-context');
  assert.match(await lunarDetails.innerText(), /立秋/);
  assert.match(await lunarDetails.innerText(), /七夕节/);
  await shot(desktop, 'refined-calendar-terms-overlap');
  await browse(windowSurface, 2028, 1);
  assert.match(await windowSurface.locator('.calendar-workday-notice').innerText(), /2028 年调休数据未收录/);
  assert.equal(await onDay(windowSurface, '2028-01-08').locator('.calendar-day-flag').count(), 0);
  await mode(windowSurface, '公历·农历').click();
  inline = await openInline();
  await wait(async () => await mode(inline, '公历·农历').getAttribute('aria-pressed') === 'true', '恢复原历法显示');
  await windowSurface.getByTestId('calendar-today').click();
  await selectDay(inline, tomorrow);
  pass('三档历法跨窗口同步，日格仅标官方休班，同日节气节日都进入详情，未收录年份明确提示');

  const secondScreen = (await invoke(main, 'get_monitors')).find(monitor => !monitor.primary);
  if (secondScreen) {
    const frame = windowFor('悬笺 · 月历');
    probe('move-to-monitor', frame.hwnd, getPid(), secondScreen.id);
    await wait(async () => windowFor('悬笺 · 月历')?.dpi === Math.round(96 * secondScreen.scaleFactor) &&
      await desktop.evaluate(() => devicePixelRatio) === secondScreen.scaleFactor, '原生月历与 WebView 同步副屏缩放');
    await selectDay(windowSurface, tomorrow);
    assert.equal(await windowSurface.locator('.calendar-grid').isVisible(), true);
    assert.equal(await windowSurface.evaluate(node => node.clientWidth > 0 && node.clientWidth === node.scrollWidth), true);
    await shot(desktop, 'refined-calendar-secondary');
    pass('独立月历移到副屏后，Win32 和 WebView2 按实际 DPI 更新，仍可选择日期并读取详情');
  }

  const initialSettings = (await state()).data.settings;
  const latestFrame = windowFor('悬笺 · 纸笺中心');
  const scale = latestFrame.dpi / 96;
  const width = Math.round(700 * scale);
  const height = Math.round(520 * scale);
  await change(main, { type: 'setSettings', settings: { ...initialSettings, islandTheme: 'graphite', uiFontScale: 120 } });
  probe('resize', latestFrame.hwnd, width, height);
  await wait(async () => {
    const frame = windowFor('悬笺 · 纸笺中心');
    return frame?.width === width && frame?.height === height && await inline.isVisible() && await inline.getAttribute('data-tone') === 'dark';
  }, '已调整到 700×520 石墨色及 120% 字号');
  assert.equal(await onDay(inline, tomorrow).getAttribute('aria-selected'), 'true');
  assert.equal(await inline.evaluate(node => node.clientWidth > 0 && node.clientWidth === node.scrollWidth), true);
  await shot(bench, 'daily-calendar-03-narrow-dark-120');
  probe('resize', latestFrame.hwnd, latestFrame.width, latestFrame.height);
  await change(main, { type: 'setSettings', settings: initialSettings });

  const filename = isolatedSnapshotPath();
  const readDisk = () => JSON.parse(fs.readFileSync(filename, 'utf8')).data;
  const retryDraft = windowSurface.getByRole('button', { name: '重试写入草稿', exact: true });
  const updatedDesktop = '写盘受阻后仍然保留的快填草稿';
  await withSnapshotSharingFailure(filename, wait, async () => {
    await quickInput(windowSurface).fill(updatedDesktop);
    await retryDraft.waitFor();
    assert.notEqual(readDisk().drafts[windowId].text, updatedDesktop);
    await assert.rejects(invoke(main, 'exit_app'), /草稿|保存|写入/);
    assert.equal(await quickInput(windowSurface).inputValue(), updatedDesktop);
    await shot(desktop, 'daily-calendar-04-draft-write-blocked');
  });
  await retryDraft.click();
  await wait(() => readDisk().drafts[windowId].text === updatedDesktop, '草稿重试写入原资料库');
  await retryDraft.waitFor({ state: 'hidden' });
  const retryEntry = windowSurface.getByRole('button', { name: '重试保存', exact: true });
  let pendingEntryId;
  await withSnapshotSharingFailure(filename, wait, async () => {
    await quickInput(windowSurface).press('Control+Enter');
    await retryEntry.waitFor();
    const pending = (await state()).data.items.filter(item => item.text === updatedDesktop);
    assert.equal(pending.length, 1);
    pendingEntryId = pending[0].id;
    assert.equal(readDisk().items.filter(item => item.text === updatedDesktop).length, 0);
    assert.equal(await quickInput(windowSurface).inputValue(), updatedDesktop);
  });
  await retryEntry.click();
  const afterRetry = await waitSaved(updatedDesktop, '重试把已提交的新记录写入本机');
  assert.equal(afterRetry.id, pendingEntryId);
  assert.equal(afterRetry.schedule.date, today);
  assert.equal(readDisk().items.filter(item => item.text === updatedDesktop).length, 1);
  assert.equal(readDisk().drafts[windowId], undefined);
  pass('草稿写盘失败时退出被拦，草稿和纸笺均可重试，重复提交只写入同一条纸笺');

  const backup = path.join(run, '月历草稿验收备份.json');
  const backupSnapshot = JSON.parse(fs.readFileSync(filename, 'utf8'));
  const backupDraft = dayDraft('备份里的独立月历草稿', 'note', day(3));
  backupSnapshot.data.drafts[windowId] = backupDraft;
  fs.writeFileSync(backup, JSON.stringify(backupSnapshot));
  const originalDraft = '恢复前应进入安全副本';
  await quickInput(windowSurface).fill(originalDraft);
  const selectedBackup = await pickFile('preview_backup', {}, '选择悬笺备份', backup);
  assert.equal(readDisk().drafts[windowId].text, originalDraft);
  const restored = await invoke(bench, 'restore_backup', {
    path: selectedBackup.path, generation: selectedBackup.generation, expectedRevision: selectedBackup.revision,
  });
  assert.equal(restored.applied, true);
  await wait(async () => await quickInput(windowSurface).inputValue() === backupDraft.text, '恢复后载入备份草稿');
  assert.equal(await targetDay(windowSurface), backupDraft.schedule.date);
  assert.ok(fs.readdirSync(path.dirname(filename)).some(name => {
    if (!name.includes('before-restore')) return false;
    const recovery = JSON.parse(fs.readFileSync(path.join(path.dirname(filename), name), 'utf8'));
    return recovery.data.drafts[windowId]?.text === originalDraft;
  }), '恢复前安全副本包含当前快填草稿');
  pass('选中并恢复备份前保存现有快填，恢复后按备份草稿继续，当前草稿留在安全副本');

  const alternativeDirectory = path.join(run, '快填验收备份资料');
  fs.mkdirSync(alternativeDirectory);
  const alternative = path.join(alternativeDirectory, 'edgenote.json');
  const newInline = dayDraft('另一资料库内嵌纸笺草稿', 'note', day(2));
  const newDesktop = dayDraft('另一资料库独立待办草稿', 'task', day(3));
  fs.writeFileSync(alternative, JSON.stringify({
    ...readDisk(), items: [], completionRecords: [], completionTrackingStartedOn: undefined,
    drafts: { [inlineId]: newInline, [windowId]: newDesktop },
  }));
  const preview = await pickFile('preview_library', { rollback: false }, '选择旧库文件', alternative);
  const switched = await invoke(bench, 'switch_library', { token: preview.token });
  assert.equal(switched.applied, true);
  await wait(async () => await quickInput(inline).inputValue() === newInline.text &&
    await quickInput(windowSurface).inputValue() === newDesktop.text, '各入口已加载目标库对应的草稿');
  assert.equal(await targetDay(inline), newInline.schedule.date);
  assert.equal(await targetDay(windowSurface), newDesktop.schedule.date);
  assert.equal(readDisk().drafts[inlineId].text, keepInline);
  await shot(bench, 'daily-calendar-05-switched-library');
  pass('切库加载目标库草稿，旧库原草稿仍在且原日期不会串入新库');
};
