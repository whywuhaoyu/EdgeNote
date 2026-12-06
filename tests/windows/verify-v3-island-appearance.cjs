const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');

const palette = {
  warm: {label:'暖白', background:'rgb(248, 245, 235)'},
  rice: {label:'生宣', background:'rgb(246, 245, 237)'},
  mist: {label:'雾青', background:'rgb(236, 242, 239)'},
  graphite: {label:'石墨', background:'rgb(36, 42, 52)'},
  aurora: {label:'极光', background:'rgb(45, 41, 68)'},
  ice: {label:'冰蓝', background:'rgb(234, 243, 252)'},
  amber: {label:'琥珀夜', background:'rgb(44, 33, 26)'},
  berry: {label:'莓紫', background:'rgb(44, 27, 41)'},
  blueprint: {label:'蓝图', background:'rgb(22, 43, 71)'},
};

async function collectContrast(page, samples) {
  return page.evaluate(samples => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d', {willReadFrequently:true});
    const rgbOn = (color, surface) => {
      context.clearRect(0,0,1,1);
      context.fillStyle = color;
      context.fillRect(0,0,1,1);
      const [r,g,b,alpha] = context.getImageData(0,0,1,1).data;
      return [r,g,b].map((value,index) => (value * alpha + surface[index] * (255 - alpha)) / 255);
    };
    const background = element => element
      ? rgbOn(getComputedStyle(element).backgroundColor,background(element.parentElement))
      : [255,255,255];
    const luminance = rgb => rgb.map(value => value / 255)
      .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
      .reduce((sum,value,index) => sum + value * [.2126,.7152,.0722][index],0);
    return samples.map(([selector,kind]) => {
      const element = document.querySelector(selector);
      if (!element || !element.getClientRects().length) throw Error('缺少可见对比样本 ' + selector);
      const css = getComputedStyle(element,kind === 'placeholder' ? '::placeholder' : null);
      const surface = background(kind === 'boundary' ? element.parentElement : element);
      const tone = kind === 'boundary' ? css.borderTopColor : css.color;
      const foreground = rgbOn(tone,surface);
      const [brighter,darker] = [luminance(foreground),luminance(surface)].sort((a,b) => b-a);
      return {selector,kind,foreground,surface,ratio:(brighter + .05)/(darker + .05)};
    });
  },samples);
}

async function observeMotion(page) {
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    window.islandMotionProbe = [];
    Element.prototype.animate = function(keyframes, options) {
      const animation = animate.call(this,keyframes,options);
      if (this.hasAttribute('data-island-motion-part')) {
        const {duration,iterations,delay} = animation.effect.getTiming();
        window.islandMotionProbe.push({frames:keyframes,duration,iterations,delay});
      }
      return animation;
    };
  });
}

function assertSpring(samples, dock) {
  const frame = samples.find(sample => sample.duration === 220 && sample.frames.length === 3);
  assert.ok(frame,dock + ' 轻弹需要 220ms 的三个关键帧');
  assert.ok(samples.every(sample => sample.iterations === 1),dock + ' 动效只播一次');
  const axis = dock === 'top' ? 1 : 0;
  const offsets = frame.frames.map(step => String(step.translate ?? '0').split(/\s+/).map(parseFloat));
  const [from,overshoot,rest] = offsets.map(vector => vector[axis] ?? 0);
  assert.ok(dock === 'right' ? from > 0 : from < 0,dock + ' 从对应屏幕边缘进入');
  assert.ok(from * overshoot < 0 && Math.abs(overshoot) <= 2,dock + ' 回弹方向正确且不超过 2px');
  assert.equal(rest,0,dock + ' 动效结束位置归零');
  assert.ok(offsets.every(vector => (vector[1-axis] ?? 0) === 0),dock + ' 垂直于停靠方向无位移');
}

module.exports = async function verifyIslandAppearance({
  main, bench, invoke, state, change, wait, shot, pass, probe, windowFor, restart, dataDir, report,
}) {
  const app = main.getByTestId('app');
  const capsule = main.getByTestId('capsule');
  const preview = bench.locator('.appearance-desktop-preview');
  const tab = name => bench.getByRole('tab',{name,exact:true});
  const radio = name => bench.getByRole('radio',{name,exact:true});
  const button = name => bench.getByRole('button',{name,exact:true});
  const surfaceButton = name => bench.getByRole('group',{name:'外观对象',exact:true})
    .getByRole('button',{name,exact:true});
  const openAppearancePage = async name => {
    if (await tab('外观').getAttribute('aria-selected') !== 'true') await tab('外观').click();
    const surface = surfaceButton(name);
    if (await surface.getAttribute('aria-pressed') !== 'true') await surface.click();
  };
  const getSettings = async () => (await state()).data.settings;
  const select = async (label, key, value) => {
    if (key === 'islandTheme') await openAppearancePage('主题');
    if (['islandMotion','islandCompactContent'].includes(key)) await openAppearancePage('纸笺岛');
    if (key === 'islandCategoryPlacement') await openAppearancePage('纸笺面板');
    const option = radio(label);
    await option.evaluate(node => node.click());
    await wait(async () => await option.isChecked(), label + ' 选中');
    await wait(async () => ((await getSettings())[key] ?? false) === value, label + ' 保存');
  };
  const setMode = async mode => {
    if (await app.getAttribute('data-mode') !== mode) {
      if (mode === 'peek') await capsule.dispatchEvent('mouseover',{relatedTarget:null});
      else if (mode === 'capture') await invoke(main,'plugin:event|emit',{event:'request-open',payload:null});
      else await app.dispatchEvent('keydown',{key:'Escape',bubbles:true});
    }
    await wait(async () => await app.getAttribute('data-mode') === mode, '事务岛切换到 ' + mode);
  };
  const checkFrame = async (side, mode, captureHeight) => {
    const [width,height] = mode === 'capture' ? [576,captureHeight] : side === 'top' ? (mode === 'compact' ? [576,42] : [576,510])
      : mode === 'compact' ? [38,112] : [360,510];
    const native = await wait(() => {
      const window = windowFor('悬笺 EdgeNote');
      if (!window) return null;
      const scale = window.dpi / 96;
      if (window.width !== Math.round(width * scale) || window.height !== Math.round(height * scale)) return null;
      const work = probe('monitor-work',window.hwnd);
      if (side === 'left' && window.left !== work.left) return null;
      if (side === 'right' && window.left + window.width !== work.right) return null;
      if (side === 'top' && window.top !== work.top) return null;
      return window;
    }, side + ' ' + mode + ' 原生窗口边缘');
    const region = probe('region',native.hwnd);
    const corners = {top:[false,false,false,false],left:[true,false,true,false],right:[false,true,false,true]};
    assert.equal(region.center,true);
    assert.deepEqual(region.edges,[true,true,true,true]);
    assert.deepEqual(region.corners,corners[side]);
    if (region.backdrop !== null) assert.equal(region.backdrop, 1, '原生窗口不绘制矩形系统底材');
    report.appearance.frames.push({side,mode,theme:await app.getAttribute('data-theme'),native,region});
  };
  const checkPaper = async (theme, mode = 'compact') => {
    await wait(async () => await app.getAttribute('data-theme') === theme, '实际事务岛纸色 ' + theme);
    const surface = mode === 'compact' ? app.locator('.island-compact-surface') : app;
    const paper = await surface.evaluate(node => {
      const css = getComputedStyle(node);
      return {background:css.backgroundColor, border:css.borderWidth};
    });
    assert.equal(paper.background, palette[theme].background);
    assert.equal(paper.border, '0px');
    report.appearance.papers.push({theme,mode,...paper});
  };
  const checkTopActions = async (theme, stage, widths) => {
    const geometry = await app.locator('.island-quick-actions').evaluate(row => {
      const bounds = element => {
        const {left,top,width,height,right,bottom} = element.getBoundingClientRect();
        return {left,top,width,height,right,bottom,fontSize:parseFloat(getComputedStyle(element).fontSize)};
      };
      const title = row.closest('.island').querySelector('.island-current-title');
      return {row:bounds(row),title:bounds(title),leading:bounds(title.closest('.island-current')).left,actions:[...row.children].map(bounds)};
    });
    const {row,title,leading,actions} = geometry;
    const label = theme + ' ' + stage;
    assert.equal(actions.length,widths.length,label + ' 顶部操作数量');
    assert.ok(Math.abs(actions[0].left-leading)<=1,label + ' 第一项与当前事项区左沿对齐');
    assert.ok(actions.at(-1).right-row.left<=row.width*.57,label + ' 动作只占栏内左侧');
    for (const [index,action] of actions.entries()) {
      assert.ok(action.width>=38 && action.width<=widths[index],label + ' 控件宽度随内容，实测 ' + action.width);
      assert.ok(action.height>=26 && action.height<=32,label + ' 保留紧凑的控件命中区，实测 ' + action.height);
      assert.ok(action.top>=title.bottom && action.fontSize<title.fontSize,label + ' 动作位于标题下方且字号小于标题');
      if (index) {
        const gap = action.left-actions[index-1].right;
        assert.ok(gap>=6 && gap<=10 && Math.abs(action.top-actions[0].top)<=1,label + ' 两项在同一行留出 8px 间距');
      }
    }
    report.appearance.topActions.push({theme,stage,...geometry});
  };

  const title = '准备周五需求评审';
  const next = '仅用于验收的后续提醒';
  report.appearance = {frames:[],papers:[],motions:[],techContrast:[],topActions:[]};
  await tab('外观').click();
  assert.equal(await surfaceButton('主题').getAttribute('aria-pressed'),'true');
  await wait(async () => await app.getAttribute('data-theme') === 'warm', '旧设置使用暖白纸色');
  assert.equal(await radio('暖白').isChecked(),true);
  assert.equal((await getSettings()).solidIslandFallback,true);
  assert.equal(await radio('纸笺与提醒').count(),0,'主题页只提供全局配色');
  await shot(bench,'01-global-theme');
  await openAppearancePage('纸笺岛');
  assert.equal(await radio('暖白').count(),0,'纸笺岛只提供自己的外观设置');
  assert.equal(await radio('纸笺与提醒').isChecked(),true);
  assert.equal(await radio('关闭').isChecked(),true);
  assert.equal(await app.getAttribute('data-motion'),'off');
  assert.equal((await getSettings()).paperPreset,'rice');
  await checkPaper('warm');
  pass('旧纸墨、实底与减少动效迁移，事务岛默认暖白且独立于全局纸墨');
  await shot(bench,'01-appearance-settings');
  await tab('通用').click();
  const limit = bench.getByRole('spinbutton', { name: '分类名称字数上限', exact: true });
  const beforeLimit = Number(await limit.inputValue());
  assert.equal(await limit.evaluate(input => getComputedStyle(input).appearance), 'textfield');
  await limit.fill('32');
  await limit.press('Enter');
  await wait(async () => (await getSettings()).categoryNameLimit === 32, '分类上限可输入两位数');
  assert(await button('增加分类名称字数上限').isDisabled());
  await button('减少分类名称字数上限').click();
  await wait(async () => (await getSettings()).categoryNameLimit === 31, '分类上限步进可写入');
  await limit.fill('1');
  await limit.press('Enter');
  await wait(async () => (await getSettings()).categoryNameLimit === 1, '分类上限最小值可写入');
  assert(await button('减少分类名称字数上限').isDisabled());
  await limit.fill(String(beforeLimit));
  await limit.press('Enter');
  await wait(async () => (await getSettings()).categoryNameLimit === beforeLimit, '恢复初始分类上限');
  await openAppearancePage('纸笺岛');
  const aside = await bench.locator('.island-appearance-aside').evaluate(node => {
    const preview = node.querySelector('.island-preview-settings').getBoundingClientRect();
    const dimensions = node.querySelector('[aria-labelledby=island-dimension-title]').getBoundingClientRect();
    return { beside: dimensions.left >= preview.right, below: dimensions.top >= preview.bottom };
  });
  assert(aside.beside || aside.below);
  pass('通用分类字数控件支持两位数并遵守边界，尺寸调节与预览不重叠');

  for (const theme of ['rice','mist','warm']) {
    await select(palette[theme].label,'islandTheme',theme);
    await checkPaper(theme);
  }
  const warm = await radio('暖白').elementHandle();
  const mist = await radio('雾青').elementHandle();
  const beforeThemeSwitch = (await state()).revision;
  await bench.evaluate(([mist,warm]) => { mist.click(); warm.click(); },[mist,warm]);
  await wait(async () => {
    const current = await state();
    return current.revision >= beforeThemeSwitch + 2 && current.savedRevision >= current.revision && current.data.settings.islandTheme === 'warm';
  }, '连点时两次主题更新均完成保存');
  assert.equal((await getSettings()).islandTheme,'warm','快速切回原纸色应保留最后一次意图');
  pass('快速切换时按点击顺序保存纸色');
  await change(main,{type:'setSettings',settings:{...(await getSettings()),solidIslandFallback:false}});
  assert.equal(await app.getAttribute('data-material'),'paper');
  assert.equal(await app.getAttribute('data-material-reason'),'native-backdrop-disabled');
  await checkPaper('warm');
  await checkFrame('top','compact');
  await shot(main,'02-top-detail');
  pass('暖白、生宣、雾青反映到 Windows 窗口，原自动材质设置下使用同色纸面且没有系统矩形背景');

  await openAppearancePage('纸笺岛');
  await button('预览左侧').click();
  await button('预览展开').click();
  assert.equal(await preview.getAttribute('data-dock'),'left');
  assert.equal(await preview.getAttribute('data-state'),'peek');
  await shot(bench,'03-preview-left');
  await button('预览右侧').click();
  await button('预览收起').click();
  assert.equal(await preview.getAttribute('data-dock'),'right');
  assert.equal(await preview.getAttribute('data-state'),'compact');
  assert.equal((await getSettings()).dock,'top');
  assert.match(await app.getAttribute('class'),/dock-top/);
  pass('预览位置和收起展开可分别切换，不改变真实停靠');

  const ball = bench.locator('.island-preview-ball');
  const ballSize = bench.getByRole('slider', { name:'悬笺球大小', exact:true });
  const ballStyle = label => bench.getByRole('radio', { name:label, exact:true });
  const firstBallSettings = await getSettings();
  const sphereMode = surfaceButton('悬笺球');
  await sphereMode.click();
  assert.equal(await sphereMode.getAttribute('aria-pressed'),'true');
  await ball.waitFor();
  assert.equal(await ballSize.isVisible(),true,'悬浮球预览旁能直接调尺寸');
  assert.equal(await radio('暖白').isVisible(),false,'悬浮球与长事务岛表单分开显示');
  assert.deepEqual(await getSettings(),firstBallSettings,'仅进入悬浮球外观不更改设置');
  const styleChoices = await bench.getByRole('group', { name:'内置球面', exact:true })
    .getByRole('radio').evaluateAll(radios => radios.map(radio => radio.value));
  assert.deepEqual(styleChoices,['paper','glow','outline']);
  const measureBallLayout = () => ball.evaluate(node => {
    const preview = node.closest('.island-preview');
    const scroller = preview.closest('.workbench-settings');
    const range = scroller.querySelector('input[type=range][id=floating-island-size]');
    const stage = preview.getBoundingClientRect();
    const slider = range.getBoundingClientRect();
    const frame = node.closest('.island-preview-ball-frame').getBoundingClientRect();
    return { x:stage.x, y:stage.y, width:stage.width, height:stage.height, viewportHeight:innerHeight,
      scroll:scroller.scrollTop, scrollHeight:scroller.scrollHeight, visibleHeight:scroller.clientHeight,
      scrollbarWidth:scroller.offsetWidth-scroller.clientWidth,
      sliderY:slider.y, sliderBottom:slider.bottom, sphereWidth:frame.width };
  });
  await shot(bench,'03-floating-ball-default-dark');
  await wait(async () => {
    const { scroll, y, height, sliderBottom, viewportHeight } = await measureBallLayout();
    return scroll === 0 && y >= 0 && y + height <= viewportHeight && sliderBottom <= viewportHeight;
  }, '新方案入口位于基础设置后方，默认窗口先完整显示主预览和尺寸调节');
  const layoutBefore = await measureBallLayout();
  const ballControls = await bench.locator('.island-ball-controls').boundingBox();
  assert.ok(ballControls && ballControls.x + ballControls.width <= layoutBefore.x, '球体基本设置放在预览左侧');
  assert.ok(Math.abs(layoutBefore.sphereWidth-firstBallSettings.floatingIslandSize) <= 1,'预览以保存的球面尺寸显示');
  assert.ok(layoutBefore.height <= 380,'悬浮球预览采用紧凑的画板');
  assert.ok(layoutBefore.y >= 0 && layoutBefore.y + layoutBefore.height <= layoutBefore.viewportHeight &&
    layoutBefore.sliderY >= 0 && layoutBefore.sliderBottom <= layoutBefore.viewportHeight,'常用窗口尺寸下预览和尺寸滑杆完整可见');
  const assertBallLayout = layout => {
    for (const key of ['x','y','width','height','scroll','scrollHeight','scrollbarWidth','sliderY','sliderBottom']) {
      assert.ok(Math.abs(layout[key]-layoutBefore[key]) <= 1,
        `调整悬浮球时 ${key} 不应移动：${layoutBefore[key]} → ${layout[key]}`);
    }
  };
  const styleFills = [];
  for (const [label,style] of [['微光','glow'],['轮廓','outline'],['纸签','paper']]) {
    const option = ballStyle(label);
    await option.evaluate(input => input.click());
    await wait(async () => await ball.getAttribute('data-ball-style') === style &&
      (await getSettings()).floatingIslandStyle === style, label + ' 即时预览并保存');
    assert.equal(await option.isChecked(),true);
    styleFills.push(await ball.evaluate(node => {
      const css = getComputedStyle(node);
      const ring = node.querySelector('.island-ball-progress');
      return [css.background, css.border, css.boxShadow, ring ? getComputedStyle(ring).stroke : ''];
    }));
    assertBallLayout(await measureBallLayout());
  }
  assert.equal(new Set(styleFills.map(value => JSON.stringify(value))).size, 3, '同一个预览实际绘制三种球面');
  const slider = await ballSize.boundingBox();
  assert(slider && slider.width > 80);
  const sliderCenter = slider.y + slider.height / 2;
  await bench.mouse.move(slider.x + slider.width * .2,sliderCenter);
  await bench.mouse.down();
  let largestBall;
  try {
    await bench.mouse.move(slider.x + slider.width - 1,sliderCenter, {steps:8});
    await wait(async () => Number(await ballSize.inputValue()) === 96 &&
      Math.abs((await measureBallLayout()).sphereWidth-96) <= 1, '拖动中即时预览 96 像素');
    assert.equal((await getSettings()).floatingIslandSize,firstBallSettings.floatingIslandSize,'滑杆松手前只预览');
    largestBall = await measureBallLayout();
    assertBallLayout(largestBall);
  } finally {
    await bench.mouse.up();
  }
  await wait(async () => (await getSettings()).floatingIslandSize === 96, '滑杆松手后保存');
  await shot(bench,'03-floating-ball-appearance');
  const beforePreviewOnly = await getSettings();
  const previewSize = () => preview.evaluate(el => [el.clientWidth,el.clientHeight]);
  const foldDirection = () => preview.locator('header .island-preview-fold .glyph').evaluate(el => getComputedStyle(el).transform);
  const expandedRowsFit = () => preview.locator('.island-preview-list').evaluate(list => {
    const rows = [...list.querySelectorAll('.island-preview-agenda > div')];
    const bounds = list.getBoundingClientRect();
    return {
      listBottom: bounds.bottom,
      rowBottoms: rows.map(row => row.getBoundingClientRect().bottom),
      fit: rows.length === 2 && rows.every(row => row.getBoundingClientRect().bottom <= bounds.bottom + 1),
    };
  });
  const fixedPreviewSize = await previewSize();
  await button('浅色桌面').click();
  assert.equal(await preview.getAttribute('data-backdrop'),'light');
  await button('预览展开').click();
  assert.equal(await preview.getAttribute('data-state'),'peek');
  await wait(async () => await foldDirection() === 'matrix(-1, 0, 0, -1, 0, 0)', '悬浮球展开预览的收起箭头与实际窗口一致');
  assert.deepEqual(await previewSize(),fixedPreviewSize,'预览展开时不撑高画板');
  await shot(bench,'03-floating-ball-expanded');
  const normalExpandedRows = await expandedRowsFit();
  assert.ok(normalExpandedRows.fit,`展开预览的两条示例事项完整可见：${JSON.stringify(normalExpandedRows)}`);
  await button('预览快记').click();
  assert.equal(await preview.getAttribute('data-state'),'capture');
  await wait(async () => await foldDirection() === 'matrix(-1, 0, 0, -1, 0, 0)', '独立快记预览的收起箭头转为朝上');
  assert.deepEqual(await previewSize(),fixedPreviewSize,'预览快记时不撑高画板');
  assert.equal(await preview.locator('.island-preview-tabs').count(),0,'独立快记预览保留正文空间');
  assert.ok(await preview.locator('.island-preview-capture-actions > b').evaluate(button => {
    const bounds = button.getBoundingClientRect();
    const list = button.closest('.island-preview-list').getBoundingClientRect();
    return bounds.top >= list.top && bounds.bottom <= list.bottom + 1;
  }),'快记预览的保存按钮完整可见');
  await shot(bench,'03-floating-ball-capture-light');
  await button('预览收起').click();
  await shot(bench,'03-floating-ball-compact-light');
  await button('深色桌面').click();
  assert.equal(await preview.getAttribute('data-backdrop'),'dark');
  assert.deepEqual(await previewSize(),fixedPreviewSize,'再次收起时保持画板尺寸');
  assert.deepEqual(await getSettings(),beforePreviewOnly,'悬浮球预览状态与桌面底色不属于设置');
  await button('恢复默认球大小').click();
  await wait(async () => isDeepStrictEqual(await getSettings(),firstBallSettings), '恢复悬浮球默认大小');
  const browserWindow = await bench.context().newCDPSession(bench);
  let narrowBall;
  try {
    await browserWindow.send('Emulation.setDeviceMetricsOverride',{width:700,height:520,deviceScaleFactor:0,mobile:false});
    await wait(() => bench.evaluate(() => innerWidth === 700), '检查最小工作台宽度');
    assert.ok(await bench.locator('.island-appearance-pane').evaluate(pane => pane.scrollWidth <= pane.clientWidth + 1),
      '最小窗口宽度下设置不产生横向溢出');
    await ballSize.evaluate(input => {
      const section = input.closest('.workbench-settings');
      section.scrollTop += Math.max(0, input.getBoundingClientRect().bottom - section.getBoundingClientRect().bottom + 12);
    });
    await shot(bench,'03-floating-ball-narrow');
    narrowBall = await measureBallLayout();
    assert.ok(narrowBall.y >= 0 && narrowBall.y + narrowBall.height <= narrowBall.viewportHeight &&
      narrowBall.sliderY >= 0 && narrowBall.sliderBottom <= narrowBall.viewportHeight,
    '最小窗口可滚动到同时完整显示球面预览和大小滑杆');
    assert.equal(await bench.getByRole('slider', { name:'悬笺球不透明度', exact:true }).count(), 0);
    const material = bench.getByRole('combobox', { name:'悬笺球材质', exact:true });
    await material.scrollIntoViewIfNeeded();
    assert.ok(await material.evaluate(input => {
      const { top, bottom, left, right } = input.getBoundingClientRect();
      return top >= 0 && bottom <= innerHeight && left >= 0 && right <= innerWidth;
    }), '新增的悬浮球材质卡在窄窗口也可以滚动到达');
    await preview.scrollIntoViewIfNeeded();
    await button('预览展开').click();
    await bench.screenshot({path:path.join(path.dirname(dataDir),'03-floating-ball-narrow-expanded.png'), animations:'disabled'});
    const narrowExpandedRows = await expandedRowsFit();
    assert.ok(narrowExpandedRows.fit,`窄窗口的展开预览也完整显示两条示例事项：${JSON.stringify(narrowExpandedRows)}`);
    await button('预览收起').click();
  } finally {
    await browserWindow.send('Emulation.clearDeviceMetricsOverride');
    await browserWindow.detach();
  }
  for (const [label, display, selector, sample] of [
    ['当前纸笺', 'title', '.island-ball-caption', '校对纸张色样'],
    ['待办数量', 'count', '.island-ball-count-label', '待办'],
  ]) {
    await bench.locator('label').filter({ has:ballStyle(label) }).click();
    await wait(async () => await ball.getAttribute('data-display') === display &&
      (await getSettings()).floatingIslandDisplay === display, label + '即时预览并保存');
    assert.ok(await ball.locator(selector).isVisible());
    assert.ok((await ball.locator(selector).textContent()).includes(sample));
  }
  await change(main,{type:'setSettings',settings:firstBallSettings});
  await wait(async () => isDeepStrictEqual(await getSettings(),firstBallSettings), '恢复原球面显示方式');
  await openAppearancePage('纸笺岛');
  assert.equal(await preview.getAttribute('data-dock'),'right');
  assert.equal(await preview.getAttribute('data-state'),'compact');
  assert.equal(await radio('暖白').count(),0);
  assert.equal(await bench.getByRole('group',{name:'分类栏位置',exact:true}).count(),0);
  await openAppearancePage('主题');
  assert.equal(await radio('暖白').isChecked(),true);
  await openAppearancePage('纸笺面板');
  assert.equal(await bench.getByRole('group',{name:'分类栏位置',exact:true}).count(),1);
  assert.equal(await preview.getAttribute('data-preview-object'),'quickPanel');
  assert.equal(await preview.getAttribute('data-state'),'peek');
  assert.equal(await radio('暖白').count(),0,'快捷面板页沿用全局主题');
  await shot(bench,'03-quick-panel-expanded');
  await button('预览快记').click();
  assert.equal(await preview.getAttribute('data-state'),'capture');
  await shot(bench,'03-quick-panel-capture');
  await openAppearancePage('纸笺岛');
  assert.equal((await getSettings()).dock,'top');
  report.appearance.floatingBallLayout = { initial:layoutBefore, largest:largestBall, narrow:narrowBall };
  pass('左侧调整悬浮球样式、内容和尺寸，右侧即时预览，窄窗可操作且切回事务岛保留预览');

  await wait(async () => (await capsule.locator('.island-capsule-text').textContent()) === '评审纪要', '详情显示截止倒序的首项');
  assert.equal(await capsule.getAttribute('title'),null);
  const compactClock = capsule.locator('.island-deadline-countdown');
  const firstSchedule = (await state()).data.items.find(item => item.id === 'paper-a').schedule;
  const firstDeadline = new Date(`${firstSchedule.date}T${firstSchedule.time}:00`).getTime();
  assert.equal(await capsule.locator('time').count(), 1, '详情只显示一个截止计时');
  assert.equal(Date.parse(await compactClock.getAttribute('datetime')), firstDeadline);
  assert.match(await compactClock.textContent(), /^还有\s\d+天\d+时$/);
  assert.match(await capsule.getAttribute('aria-label'), /评审纪要，距截止还有/);
  assert.doesNotMatch(await capsule.getAttribute('aria-label'), /后续提醒|08:30/);
  await shot(main,'04-top-deadline-countdown');
  await setMode('peek');
  const reminderPreview = app.locator('.island-reminder-preview');
  await reminderPreview.waitFor();
  assert.match(await reminderPreview.textContent(), /下个提醒.*还有\s/);
  assert.equal(await reminderPreview.locator('.island-reminder-preview-title').textContent(), next);
  await shot(main,'04-top-reminder-countdown');
  pass('收起只展示首项截止倒计时，展开可查看另一事项的下一次提醒');
  await setMode('compact');
  await select('仅显示概况','islandCompactContent','summary');
  await wait(async () => await app.getAttribute('data-compact-content') === 'summary', '概况生效');
  assert.equal(await preview.getAttribute('data-state'),'compact');
  assert.ok(await bench.locator('.island-appearance-pane').evaluate(pane => pane.scrollWidth <= pane.clientWidth + 1),
    '仅显示概况时设置页保持在窗口宽度内');
  await shot(bench,'04-summary-settings');
  assert.match(await capsule.textContent(), /今天\s*\d+\s*件/);
  const checkPrivate = async () => {
    const summary = await app.evaluate(node => ({
      surface:node.textContent,
      attributes:[node,...node.querySelectorAll('[title],[aria-label]')]
        .flatMap(el => [el.getAttribute('title'), el.getAttribute('aria-label')]).filter(Boolean).join('\n'),
    }));
    for (const privateText of [title,'评审纪要',next,'08:30','09:15']) {
      assert.ok(!summary.surface.includes(privateText),'概况正文泄漏 ' + privateText);
      assert.ok(!summary.attributes.includes(privateText),'概况提示或无障碍名称泄漏 ' + privateText);
    }
  };
  await checkPrivate();
  assert.equal(await app.locator('.island-compact-done').count(),0);
  await shot(main,'04-top-summary');
  await change(main,{type:'setFocus',action:'start',entryId:'pending',minutes:25});
  await wait(async () => /专注中.*\d\d:\d\d/s.test(await capsule.textContent()), '概况中的专注倒计时');
  const focusClock = app.locator('.island-capsule-meta');
  const firstFocusTime = await focusClock.textContent();
  const nextFocusTime = await wait(async () => {
    const value = await focusClock.textContent();
    return value !== firstFocusTime ? value : false;
  }, '后端专注时间每秒更新');
  const secondsIn = value => value.split(':').map(Number).reduce((total, part) => total * 60 + part, 0);
  const focusElapsed = secondsIn(firstFocusTime) - secondsIn(nextFocusTime);
  assert.ok(focusElapsed >= 1 && focusElapsed <= 10, `专注倒计时应向前推进，实际 ${firstFocusTime} → ${nextFocusTime}`);
  report.appearance.focusCountdown = { before: firstFocusTime, after: nextFocusTime, elapsedSeconds: focusElapsed };
  await shot(main,'04-top-focus-countdown');
  await change(main,{type:'setFocus',action:'pause',entryId:'pending'});
  await wait(async () => /已暂停/.test(await capsule.textContent()), '专注暂停状态在概况中可见');
  const pausedFocusTime = await focusClock.textContent();
  await new Promise(resolve => setTimeout(resolve, 1150));
  assert.equal(await focusClock.textContent(), pausedFocusTime, '暂停后不再倒数');
  await checkPrivate();
  await change(main,{type:'setFocus',action:'end'});
  await setMode('peek');
  await app.getByRole('button',{name:title,exact:true}).and(app.locator('.island-current-title')).waitFor();
  await checkFrame('top','peek');
  await checkTopActions('warm','single',[110]);
  await shot(main,'04-top-expanded');
  await setMode('compact');
  await capsule.dispatchEvent('click');
  await wait(async () => await app.getAttribute('data-mode') === 'peek', '概况单击展开事项');
  assert.equal(await main.getByLabel('快记内容').count(),0);
  await app.getByRole('button',{name:'快记',exact:true}).click();
  await main.getByLabel('快记内容').waitFor();
  assert.equal(await main.getByLabel('快记内容').count(),1);
  await app.getByRole('button',{name:'返回纸笺',exact:true}).click();
  await main.getByLabel('快记内容').waitFor({state:'hidden'});
  await setMode('compact');
  pass('概况从正文、工具提示和无障碍名称隐去实际事项和提醒，展开操作和快记可用');

  await change(main, {type:'setSettings', settings:{...(await getSettings()), reducedMotion:false}});
  await observeMotion(main);
  const sampleMotion = async (mode, reducedMotion, dock = 'top') => {
    await main.emulateMedia({reducedMotion});
    await wait(async () => await app.getAttribute('data-motion') === mode, '动效档位 ' + mode);
    await main.evaluate(() => { window.islandMotionProbe.length = 0; });
    await setMode('peek');
    const samples = await main.evaluate(() => window.islandMotionProbe);
    await setMode('compact');
    report.appearance.motions.push({mode,reducedMotion,dock,samples});
    return samples;
  };
  await select('跟随系统','islandMotion','system');
  const system = await sampleMotion('system','no-preference');
  assert.ok(system.some(sample => sample.duration === 110),'跟随系统开启时使用短淡入');
  assert.equal((await sampleMotion('system','reduce')).length,0,'跟随系统时尊重减少动效');
  await select('轻柔','islandMotion','soft');
  const soft = await sampleMotion('soft','no-preference');
  assert.ok(soft.some(sample => sample.duration === 160
    && JSON.stringify(sample.frames).includes('translate')),'轻柔包含淡入与短位移');
  const reduced = await sampleMotion('soft','reduce');
  assert.equal(reduced.length,0,'系统减少动效应优先于轻柔');
  await select('关闭','islandMotion','off');
  assert.equal((await sampleMotion('off','no-preference')).length,0,'关闭时无动效');
  pass('跟随系统、轻柔、关闭各档实际生效，系统减少动效优先');

  await select('利落','islandMotion','swift');
  const swift = await sampleMotion('swift','no-preference');
  assert.ok(swift.length && swift.every(sample => sample.duration === 90 && sample.iterations === 1),'利落只播放一次 90ms 动效');
  assert.equal((await sampleMotion('swift','reduce')).length,0,'系统减少动效优先于利落');
  await select('轻弹','islandMotion','spring');
  assertSpring(await sampleMotion('spring','no-preference'),'top');
  assert.equal((await sampleMotion('spring','reduce')).length,0,'系统减少动效优先于轻弹');
  await change(main,{type:'setSettings',settings:{...(await getSettings()),reducedMotion:true}});
  assert.equal((await sampleMotion('off','no-preference')).length,0,'应用内减少动效优先于轻弹');
  assert.equal((await getSettings()).islandMotion,'spring','减少动效保留所选档位');
  await change(main,{type:'setSettings',settings:{...(await getSettings()),reducedMotion:false}});
  pass('利落 90ms 与轻弹 220ms 在实际窗口一次播放，系统和应用减少动效优先');

  await select('揭页','islandMotion','reveal');
  const reveal = await sampleMotion('reveal','no-preference');
  assert.ok(reveal.length && reveal.every(sample => sample.duration === 185 && sample.frames[0].clipPath === 'inset(0 0 100% 0)'), '顶部沿垂直方向揭页');
  await select('回落','islandMotion','cascade');
  const cascade = await sampleMotion('cascade','no-preference');
  assert.ok(cascade.length >= 2 && cascade[0].delay === 0 && cascade[1].delay === 18 && cascade.at(-1).delay <= 72, '回落有界延时且各段依序进入');
  assert.equal((await sampleMotion('cascade','reduce')).length,0,'回落尊重系统减少动效');
  await main.emulateMedia({reducedMotion:'no-preference'});
  pass('揭页沿停靠方向展开，回落分段入场并尊重系统减少动效');

  await select('雾青','islandTheme','mist');
  for (const [side,label] of [['left','屏幕左侧'],['right','屏幕右侧']]) {
    await tab('停靠').click();
    await select(label,'dock',side);
    await wait(async () => (await app.getAttribute('class')).includes('dock-'+side), '实际停靠 ' + side);
    await checkFrame(side,'compact');
    await checkPaper('mist');
    await shot(main,'05-'+side+'-compact');
    await setMode('peek');
    await checkFrame(side,'peek');
    await checkPaper('mist','peek');
    await shot(main,'06-'+side+'-expanded');
    await setMode('compact');
  }
  pass('雾青左右四态保持工作区贴边、原有窗口尺寸和对称 Win32 区域');

  await tab('外观').click();
  const stableSettings = await getSettings();
  await button('重置外观设置').click();
  await bench.getByRole('dialog').getByRole('button', {name:'重置外观',exact:true}).click();
  await wait(async () => {
    const settings = await getSettings();
    return settings.islandTheme === 'warm' && settings.islandCompactContent === 'detail'
      && settings.islandMotion === 'system' && !settings.solidIslandFallback;
  },'恢复默认只写入外观档位');
  const pickRelated = ({islandTheme, islandCompactContent, islandMotion, solidIslandFallback, ...rest}) => rest;
  assert.deepEqual(pickRelated(await getSettings()),pickRelated(stableSettings));
  pass('恢复默认只还原四组选项，真实停靠与其它设置保持原值');
  await change(main,{type:'setSettings',settings:{...(await getSettings()),paperPreset:'warm'}});
  await openAppearancePage('纸笺岛');
  await button('预览顶部').click();
  await button('预览收起').click();
  await shot(bench,'07-default-appearance');

  await select('石墨','islandTheme','graphite');
  assert.equal((await getSettings()).solidIslandFallback,false,'切换主题保留旧版资料中的材质偏好');
  await select('轻弹','islandMotion','spring');
  await observeMotion(bench);
  await bench.emulateMedia({reducedMotion:'no-preference'});
  const previewVariants = {};
  for (const style of ['浅色桌面','深色桌面']) {
    await button(style).click();
    assert.equal(await button(style).getAttribute('aria-pressed'),'true');
    previewVariants[style] = await preview.evaluate(node => {
      const {backgroundColor,backgroundImage} = getComputedStyle(node);
      return {backgroundColor,backgroundImage};
    });
  }
  assert.notDeepEqual(previewVariants['浅色桌面'],previewVariants['深色桌面'],'两种桌面示意可比对');
  report.appearance.previewDesktops = previewVariants;
  await button('预览快记').click();
  assert.equal(await preview.getAttribute('data-state'),'capture');
  for (const location of ['预览左侧', '预览右侧']) {
    await button(location).click();
    await wait(async () => await foldDirection() === 'matrix(-1, 0, 0, -1, 0, 0)', `${location}独立快记的收起箭头转为朝上`);
  }
  await button('预览顶部').click();
  await button('预览展开').click();
  const beforePreview = await getSettings();
  for (let replay=0; replay<2; replay++) {
    await bench.evaluate(() => { window.islandMotionProbe.length = 0; });
    await button('播放动效').click();
    const previewSamples = await bench.evaluate(() => window.islandMotionProbe);
    assertSpring(previewSamples,'top');
    report.appearance.motions.push({mode:'spring',dock:'top',preview:true,replay,samples:previewSamples});
  }
  await bench.emulateMedia({reducedMotion:'reduce'});
  await bench.evaluate(() => { window.islandMotionProbe.length = 0; });
  const play = button('播放动效');
  await wait(() => play.isDisabled(),'系统减少动效时禁用预览播放');
  assert.equal(await bench.evaluate(() => window.islandMotionProbe.length),0,'预览尊重系统减少动效');
  await bench.emulateMedia({reducedMotion:'no-preference'});
  await wait(() => play.isEnabled(),'恢复系统动效后可重播');
  assert.deepEqual(await getSettings(),beforePreview,'预览与重播不写入实际外观设置');
  await shot(bench,'tech-settings');
  pass('浅色和深色桌面、快记状态与显式重播均可预览，系统减少动效限制预览且不改真实设置');

  const setColor = async (label, key, color, theme) => {
    const field = bench.getByLabel(label,{exact:true});
    await field.evaluate((node, value) => { node.value = value; node.dispatchEvent(new Event('change',{bubbles:true})); },color);
    await wait(async () => (await getSettings()).islandPalette?.[theme]?.[key] === color, `${theme} 保存${label}`);
  };
  await select('暖白','islandTheme','warm');
  await setColor('主按钮背景','button','#254F82','warm');
  await select('莓紫','islandTheme','berry');
  await setColor('主按钮背景','button','#BE8AAB','berry');
  await select('暖白','islandTheme','warm');
  assert.equal(await bench.getByLabel('主按钮背景',{exact:true}).inputValue(),'#254f82');
  await button('恢复当前主题').click();
  await wait(async () => !(await getSettings()).islandPalette?.warm, '仅清除暖白的色样');
  assert.equal((await getSettings()).islandPalette?.berry?.button,'#BE8AAB');
  await select('自定义','islandTheme','custom');
  await setColor('纸面颜色','paper','#14233D','custom');
  await setColor('正文颜色','ink','#F0F6FD','custom');
  await setColor('主按钮背景','button','#C4D4F0','custom');
  await setColor('主按钮文字','buttonText','#1D334D','custom');
  await select('顶部','islandCategoryPlacement','top');
  assert.equal(await preview.getAttribute('data-category-placement'),'top');
  assert.equal(await bench.locator('.workbench').getAttribute('data-tone'),'dark');
  assert.equal(await preview.evaluate(node => getComputedStyle(node).getPropertyValue('--island-button').trim()),'#C4D4F0');
  await setMode('peek');
  assert.equal(await app.locator('.island-feed-layout').getAttribute('data-category-placement'),'top');
  assert.equal(await app.evaluate(node => getComputedStyle(node).backgroundColor),'rgb(20, 35, 61)');
  await shot(bench,'custom-palette-settings');
  await shot(main,'custom-palette-island');
  await setMode('compact');
  await invoke(main,'open_workbench',{entryId:'agenda-four'});
  const customEditor = bench.getByRole('textbox',{name:'纸笺正文',exact:true});
  await customEditor.waitFor();
  assert.deepEqual(await customEditor.evaluate(node => {
    const style = getComputedStyle(node);
    return [style.color,style.backgroundColor];
  }),['rgb(240, 246, 253)','rgb(20, 35, 61)'],'编辑器同时应用自定义正文色和纸面色');
  assert.equal(await bench.locator('.workbench-create').evaluate(node => getComputedStyle(node).backgroundColor),'rgb(196, 212, 240)');
  await shot(bench,'custom-palette-workbench');
  await invoke(main,'open_workbench',{section:'settings'});
  await tab('外观').click();
  await button('重置外观设置').click();
  await bench.getByRole('dialog').getByRole('button', {name:'重置外观',exact:true}).click();
  await wait(async () => {
    const saved = await getSettings();
    return saved.islandTheme === 'warm' && saved.islandCategoryPlacement === 'left' && !Object.keys(saved.islandPalette ?? {}).length;
  },'恢复全部外观时清除色样并恢复左侧分类');
  pass('每套预设保存独立按钮色；恢复当前主题保持其他色样；自定义同时反映到事务岛、工作台与位置预览');

  const changeDock = async (dock, label) => {
    await tab('停靠').click();
    await select(label,'dock',dock);
    await wait(async () => (await app.getAttribute('class')).includes('dock-'+dock),'实际停靠 '+dock);
    await tab('外观').click();
  };
  const checkContrast = async (theme, surface, samples) => {
    const measurements = await collectContrast(main,samples);
    report.appearance.techContrast.push({theme,surface,measurements});
    for (const {selector,kind,ratio} of measurements) {
      const minimum = kind === 'boundary' ? 3 : 4.5;
      assert.ok(ratio >= minimum,`${theme} ${surface} ${selector} ${kind} 实测 ${ratio.toFixed(2)}∶1，低于 ${minimum}∶1`);
    }
  };
  const expandedContrast = [
    ['.island-current-title','text'], ['.island-event time','text'], ['.island-event button','text'],
    ['.island-quick-actions .primary-button','text'], ['.island-event input','boundary'],
  ];
  const checkPriorityHover = async (theme, surface) => {
    await main.locator('.island-event:has(.island-priority)').hover();
    await checkContrast(theme,surface,[['.island-priority','text']]);
  };
  const field = main.getByLabel('快记内容',{exact:true});
  await changeDock('top','顶部中央');
  await select('关闭','islandMotion','off');
  await change(main,{type:'setPriority',id:'paper-b',priority:true});
  await change(main,{type:'setFocus',action:'start',entryId:'pending',minutes:25});
  assert.equal((await state()).focus.entryId,'pending','实拍使用真实专注状态');
  await wait(async () => await compactClock.isVisible(), '首项仍显示自己的截止倒计时');
  assert.equal(await capsule.locator('.island-capsule-meta').count(), 0, '其他事项的专注不增加第二个计时');
  for (const theme of ['graphite','aurora','ice','amber','berry','blueprint']) {
    await select(palette[theme].label,'islandTheme',theme);
    assert.equal((await getSettings()).solidIslandFallback,false,'科技风保留旧版资料中的材质偏好');
    await checkPaper(theme);
    await wait(async () => await app.getAttribute('data-material') === 'paper',theme + ' 同色实底');
    await checkFrame('top','compact');
    await checkContrast(theme,'compact',[
      ['.island-capsule-text','text'], ['.island-deadline-countdown','text'], ['.island-compact-done','text'],
    ]);
    await shot(main,'tech-'+theme+'-compact');
    await setMode('peek');
    await checkFrame('top','peek');
    await checkPaper(theme,'peek');
    await checkContrast(theme,'expanded',expandedContrast);
    await checkTopActions(theme,'single',[110]);
    await shot(main,'tech-'+theme+'-expanded');
    await checkPriorityHover(theme,'expanded-priority-hover');
    await setMode('compact');
    await setMode('capture');
    await checkFrame('top','capture',320);
    await checkPaper(theme,'capture');
    await checkContrast(theme,'capture-placeholder',[['.island-capture','placeholder']]);
    await field.fill('明早九点提醒我校对交付稿');
    await checkContrast(theme,'capture',[['.island-capture','text'], ['.island-actions .primary-button','text']]);
    await shot(main,'tech-'+theme+'-capture');
    await field.press('Enter');
    const editTime = main.getByRole('button',{name:'改时间',exact:true});
    await editTime.waitFor();
    await checkFrame('top','capture',320);
    await checkContrast(theme,'capture-review',[
      ['.island-review time','text'], ['.island-review-info > p','text'],
      ['.island-actions .primary-button','text'], ['.island-actions .island-save-only','boundary'],
    ]);
    await shot(main,'tech-'+theme+'-capture-review');
    await editTime.click();
    await checkFrame('top','capture',320);
    const dateField = main.getByLabel('确认提醒日期',{exact:true});
    const date = await dateField.inputValue();
    assert.match(date,/^\d{4}-\d{2}-\d{2}$/);
    assert.equal(await main.getByLabel('确认提醒时间',{exact:true}).inputValue(),'09:00');
    await dateField.click({position:{x:9,y:9}});
    assert.equal(await dateField.evaluate(node => document.activeElement === node),true,'快记日期可点击聚焦');
    await checkContrast(theme,'capture-date',[
      ['.island-inline-schedule [data-kind=date] input','text'], ['.island-inline-schedule [data-kind=date] input','boundary'],
      ['.island-inline-schedule [data-kind=time] input','text'], ['.island-inline-schedule [data-kind=time] input','boundary'],
      ['.island-actions .primary-button','text'],
    ]);
    await shot(main,'tech-'+theme+'-capture-date');
    await field.fill('');
    await setMode('compact');
  }
  pass('六款实底主题实测顶部、展开和快记，正文与按钮至少 4.5∶1，待办和日期控件边界至少 3∶1');
  pass('暖白和实底主题的顶部单按钮宽度不超过 110px，与标题左对齐');

  await select('轻弹','islandMotion','spring');
  for (const [dock,label,theme] of [['left','屏幕左侧','graphite'],['right','屏幕右侧','aurora']]) {
    await changeDock(dock,label);
    await select(palette[theme].label,'islandTheme',theme);
    assertSpring(await sampleMotion('spring','no-preference',dock),dock);
    await checkFrame(dock,'compact');
    await checkPaper(theme);
    await shot(main,'tech-'+theme+'-'+dock+'-compact');
    await setMode('peek');
    await checkFrame(dock,'peek');
    await checkPaper(theme,'peek');
    await checkContrast(theme,dock+'-expanded',expandedContrast);
    await shot(main,'tech-'+theme+'-'+dock+'-expanded');
    await checkPriorityHover(theme,dock+'-priority-hover');
    await setMode('compact');
  }
  await changeDock('top','顶部中央');
  await change(main,{type:'setFocus',action:'end'});
  pass('石墨左侧与极光右侧展开方向正确，收起和展开保持既有原生区域及贴边尺寸');

  await select('石墨','islandTheme','graphite');
  await select('关闭','islandMotion','off');
  const dueId = 'top-actions-due';
  const dueTitle = '核对发布计划';
  const dueAt = new Date();
  const dueDate = [dueAt.getFullYear(),dueAt.getMonth()+1,dueAt.getDate()].map(value => String(value).padStart(2,'0')).join('-');
  const dueTime = dueAt.toTimeString().slice(0,5);
  await change(main,{
    type:'saveEntry', id:dueId, kind:'task', text:dueTitle,
    schedule:{date:dueDate,time:dueTime,repeat:'none',remind:true},
  });
  const due = await wait(async () => (await invoke(main,'get_due_reminders'))
    .find(reminder => reminder.item.id===dueId),'隔离事项真实到期');
  await wait(() => windowFor('悬笺 · 提醒'),'原生窗口呈现到期事项');
  await invoke(main,'hide_reminders');
  await change(main,{type:'setFocus',action:'start',entryId:dueId,minutes:25});
  await setMode('peek');
  await app.getByRole('button',{name:dueTitle,exact:true}).and(app.locator('.island-current-title')).waitFor();
  const postpone = app.getByRole('button',{name:'推迟 15 分钟',exact:true});
  const complete = app.getByRole('button',{name:'完成本次',exact:true});
  const undo = app.locator('[data-feed-group=completed]').getByRole('checkbox',{name:'撤销完成：' + dueTitle,exact:true});
  await postpone.waitFor();
  await checkFrame('top','peek');
  await checkTopActions('graphite','paired',[110,143]);
  await shot(main,'top-actions-paired');
  await postpone.click();
  const delayed = await wait(async () => (await state()).reminders.receipts
    .find(receipt => receipt.key===due.key && receipt.status==='snoozed'),'推迟状态写入同一期的回执');
  assert.ok(Math.abs(delayed.snoozeUntil*1000-Date.now()-15*60000)<6000,'推迟时间为 15 分钟');
  const delayTime = new Date(delayed.snoozeUntil*1000).toTimeString().slice(0,5);
  await wait(async () => (await app.locator('.island-postponed time').allTextContents()).some(time => time.includes(delayTime)),'顶部显示实际推迟时间');
  const dueRow = app.locator('.island-event').filter({hasText:dueTitle});
  assert.match(await dueRow.locator('time').innerText(),new RegExp(dueTime));
  assert.match(await dueRow.locator('.island-event-reminder-delay').innerText(),new RegExp(delayTime));
  await checkTopActions('graphite','snoozed',[110,175]);
  await shot(main,'top-actions-snoozed');
  await complete.click();
  await wait(async () => (await state()).data.items.find(item => item.id===dueId)?.done===true,'顶部完成操作生效');
  await undo.waitFor();
  await shot(main,'top-actions-undo');
  await undo.click();
  await wait(async () => (await state()).data.items.find(item => item.id===dueId)?.done===false,'顶部撤销完成操作生效');
  await change(main,{type:'setFocus',action:'end'});
  await change(main,{type:'setArchived',id:dueId,archived:true});
  await setMode('compact');
  await select('极光','islandTheme','aurora');
  await select('轻弹','islandMotion','spring');
  pass('顶部双动作及推迟回执仍按内容排列，完成与撤销在同一到期事项上生效');

  await select('仅显示概况','islandCompactContent','summary');
  const selectedSettings = await getSettings();
  const persisted = await wait(() => {
    const file = path.join(dataDir,'edgenote-v3.json');
    if (!fs.existsSync(file)) return null;
    const disk = JSON.parse(fs.readFileSync(file,'utf8'));
    return isDeepStrictEqual(disk.data.settings,selectedSettings) ? disk.data.settings : null;
  },'新外观已写入隔离数据文件');
  const restarted = await restart();
  assert.deepEqual(await getSettings(),persisted);
  const restartedIsland = restarted.getByTestId('app');
  await wait(async () => await restartedIsland.getAttribute('data-theme') === 'aurora', '重启后加载已保存极光');
  assert.equal(await restartedIsland.getAttribute('data-compact-content'),'summary');
  assert.equal(await restartedIsland.getAttribute('data-motion'),'spring');
  assert.equal(await restartedIsland.getAttribute('data-material'),'paper');
  assert.equal((await getSettings()).solidIslandFallback,false);
  pass('极光和轻弹写入隔离数据，重启后保持所选主题、动效、概况和用户原材质偏好');
};
