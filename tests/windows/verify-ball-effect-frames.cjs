const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function nativeFrames(method, data) {
  const result = spawnSync('python', ['-B', '-X', 'utf8', path.join(__dirname, 'ball-effect-frames.py'), method], {
    input: JSON.stringify(data), encoding: 'utf8', windowsHide: true, timeout: 30_000,
  });
  if (result.error || result.status !== 0) throw Error(result.error?.message ?? result.stderr);
  return JSON.parse(result.stdout);
}

module.exports = async function verifyBallEffectFrames({ main, bench, state, change, wait, pass, shot, windowFor, getPid, day, report, run, overlayFrames }) {
  assert.match(process.env.EDGENOTE_QA_DESKTOP, /^EdgeNoteQA\d+$/);
  assert.equal((await state()).data.items.length, 0);
  const output = path.join(run, 'ball-effect-frames');
  const countGallery = process.argv.includes('--ball-count-gallery');
  const records = [];
  const catalog = [];
  const update = async patch => change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, ...patch } });
  const addTask = async (id, offset) => change(main, { type: 'saveEntry', id, expectedRevision: null, kind: 'task',
    categoryId: (await state()).data.defaultCategories.task, text: overlayFrames ? '每周四完成周报发给张总' : '核对样张',
    schedule: { date: day(offset), time: null, repeat: 'none', remind: false } });
  report.ballEffectFrames = { threshold: { minChannelDifference: 16, minChangedRatio: .01 }, records };
  await main.emulateMedia({ reducedMotion: 'no-preference', forcedColors: 'none' });
  await update({ dock: 'float', islandMotion: 'soft', reducedMotion: false, floatingIslandAutoShape: false,
    floatingIslandSize: overlayFrames ? 48 : 96, islandCompactContent: 'detail', islandContent: 'today', floatingIslandDisplay: countGallery ? 'count' : 'smart',
    floatingBallEmptyMode: 'next' });
  const ball = main.getByTestId('floating-island-ball');
  await ball.waitFor();
  await main.mouse.move(-8, -8);
  await bench.getByRole('tab', { name: '外观', exact: true }).click();
  await bench.getByRole('group', { name: '外观对象' }).getByRole('button', { name: '悬笺球', exact: true }).click();
  const library = bench.getByRole('region', { name: '球内动效', exact: true });
  const choices = library.locator('button[data-effect-choice]');
  await choices.first().waitFor();
  const all = await choices.evaluateAll(nodes => nodes.map(n => n.dataset.effectChoice));
  const illustrated = process.argv.includes('--illustrated-effects');
  assert.deepEqual([...all].sort(), ['falling-petals','paper-crane','lantern-firefly','celadon-koi','ginkgo-breeze','optical-prism','phosphor-scope','eink-matrix'].sort());
  const techEffects = process.argv.includes('--tech-effects');
  const options = techEffects ? ['phosphor-scope', 'eink-matrix'] : illustrated ? all : ['falling-petals'];
  const fullCycle = process.argv.includes('--ball-full-cycle');
  const deadlineFrames = process.argv.includes('--ball-deadline-frames');
  async function frameFor(scene, id, design) {
    return wait(async () => {
      const win = windowFor('悬笺 EdgeNote');
      const dom = await ball.evaluate((button, { scene, design }) => {
        const surface = button.querySelector('.island-ball-surface');
        const svg = surface?.querySelector('.ball-effect-overlay svg');
        if (button.matches(':hover') || !svg || svg.dataset.ballScenario !== scene ||
            svg.dataset.ballArtwork !== design.name ||
            !svg.querySelector('[data-layer-id]') ||
            surface.dataset.shape !== 'circle') return null;
        const rect = b => [b.x, b.y, b.right, b.bottom].map(value => Math.round(value * devicePixelRatio));
        const face = surface.querySelector('.island-ball-face');
        const foreground = [];
        function addVisibleBox(box, element) {
          let boxLeft = Math.max(0, box.left), boxTop = Math.max(0, box.top);
          let boxRight = Math.min(innerWidth, box.right), boxBottom = Math.min(innerHeight, box.bottom);
          for (let node = element; node; node = node.parentElement) {
            const style = getComputedStyle(node);
            if (style.display === 'none' || style.visibility !== 'visible' || Number(style.opacity) === 0) return;
            const bounds = node.getBoundingClientRect();
            if (style.overflowX !== 'visible') {
              boxLeft = Math.max(boxLeft, bounds.left); boxRight = Math.min(boxRight, bounds.right);
            }
            if (style.overflowY !== 'visible' || Number(style.webkitLineClamp) > 0) {
              boxTop = Math.max(boxTop, bounds.top); boxBottom = Math.min(boxBottom, bounds.bottom);
            }
          }
          if (boxRight > boxLeft && boxBottom > boxTop)
            foreground.push(rect({ x: boxLeft, y: boxTop, right: boxRight, bottom: boxBottom }));
        }
        for (const icon of face.querySelectorAll('svg')) addVisibleBox(icon.getBoundingClientRect(), icon);
        const nodes = document.createTreeWalker(face, NodeFilter.SHOW_TEXT);
        for (let text = nodes.nextNode(); text; text = nodes.nextNode()) {
          if (!text.textContent.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(text);
          for (const box of range.getClientRects()) addVisibleBox(box, text.parentElement);
        }
        const tracks = svg.getAnimations({ subtree: true });
        const layerIds = [...svg.querySelectorAll('[data-layer-id]')].map(layer =>
          layer.dataset.layerId.replace(/-copy-\d+$/, ''));
        const expectedTracks = layerIds.reduce((count, layerId) =>
          count + (design.states?.[scene]?.tracks ?? []).filter(track => track.layerId === layerId).length, 0);
        return { size: [innerWidth, innerHeight].map(v => Math.round(v * devicePixelRatio)), shape: surface.dataset.shape,
          surface: rect(surface.getBoundingClientRect()), foreground, expectedTracks, activeTracks: tracks.length,
          repeatTracks: tracks.filter(track => track.effect.getTiming().iterations !== 1).length };
      }, { scene, design });
      return dom && win?.width === dom.size[0] && win.height === dom.size[1] && { ...dom, hwnd: win.hwnd };
    }, '等候桌面球实际加载 ' + id + '/' + scene);
  }

  async function sample(scene, id, design, frame = null) {
    frame ??= await frameFor(scene, id, design);
    const folder = path.join(output, scene, id);
    const tracks = design.states?.[scene]?.tracks ?? [];
    const cycleMs = fullCycle && id !== 'motion-off-control' || deadlineFrames && scene === 'due'
      ? Math.max(0, ...tracks.filter(track => scene === 'due' || track.repeat).map(track => track.durationMs)) : 0;
    const config = { ...frame, folder, pid: getPid(), cycleMs, recordClip: countGallery && cycleMs > 0 };
    const result = nativeFrames('grab', config);
    if (overlayFrames) {
      const settledPaint = () => main.evaluate(() => new Promise(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 60)))));
      // Removing the composited layer switches WebView2 text from grey antialiasing to ClearType.
      // Suppress the shapes' paint while preserving the animated SVG and its compositing context.
      const hideOverlay = await main.addStyleTag({ content:
        '.ball-effect-overlay [data-layer-id] :is(path,ellipse,rect) { fill-opacity: 0 !important; stroke-opacity: 0 !important; } ' +
        '.ball-effect-overlay image { opacity: 0 !important; }' });
      try {
        await settledPaint();
        nativeFrames('reference', { ...config, file: 'no-effect.png' });
        // Keep layout, badge backgrounds and SVG icons. Only change the paint used for text glyphs.
        const hideGlyphs = await main.addStyleTag({ content:
          '.island-ball-face, .island-ball-face * { -webkit-text-fill-color: transparent !important; text-shadow: none !important; }' });
        try {
          await settledPaint();
          nativeFrames('reference', { ...config, file: 'no-glyphs.png' });
        } finally { await hideGlyphs.evaluate(node => node.remove()); }
      } finally { await hideOverlay.evaluate(node => node.remove()); }
      result.ink = nativeFrames('ink', config);
    }
    records.push({ id, scene, folder: path.relative(run, folder), tracks: frame.activeTracks, ...result });
    return result;
  }

  async function apply(id) {
    const design = JSON.parse(fs.readFileSync(path.join(__dirname, '../../src/ball-effects', id + '.json'), 'utf8'));
    await library.locator('button[data-effect-choice="' + id + '"]').click();
    await library.getByRole('button', {name:'应用动效',exact:true}).click();
    const active = await wait(async () => {
      const mix = (await state()).data.settings.activeBallDesign?.design.motionMix;
      return mix?.defaultEffect === id && mix.effects.find(item => item.id === id)?.design;
    }, '设置动效实际应用 ' + design.name);
    const comparable = value => JSON.parse(JSON.stringify(value, (_, item) =>
      typeof item === 'number' ? Math.round(item * 1e9) / 1e9 : item));
    assert.deepEqual(comparable(active), comparable(design), '候选程序内置资源对应独立插件文件 ' + id);
    return design;
  }

  if (deadlineFrames) {
    // Use a fixed local day in this WebView only. The native process and reminder clock keep running normally.
    const testDay = day(1);
    const start = new Date(testDay + 'T12:00:00').getTime();
    await main.clock.setFixedTime(start);
    await main.reload();
    await ball.waitFor();
    await main.mouse.move(-8, -8);
    const face = ball.locator('.island-ball-face');
    const artwork = ball.locator('.ball-effect-overlay svg');
    report.ballDeadlineFrames = [];
    for (const id of options) {
      const design = await apply(id);
      const dueAt = start + (report.ballDeadlineFrames.length + 1) * 60_000;
      await main.clock.setFixedTime(dueAt - 30_000);
      const { data } = await state();
      const entry = data.items.find(item => item.id === 'qa-deadline');
      await change(main, { type: 'saveEntry', id: 'qa-deadline', expectedRevision: entry?.revision ?? null,
        kind: 'task', categoryId: data.defaultCategories.task, text: '每周四完成周报发给张总',
        schedule: { date: testDay, time: new Date(dueAt).toTimeString().slice(0, 5), repeat: 'none', remind: false } });
      const countdown = await frameFor('deadline', id, design);
      assert(countdown.activeTracks > 0, design.name + ' 临期动效已运行');
      assert.equal(await face.locator('.island-ball-value').textContent(), '00:30');
      if (techEffects) {
        const motion = await sample('deadline', id, design, countdown);
        assert(motion.ratio >= .01, design.name + ' 倒计时旁的装饰须有可辨的位移');
        if (overlayFrames) assert.equal(motion.ink.peakChanged, 0, '倒计时文字应保持清晰');
      }

      await main.clock.setFixedTime(dueAt + 4_200);
      const arrival = await frameFor('due', id, design);
      assert(arrival.expectedTracks > 0);
      assert.equal(arrival.activeTracks, arrival.expectedTracks, design.name + ' 每个可见图元的到期轨道都已运行');
      assert.equal(arrival.repeatTracks, 0, design.name + ' 到期轨道都只播放一次');
      assert.equal(await face.locator('.island-ball-value').textContent(), '到期');
      assert.match(await ball.getAttribute('aria-label'), /已到期/);
      if (process.argv.includes('--ball-deadline-clips')) {
        const clip = await sample('due', id, design, arrival);
        assert(clip.changed > 0, design.name + ' 到期短片必须采到真实装饰运动');
      }
      await shot(main, '到期-' + id, 'allow');
      await wait(() => artwork.evaluate(svg => [...svg.getAnimations({ subtree: true })]
        .every(track => track.playState === 'finished')), design.name + ' 动效播放结束');

      await main.clock.setFixedTime(dueAt + 8_000);
      const overdue = await frameFor('overdue', id, design);
      assert.equal(overdue.activeTracks, 0, design.name + ' 逾期只有静态反馈');
      assert.equal(await face.locator('.island-ball-value').textContent(), '逾期');
      assert.match(await ball.getAttribute('aria-label'), /已逾期/);
      assert.equal(await face.getAttribute('data-ball-icon'), 'alert');
      await shot(main, '逾期-' + id, 'allow');
      report.ballDeadlineFrames.push({ id, name: design.name, deadlineTracks: countdown.activeTracks,
        arrivalTracks: arrival.activeTracks, overdueTracks: overdue.activeTracks,
        dueCapture: '到期-' + id + '-hwnd.png', overdueCapture: '逾期-' + id + '-hwnd.png' });
    }
    assert.equal(report.ballDeadlineFrames.length, options.length);
    pass(options.length + ' 款动效显示真实倒计时、到期只演一次并回到逾期静态状态，每款采集两张原生窗口实拍');
    return;
  }

  const scenes = fullCycle ? ['idle'] : ['empty', 'upcoming', 'idle'];
  if (countGallery) {
    assert.ok(fullCycle);
    await addTask('qa-count-second', 0);
    await addTask('qa-count-third', 0);
  }
  for (const scene of scenes) {
    if (fullCycle) await addTask('qa-today', 0);
    if (scene === 'upcoming') await addTask('qa-next', 1);
    if (scene === 'idle') await addTask('qa-today', 0);
    for (const id of options) {
      const design = await apply(id);
      await sample(scene, id, design);
      if (scene === 'idle') catalog.push({ id, category:'内置', name: design.name });
    }
    pass(fullCycle ? '从设置入口应用动效，按效果时长记录日常完整循环'
      : '从设置入口应用动效，在 ' + scene + ' 实球采样原生窗口画面');
  }
  await update({ reducedMotion: true });
  const last = (await state()).data.settings.activeBallDesign.design;
  await wait(() => ball.locator('.ball-effect-overlay svg').evaluate(svg =>
    svg.getAnimations({ subtree: true }).length === 0), '减少动效后停止真实球面的装饰');
  const off = await sample('idle', 'motion-off-control', last.motionMix.effects[0].design);
  assert.equal(off.changed, 0, '关闭动效的相同场景在装饰区域应完全稳定');
  report.ballEffectFrames.galleries = Object.fromEntries(scenes.map(scene => {
    const summary = nativeFrames('gallery', { folder: output, rows: catalog, scene });
    return [scene, path.join(path.relative(run, output), summary.file)];
  }));
  report.ballEffectFrames.gallery = report.ballEffectFrames.galleries.idle;
  if (overlayFrames) {
    const dated = records.filter(row => row.scene === 'upcoming');
    assert(dated.length === options.length && dated.every(row => row.ink.pixels > 0), '每款下一件状态都须采到实际日期和标题字形');
    const affected = records.filter(row => row.ink.peakChanged > 0).map(row => ({ id: row.id, scene: row.scene, ...row.ink }));
    assert.deepEqual(affected, [], '叠加动效时纸笺读数的实际字形不应被染色');
    pass('逐项隐藏装饰再隐藏文字，使用两份原生参考帧提取实际字形，与各款动效多帧对照');
  }
  const weak = records.filter(row => row.id !== 'motion-off-control' && row.ratio < .01);
  assert.deepEqual(weak.map(row => row.id + '/' + row.scene + '=' + row.ratio.toFixed(4)), [],
    '每款插件的真实画面中均须有可辨的装饰运动');
  pass((records.length - 1) + ' 个场景的文字和图标以外均有 ≥1% 装饰区域发生像素变化，减少动效对照组保持静止');
};
