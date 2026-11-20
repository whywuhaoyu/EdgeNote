const assert = require('node:assert/strict');

module.exports = async function verifyFloatingIsland({ main, bench, invoke, state, change, wait, shot, pass, probe, windowFor, restart, report }) {
  const windowName = '悬笺 EdgeNote';
  const native = () => windowFor(windowName);
  const app = () => main.getByTestId('app');
  const ball = () => main.locator('.island-floating-ball');
  const ballSurface = () => ball().locator('.island-ball-surface');
  const verifyRim = async frame => {
    const rim = await wait(async () => {
      const box = await ball().boundingBox();
      const surface = await ballSurface().boundingBox();
      const web = await main.evaluate(() => {
        const { width, height } = document.documentElement.getBoundingClientRect();
        return { width, height, scale: devicePixelRatio };
      });
      report.floatRimObservation = { box, surface, web, frame };
      const scale = frame.dpi / 96;
      return box && surface && Math.abs(web.scale - scale) < .01 &&
        Math.abs(web.width * scale - frame.width) <= 2.01 && Math.abs(web.height * scale - frame.height) <= 2.01
        ? { box, surface, web } : null;
    }, '悬浮球 WebView 已完成物理尺寸同步');
    const { box, surface, web } = rim;
    assert.ok(Math.abs(box.width - web.width) <= .02 && Math.abs(box.height - web.height) <= .02, '可点击区域占满原有圆形窗口');
    const [left, top] = [(surface.x - box.x) * web.scale, (surface.y - box.y) * web.scale];
    const [right, bottom] = [frame.width - left - surface.width * web.scale, frame.height - top - surface.height * web.scale];
    assert.ok(Math.min(left, top, right, bottom) >= 1, '抗锯齿保留在原生边界内');
    assert.ok(Math.abs(left - right) <= .55 && Math.abs(top - bottom) <= .55, '球面相对原生窗口居中');
    return rim;
  };
  const select = name => bench.getByRole('radio', { name, exact: true }).evaluate(input => input.click());
  const compact = (size = 56) => wait(async () => {
    const frame = native();
    if (!frame || await app().getAttribute('data-mode') !== 'compact') return null;
    const side = Math.round(size * frame.dpi / 96);
    return frame.width === side && frame.height === side ? frame : null;
  }, '悬浮球具有圆形原生窗口');
  const panel = () => wait(async () => {
    const frame = native();
    return frame && frame.width === Math.round(576 * frame.dpi / 96) && await app().getAttribute('data-mode') === 'peek' ? frame : null;
  }, '悬浮球展开为事务面板');
  const closePanel = async () => {
    await main.getByRole('button', { name: '收起事务岛', exact: true }).click();
    return compact();
  };
  const coversBall = (expanded, anchor) => {
    const centerX = anchor.left + anchor.width / 2;
    const centerY = anchor.top + anchor.height / 2;
    assert(centerX >= expanded.left && centerX < expanded.left + expanded.width);
    assert(centerY >= expanded.top && centerY < expanded.top + expanded.height);
  };

  await bench.getByRole('tab', { name: '停靠', exact: true }).click();
  await select('仅点击展开');
  await select('桌面悬浮球');
  await wait(async () => (await state()).data.settings.dock === 'float' && await ball().isVisible(), '设置浮球');
  const before = await compact();
  const work = probe('monitor-work', before.hwnd);
  const inset = Math.round(16 * before.dpi / 96);
  assert.equal(before.left + before.width + inset, work.right);
  assert.equal(before.top + before.height + inset, work.bottom);
  const region = probe('region', before.hwnd);
  assert.equal(region.shapeType, 3);
  assert.deepEqual(region.corners, [false, false, false, false]);
  assert(region.center && region.edges.every(Boolean));
  report.floatingIsland = { before, work, region, rim: await verifyRim(before) };
  await shot(bench, 'floating-island-settings');
  await shot(main, 'floating-island-compact');
  pass('悬浮球为真圆形原生窗口，圆外不拦截桌面，默认定位在工作区右下角');

  const displays = await invoke(main, 'get_monitors');
  const choose = bench.getByRole('combobox', { name: '目标显示器' });
  await wait(async () => await choose.locator('option').count() === displays.length + 1, '设置列出 Windows 识别的所有显示器');
  const options = await choose.locator('option').evaluateAll(nodes => Object.fromEntries(nodes.map(node => [node.value, node.textContent])));
  assert.match(options[''], /主显示器/);
  assert.equal(new Set(displays.map(display => display.id)).size, displays.length);
  for (const display of displays) {
    assert(Number.isInteger(display.width) && display.width > 0 && Number.isInteger(display.height) && display.height > 0);
    assert(display.scaleFactor > 0);
    assert(options[display.id].includes(`${display.width} × ${display.height}`));
    assert(options[display.id].includes(`${Math.round(display.scaleFactor * 100)}%`));
  }
  const other = displays.find(display => !display.primary);
  if (other) {
    const aligned = (name, size) => wait(async () => {
      const frame = native();
      if (!frame) return null;
      const area = probe('monitor-work', frame.hwnd);
      const web = await main.evaluate(() => ({ height: innerHeight, width: innerWidth, scale: devicePixelRatio }));
      report.floatingIsland.lastDisplayObservation = {
        expected: { name, size }, frame, area, web, monitor: (await state()).data.settings.monitor,
        mode: await app().getAttribute('data-mode'),
      };
      const baseline = area.left === work.left && area.top === work.top && area.right === work.right;
      if (baseline !== (name === 'primary') || frame.height !== Math.round(size * frame.dpi / 96)) return null;
      return Math.abs(web.scale - frame.dpi / 96) < 0.01 &&
        Math.abs(web.height - frame.height / web.scale) <= 1 && Math.abs(web.width - frame.width / web.scale) <= 1
        ? { ...frame, area, web } : null;
    }, `${name} 显示器原生窗口与 WebView 尺寸和 DPI 同步`);
    await choose.selectOption(other.id);
    const ballOther = await aligned('secondary', 56);
    assert.equal(ballOther.web.scale, other.scaleFactor);
    assert.equal(ballOther.width, ballOther.height);
    assert.deepEqual(probe('region', ballOther.hwnd).corners, [false, false, false, false]);
    const otherRim = await verifyRim(ballOther);
    await shot(main, 'floating-island-secondary-dpi');
    await ball().click();
    const panelOther = await aligned('secondary', 510);
    coversBall(panelOther, ballOther);
    await closePanel();
    await choose.selectOption('');
    const ballPrimary = await aligned('primary', 56);
    await select('顶部中央');
    await wait(async () => (await state()).data.settings.dock === 'top', '顶部停靠生效');
    await choose.selectOption(other.id);
    const topOther = await aligned('secondary', 42);
    const topOtherRegion = probe('region', topOther.hwnd);
    assert.deepEqual(topOtherRegion.corners, [false, false, false, false]);
    if (topOtherRegion.backdrop !== null) assert.equal(topOtherRegion.backdrop, 1, '高 DPI 顶部胶囊没有系统矩形底材');
    await shot(main, 'top-island-secondary-dpi');
    await choose.selectOption('');
    const topPrimary = await aligned('primary', 42);
    await select('桌面悬浮球');
    await ball().waitFor();
    report.floatingIsland.displays = { ballOther, ballPrimary, panelOther, topOther, topPrimary, otherRim, topOtherRegion };
    pass('悬浮球和顶部岛在两块显示器间往返，原生轮廓和 WebView 物理尺寸与目标 DPI 一致');
  } else {
    report.floatingIsland.displays = { skipped: '当前只有一个显示器' };
    await select('顶部中央');
    const topFrame = await wait(async () => {
      const frame = native();
      return frame && frame.height === Math.round(42 * frame.dpi / 96) &&
        await app().evaluate(node => node.classList.contains('dock-top')) ? frame : null;
    }, '顶部胶囊回到原生收起尺寸');
    const topRegion = probe('region', topFrame.hwnd);
    assert.deepEqual(topRegion.corners, [false, false, false, false]);
    if (topRegion.backdrop !== null) assert.equal(topRegion.backdrop, 1, '顶部胶囊没有系统矩形底材');
    report.floatingIsland.topFrame = { frame: topFrame, region: topRegion };
    await shot(main, 'top-island-without-system-backdrop');
    await select('桌面悬浮球');
    await compact();
  }
  const disconnected = 'edgenote-isolated-no-such-display';
  await change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, monitor: disconnected } });
  await wait(async () => /断开|未连接/.test(await choose.locator('option:checked').textContent()), '目标屏断开时说明回退');
  const fallback = await compact();
  assert.deepEqual(probe('monitor-work', fallback.hwnd), work);
  assert.equal((await state()).data.settings.monitor, disconnected, '回退时保留目标显示器');
  await choose.selectOption('');
  await wait(async () => (await state()).data.settings.monitor === null, '随 Windows 主屏的选择持久化');
  pass('列出系统识别的屏幕及分辨率、缩放，所选屏不可用时回到主屏并保留原选项');

  await bench.getByRole('tab', { name: '外观', exact: true }).click();
  const floatAppearance = bench.locator('.island-surface-picker').getByRole('button', { name: '悬浮球', exact: true });
  assert.equal(await floatAppearance.getAttribute('aria-pressed'), 'true', '桌面悬浮球停靠时默认进入球面配置');
  await bench.getByRole('button', { name: '预览收起', exact: true }).click();
  const preview = bench.locator('.island-preview[data-dock=float]');
  assert(await preview.locator('.island-preview-ball').isVisible());
  await change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, islandTheme: 'rice', paperPreset: 'rice' } });
  await wait(async () => await app().getAttribute('data-theme') === 'rice' && await preview.getAttribute('data-theme') === 'rice', '按参考图的生宣纸面验收三种球面');
  const surfaceStyle = locator => locator.evaluate(node => {
    const style = getComputedStyle(node);
    const ring = getComputedStyle(node, '::before');
    return { background: style.backgroundColor, border: style.borderTopColor, radius: style.borderRadius,
      inset: ring.inset, mask: ring.maskImage, track: style.getPropertyValue('--ball-track') };
  });
  await main.mouse.move(-4, -4);
  for (const [label, style] of [['微光', 'glow'], ['轮廓', 'outline'], ['纸签', 'paper']]) {
    await select(label);
    await wait(async () => await ballSurface().getAttribute('data-ball-style') === style &&
      await preview.locator('.island-preview-ball').getAttribute('data-ball-style') === style, label + '样式同步');
    const sample = bench.locator(`.island-ball-style-sample[data-ball-style="${style}"]`);
    assert.deepEqual(await surfaceStyle(ballSurface()), await surfaceStyle(sample), label + '球面和设置示例配色及环形几何一致');
    await shot(main, 'floating-island-' + style);
  }
  await shot(bench, 'floating-island-style-reference');
  pass('纸签、微光、轮廓逐款与设置样例对照，桌面球复用同样的纸面、边线和进度环样式');
  const resize = async (deltaY, previous, next) => {
    await compact(previous);
    const hit = await ball().boundingBox();
    await main.mouse.move(hit.width / 2, hit.height / 2);
    await main.mouse.wheel(0, deltaY);
    await wait(async () => (await state()).data.settings.floatingIslandSize === next, '滚轮大小保存');
    return compact(next);
  };
  report.floatingIsland.small = await resize(120, 56, 52);
  await resize(120, 52, 48);
  await resize(120, 48, 48);
  const sizeInput = bench.getByRole('spinbutton', { name: '悬浮球大小数值' });
  await sizeInput.fill('92');
  await sizeInput.press('Enter');
  await resize(-120, 92, 96);
  report.floatingIsland.large = await resize(-120, 96, 96);
  await bench.getByRole('button', { name: '恢复默认球大小' }).click();
  await compact();
  pass('三种球面即时同步预览和实际窗口，鼠标滚轮缩放在 48 到 96 之间，设置可恢复到 56');
  await shot(bench, 'floating-island-preview');
  await bench.getByRole('button', { name: '预览快记', exact: true }).click();
  assert.equal(await preview.locator('.island-preview-agenda').count(), 0);
  assert.equal(await preview.locator('header > span:not(.glyph)').textContent(), '快记');
  assert.equal(await preview.locator('.island-preview-capture-actions > b').textContent(), '存入纸笺');
  await shot(bench, 'floating-island-capture-preview');
  await bench.getByRole('tab', { name: '停靠', exact: true }).click();
  pass('现有外观可预览浮球，快记预览独立于事项清单');

  await ball().click({ button: 'right' });
  const shortcuts = main.getByRole('group', { name: '悬浮球快捷操作' });
  await shortcuts.waitFor();
  assert(await shortcuts.getByRole('button', { name: '便签看板' }).isVisible());
  await shot(main, 'floating-island-shortcuts');
  await shortcuts.getByRole('button', { name: '快记' }).click();
  await main.getByRole('region', { name: '快记编辑器' }).waitFor();
  await main.keyboard.press('Escape');
  await closePanel();
  await ball().focus();
  await main.keyboard.press('Shift+F10');
  await shortcuts.waitFor();
  await main.keyboard.press('Escape');
  await compact();
  assert(await ball().evaluate(node => document.activeElement === node));
  pass('右键和键盘都能进入快捷操作，能打开快记，Esc 收起后焦点回到悬浮球');

  await ball().click();
  const clicked = await panel();
  coversBall(clicked, before);
  await shot(main, 'floating-island-expanded');
  await closePanel();
  await select('悬停展开');
  await wait(async () => (await state()).data.settings.islandExpandTrigger === 'hover' && await app().getAttribute('data-expand-trigger') === 'hover', '悬停偏好生效');
  await main.mouse.move(-8, -8);
  await ball().hover();
  coversBall(await panel(), before);
  await closePanel();
  await select('仅点击展开');
  await wait(async () => await app().getAttribute('data-expand-trigger') === 'click', '点击展开偏好生效');
  pass('点击与悬停都可展开同一个事务面板，展开布局覆盖原球位置');

  const box = await ball().boundingBox();
  assert(box);
  await main.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await main.mouse.down();
  try {
    await main.mouse.move(box.x + 10, box.y + 10);
    await wait(() => {
      const frame = native();
      return frame && frame.left < before.left && frame.top < before.top;
    }, '鼠标拖动时移动真实窗口');
  } finally {
    await main.mouse.up();
  }
  const position = await wait(async () => (await state()).workspace.floatingIslandPosition, '松手后落盘');
  assert(position.x < 10_000 && position.y < 10_000);
  const moved = await compact();
  assert(moved.left < before.left && moved.top < before.top);
  report.floatingIsland.moved = moved;
  report.floatingIsland.savedPosition = position;
  pass('拖动收起的悬浮球时实时移动原生窗口，松手保存位置，不会误展开');

  const { generation } = await state();
  await invoke(main, 'drag_floating_island', { dx: -99999, dy: -99999, commit: false, generation });
  const clamped = native();
  assert.equal(clamped.left, work.left + inset);
  assert.equal(clamped.top, work.top + inset);
  await invoke(main, 'drag_floating_island', { dx: 0, dy: 0, commit: true, generation });
  await wait(() => native()?.left === moved.left && native()?.top === moved.top, '取消还原原来落点');
  main = await restart();
  await ball().waitFor();
  const reopened = await compact();
  assert.deepEqual((await state()).workspace.floatingIslandPosition, position);
  assert.equal(reopened.left, moved.left);
  assert.equal(reopened.top, moved.top);
  await shot(main, 'floating-island-reopened');
  pass('移动受选定显示器工作区约束，取消不改落点，重启保留悬浮球与位置');

  const deadline = new Date(Date.now() + 15 * 60_000);
  const date = [deadline.getFullYear(), deadline.getMonth() + 1, deadline.getDate()]
    .map(value => String(value).padStart(2, '0')).join('-');
  const time = deadline.toTimeString().slice(0, 5);
  const id = 'floating-deadline-check';
  const title = '浮球首项截止验收';
  await change(main, { type: 'saveEntry', id, expectedRevision: null, kind: 'task', text: title, categoryId: null,
    schedule: { date, time, repeat: 'none', remind: false } });
  const restarted = await state();
  await change(main, { type: 'setIslandOrder', ids: [id], expectedIds: restarted.workspace.islandOrder ?? [] });
  const started = await invoke(main, 'focus_control', {
    action: 'start', entryId: 'pending', durationSeconds: 120, generation: restarted.generation,
  });
  assert(started.applied && !started.error, started.error);
  const timer = ball().locator('.island-ball-face > span');
  const waitForTick = async (activity, label) => {
    const original = await wait(async () => {
      if (await ballSurface().getAttribute('data-activity') !== activity) return;
      const value = await timer.innerText();
      return /^\d{2}:\d{2}$/.test(value) && value;
    }, label);
    const next = await wait(async () => {
      const value = await timer.innerText();
      return value !== original && value;
    }, label + '按秒更新');
    const seconds = value => value.split(':').map(Number).reduce((total, part) => total * 60 + part, 0);
    const elapsed = seconds(original) - seconds(next);
    assert.ok(elapsed >= 1 && elapsed <= 10, `${label} ${original} → ${next}`);
    return { before: original, after: next };
  };
  report.floatingIsland.deadlineCountdown = await waitForTick('deadline', '悬浮球显示首项截止倒计时');
  assert.match(await ball().getAttribute('aria-label'), /浮球首项截止验收，距截止还有/);
  assert.doesNotMatch(await ball().getAttribute('aria-label'), /专注中|准备周五需求评审/);
  await shot(main, 'floating-island-countdown');
  for (const style of ['glow', 'outline', 'paper']) {
    await change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, floatingIslandStyle: style } });
    await wait(async () => await ballSurface().getAttribute('data-ball-style') === style, '倒计时球面 ' + style);
    await shot(main, 'floating-island-countdown-' + style);
  }
  pass('悬浮球收起时按秒更新首项截止倒计时，另一事项专注不混入当前明细');

  await change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, islandCompactContent: 'summary' } });
  report.floatingIsland.focusCountdown = await waitForTick('focus', '悬浮球概况显示专注倒计时');
  assert.match(await ball().getAttribute('aria-label'), /专注中，剩余/);
  assert.doesNotMatch(await ball().getAttribute('aria-label'), /浮球首项截止验收|准备周五需求评审/);
  await shot(main, 'floating-island-focus-summary');
  pass('仅显示概况时继续展示专注计时，同时隐藏两件事项的标题');

  const future = new Date(Date.now() + (3 * 60 + 10) * 60_000);
  const latest = await state();
  const existing = latest.data.items.find(item => item.id === id);
  const futureDate = [future.getFullYear(), future.getMonth() + 1, future.getDate()]
    .map(value => String(value).padStart(2, '0')).join('-');
  await change(main, { type: 'saveEntry', id, expectedRevision: existing.revision, kind: 'task', text: title, categoryId: existing.categoryId,
    schedule: { date: futureDate, time: future.toTimeString().slice(0, 5), repeat: 'none', remind: false } });
  await change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, islandCompactContent: 'detail' } });
  const fullTime = /^3时[0-5]\d分$/;
  const original = await wait(async () => {
    const value = await timer.innerText();
    return fullTime.test(value) && value;
  }, '三小时以上的倒计时保留分钟');
  await shot(main, 'floating-island-hour-minute');
  const next = await wait(async () => {
    const value = await timer.innerText();
    return fullTime.test(value) && value !== original && value;
  }, '小时格式进入下一分钟', 70_000);
  assert.equal(Number(original.slice(2, 4)) - Number(next.slice(2, 4)), 1);
  report.floatingIsland.hourMinute = { before: original, after: next };
  pass('超过一小时仍显示并更新分钟');

  await change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, floatingIslandSize: 72, floatingIslandStyle: 'outline' } });
  await compact(72);
  main = await restart();
  await compact(72);
  assert.equal(await ballSurface().getAttribute('data-ball-style'), 'outline');
  report.floatingIsland.restoredSize = (await state()).data.settings.floatingIslandSize;
  assert.equal(report.floatingIsland.restoredSize, 72);
  pass('重启后悬浮球大小与球面样式继续生效');
};
