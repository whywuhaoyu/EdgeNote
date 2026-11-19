const assert = require('node:assert/strict');

module.exports = async function verifyRules({ main, bench, invoke, state, wait, shot, pass, getPage, day }) {
  const today = day(0), tomorrow = day(1), id = 'calendar-review', name = '组内技术对齐与接口初审';
  const subject = () => state().then(snapshot => snapshot.data.items.find(entry => entry.id === id));
  const apply = async operation => {
    const result = await invoke(main, 'apply_operation', { generation: (await state()).generation, operation });
    assert.equal(result.applied, true, result.error);
  };
  await apply({ type: 'saveEntry', id, expectedRevision: null, kind: 'task',
    text: name + '\n核对桌面窗口的显示与后台提醒记录。', categoryId: null,
    schedule: { date: today, time: '14:00', repeat: 'weekly', remind: false } });
  await invoke(main, 'open_calendar', { showPreferences: true });
  const calendar = await getPage('calendar');
  const opacity = calendar.getByTestId('calendar-opacity');
  const calendarSurface = calendar.getByTestId('calendar-app');
  const opacitySaved = async value => {
    const snapshot = await state();
    return snapshot.calendarPreferences.opacity === value && snapshot.savedRevision === snapshot.revision &&
      await calendarSurface.evaluate(node => getComputedStyle(node).opacity) === String(value);
  };
  await opacity.waitFor();
  await wait(() => opacity.isEnabled(), '月历偏好设置已载入');
  assert.equal(await calendar.locator('html').evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)');
  await opacity.press('Home');
  await wait(() => opacitySaved(0.35), '月历不透明度立即反映并保存');
  await shot(calendar, '10-calendar-opacity');
  await calendar.keyboard.press('Escape');
  await opacity.waitFor({ state: 'hidden' });
  await calendar.getByTestId('calendar-today').click();
  await calendar.getByTestId('calendar-close').click();
  await invoke(main, 'open_calendar', { showPreferences: true });
  await opacity.waitFor();
  assert.equal(await opacity.inputValue(), '35');
  await opacity.press('End');
  await wait(() => opacitySaved(1), '月历还原全不透明');
  await calendar.keyboard.press('Escape');
  await opacity.waitFor({ state: 'hidden' });
  pass('月历透明度入口、窗口透明背景、滑杆持久化、半透明交互及重新打开均可用');
  await calendar.getByTestId('calendar-today').click();
  const search = calendar.getByRole('searchbox', { name: '搜索日历事项' });
  const open = () => calendar.getByTestId('agenda-entry-' + id + '-' + today).click();
  await search.fill(name);
  const card = calendar.locator('.agenda-card').filter({ has: calendar.getByTestId('agenda-entry-' + id + '-' + today) });
  await card.getByRole('button', { name: '设为高优先级' }).click();
  await wait(async () => (await subject()).priority, '月历设置高优先级');
  await calendar.getByRole('button', { name: '纯干支节气' }).click();
  await wait(async () => (await state()).calendarPreferences.ganZhi, '干支视图持久化');
  assert.match(await calendar.getByTestId('calendar-day-' + today).locator('.day-number').innerText(), /^[甲乙丙丁戊己庚辛壬癸][子丑寅卯辰巳午未申酉戌亥]$/);
  await shot(calendar, '10-calendar-ganzhi');
  await calendar.getByRole('button', { name: '公历·农历并列' }).click();
  await wait(async () => !(await state()).calendarPreferences.ganZhi, '切回双历');
  await calendar.getByRole('button', { name: '插入模板纸笺' }).click();
  await calendar.getByRole('button', { name: '会议纪要', exact: true }).click();
  const input = calendar.getByTestId('calendar-quick-entry');
  assert.match(await input.inputValue(), /讨论事项/);
  await input.fill('会议纪要\n讨论事项：纸笺与月历交互\n跟进人：设计组');
  await input.press('Control+Enter');
  await wait(async () => (await state()).data.items.some(entry => entry.kind === 'note' && entry.text.includes('跟进人：设计组') && entry.schedule?.date === today), '模板纸笺入库');
  await shot(calendar, '10-calendar');
  pass('月历设置实际事项优先级，干支日可切换并持久保存，会议模板可编辑并存入选中日期');

  await search.fill(name);
  await open();
  const dialog = bench.getByRole('dialog', { name: '设置提醒与周期规则' });
  const time = dialog.getByLabel('时间', { exact: true });
  await time.fill('16:15');
  await wait(async () => (await state()).data.drafts?.main?.occurrenceEdit?.time === '16:15', '单次草稿持久化');
  await bench.reload();
  await dialog.waitFor();
  assert.equal(await time.inputValue(), '16:15');
  await dialog.locator('.editor-scroll').evaluate(element => { element.scrollTop = 0; });
  await shot(bench, '11-repeat-single');
  await card.getByRole('button', { name: '顺延本次 1 小时' }).click();
  await wait(async () => (await subject()).overrides[today]?.time === '15:00', '月历另一窗口只顺延一期');
  await dialog.getByRole('button', { name: '保留我的调整' }).waitFor();
  assert.equal(await dialog.getByRole('button', { name: '确认应用' }).isDisabled(), true);
  assert.equal(await time.inputValue(), '16:15');
  await shot(bench, '11-repeat-conflict');
  await dialog.getByRole('button', { name: '保留我的调整' }).click();
  await dialog.getByRole('button', { name: '确认应用' }).click();
  await wait(async () => (await subject()).overrides[today]?.time === '16:15', '明确解决单次冲突');
  await dialog.waitFor({ state: 'hidden' });
  pass('工作台重载找回单次排期草稿，月历改同一期会提示冲突并保留输入，显式选择后可写入');

  await open();
  await dialog.getByRole('button', { name: /修改整个重复系列/ }).click();
  await dialog.getByRole('button', { name: '每周', exact: true }).click();
  const weekdays = dialog.getByRole('group', { name: '重复星期' });
  const extra = weekdays.locator('button[aria-pressed=false]').first();
  await extra.click();
  await dialog.getByRole('spinbutton', { name: '重复间隔' }).fill('2');
  await dialog.getByRole('checkbox', { name: '遇休息日自动顺延' }).check();
  await dialog.getByLabel('生效日期', { exact: true }).fill(tomorrow);
  await dialog.locator('.editor-scroll').evaluate(element => { element.scrollTop = 0; });
  const layout = await dialog.evaluate(node => {
    const label = node.querySelector('.rule-trigger > span');
    const range = document.createRange();
    range.selectNodeContents(label);
    return { width: node.getBoundingClientRect().width, lines: range.getClientRects().length,
      fits: node.scrollWidth <= node.clientWidth && node.querySelector('.editor-scroll').scrollWidth <= node.querySelector('.editor-scroll').clientWidth };
  });
  assert.equal(layout.width, 486);
  assert.equal(layout.lines, 1);
  assert.ok(layout.fits, '周期设置窗口不能溢出');
  await shot(bench, '11-repeat');
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await wait(async () => (await subject()).seriesFrom === tomorrow, '新系列指定次日生效');
  const updated = await subject();
  assert.equal(updated.schedule.repeat, 'weekly');
  assert.equal(updated.schedule.interval, 2);
  assert.equal(updated.schedule.weekdays.length, 2);
  assert.equal(updated.schedule.shiftHolidays, true);
  assert.ok(updated.previousSchedules.some(period => period.from === today && period.until === tomorrow && period.schedule.repeat === 'weekly' && (period.schedule.interval ?? 1) === 1));
  assert.equal(updated.overrides[today].time, '16:15');
  pass('系列按生效日期分段，隔两周与星期多选、遇休息日顺延均保存，单次覆盖仍然存在');
  await calendar.getByTestId('calendar-close').click();
};
