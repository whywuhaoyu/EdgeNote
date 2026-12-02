const assert = require('node:assert/strict');

module.exports = async function verifyDesktopEntry({ main, bench, invoke, state, change, wait, shot, pass, probe, windowFor, getPid, report, sleep }) {
  const native = () => windowFor('悬笺 EdgeNote');
  const app = main.getByTestId('app');
  const ball = main.getByTestId('floating-island-ball');
  const previewFrame = bench.getByRole('img', { name: /^悬笺球预览/ });
  const preview = previewFrame.locator('.island-preview-ball');
  const timer = ball.locator('.island-ball-face > span');
  const expectIdle = () => wait(async () => await ball.locator('.island-ball-face[data-empty] > .glyph').isVisible() &&
    !(await timer.count()) && (await ball.getAttribute('aria-label')).includes('空闲'), '球面空闲且未绘制零角标');
  const previewState = bench.getByRole('group', { name: '悬笺球预览情景' });
  const replayMorph = bench.getByRole('button', { name: '播放变形', exact: true });
  const update = async patch => change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, ...patch } });
  const select = name => bench.getByRole('radio', { name, exact: true }).evaluate(input => input.click());
  const mode = (name, height) => wait(async () => {
    const window = native();
    return window && window.height === Math.round(height * window.dpi / 96) &&
      await app.getAttribute('data-mode') === name ? window : null;
  }, '原生入口进入 ' + name);
  const observed = { shapes: [], sizes: [], previews: [], ballParity: [], nativeVector: [], deferred: [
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
    const details = await ball.evaluate(element => {
      const surface = element.querySelector('.island-ball-surface');
      const frame = element.getBoundingClientRect();
      const face = surface.getBoundingClientRect();
      const inset = [(face.left - frame.left) * devicePixelRatio, (face.top - frame.top) * devicePixelRatio];
      return { dpi: devicePixelRatio * 96, width: Math.round(frame.width * devicePixelRatio),
        snappedInset: inset.every(value => Math.abs(value - Math.round(value)) < .07),
        hasSvg: surface.querySelector('svg.island-ball-ring') instanceof SVGSVGElement,
        bitmapLayers: surface.querySelectorAll('img, canvas').length,
        frameScale: getComputedStyle(element).scale, surfaceScale: getComputedStyle(surface).scale };
    });
    assert.ok(details.hasSvg && details.bitmapLayers === 0 && details.frameScale === 'none' && details.surfaceScale === 'none',
      '原生球用矢量轮廓渲染，不整球拉伸位图');
    assert.ok(details.snappedInset, '原生球的绘制内缩对齐屏幕物理像素');
    observed.nativeVector.push({ shape, size, ...details });
  }

  await main.emulateMedia({ reducedMotion: 'no-preference' });
  await bench.emulateMedia({ reducedMotion: 'no-preference' });
  await update({ dock: 'float', islandTheme: 'warm', islandMotion: 'soft', reducedMotion: false,
    floatingIslandSize: 56, floatingIslandAutoShape: false, floatingIslandDisplay: 'smart',
    islandCompactContent: 'detail', islandContent: 'tasks', islandCategoryId: null });
  await ball.waitFor();
  await bench.getByRole('tab', { name: '外观', exact: true }).click();
  await bench.getByRole('button', { name: '悬笺球', exact: true }).click();
  const sections = bench.locator('.island-ball-appearance');
  const ballPaneLayout = () => sections.evaluate(pane => {
    const left = pane.querySelector('.island-ball-controls').getBoundingClientRect();
    const right = pane.querySelector('.island-appearance-aside').getBoundingClientRect();
    const library = pane.querySelector('.ball-preset-settings').getBoundingClientRect();
    return {
      width: innerWidth, topOffset: Math.abs(left.top - right.top), bottomOffset: Math.abs(left.bottom - right.bottom),
      libraryGap: library.top - Math.max(left.bottom, right.bottom), noOverflow: pane.scrollWidth <= pane.clientWidth + 1,
    };
  });
  const wideLayout = await wait(async () => {
    const value = await ballPaneLayout();
    return value.width >= 761 && value.topOffset <= 1 && value.bottomOffset <= 1 ? value : null;
  }, '宽窗悬笺球设置和预览材质同起止');
  assert(Math.abs(wideLayout.libraryGap - 14) <= 1 && wideLayout.noOverflow, '球面方案与两列留白一致');
  await shot(bench, 'desktop-entry-ball-aligned-settings');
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
    await wait(async () => await preview.evaluate(element => parseFloat(getComputedStyle(element).getPropertyValue('--island-ball-size'))) === size,
      '预览更新短胶囊尺寸');
    await checkBallParity('capsule', size);
    await shot(main, 'desktop-entry-capsule-' + size);
  }
  pass('Windows 获取三种悬笺球的原生窗口与命中区域，验证透明四角、可用边缘和中心，短胶囊在最小和最大尺寸均在工作区内');

  const originalBall = (await state()).data.settings;
  const quiet = require('../../docs/ball-design/examples/quiet-jade.json');
  const dusk = require('../../docs/ball-design/examples/dusk-orbit.json');
  const studio = bench.locator('.ball-preset-settings');
  const listing = studio.locator('summary').filter({ hasText: '自定义方案' });
  const studioButton = name => studio.getByRole('button', { name, exact: true });
  const plugin = ball.locator('.ball-design-visual');
  const shownScene = plugin.locator('svg');
  const saveAndApplyDraft = async design => {
    const previous = (await state()).data.settings.activeBallDesign;
    const editor = studio.getByRole('textbox', { name: '方案 JSON', exact: true });
    await editor.fill(JSON.stringify(design));
    assert(await studioButton('仅应用').isDisabled());
    assert(await studioButton('保存并应用').isDisabled());
    await studioButton('验证并预览').click();
    await studio.getByText('验证通过。', { exact: true }).waitFor();
    assert.deepEqual((await state()).data.settings.activeBallDesign, previous, '验证预览只展示草稿');
    await studioButton('保存并应用').click();
    await studio.getByText('方案已保存并应用。', { exact: true }).waitFor();
    const settings = (await state()).data.settings;
    const saved = settings.ballDesigns.find(preset => preset.design.name === design.name);
    assert.ok(saved, '通过窗口保存后方案入库');
    assert.deepEqual(settings.activeBallDesign, saved);
    return saved;
  };
  await listing.click();
  await studioButton('JSON 编辑').click();
  const first = await saveAndApplyDraft(quiet);
  await plugin.waitFor();
  await frame(quiet.base.shape, quiet.base.size);
  const tomorrow = new Date(Date.now() + 24 * 60 * 60_000);
  const date = [tomorrow.getFullYear(), tomorrow.getMonth() + 1, tomorrow.getDate()]
    .map(value => String(value).padStart(2, '0')).join('-');
  const taskCategoryId = (await state()).data.defaultCategories.task;
  const byTomorrow = { type: 'saveEntry', id: 'ball-design-tomorrow', expectedRevision: null, kind: 'task',
    categoryId: taskCategoryId, text: '明早提交纸面设计', schedule: { date, time: '09:15', repeat: 'none', remind: false } };
  await change(main, byTomorrow);
  assert.equal((await state()).data.settings.activeBallDesign?.id, first.id, '应用的球面随排期更新时仍关联已保存方案');
  await wait(async () => await shownScene.getAttribute('data-ball-scenario') === 'upcoming', '明日排期使用下一件情景，旧方案沿用日常图层');
  await ball.locator('.island-ball-upcoming').waitFor();
  assert.equal(await ball.locator('.island-ball-surface').getAttribute('data-activity'), null);
  assert.match(await ball.getAttribute('aria-label'), /明天 09:15/);
  const readFrames = () => shownScene.evaluate(node => node.getAnimations({ subtree: true })
    .filter(action => action.playState === 'running').map(action => {
      const target = action.effect.target;
      const css = getComputedStyle(target);
      return [css.opacity, css.transform, css.fill];
    }));
  await wait(async () => (await readFrames()).length > 0, '真实悬笺球已经开始播放');
  const firstFrame = await readFrames();
  await shot(main, 'ball-design-tomorrow-frame-a', 'allow');
  await wait(async () => JSON.stringify(await readFrames()) !== JSON.stringify(firstFrame), '默认详情状态的原生球动画持续变化');
  await shot(main, 'ball-design-tomorrow-frame-b', 'allow');
  await main.emulateMedia({ reducedMotion: 'reduce' });
  await wait(async () => !(await readFrames()).length, '系统减少动效仍保留静态球面');
  assert.equal(await plugin.count(), 1);
  await main.emulateMedia({ reducedMotion: 'no-preference' });
  await wait(async () => (await readFrames()).length > 0, '关闭减少动效后恢复日常动画');
  for (const [label, expected] of [['悬停', 'hover'], ['按下', 'pressed'], ['专注', 'focus'], ['临近截止', 'deadline']]) {
    await previewState.getByRole('button', { name: label, exact: true }).click();
    await wait(async () => await preview.locator('[data-ball-scenario]').getAttribute('data-ball-scenario') === expected,
      '同一渲染器预览 ' + label);
    await shot(bench, 'ball-design-preview-' + expected);
  }
  await change(main, { type: 'setTrashed', id: byTomorrow.id, trashed: true });
  const near = new Date(Date.now() + 4 * 60_000);
  const today = [near.getFullYear(), near.getMonth() + 1, near.getDate()]
    .map(value => String(value).padStart(2, '0')).join('-');
  await change(main, { ...byTomorrow, id: 'ball-design-near', text: '即将截止的方案验收',
    schedule: { ...byTomorrow.schedule, date: today, time: near.toTimeString().slice(0, 5) } });
  await wait(async () => await shownScene.getAttribute('data-ball-scenario') === 'deadline', '实际球切换到临近期样式');
  await shot(main, 'ball-design-deadline-runtime');
  await change(main, { type: 'setTrashed', id: 'ball-design-near', trashed: true });
  await change(main, { ...byTomorrow, id: 'ball-design-no-date', text: '专注样例', schedule: null });
  await invoke(main, 'focus_control', { action: 'start', entryId: 'ball-design-no-date', durationSeconds: 1500,
    generation: (await state()).generation });
  await wait(async () => await shownScene.getAttribute('data-ball-scenario') === 'focus', '正式球面进入专注');
  await invoke(main, 'focus_control', { action: 'end', generation: (await state()).generation });
  await wait(async () => await shownScene.getAttribute('data-ball-scenario') === 'upcoming', '专注结束后回到下一件未排期待办');
  await change(main, { type: 'setTrashed', id: 'ball-design-no-date', trashed: true });

  await studioButton('取消预览').click();
  await saveAndApplyDraft(dusk);
  let current = (await state()).data.settings;
  const base = dusk.base ?? {};
  if (base.shape) assert.equal(current.floatingIslandShape ?? 'circle', base.shape);
  if (base.size) assert.equal(current.floatingIslandSize, base.size);
  if (base.material) assert.equal(current.floatingIslandSurface, base.material);
  if (base.opacity) assert.equal(current.surfaceOpacities.ball, base.opacity);
  await frame(current.floatingIslandShape ?? 'circle', current.floatingIslandSize ?? 56);
  await shot(main, 'ball-design-dusk-runtime');
  if (await studioButton('取消预览').isVisible()) await studioButton('取消预览').click();
  const showcase = [
    'frost-gauge', 'persimmon-postage', 'mint-spectrum', 'amber-sundial', 'violet-moonbridge',
  ].map(key => ({ id: 'qa-showcase-' + key, key, design: require('../../docs/ball-design/examples/showcase/' + key + '.json') }));
  const showcaseGeneration = (await state()).generation;
  const register = async ({ id, design }) => {
    const validated = await invoke(bench, 'validate_ball_design', { json: JSON.stringify(design) });
    const saved = await invoke(bench, 'apply_operation', { generation: showcaseGeneration, operation: { type: 'saveBallDesign', id, design: validated } });
    assert.ok(saved.applied && !saved.error && !saved.snapshot.saveError, '通过正式方案接口保存候选');
  };
  for (const preset of showcase) await register(preset);
  const desktopPicker = async () => {
    await ball.dispatchEvent('contextmenu', { bubbles: true, cancelable: true });
    const actions = main.getByRole('menu', { name: '悬笺球快捷操作', exact: true });
    await actions.getByRole('menuitem', { name: '切换球面方案', exact: true }).click();
    return main.getByRole('menu', { name: '切换球面方案', exact: true });
  };
  const chooseFromDesktop = async (preset, previousName) => {
    const list = await desktopPicker();
    if (previousName) assert.equal(await list.getByRole('menuitemradio', { name: previousName, exact: true }).getAttribute('aria-checked'), 'true');
    await list.getByRole('menuitemradio', { name: preset.design.name, exact: true }).click();
    await wait(async () => await ball.isVisible() && (await state()).data.settings.activeBallDesign?.id === preset.id,
      '原生悬笺球右键切换 ' + preset.design.name);
    await frame(preset.design.base.shape, preset.design.base.size);
  };
  let lastName = dusk.name;
  await update({ floatingIslandDisplay: 'title' });
  for (const preset of showcase) {
    await chooseFromDesktop(preset, lastName);
    await wait(async () => ['idle', 'empty', 'upcoming'].includes(await shownScene.getAttribute('data-ball-scenario')) &&
      (await readFrames()).length > 0, '示例独立待机动画 ' + preset.design.name);
    await shot(main, 'ball-showcase-' + preset.key);
    for (const [label, color] of [['深色桌面', 'dark'], ['浅色桌面', 'light']]) {
      await bench.getByRole('button', { name: label, exact: true }).click();
      await previewState.getByRole('button', { name: '临近截止', exact: true }).click();
      await wait(async () => await preview.getAttribute('data-shape') === preset.design.base.shape &&
        await preview.getAttribute('data-activity') === 'deadline', '候选形态已在设置中同步');
      const title = preview.locator('.island-ball-caption');
      await title.waitFor({ state: 'visible' });
      const textStyle = await title.evaluate(node => {
        const style = getComputedStyle(node);
        return { size: parseFloat(style.fontSize), background: style.backgroundColor };
      });
      assert.ok(textStyle.size >= 10 && textStyle.size <= 14, '每套方案的长标题字号都依照球体尺寸');
      assert.equal(textStyle.background, 'rgba(0, 0, 0, 0)');
      await shot(bench, 'ball-showcase-' + preset.key + '-deadline-' + color);
    }
    lastName = preset.design.name;
  }

  const smallOrange = { id: 'qa-showcase-compact-light', design: {
    format: 'edgenote.ball-design', version: 1, name: '小幅橙光验收',
    base: { shape: 'circle', size: 56, showSurface: false },
    layers: [{ id: 'disc', geometry: { kind: 'ellipse', cx: 50, cy: 50, rx: 16, ry: 16 },
      paint: { type: 'solid', color: '#D87A3E' } }],
  } };
  await register(smallOrange);
  await chooseFromDesktop(smallOrange, lastName);
  await wait(async () => Number((await shownScene.getAttribute('viewBox'))?.split(' ')[2]) < 70,
    '已有外部方案的小幅自绘主体按比例铺开');
  assert.equal(await ball.locator('.island-ball-face > .glyph').evaluate(node => getComputedStyle(node).backgroundImage),
    'none', '真实球面的图标不再单独绘制底板');
  assert.match(await ball.locator('.island-ball-face').evaluate(node => getComputedStyle(node, '::after').backgroundImage),
    /^radial-gradient\(/, '真实球面共用向外淡出的衬底');
  await shot(main, 'ball-showcase-balanced-small-orange');
  pass('五套不同球面全部从真实桌面右键切换，运行各自的待机动效，已有小幅自绘轮廓按比例协调显示');

  const hardToRead = { id: 'qa-showcase-readout', design: {
    format: 'edgenote.ball-design', version: 1, name: '文字可读性验收',
    base: { shape: 'rounded', size: 48, showSurface: false, display: 'title' },
    layout: { readout: { x: 50, y: 50, scale: 1.5, color: '#2E465B' },
      badge: { x: 72, y: 28, scale: .5, color: '#2E465B', background: '#274159' } },
    layers: [{ id: 'surface', geometry: { kind: 'rect', x: 4, y: 4, width: 92, height: 92, radius: 18 },
      paint: { type: 'solid', color: '#274159' } }],
  } };
  await register(hardToRead);
  await change(main, { ...byTomorrow, id: 'ball-design-readable', text: '提醒我核对本周排期及全部纸张色样',
    schedule: { ...byTomorrow.schedule, date: today, time: near.toTimeString().slice(0, 5) } });
  await chooseFromDesktop(hardToRead, smallOrange.design.name);
  const readability = container => container.locator('.island-ball-face').evaluate(face => {
    const caption = face.querySelector('.island-ball-caption');
    const value = face.querySelector('.island-ball-value');
    const style = caption && getComputedStyle(caption);
    if (!caption || !style || !value) return null;
    const luminance = rgb => rgb.map(part => part / 255).map(value => value <= .04045 ? value / 12.92 :
      ((value + .055) / 1.055) ** 2.4).reduce((sum, value, index) => sum + [0.2126, .7152, .0722][index] * value, 0);
    const tones = [luminance(style.color.match(/[\d.]+/g).slice(0, 3).map(Number)), luminance([39, 65, 89])].sort((a, b) => b - a);
    const box = face.closest('.island-ball-surface').getBoundingClientRect();
    const title = caption.getBoundingClientRect();
    const time = value.getBoundingClientRect();
    return { ratio: (tones[0] + .05) / (tones[1] + .05), captionSize: parseFloat(style.fontSize),
      timeSize: parseFloat(getComputedStyle(value).fontSize), slab: style.backgroundColor, timerSlab: getComputedStyle(value).backgroundColor,
      contained: title.top >= box.top && time.bottom <= box.bottom && title.left >= box.left && title.right <= box.right };
  });
  for (const size of [48, 96]) {
    if (size !== 48) { await update({ floatingIslandSize: size }); await frame('rounded', size); }
    const nativeText = await wait(async () => await readability(ball), '原生自绘球显示长标题和倒计时');
    assert.ok(nativeText.ratio >= 4.5 && nativeText.contained && nativeText.captionSize >= 10 && nativeText.captionSize <= 14 &&
      nativeText.timeSize >= 10 && nativeText.timeSize <= 16, '原生球文字对比、字号和占位合格 ' + JSON.stringify(nativeText));
    assert.equal(nativeText.slab, 'rgba(0, 0, 0, 0)');
    assert.equal(nativeText.timerSlab, 'rgba(0, 0, 0, 0)');
    await shot(main, 'ball-showcase-readable-' + size);
  }
  await change(main, { type: 'setTrashed', id: 'ball-design-readable', trashed: true });
  pass('真实窗口复现外部低对比方案，48 与 96 像素下长标题和倒计时合规且无独立字底');

  const activityAt = new Date(Date.now() + 4 * 60_000);
  const activityDate = [activityAt.getFullYear(), activityAt.getMonth() + 1, activityAt.getDate()]
    .map(value => String(value).padStart(2, '0')).join('-');
  const activityTitle = '明天下午3点提醒马大夫帮我准备纸笺和资料';
  const activityId = 'ball-design-showcase-long-reminder';
  await change(main, { ...byTomorrow, id: activityId, text: activityTitle,
    schedule: { ...byTomorrow.schedule, date: activityDate, time: activityAt.toTimeString().slice(0, 5) } });
  let previousActivityDesign = hardToRead.design.name;
  for (const preset of showcase) {
    await chooseFromDesktop(preset, previousActivityDesign);
    await wait(async () => await shownScene.getAttribute('data-ball-scenario') === 'deadline',
      '原生窗口显示样式的临期情景 ' + preset.key);
    const face = ball.locator('.island-ball-face[data-design-title-timer]');
    await face.locator('.island-ball-caption').waitFor();
    await face.locator('.island-ball-value').waitFor();
    const text = await face.evaluate(node => {
      const bounds = node.closest('.island-ball-surface').getBoundingClientRect();
      const title = node.querySelector('.island-ball-caption');
      const value = node.querySelector('.island-ball-value');
      const titleBox = title.getBoundingClientRect();
      const valueBox = value.getBoundingClientRect();
      return { title: title.textContent, timer: value.textContent, valueSize: parseFloat(getComputedStyle(value).fontSize),
        separate: titleBox.bottom <= valueBox.top + 0.5 || valueBox.bottom <= titleBox.top + 0.5 ||
          titleBox.right <= valueBox.left + 0.5 || valueBox.right <= titleBox.left + 0.5,
        fits: [titleBox, valueBox].every(rect => rect.left >= bounds.left + 2 && rect.right <= bounds.right - 2 &&
          rect.top >= bounds.top + 2 && rect.bottom <= bounds.bottom - 2),
        clean: [title, value].every(element => getComputedStyle(element).backgroundColor === 'rgba(0, 0, 0, 0)') };
    });
    assert.ok(text.title.includes(activityTitle) && text.timer.trim() && text.valueSize >= 10 && text.separate &&
      text.fits && text.clean, '临期正文与读数保留内边距且彼此分开 ' + preset.key + ' ' + JSON.stringify(text));
    assert.equal(await face.locator('.island-ball-capsule-badge').count(), 0, '倒计时出现时腾出数量角标位置');
    await shot(main, 'ball-quality-live-' + preset.key);
    previousActivityDesign = preset.design.name;
  }
  await change(main, { type: 'setTrashed', id: activityId, trashed: true });
  pass('五套原生球面显示临期长标题和真实倒计时，读数分行、边缘留白，文字无独立贴片且角标不挤占');

  const latestExample = showcase.at(-1);
  await select('微光');
  await frame('circle', latestExample.design.base.size);
  assert.equal((await state()).data.settings.floatingIslandStyle, 'glow');
  assert.equal((await state()).data.settings.activeBallDesign, undefined);
  const nativeChoices = await desktopPicker();
  await nativeChoices.getByRole('menuitemradio', { name: '内置 · 短胶囊', exact: true }).click();
  await frame('capsule', latestExample.design.base.size);
  assert.equal((await state()).data.settings.floatingIslandStyle, 'glow');
  await chooseFromDesktop(latestExample);
  const beforeRestore = (await state()).data.settings;
  const resetFromMenu = await desktopPicker();
  await resetFromMenu.getByRole('menuitem', { name: '恢复默认圆球', exact: true }).click();
  await frame('circle', 56);
  const afterRestore = (await state()).data.settings;
  assert.equal(afterRestore.activeBallDesign, undefined);
  assert.equal(afterRestore.floatingIslandStyle, 'paper');
  assert.deepEqual(afterRestore.ballDesigns, beforeRestore.ballDesigns, '恢复不删除已存的方案');
  assert.equal(afterRestore.dock, beforeRestore.dock);
  await chooseFromDesktop(latestExample);
  await studioButton('恢复默认圆球').click();
  await studio.getByText('已恢复默认圆球。', { exact: true }).waitFor();
  await frame('circle', 56);
  await wait(async () => !(await plugin.count()), '恢复默认后实际球返回内置样式');
  await shot(bench, 'ball-library-builtin-restored');
  pass('内置样式及形态从方案库和桌面菜单切换，两个入口都能恢复默认圆球且保留自定义方案');
  await update({ floatingIslandSize: originalBall.floatingIslandSize, floatingIslandShape: originalBall.floatingIslandShape,
    floatingIslandSurface: originalBall.floatingIslandSurface, surfaceOpacities: originalBall.surfaceOpacities,
    floatingIslandStyle: originalBall.floatingIslandStyle, floatingIslandDisplay: originalBall.floatingIslandDisplay,
    floatingIslandAutoShape: originalBall.floatingIslandAutoShape });
  await listing.click();
  pass('两套 JSON 插件进入预览后才写盘，全库一键切换。明日有排期时原生球动效持续，减少动效与专注切换正确');

  const originals = (await state()).data.settings;
  await change(main, { type: 'saveCategory', id: 'badge-empty', name: '空分类验收' });
  await change(main, { type: 'saveCategory', id: 'badge-other', name: '另一分类验收' });
  const badgeDate = await main.evaluate(() => {
    const future = new Date();
    future.setDate(future.getDate() + 3);
    return [future.getFullYear(), future.getMonth() + 1, future.getDate()].map(value => String(value).padStart(2, '0')).join('-');
  });
  const badgeFixtures = [
    ['badge-no-due', 'task', 'work', null],
    ['badge-future', 'task', 'badge-other', { date: badgeDate, time: null, repeat: 'none', remind: false }],
    ['badge-repeat', 'task', 'badge-other', { date: badgeDate, time: null, repeat: 'daily', remind: false }],
    ['badge-note', 'note', 'badge-other', null],
    ['badge-done', 'task', 'badge-other', null],
    ['badge-archived', 'task', 'badge-other', null],
    ['badge-trashed', 'task', 'badge-other', null],
  ];
  await update({ floatingIslandDisplay: 'count', islandContent: 'today' });
  for (const [id, kind, categoryId, schedule] of badgeFixtures) {
    await change(main, { type: 'saveEntry', id, expectedRevision: null, kind, text: id, categoryId, schedule });
  }
  await change(main, { type: 'setDone', id: 'badge-done', done: true });
  await change(main, { type: 'setArchived', id: 'badge-archived', archived: true });
  await change(main, { type: 'setTrashed', id: 'badge-trashed', trashed: true });
  const expectCount = value => wait(async () => await timer.innerText() === String(value) &&
    (await ball.getAttribute('aria-label')).includes('未完成 ' + value + ' 项'), '球面待办数 ' + value);
  await expectCount(3);
  await update({ islandContent: 'category', islandCategoryId: 'badge-empty' });
  await expectCount(3);
  await update({ floatingIslandDisplay: 'smart' });
  await expectIdle();
  await update({ floatingIslandDisplay: 'count' });
  await expectCount(3);
  await change(main, { type: 'setDone', id: 'badge-no-due', done: true });
  await expectCount(2);
  await change(main, { type: 'setDone', id: 'badge-no-due', done: false });
  await expectCount(3);
  await shot(main, 'desktop-entry-ball-global-task-badge');
  for (const [id] of badgeFixtures.slice(0, 5)) {
    await change(main, { type: 'setTrashed', id, trashed: true });
  }
  await update({ floatingIslandDisplay: originals.floatingIslandDisplay,
    islandContent: originals.islandContent, islandCategoryId: originals.islandCategoryId });
  await expectIdle();
  pass('待办数量显示全库未完成待办，空分类的智能摘要显示空闲。未来、无日期和重复待办计入，便签、完成、归档及废纸篓排除');

  for (let index = 0; index < 8; index += 1) {
    await change(main, { type: 'saveCategory', id: 'desktop-preview-category-' + index, name: `验收分类${index + 1}` });
  }
  await bench.getByRole('button', { name: '纸笺面板', exact: true }).click();
  const previewTabs = bench.locator('.island-preview-tab-list');
  const measureTabs = tabs => {
    const rows = [...tabs.children];
    const directory = tabs.previousElementSibling?.querySelector('.island-preview-directory');
    return rows.length >= 6 && rows.length <= 7 && directory && rows.every(row =>
      row.offsetHeight >= parseFloat(getComputedStyle(row).lineHeight));
  };
  await wait(() => previewTabs.evaluate(measureTabs), '多分类时预览保留分类快捷入口、完整行高及全部分类');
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
  assert.match(await preview.textContent(), /04:[0-5]\d/);
  const previewDeck = bench.locator('.appearance-desktop-preview[data-preview-object="ball"]');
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
  const narrowLayout = await ballPaneLayout();
  assert(narrowLayout.width <= 760 && narrowLayout.noOverflow && narrowLayout.libraryGap >= 12,
    '窄窗自动适应内容高度，完整留出方案入口');
  await shot(bench, 'desktop-entry-preview-narrow-120');
  await previewDeck.evaluate(node => { node.style.maxWidth = '130px'; });
  await wait(async () => previewFrame.evaluate(element => {
    const style = getComputedStyle(element);
    const rendered = element.getBoundingClientRect();
    return rendered.width > 0 && rendered.width < 192 && rendered.width <= element.parentElement.clientWidth &&
      rendered.width === rendered.height * 2 && Math.abs(rendered.width - parseFloat(style.width)) <= .01 &&
      style.scale === 'none';
  }), '预览受限时按目标尺寸重绘短胶囊，保留 2:1 轮廓');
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
      assert.ok((await ball.getAttribute('aria-label')).includes(title), '球面可访问名称保留完整标题');
      assert.equal(await caption.textContent(), title, '多行正文只取标题行');
      assert.ok(await caption.evaluate(label => {
        const surface = label.closest('.island-ball-surface').getBoundingClientRect();
        const caption = label.getBoundingClientRect();
        const timer = label.parentElement.querySelector('span').getBoundingClientRect();
        const badge = label.parentElement.querySelector('.island-ball-capsule-badge')?.getBoundingClientRect();
        const lineHeight = parseFloat(getComputedStyle(label).lineHeight);
        return caption.height >= lineHeight - 1 && caption.height <= 2 * lineHeight + 1 && caption.left >= surface.left + 8 &&
          (!badge || (caption.right < badge.left && badge.right <= surface.right - 8)) && caption.top >= surface.top + 3 &&
          timer.top >= caption.bottom && timer.bottom <= surface.bottom - 3;
      }), '长标题按可用高度保留一到两行，读数留在纸面边界内');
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

    await expectIdle();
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
      await expectIdle();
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
    for (const size of [48, 96]) {
      await update({ floatingIslandSize: size });
      const resized = await outline('capsule', size);
      assert.equal(resized.window.dpi, shown.dpi);
      await wait(async () => await preview.evaluate(element => element.getBoundingClientRect().width) > size,
        '副屏设置预览随缩放更新');
      await checkBallParity('capsule', size);
      await shot(main, `desktop-entry-secondary-capsule-${size}`);
    }
    await shot(bench, 'desktop-entry-secondary-preview');
    observed.secondaryDisplay = { primaryDpi: top.dpi, selected: secondary, hidden, shown, area, floating: onSecondary };
    pass(`切换目标副屏后继续全隐，显示时顶部胶囊居中，圆角纸签及短胶囊原生轮廓与工作区随副屏 ${shown.dpi} DPI 同步`);
  } else {
    observed.secondaryDisplay = { skipped: '当前 Windows 仅报告一台显示器' };
  }
};
