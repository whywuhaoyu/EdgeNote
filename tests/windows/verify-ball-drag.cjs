const assert = require('node:assert/strict');

module.exports = async function verifyBallDrag({ main, bench, state, change, wait, shot, pass, probe, windowFor, getPid, restart, report }) {
  report.scope = 'windows-ball-drag';
  const ball = () => main.getByTestId('floating-island-ball');
  const frame = () => windowFor('悬笺 EdgeNote');
  const update = async fields => change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, ...fields } });
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const date = [tomorrow.getFullYear(), tomorrow.getMonth() + 1, tomorrow.getDate()].map(x => String(x).padStart(2, '0')).join('-');
  await update({ dock: 'float', floatingIslandSize: 96, floatingIslandDisplay: 'smart', floatingBallEmptyMode: 'next',
    floatingIslandCrossMonitor: true, islandMotion: 'halo', islandCompactContent: 'detail' });
  await change(bench, { type: 'saveEntry', id: 'drag-reminder', expectedRevision: null, kind: 'task',
    categoryId: (await state()).data.defaultCategories.task, text: '每周四完成周报发给团队', schedule: { date, time: '11:00', repeat: 'none', remind: false } });
  await ball().locator('.island-ball-upcoming').waitFor();
  await bench.getByRole('tab', { name: '外观', exact: true }).click();
  await bench.getByRole('group', { name: '外观对象' }).getByRole('button', { name: '悬笺球', exact: true }).click();
  const library = bench.getByRole('region', { name: '内置动效', exact: true });
  await library.getByRole('button', { name: '花瓣飘落', exact: true }).click();
  await library.getByRole('button', { name: '应用动效', exact: true }).click();
  const petals = () => ball().locator('[data-effect-id="falling-petals"]');
  await petals().waitFor();
  report.petalVersion = (await state()).data.settings.activeBallDesign.design.motionMix.effects.find(e => e.id === 'falling-petals').design.version;
  assert.equal(report.petalVersion, process.argv.includes('--legacy-petals') ? 1 : 2);
  if (report.petalVersion === 2) assert.ok(await petals().locator('image').count() > 0);
  await shot(main, 'upcoming-drag-start');
  const { generation } = await state();

  // 连续调用原生移动，记录跨屏已启用、鼠标仍在原屏时每步实际 IPC 耗时。
  report.moveTiming = await main.evaluate(async generation => {
    const samples = [];
    for (let i = 1; i <= 85; i++) {
      const start = performance.now();
      await window.__TAURI_INTERNALS__.invoke('drag_floating_island', { generation, dx: -i, dy: -i, commit: false });
      if (i > 5) samples.push(performance.now() - start);
    }
    await window.__TAURI_INTERNALS__.invoke('drag_floating_island', { generation, dx: 0, dy: 0, commit: true, nativePointer: 'cancel' });
    samples.sort((a, b) => a - b);
    return { sampleCount: samples.length, medianMs: samples[40], p95Ms: samples[75], maximumMs: samples[79] };
  }, generation);

  // 按下时关闭显示中的原生标题，两条命令实际来自不同的线程。
  const rounds = await main.evaluate(async generation => {
    const call = (command, args) => window.__TAURI_INTERNALS__.invoke(command, args);
    const run = async () => {
      for (let i = 0; i < 30; i++) {
        await call('set_ball_title_tip', { text: '隔离拖动提醒' });
        await Promise.all([
          call('drag_floating_island', { generation, dx: 0, dy: 0, commit: false, nativePointer: 'start' }),
          call('set_ball_title_tip', { text: null }),
        ]);
      }
      return 30;
    };
    let timer;
    try {
      return await Promise.race([run(), new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('拖动起点和提示关闭未在 5 秒内返回')), 5000);
      })]);
    } finally { clearTimeout(timer); }
  }, generation);
  pass(rounds + ' 轮原生标题关闭与鼠标起拖并发均返回');

  const beforeNative = frame();
  report.nativeDragFrames = probe('drag-reminder', beforeNative.hwnd, getPid());
  const distinct = new Set(report.nativeDragFrames.map(([x, y]) => x + ',' + y));
  assert.ok(distinct.size >= 8, 'Win32 鼠标消息使球窗在按住期间连续移动');
  await wait(async () => (await state()).workspace.floatingIslandPosition, '原生鼠标消息松开保存落点');
  pass('提醒文字中心收到 Win32 按下、移动与松开，20 个采样中记录 ' + distinct.size + ' 个窗口位置');

  // 通过 WebView 的鼠标输入从提醒文字中心起拖；窗口移动后按新的屏幕原点换算下一次输入。
  const moveToScreen = async (x, y) => {
    const origin = await main.evaluate(() => ({ x: screenX, y: screenY }));
    await main.mouse.move(x - origin.x, y - origin.y);
  };
  const position = () => state().then(s => s.workspace.floatingIslandPosition);
  const drag = async (cross, cancel) => {
    await update({ floatingIslandCrossMonitor: cross });
    await main.mouse.move(-8, -8);
    await ball().hover();
    await wait(() => probe('ball-title-tip', getPid()).length > 0, '鼠标悬停后显示原生标题');
    const before = frame();
    const previous = await position();
    const start = await ball().evaluate(el => {
      const b = el.getBoundingClientRect();
      return { x: screenX + b.x + b.width / 2, y: screenY + b.y + b.height / 2 };
    });
    const direction = cancel ? 1 : -1;
    await main.mouse.down();
    try {
      for (let i = 1; i <= 12; i++) {
        await moveToScreen(start.x + direction * 9 * i, start.y + direction * 5 * i);
        await main.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
      }
      const moved = await wait(() => {
        const f = frame();
        return direction * (f.left - before.left) > 80 * before.dpi / 96 ? f : null;
      }, '单次拖动在松手前跨过球体原来的边界');
      assert.equal(await ball().getAttribute('data-interacting'), '');
      const animationStates = await petals().evaluate(node => node.getAnimations({ subtree: true }).map(track => track.playState));
      assert.ok(animationStates.length > 0 && animationStates.every(s => s === 'paused'), '拖动时实际花瓣轨道暂停');
      if (cancel) await main.keyboard.press('Escape');
      report.dragSamples ??= [];
      report.dragSamples.push({ cross, cancel, before, moved });
    } finally { await main.mouse.up(); }
    await wait(async () => !await ball().evaluate(el => el.hasAttribute('data-interacting')), '结束拖动');
    assert.equal(await main.getByTestId('app').getAttribute('data-mode'), 'compact');
    if (cancel) {
      assert.deepEqual(await position(), previous);
      assert.equal(frame().left, before.left);
    } else await wait(async () => JSON.stringify(previous) !== JSON.stringify(await position()), '松手保存新的落点');
  };
  for (const cross of [true, false]) {
    await drag(cross, false);
    await drag(cross, true);
  }
  pass('跨屏选项开关两种状态均能从提醒中心拖过原窗口边界、保存落点，Esc 可还原');
  const saved = await position();
  const savedFrame = frame();
  main = await restart();
  await ball().waitFor();
  assert.deepEqual(await position(), saved);
  await wait(() => frame().left === savedFrame.left && frame().top === savedFrame.top, '正常重启后恢复窗口落点');
  await update({ floatingIslandCrossMonitor: true });
  await ball().click();
  await wait(async () => (await main.getByTestId('app').getAttribute('data-mode')) === 'peek', '单击仍打开面板');
  pass('正常重启还原落点，单击提醒文字仍展开纸笺面板');
  const panel = frame();
  const grip = main.getByRole('button', { name: '移动纸笺面板', exact: true });
  const handle = await grip.boundingBox();
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  const delta = panel.left > probe('monitor-work', panel.hwnd).left + 55 ? -35 : 35;
  await main.mouse.move(x, y);
  await main.mouse.down();
  try {
    await main.mouse.move(x + delta, y);
    await wait(() => Math.abs(frame().left - panel.left) >= 25 * panel.dpi / 96, '面板标题随指针移动');
  } finally { await main.mouse.up(); }
  await wait(async () => (await state()).workspace.paperPanelPosition, '浮动面板保存独立位置');
  assert.deepEqual(await position(), saved);
  pass('共用原生拖动逻辑的纸笺面板可独立移动，球的位置保持正确');
};
