// @author why
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { isolatedSnapshotPath, withSnapshotSharingFailure } = require('./verify-v3-paper.cjs');

module.exports = async function verifySettingsPolish(kit) {
  let { main, bench } = kit;
  const { invoke, state, change, wait, shot, pass, restart, getPage, probe, windowFor, report } = kit;
  const button = (root, name) => root.getByRole('button', { name, exact: true });
  const settings = async () => (await state()).data.settings;
  const save = async patch => {
    await change(main, { type: 'setSettings', settings: { ...await settings(), ...patch } });
    await wait(async () => { const s = await state(); return s.savedRevision === s.revision && !s.saveError; }, '设置落盘');
  };
  const object = name => button(bench.getByRole('group', { name: '外观对象', exact: true }), name).click();
  const appearance = () => bench.getByRole('tab', { name: '外观', exact: true }).click();
  const size = async (width, height) => {
    const host = windowFor('悬笺 · 纸笺中心');
    assert.ok(host);
    probe('resize', host.hwnd, Math.round(width * host.dpi / 96), Math.round(height * host.dpi / 96));
    await wait(() => bench.evaluate(width => Math.abs(innerWidth - width) <= 2, width), '真实窗宽 ' + width);
  };
  const scrollBottom = () => bench.locator('.workbench-settings').evaluate(node => { node.scrollTop = node.scrollHeight; });
  const setNumber = async (name, value) => {
    const input = bench.getByRole('spinbutton', { name, exact: true });
    await input.fill(String(value));
    await input.press('Enter');
  };

  await appearance();
  await object('悬笺球');
  const studio = bench.locator('.ball-preset-settings');
  await studio.locator('summary').click();
  await button(studio, 'JSON 编辑').click();
  const json = studio.getByRole('textbox', { name: '方案 JSON', exact: true });
  const design = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../docs/ball-design/examples/quiet-jade.json'), 'utf8'));
  design.name = '布局验收细环';
  await json.fill(JSON.stringify(design, null, 2));
  await button(studio, '验证并预览').click();
  await studio.getByRole('group', { name: '方案预览与保存' }).waitFor();
  const name = studio.getByRole('textbox', { name: '方案名称', exact: true });
  await name.fill('往返保留球面草稿');
  await json.evaluate(node => node.scrollIntoView({ block: 'center' }));
  await button(bench, '调整悬笺球不透明度').click();
  await wait(() => bench.evaluate(() => document.activeElement?.id === 'appearance-ball-opacity'), '直达球不透明度并置焦');
  await setNumber('悬笺球不透明度数值', 83);
  const opacityReturn = bench.locator('.opacity-return');
  await opacityReturn.click();
  await wait(() => name.isVisible(), '返回球面编辑');
  assert.equal(await name.inputValue(), '往返保留球面草稿');
  assert.equal(JSON.parse(await json.inputValue()).name, design.name);
  await wait(async () => (await settings()).surfaceOpacities.ball === 83, '不透明度已保存');
  pass('材质直达对应不透明度并置焦，保存返回后球面 JSON、名称和预览仍在');

  const sticky = [];
  for (const [width, height, scale] of [[1060, 760, 100], [700, 520, 100], [700, 520, 120]]) {
    await save({ uiFontScale: scale });
    await size(width, height);
    await scrollBottom();
    const metrics = await bench.locator('.settings-sticky-bar').evaluate(node => {
      const r = node.getBoundingClientRect();
      const tabs = [...node.querySelectorAll('[role=tab]')].map(n => n.getBoundingClientRect().top);
      const titlebarBottom = document.querySelector('.workbench-titlebar').getBoundingClientRect().bottom;
      return { top: r.top, bottom: r.bottom, height: r.height, titlebarBottom, rows: new Set(tabs.map(Math.round)).size,
        noBodyOverflow: document.documentElement.scrollWidth <= innerWidth + 1 };
    });
    assert.ok(metrics.top >= 39 && metrics.bottom < height - 100, JSON.stringify(metrics));
    assert.ok(Math.abs(metrics.top - metrics.titlebarBottom) <= 1, '常驻导航顶端应贴住标题栏');
    assert.equal(metrics.rows, 1, '一级导航单行');
    assert.ok(metrics.noBodyOverflow);
    await bench.getByRole('tab', { name: '外观', exact: true }).focus();
    await bench.getByRole('tab', { name: '外观', exact: true }).press('End');
    const activeTab = bench.getByRole('tab', { selected: true });
    assert.equal(await activeTab.innerText(), '纸笺模板');
    const visible = await activeTab.evaluate(node => {
      const r = node.getBoundingClientRect(), parent = node.parentElement.getBoundingClientRect();
      return r.left >= parent.left - 1 && r.right <= parent.right + 1;
    });
    assert.ok(visible, '键盘选中项滚入视野');
    await activeTab.press('Home');
    await appearance();
    await object('悬笺球');
    await scrollBottom();
    await shot(bench, `settings-sticky-${width}-${scale}`);
    sticky.push({ width, windowHeight: height, scale, ...metrics });
  }
  report.settingsSticky = sticky;
  pass('长设置页一级导航与保存状态常驻，700窄窗和120%字号单行导航、键盘选中项可见');

  await save({ uiFontScale: 100 });
  await size(1060, 760);
  await object('纸笺面板');
  await save({ dock: 'top', islandExpandTrigger: 'click' });
  const app = main.getByTestId('app');
  if (await app.getAttribute('data-mode') === 'compact') await main.getByTestId('capsule').dispatchEvent('click');
  await wait(async () => await app.getAttribute('data-mode') === 'peek', '桌面面板真实展开');
  const pin = button(main, '固定展开');
  if (await pin.isVisible()) await pin.dispatchEvent('click');
  const heights = [];
  const nativeHeights = [];
  for (const value of [320, 510, 900]) {
    await setNumber('纸笺面板高度数值', value);
    await wait(async () => (await settings()).islandPanelHeight === value, '面板高度保存 ' + value);
    const h = await bench.locator('.island-preview-expanded').evaluate(node => node.getBoundingClientRect().height);
    heights.push(h);
    const native = await wait(() => {
      const f = windowFor('悬笺 EdgeNote');
      if (!f) return null;
      const pixels = Math.round(value * f.dpi / 96);
      return value < 900 ? f.height === pixels && f : f.height <= pixels && f.height > 510 * f.dpi / 96 && f;
    }, '实际桌面面板同步高度 ' + value);
    nativeHeights.push({ requested: value, actualPixels: native.height, dpi: native.dpi });
    await shot(bench, 'panel-height-' + value);
  }
  assert.ok(heights[0] < heights[1] && heights[1] < heights[2], JSON.stringify(heights));
  report.previewHeights = heights;
  report.nativePanelHeights = nativeHeights;
  pass('面板高度在纸笺面板页调整，320/510/900三个尺寸分别保存并呈现递增预览');

  const image = await bench.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 160; c.height = 90;
    const g = c.getContext('2d'); g.fillStyle = '#CA8642'; g.fillRect(0, 0, 80, 90);
    g.fillStyle = '#367E87'; g.fillRect(80, 0, 80, 90);
    return c.toDataURL('image/jpeg', .84);
  });
  for (const opacity of [45, 0]) {
    await save({ backgroundImage: { dataUrl: image, opacity } });
    await wait(async () => await main.getByTestId('island-feed').getByTestId('window-wallpaper').count() === (opacity ? 1 : 0), '实际桌面面板图片层同步');
    for (const target of ['纸笺面板', '纸笺中心']) {
      await object(target);
      const preview = bench.locator(target === '纸笺中心' ? '.workbench-material-sample-body' : '.island-preview-expanded');
      const layer = preview.getByTestId('window-wallpaper');
      assert.equal(await layer.count(), opacity ? 1 : 0);
      if (opacity) assert.equal(await layer.evaluate(node => getComputedStyle(node).opacity), '0.45');
      await shot(bench, `wallpaper-${target === '纸笺中心' ? 'center' : 'panel'}-${opacity}`);
    }
  }
  await save({ backgroundImage: { dataUrl: image, opacity: 45 } });
  await object('纸笺面板');
  await button(bench.getByRole('group', { name: '预览状态', exact: true }), '预览快记').click();
  assert.equal(await bench.locator('.island-preview-expanded').getByTestId('window-wallpaper').count(), 0);
  await button(bench.getByRole('group', { name: '预览状态', exact: true }), '预览展开').click();
  await bench.emulateMedia({ forcedColors: 'active' });
  await main.emulateMedia({ forcedColors: 'active' });
  assert.equal(await bench.locator('.island-preview-expanded').getByTestId('window-wallpaper').evaluate(node => getComputedStyle(node).display), 'none');
  assert.equal(await main.getByTestId('island-feed').getByTestId('window-wallpaper').evaluate(node => getComputedStyle(node).display), 'none');
  await object('纸笺中心');
  assert.equal(await bench.locator('.workbench-material-sample-body').getByTestId('window-wallpaper').evaluate(node => getComputedStyle(node).display), 'none');
  await shot(bench, 'wallpaper-forced-colors');
  await bench.emulateMedia({ forcedColors: 'none' });
  await main.emulateMedia({ forcedColors: 'none' });
  await save({ backgroundImage: undefined });
  pass('面板与中心预览复用共享背景图片，45%、0%、移除和快记的显示范围与真实窗口一致');

  await object('悬笺球');
  await studio.locator('summary').click();
  await button(studio, 'JSON 编辑').click();
  await json.fill(JSON.stringify(design, null, 2));
  await button(studio, '验证并预览').click();
  await name.fill('重置失败保留草稿');
  const before = await settings();
  await button(bench, '重置外观设置').click();
  const dialog = bench.getByRole('dialog');
  await button(dialog, '取消').click();
  assert.deepEqual(await settings(), before);
  await button(bench, '重置外观设置').click();
  await dialog.press('Escape');
  assert.deepEqual(await settings(), before);
  await withSnapshotSharingFailure(isolatedSnapshotPath(), wait, async () => {
    await button(bench, '重置外观设置').click();
    await button(dialog, '重置外观').click();
    await wait(() => bench.locator('.settings-save-state[data-state=error]').isVisible(), '真实拒写反馈常驻');
    assert.deepEqual(await settings(), before);
    assert.equal(await name.inputValue(), '重置失败保留草稿');
    await studio.getByRole('group', { name: '方案预览与保存' }).waitFor();
    await scrollBottom();
    await shot(bench, 'appearance-reset-write-failure');
    await button(bench.getByRole('alertdialog'), '知道了').click();
  });
  await button(bench, '重置外观设置').click();
  await shot(bench, 'appearance-reset-confirm');
  await button(dialog, '重置外观').click();
  await wait(async () => (await settings()).floatingIslandSize === 56 && (await settings()).islandPanelHeight === 510, '确认后恢复外观');
  await wait(async () => !(await settings()).activeBallDesign, '恢复默认圆球');
  assert.deepEqual((await settings()).ballDesigns ?? [], before.ballDesigns ?? []);
  assert.deepEqual((await settings()).namedPalettes ?? [], before.namedPalettes ?? []);
  await bench.locator('.island-ball-preview-settings').getByText(/没有动效|未设置动效|静态/).first().waitFor();
  await save({ reducedMotion: true });
  await bench.locator('.island-ball-preview-settings').getByText(/减少动效/).first().waitFor();
  await shot(bench, 'ball-animation-unavailable');
  pass('全局重置取消与Esc保留设置，确认后落盘恢复默认且保留方案库，静态与减少动效有具体反馈');

  const expected = await settings();
  main = await restart();
  await invoke(main, 'open_workbench', { section: 'settings' });
  bench = await getPage('workbench');
  assert.deepEqual(await settings(), expected);
  pass('正常退出重开后面板尺寸、配色与球面方案库和全部设置保留');
};
