const assert = require('node:assert/strict');

module.exports = async function verifyDesktopEntry({ main, bench, invoke, state, change, wait, shot, pass, probe, windowFor, getPid, report, sleep }) {
  const native = () => windowFor('悬笺 EdgeNote');
  const app = main.getByTestId('app');
  const ball = main.getByTestId('floating-island-ball');
  const preview = bench.locator('.island-preview-ball');
  const timer = ball.locator('.island-ball-face > span');
  const previewState = bench.getByRole('group', { name: '悬笺球预览情景' });
  const replayMorph = bench.getByRole('button', { name: '播放变形', exact: true });
  const update = async patch => change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, ...patch } });
  const select = name => bench.getByRole('radio', { name, exact: true }).evaluate(input => input.click());
  const mode = (name, height) => wait(async () => {
    const window = native();
    return window && window.height === Math.round(height * window.dpi / 96) &&
      await app.getAttribute('data-mode') === name ? window : null;
  }, '原生入口进入 ' + name);
  const observed = { shapes: [], sizes: [], previews: [], ballParity: [], deferred: [
    '隔离桌面无法控制系统鼠标，顶边驻留、保留前台焦点、实际越过顶边和鼠标移开未实测。',
    '顶置自动隐藏任务栏、真实全屏窗口与物理断开副屏需要相应桌面环境。',
  ] };
  report.desktopEntry = observed;

  async function frame(shape, size = 56) {
    return wait(async () => {
      const window = native();
      if (!window) return null;
      const web = await main.evaluate(() => ({
        width: innerWidth, height: innerHeight, scale: devicePixelRatio,
        shape: document.querySelector('.island-floating-ball')?.getAttribute('data-shape'),
      }));
      observed.lastFrame = { expected: { shape, size }, window, web };
      if (web.shape !== shape) return null;
      const ratio = shape === 'capsule' ? 2 : 1;
      const scale = window.dpi / 96;
      if (Math.abs(window.width - Math.round(size * scale * ratio)) > 1 ||
          Math.abs(window.height - Math.round(size * scale)) > 1) return null;
      return Math.abs(web.scale - scale) < 0.01 &&
        Math.abs(web.width - window.width / scale) <= 1 &&
        Math.abs(web.height - window.height / scale) <= 1 ? window : null;
    }, '悬笺球形态与 HWND 尺寸同步 ' + shape + '/' + size);
  }

  async function outline(shape, size) {
    const window = await frame(shape, size);
    const region = probe('region', window.hwnd);
    assert.equal(region.shapeType, 3);
    assert.deepEqual(region.corners, [false, false, false, false]);
    assert.ok(region.center && region.edges.every(Boolean));
    const bounds = probe('monitor-work', window.hwnd);
    assert.ok(window.left >= bounds.left && window.top >= bounds.top);
    assert.ok(window.left + window.width <= bounds.right && window.top + window.height <= bounds.bottom);
    return { shape, window, region, bounds };
  }

  async function checkBallParity(shape, size) {
    const sample = element => {
      const style = getComputedStyle(element);
      return { width: parseFloat(style.width), height: parseFloat(style.height), color: style.backgroundColor,
        fill: style.backgroundImage, border: style.borderColor, filter: style.backdropFilter };
    };
    await frame(shape, size);
    const runtime = await ball.locator('.island-ball-surface').evaluate(sample);
    const simulated = await preview.evaluate(sample);
    assert.ok(Math.abs(runtime.width - simulated.width) < 1 && Math.abs(runtime.height - simulated.height) < 1,
      '预览和实机采用同一球面尺寸');
    assert.deepEqual([runtime.color, runtime.fill, runtime.border, runtime.filter],
      [simulated.color, simulated.fill, simulated.border, simulated.filter]);
    observed.ballParity.push({ shape, size, runtime, simulated });
  }

  await main.emulateMedia({ reducedMotion: 'no-preference' });
  await bench.emulateMedia({ reducedMotion: 'no-preference' });
  await update({ dock: 'float', islandTheme: 'warm', islandMotion: 'soft', reducedMotion: false,
    floatingIslandSize: 56, floatingIslandAutoShape: false, floatingIslandDisplay: 'smart',
    islandCompactContent: 'detail', islandContent: 'tasks', islandCategoryId: null });
  await ball.waitFor();
  await bench.getByRole('tab', { name: '外观', exact: true }).click();
  await bench.getByRole('button', { name: '悬笺球', exact: true }).click();
  for (const [shape, label] of [['circle', '圆球'], ['rounded', '圆角纸签'], ['capsule', '短胶囊']]) {
    await select(label);
    await wait(async () => await preview.getAttribute('data-shape') === shape, label + '设置预览');
    observed.shapes.push(await outline(shape, 56));
    await checkBallParity(shape, 56);
    await shot(main, 'desktop-entry-' + shape);
  }
  for (const size of [48, 96]) {
    await update({ floatingIslandSize: size });
    observed.sizes.push(await outline('capsule', size));
    await wait(async () => await preview.evaluate(element => parseFloat(getComputedStyle(element).width)) === 2 * size - 2.5,
      '预览更新短胶囊尺寸');
    await checkBallParity('capsule', size);
    await shot(main, 'desktop-entry-capsule-' + size);
  }
  pass('Windows 获取三种悬笺球的原生窗口与命中区域，验证透明四角、可用边缘和中心，短胶囊在最小和最大尺寸均在工作区内');

  const presetDisclosure = bench.locator('summary').filter({ hasText: '球面方案与待机动效' });
  await presetDisclosure.click();
  const presetSettings = bench.getByRole('region', { name: '球面方案与待机动效', exact: true });
  const standby = presetSettings.getByRole('group', { name: '待机动效', exact: true });
  const ornament = presetSettings.getByRole('group', { name: '球面饰边', exact: true });
  const sample = presetSettings.getByRole('img', { name: '球面方案预览', exact: true }).locator('.ball-decoration');
  const animation = node => getComputedStyle(node, '::after').animationName;
  assert.equal(await sample.count(), 0, '旧设置保持原来的静止球面');
  const originalBall = (await state()).data.settings;
  await update({ islandCompactContent: 'summary' });
  for (const [label, motion] of [['呼吸', 'breathe'], ['涟漪', 'ripple'], ['环流', 'orbit'], ['微闪', 'shimmer']]) {
    await standby.getByRole('button', { name: label, exact: true }).click();
    await wait(async () => await sample.evaluate(animation) === 'ball-idle-' + motion, '预览待机效果 ' + label);
  }
  assert.equal((await state()).data.settings.floatingBallAppearance, undefined, '预览期间不更改已使用的悬笺球');
  await ornament.getByRole('button', { name: '点环', exact: true }).click();
  await presetSettings.getByRole('textbox', { name: '方案名称', exact: true }).fill('验收用球面');
  await presetSettings.getByRole('button', { name: '保存方案', exact: true }).click();
  const savedPreset = await wait(async () => (await state()).data.settings.floatingBallPresets?.find(item =>
    item.name === '验收用球面'), '在资料库保存带名称的球面方案');
  assert.equal(savedPreset.appearance.ornament, 'dotted-ring');
  assert.equal(savedPreset.appearance.motion, 'shimmer');
  await presetSettings.getByRole('button', { name: '应用到悬笺球', exact: true }).click();
  const runtimeEffect = ball.locator('.ball-decoration');
  await wait(async () => await runtimeEffect.evaluate(animation) === 'ball-idle-shimmer', '原生运行的悬笺球使用已应用的动效');
  assert.equal(await runtimeEffect.getAttribute('data-ornament'), 'dotted-ring');
  assert.equal(await preview.locator('.ball-decoration').getAttribute('data-ornament'), 'dotted-ring');
  await shot(bench, 'desktop-entry-ball-preset-library');
  await shot(main, 'desktop-entry-ball-idle-effect');
  await main.emulateMedia({ reducedMotion: 'reduce' });
  await wait(async () => await runtimeEffect.evaluate(animation) === 'none', '系统减少动效时保留饰边并停止待机动画');
  await main.emulateMedia({ reducedMotion: 'no-preference' });
  await presetSettings.getByRole('button', { name: '移除方案 验收用球面', exact: true }).click();
  await bench.getByRole('dialog', { name: '移除悬笺球方案', exact: true })
    .getByRole('button', { name: '移除方案', exact: true }).click();
  await wait(async () => !(await state()).data.settings.floatingBallPresets?.length, '移除已保存的方案');
  assert.equal((await state()).data.settings.floatingBallAppearance.ornament, 'dotted-ring', '移除方案不改变正在使用的样式');
  await update({ islandCompactContent: originalBall.islandCompactContent,
    floatingBallAppearance: originalBall.floatingBallAppearance, floatingBallPresets: originalBall.floatingBallPresets });
  await presetDisclosure.click();
  pass('悬笺球的呼吸、涟漪、环流与微闪可预览，保存命名方案后可应用到原生球，减少动效时停播，移除方案保留当前效果');

  for (let index = 0; index < 8; index += 1) {
    await change(main, { type: 'saveCategory', id: 'desktop-preview-category-' + index, name: `验收分类${index + 1}` });
  }
  await bench.getByRole('button', { name: '纸笺面板', exact: true }).click();
  const previewTabs = bench.locator('.island-preview-tab-list');
  const measureTabs = tabs => {
    const rows = [...tabs.children];
    return rows.length >= 9 && tabs.scrollHeight > tabs.clientHeight && rows.every(row =>
      row.offsetHeight >= parseFloat(getComputedStyle(row).lineHeight));
  };
  await wait(() => previewTabs.evaluate(measureTabs), '多分类时预览行保持整行高度，内部滚动');
  await shot(bench, 'desktop-entry-panel-categories');
  await bench.getByRole('button', { name: '纸笺岛', exact: true }).click();
  const summaryToggle = bench.getByText('仅显示概况', { exact: true });
  await summaryToggle.scrollIntoViewIfNeeded();
  const settingBox = bench.locator('.workbench-settings');
  const layout = () => settingBox.evaluate(box => {
    const stage = box.querySelector('.appearance-desktop-preview');
    return { top: box.scrollTop, width: box.clientWidth, scrollWidth: box.scrollWidth,
      stageWidth: stage.clientWidth, stageHeight: stage.clientHeight };
  });
  const beforeSummary = await layout();
  await summaryToggle.click();
  await wait(async () => (await state()).data.settings.islandCompactContent === 'summary' &&
    await bench.locator('.appearance-desktop-preview').getAttribute('data-state') === 'compact', '仅显示概况同步预览');
  assert.deepEqual(await layout(), beforeSummary, '收起内容选项切换不移动设置页面或改变画板尺寸');
  await shot(bench, 'desktop-entry-summary-layout');
  await update({ islandCompactContent: 'detail' });
  await bench.getByRole('button', { name: '悬笺球', exact: true }).click();
  pass('快捷面板预览分类保持完整行高，切换仅显示概况保留页面滚动位置和画板大小');

  observed.wheel = [];
  for (const shape of ['rounded', 'capsule']) {
    await update({ floatingIslandSize: 56, floatingIslandShape: shape });
    const initial = await frame(shape);
    await ball.dispatchEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true });
    const enlarged = await outline(shape, 60);
    assert.equal((await state()).data.settings.floatingIslandSize, 60);
    assert.equal(enlarged.window.hwnd, initial.hwnd);
    assert.equal(enlarged.window.left + enlarged.window.width, initial.left + initial.width);
    await ball.dispatchEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true });
    const restored = await frame(shape);
    assert.deepEqual(restored, initial);
    observed.wheel.push({ shape, initial, enlarged: enlarged.window, restored });
  }
  const capsuleHome = await frame('capsule');
  const { generation } = await state();
  const drag = (dx, dy, commit) => invoke(main, 'drag_floating_island', { dx, dy, commit, generation });
  await drag(-99999, -99999, false);
  const clamped = await outline('capsule', 56);
  const inset = Math.round(16 * clamped.window.dpi / 96);
  assert.equal(clamped.window.left, clamped.bounds.left + inset);
  assert.equal(clamped.window.top, clamped.bounds.top + inset);
  await drag(0, 0, true);
  const back = await frame('capsule');
  assert.deepEqual(back, capsuleHome);
  observed.capsuleDrag = { home: capsuleHome, clamped: clamped.window, restored: back };
  pass('合成滚轮事件实际改变圆角纸签和短胶囊尺寸，短胶囊原生拖动命令在屏边夹住并可还原落点');

  await update({ floatingIslandSize: 56, floatingIslandShape: 'rounded', floatingIslandAutoShape: true });
  const previewFrame = bench.locator('.island-preview-ball-frame');
  const previewCaption = preview.locator('.island-ball-caption');
  await previewFrame.focus();
  await bench.keyboard.press('Shift+Tab');
  await bench.keyboard.press('Tab');
  assert.equal(await previewFrame.evaluate(element => element.matches(':focus-visible')), true);
  assert.equal(await previewCaption.isVisible(), true);
  await previewState.getByRole('button', { name: '专注', exact: true }).click();
  await wait(async () => await preview.getAttribute('data-activity') === 'focus', '悬笺球专注预览');
  assert.equal(await preview.getAttribute('data-shape'), 'rounded');
  await shot(bench, 'desktop-entry-preview-focus');
  await previewState.getByRole('button', { name: '临近截止', exact: true }).click();
  await wait(async () => await preview.getAttribute('data-shape') === 'rounded', '临近截止状态默认保留选定形态');
  assert.equal(await preview.getAttribute('data-activity'), 'deadline');
  assert.match(await preview.textContent(), /04:59/);
  const previewDeck = bench.locator('.appearance-desktop-preview');
  for (const [theme, tone, desktop] of [['warm', 'light', '浅色桌面'], ['graphite', 'dark', '深色桌面']]) {
    await update({ islandTheme: theme });
    await bench.getByRole('button', { name: desktop, exact: true }).click();
    await wait(async () => await previewDeck.getAttribute('data-tone') === tone &&
      await previewDeck.getAttribute('data-backdrop') === tone, '预览主题及背景 ' + tone);
    const playbackStarted = performance.now();
    await replayMorph.click();
    await wait(async () => await preview.getAttribute('data-shape') === 'capsule', '播放临期变形');
    await shot(bench, 'desktop-entry-preview-' + tone);
    observed.previews.push({ theme, tone, shape: await preview.getAttribute('data-shape') });
    await wait(async () => await preview.getAttribute('data-shape') === 'rounded', '临期播放一次后还原原形态');
    assert.ok(performance.now() - playbackStarted >= 5900, '预览的胶囊停留约六秒');
  }
  const settingsWindow = windowFor('悬笺 · 纸笺中心');
  const dpiScale = settingsWindow.dpi / 96;
  await update({ uiFontScale: 120, floatingIslandSize: 96, floatingIslandShape: 'capsule' });
  probe('resize', settingsWindow.hwnd, Math.round(700 * dpiScale), Math.round(520 * dpiScale));
  await wait(async () => await bench.evaluate(() => innerWidth <= 760) &&
    await preview.getAttribute('data-shape') === 'capsule', '窄窗大字号预览');
  await previewFrame.scrollIntoViewIfNeeded();
  assert.equal(await previewFrame.evaluate(element => {
    const stage = element.parentElement.getBoundingClientRect();
    const content = element.getBoundingClientRect();
    return content.left >= stage.left && content.right <= stage.right;
  }), true, '窄窗最大短胶囊可完整显示');
  await shot(bench, 'desktop-entry-preview-narrow-120');
  await previewDeck.evaluate(node => { node.style.maxWidth = '130px'; });
  await wait(async () => previewFrame.evaluate(element => {
    const naturalWidth = parseFloat(getComputedStyle(element).width);
    const renderedWidth = element.getBoundingClientRect().width;
    return naturalWidth === 192 && renderedWidth < naturalWidth && renderedWidth <= element.parentElement.clientWidth;
  }), '预览容器受限时整体等比缩小，球面不改变排版宽度');
  await previewDeck.evaluate(node => { node.style.removeProperty('max-width'); });
  probe('resize', settingsWindow.hwnd, settingsWindow.width, settingsWindow.height);
  await update({ uiFontScale: 100, floatingIslandSize: 56, floatingIslandShape: 'rounded' });
  await update({ islandTheme: 'warm', reducedMotion: true });
  await wait(async () => await replayMorph.isDisabled(), '关闭动效后停用播放');
  assert.match(await bench.locator('#ball-auto-shape-hint').innerText(), /暂停自动变形/);
  await update({ reducedMotion: false, islandCompactContent: 'summary' });
  await wait(async () => await replayMorph.isDisabled() && !(await preview.getAttribute('data-activity')),
    '仅显示概况时没有临期信息或变形');
  await update({ islandCompactContent: 'detail', floatingIslandDisplay: 'count' });
  await wait(async () => await replayMorph.isDisabled() && !(await preview.getAttribute('data-activity')),
    '纯计数模式保持固定形态');
  await update({ floatingIslandDisplay: 'smart' });
  pass('设置预览与实际球面使用相同尺寸和着色，临期播放一次后复原，并遵循减少动效、仅显示概况及纯计数');

  const due = new Date(Date.now() + 15 * 60_000);
  due.setSeconds(0, 0);
  const original = await frame('rounded');
  const id = 'desktop-entry-deadline';
  const title = '校对纸张色样并核对本周交付与印刷记录';
  const taskCategory = (await state()).data.defaultCategories.task;
  const caption = ball.locator('.island-ball-caption');
  const setClock = async value => main.evaluate(timeMs => {
    Date.now = () => timeMs;
  }, value);
  const minutes = async () => Number((await timer.innerText()).split(':')[0]);
  const newTask = (id, text, deadline = due) => {
    const date = [deadline.getFullYear(), deadline.getMonth() + 1, deadline.getDate()]
      .map(value => String(value).padStart(2, '0')).join('-');
    const time = deadline.toTimeString().slice(0, 5);
    return change(main, { type: 'saveEntry', id, expectedRevision: null,
      kind: 'task', text, categoryId: taskCategory, schedule: { date, time, repeat: 'none', remind: false } });
  };
  await main.evaluate(() => { window.desktopEntryTestNow = Date.now; });
  try {
    await newTask(id, title + '\n第二行内容应留在正文');
    for (const size of [48, 96]) {
      await update({ floatingIslandSize: size, floatingIslandShape: 'capsule' });
      await frame('capsule', size);
      assert.equal(await ball.getAttribute('title'), title, '省略后的标题可以查看全文');
      assert.equal(await caption.textContent(), title, '多行正文只取标题行');
      assert.ok(await caption.evaluate(label => {
        const surface = label.closest('.island-ball-surface').getBoundingClientRect();
        const caption = label.getBoundingClientRect();
        const timer = label.parentElement.querySelector('span').getBoundingClientRect();
        const badge = label.parentElement.querySelector('.island-ball-capsule-badge').getBoundingClientRect();
        const lineHeight = parseFloat(getComputedStyle(label).lineHeight);
        return Math.abs(caption.height - 2 * lineHeight) <= 1 && caption.left >= surface.left + 8 &&
          caption.right < badge.left && badge.right <= surface.right - 8 && caption.top >= surface.top + 3 &&
          timer.top >= caption.bottom && timer.bottom <= surface.bottom - 3;
      }), '长标题可读两行且读数留在纸面边界内');
      await shot(main, `desktop-entry-long-title-${size}`);
    }
    await update({ floatingIslandSize: 56, floatingIslandShape: 'rounded' });
    await frame('rounded');
    await wait(async () => await caption.count() > 0 && (await caption.textContent()).includes(title) &&
      await minutes() >= 10, '已有待办尚未到五分钟');
    await setClock(due.getTime() - 301_000);
    await wait(async () => await timer.innerText() === '05:01', '五分钟范围外仍显示静态形态');
    assert.equal(await ball.getAttribute('data-shape'), 'rounded');
    const transitionStart = performance.now();
    await setClock(due.getTime() - 299_000);
    const expanded = await frame('capsule');
    assert.equal(await caption.innerText(), title);
    assert.match(await timer.innerText(), /^04:59$/);
    assert.equal(expanded.left + expanded.width, original.left + original.width, '贴右边时向屏内延长');
    assert.equal(expanded.top, original.top);
    await shot(main, 'desktop-entry-deadline-morph');
    const restored = await frame('rounded');
    const nativeDelayMs = Math.round(performance.now() - transitionStart);
    assert.ok(nativeDelayMs >= 6000, '本机停留达到六秒');
    assert.deepEqual([restored.left, restored.top], [original.left, original.top], '恢复后原生窗口回到原落点');
    await setClock(due.getTime() - 7 * 60_000);
    await wait(async () => await minutes() === 7, '调整隔离 WebView 时钟退出截止范围');
    await setClock(due.getTime() - 4 * 60_000);
    await wait(async () => await minutes() === 4, '同一期再次进入截止范围');
    await sleep(800);
    assert.equal(await ball.getAttribute('data-shape'), 'rounded', '同一期第二次进入区间不变形');
    await change(main, { type: 'setTrashed', id, trashed: true });

    await newTask('desktop-entry-already-near', '已在截止范围');
    await wait(async () => await caption.count() > 0 && (await caption.textContent()).includes('已在截止范围'),
      '第一次显示的待办已临近截止');
    assert.equal(await ball.getAttribute('data-shape'), 'rounded', '第一次呈现的已临期待办维持静态');
    await change(main, { type: 'setTrashed', id: 'desktop-entry-already-near', trashed: true });
    observed.deadline = { original, expanded, restored, testClock: 'WebView Date.now', nativeDelayMs };

    await wait(async () => /未完成 0 项/.test(await ball.getAttribute('aria-label')), '临期静态夹具已经移除');
    const holdDue = new Date(due.getTime() + 10 * 60_000);
    await setClock(holdDue.getTime() - 7 * 60_000);
    const holdTask = 'desktop-entry-hover-hold';
    await newTask(holdTask, '悬停读纸笺', holdDue);
    await wait(async () => await timer.innerText() === '07:00', '悬停夹具准备');
    await setClock(holdDue.getTime() - 4 * 60_000);
    const beforeHold = await frame('capsule');
    await ball.dispatchEvent('pointerover', { pointerType: 'mouse', bubbles: true, clientX: 25, clientY: 15 });
    await sleep(6400);
    assert.equal(await ball.getAttribute('data-shape'), 'capsule', '超过六秒时仍保持悬停阅读形态');
    assert.deepEqual(native(), beforeHold);
    await ball.dispatchEvent('pointerout', { pointerType: 'mouse', bubbles: true, clientX: -1, clientY: -1 });
    const afterHold = await frame('rounded');
    assert.deepEqual(afterHold, original);
    observed.hoverHold = { held: beforeHold, restoredOnLeave: afterHold };
    await change(main, { type: 'setTrashed', id: holdTask, trashed: true });

    observed.staticPolicies = [];
    const surface = ball.locator('.island-ball-surface');
    for (const [policy, display, reduced, minutesAfterHold] of [['count', 'count', false, 10], ['reduced-motion', 'smart', true, 20]]) {
      await wait(async () => /未完成 0 项/.test(await ball.getAttribute('aria-label')), '上一条临期夹具已从球面移除');
      const policyDue = new Date(holdDue.getTime() + minutesAfterHold * 60_000);
      await setClock(policyDue.getTime() - 7 * 60_000);
      await update({ floatingIslandDisplay: display });
      await main.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
      await wait(async () => await surface.getAttribute('data-display') === display &&
        (await ball.getAttribute('data-motion-enabled') === null) === reduced, '浮球采用策略 ' + policy);
      const task = 'desktop-entry-' + policy;
      await newTask(task, '再次校对纸张', policyDue);
      await wait(async () => reduced ? await timer.innerText() === '07:00' : await timer.innerText() === '1',
        '设置静态策略后的待办出现');
      const before = await frame('rounded');
      await setClock(policyDue.getTime() - 4 * 60_000);
      if (reduced) await wait(async () => await timer.innerText() === '04:00', '减少动效下仍更新实际倒计时');
      else await sleep(1400);
      const after = await frame('rounded');
      assert.deepEqual(before, after);
      assert.equal(await timer.innerText(), reduced ? '04:00' : '1');
      await shot(main, 'desktop-entry-static-' + policy);
      observed.staticPolicies.push({ policy, before, after });
      await change(main, { type: 'setTrashed', id: task, trashed: true });
    }
  } finally {
    await main.evaluate(() => { Date.now = window.desktopEntryTestNow; delete window.desktopEntryTestNow; });
    await main.emulateMedia({ reducedMotion: 'no-preference' });
  }
  pass('隔离 WebView 推进截止时间，Windows 原生窗口变为短胶囊，显示第一行标题与倒计时，随后恢复原位且同一期仅触发一次');
  pass('合成鼠标悬停使实际短胶囊窗口超过六秒仍保留，移开恢复原形态及位置');
  pass('待办数量模式保留数字和所选形态，WebView 模拟系统减少动效时实际悬笺球尺寸不变并继续更新倒计时');

  await update({ dock: 'top', topIslandAutoHide: false, islandExpandTrigger: 'click' });
  const top = await mode('compact', 42);
  await shot(main, 'desktop-entry-top-compact');
  await bench.getByRole('tab', { name: '停靠', exact: true }).click();
  const hide = bench.getByRole('switch', { name: '收起时藏到顶边', exact: true });
  await hide.evaluate(input => input.click());
  await wait(async () => (await state()).data.settings.topIslandAutoHide, '保存顶边全隐设置');
  const blockStatus = await invoke(main, 'get_runtime_status');
  assert.equal(blockStatus.topIslandAutoHideBlocked, false);
  const isHidden = () => !probe('window-state', top.hwnd).visible;
  await wait(isHidden, '顶边全隐时 IsWindowVisible 返回 false');
  observed.topHidden = probe('window-state', top.hwnd);
  await shot(bench, 'desktop-entry-top-hide-settings');
  const emit = (event, payload = null) => invoke(main, 'plugin:event|emit', { event, payload });
  const capsule = main.getByTestId('capsule');
  const moveCapsule = clientY => capsule.dispatchEvent('mousemove', { clientX: 25, clientY, bubbles: true });
  const panelHeight = (await state()).data.settings.islandPanelHeight;
  observed.topExpansion = [];
  for (const [expandTrigger, revealEpoch] of [['hover', 61001], ['click', 61002]]) {
    await update({ islandExpandTrigger: expandTrigger, islandExpandSpeed: 'fast' });
    await wait(async () => await app.getAttribute('data-expand-trigger') === expandTrigger, '顶部展开偏好同步');
    // 隔离桌面无法移动物理指针。仅投递原生唤出后发送的事件并向隐藏 WebView 提供鼠标事件。
    await emit('top-island-revealed', revealEpoch);
    await sleep(100);
    await capsule.dispatchEvent('mouseover', { clientX: 25, clientY: 3, bubbles: true });
    await moveCapsule(5);
    await sleep(460);
    assert.equal(await app.getAttribute('data-mode'), 'compact', '露出时的指针进入和顶端移动不直接展开');
    assert.ok(isHidden(), '隔离环境没有实际执行物理顶边唤出');
    await moveCapsule(7);
    if (expandTrigger === 'click') {
      await sleep(460);
      assert.equal(await app.getAttribute('data-mode'), 'compact', '仅点击模式下继续移动不展开');
      assert.ok(isHidden());
      await capsule.dispatchEvent('click', { clientX: 25, clientY: 7, bubbles: true });
    }
    const expanded = await mode('peek', panelHeight);
    assert.equal(expanded.hwnd, top.hwnd);
    await shot(main, 'desktop-entry-top-' + expandTrigger + '-expanded');
    await emit('request-collapse');
    await wait(isHidden, '快捷面板收起后再次原生隐藏');
    observed.topExpansion.push({ expandTrigger, expanded, hiddenAfter: probe('window-state', top.hwnd) });
  }
  pass('合成顶边唤出事件后，WebView 移入胶囊内部才按悬停策略展开真实 HWND；仅点击策略收到点击后才展开');

  // 托盘和全局热键发出同一事件。隔离桌面直接投递事件，仍通过正式渲染和原生打开路径。
  await emit('request-open');
  const capture = await mode('capture', 320);
  assert.equal(capture.hwnd, top.hwnd);
  await main.getByLabel('快记内容').fill('隐藏状态打开的快记草稿');
  await shot(main, 'desktop-entry-top-hidden-capture');
  await main.getByRole('button', { name: '取消', exact: true }).click();
  await wait(isHidden, '关掉快记后原生 HWND 重新隐藏');
  await emit('request-open');
  await mode('capture', 320);
  assert.equal(await main.getByLabel('快记内容').inputValue(), '隐藏状态打开的快记草稿');
  await main.getByRole('button', { name: '取消', exact: true }).click();
  await wait(isHidden, '二次关闭快记后原生 HWND 重新隐藏');
  observed.topAfterCapture = probe('window-state', top.hwnd);
  pass('Windows 顶部收起后原生窗口完全隐藏，独立快记事件可重新打开同一 HWND，关闭后再次隐藏并保留草稿');

  const displays = await invoke(main, 'get_monitors');
  const secondary = displays.find(display => !display.primary && display.scaleFactor !== top.dpi / 96) ??
    displays.find(display => !display.primary);
  if (secondary) {
    const choose = bench.getByRole('button', { name: '目标显示器', exact: true });
    const list = bench.getByRole('listbox', { name: '目标显示器' });
    await choose.click();
    await list.getByRole('option', { name: secondary.name, exact: true }).click();
    await wait(async () => (await state()).data.settings.monitor === secondary.id, '全隐时切换到副屏');
    await sleep(360);
    assert.ok(isHidden(), '更换目标显示器后顶边全隐仍生效');
    const hidden = probe('window-state', top.hwnd);
    await update({ topIslandAutoHide: false });
    const shown = await mode('compact', 42);
    const area = probe('monitor-work', shown.hwnd);
    assert.notDeepEqual(area, observed.shapes[0].bounds);
    assert.equal(shown.hwnd, top.hwnd);
    assert.equal(shown.dpi, Math.round(96 * secondary.scaleFactor));
    assert.equal(shown.top, area.top);
    const expectedWidth = Math.min(area.right - area.left, Math.round((await state()).data.settings.islandWidth * secondary.scaleFactor));
    assert.equal(shown.width, expectedWidth);
    assert.equal(shown.left, area.left + Math.floor((area.right - area.left - shown.width) / 2));
    await shot(main, 'desktop-entry-secondary-top');
    await bench.getByRole('tab', { name: '外观', exact: true }).click();
    await bench.getByRole('button', { name: '悬笺球', exact: true }).click();
    const settingsFrame = windowFor('悬笺 · 纸笺中心');
    probe('move-to-monitor', settingsFrame.hwnd, getPid(), secondary.id);
    await wait(async () => windowFor('悬笺 · 纸笺中心')?.dpi === shown.dpi &&
      await bench.evaluate(() => devicePixelRatio) === secondary.scaleFactor, '悬笺球设置预览同步副屏原生 DPI');
    const onSecondary = [];
    for (const shape of ['rounded', 'capsule']) {
      await update({ dock: 'float', floatingIslandShape: shape });
      const floating = await outline(shape, 56);
      assert.equal(floating.window.dpi, shown.dpi);
      assert.deepEqual(floating.bounds, area);
      assert.equal(await main.evaluate(() => devicePixelRatio), secondary.scaleFactor);
      await wait(async () => await preview.getAttribute('data-shape') === shape, '副屏预览采用当前形态');
      await checkBallParity(shape, 56);
      onSecondary.push(floating);
    }
    await shot(main, 'desktop-entry-secondary-capsule');
    await shot(bench, 'desktop-entry-secondary-preview');
    observed.secondaryDisplay = { primaryDpi: top.dpi, selected: secondary, hidden, shown, area, floating: onSecondary };
    pass(`切换目标副屏后继续全隐，显示时顶部胶囊居中，圆角纸签及短胶囊原生轮廓与工作区随副屏 ${shown.dpi} DPI 同步`);
  } else {
    observed.secondaryDisplay = { skipped: '当前 Windows 仅报告一台显示器' };
  }
};
