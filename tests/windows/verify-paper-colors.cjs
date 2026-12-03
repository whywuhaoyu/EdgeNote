const assert = require('node:assert/strict');

module.exports = async ({main, bench, invoke, state, change, wait, shot, pass, getPage, restart, report, probe, windowFor}) => {
  const id = 'reader-note';
  const button = (root, name) => root.getByRole('button', {name, exact:true});
  const row = () => bench.locator(`[data-entry-id="${id}"]`).first();
  const dialog = () => bench.locator('.workbench-editor').filter({has:bench.getByRole('textbox',{name:'纸笺标题',exact:true})});
  const entry = async () => (await state()).data.items.find(v => v.id === id);
  async function choose(root, field, color) {
    await button(root,field).click();
    await button(root.getByRole('group',{name:field+'选项'}),color).click();
  }
  async function highlight(input, from, to) {
    await input.focus();
    await input.press('Control+Home');
    for(let i=0;i<from;i++) await input.press('ArrowRight');
    for(let i=from;i<to;i++) await input.press('Shift+ArrowRight');
  }
  const old = await entry();
  await change(bench, {type:'saveEntry', id, expectedRevision:old.revision ?? 0, kind:old.kind, categoryId:old.categoryId,
    schedule:null, text:'颜色核对\n普通正文'});
  await button(row(),'颜色核对').click();
  const editor=dialog();
  const title=editor.getByRole('textbox',{name:'纸笺标题'}), body=editor.getByRole('textbox',{name:'纸笺正文'});
  await choose(editor,'标题颜色','朱红');
  await title.fill('周四提交清单');
  assert.equal(await title.getAttribute('data-text-color'),'red');
  await button(editor,'启用 Markdown').click();
  const markdown = '# 分组 **评审时间** 与 [链接](https://example.com)\n\n第二段';
  await body.fill(markdown);
  await highlight(body,2,13);
  await choose(editor,'文字颜色','靛蓝');
  assert.deepEqual(await body.evaluate(el=>[el.selectionStart,el.selectionEnd]),[2,13]);
  for (const name of ['标题颜色','文字颜色']) {
    const trigger = button(editor,name);
    const mark = await trigger.evaluate(el => ({text:el.textContent.trim(), width:el.offsetWidth, height:el.offsetHeight,
      color:getComputedStyle(el.querySelector('i')).backgroundColor}));
    assert.equal(mark.text,'A');
    assert.equal(mark.width,28);
    assert.equal(mark.height,28);
    assert.equal(mark.color,name === '标题颜色' ? 'rgb(155, 63, 53)' : 'rgb(45, 88, 133)');
  }
  const colorTrigger = button(editor,'文字颜色');
  await colorTrigger.focus();
  await colorTrigger.press('Enter');
  const palette = editor.getByRole('group',{name:'文字颜色选项'});
  assert.equal(await button(palette,'靛蓝').getAttribute('aria-pressed'),'true');
  assert.equal(await palette.locator('.paper-ink-swatch').count(),6);
  await shot(bench,'paper-colors-markdown-palette','allow');
  await colorTrigger.press('Escape');
  assert.equal(await palette.count(),0);
  assert(await colorTrigger.evaluate(el=>document.activeElement===el));
  await button(editor,'预览').click();
  const preview = editor.getByRole('region',{name:'正文预览'});
  assert.equal(await button(editor,'文字颜色').count(),0);
  assert.equal(await button(editor,'加粗').count(),0);
  assert(await button(editor,'返回编辑').isEnabled());
  assert.equal(await preview.locator('strong [data-text-color=blue]').innerText(),'评审时间');
  assert.equal(await preview.locator('a').innerText(),'链接');
  assert.equal(await preview.locator('a [data-text-color]').count(),0);
  await button(editor,'标题颜色').click();
  await shot(bench,'paper-colors-editor','allow');
  pass('标题与 Markdown 字色采用 28px 色标和横排色板，键盘关闭后仍保留焦点与选区；预览隐藏编辑器工具');
  await button(editor,'标题颜色').click();
  await button(editor,'保存').click();
  const saved = await wait(async()=>{const item=await entry();return item.text.startsWith('周四提交清单') && item;},'实际保存纸笺颜色');
  assert.equal(saved.text,'周四提交清单\n'+markdown);
  assert.equal(saved.bodyFormat,'markdown');
  assert.equal(saved.textStyles[0].color,'red');
  assert.equal(saved.textStyles[0].end,6);
  pass('旧纸笺改标题继承整行朱红，启用 Markdown 后跨粗体设置局部靛蓝并预览保存');
  main=await restart();
  await invoke(main,'open_workbench',{section:'all'});
  bench=await getPage('workbench');
  assert.deepEqual((await entry()).textStyles,saved.textStyles);
  const savedHeading = button(row(),'周四提交清单').locator('[data-text-color=red]');
  function readInk(el) {
    const box = el.getBoundingClientRect();
    return { text:el.innerText, color:getComputedStyle(el).color, base:getComputedStyle(el.parentElement).color,
      source:el.textContent, visible:el.checkVisibility({contentVisibilityAuto:true, visibilityProperty:true, opacityProperty:true}),
      inViewport:box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth,
      deferred:getComputedStyle(el.closest('[data-entry-id]')).contentVisibility };
  }
  report.titleBeforePaint = await savedHeading.evaluate(readInk);
  await savedHeading.scrollIntoViewIfNeeded();
  await savedHeading.waitFor({state:'visible'});
  report.titleAfterPaint = await wait(async () => {
    const ink = await savedHeading.evaluate(readInk);
    return ink.visible && ink.inViewport && ink.text === '周四提交清单' && ink;
  },'重新打开窗口后标题文字已绘制');
  assert(['rgb(155, 63, 53)','rgb(255, 169, 157)'].includes(report.titleAfterPaint.color));
  assert.notEqual(report.titleAfterPaint.color,report.titleAfterPaint.base);
  await button(row(),'查看正文：周四提交清单').click();
  const reader=bench.locator('.workbench-paper-reader[open]');
  assert.equal(await reader.locator('strong [data-text-color=blue]').innerText(),'评审时间');
  assert.equal(await reader.locator('[data-text-color=red]').first().innerText(),'周四提交清单');
  await shot(bench,'paper-colors-reader','allow');
  await button(reader,'关闭正文预览').click();
  await row().press('F4');
  const note=await wait(()=>bench.context().pages().find(p=>new URL(p.url()).searchParams.get('id')===id),'独立纸笺');
  await button(note,'预览').click();
  assert.equal(await note.getByRole('region',{name:'正文预览'}).locator('strong [data-text-color=blue]').innerText(),'评审时间');
  pass('重启后标题与正文颜色逐项相同，列表、阅读和独立纸笺均渲染指定字色');
  await button(note,'返回编辑').click();
  const noteBody=note.getByRole('textbox',{name:'正文',exact:true});
  await highlight(noteBody,2,13);
  await choose(note,'文字颜色','恢复默认');
  await button(note,'保存内容').click();
  await wait(async()=>{const item=await entry();return item.textStyles.length===1 && item.textStyles[0].color==='red';},'独立纸笺只清除所选正文颜色');
  pass('在独立纸笺恢复正文默认字色，仅清除正文选区，标题仍为朱红');

  const settings = (await state()).data.settings;
  await change(bench,{type:'setSettings',settings:{...settings,islandTheme:'graphite',uiFontScale:120}});
  const host = windowFor('悬笺 · 纸笺中心');
  probe('resize',host.hwnd,Math.round(700*host.dpi/96),Math.round(680*host.dpi/96));
  await wait(() => bench.evaluate(() => innerWidth <= 702 && document.querySelector('.workbench').dataset.theme === 'graphite'),'深色窄窗');
  await button(row(),'周四提交清单').click();
  await button(dialog(),'标题颜色').click();
  const narrow = dialog().getByRole('group',{name:'标题颜色选项'});
  const geometry = await narrow.evaluate(menu => {
    const bounds = menu.getBoundingClientRect();
    const colors = [...menu.querySelectorAll('.paper-ink-swatch')].map(el=>el.getBoundingClientRect());
    const selected = menu.querySelector('[aria-pressed=true] i');
    return {withinWindow:bounds.left>=0 && bounds.right<=innerWidth && bounds.bottom<=innerHeight,
      rows:new Set(colors.map(r=>r.top)).size, checked:getComputedStyle(selected).backgroundColor,
      tick:getComputedStyle(selected,'::after').content, resetTop:menu.lastElementChild.getBoundingClientRect().top,
      inkBottom:colors[0].bottom};
  });
  assert(geometry.withinWindow && geometry.rows === 1 && geometry.resetTop >= geometry.inkBottom,JSON.stringify(geometry));
  assert.equal(geometry.checked,'rgb(255, 169, 157)');
  assert.notEqual(geometry.tick,'none');
  await shot(bench,'paper-colors-dark-narrow','allow');
  pass('700px 深色窗口和 120% 字号下六种色样同排，朱红使用深色主题色，恢复默认及选中标记可见');
};
