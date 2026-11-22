const assert = require('node:assert/strict');

module.exports = async function verifyIslandTiming({ main, bench, invoke, state, change, wait, shot, pass, restart, getPage, report, sleep, day }) {
  const app = () => main.getByTestId('app');
  const compactControl = '[data-testid=capsule]';
  const island = '[data-testid=app]';
  const waitMode = mode => wait(async () => await app().getAttribute('data-mode') === mode, `纸笺岛进入 ${mode}`, 5000);
  const tab = name => bench.getByRole('tab', { name, exact: true });
  const speed = name => bench.getByRole('combobox', { name, exact: true });
  const selectRadio = name => bench.getByRole('radio', { name, exact: true }).evaluate(input => input.click());
  const setSpeed = async (name, key, value) => {
    await speed(name).selectOption(value);
    await wait(async () => (await state()).data.settings[key] === value, `保存${name} ${value}`);
    await main.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  const setTrigger = async (label, value) => {
    await selectRadio(label);
    await wait(async () => await app().getAttribute('data-expand-trigger') === value, `应用${label}`);
  };
  const setDock = async (label, value) => {
    await selectRadio(label);
    await wait(async () => (await state()).data.settings.dock === value && await app().evaluate((node, dock) => node.classList.contains(`dock-${dock}`), value), `应用${label}`);
  };
  const timed = (target, type, mode) => main.evaluate(({ target, type, mode }) => {
    const root = document.querySelector('[data-testid=app]');
    const control = document.querySelector(target);
    if (!root || !control || root.dataset.mode === mode) throw new Error(`无法开始测量 ${type} → ${mode}`);
    return new Promise((resolve, reject) => {
      const times = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (keyframes, options) {
        const animation = animate.call(this, keyframes, options);
        if (root.contains(this) && this.hasAttribute('data-island-motion-part')) times.push(animation.effect.getTiming().duration);
        return animation;
      };
      const finish = () => { clearTimeout(timeout); observer.disconnect(); Element.prototype.animate = animate; };
      const began = performance.now();
      const observer = new MutationObserver(() => {
        if (root.dataset.mode !== mode) return;
        finish();
        resolve({ milliseconds: Math.round(performance.now() - began), durations: [...new Set(times)] });
      });
      const timeout = setTimeout(() => { finish(); reject(new Error(`未进入 ${mode}`)); }, 5000);
      observer.observe(root, { attributes: true, attributeFilter: ['data-mode'] });
      control.dispatchEvent(new MouseEvent(type, { bubbles: true, relatedTarget: null }));
    });
  }, { target, type, mode });
  const hoverExpand = () => timed(compactControl, 'mouseover', 'peek');
  const autoCollapse = () => timed(island, 'mouseout', 'compact');

  const timing = report.islandTiming = {};
  await tab('停靠').click();
  assert.equal(await speed('展开速度').inputValue(), 'standard');
  assert.equal(await speed('收起速度').inputValue(), 'standard');
  await waitMode('compact');
  await main.emulateMedia({ reducedMotion: 'no-preference' });
  await setSpeed('展开速度', 'islandExpandSpeed', 'fast');
  await setSpeed('收起速度', 'islandCollapseSpeed', 'slow');
  await shot(bench, 'island-speed-settings');
  timing.fastExpand = await hoverExpand();
  timing.slowCollapse = await autoCollapse();
  await setSpeed('展开速度', 'islandExpandSpeed', 'slow');
  await setSpeed('收起速度', 'islandCollapseSpeed', 'fast');
  timing.slowExpand = await hoverExpand();
  timing.fastCollapse = await autoCollapse();
  assert(timing.slowExpand.milliseconds - timing.fastExpand.milliseconds >= 150, '展开快慢档应存在可感知的时间差');
  assert(timing.slowCollapse.milliseconds - timing.fastCollapse.milliseconds >= 380, '收起快慢档应存在可感知的时间差');
  for (const [name, expected] of [['fastExpand', 71.5], ['slowCollapse', 165], ['slowExpand', 165], ['fastCollapse', 71.5]]) {
    assert.deepEqual(timing[name].durations, [expected], `${name} 使用独立的动效时长`);
  }
  pass('旧设置默认标准档，分别切换展开和收起速度会改变实际自动等待和动效时长');

  await setSpeed('展开速度', 'islandExpandSpeed', 'fast');
  timing.leftWhileOpening = await main.evaluate(async () => {
    const root = document.querySelector('[data-testid=app]');
    const control = document.querySelector('[data-testid=capsule]');
    const fetchNative = window.fetch;
    let release;
    let confirmRequest;
    let confirmCollapse;
    const pending = new Promise(resolve => { release = resolve; });
    const started = new Promise(resolve => { confirmRequest = resolve; });
    const collapsed = new Promise(resolve => { confirmCollapse = resolve; });
    const modes = [];
    const observer = new MutationObserver(() => {
      modes.push(root.dataset.mode);
      if (modes.includes('peek') && root.dataset.mode === 'compact') confirmCollapse();
    });
    observer.observe(root, { attributes: true, attributeFilter: ['data-mode'] });
    window.fetch = async (url, options) => {
      if (String(url).endsWith('/set_island_mode') && JSON.parse(options.body).mode === 'peek') {
        confirmRequest();
        await pending;
      }
      return fetchNative.call(window, url, options);
    };
    let timeout;
    const deadline = new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error(`展开前移出后未收起，模式记录：${modes.join(' → ')}`)), 5000); });
    try {
      control.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      await Promise.race([started, deadline]);
      const modeBeforeNativeReply = root.dataset.mode;
      root.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
      release();
      await Promise.race([collapsed, deadline]);
      return { modeBeforeNativeReply, modes };
    } finally {
      clearTimeout(timeout);
      observer.disconnect();
      window.fetch = fetchNative;
      release();
    }
  });
  assert.deepEqual(timing.leftWhileOpening, { modeBeforeNativeReply: 'compact', modes: ['peek', 'compact'] });
  await hoverExpand();
  await main.locator(island).evaluate(async node => {
    node.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 70));
    node.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  });
  await sleep(450);
  assert.equal(await app().getAttribute('data-mode'), 'peek', '鼠标返回面板后取消收起');
  await autoCollapse();
  pass('原生窗口展开途中移出会继续收起，重新进入面板会取消等待中的收起');

  const topAutoHide = bench.getByRole('switch', { name: '收起时藏到顶边', exact: true });
  await topAutoHide.evaluate(input => input.click());
  await wait(async () => (await state()).data.settings.topIslandAutoHide, '开启顶边全隐');
  await main.evaluate(() => {
    const nativeFetch = window.fetch;
    window.edgeLeaveProbe = { count: 0, outside: true, restore: () => { window.fetch = nativeFetch; } };
    window.fetch = (url, options) => {
      if (!String(url).endsWith('/is_top_peek_pointer_outside')) return nativeFetch.call(window, url, options);
      window.edgeLeaveProbe.count++;
      // 隔离桌面无法提供交互光标。只替换 Win32 命中读取，不补发 WebView mouseout。
      return Promise.resolve(new Response(JSON.stringify(window.edgeLeaveProbe.outside), {
        headers: { 'Tauri-Response': 'ok', 'Content-Type': 'application/json' },
      }));
    };
  });
  try {
    const peekFromTop = async epoch => {
      await invoke(main, 'plugin:event|emit', { event: 'top-island-revealed', payload: epoch });
      await sleep(100);
      await main.locator(compactControl).dispatchEvent('mousemove', { clientX: 25, clientY: 8 });
      await waitMode('peek');
    };
    await peekFromTop(61_111);
    await waitMode('compact');
    assert.equal(await main.evaluate(() => window.edgeLeaveProbe.count), 1);
    await main.evaluate(() => { window.edgeLeaveProbe.outside = false; });
    await peekFromTop(61_112);
    await wait(async () => await main.evaluate(() => window.edgeLeaveProbe.count) === 2, '复查留在面板内的指针');
    assert.equal(await app().getAttribute('data-mode'), 'peek', '实际指针仍在面板内时保持展开');
    await autoCollapse();
    await main.evaluate(() => { window.edgeLeaveProbe.outside = true; });
    await peekFromTop(61_113);
    await main.getByRole('button', { name: '固定展开', exact: true }).evaluate(button => button.click());
    await sleep(550);
    assert.equal(await app().getAttribute('data-mode'), 'peek', '固定面板优先于原生指针复查');
    await invoke(main, 'plugin:event|emit', { event: 'request-collapse', payload: null });
    await waitMode('compact');
    await setTrigger('仅点击展开', 'click');
    const previousChecks = await main.evaluate(() => window.edgeLeaveProbe.count);
    await invoke(main, 'plugin:event|emit', { event: 'top-island-revealed', payload: 61_114 });
    await sleep(100);
    await main.locator(compactControl).dispatchEvent('click', { detail: 1 });
    await waitMode('peek');
    await waitMode('compact');
    assert.equal(await main.evaluate(() => window.edgeLeaveProbe.count), previousChecks + 1);
  } finally {
    await main.evaluate(() => { window.edgeLeaveProbe.restore(); delete window.edgeLeaveProbe; });
  }
  await topAutoHide.evaluate(input => input.click());
  await wait(async () => !(await state()).data.settings.topIslandAutoHide, '恢复可见收起态');
  pass('顶边悬停或鼠标点击展开遗漏 WebView 离开事件时，复查原生命中后按原延时收起，尊重面板内指针及固定状态');

  await setSpeed('展开速度', 'islandExpandSpeed', 'slow');
  await setTrigger('仅点击展开', 'click');
  await main.locator(compactControl).dispatchEvent('mouseover', { relatedTarget: null });
  await sleep(550);
  assert.equal(await app().getAttribute('data-mode'), 'compact');
  timing.manualExpand = await timed(compactControl, 'click', 'peek');
  assert(timing.slowExpand.milliseconds - timing.manualExpand.milliseconds >= 150, '手动展开不额外等待悬停延时');
  assert.deepEqual(timing.manualExpand.durations, [165]);
  await autoCollapse();
  const reduceMotion = bench.getByRole('switch', { name: '减少动效', exact: true });
  await tab('通用').click();
  await reduceMotion.evaluate(input => input.click());
  await wait(async () => await app().getAttribute('data-motion') === 'off', '开启减少动效');
  await tab('停靠').click();
  assert.equal(await speed('展开速度').isDisabled(), true);
  assert.equal(await speed('收起速度').isEnabled(), true);
  await shot(bench, 'island-speed-settings-reduced');
  assert.deepEqual((await timed(compactControl, 'click', 'peek')).durations, []);
  timing.reducedCollapse = await autoCollapse();
  assert.deepEqual(timing.reducedCollapse.durations, []);
  assert(timing.reducedCollapse.milliseconds >= 220, '减少动效继续保留自动收起等待');
  await tab('通用').click();
  await reduceMotion.evaluate(input => input.click());
  await wait(async () => await app().getAttribute('data-motion') === 'system', '恢复动效');
  await tab('停靠').click();
  pass('仅点击模式跳过悬停等待，减少动效关闭动画但继续尊重自动收起设置');

  await setTrigger('悬停展开', 'hover');
  await setDock('屏幕左侧', 'left');
  const side = await hoverExpand();
  assert(side.milliseconds >= 350 && side.durations.includes(165));
  await autoCollapse();
  await setDock('桌面悬笺球', 'float');
  assert.equal(await app().getAttribute('data-expand-trigger'), 'click');
  timing.floatingExpand = await timed('[data-testid=floating-island-ball]', 'click', 'peek');
  assert(side.milliseconds - timing.floatingExpand.milliseconds >= 150, '悬笺球单击展开跳过贴边悬停等待');
  assert(timing.floatingExpand.durations.includes(165), '悬笺球继续使用选中的展开动效速度');
  await autoCollapse();
  main = await restart();
  await main.getByTestId('floating-island-ball').waitFor();
  assert.equal((await state()).data.settings.islandExpandSpeed, 'slow');
  assert.equal((await state()).data.settings.islandCollapseSpeed, 'fast');
  assert.equal((await state()).data.settings.islandExpandTrigger, 'hover');
  await invoke(main, 'open_workbench', { section: 'settings' });
  bench = await getPage('workbench');
  await tab('停靠').click();
  assert.equal(await speed('展开速度').inputValue(), 'slow');
  assert.equal(await speed('收起速度').inputValue(), 'fast');
  await setDock('屏幕左侧', 'left');
  await hoverExpand();
  await autoCollapse();
  pass('悬笺球单击打开并沿用动画速度，重启后保留速度，切回侧边时恢复原悬停偏好');

  await invoke(main, 'open_workbench', { entryId: 'pending' });
  const editor = bench.locator('form.workbench-editor');
  const section = editor.locator('.entry-editor-disclosure:has(.workbench-entry-schedule)');
  const heading = section.locator('summary');
  const checkScheduleLayout = async captureName => {
    await heading.scrollIntoViewIfNeeded();
    const layout = await section.evaluate(node => {
      const header = node.querySelector('summary');
      const card = node.querySelector('.workbench-entry-schedule');
      const dialog = node.closest('.entry-editor-dialog');
      const cardBounds = card.getBoundingClientRect();
      const titleBounds = header.getBoundingClientRect();
      const dialogBounds = dialog.getBoundingClientRect();
      return {
        titleBottom: titleBounds.bottom, cardTop: cardBounds.top, dialogWidth: dialogBounds.width,
        dialogFill: getComputedStyle(dialog).backgroundColor, modal: dialog.matches(':modal'),
        dialogWithinViewport: dialogBounds.left >= 0 && dialogBounds.top >= 0 && dialogBounds.right <= innerWidth && dialogBounds.bottom <= innerHeight,
        titleWithinDialog: titleBounds.left >= dialogBounds.left && titleBounds.right <= dialogBounds.right,
      };
    });
    assert(layout.modal && layout.dialogWidth <= 600 && layout.dialogWithinViewport && layout.titleWithinDialog,
      '排期标题留在完整的居中编辑弹窗内');
    assert(layout.cardTop - layout.titleBottom >= 2, '标题和排期控件之间必须留空');
    await shot(bench, captureName);
    return layout;
  };
  assert.equal(await section.getByRole('textbox', { name: '截止日期', exact: true }).inputValue(), day());
  assert.equal(await section.getByRole('textbox', { name: '截止时间', exact: true }).inputValue(), '00:00');
  assert.equal(await section.getByRole('switch', { name: '截止时提醒', exact: true }).isChecked(), false);
  assert.equal(await section.getByRole('switch', { name: '重复纸笺', exact: true }).isChecked(), false);
  timing.scheduleLayout = await checkScheduleLayout('workbench-deadline-heading');
  await change(bench, { type: 'setSettings', settings: { ...(await state()).data.settings, islandTheme: 'graphite' } });
  await wait(async () => await bench.locator('.workbench').getAttribute('data-tone') === 'dark', '工作台石墨主题');
  timing.scheduleLayoutDark = await checkScheduleLayout('workbench-deadline-heading-dark');
  assert.notEqual(timing.scheduleLayoutDark.dialogFill, timing.scheduleLayout.dialogFill);
  pass('浅色及石墨主题的排期折叠区标题和控件之间留有间距，原日期、时间和提醒状态保持');
};
