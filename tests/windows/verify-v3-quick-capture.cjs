const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { isolatedSnapshotPath, withSnapshotSharingFailure } = require('./verify-v3-paper.cjs');
const { assertPickerMotion } = require('./verify-v3-caret-motion.cjs');

function testPdf() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 120 120] /Resources <<>> /Contents 4 0 R >>',
    '<< /Length 0 >>\nstream\nendstream',
  ];
  let file = '%PDF-1.4\n';
  const offsets = objects.map((body, index) => {
    const offset = file.length;
    file += `${index + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const crossReference = file.length;
  file += 'xref\n0 5\n0000000000 65535 f \n';
  for (const offset of offsets) file += `${String(offset).padStart(10, '0')} 00000 n \n`;
  return file + `trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${crossReference}\n%%EOF\n`;
}

async function readSettingsColors(bench) {
  return bench.evaluate(() => {
    const one = selector => {
      const element = document.querySelector(selector);
      if (!element) throw new Error('缺少设置控件 ' + selector);
      return element;
    };
    const dockCards = [...document.querySelectorAll('.settings-dock-option')];
    const expandCards = [...document.querySelectorAll('.settings-trigger-options > label')];
    const tabs = [...document.querySelectorAll('.island-settings-tabs [role=tab]')];
    const checked = card => card.querySelector('input[type=radio]').checked;

    // 通过 WebView 的颜色解析获取 sRGB，兼容 CSS 变量与 color-mix 的计算值。
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently:true });
    const rgba = color => {
      context.clearRect(0,0,1,1);
      context.fillStyle = color;
      context.fillRect(0,0,1,1);
      return context.getImageData(0,0,1,1).data;
    };
    const composite = (foreground, background) => {
      const alpha = foreground[3] / 255;
      return background.map((value, index) => foreground[index] * alpha + value * (1 - alpha));
    };
    const fill = element => {
      if (!element) return [255,255,255];
      const color = rgba(getComputedStyle(element).backgroundColor);
      return color[3] === 255 ? Array.from(color.slice(0,3)) : composite(color,fill(element.parentElement));
    };
    const channel = value => {
      const unit = value / 255;
      return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
    };
    const luminance = ([r,g,b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    const measure = (label, cssColor, background) => {
      const foreground = composite(rgba(cssColor),background);
      const a = luminance(foreground), b = luminance(background);
      return { label, foreground, background, ratio:(Math.max(a,b) + 0.05) / (Math.min(a,b) + 0.05) };
    };
    const boundaryColor = style => {
      if (parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none') return style.borderTopColor;
      // 减少动效的关闭轨道也可以用内描边表达边界。
      const inset = style.boxShadow.includes('inset') && style.boxShadow.match(/(?:rgba?|color)\([^)]*\)/u);
      return inset?.[0] ?? style.backgroundColor;
    };
    const textContrast = [];
    const controlContrast = [];
    const label = (name, node) => textContrast.push(measure(name,getComputedStyle(node).color,fill(node)));
    const edge = (name, node, background, pseudo) =>
      controlContrast.push(measure(name,boundaryColor(getComputedStyle(node,pseudo)),background));
    const cardBoundaries = (name, card, indicator) => {
      edge(name + '边框对填色',card,fill(card));
      edge(name + '边框对页面',card,fill(card.parentElement));
      edge(name + '单选标记',indicator,fill(card),'::before');
    };

    for (const card of dockCards) {
      const caption = card.querySelector('.settings-dock-label');
      const name = caption.textContent;
      label(name,caption);
      cardBoundaries(name,card,caption);
    }
    for (const card of expandCards) {
      const caption = card.querySelector('strong');
      const name = caption.textContent;
      label(name,caption);
      label(name + '说明',card.querySelector('small'));
      cardBoundaries(name,card,card);
    }
    for (const tab of tabs) label(tab.textContent + '页签',tab);
    label('自动保存',one('.settings-save-state'));
    const monitor = one('.settings-monitor-trigger');
    const monitorGroup = one('.settings-dock-details');
    label('目标显示器标签',one('#target-monitor-label'));
    label('目标显示器选项',monitor);
    edge('显示器选择框边线对填色',monitor,fill(monitor));
    edge('显示器选择框边线对面板',monitor,fill(monitorGroup));
    const offSwitch = one('.settings-dock-details input[role=switch]:not(:checked)');
    edge('关闭开关边线对面板',offSwitch,fill(offSwitch.parentElement));
    return {
      surfaces:{
        desk:fill(one('.workbench-settings')), titlebar:fill(one('.workbench-titlebar')), paper:fill(monitorGroup),
        dockUnselected:dockCards.filter(card => !checked(card)).map(fill),
        expandUnselected:expandCards.filter(card => !checked(card)).map(fill),
      },
      textContrast, controlContrast,
    };
  });
}

module.exports = async function verifyQuickCapture({
  main, bench, invoke, state, wait, shot, pass, probe, windowFor, day, sleep, run, dataDir, report,
}) {
  const app = main.getByTestId('app');
  const capsule = main.getByTestId('capsule');
  const field = main.getByRole('textbox', { name: '快记内容', exact: true });
  const review = main.locator('.island-review');
  const settings = bench.locator('.workbench-settings');
  const tab = name => bench.getByRole('tab', { name, exact: true });
  const button = name => main.getByRole('button', { name, exact: true });
  const waitMode = expected => wait(async () => await app.getAttribute('data-mode') === expected, '纸笺岛 ' + expected);
  const nativeFrame = (title, width, height, dock) => wait(() => {
    const frame = windowFor(title);
    if (!frame) return null;
    const scale = frame.dpi / 96;
    if (frame.width !== Math.round(width * scale) || frame.height !== Math.round(height * scale)) return null;
    if (!dock) return frame;
    const work = probe('monitor-work',frame.hwnd);
    if (dock === 'top' && frame.top !== work.top) return null;
    if (dock === 'left' && frame.left !== work.left) return null;
    if (dock === 'right' && frame.left + frame.width !== work.right) return null;
    return frame;
  }, `${title} ${dock ?? ''} ${width}×${height}`);
  const captureShot = async (name, height) => {
    const inline = await app.getAttribute('data-mode') === 'peek';
    const frame = await nativeFrame('悬笺 EdgeNote',576,inline ? 510 : height,'top');
    const region = probe('region',frame.hwnd);
    modeReport.captureRegions.push({ name, frame, ...region });
    // PrintWindow 的 RGB 截图可在裁掉的位置补黑，需以 HWND 的实际区域判定窗口四角。
    assert.ok(region.shapeType > 0,name + ' 必须有有效的 Win32 窗口区域');
    assert.deepEqual(region.corners,[false,false,false,false],name + ' 四角不应落在窗口区域内');
    assert.deepEqual(region.edges,[true,true,true,true],name + ' 四条直边中点应命中窗口区域');
    assert.equal(region.center,true,name + ' 窗口中心应命中窗口区域');
    const clipped = await main.evaluate(() => {
      const elements = document.querySelectorAll('.island-capture-line,.island-review,.island-reference-chips,.island-actions');
      return [...elements].filter(element => {
        const rect = element.getBoundingClientRect();
        return rect.top < -1 || rect.bottom > innerHeight + 1 || rect.left < -1 || rect.right > innerWidth + 1;
      }).map(element => element.className);
    });
    assert.deepEqual(clipped, [], name + ' 控件没有超出快记窗口');
    await shot(main,name);
  };
  const collapse = async () => {
    if (await app.locator('.island-capture-editor.inline').count()) {
      await app.dispatchEvent('keydown', { key: 'Escape', bubbles: true });
      await app.locator('.island-capture-editor.inline').waitFor({state:'hidden'});
    }
    await app.dispatchEvent('keydown', { key: 'Escape', bubbles: true });
    await waitMode('compact');
  };
  const openPeek = async () => {
    await capsule.evaluate(node => node.click());
    await waitMode('peek');
  };
  const quickAction = async () => {
    await button('快记').evaluate(node => node.click());
    await waitMode('peek');
    await field.waitFor();
  };
  const openCapture = async () => {
    await openPeek();
    await quickAction();
  };
  const findSaved = (value, label) => wait(async () => {
    const snapshot = await state();
    return snapshot.savedRevision === snapshot.revision
      && snapshot.data.items.find(item => item.text === value);
  }, label);
  const pasteLink = async url => {
    const intercepted = await field.evaluate((node, address) => {
      const data = new DataTransfer();
      data.setData('text/plain', address);
      return !node.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
    }, url);
    assert.equal(intercepted,true,'快记捕获本次粘贴事件');
  };
  const modeReport = { dockFrames: [], settingsTabs: [], captureRegions: [], dataPath: path.basename(dataDir) };
  report.quickCapture = modeReport;

  const footerLayout = () => main.locator('.island-capture-editor .island-actions:visible').evaluate(footer => {
    const tools = footer.querySelector('.island-tool-actions');
    const actions = footer.querySelector('.island-save-actions');
    const toolbar = footer.getBoundingClientRect();
    const toolRow = tools.getBoundingClientRect();
    const actionRow = actions.getBoundingClientRect();
    const horizontalOverflow = Math.max(0, footer.scrollWidth - footer.clientWidth, tools.scrollWidth - tools.clientWidth);
    return {
      sameRow: Math.abs(toolRow.top - actionRow.top) <= 1,
      horizontalOverflow,
      fits: horizontalOverflow <= 1 && actionRow.right <= toolbar.right + 1 && actionRow.bottom <= toolbar.bottom + 1 &&
        actionRow.bottom <= innerHeight + 1,
      actionTop: Math.round(actionRow.top - toolbar.top),
      actionRight: Math.round(toolbar.right - actionRow.right),
    };
  });
  if (process.argv.includes('--quick-capture-footer')) {
    const textClipped = locator => locator.evaluate(label => {
      const text = document.createRange();
      text.selectNodeContents(label);
      return text.getBoundingClientRect().width > label.getBoundingClientRect().width + .1;
    });
    const configure = async options => {
      const current = await state();
      const result = await invoke(main, 'apply_operation', {
        generation: current.generation, operation: { type: 'setSettings', settings: { ...current.data.settings, ...options } },
      });
      assert.ok(result.applied);
      await app.and(main.locator('.dock-' + options.dock)).waitFor();
    };
    const normal = { dock: 'top', islandPanelHeight: 510, islandExpandTrigger: 'click',
      islandCategoryPlacement: 'left', reducedMotion: true, uiFontScale: 100, categoryNameLimit: 32 };
    await configure(normal);
    const longCategory = '一个专门用来检查快记底栏省略规则的较长分类名称';
    const { generation } = await state();
    const category = await invoke(main,'apply_operation',{
      generation, operation:{type:'saveCategory',id:'footer-long-category',name:longCategory},
    });
    assert.ok(category.applied);
    const schedule = button('快记截止');
    for (const variant of ['top', 'top-task', 'top-long-category', 'standalone', 'left-large-font']) {
      const narrow = variant === 'left-large-font';
      if (narrow) await configure({ ...normal, dock: 'left', islandPanelHeight: 320, uiFontScale: 120 });
      if (variant === 'standalone') {
        await invoke(main,'plugin:event|emit',{event:'request-open',payload:null});
        await waitMode('capture');
      } else {
        await openPeek();
        if (variant === 'top-task') await main.getByRole('tab',{name:'待办',exact:true}).click();
        if (variant === 'top-long-category') await main.getByRole('tab',{name:longCategory,exact:true}).click();
        await quickAction();
      }
      const title = '快记底栏验收 ' + variant;
      await field.fill(title);
      if (variant === 'top-long-category') {
        await button('设置快记标签').click();
        const tags = main.getByRole('textbox',{name:'快记标签',exact:true});
        await tags.fill('验收');
        await tags.press('Enter');
      }
      const original = await footerLayout();
      assert.equal(original.sameRow,!narrow,variant + ' 的快记底栏行数');
      assert.ok(original.fits,variant + ' 的所有操作都在快记底栏内');
      await shot(main,'quick-footer-' + variant + '-today');

      await schedule.click();
      await main.getByRole('textbox',{name:'快记截止日期',exact:true}).fill(day(1));
      await main.getByRole('textbox',{name:'快记截止时间',exact:true}).fill('15:00');
      assert.deepEqual(await footerLayout(),original,variant + ' 选定时刻后取消、保存保持原位');
      await shot(main,'quick-footer-' + variant + '-time');
      await main.getByRole('switch',{name:'重复纸笺',exact:true}).check();
      await shot(main,'quick-footer-' + variant + '-repeat');
      assert.deepEqual(await footerLayout(),original,variant + ' 开启重复后取消、保存保持原位');
      assert.match(await schedule.getAttribute('title'),/15:00.*重复纸笺/u);
      if (!narrow) {
        assert.ok(await main.locator('.island-actions .template-trigger > span').isVisible(),'常规宽度保留模板文字');
        assert.ok(await button('设置快记标签').locator('span').isVisible(),'常规宽度保留标签文字');
        assert.ok(!await textClipped(schedule.locator('span')),'常规宽度完整显示日期和时间');
        assert.equal(await textClipped(button('快记分类').locator('span')),variant === 'top-long-category',
          '仅长分类名称允许省略');
      }
      await button('存入纸笺').click();
      const saved = await findSaved(title,variant + ' 快记保存成功');
      assert.deepEqual([saved.schedule.date,saved.schedule.time,saved.schedule.repeat],[day(1),'15:00','weekly']);
      await collapse();
      pass(variant + ' 设置时刻和重复后底栏稳定，操作可点击并保存');
    }
    return;
  }

  await tab('停靠').waitFor();
  if (await tab('停靠').getAttribute('aria-selected') !== 'true') await tab('停靠').click();
  assert.equal((await state()).data.settings.islandExpandTrigger ?? 'hover','hover');
  const compactDone = main.locator('.island-compact-done');
  await compactDone.hover();
  await sleep(400);
  assert.equal(await app.getAttribute('data-mode'),'compact','仅停在完成按钮时保持收起');
  await capsule.hover();
  await waitMode('peek');
  await collapse();
  pass('从完成按钮移到同一胶囊的标题，不必移出窗口即可悬停展开');
  const onlyClick = bench.getByRole('radio', { name: '仅点击展开', exact: true });
  await onlyClick.evaluate(node => node.click());
  await wait(async () => (await state()).data.settings.islandExpandTrigger === 'click'
    && await app.getAttribute('data-expand-trigger') === 'click', '应用并持久化仅点击展开');
  await wait(async () => await onlyClick.isChecked(), '仅点击展开已选中');
  for (const name of ['通用','外观','运行','数据与备份','停靠']) {
    await tab(name).click();
    await wait(async () => await tab(name).getAttribute('aria-selected') === 'true', '切换设置页签 ' + name);
    const frame = await nativeFrame('悬笺 · 纸笺中心',1060,760);
    assert.ok(!await bench.locator('.category-rail').isVisible(), name + ' 不出现工作台分类栏');
    const paneStart = await settings.evaluate(node => node.getBoundingClientRect().left);
    assert.ok(paneStart <= 4, name + ' 设置区从内容窗口左边开始，未给分类栏留白');
    modeReport.settingsTabs.push({ name, frame, paneStart });
    if (name === '运行') {
      const runtime = bench.getByRole('region', { name: '运行设置', exact: true });
      const tiles = runtime.locator('.settings-runtime-option');
      assert.equal(await tiles.count(), 1);
      assert.ok(await tiles.first().locator('#settings-autostart-hint').isVisible());
      assert.ok(await tiles.first().locator('[role=switch], button').isVisible());
      assert.equal(await runtime.getByRole('button', { name: '调整月历透明度', exact: true }).count(), 0);
      assert.ok(await runtime.getByRole('button', { name: '退出应用', exact: true }).isVisible());
      const startup = await tiles.first().boundingBox();
      assert.ok(startup, '开机启动保留在运行页');
      const spacing = await tiles.evaluateAll(nodes => nodes.map(node => {
        const { paddingInlineStart, paddingInlineEnd, minHeight } = getComputedStyle(node);
        return { start: parseFloat(paddingInlineStart), end: parseFloat(paddingInlineEnd), minimumHeight: parseFloat(minHeight) };
      }));
      assert.ok(spacing.every(({ start, end, minimumHeight }) => start >= 12 && end >= 12 && minimumHeight >= 64),
        '运行卡片保留左右留白和足够的操作高度');
      modeReport.runtimeTiles = { startup, spacing };
      await shot(bench,'runtime-settings-compact');
    }
  }
  await wait(async () => await settings.locator('.settings-save-state').getAttribute('data-state') === 'ready','设置已保存');
  await shot(bench,'quick-trigger-settings');
  pass('旧设置默认悬停，通用等设置页签保持原生尺寸并能选中仅点击展开');

  const colors = await readSettingsColors(bench);
  modeReport.settingsColors = colors;
  const { desk, paper, dockUnselected, expandUnselected } = colors.surfaces;
  assert.deepEqual(dockUnselected,[paper,paper,paper],'三个未选停靠卡与显示器面板应统一纸色');
  assert.deepEqual(expandUnselected,[paper],'未选展开卡与显示器面板应统一纸色');
  assert.notDeepEqual(desk,paper,'纸色应与桌面底色区分');
  for (const [measurements, minimum] of [[colors.textContrast,4.5],[colors.controlContrast,3]]) {
    for (const { label, ratio } of measurements) {
      assert.ok(ratio >= minimum,`${label}实测对比度为 ${ratio.toFixed(2)}∶1，低于 ${minimum}∶1`);
    }
  }
  pass('设置的桌面色和纸色一致分层，文字与功能边界达到对比度验收线');

  for (const [dock,label] of [['left','屏幕左侧'], ['right','屏幕右侧'], ['top','顶部中央']]) {
    await bench.getByRole('radio', { name: label, exact: true }).evaluate(node => node.click());
    await wait(async () => (await state()).data.settings.dock === dock
      && (await app.getAttribute('class')).includes('dock-' + dock),'切换停靠 ' + dock);
    await waitMode('compact');
    await capsule.dispatchEvent('mouseover', { relatedTarget: null });
    await sleep(340);
    assert.equal(await app.getAttribute('data-mode'),'compact',dock + ' 仅悬停不展开');
    if (dock === 'top') {
      const indicator = capsule.locator('.island-capsule-indicator');
      const active = await indicator.getAttribute('data-active');
      await capsule.hover();
      assert.ok(await indicator.isVisible(), '悬停保留状态点');
      assert.equal(await indicator.getAttribute('data-active'), active);
      assert.equal(await capsule.getByText('展开',{exact:true}).count(), 0);
      assert.equal(await capsule.getAttribute('title'),null);
      await shot(main,'quick-capsule-hover');
    }
    await openPeek();
    assert.equal(await field.count(),0,'打开面板时不自动进入快记');
    const frame = await nativeFrame('悬笺 EdgeNote',dock === 'top' ? 576 : 360,510,dock);
    modeReport.dockFrames.push({ dock, frame });
    await quickAction();
    await nativeFrame('悬笺 EdgeNote',dock === 'top' ? 576 : 360,510,dock);
    await collapse();
  }
  await bench.getByRole('radio', { name: '悬停展开', exact: true }).evaluate(node => node.click());
  await wait(async () => await app.getAttribute('data-expand-trigger') === 'hover', '恢复悬停模式');
  await capsule.dispatchEvent('mouseover', { relatedTarget: null });
  await waitMode('peek');
  await collapse();
  await onlyClick.evaluate(node => node.click());
  await wait(async () => await app.getAttribute('data-expand-trigger') === 'click', '切回仅点击展开');
  await bench.getByRole('button', { name: '返回纸笺中心', exact: true }).click();
  await bench.locator('.workbench[data-view=list]').waitFor();
  assert.ok(await bench.locator('.category-rail').isVisible(), '返回后恢复工作台分类');
  await nativeFrame('悬笺 · 纸笺中心',1060,760);
  pass('顶部和两侧仅点击展开，清单快记入口可用，切回悬停即时生效，设置可返回纸笺中心');

  await openCapture();
  const original = '明早九点提醒我提交报价';
  const tomorrow = day(1);
  const itemsBefore = (await state()).data.items;
  await captureShot('quick-base',320);
  await field.fill(original);
  await field.press('Enter');
  await review.waitFor();
  assert.equal(await review.locator('time').getAttribute('datetime'),tomorrow + 'T09:00');
  assert.match(await review.innerText(),/提交报价/);
  await captureShot('quick-review',320);
  await field.press('Enter');
  await field.press('Enter');
  await sleep(350);
  assert.deepEqual((await state()).data.items,itemsBefore,'确认前重复回车未写入事项');

  await field.fill('明天九点提醒我提交报价');
  await field.press('Enter');
  const candidates = review.getByLabel('提醒时间候选',{exact:true});
  await candidates.locator(`option[value="${tomorrow}T09:00"]`).waitFor({state:'attached'});
  await candidates.locator(`option[value="${tomorrow}T21:00"]`).waitFor({state:'attached'});
  await candidates.selectOption(tomorrow + 'T09:00');
  await button('改时间').click();
  const confirmTime = review.getByLabel('确认提醒时间',{exact:true});
  assert.equal(await confirmTime.inputValue(),'09:00');
  await confirmTime.fill('10:15');
  await button('设置快记标签').click();
  await main.getByLabel('快记标签',{exact:true}).waitFor();
  const visibleCandidate = await review.evaluate(node =>
    node.querySelector('time')?.dateTime ?? node.querySelector('select')?.selectedOptions[0]?.value
  );
  assert.equal(visibleCandidate,tomorrow + 'T10:15','切换标签仍准确显示自定时间');
  assert.deepEqual((await state()).data.items,itemsBefore,'更改确认时间未写入事项');
  await button('保存并设提醒').click();
  const saved = await findSaved('提交报价','保存已确认的明日提醒');
  assert.equal(saved.categoryId,(await state()).data.defaultCategories.note);
  assert.equal(saved.schedule?.date,tomorrow);
  assert.equal(saved.schedule?.time,'10:15');
  assert.equal(saved.schedule?.repeat,'none');
  assert.equal(saved.schedule?.remind,true);
  await waitMode('peek');
  modeReport.confirmed = { title:saved.text, date:tomorrow, suggestedTime:'09:00', visibleAfterTags:visibleCandidate, time:saved.schedule.time };
  pass('确认卡识别本地明天九点，重复回车不保存；多候选的自定时间切换标签后显示准确，明确确认后写入十点十五单次提醒');

  await collapse();
  await openCapture();
  const plain = '明天9:300提醒我提交其他文档';
  const beforeMissing = (await state()).data.items;
  await field.fill(plain);
  await field.press('Enter');
  await review.getByText('未识别提醒时间',{exact:true}).waitFor();
  assert.ok(await button('保存并设提醒').isDisabled(),'未选择时间时不能创建提醒');
  await captureShot('quick-no-time',320);
  await field.press('Enter');
  await field.press('Enter');
  await sleep(350);
  assert.deepEqual((await state()).data.items,beforeMissing,'未识别时间且重复回车时不写入事项');
  await button('不设提醒').click();
  const withoutReminder = await findSaved(plain,'明确不设提醒并保留原句');
  assert.equal(withoutReminder.categoryId,(await state()).data.defaultCategories.note);
  assert.equal(withoutReminder.schedule ?? null,null);
  await waitMode('peek');

  await collapse();
  await openCapture();
  const beforeRepair = (await state()).data.items;
  await field.fill('复核归档，明天下午提醒我');
  await field.press('Enter');
  await button('选时间').click();
  await review.getByLabel('确认提醒日期',{exact:true}).fill(tomorrow);
  await confirmTime.fill('10:30');
  assert.deepEqual((await state()).data.items,beforeRepair,'补选时间未立即创建提醒');
  await button('保存并设提醒').click();
  const repaired = await findSaved('复核归档','补选时间后按明确确认创建提醒');
  assert.deepEqual([repaired.schedule?.date,repaired.schedule?.time,repaired.schedule?.remind],[tomorrow,'10:30',true]);
  await waitMode('peek');
  modeReport.missingTime = {
    skippedTitle:withoutReminder.text,
    repaired:{ title:repaired.text, date:tomorrow, time:repaired.schedule.time },
  };
  pass('未识别提醒时间时阻止静默保存，可以保留原句不设提醒，也可以补选时间后确认');

  await collapse();
  await openCapture();
  const url = new URL('https://example.com/报价').href;
  const sameHost = new URL('https://example.com/原始记录').href;
  const linkLabels = ['example.com /报价','example.com /原始记录'];
  await pasteLink(url);
  await app.locator('.island-reference-chip[data-kind=url]').waitFor();
  const fileName = '报价单验收样本.pdf';
  const fileTarget = path.resolve(run,fileName);
  fs.writeFileSync(fileTarget,testPdf(), { flag:'wx' });
  const title = '核对报价单和原始链接';
  await field.fill(title);
  await collapse();
  // 注入应用已注册的 Tauri 事件，检验事件接入与保存。没有触发 Windows Explorer 的物理拖放。
  await invoke(main,'plugin:event|emit_to',{
    target:{kind:'AnyLabel',label:'main'},event:'tauri://drag-drop',
    payload:{paths:[fileTarget],position:{x:12,y:12}},
  });
  await waitMode('capture');
  await app.locator('.island-reference-chip[data-kind=file]').waitFor();
  assert.equal(await field.inputValue(),title,'文件收录保留快记标题');
  assert.equal(await app.locator('.island-reference-chip').count(),2);
  await captureShot('quick-references',320);
  await pasteLink(sameHost);
  const draftReferences = app.locator('.island-reference-chips');
  for (const name of linkLabels) {
    await draftReferences.getByText(name,{exact:true}).waitFor();
  }
  const {task:taskCategory} = (await state()).data.defaultCategories;
  await button('快记分类').click();
  const quickCategory = main.getByRole('combobox',{name:'选择快记分类',exact:true});
  await assertPickerMotion(quickCategory, main.keyboard, wait, '快记分类');
  await quickCategory.selectOption(taskCategory);
  await button('存入纸笺').click();
  const referenceTask = await findSaved(title,'链接和文件共同写入待办');
  assert.equal(referenceTask.categoryId,taskCategory);
  assert.deepEqual(referenceTask.schedule,{date:day(0),time:null,repeat:'none',remind:false});
  const expected = [{kind:'url',target:url},{kind:'file',target:fileTarget},{kind:'url',target:sameHost}];
  assert.deepEqual(referenceTask.references,expected);
  const diskSnapshot = JSON.parse(fs.readFileSync(path.join(dataDir,'edgenote-v3.json'),'utf8'));
  assert.deepEqual(diskSnapshot.data.items.find(item => item.id === referenceTask.id).references,expected);
  const referenceSearch = bench.getByRole('searchbox',{name:'搜索纸笺和标签',exact:true});
  await referenceSearch.fill('先前筛选');
  await invoke(main,'open_workbench',{section:'all'});
  await wait(async () => await referenceSearch.inputValue() === '','工作台收到显示全部的原生请求');
  await referenceSearch.fill(title);
  const card = bench.locator(`[data-entry-id="${referenceTask.id}"]`);
  const references = card.locator('.editor-references');
  for (const name of [...linkLabels,fileName]) {
    await references.getByText(name,{exact:true}).waitFor();
  }
  const links = await references.getByRole('button',{name:'打开链接',exact:true}).all();
  assert.equal(links.length,2);
  for (const link of links) assert.ok(await link.isEnabled());
  assert.ok(await references.getByRole('button',{name:'在资源管理器中显示',exact:true}).isEnabled());
  await references.scrollIntoViewIfNeeded();
  const referenceView = await references.evaluate(node => {
    const rect = node.getBoundingClientRect();
    const list = node.closest('.entry-list')?.getBoundingClientRect();
    const top = Math.max(0,list?.top ?? 0);
    const bottom = Math.min(innerHeight,list?.bottom ?? innerHeight);
    return { top:rect.top, bottom:rect.bottom, visible:rect.top >= top && rect.bottom <= bottom
      && rect.left >= 0 && rect.right <= innerWidth };
  });
  assert.ok(referenceView.visible,'目标卡片的完整引用区在工作台截图视口内');
  await shot(bench,'quick-list-references');
  modeReport.references = {
    itemId:referenceTask.id, received:['合成粘贴事件','合成 Tauri 文件拖放事件'],
    displayedLabels:[linkLabels[0],fileName,linkLabels[1]], referenceView, openedExternal:false,
  };
  pass('合成粘贴与定向 Tauri 文件事件写入同一待办，工作台完整显示三个引用并能区分两个同域链接，未调用外部应用');

  const laterTitle = '回归样本 · 今日第五期';
  const initial = await state();
  const created = await invoke(main,'apply_operation',{
    generation:initial.generation,
    operation:{ type:'saveEntry', id:'today-fifth-test', expectedRevision:null, kind:'task',
      text:laterTitle, categoryId:null, schedule:{ date:day(), time:'23:59', repeat:'none', remind:false } },
  });
  assert.ok(created.applied, '第五个今日事项已创建');
  for (const dock of ['top','left']) {
    await collapse();
    const current = await state();
    const moved = await invoke(main,'apply_operation',{
      generation:current.generation, operation:{ type:'setSettings', settings:{ ...current.data.settings, dock } },
    });
    assert.ok(moved.applied);
    await wait(async () => (await app.getAttribute('class')).includes('dock-' + dock), '切换到 ' + dock);
    await invoke(main,'open_workbench',{section:'archive'});
    const search = bench.getByRole('searchbox',{name:'搜索纸笺和标签',exact:true});
    const archive = bench.locator('.rail-bottom').getByRole('button',{name:'归档',exact:true});
    await wait(async () => await archive.getAttribute('aria-pressed') === 'true','工作台预先停在归档');
    await search.fill('旧筛选');
    await openPeek();
    const fifth = main.getByRole('button',{name:laterTitle,exact:true});
    await fifth.waitFor();
    await fifth.scrollIntoViewIfNeeded();
    await main.locator('header.island-feed-head').getByRole('button',{name:'打开纸笺中心',exact:true}).click();
    await bench.getByRole('heading',{name:'全部纸笺',exact:true}).waitFor();
    assert.equal(await search.inputValue(),'','看板入口清除旧筛选');
    await bench.locator('[data-entry-id="today-fifth-test"]').getByRole('button',{name:laterTitle,exact:true}).waitFor();
  }
  await shot(bench,'quick-today-board');
  pass('顶部和左侧纸笺岛列表可滚动查到今日第五期，看板入口清除旧筛选后也能打开它');

  await collapse();
  const current = await state();
  const moved = await invoke(main,'apply_operation',{
    generation:current.generation, operation:{ type:'setSettings', settings:{ ...current.data.settings, dock:'top' } },
  });
  assert.ok(moved.applied);
  await wait(async () => (await app.getAttribute('class')).includes('dock-top'), '回到顶部 · 快记编辑回归');
  for (const surface of ['inline','standalone']) {
    if (surface === 'inline') await openCapture();
    else {
      await invoke(main,'plugin:event|emit',{event:'request-open',payload:null});
      await waitMode('capture');
    }
    const title = surface === 'inline' ? '每周四提交上线单' : '每周四复核上线计划';
    await field.fill(title);
    await button('设置快记标签').click();
    const tags = main.getByRole('textbox',{name:'快记标签',exact:true});
    await tags.fill('迭代发版');
    await tags.press('Enter');
    assert.ok(await tags.isVisible(),'确认一个标签后还能连续录入');
    await tags.fill('本周检查');
    await tags.press('Enter');
    await button('移除标签：本周检查').click();
    await tags.fill('周期任务');
    await tags.press('Enter');
    await button('移除标签：迭代发版').waitFor();
    await button('移除标签：周期任务').waitFor();
    assert.equal(await button('移除标签：本周检查').count(),0);
    await shot(main,'quick-' + surface + '-tag-chips');

    await button('快记截止').click();
    const date = main.getByRole('textbox',{name:'快记截止日期',exact:true});
    const time = main.getByRole('textbox',{name:'快记截止时间',exact:true});
    await date.fill(day(1));
    await time.fill('16:30');
    const repeat = main.getByRole('switch',{name:'重复纸笺',exact:true});
    await repeat.check();
    const thursday = button('周四');
    await thursday.click();
    await wait(async () => await thursday.getAttribute('aria-pressed') === 'true','快记选择周四');
    const interval = main.getByRole('spinbutton',{name:'重复间隔',exact:true});
    const decrease = button('减少重复间隔');
    const increase = button('增加重复间隔');
    assert.equal(await decrease.isDisabled(),true);
    await increase.click();
    await interval.press('ArrowUp');
    assert.equal(await interval.inputValue(),'3','加号和键盘上方向键都能增加重复间隔');
    await decrease.click();
    await interval.fill('365');
    assert.equal(await increase.isDisabled(),true,'重复间隔上限为 365');
    await interval.fill('2');
    await interval.fill('0');
    await interval.press('Enter');
    assert.equal(await interval.inputValue(),'2','无效间隔恢复到上一个有效值');
    await date.fill(day(2));
    await time.fill('16:45');
    await main.getByRole('checkbox',{name:'到时提醒',exact:true}).check();
    assert.equal(await thursday.getAttribute('aria-pressed'),'true','修改起始时间和日期保留显式周四');
    await thursday.scrollIntoViewIfNeeded();
    assert.ok(await button('存入纸笺').evaluate(save => {
      const rect = save.getBoundingClientRect();
      const editor = save.closest('.island-capture-editor').getBoundingClientRect();
      return rect.top >= editor.top && rect.bottom <= Math.min(editor.bottom,innerHeight) + 1;
    }),'编辑重复规则时仍能直接点击保存');
    await shot(main,'quick-' + surface + '-weekly');

    await button('快记截止').click();
    await main.getByLabel('更多快记工具', { exact: true }).click();
    await button('快记格式').click();
    await field.press('Home');
    for (let i = 0; i < 3; i++) await field.press('Shift+ArrowRight');
    assert.equal(await field.evaluate(input => input.value.slice(input.selectionStart,input.selectionEnd)),'每周四');
    await button('朱红').click();
    const painted = main.locator('.text-format-ink [data-text-color=red]');
    await painted.waitFor();
    assert.equal(await painted.textContent(),'每周四');
    assert.equal(await main.locator('.text-format-preview').count(),0);
    assert.equal(await field.inputValue(),title);
    await shot(main,'quick-' + surface + '-inline-color');
    await button('设置快记标签').click();
    await tags.fill('需复核');
    await button('存入纸笺').click();
    const saved = await findSaved(title,'快记保存重复任务、标签及文字颜色');
    assert.equal(saved.kind,'task');
    assert.deepEqual(saved.tags,['迭代发版','周期任务','需复核']);
    assert.deepEqual([saved.schedule.date,saved.schedule.time,saved.schedule.repeat,saved.schedule.weekdays,saved.schedule.remind,saved.schedule.interval],
      [day(2),'16:45','weekly',[4],true,2]);
    assert.equal(saved.textStyles.length,1);
    assert.deepEqual([saved.textStyles[0].start,saved.textStyles[0].end,saved.textStyles[0].color],[0,3,'red']);
    await waitMode('peek');
    await collapse();
    pass((surface === 'inline' ? '事务面板内快记' : '独立快记') + '可逐个添加和移除标签，设置每隔两周的周四，编辑区原地显示选中文字颜色');
  }
  const beforeNarrow = await state();
  const setDock = async settings => {
    const { generation } = await state();
    const result = await invoke(main,'apply_operation',{generation,operation:{type:'setSettings',settings}});
    assert.ok(result.applied);
    await wait(async () => (await app.getAttribute('class')).includes('dock-' + settings.dock), '应用快记窗口停靠');
  };
  await setDock({...beforeNarrow.data.settings,dock:'left',islandPanelHeight:320});
  await openCapture();
  const back = button('返回纸笺');
  assert.equal((await back.innerText()).trim(),'返回纸笺','返回按钮具有可见操作标签');
  await back.click();
  await field.waitFor({state:'hidden'});
  await quickAction();
  await field.fill('窄面板周期快记验收');
  await button('快记截止').click();
  await main.getByRole('switch',{name:'重复纸笺',exact:true}).check();
  const shift = main.getByRole('switch',{name:'遇休息日自动顺延',exact:true});
  await shift.scrollIntoViewIfNeeded();
  const bounds = await shift.evaluate(control => {
    const editor = control.closest('.island-capture-editor');
    const body = editor.querySelector('.island-capture-body');
    const footer = editor.querySelector('.island-actions');
    return {
      clipped: body.scrollHeight > body.clientHeight && body.scrollTop > 0,
      fits: body.scrollWidth <= body.clientWidth + 1 &&
        body.getBoundingClientRect().bottom <= footer.getBoundingClientRect().top + 1 &&
        control.closest('.schedule-switch').getBoundingClientRect().bottom <= body.getBoundingClientRect().bottom + 1 &&
        footer.getBoundingClientRect().bottom <= innerHeight + 1,
    };
  });
  assert.ok(bounds.clipped && bounds.fits,'最小高度的侧边面板可滚到重复规则底部，操作栏始终占独立空间');
  await shot(main,'quick-capture-narrow-repeat');
  await button('存入纸笺').click();
  await findSaved('窄面板周期快记验收','窄面板可直接保存重复事项');
  await collapse();
  await setDock(beforeNarrow.data.settings);
  pass('窄侧边面板的返回入口、重复规则滚动和底部保存均可用');
  const diskFile = isolatedSnapshotPath();
  const retry = button('重试保存');
  for (const surface of ['inline','standalone']) {
    if (surface === 'inline') await openCapture();
    else {
      await invoke(main,'plugin:event|emit',{event:'request-open',payload:null});
      await waitMode('capture');
    }
    const mode = surface === 'inline' ? 'peek' : 'capture';
    const title = surface === 'inline' ? '隔离验收面板快记写盘重试' : '隔离验收独立快记写盘重试';
    const onDisk = () => JSON.parse(fs.readFileSync(diskFile,'utf8'));
    let pendingId;
    await field.fill(title);
    await wait(() => onDisk().data.drafts?.['island-capture']?.text === title,'草稿先成功写盘');
    await withSnapshotSharingFailure(diskFile,wait,async () => {
      await button('存入纸笺').click();
      await retry.waitFor();
      const pending = await state();
      const pendingItems = pending.data.items.filter(item => item.text === title);
      assert.equal(pendingItems.length,1);
      [pendingId] = pendingItems.map(item => item.id);
      assert(pending.saveError && pending.savedRevision < pending.revision);
      assert.equal(onDisk().data.items.some(item => item.id === pendingId),false);
      assert.equal(onDisk().data.drafts['island-capture'].text,title);
      assert.equal(await field.inputValue(),title);
      assert.equal(await field.getAttribute('readonly'),'');
      assert.equal(await button(surface === 'inline' ? '收起纸笺面板' : '收起快记').isDisabled(),true);
      await field.press('Control+a');
      await field.press('Control+b');
      await sleep(350);
      assert.equal((await state()).data.drafts?.['island-capture'],undefined,'待保存快记的格式键不能重新产生草稿');
      await retry.press('Escape');
      await waitMode(mode);
      assert.ok(await field.isVisible(),'Esc 保留尚未写盘的快记');
      await assert.rejects(() => invoke(main,'exit_app'),/未能保存草稿|仍有内容未保存/);
      await retry.press('Enter');
      await wait(() => retry.isEnabled(),'磁盘占用时仍可再次重试');
      assert.deepEqual((await state()).data.items.filter(item => item.text === title).map(item => item.id),[pendingId]);
      await shot(main,'quick-' + surface + '-save-retry');
    });
    await retry.click();
    assert.equal((await findSaved(title,'解除占用后写盘')).id,pendingId);
    assert.deepEqual(onDisk().data.items.filter(item => item.text === title).map(item => item.id),[pendingId]);
    assert.equal(onDisk().data.drafts?.['island-capture'],undefined);
    await field.waitFor({state:'hidden'});
    await waitMode('peek');
    await collapse();
  }
  pass('独立与面板快记写盘受阻时保留文字、守住 Esc 与退出，重试写入同一事项且不重复');
  pass('本轮快记实拍四角均在原生窗口区域外，四条直边中点和窗口中心均命中');
};
