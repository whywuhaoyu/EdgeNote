const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const packPath = path.join(__dirname, '../../sales/桌面效率套装.edgenote-pack.json');
const pack = require(packPath);
const catalog = require('../../src/sales-pack/catalog.json');
const sampleIds = catalog.items.filter(item => item.sample).map(item => item.id);

module.exports = async ({ main, bench, state, invoke, change, wait, pass, shot, day, windowFor, getPid, run, report, restart, getPage }) => {
  const offline = page => page.context().route(/^https?:\/\//, route => {
    const host = new URL(route.request().url()).hostname;
    return host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' ? route.continue() : route.abort('internetdisconnected');
  });
  await offline(main);
  const section = bench.getByRole('region', { name: '导入球面与模板', exact: true });
  const button = name => section.getByRole('button', { name, exact: true });
  const names = snapshot => ({
    ball: snapshot.data.settings.ballDesigns?.map(preset => preset.design.name) ?? [],
    template: snapshot.data.templates.map(template => template.name),
  });
  const choose = item => section.getByRole('button', { name: new RegExp('^' + item.name) }).click();
  const save = async item => {
    await choose(item);
    await button(item.kind === 'ball' ? '保存到我的球面' : '保存到我的模板').click();
    await section.getByText('已保存，保留你的版本').waitFor();
  };
  const settings = async patch => change(bench, { type: 'setSettings', settings: { ...(await state()).data.settings, ...patch } });
  await bench.getByRole('tab', { name: '数据与备份', exact: true }).click();
  assert.equal(await bench.getByRole('heading', { name: '购买与授权' }).count(), 0);
  const checkFrame = async () => {
    await bench.mouse.move(4, 4);
    return section.evaluate(pack => {
      const style = getComputedStyle(pack);
      const buttonStyle = getComputedStyle(pack.querySelector('button:not(.sales-pack-toggle)'));
      const adjacentStyle = getComputedStyle(pack.previousElementSibling);
      const bounds = pack.getBoundingClientRect();
      const preview = pack.querySelector('.sales-pack-content')?.getBoundingClientRect();
      return style.borderTopWidth === '1px' && style.borderTopColor === adjacentStyle.borderTopColor &&
        style.backgroundColor === adjacentStyle.backgroundColor && style.borderRadius === adjacentStyle.borderRadius &&
        buttonStyle.borderTopWidth === '1px' && buttonStyle.borderTopColor === style.borderTopColor &&
        (!preview || (preview.left > bounds.left && preview.right < bounds.right && preview.bottom < bounds.bottom));
    });
  };
  await button('查看示例').scrollIntoViewIfNeeded();
  assert(await checkFrame(), '收起的内容包与相邻卡片边框、圆角及纸色一致');
  await shot(bench, 'free-content-collapsed');
  assert.equal(await section.locator('.sales-pack-content').count(), 0);
  const openFromCollapsed = bench.waitForEvent('filechooser');
  await button('打开内容包文件').click();
  const fileChooser = await openFromCollapsed;
  await fileChooser.setFiles(packPath);
  await section.getByRole('status').filter({ hasText: '已打开内容包，共 12 项。' }).waitFor();
  assert.equal(await section.locator('.sales-pack-choices button').count(), 12);
  await button('返回内置示例').click();
  const input = section.locator('input[type=file]');
  const open = async (file, count) => {
    await input.setInputFiles(file);
    await section.getByRole('status').filter({ hasText: '已打开内容包，共 ' + count + ' 项。' }).waitFor();
    assert.equal(await section.locator('.sales-pack-choices button').count(), count);
  };
  assert.equal(await section.locator('.sales-pack-choices button').count(), 2);
  await button('打开内容包文件').waitFor();
  assert(await checkFrame(), '展开后的文件入口、列表与预览仍在同一张卡片内');
  await section.scrollIntoViewIfNeeded();
  await shot(bench, 'free-content-expanded', 'allow');
  await button('收起预览').click();
  await section.locator('.sales-pack-content').waitFor({ state: 'detached' });
  assert(await checkFrame(), '再次收起后仍保留卡片和按钮边框');
  await button('查看示例').click();
  for (const item of catalog.items.filter(value => value.sample)) await save(item);
  await section.locator('.sales-pack-detail').scrollIntoViewIfNeeded();
  await shot(bench, 'free-content-samples', 'allow');
  pass('普通安装直接选装一个样例球面与一份办公模板，无需许可证');
  const [firstBall, firstTemplate] = sampleIds;
  const first = pack.items.find(item => item.id === firstBall);
  assert(Object.values((await state()).data.settings.ballDesigns[0].design.states).every(scene => !scene.tracks?.length));
  // 模拟旧库中曾经保存、且已经由用户改过名称的动画原件，再从完整内容包读取同一个 ID。
  await change(bench, { type: 'saveBallDesign', id: firstBall, design: { ...first.design, name: '我的青瓷花雨' } });
  const { revision, ...changedTemplate } = (await state()).data.templates.find(item => item.id === firstTemplate);
  await change(bench, { type: 'saveTemplate', expectedRevision: revision, template: {
    ...changedTemplate, name: '我的会议跟进', text: changedTemplate.text + '\n\n保留我的新内容。',
  } });
  const made = names(await state());
  await input.setInputFiles({ name: '损坏内容包.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
  await section.getByRole('alert').filter({ hasText: /不支持/ }).waitFor();
  assert.deepEqual(names(await state()), made);
  for (const [filename, kind] of [['桌搭成品包.edgenote-pack.json', 'ball'], ['办公流程包.edgenote-pack.json', 'template']]) {
    await open(path.join(path.dirname(packPath), filename), 5);
    for (const item of catalog.items.filter(item => !item.sample && item.kind === kind)) await save(item);
  }
  await open(packPath, 12);
  pass('两个单包分别安装五项，打开合包十二项均可预览；损坏文件不改原资料');
  const saved = await state();
  assert.equal(saved.data.settings.ballDesigns.length, 6);
  assert.equal(saved.data.templates.filter(value => catalog.items.some(item => item.id === value.id)).length, 6);
  assert(saved.data.settings.ballDesigns.some(value => value.id === firstBall && value.design.name === '我的青瓷花雨'));
  assert(saved.data.templates.some(value => value.id === firstTemplate && value.text.includes('保留我的新内容。')));
  await change(bench, { type: 'saveBallDesign', id: first.id, design: first.design, createOnly: true });
  assert((await state()).data.settings.ballDesigns.some(value => value.id === firstBall && value.design.name === '我的青瓷花雨'));
  await choose(catalog.items.find(item => item.id === firstTemplate));
  await section.getByText('看填写示例', { exact: true }).click();
  await section.getByText('共享日程已更新', { exact: false }).waitFor();
  await section.locator('.sales-pack-detail').scrollIntoViewIfNeeded();
  await shot(bench, 'sale-template-example');
  pass('合包沿用单包和样例原标识，填写示例可读，已装项目和个人修改均保留');
  for (const [id, name] of [['author-a', '甲的回访流程'], ['author-b', '乙的回访流程']]) {
    const template = { ...changedTemplate, id: 'shared-template', name, text: name + '的独立内容' };
    const custom = { format: pack.format, version: 1, id, items: [{ id: template.id, kind: 'template', template }] };
    await open({ name: id + '.edgenote-pack.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(custom)) }, 1);
    await save({ name, kind: 'template' });
  }
  const savedCustom = (await state()).data.templates.filter(value => ['甲的回访流程', '乙的回访流程'].includes(value.name));
  assert.equal(savedCustom.length, 2);
  assert.notEqual(savedCustom[0].id, savedCustom[1].id);
  pass('两个独立作者的内容包复用同一条目标识，两个模板均能独立选装');
  const extra = { id: 'qa-independent-ball', kind: 'ball', design: { ...first.design, name: '个人样式' } };
  for (let i = (await state()).data.settings.ballDesigns.length; i < 24; i++) {
    await change(bench, { type: 'saveBallDesign', id: 'qa-slot-' + i, design: { ...first.design, name: '测试球面' + i }, createOnly: true });
  }
  await open({ name: '个人作品.edgenote-pack.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
    format: pack.format, version: 1, id: 'qa-authored-pack', items: [extra],
  })) }, 1);
  assert(await button('保存到我的球面').isDisabled());
  await button('直接应用球面').click();
  await section.getByRole('status').filter({ hasText: '球面已应用。' }).waitFor();
  assert.equal((await state()).data.settings.ballDesigns.length, 24);
  assert.equal((await state()).data.settings.activeBallDesign.design.name, '个人样式');
  await button('返回内置示例').click();
  assert.equal(await section.locator('.sales-pack-choices button').count(), 2);
  await open(packPath, 12);
  pass('第三方独立编写的内容包可打开，24槽满时可直接应用且不挤占或覆盖已有球面');


  const fold = main.getByRole('button', { name: '收起纸笺面板', exact: true });
  if (await fold.isVisible()) await fold.click();
  await wait(async () => await main.getByTestId('app').getAttribute('data-mode') === 'compact', '收起实球面板');
  await main.mouse.move(-8, -8);
  await main.emulateMedia({ reducedMotion: 'no-preference', forcedColors: 'none' });
  await settings({ dock: 'float', islandContent: 'today', floatingIslandSize: 96, floatingIslandAutoShape: false,
    floatingIslandDisplay: 'smart', floatingBallEmptyMode: 'idle', islandCompactContent: 'detail',
    reducedMotion: false, islandMotion: 'soft' });
  const ball = main.getByTestId('floating-island-ball');
  await ball.waitFor();
  const due = new Date();
  due.setHours(17, 45, 0, 0);
  await change(main, { type: 'saveEntry', id: 'sale-qa-task', expectedRevision: null, kind: 'task', text: '交付周报',
    categoryId: (await state()).data.defaultCategories.task, schedule: {
      date: day(), time: '17:45', repeat: 'none', remind: false,
    } });
  const root = path.join(run, 'sale-ball-frames');
  report.saleBallFrames = [];
  for (const [scene, seconds] of [['idle', 3600], ['deadline', 160]]) {
    await main.evaluate(target => {
      window.saleRealNow ??= Date.now;
      Date.now = () => target;
    }, due.getTime() - seconds * 1000);
    for (const item of catalog.items.filter(value => value.kind === 'ball')) {
      await choose(item);
      await button('应用已保存的球面').click();
      await section.getByRole('status').filter({ hasText: '球面已应用。' }).waitFor();
      const frame = await wait(async () => {
        const win = windowFor('悬笺 EdgeNote');
        const dom = await ball.evaluate((button, scene) => {
          const surface = button.querySelector('.island-ball-surface');
          const svg = surface?.querySelector('.ball-design-visual svg');
          if (button.matches(':hover') || svg?.dataset.ballScenario !== scene) return null;
          const bounds = element => {
            const rect = element.getBoundingClientRect();
            return [rect.x, rect.y, rect.right, rect.bottom].map(value => Math.round(value * devicePixelRatio));
          };
          const face = surface.querySelector('.island-ball-face');
          return { shape: surface.dataset.shape, size: [innerWidth, innerHeight].map(v => Math.round(v * devicePixelRatio)),
            surface: bounds(surface), foreground: [...face.children].map(bounds), tracks: svg.getAnimations({ subtree: true }).length };
        }, scene);
        const design = (await state()).data.settings.activeBallDesign;
        return dom && design?.id === item.id && win?.width === dom.size[0] && win.height === dom.size[1]
          ? { ...dom, hwnd: win.hwnd } : null;
      }, '桌面窗口呈现 ' + item.name + ' / ' + scene);
      const folder = path.join(root, scene, item.id);
      const legacy = item.id === firstBall;
      const tracks = legacy ? first.design.states[scene].tracks : [];
      assert.equal(frame.tracks, tracks.length);
      const cycleMs = Math.max(0, ...tracks.map(track => track.durationMs));
      const result = spawnSync('python', ['-B', '-X', 'utf8', path.join(__dirname, 'ball-effect-frames.py'), 'grab'], {
        input: JSON.stringify({ ...frame, folder, pid: getPid(), cycleMs }), encoding: 'utf8', windowsHide: true, timeout: cycleMs + 15000,
      });
      assert.equal(result.status, 0, result.error?.message ?? result.stderr);
      const observed = JSON.parse(result.stdout);
      if (legacy) assert(observed.ratio >= .008, '旧版保存的图层仍须播放：' + item.name + '/' + scene);
      else assert.equal(observed.changed, 0, '新导入静态球面的装饰须稳定：' + item.name + '/' + scene);
      report.saleBallFrames.push({ name: item.name, scene, folder: path.relative(run, folder), ...observed });
    }
  }
  pass('六款套装实球在日常、临期保留读数：新导入的五款图层静止，旧版曾保存的原件继续播放');
  const stateFolder = path.join(run, '到期与逾期实拍');
  fs.mkdirSync(stateFolder);
  const captureState = filename => {
    const window = windowFor('悬笺 EdgeNote');
    assert(window);
    const result = spawnSync('python', ['-B', '-X', 'utf8', path.join(__dirname, 'print-owned.py'),
      String(window.hwnd), String(getPid()), path.join(stateFolder, filename)], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  };
  report.saleBallDeadlineStates = [];
  for (const [scene, label, after] of [['due', '已到期', 100], ['overdue', '已逾期', 6500]]) {
    // Freeze only this WebView's business clock; the actual compositor animations run at normal speed.
    await main.evaluate(target => { Date.now = () => target; }, due.getTime() + after);
    for (const item of pack.items.filter(value => value.kind === 'ball')) {
      await choose({ name: item.design.name });
      await button('应用已保存的球面').click();
      await section.getByRole('status').filter({ hasText: '球面已应用。' }).waitFor();
      const expected = item.design.states[scene];
      const graphic = ball.locator('.ball-design-visual svg[data-ball-scenario="' + scene + '"]');
      await graphic.waitFor({ timeout: 12000 });
      const count = item.id === firstBall ? (expected.tracks?.length ?? 0) : 0;
      await wait(async () => {
        const actual = await graphic.evaluate(svg => ({
          layers: [...svg.querySelectorAll('[data-layer-id]')].map(layer => layer.dataset.layerId),
          times: svg.getAnimations({ subtree: true }).map(animation => animation.effect.getTiming().iterations),
        }));
        return expected.layerIds.every(id => actual.layers.includes(id)) && actual.times.length === count &&
          actual.times.every(iterations => iterations === 1);
      }, item.design.name + ' ' + label + '动作次数');
      assert.equal(await ball.locator('.island-ball-value').innerText(), label);
      assert.equal((await state()).data.settings.activeBallDesign.id, item.id);
      const file = item.design.name + '-' + label + '.png';
      captureState(file);
      if (scene === 'due' && item.id === firstBall) {
        assert(count > 0);
        await wait(() => graphic.evaluate(svg => svg.getAnimations({ subtree: true }).every(track => track.playState === 'finished')),
          item.design.name + '到期单次动作结束');
      } else {
        assert.equal(count, 0);
        await main.waitForTimeout(500);
        const second = item.design.name + '-' + label + '复核.png';
        captureState(second);
        assert(fs.readFileSync(path.join(stateFolder, file)).equals(fs.readFileSync(path.join(stateFolder, second))),
          item.design.name + '逾期读数或图层仍在变化');
      }
      report.saleBallDeadlineStates.push({ name: item.design.name, scene, label, tracks: count, file: path.join('到期与逾期实拍', file) });
    }
  }
  await main.evaluate(() => { Date.now = window.saleRealNow; delete window.saleRealNow; });
  pass('到期与逾期显示对应读数，旧原件保留单次到期动作，新导入球面的图层继续静止');
  main = await restart();
  await offline(main);
  const reopened = await state();
  assert.equal(reopened.data.settings.ballDesigns.length, 24);
  assert(reopened.data.settings.ballDesigns.some(preset => preset.id === firstBall && preset.design.name === '我的青瓷花雨'));
  assert(reopened.data.templates.some(item => item.id === firstTemplate && item.text.includes('保留我的新内容。')));
  for (const custom of savedCustom) {
    assert(reopened.data.templates.some(item => item.id === custom.id && item.text === custom.text));
  }
  await invoke(main, 'open_workbench', { section: 'settings' });
  const reopenedBench = await getPage('workbench');
  await reopenedBench.getByRole('tab', { name: '数据与备份', exact: true }).click();
  const reopenedPack = reopenedBench.getByRole('region', { name: '导入球面与模板', exact: true });
  await reopenedPack.getByRole('button', { name: '查看示例', exact: true }).click();
  await reopenedPack.getByText('已保存，保留你的版本').waitFor();
  pass('隔离 WebView2 拦截公网请求，正常重启后 24 款球面和自行编辑的样例均可重开');
};
