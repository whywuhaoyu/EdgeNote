const assert = require('node:assert/strict');

async function checkReminderLayout(card, target) {
  await card.waitFor();
  const time = card.locator('time');
  assert.equal(await time.count(), 1, '每一期只显示一个触发时刻');
  assert.equal(Date.parse(await time.getAttribute('datetime')), target);
  assert.equal(await time.textContent(), new Date(target).toTimeString().slice(0, 5));
  const display = await card.evaluate(element => {
    const time = element.querySelector('time');
    const day = element.querySelector('.reminder-day');
    const numericStyle = getComputedStyle(time);
    const scrollArea = element.closest('.reminder-list');
    const actions = element.querySelector('.reminder-card-actions');
    return {
      font: numericStyle.fontFamily,
      numerals: numericStyle.fontVariantNumeric,
      prefix: getComputedStyle(time, '::before').content,
      timeRight: time.getBoundingClientRect().right,
      dayLeft: day.getBoundingClientRect().left,
      width: scrollArea.clientWidth,
      scrollWidth: scrollArea.scrollWidth,
      actionCount: actions.querySelectorAll('button').length,
      actionWidth: actions.getBoundingClientRect().width,
      quickWidth: actions.querySelector('.reminder-quick-actions').getBoundingClientRect().width,
      secondaryRight: actions.querySelector('.reminder-other-actions').getBoundingClientRect().right,
      actionRight: actions.getBoundingClientRect().right,
    };
  });
  assert.match(display.font, /^"JetBrains Mono"/);
  assert.match(display.numerals, /tabular-nums/);
  assert.equal(display.prefix, 'none');
  assert.ok(display.timeRight < display.dayLeft, '时间和日期不会重叠');
  assert.equal(display.scrollWidth, display.width, '提醒在原生窗口内不出现水平滚动');
  assert.equal(display.actionCount, 5);
  assert.ok(Math.abs(display.actionWidth - display.quickWidth) < 1, '前三项操作横向铺满内容区');
  assert.ok(Math.abs(display.actionRight - display.secondaryRight) < 1, '次要操作组右对齐');
}

async function checkArrival({ reminders, card, invoke, shot, pass }) {
  await card.getByText('到期提醒', { exact: true }).waitFor();
  const pending = (await invoke(reminders, 'get_due_reminders')).find(item => item.item.id === 'pending');
  assert.ok(pending, '存在可核对的原生调度回执');
  await checkReminderLayout(card, Date.parse(pending.occurrence));
  assert.equal(await card.locator('time').textContent(), '00:00', '午夜显示标准的 24 小时制时间');
  assert.match(await card.locator('.reminder-day').textContent(), /^\d{1,2}月\d{1,2}日 · 周[一二三四五六日]$/);

  await reminders.emulateMedia({ reducedMotion: 'reduce' });
  try {
    assert.equal(await card.locator('.reminder-signal').evaluate(element => getComputedStyle(element, '::after').animationName), 'none');
  } finally {
    await reminders.emulateMedia({ reducedMotion: null });
  }
  await reminders.evaluate(() => document.fonts.ready.then(() => null));
  await shot(reminders, 'reminder-arrival');
  pass('到期弹窗显示等宽 00:00 与中文日期，首条五项操作完整；系统减少动效时关闭提示光环');
}

async function checkDelayed({ card, target, pass }) {
  await card.getByText('延后提醒', { exact: true }).waitFor();
  await checkReminderLayout(card, target);
  pass('延后再提醒标题标识和显示时刻与原生回执一致');
}

async function checkLongContent({ main, reminders, card, state, change, shot, pass }) {
  const app = reminders.getByTestId('reminder-app');
  const snapshot = await state();
  const settings = snapshot.data.settings;
  const before = snapshot.data.items.find(item => item.id === 'pending');
  const title = '核对长期归档交付清单、纸笺演示稿与跨团队反馈，并确认本次评审的变更范围与后续执行安排';
  const body = Array.from({ length: 9 }, (_, index) => `第 ${index + 1} 项：逐条核对交付清单。`).join('\n');
  const edit = (entry, text, priority) => change(main, {
    type: 'saveEntry', id: entry.id, expectedRevision: entry.revision,
    kind: entry.kind, categoryId: entry.categoryId, schedule: entry.schedule, priority, text,
  });
  try {
    await change(main, {type: 'setSettings', settings: {...settings, islandTheme: 'blueprint'}});
    const after = await edit(before, title + '\n' + body, 'urgent');
    const heading = card.getByRole('heading', { name: title, exact: true });
    await heading.waitFor();
    assert.equal(await app.getAttribute('data-tone'), 'dark');
    await card.getByText('紧急', { exact: true }).waitFor();
    await checkReminderLayout(card, Date.parse(await card.locator('time').getAttribute('datetime')));
    assert.ok(await heading.evaluate(element => element.offsetHeight > parseFloat(getComputedStyle(element).lineHeight)), '长标题自然换行');
    assert.ok(await card.locator('.reminder-body').evaluate(element => element.scrollHeight > element.clientHeight), '长正文可独立滚动');
    await card.getByRole('button', { name: '知道了', exact: true }).scrollIntoViewIfNeeded();
    await shot(reminders, 'reminder-dark-long-title');
    const changed = after.data.items.find(item => item.id === before.id);
    await edit(changed, before.text, before.priorityLevel ?? 'normal');
    await card.getByRole('heading', { name: before.text.split('\n')[0], exact: true }).waitFor();
  } finally {
    await change(main, {type: 'setSettings', settings});
  }
  pass('深色主题的紧急提醒长标题正常换行，长正文可滚动，操作区完整');
}

async function checkRescheduled({ main, getPage, invoke, state, change, wait, windowFor, shot, pass }) {
  const id = 'qa-rescheduled-reminder';
  const localDate = value => [
    value.getFullYear(), String(value.getMonth() + 1).padStart(2, '0'), String(value.getDate()).padStart(2, '0'),
  ].join('-');
  const today = localDate(new Date());
  if (windowFor('悬笺 · 纸笺中心')) await invoke(await getPage('workbench'), 'close_aux_window');
  for (const reminder of await invoke(main, 'get_due_reminders')) {
    await change(main, { type: 'reminderAction', key: reminder.key, action: 'dismiss' });
  }
  await change(main, {
    type: 'saveEntry', id, expectedRevision: null, kind: 'task', text: '复查已确认的本期提醒', categoryId: null,
    schedule: { date: today, time: '00:00', repeat: 'weekly', remind: true },
  });
  const reminders = await getPage('reminders');
  const card = reminders.getByTestId('reminder-' + id);
  await card.getByRole('button', { name: '知道了', exact: true }).click();
  const receipt = async () => (await state()).reminders.receipts.find(record => record.itemId === id);
  await wait(async () => (await receipt())?.status === 'dismissed', '确认原提醒');
  await wait(() => !windowFor('悬笺 · 提醒'), '隐藏已确认的原提醒');

  await invoke(main, 'open_workbench', { section: 'calendar', date: today });
  const bench = await getPage('workbench');
  const row = bench.locator('.agenda-card').filter({ has: bench.getByTestId('agenda-entry-' + id + '-' + today) });
  await row.getByRole('button', { name: '规则调整', exact: true }).click();
  const dialog = bench.getByRole('dialog', { name: '设置提醒与周期规则' });
  await dialog.waitFor();
  // 预留至少二十秒完成真实窗口操作，全程使用系统当前时间。
  const target = new Date(Math.ceil((Date.now() + 20000) / 60000) * 60000);
  const time = target.toTimeString().slice(0, 5);
  await dialog.getByLabel('日期', { exact: true }).fill(localDate(target));
  await dialog.getByLabel('时间', { exact: true }).fill(time);
  await dialog.getByRole('button', { name: '确认应用', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  await wait(async () => {
    const value = await receipt();
    return value?.status === 'cancelled' && Date.parse(value.occurrence) === +target;
  }, '改期与提醒回执一并保存');
  assert(!(await invoke(main, 'get_due_reminders')).some(value => value.item.id === id), '新时刻前不会提前弹出');
  await invoke(bench, 'close_aux_window');
  await wait(async () => (await invoke(main, 'get_due_reminders')).some(value => value.item.id === id),
    '本期改期后再次到点', Math.max(15000, +target - Date.now() + 15000));
  await wait(async () => windowFor('悬笺 · 提醒') && await card.isVisible(), '实际原生提醒窗再次可见');
  assert.equal(Date.parse(await card.locator('time').getAttribute('datetime')), +target);
  assert.equal(await card.locator('time').textContent(), time);
  assert.equal((await receipt()).occurrenceDate, today);
  assert.equal((await state()).reminders.receipts.filter(record => record.itemId === id).length, 1);
  await shot(reminders, 'reminder-rescheduled');
  await card.getByRole('button', { name: '知道了', exact: true }).click();
  await wait(async () => (await receipt())?.status === 'dismissed', '确认新的提醒时刻');
  pass('原生提醒点知道了后在月历仅改本期，真实等待新时刻再次弹窗，同一期只有一条回执');
}

module.exports = { checkArrival, checkDelayed, checkLongContent, checkRescheduled };
