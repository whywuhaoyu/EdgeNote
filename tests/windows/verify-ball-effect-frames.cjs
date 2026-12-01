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

module.exports = async function verifyBallEffectFrames({ main, bench, state, change, wait, pass, windowFor, getPid, day, report, run, overlayFrames }) {
  assert.match(process.env.EDGENOTE_QA_DESKTOP, /^EdgeNoteQA\d+$/);
  assert.equal((await state()).data.items.length, 0);
  const output = path.join(run, 'ball-effect-frames');
  const records = [];
  const catalog = [];
  const update = async patch => change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, ...patch } });
  const addTask = async (id, offset) => change(main, { type: 'saveEntry', id, expectedRevision: null, kind: 'task',
    categoryId: (await state()).data.defaultCategories.task, text: overlayFrames ? '每周四完成周报发给张总' : '核对样张',
    schedule: { date: day(offset), time: null, repeat: 'none', remind: false } });
  report.ballEffectFrames = { threshold: { minChannelDifference: 16, minChangedRatio: .01 }, records };
  await main.emulateMedia({ reducedMotion: 'no-preference', forcedColors: 'none' });
  await update({ dock: 'float', islandMotion: 'soft', reducedMotion: false, floatingIslandAutoShape: false,
    floatingIslandSize: overlayFrames ? 48 : 96, islandCompactContent: 'detail', islandContent: 'today', floatingIslandDisplay: 'smart',
    floatingBallEmptyMode: 'next' });
  const ball = main.getByTestId('floating-island-ball');
  await ball.waitFor();
  await main.mouse.move(-8, -8);
  await bench.getByRole('tab', { name: '外观', exact: true }).click();
  await bench.getByRole('group', { name: '外观对象' }).getByRole('button', { name: '悬笺球', exact: true }).click();
  const library = bench.getByRole('region', { name: '动态插件', exact: true });
  const groups = library.getByRole('group', { name: '动效类别' });
  const categories = ['环绕', '扫描', '水波', '机械', '纸墨', '微景'];

  async function sample(scene, id, design) {
    const frame = await wait(async () => {
      const win = windowFor('悬笺 EdgeNote');
      const dom = await ball.evaluate((button, { scene, design, overlayFrames }) => {
        const surface = button.querySelector('.island-ball-surface');
        const svg = surface?.querySelector('.ball-design-visual svg');
        if (button.matches(':hover') || !svg || svg.dataset.ballScenario !== scene ||
            !svg.querySelector('[data-layer-id="' + design.layers[0].id + '"]') ||
            surface.dataset.shape !== (overlayFrames ? 'circle' : design.base.shape)) return null;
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
        return { size: [innerWidth, innerHeight].map(v => Math.round(v * devicePixelRatio)), shape: surface.dataset.shape,
          surface: rect(surface.getBoundingClientRect()), foreground, activeTracks: svg.getAnimations({ subtree: true }).length };
      }, { scene, design, overlayFrames });
      return dom && win?.width === dom.size[0] && win.height === dom.size[1] && { ...dom, hwnd: win.hwnd };
    }, '等候桌面球实际加载 ' + id + '/' + scene);
    const folder = path.join(output, scene, id);
    const config = { ...frame, folder, pid: getPid() };
    const result = nativeFrames('grab', config);
    if (overlayFrames) {
      const settledPaint = () => main.evaluate(() => new Promise(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 60)))));
      // Removing the composited layer switches WebView2 text from grey antialiasing to ClearType.
      // Suppress the shapes' paint while preserving the animated SVG and its compositing context.
      const hideOverlay = await main.addStyleTag({ content:
        '.ball-effect-overlay [data-layer-id] :is(path,ellipse,rect) { fill-opacity: 0 !important; stroke-opacity: 0 !important; }' });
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

  for (const scene of ['empty', 'upcoming', 'idle']) {
    if (scene === 'upcoming') await addTask('qa-next', 1);
    if (scene === 'idle') await addTask('qa-today', 0);
    for (const category of categories) {
      await groups.getByRole('button', { name: category, exact: true }).click();
      const options = await library.locator('button[data-effect-choice]').evaluateAll(nodes => nodes.map(n => n.dataset.effectChoice));
      assert.equal(options.length, 5, category);
      for (const id of options) {
        const design = JSON.parse(fs.readFileSync(path.join(__dirname, '../../src/ball-effects', id + '.json'), 'utf8'));
        await library.locator('button[data-effect-choice="' + id + '"]').click();
        await library.getByRole('button', { name: overlayFrames ? '只用动效' : '应用整套', exact: true }).click();
        const active = await wait(async () => {
          const value = (await state()).data.settings.activeBallDesign?.design;
          if (overlayFrames) return value?.motionMix?.defaultEffect === id && value.motionMix.effects.find(item => item.id === id)?.design;
          return value?.name === design.name && value;
        }, '设置插件实际应用 ' + design.name);
        const comparable = value => JSON.parse(JSON.stringify(value, (_, item) =>
          typeof item === 'number' ? Math.round(item * 1e9) / 1e9 : item));
        assert.deepEqual(comparable(active), comparable(design), '候选程序内置资源对应独立插件文件 ' + id);
        await sample(scene, id, design);
        if (scene === 'idle') catalog.push({ id, category, name: design.name });
      }
    }
    pass('从设置入口逐个应用 30 款，在 ' + scene + ' 实球采样 240 张原生窗口画面');
  }
  await update({ reducedMotion: true });
  const last = (await state()).data.settings.activeBallDesign.design;
  await wait(() => ball.locator('.ball-design-visual svg').evaluate(svg =>
    svg.getAnimations({ subtree: true }).length === 0), '减少动效后停止真实球面的装饰');
  const off = await sample('idle', 'motion-off-control', overlayFrames ? last.motionMix.effects[0].design : last);
  assert.equal(off.changed, 0, '关闭动效的相同场景在装饰区域应完全稳定');
  report.ballEffectFrames.galleries = Object.fromEntries(['idle', 'empty', 'upcoming'].map(scene => {
    const summary = nativeFrames('gallery', { folder: output, rows: catalog, scene });
    return [scene, path.join(path.relative(run, output), summary.file)];
  }));
  report.ballEffectFrames.gallery = report.ballEffectFrames.galleries.idle;
  if (overlayFrames) {
    const dated = records.filter(row => row.scene === 'upcoming');
    assert(dated.length === 30 && dated.every(row => row.ink.pixels > 0), '每款下一件状态都须采到实际日期和标题字形');
    const affected = records.filter(row => row.ink.peakChanged > 0).map(row => ({ id: row.id, scene: row.scene, ...row.ink }));
    assert.deepEqual(affected, [], '叠加动效时纸笺读数的实际字形不应被染色');
    pass('逐项隐藏装饰再隐藏文字，使用两份原生参考帧提取实际字形，与各款动效多帧对照');
  }
  const weak = records.filter(row => row.id !== 'motion-off-control' && row.ratio < .01);
  assert.deepEqual(weak.map(row => row.id + '/' + row.scene + '=' + row.ratio.toFixed(4)), [],
    '每款插件的真实画面中均须有可辨的装饰运动');
  pass('90 个场景的文字和图标以外均有 ≥1% 装饰区域发生像素变化，减少动效对照组保持静止');
};
