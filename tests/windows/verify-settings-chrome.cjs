const assert = require('node:assert/strict');

module.exports = async function verifySettingsChrome({ bench, state, change, wait, shot, pass, probe, windowFor, report }) {
  const tabs = bench.getByRole('tablist', { name: '偏好设置分类' });
  const template = tabs.getByRole('tab', { name: '纸笺模板', exact: true });
  const dock = tabs.getByRole('tab', { name: '停靠', exact: true });
  const focusStyle = node => ({
    focused: document.activeElement === node,
    keyboard: node.matches(':focus-visible'),
    outline: getComputedStyle(node).outlineStyle,
    label: getComputedStyle(node.querySelector('.settings-tab-label')).textDecorationLine,
    selectedMark: getComputedStyle(node, '::after').height,
  });
  const scrollStyle = node => ({
    width: getComputedStyle(node, '::-webkit-scrollbar').width,
    arrow: getComputedStyle(node, '::-webkit-scrollbar-button').display,
    thumb: getComputedStyle(node, '::-webkit-scrollbar-thumb').backgroundColor,
    radius: getComputedStyle(node, '::-webkit-scrollbar-thumb').borderRadius,
    nativeWidth: getComputedStyle(node).scrollbarWidth,
    nativeColor: getComputedStyle(node).scrollbarColor,
  });
  const theme = async name => {
    await change(bench, { type: 'setSettings', settings: { ...(await state()).data.settings, islandTheme: name } });
    await wait(async () => await bench.locator('.workbench').getAttribute('data-theme') === name, '载入 ' + name);
  };
  const checkThumb = style => {
    assert.equal(style.width, '10px');
    assert.equal(style.arrow, 'none');
    assert.equal(style.radius, '999px');
    assert.notEqual(style.thumb, 'rgba(0, 0, 0, 0)');
    assert.equal(style.nativeWidth, 'auto');
    assert.equal(style.nativeColor, 'auto');
  };
  report.tabChrome = {};
  report.scrollChrome = {};
  await theme('rice');
  await template.click();
  await bench.mouse.move(2, 2);
  report.tabChrome.mouse = await template.evaluate(focusStyle);
  assert.deepEqual(report.tabChrome.mouse, { focused: true, keyboard: false, outline: 'none', label: 'none', selectedMark: '2px' });
  await shot(bench, 'settings-chrome-mouse-rice');
  await template.press('ArrowRight');
  await dock.press('ArrowLeft');
  report.tabChrome.keyboard = await template.evaluate(focusStyle);
  assert.deepEqual(report.tabChrome.keyboard, { ...report.tabChrome.mouse, keyboard: true, label: 'underline' });
  await shot(bench, 'settings-chrome-keyboard-rice');
  await dock.click();
  assert.equal((await dock.evaluate(focusStyle)).keyboard, false);
  pass('鼠标点击设置标签并离开后仅保留选中线，方向键保留焦点并显示文字下划线，再点击回到鼠标样式');

  for (const name of ['rice', 'graphite']) {
    await theme(name);
    await template.click();
    await bench.mouse.move(2, 2);
    const areas = {
      page: bench.locator('.workbench-settings'),
      navigation: tabs,
      templateList: bench.locator('.template-library .template-options'),
    };
    const sample = report.scrollChrome[name] = {};
    for (const [key, area] of Object.entries(areas)) {
      assert.equal(await area.count(), 1);
      sample[key] = await area.evaluate(scrollStyle);
      checkThumb(sample[key]);
    }
    await tabs.getByRole('tab', { name: '外观', exact: true }).click();
    await bench.getByRole('button', { name: '排序', exact: true }).click();
    await bench.mouse.move(2, 2);
    const order = bench.locator('.appearance-order-scroll');
    sample.order = await order.evaluate(scrollStyle);
    checkThumb(sample.order);
    assert.equal(sample.page.thumb, sample.order.thumb);
    await bench.getByRole('button', { name: '完成', exact: true }).click();
  }
  assert.notEqual(report.scrollChrome.rice.page.thumb, report.scrollChrome.graphite.page.thumb);
  pass('外层页面、横向标签、模板列表和外观排序列表使用相同的圆头滑块；石墨和生宣分别读取主题颜色');

  const host = windowFor('悬笺 · 纸笺中心');
  probe('resize', host.hwnd, Math.round(620 * host.dpi / 96), Math.round(560 * host.dpi / 96));
  await wait(async () => await bench.evaluate(() => Math.abs(innerWidth - 620) <= 2), '窄窗尺寸');
  await tabs.getByRole('tab', { selected: true }).press('End');
  const last = tabs.getByRole('tab', { name: '数据与备份', exact: true });
  await wait(async () => await last.evaluate(el => {
    const box = el.getBoundingClientRect(); const nav = el.parentElement.getBoundingClientRect();
    return box.right <= nav.right + 1 && box.left >= nav.left - 1 && document.activeElement === el;
  }), '尾部键盘焦点在可见区域');
  await shot(bench, 'settings-chrome-keyboard-graphite-narrow');
  await bench.emulateMedia({ forcedColors: 'active' });
  try {
    assert.equal((await last.evaluate(focusStyle)).label, 'underline');
    assert.equal(await last.evaluate(el => getComputedStyle(el, '::after').forcedColorAdjust), 'none');
    assert.notEqual((await tabs.evaluate(scrollStyle)).arrow, 'none');
    assert.equal((await tabs.evaluate(scrollStyle)).nativeWidth, 'auto');
    await shot(bench, 'settings-chrome-high-contrast');
  } finally { await bench.emulateMedia({ forcedColors: null }); }
  pass('窄窗 End 导航带出最后一个页签，强制对比色保留键盘提示并使用系统滚动条');
};
