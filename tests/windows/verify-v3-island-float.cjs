const assert = require('node:assert/strict');
const systemFrameStyles = 0x00c80000; // WS_CAPTION | WS_SYSMENU

module.exports = async function verifyFloatingIsland({ main, bench, invoke, state, change, wait, shot, pass, probe, windowFor, restart, report }) {
  const context = { main, bench, invoke, state, change, wait, shot, pass, probe, windowFor, restart, report };
  if (process.env.EDGENOTE_CROSS_MONITOR_ONLY === '1') return verifyCrossMonitor(context);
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
    }, '悬笺球 WebView 已完成物理尺寸同步');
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
  }, '悬笺球具有圆形原生窗口');
  const panel = () => wait(async () => {
    const frame = native();
    return frame && frame.width === Math.round(576 * frame.dpi / 96) && await app().getAttribute('data-mode') === 'peek' ? frame : null;
  }, '悬笺球展开为事务面板');
  const closePanel = async () => {
    await main.getByRole('button', { name: '收起纸笺面板', exact: true }).click();
    return compact();
  };
  const coversBall = (expanded, anchor) => {
    const centerX = anchor.left + anchor.width / 2;
    const centerY = anchor.top + anchor.height / 2;
    assert(centerX >= expanded.left && centerX < expanded.left + expanded.width);
    assert(centerY >= expanded.top && centerY < expanded.top + expanded.height);
  };

  await bench.getByRole('tab', { name: '停靠', exact: true }).click();
  await change(main, { type: 'setSettings', settings: { ...(await state()).data.settings,
    islandExpandTrigger: 'hover', islandExpandSpeed: 'slow' } });
  await select('桌面悬笺球');
  await wait(async () => (await state()).data.settings.dock === 'float' && await ball().isVisible(), '设置浮球');
  assert.equal((await state()).data.settings.islandExpandTrigger, 'hover', '切换到悬笺球时保留贴边悬停偏好');
  await bench.getByText('单击悬笺球打开纸笺面板', { exact: false }).waitFor();
  assert.equal(await bench.getByRole('radio', { name: '悬停展开', exact: true }).count(), 0);
  const before = await compact();
  const work = probe('monitor-work', before.hwnd);
  const inset = Math.round(16 * before.dpi / 96);
  assert.equal(before.left + before.width + inset, work.right);
  assert.equal(before.top + before.height + inset, work.bottom);
  const region = probe('region', before.hwnd);
  assert.equal(region.shapeType, 3);
  assert.deepEqual(region.corners, [false, false, false, false]);
  assert(region.center && region.edges.every(Boolean));
  const { style } = probe('info', before.hwnd);
  assert(Number.isInteger(style), '主窗口可读取原生样式');
  assert.equal(style & systemFrameStyles, 0, '首次显示的悬笺球无系统标题栏和系统菜单样式');
  report.floatingIsland = { before, work, region, rim: await verifyRim(before) };
  await shot(bench, 'floating-island-settings');
  await shot(main, 'floating-island-compact');
  pass('悬笺球为真圆形原生窗口，圆外不拦截桌面，默认定位在工作区右下角');

  const displays = await invoke(main, 'get_monitors');
  const choose = bench.getByRole('button', { name: '目标显示器', exact: true });
  const list = bench.getByRole('listbox', { name: '目标显示器' });
  const monitorName = display => display ? `${display.name}${display.primary ? '（主屏）' : ''}` : '跟随主显示器';
  const pickMonitor = async display => {
    await choose.click();
    await list.getByRole('option', { name: monitorName(display), exact: true }).click();
  };
  await choose.press('ArrowDown');
  await wait(async () => await list.getByRole('option').count() === displays.length + 1, '设置列出 Windows 识别的所有显示器');
  assert.equal(await choose.getAttribute('aria-expanded'), 'true');
  assert.ok(await list.getByRole('option', { name: '跟随主显示器', exact: true }).isVisible());
  await bench.keyboard.press('End');
  const last = displays.at(-1);
  assert.match(await bench.locator('.settings-monitor-popup-detail').innerText(), new RegExp(`${last.width} × ${last.height}`));
  assert.equal(new Set(displays.map(display => display.id)).size, displays.length);
  for (const display of displays) {
    assert(Number.isInteger(display.width) && display.width > 0 && Number.isInteger(display.height) && display.height > 0);
    assert(display.scaleFactor > 0);
    const option = list.getByRole('option', { name: monitorName(display), exact: true });
    assert.equal(await option.locator('span').first().innerText(), monitorName(display));
    await option.hover();
    assert.equal(await bench.locator('.settings-monitor-popup-detail').innerText(), `${display.width} × ${display.height} · ${Math.round(display.scaleFactor * 100)}%`);
  }
  await bench.keyboard.press('Escape');
  assert.equal(await choose.getAttribute('aria-expanded'), 'false');
  assert.ok(await choose.evaluate(node => node === document.activeElement));
  const monitorBounds = await choose.boundingBox();
  const switchBounds = await bench.getByRole('switch', { name: '全屏时避让' }).boundingBox();
  assert.ok(Math.abs(monitorBounds.x + monitorBounds.width - switchBounds.x - switchBounds.width) < 2, '显示器控件与其他控件右侧对齐');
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
    await pickMonitor(other);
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
    await ball().click({ button: 'right' });
    const menuOther = await aligned('secondary', 120);
    assert.equal(await app().getAttribute('data-mode'), 'floatMenu');
    assert.ok(Math.abs(menuOther.width - Math.round(216 * menuOther.dpi / 96)) <= 1);
    coversBall(menuOther, ballOther);
    await shot(main, 'floating-island-shortcuts-secondary-dpi');
    await main.keyboard.press('Escape');
    await compact();
    await main.mouse.move(-4, -4);
    await pickMonitor();
    const ballPrimary = await aligned('primary', 56);
    // 跨屏尺寸断言只测顶部收起态，避免浏览器保留的右键坐标触发悬停展开。
    await change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, islandExpandTrigger: 'click' } });
    await select('顶部中央');
    await wait(async () => (await state()).data.settings.dock === 'top', '顶部停靠生效');
    await pickMonitor(other);
    const topOther = await aligned('secondary', 42);
    const topOtherRegion = probe('region', topOther.hwnd);
    assert.deepEqual(topOtherRegion.corners, [false, false, false, false]);
    assert.equal(probe('info', topOther.hwnd).style & systemFrameStyles, 0, '切到副屏顶部停靠后无系统标题栏和系统菜单样式');
    if (topOtherRegion.backdrop !== null) assert.equal(topOtherRegion.backdrop, 1, '高 DPI 顶部胶囊没有系统矩形底材');
    await shot(main, 'top-island-secondary-dpi');
    await pickMonitor();
    const topPrimary = await aligned('primary', 42);
    await select('桌面悬笺球');
    await ball().waitFor();
    await change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, islandExpandTrigger: 'hover' } });
    report.floatingIsland.displays = { ballOther, ballPrimary, panelOther, menuOther, topOther, topPrimary, otherRim, topOtherRegion };
    pass('悬笺球、快捷菜单和顶部岛在两块显示器间往返，原生轮廓和 WebView 物理尺寸与目标 DPI 一致');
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
    assert.equal(probe('info', topFrame.hwnd).style & systemFrameStyles, 0, '切到顶部停靠后无系统标题栏和系统菜单样式');
    if (topRegion.backdrop !== null) assert.equal(topRegion.backdrop, 1, '顶部胶囊没有系统矩形底材');
    report.floatingIsland.topFrame = { frame: topFrame, region: topRegion };
    await shot(main, 'top-island-without-system-backdrop');
    await select('桌面悬笺球');
  }
  const returnedBall = await compact();
  assert.equal(probe('info', returnedBall.hwnd).style & systemFrameStyles, 0, '从顶部切回悬笺球后无系统标题栏和系统菜单样式');
  pass('首次显示悬笺球、切边停靠及返回悬笺球时，主窗口均无系统标题栏和系统菜单样式');
  const disconnected = 'edgenote-isolated-no-such-display';
  await change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, monitor: disconnected } });
  await wait(async () => /断开|未连接/.test(await choose.textContent()), '目标屏断开时说明回退');
  const fallback = await compact();
  assert.deepEqual(probe('monitor-work', fallback.hwnd), work);
  assert.equal((await state()).data.settings.monitor, disconnected, '回退时保留目标显示器');
  await pickMonitor();
  await wait(async () => (await state()).data.settings.monitor === null, '随 Windows 主屏的选择持久化');
  pass('显示器选择右对齐，悬停或键盘聚焦时才显示分辨率和缩放，断开时保留原选项并回到主屏');

  await bench.getByRole('tab', { name: '外观', exact: true }).click();
  const floatAppearance = bench.locator('.island-surface-picker').getByRole('button', { name: '悬笺球', exact: true });
  await floatAppearance.click();
  assert.equal(await floatAppearance.getAttribute('aria-pressed'), 'true', '悬笺球外观页签被选中');
  await bench.getByRole('button', { name: '预览收起', exact: true }).click();
  const preview = bench.locator('.island-preview[data-dock=float]');
  assert(await preview.locator('.island-preview-ball').isVisible());
  await change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, islandTheme: 'rice', paperPreset: 'rice' } });
  await wait(async () => await app().getAttribute('data-theme') === 'rice' && await preview.getAttribute('data-theme') === 'rice', '按参考图的生宣纸面验收三种球面');
  const surfaceStyle = locator => locator.evaluate(node => {
    const style = getComputedStyle(node);
    const ring = getComputedStyle(node.querySelector('.island-ball-ring'));
    return { background: style.backgroundColor, border: style.borderTopColor, radius: style.borderRadius,
      inset: ring.inset, stroke: ring.stroke, strokeWidth: ring.strokeWidth };
  });
  await main.mouse.move(-4, -4);
  for (const [label, style] of [['微光', 'glow'], ['轮廓', 'outline'], ['纸签', 'paper']]) {
    await select(label);
    await wait(async () => await ballSurface().getAttribute('data-ball-style') === style &&
      await preview.locator('.island-preview-ball').getAttribute('data-ball-style') === style, label + '样式同步');
    const sample = preview.locator('.island-preview-ball');
    assert.deepEqual(await surfaceStyle(ballSurface()), await surfaceStyle(sample), label + '球面和设置示例配色及环形几何一致');
    await shot(main, 'floating-island-' + style);
  }
  await shot(bench, 'floating-island-style-reference');
  pass('纸签、微光、轮廓逐款与设置样例对照，桌面球复用同样的纸面、边线和进度环样式');
  await ball().hover();
  const hoverStarted = Date.now();
  await wait(async () => {
    assert.equal(await app().getAttribute('data-mode'), 'compact', '悬笺球停留超过贴边悬停延时后仍收起');
    return Date.now() - hoverStarted >= 650;
  }, '鼠标静置在悬笺球上');
  assert.equal(await app().getAttribute('data-expand-trigger'), 'click');
  const resize = async (deltaY, next) => {
    const alreadyAtLimit = (await state()).data.settings.floatingIslandSize === next;
    await main.mouse.wheel(0, deltaY);
    if (alreadyAtLimit) {
      // 给最后一格滚轮留出批处理时间，再用相反方向滚动。
      await main.evaluate(() => new Promise(resolve => setTimeout(resolve, 150)));
    }
    await wait(async () => (await state()).data.settings.floatingIslandSize === next, '滚轮大小保存');
    return compact(next);
  };
  report.floatingIsland.small = await resize(120, 52);
  await resize(120, 48);
  await resize(120, 48);
  await resize(-120, 52);
  await resize(-120, 56);
  pass('贴边偏好为悬停展开时，鼠标仍可停在球面持续滚轮缩放，面板保持收起且大小即时保存');
  const sizeInput = bench.getByRole('spinbutton', { name: '悬笺球大小数值' });
  await sizeInput.fill('92');
  await sizeInput.press('Enter');
  await compact(92);
  await ball().hover();
  await resize(-120, 96);
  report.floatingIsland.large = await resize(-120, 96);
  await bench.getByRole('button', { name: '恢复默认球大小' }).click();
  await compact();
  pass('三种球面即时同步预览和实际窗口，鼠标滚轮缩放在 48 到 96 之间，设置可恢复到 56');
  await shot(bench, 'floating-island-preview');
  await bench.getByRole('button', { name: '预览快记', exact: true }).click();
  assert.equal(await preview.locator('.island-preview-agenda').count(), 0);
  assert.equal(await preview.locator('header .island-preview-title').textContent(), '快记');
  assert.equal(await preview.locator('.island-preview-capture-actions > b').textContent(), '存入纸笺');
  await shot(bench, 'floating-island-capture-preview');
  await bench.getByRole('tab', { name: '停靠', exact: true }).click();
  pass('现有外观可预览浮球，快记预览独立于事项清单');

  const shortcuts = main.getByRole('menu', { name: '悬笺球快捷操作', exact: true });
  const command = name => shortcuts.getByRole('menuitem', { name, exact: true });
  const focused = locator => locator.evaluate(node => node === document.activeElement);
  const shortcutFrame = () => wait(async () => {
    const frame = native();
    if (!frame || await app().getAttribute('data-mode') !== 'floatMenu' || !await shortcuts.isVisible()) return null;
    const scale = frame.dpi / 96;
    const web = await main.evaluate(() => ({ width: innerWidth, height: innerHeight, scale: devicePixelRatio }));
    return Math.abs(frame.width - Math.round(216 * scale)) <= 1 && Math.abs(frame.height - Math.round(120 * scale)) <= 1 &&
      Math.abs(web.width - frame.width / scale) <= 1 && Math.abs(web.height - frame.height / scale) <= 1 &&
      Math.abs(web.scale - scale) < .01 ? frame : null;
  }, '悬笺球快捷菜单显示为独立小窗口');
  const menuAnchor = await compact();
  await ball().click({ button: 'right' });
  const menuFrame = await shortcutFrame();
  const menuWork = probe('monitor-work', menuFrame.hwnd);
  coversBall(menuFrame, menuAnchor);
  assert(menuFrame.left >= menuWork.left && menuFrame.top >= menuWork.top &&
    menuFrame.left + menuFrame.width <= menuWork.right && menuFrame.top + menuFrame.height <= menuWork.bottom,
  '快捷菜单完整位于当前显示器工作区内');
  assert.equal(await main.locator('.island-feed-head').count(), 0, '右键不渲染事务面板标题栏');
  assert.equal(await main.getByTestId('island-feed').count(), 0, '右键不渲染分类和纸笺列表');
  for (const name of ['快记', '完成首项', '偏好设置']) assert(await command(name).isVisible(), `快捷操作「${name}」可见`);
  report.floatingIsland.shortcutFrame = menuFrame;
  await shot(main, 'floating-island-shortcuts');
  await command('快记').click();
  await main.getByRole('region', { name: '快记编辑器' }).waitFor();
  await wait(() => focused(main.getByRole('textbox', { name: '快记内容', exact: true })), '菜单快记打开后可直接输入');
  assert.equal(await shortcuts.count(), 0, '打开快记后菜单退出');
  await main.keyboard.press('Escape');
  await closePanel();
  await ball().focus();
  await main.keyboard.press('Shift+F10');
  await shortcutFrame();
  await wait(() => focused(command('快记')), '键盘打开快捷菜单后聚焦首项');
  const nextCommand = await command('完成首项').isEnabled() ? '完成首项' : '偏好设置';
  await main.keyboard.press('ArrowDown');
  await wait(() => focused(command(nextCommand)), '方向键向下切换快捷操作');
  await main.keyboard.press('ArrowUp');
  await wait(() => focused(command('快记')), '方向键向上切回首项');
  await main.keyboard.press('Escape');
  await compact();
  await wait(() => focused(ball()), 'Esc 后焦点回到悬笺球');
  pass('悬笺球右键只打开独立小菜单，快记可打开，方向键可切换，Esc 恢复悬笺球和焦点');

  await ball().click({ button: 'right' });
  await shortcutFrame();
  // 不切换输入桌面，在隔离 WebView 里验证失焦处理。
  await main.evaluate(() => window.dispatchEvent(new FocusEvent('blur')));
  const afterBlur = await compact();
  assert.deepEqual([afterBlur.left, afterBlur.top], [menuAnchor.left, menuAnchor.top], '菜单失焦后返回原球位置');
  pass('快捷菜单收到窗口失焦事件后收起，悬笺球位置不变');

  const firstId = 'floating-menu-first-check';
  const firstTitle = '快捷菜单完成首项验收';
  const oldOrder = (await state()).workspace.islandOrder ?? [];
  await change(main, { type: 'saveEntry', id: firstId, expectedRevision: null, kind: 'task', text: firstTitle, categoryId: null, schedule: null });
  await change(main, { type: 'setIslandOrder', ids: [firstId, ...oldOrder], expectedIds: oldOrder });
  await ball().click({ button: 'right' });
  await shortcutFrame();
  await wait(async () => await command('完成首项').getAttribute('title') === firstTitle, '快捷菜单展示实际待处理首项');
  await command('完成首项').click();
  await compact();
  assert.ok((await state()).data.items.find(item => item.id === firstId)?.done, '完成首项写入选中的事项');
  await change(main, { type: 'setIslandOrder', ids: oldOrder, expectedIds: [firstId, ...oldOrder] });
  await change(main, { type: 'setTrashed', id: firstId, trashed: true });
  pass('快捷菜单可以完成当前首项，保存后恢复悬笺球');

  const settingsTabs = bench.getByRole('tablist', { name: '偏好设置分类', exact: true });
  await invoke(bench, 'open_workbench', { section: 'all' });
  await settingsTabs.waitFor({ state: 'hidden' });
  await ball().click({ button: 'right' });
  await shortcutFrame();
  await command('偏好设置').click();
  await settingsTabs.waitFor();
  await compact();
  pass('快捷菜单的偏好设置入口可用，打开设置后恢复悬笺球');

  await ball().click();
  const clicked = await panel();
  coversBall(clicked, before);
  assert.equal(probe('info', clicked.hwnd).style & systemFrameStyles, 0, '展开纸笺面板后无系统标题栏和系统菜单样式');
  assert.equal(await shortcuts.count(), 0, '左键面板不渲染右键快捷菜单');
  await shot(main, 'floating-island-expanded');
  const folded = await closePanel();
  assert.equal(probe('info', folded.hwnd).style & systemFrameStyles, 0, '收起纸笺面板后无系统标题栏和系统菜单样式');
  pass('单击悬笺球展开面板并覆盖原球位置，展开和收起均无系统标题栏和系统菜单样式');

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
  pass('拖动收起的悬笺球时实时移动原生窗口，松手保存位置，不会误展开');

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
  pass('移动受选定显示器工作区约束，取消不改落点，重启保留悬笺球与位置');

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
  report.floatingIsland.deadlineCountdown = await waitForTick('deadline', '悬笺球显示首项截止倒计时');
  assert.match(await ball().getAttribute('aria-label'), /浮球首项截止验收，距截止还有/);
  assert.doesNotMatch(await ball().getAttribute('aria-label'), /专注中|准备周五需求评审/);
  await shot(main, 'floating-island-countdown');
  for (const style of ['glow', 'outline', 'paper']) {
    await change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, floatingIslandStyle: style } });
    await wait(async () => await ballSurface().getAttribute('data-ball-style') === style, '倒计时球面 ' + style);
    await shot(main, 'floating-island-countdown-' + style);
  }
  pass('悬笺球收起时按秒更新首项截止倒计时，另一事项专注不混入当前明细');

  await change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, islandCompactContent: 'summary' } });
  report.floatingIsland.focusCountdown = await waitForTick('focus', '悬笺球概况显示专注倒计时');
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
  pass('重启后悬笺球大小与球面样式继续生效');
  await module.exports.verifyPaperPanel({ main, invoke, state, change, wait, shot, pass, probe, windowFor, restart, report });
};

async function verifyCrossMonitor({ main, bench, invoke, state, change, wait, shot, pass, probe, windowFor, restart, report }) {
  const switcher = bench.getByRole('switch', { name:'允许跨屏拖动', exact:true });
  const tab = bench.getByRole('tab', { name:'停靠', exact:true });
  await tab.click();
  assert.equal(await switcher.isChecked(), false, '原版资料默认保持限定屏幕拖动');
  const settings = async patch => change(main, { type:'setSettings', settings:{ ...(await state()).data.settings, ...patch } });
  const monitors = await invoke(main,'get_monitors');
  const primary = monitors.find(screen => screen.primary) ?? monitors[0];
  const secondary = monitors.find(screen => screen.id !== primary.id);
  const frame = () => windowFor('悬笺 EdgeNote');
  const area = () => probe('monitor-work', frame().hwnd);
  const inside = (window, bounds) => window && window.left >= bounds.left && window.top >= bounds.top
    && window.left + window.width <= bounds.right && window.top + window.height <= bounds.bottom;
  const selected = async id => {
    await settings({ dock:'float', monitor:id, floatingIslandShape:'circle', floatingIslandSize:56, floatingIslandAutoShape:false });
    await wait(() => frame()?.width === Math.round(56 * frame().dpi / 96), '悬笺球原生窗已定位');
    return area();
  };
  const mainArea = await selected(primary.id);
  await wait(() => switcher.isEnabled(), '悬笺球启用跨屏开关');
  if (!secondary) {
    await switcher.click();
    await wait(async () => (await state()).data.settings.floatingIslandCrossMonitor === true, '跨屏设置保存');
    pass('跨屏开关设置可保存。当前连接一块显示器，跨两屏拖动由几何用例覆盖');
    return;
  }
  const otherArea = await selected(secondary.id);
  assert.notDeepEqual(otherArea, mainArea);
  await selected(primary.id);
  const drag = async (command, target, commit, dock) => {
    const before = frame();
    const scale = before.dpi / 96;
    const dx = ((target.left + target.right) - (2 * before.left + before.width)) / (2 * scale);
    const dy = ((target.top + target.bottom) - (2 * before.top + before.height)) / (2 * scale);
    await invoke(main, command, { dx, dy, commit, dock, generation:(await state()).generation });
  };
  await drag('drag_floating_island', otherArea, true);
  assert(inside(frame(),mainArea),'关闭跨屏时悬笺球始终留在指定显示器');
  assert.equal((await state()).workspace.floatingIslandMonitor,undefined);
  await switcher.click();
  await wait(async () => (await state()).data.settings.floatingIslandCrossMonitor === true,'跨屏开关写入资料');

  await drag('drag_floating_island', otherArea, false);
  const dragging = frame();
  assert(inside(dragging,otherArea),'拖动中已进入第二屏');
  assert.equal(dragging.dpi,Math.round(secondary.scaleFactor * 96));
  await invoke(main,'drag_floating_island',{ dx:0, dy:0, commit:true, nativePointer:'cancel', generation:(await state()).generation });
  assert(inside(frame(),mainArea),'取消跨屏拖动恢复原始屏幕');
  await drag('drag_floating_island', otherArea, true);
  const moved = frame();
  assert(inside(moved,otherArea) && moved.width === Math.round(56 * secondary.scaleFactor));
  await wait(async () => await main.evaluate(() => devicePixelRatio) === secondary.scaleFactor, '悬笺球第二屏 WebView 跟随 DPI');
  assert.equal((await state()).workspace.floatingIslandMonitor,secondary.id);
  await shot(main,'cross-monitor-ball-secondary');
  await drag('drag_floating_island', mainArea, true);
  assert(inside(frame(),mainArea) && frame()?.width === Math.round(56 * primary.scaleFactor),'悬笺球可跨屏回到主屏');
  assert.equal((await state()).workspace.floatingIslandMonitor,primary.id);
  await drag('drag_floating_island', otherArea, true);

  await main.getByTestId('floating-island-ball').click();
  await wait(async () => await main.getByTestId('app').getAttribute('data-mode') === 'peek' && inside(frame(),otherArea), '第一次展开跟随球所在的第二屏');
  await drag('drag_paper_panel', mainArea, true,'float');
  const movedPanel = frame();
  assert(inside(movedPanel,mainArea) && movedPanel.width === Math.round(576 * primary.scaleFactor));
  assert.equal((await state()).workspace.paperPanelMonitor,primary.id);
  await shot(main,'cross-monitor-panel-primary');
  await drag('drag_paper_panel', otherArea, true,'float');
  assert(inside(frame(),otherArea) && frame()?.width === Math.round(576 * secondary.scaleFactor),'纸笺面板可跨屏回到副屏');
  assert.equal((await state()).workspace.paperPanelMonitor,secondary.id);
  await drag('drag_paper_panel', mainArea, true,'float');
  await main.getByRole('button',{name:'收起纸笺面板',exact:true}).click();
  await wait(() => inside(frame(),otherArea) && frame()?.width === moved.width,'收起仍回到悬笺球记住的第二屏');
  main = await restart();
  await wait(() => inside(frame(),otherArea) && frame()?.width === moved.width,'双屏球位置重启保存');
  await main.getByTestId('floating-island-ball').click();
  await wait(async () => await main.getByTestId('app').getAttribute('data-mode') === 'peek' && inside(frame(),mainArea),'展开恢复面板在主屏的位置');
  await settings({ floatingIslandCrossMonitor:false });
  await main.getByRole('button',{name:'收起纸笺面板',exact:true}).click();
  await wait(() => inside(frame(),mainArea),'关闭开关恢复原先选定的主屏');
  assert.equal((await state()).data.settings.monitor,primary.id,'跨屏拖动从未改动停靠的目标显示器设置');
  pass('两块原生显示器实测开关、拖动和取消、WebView DPI、恢复以及球与面板独立记屏');
  report.crossMonitor = { primaryScale:primary.scaleFactor, secondaryScale:secondary.scaleFactor, ballDpi:moved.dpi, panelDpi:movedPanel.dpi };
}

module.exports.verifyPaperPanel = async function verifyPaperPanel({ main, invoke, state, change, wait, shot, pass, probe, windowFor, restart, report }) {
  const native = () => windowFor('悬笺 EdgeNote');
  const mode = wanted => wait(async () => await main.getByTestId('app').getAttribute('data-mode') === wanted && native(), wanted);
  const button = name => main.getByRole('button', { name, exact: true });
  const tab = name => main.getByRole('tab', { name, exact: true });
  const fold = async () => {
    await button('收起纸笺面板').click();
    return mode('compact');
  };
  const open = async () => {
    await main.getByTestId('floating-island-ball').click();
    return mode('peek');
  };
  const coords = frame => [frame.left, frame.top];
  await change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, dock: 'float', islandTheme: 'warm' } });
  const ball = await mode('compact');
  const start = await open();
  const grip = button('移动纸笺面板');
  assert.equal(await grip.locator('.island-status-dot').count(), 1, '移动入口使用标题前的状态圆点');
  assert.equal(await main.locator('.island-panel-grip').count(), 0, '标题栏不再额外显示拖柄');
  const handle = await grip.boundingBox();
  assert.ok(handle);
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  await main.mouse.move(x, y);
  await main.mouse.down();
  try {
    await main.mouse.move(x - 14, y - 7);
    await wait(() => native()?.left < start.left, '拖动时真实的纸笺面板随指针移动');
  } finally {
    await main.mouse.up();
  }
  const saved = await wait(async () => (await state()).workspace.paperPanelPosition, '纸笺面板落点已写入隔离库');
  const moved = await mode('peek');
  assert.notDeepEqual(coords(moved), coords(start));
  const work = probe('monitor-work', moved.hwnd);
  assert.ok(moved.left >= work.left && moved.top >= work.top && moved.left + moved.width <= work.right && moved.top + moved.height <= work.bottom);
  assert.deepEqual(coords(await fold()), coords(ball), '折叠后保留原悬笺球位置');
  const explicit = await open();
  assert.ok(Math.abs(explicit.left - moved.left) <= 1 && Math.abs(explicit.top - moved.top) <= 1, '再次打开保留移动后的位置');
  await shot(main, 'paper-panel-after-drag');
  await fold();
  main = await restart();
  assert.deepEqual(coords(await mode('compact')), coords(ball), '重启后悬笺球位置和面板位置独立');
  assert.deepEqual((await state()).workspace.paperPanelPosition, saved);
  assert.deepEqual(coords(await open()), coords(explicit), '重启后展开恢复最后拖动位置');
  await button('移动纸笺面板').press('ArrowLeft');
  const adjusted = await wait(() => native()?.left < explicit.left && native(), '浮动面板的圆点支持方向键移动');
  const keyboardSaved = await wait(async () => {
    const position = (await state()).workspace.paperPanelPosition;
    return position?.x < saved.x ? position : null;
  }, '方向键移动后写入新落点');
  pass('悬笺球打开的面板可用圆点拖动或按方向键移动，折叠和重启后两种位置保持独立');

  const firstId = 'paper-panel-capture-a';
  const secondId = 'paper-panel-capture-b';
  await change(main, { type: 'saveCategory', id: firstId, name: '验收甲' });
  await change(main, { type: 'saveCategory', id: secondId, name: '验收乙' });
  await tab('验收甲').click();
  await button('快记').click();
  const editor = main.getByRole('textbox', { name: '快记内容' });
  const chip = main.locator('.island-actions .island-category');
  await wait(async () => await chip.innerText() === '验收甲', '新快记使用当前分类');
  const text = '验收新建纸笺\n正文摘要第一行\n正文摘要第二行';
  await editor.fill(text);
  await button('设置快记标签').click();
  await main.getByRole('textbox', { name: '快记标签' }).fill('面板验收');
  await tab('验收乙').click();
  await wait(async () => await chip.innerText() === '验收乙', '切换真实分类同步到已有草稿');
  assert.equal(await editor.inputValue(), text);
  await shot(main, 'paper-panel-capture-category');
  await button('存入纸笺').click();
  await wait(async () => {
    const item = (await state()).data.items.find(item => item.text === text);
    return item?.categoryId === secondId && item.tags?.includes('面板验收');
  }, '确认分类、正文和标签同时保存');
  const excerpt = main.locator('.island-event-excerpt').filter({ hasText: '正文摘要第一行' });
  await excerpt.waitFor();
  assert.equal(await excerpt.evaluate(node => getComputedStyle(node).borderInlineStartWidth), '0px');
  assert.equal(await main.locator('.island-event-excerpt').filter({ hasText: '正文摘要第二行' }).count(), 0);
  const reader = button('查看正文：验收新建纸笺');
  assert.equal((await reader.textContent()).trim(), '', '查看正文保留可访问的图标入口');
  await shot(main, 'paper-panel-body-summary');
  await reader.press('Enter');
  const preview = main.locator('.island-body-preview[role=dialog]');
  await preview.getByText('正文摘要第二行', { exact: false }).waitFor();
  await main.keyboard.press('Escape');
  await preview.waitFor({ state: 'hidden' });
  await wait(() => reader.evaluate(node => node === document.activeElement), '关闭阅读后焦点回到正文图标');
  pass('分类与草稿联动，纸笺面板单行显示正文摘要，键盘可打开完整正文并返回图标');

  await button('固定展开').click();
  await main.mouse.move(-4, -4);
  await change(main, { type: 'setSettings', settings: { ...(await state()).data.settings,
    quickPanelSurface: 'paper', surfaceOpacities: { ...(await state()).data.settings.surfaceOpacities, quickPanel: 68 } } });
  await wait(async () => await main.getByTestId('app').getAttribute('data-surface-translucent') !== null, '透明度应用到当前纸笺面板');
  const material = await reader.locator('xpath=../..').evaluate(row => {
    const canvas = new OffscreenCanvas(1, 1);
    const ctx = canvas.getContext('2d');
    const alpha = (element, property) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = getComputedStyle(element)[property];
      ctx.fillRect(0, 0, 1, 1);
      return ctx.getImageData(0, 0, 1, 1).data[3];
    };
    return { pageAlpha: alpha(row.closest('main'), 'backgroundColor'), rowAlpha: alpha(row, 'backgroundColor'),
      inkAlpha: alpha(row.querySelector(':scope > button'), 'color'), rowOpacity: getComputedStyle(row).opacity };
  });
  assert.ok(Math.abs(material.pageAlpha - 173) <= 2);
  assert.deepEqual([material.rowAlpha, material.inkAlpha, material.rowOpacity], [0, 255, '1']);
  await shot(main, 'paper-panel-translucent');
  pass('面板透明度为 68% 时事项行透出底层，文字仍保持全不透明');

  await fold();
  await change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, dock: 'top',
    islandExpandTrigger: 'hover', topIslandAutoHide: false } });
  const capsule = main.getByTestId('capsule');
  await capsule.hover();
  const docked = await mode('peek');
  assert.equal(docked.top, probe('monitor-work', docked.hwnd).top, '悬停时面板从顶部胶囊所在边缘展开');
  assert.equal(await button('移动纸笺面板').count(), 0);
  const { generation } = await state();
  await assert.rejects(() => invoke(main, 'drag_paper_panel', { dx: 100, dy: 100, commit: true,
    dock: 'top', generation }), /只有从悬笺球打开/);
  await main.mouse.move(-4, -4);
  await mode('compact');
  pass('顶部悬停沿用贴边展开，鼠标移出后正常收起');

  await change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, dock: 'right', islandExpandTrigger: 'click' } });
  await wait(async () => (await main.getByTestId('app').getAttribute('class')).includes('dock-right'), '切换为右侧停靠');
  const sideAnchor = await mode('compact');
  assert.equal(probe('info', sideAnchor.hwnd).style & systemFrameStyles, 0, '右侧停靠无系统标题栏和系统菜单样式');
  await capsule.click();
  const sidePanel = await mode('peek');
  assert.equal(await button('移动纸笺面板').count(), 0);
  assert.equal(sidePanel.left + sidePanel.width, probe('monitor-work', sidePanel.hwnd).right, '点击展开的面板始终贴右边，不使用浮动面板的旧落点');
  assert.deepEqual((await state()).workspace.paperPanelPosition, keyboardSaved);
  const within = await main.locator('.island-feed-head').evaluate(header => {
    const bounds = header.getBoundingClientRect();
    return [...header.querySelectorAll('button')].every(button => button.getBoundingClientRect().right <= bounds.right);
  });
  assert.equal(within, true, '窄面板的标题与工具完整显示');
  await shot(main, 'paper-panel-narrow');
  assert.deepEqual(coords(await fold()), coords(sideAnchor));
  report.paperPanel = { start, moved, saved, explicit, docked, sidePanel, adjusted, material };
  pass('纸笺岛的贴边面板不提供拖动圆点，原生命令拒绝移动，侧边展开不采用悬笺球的历史位置');

  const futureCategory = 'paper-panel-upcoming';
  const nextTitle = '纸笺岛的下一项';
  const focusState = await state();
  if (focusState.focus && focusState.focus.status !== 'finished') {
    const result = await invoke(main, 'focus_control', { action: 'end', generation: focusState.generation });
    assert.ok(result.applied && !result.error, '结束上一个悬笺球实测留下的专注');
  }
  const date = offset => {
    const at = new Date();
    at.setDate(at.getDate() + offset);
    return [at.getFullYear(), at.getMonth() + 1, at.getDate()].map(value => String(value).padStart(2, '0')).join('-');
  };
  await change(main, { type: 'saveCategory', id: futureCategory, name: '后续验收' });
  for (const [id, title, offset] of [['recent-upcoming', nextTitle, 1], ['later-upcoming', '更晚的纸笺', 3]]) {
    await change(main, { type: 'saveEntry', id, expectedRevision: null, kind: 'task', text: title, categoryId: futureCategory,
      schedule: { date: date(offset), time: '11:00', repeat: 'none', remind: false } });
  }
  await change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, dock: 'top', islandContent: 'today',
    islandCompactContent: 'detail', islandExpandTrigger: 'click' } });
  await wait(async () => (await main.getByTestId('app').getAttribute('class')).includes('dock-top') &&
    await main.getByTestId('app').getAttribute('data-island-content') === 'today', '切回顶部今日范围');
  await capsule.click();
  await mode('peek');
  await tab('后续验收').click();
  await fold();
  await wait(async () => await capsule.locator('.island-capsule-text').textContent() === nextTitle, '今天为空时显示最近一期');
  const upcomingDateLabel = date(1).slice(date(1).slice(0, 4) === date(0).slice(0, 4) ? 5 : 0).replaceAll('-', '/');
  assert.equal(await capsule.locator('.island-capsule-deadline').textContent(), upcomingDateLabel + ' 11:00');
  await shot(main, 'paper-panel-upcoming-detail');
  await change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, islandCompactContent: 'summary' } });
  await wait(async () => await capsule.locator('.island-capsule-text').textContent() === '下一项', '概况只显示下一项日期');
  assert.doesNotMatch(await capsule.getAttribute('aria-label'), /今天 0 件|纸笺岛的下一项/);
  assert.match(await capsule.getAttribute('aria-label'), new RegExp(upcomingDateLabel + ' 11:00'));
  await shot(main, 'paper-panel-upcoming-summary');
  pass('今日范围没有纸笺时，顶部收起态优先展示最近未完成期次及实际日期，概况不显示标题');
};
