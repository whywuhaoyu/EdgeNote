const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

module.exports = async ({main, bench, invoke, state, wait, shot, pass, restart, getPage, getPid, probe, windowFor, change, report, run}) => {
  report.scope = 'windows-ball-shell-plugins';
  const region = () => bench.getByRole('region', {name:'球体动效',exact:true});
  const button = name => region().getByRole('button', {name,exact:true});
  const list = () => region().getByRole('radiogroup', {name:'选择球体动效'});
  const choice = name => list().getByRole('radio', {name, exact:true});
  const selected = () => list().locator('input:checked').inputValue();
  const enter = async () => {
    await bench.getByRole('tab', {name:'外观',exact:true}).click();
    await bench.getByRole('group', {name:'外观对象'}).getByRole('button', {name:'悬笺球',exact:true}).click();
    await region().waitFor();
  };
  const pick = async (action, title, target, save = false) => {
    const opening = button(action).click();
    opening.catch(() => {});
    try { await wait(() => {
      const result = spawnSync('python',[path.join(__dirname,'select-owned-file.py'),String(getPid()),title,target,...(save ? ['--save'] : [])],
        {encoding:'utf8',windowsHide:true,timeout:5000});
      if (result.status === 2) return false;
      assert.equal(result.status,0,result.stderr);
      return true;
    },title); } catch (error) {
      report.dialogFailure = { title, windows:probe('query',getPid()).windows.map(w => w.title), panel:await region().innerText() };
      throw error;
    }
    await opening;
    // PostMessage 只把确认/取消放入队列。下一次同名选择器必须等前一窗口真正关闭。
    await wait(async () => !probe('query',getPid()).windows.some(window => window.title === title)
      && await button(action).isEnabled(),title + ' 已关闭');
  };
  await enter();
  await bench.emulateMedia({reducedMotion:'no-preference',forcedColors:'none'});
  const imported = { format:'edgenote.ball-shell-motion', version:1, name:'文件短弹',
    states:{pressed:{durationMs:180,frames:[{at:0},{at:1,scale:0.91}]}} };
  const generated = { ...imported,name:'模型轻抬',states:{hover:{durationMs:420,frames:[{at:0},{at:1,lift:-2}]}} };
  const file = path.join(run,'shell-import.json');
  fs.writeFileSync(file,JSON.stringify(imported));
  const before = (await state()).data.settings;
  await assert.rejects(() => invoke(bench,'generate_ball_shell',{
    request:{provider:'deepseek',model:'deepseek-flash',description:'   '}
  }), /设计描述/);
  const presets = require('../../src/ball-shell-presets.json');
  assert.equal(await list().getByRole('radio').count(),1 + presets.length);
  for (const {motion} of require('../../src/ball-shell-retired.json')) {
    assert.equal(await choice(motion.name).count(),0,'旧作品不再出现在新资料库');
  }
  assert(await choice('经典反馈').isChecked());
  assert.match(await choice('经典反馈').getAttribute('aria-description'),/使用中/);
  await choice('经典反馈').focus();
  await bench.keyboard.press('End');
  assert(await choice(presets.at(-1).motion.name).isChecked());
  for (const {motion} of presets.filter(item => item.motion.version >= 2)) {
    const points = await choice(motion.name).locator('..').locator('.ball-shell-trace polyline').getAttribute('points');
    assert(new Set(points.split(' ').map(pair => pair.split(',')[1])).size > 1, motion.name+'真实节奏图');
    assert(points.split(' ').every(pair => pair.split(',').map(Number).every(v => v >= 0 && v <= 18)),
      motion.name+'的节奏线须完整落在图标内');
  }
  await choice('轻弹回落').check();
  assert.equal((await state()).data.settings.activeBallShell,before.activeBallShell);
  const scenes = region().getByRole('radiogroup',{name:'球体试播状态'});
  assert.deepEqual(await scenes.getByRole('radio').evaluateAll(opts=>opts.map(o=>o.value)),['hover','pressed','due']);
  await scenes.getByRole('radio',{name:'悬停',exact:true}).focus();
  await bench.keyboard.press('ArrowRight');
  assert(await scenes.getByRole('radio',{name:'按下',exact:true}).isChecked());
  await scenes.getByRole('radio',{name:'到期',exact:true}).check();
  assert.equal(await region().getByRole('combobox').count(),0);
  await button('重播').click();
  assert.match(await region().locator('.ball-shell-stage-name').innerText(),/轻弹回落 · 到期/);
  const previewAnim = () => region().locator('.ball-shell-stage .island-ball-surface').evaluate(surface =>
    surface.getAnimations().filter(a=>a.id === 'edgenote-ball-shell').map(a=>a.effect.getTiming().duration));
  await wait(async()=> (await previewAnim()).includes(860),'重播所选球体的到期动作');
  const galleryBounds = () => region().evaluate(node => {
    const list = node.querySelector('.ball-shell-choices').getBoundingClientRect();
    const stage = node.querySelector('.ball-shell-stage').getBoundingClientRect();
    return { side:list.right <= stage.left, stacked:list.bottom <= stage.top,
      columns:getComputedStyle(node.querySelector('.ball-shell-choices')).gridTemplateColumns.split(' ').length,
      overflow:node.scrollWidth > node.clientWidth + 1 };
  });
  async function inspectLayout(width,height,tone,scale) {
    const settings=(await state()).data.settings;
    await change(bench,{type:'setSettings',settings:{...settings,islandTheme:tone,uiFontScale:scale}});
    const host=windowFor('悬笺 · 纸笺中心');
    probe('resize',host.hwnd,Math.round(width*host.dpi/96),Math.round(height*host.dpi/96));
    await wait(()=>bench.evaluate(({w,t})=>Math.abs(innerWidth-w) <= 2 && document.querySelector('.workbench').dataset.theme===t,
      {w:width,t:tone}),'桌面尺寸和主题已生效');
    await bench.getByRole('region',{name:'悬笺球预览',exact:true}).getByRole('button',
      {name:tone === 'graphite' ? '深色桌面' : '浅色桌面',exact:true}).click();
    assert.equal(await region().locator('.ball-shell-stage').getAttribute('data-backdrop'),tone === 'graphite' ? 'dark' : 'light');
    const dims=await galleryBounds();
    assert.equal(dims.columns,2);
    assert(!dims.overflow && (dims.side || dims.stacked),JSON.stringify(dims));
    if (width>900) assert(dims.side);
    const stageWidth=await region().locator('.ball-shell-stage').evaluate(node=>node.offsetWidth);
    assert(stageWidth>=165);
    await region().evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));
    await bench.mouse.move(1,1);
    await shot(bench,'球体动效列表-'+width+'-'+tone,'allow');
  }
  await inspectLayout(1060,760,'warm',100);
  await inspectLayout(700,680,'graphite',120);
  await inspectLayout(1060,760,'graphite',100);
  await inspectLayout(1060,760,'warm',100);
  await choice('轻弹回落').focus();
  await bench.keyboard.press('ArrowUp');
  assert(await choice('静止').isChecked());
  assert.equal(await scenes.count(),0);
  assert.equal(await region().locator('.ball-shell-single-scene').innerText(),'静止');
  assert(await button('重播').isDisabled());
  await bench.keyboard.press('ArrowDown');
  assert(await choice('轻弹回落').isChecked());
  await bench.keyboard.press('Home');
  assert(await choice('经典反馈').isChecked());
  pass('双列球体列表中方向选择与实际使用独立，AI 收起时可选择状态并重播；宽窄窗和浅深主题已实拍');
  const beforeImport = (await state()).data.settings;
  await pick('导入','导入球体动效','--cancel');
  assert.equal(await selected(),'');
  const wrong = path.join(run,'content.json');
  fs.writeFileSync(wrong,JSON.stringify({format:'edgenote.ball-design',version:1,name:'纸面',layers:[]}));
  await pick('导入','导入球体动效',wrong);
  await region().getByRole('alert').filter({hasText:'球体动效插件 JSON'}).waitFor();
  assert.deepEqual((await state()).data.settings,beforeImport);
  await pick('导入','导入球体动效',file);
  await wait(async () => await selected() === 'proposal','导入只试播');
  await button('放弃预览').click();
  await bench.getByRole('dialog',{name:'放弃当前预览？'}).getByRole('button',{name:'放弃预览',exact:true}).click();
  await wait(async () => await selected() === '' && !(await state()).workspace.settingsDrafts?.shell?.candidate,'放弃导入的预览');
  assert.deepEqual((await state()).data.settings,beforeImport);
  await pick('导入','导入球体动效',file);
  await wait(async () => await selected() === 'proposal','重新导入可继续应用');
  assert.equal(await scenes.count(),0);
  assert.equal(await region().locator('.ball-shell-single-scene').innerText(),'按下');
  assert.equal((await state()).data.settings.activeBallShell,undefined);
  await button('保存并应用').click();
  const firstId = await wait(async () => (await state()).data.settings.activeBallShell,'球体插件已写入');
  assert.deepEqual((await state()).data.settings.ballShellPlugins,[{id:firstId,motion:imported}]);
  await wait(async () => await selected() === firstId && await button('导出').isEnabled(), '球体插件已选中并可导出');
  const trace = name => choice(name).locator('..').locator('.ball-shell-trace polyline').getAttribute('points');
  const importedTrace = await trace(imported.name);
  assert.match(importedTrace,/^1\.00,9\.00 17\.00,4\.50$/);
  await shot(bench,'球体插件-已应用');
  const exported = path.join(run,'shell-export.json');
  await pick('导出','导出球体动效',exported,true);
  await wait(() => fs.existsSync(exported),'导出文件完整落盘');
  assert.deepEqual(JSON.parse(fs.readFileSync(exported)),imported);
  pass('原生文件选择器取消、错类型、有效试播、保存并应用及导出往返通过');

  // 只替换模型服务状态和模型回包；候选预览、草稿、写盘、重开均使用真实 IPC。
  const suggestions = [
    '让整颗球每隔四秒向上轻抬一次，离开原位的距离控制在球径的百分之二。轻抬时放慢，最高处略停，再顺着原路落回中心，按下时快速收紧。',
    '指针移入后整颗球用半秒轻轻升起，再缓缓回落。按下时快速缩到原尺寸的百分之九十六，停在这个幅度，日常状态只保留很浅的呼吸。'
  ];
  await bench.addInitScript(({candidate, suggestions}) => {
    localStorage.setItem('edgenote-ai-connection',JSON.stringify({provider:'deepseek',models:{deepseek:'deepseek-flash'}}));
    const fetch = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const url = new URL(input instanceof Request ? input.url : input,location.href);
      if (url.origin !== 'http://ipc.localhost') return fetch(input,options);
      const reply = (payload,kind) => new Response(JSON.stringify(payload),{headers:{'Content-Type':'application/json','Tauri-Response':kind}});
      if (url.pathname === '/get_ai_providers') return reply([{id:'deepseek',label:'验收模型',
        models:[{id:'deepseek-flash',label:'验收模型'}],credentialSaved:true}],'ok');
      if (url.pathname === '/suggest_ai_description') {
        const request = JSON.parse(options.body).request;
        const requests = window.__shellSuggestions ??= [];
        requests.push(request);
        const index = requests.length - 1;
        return reply({description:suggestions[index],directionId:'shell-motion-' + index},'ok');
      }
      if (url.pathname !== '/generate_ball_shell') return fetch(input,options);
      window.__generatedPrompt = JSON.parse(options.body).request;
      (window.__shellVariations ??= []).push(window.__generatedPrompt.variation);
      window.__shellRequests = (window.__shellRequests ?? 0) + 1;
      return window.__shellRequests === 1 ? reply('模型服务暂时不可用。','error') : reply(candidate,'ok');
    };
  },{candidate:generated,suggestions});
  await bench.reload();
  await bench.locator('.workbench').waitFor();
  await invoke(main,'open_workbench',{section:'settings'});
  await enter();
  assert.equal(await selected(),firstId);
  await button('AI 生成').click();
  const description = () => region().getByRole('textbox',{name:'球体动效描述'});
  const suggestion = () => region().getByRole('group',{name:'AI 建议描述'});
  const otherDrafts = (await state()).workspace.settingsDrafts;
  await region().evaluate(panel => panel.scrollIntoView({block:'center',behavior:'instant'}));
  await shot(bench,'球体动效-AI辅助描述入口');
  await button('AI 帮我写描述').click();
  await suggestion().getByText(suggestions[0]).waitFor();
  assert.equal(await description().inputValue(),'');
  const first = await bench.evaluate(() => window.__shellSuggestions[0]);
  assert.equal(first.target,'shell');
  assert.equal(first.provider,'deepseek');
  assert.equal(first.model,'deepseek-flash');
  assert.equal(first.description,'');
  assert.deepEqual(first.recent,[]);
  await button('AI 动效描述与生成').click();
  assert.equal(await description().count(),0);
  await button('AI 动效描述与生成').click();
  await description().fill('移入时整个球缓缓向上。');
  const preference = region().getByLabel('生成偏好');
  await preference.selectOption({label:'柔和呼吸'});
  await button('AI 帮我写描述').click();
  await suggestion().getByText(suggestions[1]).waitFor();
  assert.equal(await description().inputValue(),'移入时整个球缓缓向上。');
  const secondRequest = await bench.evaluate(() => window.__shellSuggestions[1]);
  assert.equal(secondRequest.target,'shell');
  assert.equal(secondRequest.previous,suggestions[0]);
  assert.equal(secondRequest.recent[0].directionId,'shell-motion-0');
  assert.notEqual(secondRequest.variation,first.variation);
  assert.ok(secondRequest.description.includes('移入时整个球缓缓向上。'));
  assert.ok(secondRequest.description.includes(await preference.inputValue()));
  await shot(bench,'球体动效-AI建议待采纳');
  await suggestion().getByRole('button',{name:/用这条描述/}).click();
  assert.equal(await description().inputValue(),suggestions[1]);
  pass('空白起草、手写意图与偏好、近期避重和明确采纳均使用独立的球体描述入口');
  await button('生成预览').click();
  await region().getByRole('alert').filter({hasText:'模型服务暂时不可用'}).waitFor();
  assert.equal((await state()).data.settings.activeBallShell,firstId);
  await button('生成预览').click();
  await wait(async () => (await state()).workspace.settingsDrafts?.shell?.candidate?.name === generated.name,'候选草稿落盘');
  assert.equal(await trace(generated.name),'1.00,9.00 17.00,5.50');
  assert.notEqual(await trace(generated.name),importedTrace);
  assert.equal((await state()).data.settings.activeBallShell,firstId);
  const variations = await bench.evaluate(()=>window.__shellVariations);
  assert.equal(new Set(variations).size,2);
  assert(variations.every(v => /^[a-f0-9-]{36}$/i.test(v)));
  const stored = (await state()).workspace.settingsDrafts;
  assert.deepEqual(stored?.ball,otherDrafts?.ball);
  assert.deepEqual(stored?.palette,otherDrafts?.palette);
  assert.equal(stored.shell.composer.description,suggestions[1]);
  assert.equal(stored.shell.fromAi,true);
  assert.equal(await bench.evaluate(() => window.__generatedPrompt.description),
    suggestions[1] + '。偏好：' + await preference.inputValue());
  pass('模拟 AI 请求失败后可重试，采纳的描述与偏好进入整球预览，其他草稿及当前应用的插件不受影响');
  main = await restart();
  await invoke(main,'open_workbench',{section:'settings'});
  bench = await getPage('workbench');
  await enter();
  assert.equal(await selected(),'proposal');
  assert.equal(await description().inputValue(),suggestions[1]);
  await shot(bench,'球体插件-重开后待应用');
  await button('保存并应用').click();
  const second = await wait(async () => {
    const {settings} = (await state()).data;
    return settings.activeBallShell !== firstId && settings.ballShellPlugins?.length === 2 && settings;
  },'新插件已保存并应用');
  assert.equal(second.ballShellPlugins.find(p => p.id === second.activeBallShell).motion.name,generated.name);
  assert.deepEqual(before.activeBallDesign,second.activeBallDesign);
  assert.deepEqual(before.ballDesigns,second.ballDesigns);
  await choice('经典反馈').check();
  await button('应用').click();
  await wait(async () => !(await state()).data.settings.activeBallShell,'恢复经典反馈');
  assert.equal((await state()).data.settings.ballShellPlugins.length,2);
  await choice(generated.name).check();
  await button('移除').click();
  const confirmRemoval = bench.getByRole('dialog',{name:'移除球体插件'});
  await confirmRemoval.getByRole('button',{name:'取消',exact:true}).click();
  assert(await choice(generated.name).isChecked());
  await button('移除').click();
  await confirmRemoval.getByRole('button',{name:'移除插件',exact:true}).click();
  await wait(async()=>await choice(generated.name).count() === 0 && (await state()).data.settings.ballShellPlugins.length===1,'删除个人插件后刷新列表');
  assert(await choice('经典反馈').isChecked());
  pass('删除未应用插件可取消，确认后仍选中正在使用的经典反馈');
  pass('重开后可以继续应用生成草稿，恢复经典反馈时保留插件库及球面和内容搭配');
  await choice('纸面呼吸').check();
  await button('应用').click();
  await wait(async () => (await state()).data.settings.activeBallShell === 'paper-breath','已应用内置作品');
  await button('移除').click();
  await confirmRemoval.getByRole('button',{name:'移除插件',exact:true}).click();
  await wait(async () => await choice('纸面呼吸').count() === 0 && await choice('经典反馈').isChecked(),'移除当前内置作品后恢复经典反馈');
  main = await restart();
  await invoke(main,'open_workbench',{section:'settings'});
  bench = await getPage('workbench');
  await enter();
  assert.equal(await choice('纸面呼吸').count(),0);
  const settings = (await state()).data.settings;
  assert.equal(settings.activeBallShell,undefined);
  assert.deepEqual(settings.hiddenBallShells,['paper-breath']);
  assert.deepEqual(settings.ballShellPlugins,[{id:firstId,motion:imported}]);
  pass('移除内置作品即时回到经典反馈，重开保持隐藏，个人作品完整保留');
  for (const {motion} of [require('../../src/ball-shell-retired.json')[0], presets.find(entry => entry.motion.version === 3)]) {
    const candidate = {...motion,name:'文件往返 v'+motion.version};
    const input = path.join(run,'shell-v'+motion.version+'.json');
    const output = path.join(run,'shell-v'+motion.version+'-export.json');
    fs.writeFileSync(input,JSON.stringify(candidate));
    await pick('导入','导入球体动效',input);
    await wait(async () => await selected() === 'proposal','试播 v'+motion.version);
    await button('保存并应用').click();
    await wait(async () => (await state()).data.settings.ballShellPlugins?.some(entry => entry.motion.name === candidate.name),'安装 v'+motion.version);
    await pick('导出','导出球体动效',output,true);
    await wait(() => fs.existsSync(output),'导出 v'+motion.version);
    assert.deepEqual(JSON.parse(fs.readFileSync(output)),candidate);
  }
  pass('通过 Windows 文件选择器实际导入、试播、安装并完整导出两代图形插件 v2/v3');
  // 仅重开本用例创建的临时资料，重现升级前 activeBallShell 指向旧内置 ID 的状态。
  for (const [id,remove] of [['paper-airmail',false],['clockwork-theatre',true]]) {
    main = await restart(() => {
      const data = path.join(run,'data','edgenote-v3.json');
      const snapshot = JSON.parse(fs.readFileSync(data));
      snapshot.data.settings.activeBallShell = id;
      snapshot.data.settings.ballShellPlugins = snapshot.data.settings.ballShellPlugins.filter(p => p.motion.version <= 2);
      delete snapshot.data.settings.hiddenBallShells;
      fs.writeFileSync(data,JSON.stringify(snapshot));
    });
    await invoke(main,'open_workbench',{section:'settings'});
    bench = await getPage('workbench');
    await enter();
    assert.equal(await selected(),id);
    assert(await button('导出').isEnabled());
    const retired = require('../../src/ball-shell-retired.json');
    for (const old of retired) assert.equal(await choice(old.motion.name).count(),old.id === id ? 1 : 0);
    await region().evaluate(node => node.scrollIntoView({block:'center'}));
    if (!remove) await shot(bench,'升级资料-仍选中旧款','allow');
    if (remove) {
      await button('移除').click();
      await bench.getByRole('dialog',{name:'移除球体插件'}).getByRole('button',{name:'移除插件',exact:true}).click();
    } else {
      await choice('经典反馈').check();
      await button('应用').click();
    }
    await wait(async () => !(await state()).data.settings.activeBallShell && await choice('经典反馈').isChecked(),'停用旧内置作品');
    await wait(async () => (await Promise.all(retired.map(old=>choice(old.motion.name).count()))).every(count=>count===0),
      '设置窗口收到活动项更新后隐藏退出的旧款');
    assert.ok((await state()).data.settings.ballShellPlugins.some(plugin => plugin.id === firstId));
  }
  pass('旧库当前作品可预览、可导出；切换或移除后旧款退出列表，个人作品保留');
  const sampleFile = path.resolve(__dirname,'../../docs/ball-design/examples/shell/一球三态.json');
  const sample = JSON.parse(fs.readFileSync(sampleFile));
  const sampleCopy = path.join(run,'一球三态.json');
  fs.copyFileSync(sampleFile,sampleCopy,fs.constants.COPYFILE_EXCL);
  assert.deepEqual(fs.readFileSync(sampleCopy),fs.readFileSync(sampleFile));
  const existingCount = (await state()).data.settings.ballShellPlugins.length;
  await pick('导入','导入球体动效',sampleCopy);
  await wait(async () => await selected() === 'proposal','试播一球三态');
  assert.deepEqual(await region().getByRole('radiogroup',{name:'球体试播状态'}).getByRole('radio')
    .evaluateAll(options => options.map(option => option.value)),['idle','hover','pressed']);
  await button('保存并应用').click();
  const sampleId = await wait(async () => {
    const data = (await state()).data.settings;
    return data.ballShellPlugins.length === existingCount+1 && data.ballShellPlugins.find(p => p.id === data.activeBallShell && p.motion.name === sample.name)?.id;
  },'三个状态共同安装为一个插件');
  main = await restart();
  await invoke(main,'open_workbench',{section:'settings'});
  bench = await getPage('workbench');
  await enter();
  assert.equal(await selected(),sampleId);
  const afterRestart = (await state()).data.settings;
  assert.equal(afterRestart.ballShellPlugins.length,existingCount+1);
  assert.deepEqual(afterRestart.ballShellPlugins.find(p=>p.id===sampleId).motion,sample);
  const frame = region().locator('.island-preview-ball-frame');
  const surface = frame.locator('.island-ball-surface');
  const observe = () => surface.evaluate(node=>{
    const animation=node.getAnimations().find(a=>a.id==='edgenote-ball-shell');
    return {duration:animation?.effect.getTiming().duration,state:animation?.playState,
      split:node.dataset.shellSplit,layers:node.querySelectorAll('[data-shell-layer]').length,
      scaleY:new DOMMatrix(getComputedStyle(node).transform).m22};
  });
  await frame.scrollIntoViewIfNeeded();
  const box = await frame.boundingBox();
  await bench.mouse.move(box.x-4,box.y-4);
  await wait(async () => (await observe()).layers === sample.states.idle.layers.length,'同一插件在日常播放五层曲面反光');
  await frame.hover();
  await wait(async () => {
    const v=await observe(); return v.duration === sample.states.hover.durationMs && v.split === 'diagonal' && v.state === 'finished' && !v.layers;
  },'同一插件在悬停时分片并持住');
  await bench.mouse.down();
  await wait(async () => {
    const v=await observe(); return v.duration === sample.states.pressed.durationMs && v.scaleY<.99 && !v.split;
  },'同一插件在按下时实际压低');
  await surface.evaluate(node=>{
    const pressed=node.getAnimations().find(a=>a.id==='edgenote-ball-shell');
    node.__sampleRelease=new Promise(resolve=>{
      const end=performance.now()+1300;
      function capture() {
        if (pressed.playbackRate<0 || performance.now()>=end) resolve(pressed.playbackRate);
        else requestAnimationFrame(capture);
      }
      requestAnimationFrame(capture);
    });
  });
  await bench.mouse.up();
  assert((await surface.evaluate(node=>node.__sampleRelease))<0,'松开时原压低轨迹实际回弹');
  await wait(async () => (await observe()).split === 'diagonal','回弹后恢复悬停分片');
  await bench.mouse.move(box.x-4,box.y-4);
  await wait(async () => (await observe()).layers === sample.states.idle.layers.length,'移出后回到日常反光');
  pass('实际导入交付文件「一球三态」并重启，只新增一个插件；日常反光、悬停分片、按下压低和松手回弹按真实鼠标输入依次生效');
};
