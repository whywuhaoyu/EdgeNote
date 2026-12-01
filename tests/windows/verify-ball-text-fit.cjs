const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

module.exports = async function verifyBallTextFit({ main, bench, state, change, wait, shot, pass, probe, windowFor, getPid, report, run }) {
  report.scope = 'windows-ball-text-fit';
  const ball = main.getByTestId('floating-island-ball');
  const titles = ['每周四完成周报发给张总', 'ReviewWithoutSpacesAtTheEndOfTheWeek', '🪷🌟👩‍💻📅每周整理复盘资料'];
  const settings = async patch => change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, ...patch } });
  const tomorrow = new Date(Date.now() + 86400000);
  const date = d => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(x => String(x).padStart(2, '0')).join('-');
  const categoryId = (await state()).data.defaultCategories.task;
  const add = (id, text, day = tomorrow, time = '09:10') => change(main, { type: 'saveEntry', id, kind: 'task', categoryId,
    expectedRevision: null, text, schedule: { date: date(day), time, repeat: 'none', remind: false } });
  const titleState = { content: 'title', icon: 'note' };
  const design = { format: 'edgenote.ball-design', version: 1, name: '青白釉圆面排字验收',
    base: { showSurface: false, display: 'smart', emptyMode: 'next', autoShape: false },
    layout: { icon: { x: 50, y: 44, scale: .95, color: '#17333A' }, readout: { x: 50, y: 53, scale: 1, color: '#17333A' } },
    layers: [{ id: 'surface', geometry: { kind: 'ellipse', cx: 50, cy: 50, rx: 46, ry: 46 }, paint: { type: 'solid', color: '#DAECE7' } }],
    states: { idle: titleState, upcoming: titleState, hover: titleState, deadline: { content: 'timer', icon: 'clock' } } };
  await settings({ dock: 'float', islandMotion: 'soft', reducedMotion: false, islandCompactContent: 'detail',
    islandContent: 'tasks', floatingIslandDisplay: 'smart', floatingBallEmptyMode: 'next', floatingIslandAutoShape: false });
  await change(bench, { type: 'applyBallDesign', design });
  await add('fit-0', titles[0]);
  await ball.waitFor();
  const caption = ball.locator('.island-ball-caption');
  await bench.getByRole('tab', { name: '外观', exact: true }).click();
  await bench.getByRole('group', { name: '外观对象' }).getByRole('button', { name: '悬笺球', exact: true }).click();
  const stage = bench.locator('.island-ball-preview-settings');
  await stage.getByRole('group', { name: '悬笺球预览情景' }).getByRole('button', { name: '下一件', exact: true }).click();
  const copyStyle = element => {
    const style = getComputedStyle(element);
    const content = getComputedStyle(element.querySelector('b') ?? element);
    return { width: Math.round(element.getBoundingClientRect().width), font: style.fontSize, lines: content.webkitLineClamp };
  };
  const verifyInk = async name => {
    const geometry = await ball.evaluate(button => {
      const svg = button.querySelector('.ball-design-visual svg');
      const rect = svg.getBoundingClientRect();
      const readout = button.querySelector('.island-ball-caption, .island-ball-value');
      return { center: [(rect.x + rect.width / 2) * devicePixelRatio, (rect.y + rect.height / 2) * devicePixelRatio],
        radii: [rect.width * .46 * devicePixelRatio, rect.height * .46 * devicePixelRatio],
        ink: getComputedStyle(readout).color.match(/\d+/g).slice(0, 3).map(Number) };
    });
    await shot(main, name);
    const result = execFileSync('python', [path.join(__dirname, 'verify-ball-ink.py'), path.join(run, name + '-hwnd.png'),
      JSON.stringify(geometry)], { encoding: 'utf8', windowsHide: true });
    return JSON.parse(result);
  };
  report.ink = [];
  for (const shape of ['circle', 'rounded', 'capsule']) {
    for (const size of [48, 56, 72, 96]) {
      await settings({ floatingIslandShape: shape, floatingIslandSize: size });
      await wait(async () => {
        const native = windowFor('悬笺 EdgeNote');
        const web = await ball.evaluate(el => ({ shape: el.dataset.shape, h: innerHeight, w: innerWidth, dpr: devicePixelRatio }));
        report.lastFrame = { native, web, shape, size };
        return native && web.shape === shape && Math.abs(native.height - size * native.dpi / 96) <= 1 &&
          Math.abs(web.h - size) <= 1;
      }, '球形和尺寸');
      assert((await caption.textContent()).endsWith(titles[0]));
      assert(await caption.isVisible());
      const previewFace = stage.locator('.island-ball-surface');
      await wait(async () => await previewFace.getAttribute('data-shape') === shape &&
        Math.abs((await previewFace.boundingBox()).height - (await ball.locator('.island-ball-surface').boundingBox()).height) <= 1, '预览真实尺寸');
      const liveCopy = await caption.evaluate(copyStyle);
      const previewCopy = await previewFace.locator('.island-ball-caption').evaluate(copyStyle);
      assert.equal(liveCopy.font, previewCopy.font);
      assert.equal(liveCopy.lines, previewCopy.lines);
      assert(Math.abs(liveCopy.width - previewCopy.width) <= 1, '同尺寸预览具有相同标题安全区');
      report.ink.push(await verifyInk('text-fit-' + shape + '-' + size));
    }
  }
  pass('三种外形与四档尺寸的实际截图中文字墨迹均位于自绘底面内');
  pass('设置预览逐一匹配实球标题的字号、行数和安全区宽度');
  for (const [index, title] of titles.entries()) {
    if (index) {
      await change(main, { type: 'setTrashed', id: 'fit-' + (index - 1), trashed: true });
      await add('fit-' + index, title);
    }
    await settings({ floatingIslandShape: 'circle', floatingIslandSize: 48 });
    await wait(async () => (await caption.textContent()).includes(title), '标题内容');
    await verifyInk('text-fit-language-' + index);
  }
  pass('小圆球稳定省略连续英文、中文和组合表情长标题');
  const native = windowFor('悬笺 EdgeNote');
  const candidatePid = getPid();
  const tip = async () => wait(async () => {
    const windows = probe('ball-title-tip', candidatePid);
    report.lastTip = { windows, dom: await ball.evaluate(el => ({ input: el.querySelector('.island-ball-face').dataset.interaction,
      title: el.title, accessible: el.getAttribute('aria-label') })), owned: probe('query', candidatePid).windows };
    return windows.find(w => w.title.includes(titles[2]));
  }, '原生提示文字');
  await main.mouse.move(-8, -8);
  await ball.hover();
  let shown = await tip();
  const after = windowFor('悬笺 EdgeNote');
  assert.equal(after.width, native.width);
  assert.equal(after.height, native.height);
  assert(shown.top >= native.top + native.height || shown.top + shown.height <= native.top);
  const workArea = probe('monitor-work', native.hwnd);
  assert(shown.left >= workArea.left && shown.left + shown.width <= workArea.right &&
    shown.top >= workArea.top && shown.top + shown.height <= workArea.bottom, '整条提示位于显示器工作区');
  execFileSync('python', [path.join(__dirname, 'print-owned.py'), String(shown.hwnd), String(candidatePid),
    path.join(run, 'text-fit-full-title-hwnd.png')], { windowsHide: true });
  await main.mouse.move(-8, -8);
  await wait(() => !probe('query', candidatePid).windows.some(w => w.hwnd === shown.hwnd), '离开后关闭全文');
  await main.keyboard.press('Tab');
  await ball.focus();
  await wait(() => ball.evaluate(el => el.matches(':focus-visible')), '键盘聚焦');
  shown = await tip();
  await main.keyboard.press('Escape');
  await wait(() => !probe('query', candidatePid).windows.some(w => w.hwnd === shown.hwnd), 'Escape 关闭全文');
  pass('悬停与键盘焦点均打开原生球外全文提示，退出提示后球窗尺寸相同');
  await ball.evaluate(el => el.blur());
  await wait(async () => (await ball.locator('.island-ball-face').getAttribute('data-interaction')) !== 'hover', '离开键盘交互情景');
  await settings({ floatingIslandDisplay: 'count' });
  await wait(async () => (await ball.locator('.island-ball-value').textContent()) === '99+', '真实待办数');
  await verifyInk('text-fit-count');
  await settings({ floatingIslandDisplay: 'smart', islandContent: 'today' });
  const near = new Date(Date.now() + 3 * 60000);
  await add('fit-deadline', '截止文字轮廓', near, near.toTimeString().slice(0, 5));
  await wait(async () => /^\d\d:\d\d$/.test(await ball.evaluate(el => el.querySelector('.island-ball-value')?.textContent ?? '')), '真实截止计时');
  await verifyInk('text-fit-timer');
  pass('48 像素实球的 99+ 和真实倒计时均完整可读');
};
