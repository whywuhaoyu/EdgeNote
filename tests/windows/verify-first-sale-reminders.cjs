const assert = require('node:assert/strict');

module.exports = async ({ main, state, invoke, change, wait, shot, pass, restart, getPage, day, sleep }) => {
  const id = 'qa-first-sale-after-exit';
  const afterExit = new Date(Math.ceil((Date.now() + 7000) / 60000) * 60000);
  const date = now => [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
  await change(main, { type: 'saveEntry', id, expectedRevision: null, kind: 'task', text: '退出后补收验收',
    categoryId: null, schedule: { date: date(afterExit), time: afterExit.toTimeString().slice(0, 5), repeat: 'none', remind: true } });
  assert.equal((await state()).reminders.receipts.some(r => r.itemId === id), false);
  main = await restart(async () => {
    assert(Date.now() < +afterExit, '悬笺进程在提醒到期前已正常退出');
    await sleep(+afterExit - Date.now() + 1500);
  });
  let reminders = await getPage('reminders');
  let card = reminders.getByTestId('reminder-' + id);
  await card.waitFor();
  const receipt = async () => (await state()).reminders.receipts.filter(r => r.itemId === id);
  assert.equal((await receipt()).length, 1);
  pass('真实退出期间跨过提醒时刻，启动后补收一条回执');
  await card.getByRole('button', { name: '5 分钟后', exact: true }).click();
  const postponed = await wait(async () => (await receipt()).find(r => r.status === 'snoozed'), '推迟回执写盘');
  main = await restart();
  assert.deepEqual(await receipt(), [postponed]);
  assert(!(await invoke(main, 'get_due_reminders')).some(r => r.item.id === id), '重启未擅自提前推迟提醒');

  const repeatId = 'qa-first-sale-repeat';
  await change(main, { type: 'saveEntry', id: repeatId, expectedRevision: null, kind: 'task', text: '最近一期补收验收',
    categoryId: null, schedule: { date: day(-3), time: '00:00', repeat: 'daily', remind: true } });
  reminders = await getPage('reminders');
  card = reminders.getByTestId('reminder-' + repeatId);
  await card.waitFor();
  const due = (await invoke(main, 'get_due_reminders')).filter(r => r.item.id === repeatId);
  assert.deepEqual(due.map(r => r.occurrenceDate), [day()]);
  await card.getByRole('button', { name: /完成/ }).click();
  const wasCompleted = async () => (await state()).data.items.find(i => i.id === repeatId);
  await wait(async () => (await wasCompleted())?.completedDates.includes(day()), '重复事项仅完成本期');
  assert.deepEqual((await wasCompleted()).completedDates, [day()]);
  assert.equal((await wasCompleted()).done, false);
  pass('错过的常规周期只补最近一期，完成本期不结清整个系列');
  await wait(async () => Date.now() >= postponed.snoozeUntil * 1000, '真实等待推迟的5分钟',
    Math.max(1000, postponed.snoozeUntil * 1000 - Date.now() + 10000));
  reminders = await getPage('reminders');
  card = reminders.getByTestId('reminder-' + id);
  await card.getByText('延后提醒', { exact: true }).waitFor();
  assert.equal((await receipt()).length, 1);
  assert.equal(Date.parse(await card.locator('time').getAttribute('datetime')), postponed.snoozeUntil * 1000);
  await shot(reminders, '重开后收到延后提醒');
  pass('推迟五分钟后实际重新弹窗，延后时刻与重启前回执一致');
};
