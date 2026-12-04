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
  const tabs = () => bench.getByRole('tablist', { name: '偏好设置分类' });
  const initialOrder = ['通用', '纸笺模板', '停靠', '外观', 'AI', '运行', '数据与备份'];

  await tabs().getByRole('tab', { name: '通用', exact: true }).waitFor();
  assert.deepEqual(await tabs().getByRole('tab').allTextContents(), initialOrder);
  const template = tabs().getByRole('tab', { name: '纸笺模板', exact: true });
  const dock = tabs().getByRole('tab', { name: '停靠', exact: true });
  await template.hover();
  assert.equal(await template.locator('.settings-tab-label').evaluate(node => getComputedStyle(node).translate), '0px -2px');
  const from = await template.boundingBox();
  const to = await dock.boundingBox();
  await bench.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await bench.mouse.down();
  await bench.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await dock.locator('xpath=self::*[@data-sort-drop="after"]').waitFor();
  await bench.mouse.up();
  const draggedOrder = ['通用', '停靠', '纸笺模板', '外观', 'AI', '运行', '数据与备份'];
  await wait(async () => (await settings()).settingsSectionOrder?.[2] === 'templates', '拖动设置分类已保存');
  assert.deepEqual(await tabs().getByRole('tab').allTextContents(), draggedOrder);
  assert.equal(await tabs().getByRole('tab', { selected: true }).innerText(), '通用');
  await template.press('ArrowRight');
  assert.equal(await tabs().getByRole('tab', { selected: true }).innerText(), '外观');
  await template.click();
  await bench.getByRole('region', { name: '纸笺模板' }).waitFor();
  await shot(bench, 'settings-tab-dragged');
  await template.press('Alt+ArrowLeft');
  await wait(async () => (await settings()).settingsSectionOrder?.[1] === 'templates', '键盘设置分类已保存');
  assert.deepEqual(await tabs().getByRole('tab').allTextContents(), initialOrder);
  pass('模板默认第二，悬停上浮并可直接拖动，拖动不切页，键盘可调回');

  await appearance();
  await object('悬笺球');
  const studio = bench.locator('.ball-preset-settings');
  const expandStudio = async () => {
    if (!await studio.locator('details.ball-preset-custom').evaluate(node => node.open)) {
      await studio.locator('details.ball-preset-custom > summary').click();
    }
  };
  await expandStudio();
  await button(studio, 'JSON 编辑').click();
  const json = studio.getByRole('textbox', { name: '方案 JSON', exact: true });
  const design = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../docs/ball-design/examples/quiet-jade.json'), 'utf8'));
  design.name = '布局验收细环';
  await json.fill('汉'.repeat(349526));
  const jsonError = studio.locator('.ball-preset-json .island-setting-hint');
  await jsonError.waitFor();
  assert.equal(await json.getAttribute('aria-invalid'), 'true');
  assert.equal(await json.getAttribute('aria-describedby'), await jsonError.getAttribute('id'));
  await json.fill(JSON.stringify(design, null, 2));
  assert.equal(await json.getAttribute('aria-describedby'), null);
  await button(studio, '验证并预览').click();
  await studio.getByRole('group', { name: '方案预览与保存' }).waitFor();
  const name = studio.getByRole('textbox', { name: '方案名称', exact: true });
  await name.fill('名'.repeat(33));
  const nameError = studio.locator('.ball-preset-result > .island-setting-hint');
  await nameError.waitFor();
  assert.equal(await name.getAttribute('aria-invalid'), 'true');
  assert.equal(await name.getAttribute('aria-describedby'), await nameError.getAttribute('id'));
  await name.fill('往返保留球面草稿');
  assert.equal(await name.getAttribute('aria-describedby'), null);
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
    assert.equal(await activeTab.innerText(), '数据与备份');
    const visible = await activeTab.evaluate(node => {
      const r = node.getBoundingClientRect(), parent = node.parentElement.getBoundingClientRect();
      return r.left >= parent.left - 1 && r.right <= parent.right + 1;
    });
    assert.ok(visible, '键盘选中项滚入视野');
    await activeTab.press('Home');
    await appearance();
    await object('悬笺球');
    const plugin = bench.getByRole('region', {name:'球内动效',exact:true});
    const cards = plugin.locator('[data-effect-choice]');
    await cards.first().waitFor();
    assert.equal(await cards.count(), 8);
    await cards.first().focus();
    await cards.first().press('Home');
    await cards.first().press('ArrowDown');
    const selectedCard = cards.and(plugin.locator('[aria-pressed=true]'));
    assert.equal(await selectedCard.evaluate(node => document.activeElement === node && node.tabIndex === 0), true);
    await plugin.locator('.ball-effect-detail').scrollIntoViewIfNeeded();
    await wait(async () => plugin.evaluate(element => {
      const edge = element.getBoundingClientRect();
      const controls = element.querySelectorAll('.ball-effect-detail select, .ball-effect-detail button, .ball-effect-swatch, .ball-motif-tuning input, .ball-motif-tuning button');
      return controls.length >= 10 && [...controls].every(control => {
        const rect = control.getBoundingClientRect();
        return rect.width > 0 && rect.left >= edge.left - 1 && rect.right <= edge.right + 1;
      }) && document.documentElement.scrollWidth <= innerWidth + 1;
    }), '插件库所有按钮均在窗口内');
    await shot(bench, `ball-effect-library-${width}-${scale}`, 'allow');
    await scrollBottom();
    await shot(bench, `settings-sticky-${width}-${scale}`);
    sticky.push({ width, windowHeight: height, scale, ...metrics });
  }
  report.settingsSticky = sticky;
  pass('长设置页一级导航与保存状态常驻，700窄窗和120%字号单行导航、键盘选中项可见');

  for (const [width, height, scale] of [[1060, 760, 100], [700, 520, 120]]) {
    await save({ uiFontScale: scale });
    await size(width, height);
    for (const [target, grid, name] of [
      ['纸笺岛', '.island-display-options', 'island'],
      ['纸笺面板', '.quick-panel-controls', 'panel'],
    ]) {
      await object(target);
      const cards = await bench.locator(grid).evaluate(node => [...node.children].map(card => {
        const box = card.getBoundingClientRect();
        const title = card.querySelector('h2').getBoundingClientRect();
        return { x: box.left, top: box.top, bottom: box.bottom, inset: title.top - box.top };
      }));
      assert.ok(cards.every(card => Math.abs(cards[0].inset - card.inset) <= 1), JSON.stringify(cards));
      assert.ok(cards.every(card => Math.abs(card.top - cards[0].top) > 1 || Math.abs(card.bottom - cards[0].bottom) <= 1));
      if (name === 'island' && width === 1060) {
        const headers = await bench.locator('.island-appearance-preview-row').evaluate(node => {
          const left = node.querySelector('.island-preview-header strong').getBoundingClientRect();
          const right = node.querySelector('.island-motion-heading h2').getBoundingClientRect();
          return [left.top, right.top];
        });
        assert.ok(Math.abs(headers[0] - headers[1]) <= 1, JSON.stringify(headers));
      }
      await shot(bench, `settings-aligned-${name}-${width}-${scale}`);
    }
  }
  pass('纸笺岛与纸笺面板的卡片标题等距，同排卡片等高，宽窗预览和动效标题对齐');

  await save({ uiFontScale: 100 });
  await size(1060, 760);
  await object('纸笺面板');
  await save({ dock: 'top', islandExpandTrigger: 'click' });
  const app = main.getByTestId('app');
  if (await app.getAttribute('data-mode') === 'compact') await main.getByTestId('capsule').dispatchEvent('click');
  await wait(async () => await app.getAttribute('data-mode') === 'peek', '桌面面板真实展开');
  const pin = button(main, '固定展开');
  if (await pin.isVisible()) await pin.dispatchEvent('click');
  const displayCategories = bench.getByRole('combobox', { name: '展示分类', exact: true });
  const directory = bench.getByRole('combobox', { name: '全部分类入口', exact: true });
  const panelTabs = main.getByRole('tablist', { name: '纸笺面板分类' });
  const panelDirectory = button(main, '全部分类');
  await setNumber('显示分类数量', 1);
  await wait(async () => (await settings()).islandPanelCategoryLimit === 1 && await panelTabs.getByRole('tab').count() === 2,
    '设置数量同步到实窗');
  await displayCategories.selectOption('selected');
  const chosenCategory = bench.getByRole('checkbox', { name: '工作台账', exact: true });
  await chosenCategory.click();
  await wait(async () => (await settings()).islandPanelCategoryIds?.includes('work') &&
    await chosenCategory.isChecked() && await panelTabs.getByRole('tab', { name: '工作台账', exact: true }).isVisible(),
    '设置指定分类同步到实窗');
  await directory.selectOption('hide');
  await wait(async () => !await panelDirectory.isVisible(), '隐藏入口同步到实窗');
  await shot(bench, 'settings-panel-selected-categories');
  await displayCategories.selectOption('all');
  await directory.selectOption('show');
  await wait(async () => (await settings()).islandPanelCategoryMode === 'all' &&
    await panelTabs.getByRole('tab').count() > 2 && await panelDirectory.isVisible(), '设置全量和始终显示同步到实窗');
  pass('外观页可设置数量、自选分类、全部分类和目录开关，保存后同步到桌面面板');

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
  await expandStudio();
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
  assert.equal((await settings()).islandPanelCategoryMode, 'auto');
  assert.equal((await settings()).islandPanelCategoryDirectory, 'auto');
  assert.equal((await settings()).islandPanelCategoryLimit, undefined);
  assert.deepEqual((await settings()).ballDesigns ?? [], before.ballDesigns ?? []);
  assert.deepEqual((await settings()).namedPalettes ?? [], before.namedPalettes ?? []);
  const previewSettings = bench.locator('.island-ball-preview-settings');
  await button(previewSettings, '播放动效').click();
  await button(previewSettings, '播放动效').click();
  const glaze = previewSettings.locator('.ball-glaze-rim');
  assert.equal(await glaze.count(), 1, '重播只绘制一层釉光');
  assert.equal(await glaze.evaluate(node => getComputedStyle(node, '::before').animationName), 'ball-glaze-turn');
  const effects = bench.getByRole('region', { name: '球内动效', exact: true });
  async function mixAndRestore() {
    await button(effects, '应用动效').click();
    await wait(async () => Boolean((await settings()).activeBallDesign?.design.motionMix), '默认球的混搭已启用');
    await glaze.waitFor({ state: 'detached' });
    await button(effects, '恢复原动效').click();
    await wait(async () => !(await settings()).activeBallDesign?.design.motionMix, '混搭已移除');
  }
  await mixAndRestore();
  assert.equal((await settings()).activeBallDesign, undefined, '默认底图恢复后移除临时包装');
  await glaze.waitFor();
  await effects.getByLabel('应用范围').selectOption('deadline');
  await button(effects, '应用动效').click();
  await wait(async () => Boolean((await settings()).activeBallDesign?.design.motionMix?.states?.deadline), '只为临期配置动效');
  await button(effects, '恢复此状态').click();
  await wait(async () => !(await settings()).activeBallDesign, '移除唯一例外后还原默认球面');
  await glaze.waitFor();
  await effects.getByLabel('应用范围').selectOption('all');
  const blank = { format: 'edgenote.ball-design', version: 1, name: '当前球面', layers: [] };
  await change(bench, { type: 'saveBallDesign', id: 'qa-plain', design: blank, activate: true });
  await glaze.waitFor({ state: 'detached' });
  await mixAndRestore();
  assert.deepEqual((await settings()).activeBallDesign, { id: 'qa-plain', design: blank });
  assert.equal(await glaze.count(), 0, '与临时包装同名的个人静态方案仍然静止');
  await change(bench, { type: 'applyBallDesign' });
  await glaze.waitFor();
  pass('默认纸面及同名的个人静态方案分别混搭、恢复后，各自保留原始动效');
  await save({ reducedMotion: true });
  await previewSettings.getByText(/减少动效/).first().waitFor();
  assert.equal(await glaze.evaluate(node => getComputedStyle(node, '::before').animationName), 'none');
  await shot(bench, 'ball-animation-unavailable');
  pass('全局重置取消与Esc保留设置，确认后恢复默认釉光并保留方案库，减少动效停止高光移动');

  await template.press('Alt+ArrowRight');
  await wait(async () => (await settings()).settingsSectionOrder?.[2] === 'templates', '重启前保存非默认顺序');
  const expected = await settings();
  main = await restart();
  await invoke(main, 'open_workbench', { section: 'settings' });
  bench = await getPage('workbench');
  assert.deepEqual(await settings(), expected);
  await tabs().getByRole('tab', { name: '通用', exact: true }).waitFor();
  assert.deepEqual(await tabs().getByRole('tab').allTextContents(), draggedOrder);
  pass('正常退出重开后设置分类拖动顺序、面板尺寸、配色与球面方案库保留');
};
