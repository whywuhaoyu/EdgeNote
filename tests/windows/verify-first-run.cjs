const assert = require('node:assert/strict');

module.exports = async ({ main, state, wait, shot, pass, restart, day, profile }) => {
  const welcome = () => main.getByRole('heading', { name: '欢迎使用悬笺', exact: true });
  const button = name => main.getByRole('button', { name, exact: true });
  const snapshot = async () => (await state()).workspace.firstRun;
  const openPanel = async () => {
    if (await main.getByTestId('island-feed').isVisible()) return;
    const trigger = (await state()).data.settings.dock === 'float'
      ? main.getByTestId('floating-island-ball') : main.getByTestId('capsule');
    await trigger.click();
    await main.getByTestId('island-feed').waitFor();
  };
  if (profile === 'existing') {
    await openPanel();
    assert.equal(await snapshot(), undefined);
    assert.equal(await welcome().count(), 0);
    assert((await state()).data.items.length > 0);
    pass('既有资料库升级后直接进入原纸笺面板');
    return;
  }

  await welcome().waitFor();
  assert.deepEqual(await snapshot(), { step: 'welcome' });
  await shot(main, '首次使用');
  if (profile === 'write') {
    await button('写第一张纸笺').click();
    const capture = main.getByRole('textbox', { name: '快记内容' });
    await wait(() => capture.evaluate(node => document.activeElement === node), '首次快记直接输入');
    await capture.fill('第一次提醒：整理周报');
    const date = main.getByRole('textbox', { name: '快记截止日期', exact: true });
    const time = main.getByRole('textbox', { name: '快记截止时间', exact: true });
    await date.fill(day(1));
    await date.press('Tab');
    await time.fill('09:35');
    await time.press('Tab');
    await main.getByRole('checkbox', { name: '到时提醒' }).check();
    await shot(main, '首次快记与提醒');
    await button('存入纸笺').click();
    await wait(async () => (await state()).data.items.length === 1, '保存第一张带提醒的纸笺');
    main = await restart();
    const { data } = await state();
    assert.equal(data.items[0].text, '第一次提醒：整理周报');
    assert.equal(data.items[0].kind, 'task');
    assert.equal(data.items[0].schedule.remind, true);
    assert.equal(data.items[0].schedule.time, '09:35');
    assert.equal(await snapshot(), undefined);
    pass('原生快记可直接创建带提醒的第一张待办，重开后保留设定');
    return;
  }
  if (profile === 'ball') {
    await button('试桌面悬笺球').click();
    await main.getByTestId('floating-island-ball').waitFor();
    assert.deepEqual(await snapshot(), { step: 'ball', previousDock: 'top' });
    const initialSize = (await state()).data.settings.floatingIslandSize;
    await main.getByTestId('floating-island-ball').dispatchEvent('wheel', { deltaY: -120 });
    await wait(async () => (await state()).data.settings.floatingIslandSize > initialSize, '可直接缩放实际桌面球');
    await shot(main, '首次桌面球', 'allow');
    main = await restart();
    await main.getByTestId('floating-island-ball').waitFor();
    await openPanel();
    await shot(main, '返回原停靠');
    await button('返回原停靠').click();
    await main.getByTestId('capsule').waitFor();
    assert.equal(await snapshot(), undefined);
    assert.equal((await state()).data.settings.dock, 'top');
    pass('首次体验启动原生悬笺球，支持缩放、重开和一键返回原停靠');
    return;
  }
  await button('跳过').click();
  await wait(async () => await snapshot() === undefined, '跳过写入当前资料库');
  main = await restart();
  await openPanel();
  assert.equal(await welcome().count(), 0);
  assert.equal((await state()).data.items.length, 0);
  pass('跳过在空资料库中也能持久生效，没有写入示例纸笺');
};
