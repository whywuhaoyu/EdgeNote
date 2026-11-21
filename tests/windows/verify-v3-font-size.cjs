const assert = require('node:assert/strict');

module.exports = async function verifyFontSize({
  main, bench, invoke, state, wait, shot, pass, probe, windowFor, restart, getPage, report,
}) {
  const openFontSettings = async () => {
    await bench.getByRole('tab', { name: '外观', exact: true }).click();
    await bench.getByRole('group', { name: '外观对象', exact: true })
      .getByRole('button', { name: '字体', exact: true }).click();
  };
  const openSettings = async () => {
    await invoke(main, 'open_workbench', { section: 'settings' });
    bench = await getPage('workbench');
    await openFontSettings();
  };
  const fontControl = () => bench.getByRole('combobox', { name: '界面字号', exact: true });
  const reset = () => bench.getByRole('button', { name: '恢复默认字号', exact: true });
  const readSize = locator => locator.evaluate(element => parseFloat(getComputedStyle(element).fontSize));
  const closeTo = (actual, expected) => Math.abs(actual - expected) < .05;
  const hasSaved = async percentage => {
    const snapshot = await state();
    return (snapshot.data.settings.uiFontScale ?? 100) === percentage && snapshot.revision === snapshot.savedRevision;
  };
  const expectSize = async (locator, baseline, percentage, label) => {
    await wait(async () => closeTo(await readSize(locator), baseline * percentage / 100), label);
  };
  const preview = () => bench.locator('.typography-preview strong');
  const capsuleText = () => main.locator('.island-capsule-text').first();

  await openFontSettings();
  assert.equal(await fontControl().inputValue(), '100');
  assert(await reset().isDisabled());
  const previewFont = await readSize(preview());
  assert.equal(previewFont, 21);
  assert.deepEqual(await fontControl().locator('option').evaluateAll(nodes => nodes.map(node => Number(node.value))),
    [90, 95, 100, 105, 110, 115, 120]);
  await expectSize(capsuleText(), 14, 100, '老库岛字号保持默认');
  await shot(bench, 'font-size-100-settings');
  await fontControl().selectOption('90');
  await wait(() => hasSaved(90), '字号 90% 已写盘');
  await expectSize(preview(), previewFont, 90, '预览字号 90%');
  await expectSize(capsuleText(), 14, 90, '收起岛字号 90%');
  assert(!(await reset().isDisabled()));
  await shot(bench, 'font-size-90-settings');
  pass('旧数据默认 100%，七档字号下拉可用，预览和收起快捷面板随设置同步缩小');

  await fontControl().selectOption('120');
  await wait(() => hasSaved(120), '字号 120% 已写盘');
  await expectSize(preview(), previewFont, 120, '预览字号 120%');
  await expectSize(capsuleText(), 14, 120, '收起岛字号 120%');
  await shot(bench, 'font-size-120-settings');
  await bench.getByRole('button', { name: '返回纸笺中心', exact: true }).click();
  const entry = bench.locator('[data-entry-id="paper-a"]');
  await expectSize(entry.locator('.entry-open strong'), 14, 120, '事务面板列表字号 120%');
  await expectSize(entry.locator('.entry-summary'), 13, 120, '事务面板正文摘要字号 120%');
  await shot(bench, 'font-size-120-workbench');

  const original = await wait(() => windowFor('悬笺 · 纸笺中心'), '工作台原生窗口');
  probe('resize', original.hwnd, Math.round(700 * original.dpi / 96), Math.round(520 * original.dpi / 96));
  await wait(() => bench.evaluate(() => innerWidth <= 704 && innerHeight <= 524), '700px 窄窗口');
  const controlEdges = await bench.locator('.workbench-titlebar').evaluate(header => {
    const area = header.getBoundingClientRect();
    return [...header.querySelectorAll('button')].filter(button => button.getClientRects().length).map(button => {
      const rect = button.getBoundingClientRect();
      return rect.left >= area.left && rect.right <= area.right;
    });
  });
  assert(controlEdges.length > 2 && controlEdges.every(Boolean), '字号 120% 时窄窗按钮完整');
  await shot(bench, 'font-size-120-narrow');

  await entry.locator('.entry-desktop').click();
  const note = await getPage('note');
  const noteTitle = note.locator('.note-heading-title');
  await expectSize(noteTitle, 17.5, 120, '正文窗口标题字号 120%');
  await shot(note, 'font-size-120-note');
  await invoke(note, 'close_aux_window');
  await invoke(bench, 'close_aux_window');

  const app = main.getByTestId('app');
  await main.getByTestId('capsule').dispatchEvent('mouseover', { relatedTarget: null });
  await wait(async () => await app.getAttribute('data-mode') === 'peek', '悬停展开事务面板');
  await expectSize(main.locator('.island-event button').first(), 13, 120, '展开面板事项字号 120%');
  const frame = await wait(() => {
    const native = windowFor('悬笺 EdgeNote');
    return native?.width === Math.round(576 * native.dpi / 96) &&
      native?.height === Math.round(510 * native.dpi / 96) && native;
  }, '字号 120% 保持展开面板的原生窗口几何');
  report.fontSizeFrame = frame;
  await shot(main, 'font-size-120-expanded');
  pass('大字号用于事务面板、窄窗口、桌面便签及展开纸笺岛，展开窗保持原生尺寸');

  main = await restart();
  await expectSize(capsuleText(), 14, 120, '重启后收起岛恢复 120%');
  await openSettings();
  assert.equal(await fontControl().inputValue(), '120');
  await reset().click();
  await wait(() => hasSaved(100), '字号恢复 100% 后写盘');
  await expectSize(preview(), previewFont, 100, '恢复默认字号后预览');
  await expectSize(capsuleText(), 14, 100, '恢复默认字号后纸笺岛同步');
  assert(await reset().isDisabled());
  pass('重启保留字号选择，恢复默认字号后设置和真实界面同步回到 100%');
};
