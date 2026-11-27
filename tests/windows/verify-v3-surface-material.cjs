const assert = require('node:assert/strict');

module.exports = async ({ main, bench, invoke, state, change, wait, shot, pass, probe, windowFor, restart, getPage, report }) => {
  if (process.env.EDGENOTE_DESKTOP_BACKDROP_ONLY === '1') return verifyDesktopBackdrop({ main, bench, state, change, wait, shot, pass, probe, windowFor });
  const labels = { island:'纸笺岛', ball:'悬笺球', quickPanel:'纸笺面板', workbench:'纸笺中心' };
  const modes = ['paper', 'frosted', 'clear', 'acrylic', 'gradient'];
  const materialLabels = ['纸面', '磨砂玻璃', '清透玻璃', '亚克力', '渐变玻璃'];
  const settings = async () => (await state()).data.settings;
  const app = () => main.getByTestId('app');
  const center = () => bench.locator('.workbench');
  const controls = () => bench.getByRole('group', { name:'外观对象', exact:true });
  const tab = name => bench.getByRole('tab', { name, exact:true });
  const button = (name, page = bench) => page.getByRole('button', { name, exact:true });
  const preview = () => bench.locator('.appearance-desktop-preview');
  const option = target => bench.getByRole('combobox', { name:labels[target] + '材质', exact:true });
  const opacityInput = target => bench.getByRole('spinbutton', { name:labels[target] + '不透明度数值', exact:true });
  const style = (locator, property) => locator.evaluate((node, name) => getComputedStyle(node).getPropertyValue(name).trim(), property);
  const brightness = () => style(preview(), 'background-image');
  const go = async target => {
    await button(labels[target], controls()).click();
    await option(target).waitFor();
    assert.equal(await preview().count(), 1);
    assert.equal(await opacityInput(target).count(), 0, '外观只调整材质，透明度集中在通用');
  };
  const saveMaterial = async (target, material, expected = material) => {
    await option(target).selectOption(material);
    await wait(async () => (await preview().getAttribute('data-surface')) === expected,
      labels[target] + '材质应用到预览');
  };
  const saveOpacity = async (target, value) => {
    await tab('通用').click();
    const input = opacityInput(target);
    await input.fill(String(value));
    await input.press('Enter');
    await wait(async () => {
      const snapshot = await state();
      return snapshot.savedRevision === snapshot.revision && snapshot.data.settings.surfaceOpacities?.[target] === value;
    }, labels[target] + '不透明度从通用设置保存');
    await tab('外观').click();
    await go(target);
    if (target === 'island') await button('预览收起').click();
    assert.equal(await style(preview(), '--material-alpha'), value + '%', labels[target] + '预览读取通用设置');
  };
  const expectIsland = (target, material, percent) => wait(async () =>
    (await app().getAttribute('data-surface-target')) === target && (await app().getAttribute('data-surface')) === material &&
      (percent === undefined || await style(app(), '--material-alpha') === percent + '%'),
    labels[target] + '实际窗口应用材质与不透明度');
  const mode = target => wait(async () => (await app().getAttribute('data-mode')) === target, '岛切换到 ' + target);
  const fold = async () => { await button('收起纸笺面板',main).click(); await mode('compact'); };
  const changeDock = async dock => {
    const current = await settings();
    await change(main, { type:'setSettings', settings:{ ...current, dock, islandExpandTrigger:'click' } });
    await wait(async () => (await app().getAttribute('class')).includes('dock-' + dock), '隔离纸笺岛 ' + dock);
  };

  await bench.getByRole('tab', { name:'外观', exact:true }).click();
  assert.deepEqual(await controls().getByRole('button').evaluateAll(nodes => nodes.map(node => node.dataset.object)),
    ['theme','wallpaper','island','ball','quickPanel','workbench','typography']);
  assert.equal(await controls().getByRole('button').evaluateAll(nodes => nodes.filter(node => node.querySelector('.glyph, .appearance-object-mark')).length), 7,
    '外观选项都有各自图标');
  await go('island');
  assert.equal(await option('island').inputValue(), 'paper');
  assert.deepEqual(await option('island').locator('option').allTextContents(), materialLabels);
  const islandPaints = [];
  for (const material of modes) {
    await saveMaterial('island', material);
    await expectIsland('island', material, 100);
    const surface = main.locator('.island-compact-surface');
    islandPaints.push([await style(surface,'background-image'), await style(surface, 'background-color')]);
  }
  assert.equal(new Set(islandPaints.map(value => JSON.stringify(value))).size, modes.length);
  await saveMaterial('island', 'clear');
  await tab('通用').click();
  const opacityGroup = bench.getByRole('region', { name:'窗口不透明度', exact:true });
  assert.deepEqual(await opacityGroup.getByRole('slider').evaluateAll(nodes => nodes.map(input => input.id)),
    ['appearance-ball-opacity', 'appearance-island-opacity', 'appearance-quickPanel-opacity', 'appearance-workbench-opacity']);
  await shot(bench,'surface-settings-general');
  await saveOpacity('island', 81);
  await expectIsland('island', 'clear', 81);
  const region = probe('region', windowFor('悬笺 EdgeNote').hwnd);
  assert.deepEqual(region.corners, [false,false,false,false]);
  assert.ok(region.center && region.edges.every(Boolean));
  assert.notEqual(region.backdrop, 3, '透明纸笺岛保留原生裁剪');
  await shot(main,'surface-live-island');

  await main.getByTestId('capsule').dispatchEvent('click');
  await expectIsland('quickPanel', 'clear', 100);
  await fold();
  await changeDock('float');
  await expectIsland('ball', 'clear', 100);
  await go('ball');
  assert.equal(await option('ball').inputValue(), 'inherit');
  assert.equal(await preview().getAttribute('data-surface'), 'clear');
  await saveMaterial('ball', 'acrylic');
  await saveOpacity('ball', 73);
  await expectIsland('ball', 'acrylic', 73);
  const ballFace = main.locator('.island-floating-ball > .island-ball-surface');
  const ballColor = await style(ballFace,'background');
  assert.match(ballColor, /gradient/,'球面不仅切换数据，也绘制材质');
  const shielding = await ballFace.locator('.island-ball-face').evaluate(node => getComputedStyle(node, '::after').backgroundImage);
  assert.match(shielding, /radial-gradient/, '球面低透明度保留柔和的文本遮底');
  await shot(main,'surface-live-ball');

  await go('quickPanel');
  assert.equal(await option('quickPanel').inputValue(), 'inherit');
  assert(await bench.getByRole('group',{name:'分类栏位置',exact:true}).evaluate(group => {
    const segments = group.querySelector('.island-settings-segments');
    const bounds = segments.getBoundingClientRect();
    return [...segments.querySelectorAll('label > span')].every(span => {
      const item = span.getBoundingClientRect();
      return Math.abs((bounds.top + bounds.bottom) / 2 - (item.top + item.bottom) / 2) <= 1;
    });
  }), '分类栏三个位置在控制框内垂直居中');
  await saveMaterial('quickPanel', 'gradient');
  await saveOpacity('quickPanel', 69);
  await main.getByTestId('floating-island-ball').click();
  await expectIsland('quickPanel', 'gradient', 69);
  assert.match(await style(app(),'background-image'),/linear-gradient/);
  const headerAlpha = await main.locator('.island-feed-head').evaluate(node => {
    const canvas = document.createElement('canvas').getContext('2d');
    canvas.fillStyle = getComputedStyle(node).backgroundColor;
    canvas.fillRect(0,0,1,1);
    return canvas.getImageData(0,0,1,1).data[3] / 255;
  });
  assert(headerAlpha >= .90 && headerAlpha < 1, '面板标题栏降低背景干扰，仍保留透明合成');
  const itemRows = main.locator('.island-event');
  await itemRows.first().waitFor();
  const itemAlphas = await itemRows.evaluateAll(rows => {
    const pixel = document.createElement('canvas').getContext('2d');
    return rows.map(row => {
      pixel.clearRect(0, 0, 1, 1);
      pixel.fillStyle = getComputedStyle(row).backgroundColor;
      pixel.fillRect(0, 0, 1, 1);
      return pixel.getImageData(0, 0, 1, 1).data[3] / 255;
    });
  });
  assert(itemAlphas.every(alpha => alpha <= .1), '透明面板事项行没有额外铺上实底');
  await shot(main,'surface-live-quick-panel');
  await fold();
  pass('纸笺岛五种材质分别可见，悬笺球及纸笺面板初始跟随纸笺岛，通用设置集中调整四处不透明度');

  await go('workbench');
  await saveMaterial('workbench','frosted');
  await saveOpacity('workbench',66);
  assert.equal(await style(center(),'--material-alpha'),'100%', '偏好设置保持阅读实底');
  const palettes = [];
  for (const backdrop of ['浅色桌面','深色桌面']) {
    await button(backdrop).click();
    const expected = await brightness();
    assert.notEqual(expected, 'none');
    for (const target of ['island','ball','quickPanel','workbench']) {
      await go(target);
      assert.equal(await preview().getAttribute('data-backdrop'),backdrop === '浅色桌面' ? 'light' : 'dark');
      assert.equal(await brightness(),expected, '四种预览的桌面背景相同 ' + backdrop);
    }
    palettes.push(expected);
  }
  assert.notEqual(palettes[0],palettes[1]);
  await shot(bench,'surface-preview-center-dark');
  await go('quickPanel');
  await shot(bench,'surface-preview-quick-panel-dark');
  await button('浅色桌面').click();
  await go('ball');
  await shot(bench,'surface-preview-ball-light');
  await go('island');
  await shot(bench,'surface-preview-island-light');
  pass('四处预览共享浅色和深色桌面样式，切换外观对象保留桌面选择');

  await button('返回纸笺中心').click();
  await center().locator('.workbench-heading h1').waitFor();
  assert.equal(await style(center(),'--material-alpha'),'66%');
  const frame = windowFor('悬笺 · 纸笺中心');
  assert(frame,'Windows 窗口使用纸笺中心名称');
  const backdrop = probe('backdrop',frame.hwnd).systemBackdrop;
  assert(backdrop === 1 || backdrop === null, '纸笺中心材质不会启用另一个系统矩形底层');
  await button('最大化纸笺中心').click();
  await wait(async () => await center().getAttribute('data-maximized') === 'true' &&
    parseFloat(await style(center(),'--material-alpha')) >= 94, '最大化实际底色提高可读性');
  assert.equal((await settings()).surfaceOpacities.workbench,66,'最大化保护仅影响显示');
  const wide = await center().evaluate(node => {
    const rail = node.querySelector('.category-rail');
    const head = node.querySelector('.workbench-heading');
    const first = node.querySelector('.workbench-entry');
    const header = node.querySelector('.workbench-titlebar');
    const rect = element => element.getBoundingClientRect();
    return { viewport:window.innerWidth, gutter:rect(head).left - rect(rail).right, titleWidth:rect(head).width,
      cardOffset:Math.abs(rect(first).left - rect(head).left),
      chromeColor:getComputedStyle(header).backgroundColor, railColor:getComputedStyle(rail).backgroundColor };
  });
  if (wide.viewport >= 1240) {
    assert(wide.gutter >= 0 && wide.gutter <= 100 && wide.titleWidth <= 1345 && wide.cardOffset <= 2,
      '宽屏列表和标题保持同一阅读列 ' + JSON.stringify(wide));
  }
  for (const color of [wide.chromeColor,wide.railColor]) {
    assert.notEqual(color,'rgba(0, 0, 0, 0)','最大化的标题栏和分类背景有底色');
  }
  await shot(bench,'surface-live-center-maximized');
  await button('设置').click();
  await bench.getByRole('tab',{ name:'外观',exact:true }).click();
  await go('quickPanel');
  const widePreview = await preview().evaluate(node => {
    const bounds = node.getBoundingClientRect();
    return { width:bounds.width, height:bounds.height, centerGap:Math.abs((bounds.left + bounds.right - innerWidth) / 2) };
  });
  assert(widePreview.width <= 1060 && widePreview.height <= 330 && widePreview.centerGap <= 32,
    '最大化设置的预览保持居中和合理宽度');
  await shot(bench,'surface-settings-maximized');
  await button('返回纸笺中心').click();
  await button('还原纸笺中心').click();
  await wait(async () => await center().getAttribute('data-maximized') === null &&
    await style(center(),'--material-alpha') === '66%', '还原后恢复用户设定的透明度');
  pass('纸笺中心最大化能稳定阅读，列表和标题对齐，恢复窗口保留用户设置');

  main = await restart();
  await expectIsland('ball', 'acrylic', 73);
  const saved = await settings();
  assert.deepEqual(saved.surfaceOpacities,{ island:81, ball:73, quickPanel:69, workbench:66 });
  assert.equal(saved.islandSurface,'clear');
  assert.equal(saved.quickPanelSurface,'gradient');
  assert.equal(saved.workbenchSurface,'frosted');
  await invoke(main,'open_workbench',{ section:'settings' });
  bench = await getPage('workbench');
  await bench.getByRole('tab',{ name:'外观',exact:true }).click();
  await go('ball');
  await saveMaterial('ball','inherit','clear');
  await expectIsland('ball','clear',73);
  assert.equal((await settings()).floatingIslandSurface,undefined);
  await tab('通用').click();
  await button('恢复悬笺球默认不透明度').click();
  await expectIsland('ball','clear',100);
  await button('恢复纸笺面板默认不透明度').click();
  await wait(async () => (await settings()).surfaceOpacities.quickPanel === 100,'统一恢复窗口的默认不透明度');
  pass('重启后材质和四处绝对不透明度保留，透明度重置不受材质影响');

  await change(main, { type:'setSettings', settings:{ ...(await settings()), islandCompactOpacity:80,
    islandPanelOpacity:91, islandSurface:'frosted', quickPanelSurface:undefined, surfaceOpacities:{} } });
  await expectIsland('ball','frosted',80);
  await tab('外观').click();
  await go('island');
  await saveMaterial('island','clear');
  await expectIsland('ball','clear',80);
  await main.getByTestId('floating-island-ball').click();
  await expectIsland('quickPanel','clear',82);
  await fold();
  pass('旧资料原有的隐含透明度保留，换材质后独立保存原值，继承纸笺岛的球和面板也保持不透明度');
  report.surfaceChecks = { islandPaints, region, backdrop, wide, widePreview, itemAlphas, headerAlpha };
};

async function verifyDesktopBackdrop({ main, bench, state, change, wait, shot, pass, probe, windowFor }) {
  const root = main.getByTestId('app');
  const native = () => windowFor('悬笺 EdgeNote');
  const center = () => windowFor('悬笺 · 纸笺中心');
  await change(main, { type:'setSettings', settings:{ ...(await state()).data.settings,
    dock:'float', monitor:null, islandTheme:'warm', floatingIslandSize:80, floatingIslandShape:'circle',
    floatingIslandAutoShape:false, floatingIslandSurface:'clear', quickPanelSurface:'clear', surfaceOpacities:{ ball:60, quickPanel:60 } } });
  await bench.getByRole('button',{name:'最大化纸笺中心',exact:true}).click();
  await wait(() => center()?.width >= native()?.width + 600, '测试底窗扩大到主屏');
  await wait(async () => await root.getAttribute('data-surface-target') === 'ball', '透明悬笺球原生窗');
  const setBackdrop = async color => {
    await bench.evaluate(color => {
      let layer = document.getElementById('qa-desktop-underlay');
      if (!layer) {
        layer = document.createElement('div');
        layer.id = 'qa-desktop-underlay';
        layer.setAttribute('aria-hidden','true');
        Object.assign(layer.style, { position:'fixed', inset:'0', zIndex:'99999', pointerEvents:'none' });
        document.body.append(layer);
      }
      layer.style.background = color;
    }, color);
    await bench.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  for (const [name, color] of [['dark','#102030'], ['light','#f0ded2']]) {
    const top = native();
    const behind = center();
    assert.deepEqual(probe('z-order', top.hwnd, behind.hwnd), [top.hwnd, behind.hwnd], '测试色卡位于桌面入口后方');
    assert(top.left >= behind.left && top.top >= behind.top && top.left + top.width <= behind.left + behind.width
      && top.top + top.height <= behind.top + behind.height, '桌面入口覆盖指定测试色卡');
    await setBackdrop(color);
    await shot(main, `composited-ball-${name}`);
  }
  await main.getByTestId('floating-island-ball').click();
  await wait(async () => await root.getAttribute('data-surface-target') === 'quickPanel', '半透明面板原生窗');
  for (const [name, color] of [['dark','#102030'], ['light','#f0ded2']]) {
    await setBackdrop(color);
    await shot(main, `composited-panel-${name}`);
  }
  pass('同一个原生悬笺球和纸笺面板叠在隔离测试窗两种底色上，采集实际窗口截图');
}
