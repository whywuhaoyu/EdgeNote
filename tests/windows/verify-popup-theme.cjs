const assert = require('node:assert/strict');

module.exports = async function verifyPopupTheme({ main, invoke, state, change, wait, shot, pass, windowFor, getPage, day, report }) {
  const palette = { id: 'popup-night', name: '深海青', colors: {
    paper: '#18243A', ink: '#EAF4FF', button: '#31CBDB', buttonText: '#101C2B', surface: '#22324A',
  } };
  const settings = (await state()).data.settings;
  await change(main, { type: 'setSettings', settings: {
    ...settings, islandTheme: 'custom', activeNamedPalette: palette.id, namedPalettes: [palette],
    // 同一个自定义主题槽还留有另一张浅色纸，首次绘制须优先使用当前命名方案。
    islandPalette: { custom: { paper: '#F7F1E6', ink: '#302822' } },
  } });
  await main.context().addInitScript(() => {
    const selector = { workbench: '.workbench', note: '.note-window', reminders: '.reminder-app' }[
      new URLSearchParams(location.search).get('view')
    ];
    if (!selector) return;
    const samples = window.popupThemeFrames = [];
    function sample() {
      const node = document.querySelector(selector);
      if (!node) return;
      const style = getComputedStyle(node);
      const paper = style.getPropertyValue('--island-paper').trim().toUpperCase();
      const tone = node.dataset.tone;
      if (paper === samples.at(-1)?.paper && tone === samples.at(-1)?.tone) return;
      samples.push({ paper, tone, ms: Math.round(performance.now()) });
    }
    new MutationObserver(sample).observe(document, { subtree: true, childList: true, attributes: true });
    function paint() { sample(); requestAnimationFrame(paint); }
    requestAnimationFrame(paint);
  });
  report.popupThemeFrames = {};
  async function inspect(view, title, ready) {
    const page = await getPage(view);
    await wait(() => windowFor(title), title + '已显示原生窗口');
    await ready(page).waitFor();
    await wait(() => page.evaluate(() => window.popupThemeFrames?.at(-1)?.tone === 'dark'), title + '使用深色配色');
    report.popupThemeFrames[view] = await page.evaluate(() => window.popupThemeFrames);
    await shot(page, 'popup-theme-' + view);
    return page;
  }

  await invoke(main, 'open_workbench', { section: 'all' });
  await inspect('workbench', '悬笺 · 纸笺中心', page => page.locator('[data-entry-id="pending"]'));
  await invoke(main, 'open_note_window', { id: 'pending', generation: (await state()).generation });
  const note = await inspect('note', '悬笺 · 正文编辑', page => page.locator('.note-heading-title'));
  await note.getByRole('button', { name: '关闭窗口', exact: true }).click();
  await wait(() => !windowFor('悬笺 · 正文编辑'), '正文窗口已关闭');
  await change(main, { type: 'saveEntry', id: 'popup-due', expectedRevision: null, kind: 'task', categoryId: null,
    text: '到期提醒配色', schedule: { date: day(), time: '00:00', repeat: 'none', remind: true } });
  await inspect('reminders', '悬笺 · 提醒', page => page.getByTestId('reminder-popup-due'));

  for (const [view, frames] of Object.entries(report.popupThemeFrames)) {
    assert.ok(frames.length && frames.every(frame => frame.tone === 'dark' && frame.paper === palette.colors.paper),
      view + ' 从首次渲染起必须使用当前命名配色：' + JSON.stringify(frames));
  }
  pass('纸笺中心、独立正文、到期提醒从首次页面绘制到数据就绪均使用当前命名配色');
};
