const assert = require('node:assert/strict');

module.exports = async function verifyBallEmptyDay({ main, bench, state, change, wait, shot, pass, restart, day, windowFor, probe, getPage }) {
  const ball = () => main.getByTestId('floating-island-ball');
  const face = () => ball().locator('.island-ball-face');
  const settings = async patch => change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, ...patch } });
  const write = (id, text, offset, time, repeat = 'none', kind = 'task') => change(main, {
    type: 'saveEntry', id, expectedRevision: null, text, kind, categoryId: 'work',
    schedule: { date: day(offset), time, repeat, remind: false },
  });
  const next = title => wait(async () => {
    const readout = face().locator('.island-ball-upcoming');
    return await readout.isVisible() && (await readout.innerText()).includes(title);
  }, '球上显示下一项 ' + title);
  const idle = async () => {
    await ball().locator('.island-ball-face[data-empty]').waitFor({ state: 'attached' });
    assert.doesNotMatch(await face().innerText(), /\d/);
    assert.doesNotMatch(await ball().getAttribute('aria-label'), /[零0]\s*[项件]/);
  };
  const menu = () => main.getByRole('menu', { name: '悬笺球快捷操作' });
  const complete = () => menu().getByRole('menuitem', { name: '完成首项' });

  assert.equal((await state()).data.items.length, 0);
  assert.equal((await state()).data.settings.floatingBallEmptyMode ?? 'next', 'next');
  await settings({ dock: 'float', islandContent: 'today', islandCompactContent: 'detail', floatingIslandDisplay: 'smart',
    floatingIslandSize: 56, islandExpandTrigger: 'click', reducedMotion: false });
  await ball().waitFor();
  await shot(main, 'ball-no-schedule');
  await idle();
  await ball().click({ button: 'right' });
  assert.equal(await complete().isEnabled(), false);
  await main.keyboard.press('Escape');
  pass('空资料库的真实桌面球显示空闲图标，数字零和可误点的完成动作均未出现');

  await bench.getByRole('tab', { name: '外观', exact: true }).click();
  await bench.locator('.island-surface-picker').getByRole('button', { name: '悬笺球', exact: true }).click();
  const preview = bench.getByRole('region', { name: '悬笺球预览', exact: true });
  const example = preview.getByRole('img');
  const preference = bench.getByRole('group', { name: /^今天没有待办时/ });
  const pick = name => preference.getByText(name, { exact: true }).click();
  await preview.getByRole('button', { name: '今日无待办', exact: true }).click();
  const selectContent = async (label, value) => {
    await bench.getByRole('group', { name: /^球面内容/ }).getByText(label, { exact: true }).click();
    await wait(async () => (await state()).data.settings.floatingIslandDisplay === value, '保存球面内容 ' + label);
    for (const frame of [ball(), example]) {
      await frame.locator(`.island-ball-surface[data-display="${value}"]`).waitFor();
    }
  };
  const countIs = async expected => {
    await wait(async () => (await face().innerText()).replace(/\s/g, '') === expected + '待办',
      '数量球显示 ' + expected + ' 件未完成待办');
  };
  await write('mode-note', '周末读书', 2, '08:00', 'none', 'note');
  await next('周末读书');
  await selectContent('待办数量', 'count');
  await shot(main, 'ball-count-with-only-future-note');
  assert.doesNotMatch(await face().innerText(), /周末读书|08:00|待办|\d/);
  await idle();
  await write('mode-task', '明天核价', 1, '11:10');
  await countIs(1);
  assert.equal(await preference.getByRole('radio', { name: '显示下一件' }).isDisabled(), true);
  assert.doesNotMatch([await ball().getAttribute('aria-label'), await ball().getAttribute('title')].join(' '), /明天核价|周末读书|11:10/);
  assert.match((await example.innerText()).trim(), /^[1-9]\d*\s*待办$/);
  assert.doesNotMatch([await example.getAttribute('aria-label'), await example.getAttribute('title')].join(' '), /10:00|核对评审记录/);
  await shot(main, 'ball-content-count');
  await shot(bench, 'ball-content-count-preview');
  await change(main, { type: 'saveCategory', id: 'outside', name: '其他安排' });
  await change(main, { type: 'saveEntry', id: 'outside-task', text: '每日取件', kind: 'task', expectedRevision: null,
    categoryId: 'outside', schedule: { date: day(0), time: '09:00', repeat: 'daily', remind: false } });
  await countIs(2);
  await settings({ islandContent: 'category', islandCategoryId: 'outside' });
  await countIs(2);
  await change(main, { type: 'setDone', id: 'outside-task', date: day(0), done: true });
  const series = (await state()).data.items.find(item => item.id === 'outside-task');
  assert.ok(series.completedDates.includes(day(0)) && !series.completedDates.includes(day(1)));
  await shot(main, 'ball-count-after-recurring-completion');
  await countIs(2);
  await change(main, { type: 'setArchived', id: 'outside-task', archived: true });
  await countIs(1);
  await settings({ islandContent: 'today', islandCategoryId: null });
  pass('数量取全库未完成待办，切换分类时总数稳定，重复待办按事项计一次，归档后立即扣除');
  await selectContent('智能摘要', 'smart');
  await next('明天核价');
  assert.match(await face().innerText(), /明天\s*11:10/);
  assert.match(await example.innerText(), /明天\s*10:00/);
  await pick('显示空闲球面');
  await idle();
  await selectContent('待办数量', 'count');
  await countIs(1);
  assert.match((await example.innerText()).trim(), /^[1-9]\d*\s*待办$/);
  await selectContent('智能摘要', 'smart');
  await idle();
  await pick('显示下一件');
  await next('明天核价');
  await selectContent('当前纸笺', 'title');
  for (const frame of [ball(), example]) {
    assert.ok((await frame.innerText()).trim());
    assert.doesNotMatch(await frame.innerText(), /\d{1,2}:\d{2}/);
  }
  assert.match(await face().innerText(), /明天核价/);
  assert.match(await example.innerText(), /核对评审记录/);
  await shot(main, 'ball-content-title');
  await settings({ islandCompactContent: 'summary' });
  await wait(async () => ![await ball().innerText(), await ball().getAttribute('title'), await ball().getAttribute('aria-label')].join(' ').includes('明天核价'),
    '仅显示概况时标题、悬停提示及辅助名称同步隐藏内容');
  await wait(async () => ![await example.innerText(), await example.getAttribute('title'), await example.getAttribute('aria-label')].join(' ').includes('核对评审记录'),
    '仅显示概况时预览也隐藏标题');
  await selectContent('智能摘要', 'smart');
  await settings({ islandCompactContent: 'detail' });
  await change(main, { type: 'setDone', id: 'mode-note', done: true });
  await change(main, { type: 'setDone', id: 'mode-task', done: true });
  await idle();
  pass('从设置切换三种球面内容，真实桌面球与空日预览分别呈现下一件、标题或计数；全库只有普通纸笺时计数球空闲');

  for (const [id, kind, text] of [['reference-note', 'note', '参考资料'], ['unscheduled-task', 'task', '核对库存']]) {
    await change(main, { type: 'saveEntry', id, text, kind, expectedRevision: null, categoryId: 'work', schedule: null });
    if (kind === 'note') await idle();
  }
  await next('核对库存');
  assert.match(await ball().getAttribute('aria-label'), /未排期/);
  await write('next-review', '校对样张', 1, '10:00', 'none', 'note');
  await write('next-evening', '归档样张', 1, '18:00');
  await write('next-skipped', '取消的会议', 1, '08:00');
  await change(main, { type: 'setOccurrence', id: 'next-skipped', date: day(1),
    override: { date: day(1), time: '08:00', skipped: true } });
  await write('next-archived', '已归档的会议', 1, '06:00');
  await change(main, { type: 'setArchived', id: 'next-archived', archived: true });
  await write('next-trashed', '废纸篓内的会议', 1, '07:00');
  await change(main, { type: 'setTrashed', id: 'next-trashed', trashed: true });
  await next('校对样张');
  assert.match(await ball().getAttribute('aria-label'), /明天/);
  assert.match(await ball().getAttribute('aria-label'), /10:00/);
  await shot(main, 'ball-tomorrow');
  await settings({ islandCompactContent: 'summary' });
  await next('下一项');
  assert.doesNotMatch(await ball().getAttribute('aria-label'), /校对样张/);
  assert.doesNotMatch((await ball().getAttribute('title')) ?? '', /校对样张/);
  await settings({ floatingIslandDisplay: 'smart', islandCompactContent: 'detail' });
  pass('按实际日程先后选择明天第一张纸笺，排除取消、归档和废纸篓；概况模式隐藏标题');

  await change(main, { type: 'saveCategory', id: 'home', name: '家中安排' });
  await change(main, { type: 'saveEntry', id: 'home-next', text: '取回钥匙', kind: 'task', expectedRevision: null,
    categoryId: 'home', schedule: { date: day(1), time: '07:30', repeat: 'none', remind: false } });
  await next('取回钥匙');
  await settings({ islandContent: 'category', islandCategoryId: 'work' });
  await next('校对样张');
  await settings({ islandCategoryId: 'home' });
  await next('取回钥匙');
  await change(main, { type: 'setDone', id: 'home-next', done: true });
  await idle();
  await settings({ islandContent: 'today', islandCategoryId: null });
  await next('校对样张');
  pass('指定分类时只显示该分类的下一件；该分类全部完成后不借用其他分类的纸笺');

  await write('next-series', '交印确认', 0, '09:00', 'daily');
  await wait(async () => (await ball().getAttribute('aria-label')).includes('交印确认') &&
    !(await ball().locator('.island-ball-upcoming').count()), '今日未完成排期优先显示');
  await change(main, { type: 'setDone', id: 'next-series', date: day(0), done: true });
  await change(main, { type: 'setOccurrence', id: 'next-series', date: day(1),
    override: { date: day(3), time: '09:00', skipped: false } });
  await next('校对样张');
  await change(main, { type: 'setOccurrence', id: 'next-series', date: day(3),
    override: { date: day(1), time: '08:30', skipped: false } });
  await next('交印确认');
  await ball().click({ button: 'right' });
  await complete().click();
  await wait(async () => (await state()).data.items.find(item => item.id === 'next-series').completedDates.includes(day(3)), '完成的是调早的原始期次');
  await next('校对样张');
  assert.equal((await state()).data.items.find(item => item.id === 'next-review').done, false);
  pass('今日一期完成后仍可找到未来重复期次；右键完成调期后的这一期，随后自动显示下一件');

  await write('next-all-day', '全天培训', 1, null);
  await next('全天培训');
  assert.match(await ball().getAttribute('aria-label'), /全天/);
  await change(main, { type: 'setDone', id: 'next-all-day', done: true });
  await next('校对样张');
  pass('有日期的纸笺优先于未排期待办，全天纸笺标明全天，同日定时安排按先后排列');

  await pick('显示空闲球面');
  await idle();
  assert.equal((await state()).data.settings.floatingBallEmptyMode, 'idle');
  await preview.locator('.island-ball-face[data-empty]').waitFor({ state: 'attached' });
  await pick('显示下一件');
  await next('校对样张');
  await preview.locator('.island-ball-upcoming').waitFor({ state: 'visible' });
  await shot(bench, 'ball-empty-day-preferences');
  const settingsFrame = windowFor('悬笺 · 纸笺中心');
  const originalFont = (await state()).data.settings.uiFontScale;
  try {
    probe('resize', settingsFrame.hwnd, Math.round(700 * settingsFrame.dpi / 96), Math.round(520 * settingsFrame.dpi / 96));
    await settings({ uiFontScale: 120 });
    await wait(() => bench.evaluate(() => Math.abs(innerWidth - 700) <= 2 &&
      getComputedStyle(document.documentElement).getPropertyValue('--ui-font-scale').trim() === '1.2'), '设置窄窗与放大字号');
    await preference.scrollIntoViewIfNeeded();
    for (const name of ['显示下一件', '显示空闲球面']) {
      const option = preference.getByText(name, { exact: true });
      await option.click({ trial: true });
      const rect = await option.boundingBox();
      assert.ok(rect && rect.x >= 0 && rect.x + rect.width <= 700 && rect.y >= 0 && rect.y + rect.height <= 520);
    }
    await shot(bench, 'ball-empty-day-preferences-narrow');
    pass('700×520 窗口和 120% 字号下，两项设置可见并且可以点击');
  } finally {
    await settings({ uiFontScale: originalFont });
    probe('resize', settingsFrame.hwnd, settingsFrame.width, settingsFrame.height);
  }
  await pick('显示空闲球面');
  await idle();
  main = await restart();
  await idle();
  assert.equal((await state()).data.settings.floatingBallEmptyMode, 'idle');
  await settings({ floatingBallEmptyMode: 'next' });
  await next('校对样张');
  pass('两种空日设置经实际外观页、预览与桌面球同步生效，正常退出重启后沿用所选方式');

  const glaze = () => ball().locator('.ball-glaze-rim');
  const glazeMotion = () => glaze().evaluate(node => getComputedStyle(node, '::before').animationName);
  for (const [shape, size] of [['circle', 48], ['rounded', 56], ['capsule', 72], ['capsule', 96], ['circle', 96]]) {
    await settings({ floatingIslandShape: shape, floatingIslandSize: size });
    await next('校对样张');
    await wait(() => ball().getAttribute('data-shape').then(value => value === shape), '形态更新为 ' + shape);
    assert.equal(await glazeMotion(), 'ball-glaze-turn');
    await shot(main, 'ball-upcoming-' + shape + '-' + size);
  }
  const previousTheme = (await state()).data.settings.islandTheme;
  await settings({ islandTheme: 'pineNight' });
  await main.locator('.island[data-tone=dark] .ball-glaze-rim').waitFor();
  assert.equal(await glazeMotion(), 'ball-glaze-turn');
  await shot(main, 'ball-upcoming-circle-96-dark');
  await settings({ islandTheme: previousTheme });
  await settings({ floatingIslandShape: 'circle', floatingIslandSize: 56 });
  await wait(() => ball().getAttribute('data-shape').then(value => value === 'circle'), '恢复演示圆球');
  await main.mouse.move(-4, -4);
  await ball().hover();
  const rim = () => ball().locator('.ball-interaction-rim');
  const interaction = name => ball().locator(`.ball-interaction-rim[data-state="${name}"]`).waitFor();
  const stroke = () => rim().locator('rect').evaluate(rect => {
    const css = getComputedStyle(rect);
    return { animation: css.animationName, edge: css.strokeWidth, dash: css.strokeDasharray, scale: css.vectorEffect };
  });
  await main.emulateMedia({ reducedMotion: 'no-preference', forcedColors: 'none' });
  await interaction('hover');
  const hover = await stroke();
  assert.equal(hover.animation, 'ball-edge-arrive');
  assert.equal(hover.scale, 'non-scaling-stroke');
  const titleBox = () => face().locator('.island-ball-upcoming').boundingBox();
  const stillTitle = await titleBox();
  assert.ok(stillTitle && stillTitle.width > 0);
  await shot(main, 'ball-hover-arcs');
  const before = windowFor('悬笺 EdgeNote');
  const stored = (await state()).workspace.floatingIslandPosition;
  await main.mouse.down();
  try {
    await interaction('pressed');
    const pressed = await stroke();
    assert.equal(pressed.animation, 'ball-edge-press');
    assert.notEqual(hover.edge, pressed.edge);
    assert.deepEqual(await titleBox(), stillTitle, '按下时标题保持原尺寸与位置');
    await shot(main, 'ball-pressed-arcs');
    const bounds = await ball().boundingBox();
    await main.mouse.move(bounds.x + 12, bounds.y + 12);
    await interaction('dragging');
    const grip = await stroke();
    assert.notEqual(grip.dash, pressed.dash);
    assert.notEqual(grip.edge, pressed.edge);
    assert.deepEqual(await titleBox(), stillTitle, '拖动刻线时标题在球内保持稳定');
    await wait(() => {
      const frame = windowFor('悬笺 EdgeNote');
      return frame && (frame.left !== before.left || frame.top !== before.top);
    }, '拖动中的真实窗口位置已改变');
    await main.keyboard.press('Escape');
    await wait(() => {
      const after = windowFor('悬笺 EdgeNote');
      return after.left === before.left && after.top === before.top;
    }, 'Esc 取消拖动恢复窗口位置');
  } finally { await main.mouse.up(); }
  await ball().waitFor();
  assert.equal(await main.getByTestId('app').getAttribute('data-mode'), 'compact');
  assert.deepEqual((await state()).workspace.floatingIslandPosition, stored);
  pass('悬停、按下和拖动分别呈现弧线、收紧和刻线；Esc 将已移动的原生窗口还原且不会误开面板');

  await ball().evaluate(button => {
    const observer = new MutationObserver(() => {
      const edge = button.querySelector('.ball-interaction-rim[data-state="settled"]');
      if (!edge) return;
      window.qaDropAnimation = getComputedStyle(edge).animationName;
      observer.disconnect();
    });
    observer.observe(button, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-state'] });
  });
  await ball().hover();
  await main.mouse.down();
  try {
    const bounds = await ball().boundingBox();
    await main.mouse.move(bounds.x + 12, bounds.y + 12);
    await interaction('dragging');
  } finally { await main.mouse.up(); }
  await wait(() => main.evaluate(() => window.qaDropAnimation === 'ball-edge-settle'), '落位后播放一次收束');
  const position = (await state()).workspace.floatingIslandPosition;
  assert.ok(position);
  assert.notDeepEqual(position, stored);
  await ball().locator('.ball-interaction-rim[data-state="settled"]').waitFor({ state: 'detached' });
  assert.equal(await main.getByTestId('app').getAttribute('data-mode'), 'compact');
  pass('正常拖放后实际写入落点，显示一次收束并自动结束');

  await settings({ reducedMotion: true });
  await wait(() => ball().getAttribute('data-motion-enabled').then(value => value === null), '减少动效生效');
  assert.equal(await glazeMotion(), 'none');
  await ball().hover();
  await interaction('hover');
  assert.equal((await stroke()).animation, 'none');
  assert.ok(parseFloat((await stroke()).edge) > 0);
  await settings({ reducedMotion: false });
  await main.emulateMedia({ reducedMotion: 'reduce' });
  await wait(() => ball().getAttribute('data-motion-enabled').then(value => value === null), '系统减少动效优先');
  assert.equal((await stroke()).animation, 'none');
  await main.emulateMedia({ forcedColors: 'active', reducedMotion: 'no-preference' });
  assert.equal(await glaze().evaluate(node => getComputedStyle(node).display), 'none');
  assert.equal((await stroke()).animation, 'none');
  assert.notEqual(await rim().locator('rect').evaluate(rect => getComputedStyle(rect).stroke), 'none');
  pass('应用和系统减少动效均保留静态边缘，强对比模式采用静态系统描线');

  await main.emulateMedia({ forcedColors: 'none', reducedMotion: 'no-preference' });
  const plugin = require('../../docs/ball-design/examples/quiet-jade.json');
  await ball().click({ button: 'right' });
  await menu().getByRole('menuitem', { name: '偏好设置' }).click();
  const reopenedBench = await getPage('workbench');
  await change(reopenedBench, { type: 'applyBallDesign', design: plugin });
  await main.mouse.move(-4, -4);
  await ball().hover();
  await ball().locator('svg[data-ball-scenario="hover"]').waitFor();
  assert.equal(await glaze().count(), 0);
  assert.equal(await rim().count(), 0);
  await main.mouse.down();
  try {
    await ball().locator('svg[data-ball-scenario="pressed"]').waitFor();
    assert.equal(await rim().count(), 0);
    await main.keyboard.press('Escape');
  } finally { await main.mouse.up(); }
  await ball().waitFor();
  pass('含悬停、按下绘图的 JSON 插件仍使用自定义情景，不叠加内置描线');

  await change(main, { type: 'saveEntry', id: 'night-handover', text: '午夜交接', kind: 'task', expectedRevision: null,
    categoryId: 'outside', schedule: { date: day(1), time: '00:02', repeat: 'none', remind: false } });
  await settings({ islandContent: 'category', islandCategoryId: 'outside', floatingIslandDisplay: 'count', floatingBallEmptyMode: 'next' });
  await ball().locator('.island-ball-surface[data-display=count]').waitFor();
  const beforeMidnight = (await face().innerText()).replace(/\s/g, '');
  assert.match(beforeMidnight, /^[1-9]\d*待办$/);
  const justBeforeMidnight = new Date();
  justBeforeMidnight.setHours(23, 58, 0, 0);
  await main.clock.setFixedTime(justBeforeMidnight);
  await main.reload();
  await ball().locator('.island-ball-surface[data-display=count]').waitFor();
  assert.equal((await face().innerText()).replace(/\s/g, ''), beforeMidnight);
  assert.doesNotMatch(await ball().getAttribute('aria-label'), /04:00|午夜交接|距截止/);
  await settings({ floatingIslandDisplay: 'smart' });
  await ball().locator('.island-ball-surface[data-activity=deadline]').waitFor();
  assert.equal(await face().locator('.island-ball-value').textContent(), '04:00');
  assert.match(await ball().getAttribute('aria-label'), /距截止还有 04:00/);
  await settings({ floatingIslandDisplay: 'count' });
  await ball().locator('.island-ball-surface[data-display=count]').waitFor();
  await ball().hover();
  assert.equal((await face().innerText()).replace(/\s/g, ''), beforeMidnight);
  assert.doesNotMatch(await ball().getAttribute('aria-label'), /04:00|午夜交接|距截止/);
  await shot(main, 'ball-content-count-near-midnight');
  pass('仅在隔离 WebView 固定到 23:58，次日 00:02 的临期提醒沿用用户模式，数量稳定，智能摘要显示四分钟倒计时');

  await change(main, { type: 'restoreDefaultBallDesign' });
  await settings({ floatingIslandDisplay: 'smart', floatingIslandAutoShape: false });
  const arrival = ball().locator('.ball-glaze-rim[data-scene="due"]');
  const cutoff = new Date(justBeforeMidnight.getTime() + 4 * 60_000);
  await ball().hover();
  await main.clock.setFixedTime(cutoff);
  await arrival.waitFor();
  const css = await arrival.evaluate(node => {
    const style = getComputedStyle(node, '::before');
    return { name: style.animationName, state: style.animationPlayState, iterations: style.animationIterationCount };
  });
  assert.deepEqual(css, { name: 'ball-glaze-arrival', state: 'running', iterations: '1' });
  await shot(main, 'ball-default-due-while-hovered');
  pass('默认球在鼠标仍悬停时播放一次到期反馈');
};
