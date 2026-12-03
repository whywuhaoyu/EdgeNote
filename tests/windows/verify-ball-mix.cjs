const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// Start isolated-v3.py with --ball-mix to get an empty fixture.
module.exports = async ({main, bench, invoke, state, change, wait, shot, pass, restart, getPage, getPid, probe, windowFor, report, day, run}) => {
  const initial = require('../../docs/ball-design/examples/quiet-jade.json');
  const active = async () => (await state()).data.settings.activeBallDesign?.design;
  const button = (root, name) => root.getByRole('button', { name, exact: true });
  const ball = () => main.getByTestId('floating-island-ball');
  const catalog = () => bench.getByRole('region', { name: '内置动效', exact: true });
  const selectStudio = async () => {
    await bench.getByRole('tab', { name: '外观', exact: true }).click();
    await button(bench.getByRole('group', { name: '外观对象' }), '悬笺球').click();
    await catalog().waitFor();
  };
  async function pickFile(name, title, destination, save = false) {
    const pressed = button(bench, name).click();
    pressed.catch(() => {});
    await wait(() => {
      const result = spawnSync('python', [path.join(__dirname, 'select-owned-file.py'), String(getPid()), title, destination,
        ...(save ? ['--save'] : [])], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      if (result.status === 2) return false;
      assert.equal(result.status, 0, result.stderr || String(result.error));
      return true;
    }, title);
    await pressed;
  }
  const setSettings = async patch => {
    const current=(await state()).data.settings;
    if (Object.entries(patch).some(([key,value])=>current[key]!==value))
      await change(bench,{type:'setSettings',settings:{...current,...patch}});
  };
  await main.emulateMedia({reducedMotion:'no-preference'});
  await setSettings({ dock:'float', reducedMotion:false, islandMotion:'soft', islandContent:'tasks', islandCompactContent:'detail' });
  await selectStudio();
  const faces=()=>bench.getByRole('region',{name:'球面方案',exact:true});
  const host=windowFor('悬笺 · 纸笺中心');
  report.galleryLayouts = [];
  for (const [label,width,height,theme,scale] of [
    ['light',1080,810,'warm',100], ['dark',1080,810,'graphite',100], ['narrow',700,680,'warm',120],
  ]) {
    await setSettings({islandTheme:theme,paperPreset:'rice',uiFontScale:scale});
    probe('resize',host.hwnd,Math.round(width*host.dpi/96),Math.round(height*host.dpi/96));
    await wait(() => bench.evaluate(({width,theme}) => Math.abs(innerWidth-width)<=2 &&
      document.querySelector('.workbench').dataset.theme===theme,{width,theme}),'窗口尺寸及主题 '+label);
    await catalog().getByRole('group',{name:'动效预览背景'}).getByRole('button',{name:label==='dark'?'深色':'浅色',exact:true}).click();
    await bench.locator('.workbench-settings').evaluate(el=>el.scrollTop=0);
    await bench.mouse.move(4,4);
    const layout = await bench.locator('.island-ball-appearance').evaluate(el=>{
      const faces=el.querySelector('.ball-preset-settings'), fx=el.querySelector('.ball-effect-library');
      const gallery=fx.querySelector('.ball-effect-choices'), prev=fx.querySelector('.ball-effect-detail');
      const tiles=[...gallery.children].map(child=>child.getBoundingClientRect());
      return {first:el.firstElementChild===faces,second:faces.nextElementSibling===fx,
        inputs:faces.querySelector('.ball-preset-builtins').querySelectorAll('input[type=radio]').length,
        tiles:tiles.length,rows:new Set(tiles.map(r=>Math.round(r.top))).size,
        previewPosition:prev.getBoundingClientRect().top>=gallery.getBoundingClientRect().bottom-1?'below':'beside',
        hasDots:getComputedStyle(fx.querySelector('.ball-effect-preview')).backgroundImage.includes('radial-gradient'),
        overflow:document.documentElement.scrollWidth>innerWidth+1 || fx.scrollWidth>fx.clientWidth+1,
        scrollbar:gallery.scrollHeight>gallery.clientHeight+1,stage:fx.querySelector('.ball-effect-preview').dataset.backdrop};
    });
    assert(layout.first && layout.second && layout.inputs===6 && layout.tiles===8 && !layout.overflow && !layout.scrollbar && layout.hasDots,JSON.stringify(layout));
    if(label!=='narrow') assert.deepEqual([layout.rows,layout.previewPosition],[4,'beside']);
    report.galleryLayouts.push({label,width,height,...layout});
    await shot(bench,'ball-library-stitch-'+label,'allow');
    if(label==='narrow') {
      await catalog().locator('.ball-effect-detail').scrollIntoViewIfNeeded();
      await shot(bench,'ball-library-stitch-narrow-preview','allow');
    }
  }
  await setSettings({islandTheme:'rice',uiFontScale:100});
  probe('resize',host.hwnd,Math.round(1080*host.dpi/96),Math.round(810*host.dpi/96));
  pass('初始页顶部两个独立卡片、六个形态和球面选项、八个内置动效与点阵试播在宽窄窗可用；已实拍浅色和深色');
  await change(bench, {type:'saveBallDesign', id:'qa-art', design:initial, activate:true});
  await setSettings({ floatingIslandSize:96, floatingBallEmptyMode:'idle' });
  const asOnDisk = await active();
  const receipt = path.join(run,'upgrade-ready.json');
  main = await restart(undefined, { EDGENOTE_UPGRADE_BALL_ORBIT_FOR: initial.name, EDGENOTE_INSTALL_READY_FILE: receipt });
  await wait(()=>fs.existsSync(receipt),'本机升级启动回执');
  assert.equal((await active())?.motionMix?.defaultEffect,'cinnabar-orbit');
  const upgraded = (await state()).data.settings;
  assert.equal(upgraded.floatingIslandSize,96);
  assert.deepEqual(upgraded.ballDesigns[0].design,asOnDisk);
  await invoke(main,'open_workbench',{section:'settings'});
  bench=await getPage('workbench');
  await selectStudio();
  await catalog().locator('[data-preview-effect="cinnabar-orbit"]').waitFor();
  await catalog().getByRole('heading', {name:'朱砂绕珠', exact:true}).waitFor();
  await button(catalog(),'恢复原动效').click();
  await wait(async () => !(await active())?.motionMix, '升级后恢复原动效');
  await button(catalog(), '花瓣飘落').waitFor();
  assert.equal(await catalog().locator('[data-effect-choice]').count(), 8);
  assert.equal(await button(catalog(), '朱砂绕珠').count(), 0);
  assert.equal(await button(catalog(), '我的动效').count(), 0);
  assert.equal(await catalog().getByText('下载更多动效', {exact:true}).count(), 0);
  assert.equal(await faces().getByText('内置形态', {exact:true}).count(),1);
  assert.ok(await faces().evaluate(node => Boolean(node.compareDocumentPosition(document.querySelector('.ball-effect-library')) & Node.DOCUMENT_POSITION_FOLLOWING)));
  pass('球面与动效分区，八款内置直接可见；先前使用的自定义动效仍可试播和恢复');
  const expectUi = async (scope, id) => wait(async () => {
    const mix = (await active())?.motionMix;
    return (scope === 'all' ? mix?.defaultEffect : mix?.states?.[scope]) === id;
  }, '保留状态选择 ' + id);
  await catalog().scrollIntoViewIfNeeded();
  await shot(bench, 'ball-library-builtin-gallery', 'allow');
  const external = path.join(run,'朱砂绕珠.json');
  fs.copyFileSync(path.resolve(__dirname,'../../src/ball-effects/cinnabar-orbit.json'), external);
  async function importEffect(file, name) {
    const previous=await catalog().locator('[data-preview-effect]').getAttribute('data-preview-effect');
    await pickFile('导入动效','导入悬笺球方案', file);
    await wait(async()=>await catalog().locator('[data-preview-effect]').getAttribute('data-preview-effect')!==previous,'新导入的独立预览');

    await catalog().getByRole('heading', {name,exact:true}).waitFor();
    return catalog().locator('[data-preview-effect]').getAttribute('data-preview-effect');
  }
  const radarFile = path.join(run, '雷达扇扫.json');
  const sealFile = path.join(run, '印章落印.json');
  fs.copyFileSync(path.resolve(__dirname, '../../src/ball-effects/radar-sweep.json'), radarFile);
  fs.copyFileSync(path.resolve(__dirname, '../../src/ball-effects/seal-impression.json'), sealFile);
  const cinnabarId = await importEffect(external, '朱砂绕珠');
  assert.deepEqual(await active(), asOnDisk);
  assert.equal(await catalog().locator('[data-effect-choice]').count(),8);
  await button(catalog(), '应用动效').click();
  await expectUi('all', cinnabarId);
  await ball().locator('[data-effect-id="' + cinnabarId + '"]').waitFor();
  await button(catalog(), '恢复原动效').click();
  await wait(async () => !(await active())?.motionMix, '导入应用后恢复原动效');
  pass('导入的外部动效独立试播，显式应用后才影响桌面，且可恢复');

  await button(catalog(), '花瓣飘落').click();
  await button(catalog(), '应用动效').click();
  await expectUi('all','falling-petals');
  await ball().locator('[data-effect-id=falling-petals]').waitFor();
  assert.equal((await state()).data.settings.floatingIslandSize,96);
  assert.deepEqual({...await active(), motionMix:undefined}, {...asOnDisk,version:2,motionMix:undefined});
  const preview = catalog().locator('.ball-effect-preview');
  const savedBeforeBrowse = await active();
  const first = button(catalog(), '花瓣飘落');
  await first.focus();
  await first.press('End');
  assert.equal(await catalog().locator('[data-effect-choice]').last().getAttribute('aria-pressed'),'true');
  await catalog().locator('[data-effect-choice]').last().press('Home');
  assert.equal(await first.getAttribute('aria-pressed'),'true');
  const radarId = await importEffect(radarFile, '雷达扇扫');
  await catalog().getByLabel('试播状态').selectOption('upcoming');
  await preview.locator('.ball-effect-overlay svg[data-ball-scenario=upcoming]').waitFor();
  assert.match(await preview.locator('.island-ball-face').innerText(), /核对评审记录/);
  assert.equal(await catalog().getByLabel('应用范围').inputValue(),'all');
  await button(catalog().getByRole('group',{name:'动效预览背景'}),'浅色').click();
  assert.equal(await preview.getAttribute('data-backdrop'),'light');
  const mainPreview = bench.getByRole('region', {name:'悬笺球预览', exact:true});
  assert.equal(await mainPreview.locator('.appearance-desktop-preview').getAttribute('data-backdrop'),'light');
  assert.deepEqual(await active(), savedBeforeBrowse);
  await catalog().getByLabel('应用范围').selectOption('deadline');
  assert.equal(await catalog().getByLabel('试播状态').inputValue(),'deadline');
  await catalog().getByLabel('试播状态').selectOption('due');
  await button(catalog(),'重播').click();
  assert.equal(await catalog().getByLabel('应用范围').inputValue(),'deadline');
  assert.equal(await catalog().locator('.ball-effect-choices').evaluate(list => list.getAnimations({subtree:true}).length),0);
  pass('键盘首尾选择、背景联动和试播通过，试播下一件与重播到期均保留应用目标');
  await button(catalog(), '应用动效').click();
  await expectUi('deadline',radarId);
  const sealId = await importEffect(sealFile, '印章落印');
  await catalog().getByLabel('应用范围').selectOption('due');
  await button(catalog(), '应用动效').click();
  await expectUi('due',sealId);
  await catalog().locator('.ball-effect-detail').scrollIntoViewIfNeeded();
  await shot(bench,'ball-library-mix','allow');
  let composed = await active();
  assert.equal(composed.motionMix.effects.length,3);
  pass('从插件库整套叠加并独立替换临期与到期，原尺寸、底图和个人方案均保留');
  const deadlineBinding = button(catalog(), '临近截止 · 雷达扇扫');
  assert.equal(await deadlineBinding.count(), 1, '允许从现有搭配直接定位单个状态');
  await deadlineBinding.click();
  const chosenRadar = catalog().getByRole('heading',{name:'雷达扇扫',exact:true});
  await wait(() => chosenRadar.evaluate(node => document.activeElement === node), '跳到绑定的插件并置焦');
  assert.equal(await catalog().getByLabel('试播状态').inputValue(), 'deadline');
  assert.equal(await catalog().getByLabel('应用范围').inputValue(), 'deadline');
  assert.deepEqual(await active(), composed);
  await button(catalog(), '恢复此状态').click();
  await wait(async () => !(await active())?.motionMix?.states?.deadline, '临期恢复继承');
  const reset = await active();
  assert.equal(reset.motionMix.defaultEffect, 'falling-petals');
  assert.deepEqual(reset.motionMix.states, {due:sealId});
  assert.ok(!reset.motionMix.effects.some(effect => effect.id === radarId));
  assert.deepEqual({...reset, motionMix:undefined}, {...composed, motionMix:undefined});
  const restoredRadarId = await importEffect(radarFile, '雷达扇扫');
  await button(catalog(), '应用动效').click();
  await expectUi('deadline', restoredRadarId);
  composed = await active();
  pass('从当前搭配定位状态，单独恢复临期会回到默认花瓣，同时保留到期印章和原球面');

  const due = new Date(Date.now() + 120000);
  due.setSeconds(0,0);
  await main.evaluate(target => {
    window.qaClock = Date.now;
    const offset = target - Date.now();
    Date.now = () => window.qaClock() + offset;
  }, due.getTime()-4800);
  try {
    await change(main,{type:'saveEntry',id:'qa-clock',expectedRevision:null,kind:'task',
      categoryId:(await state()).data.defaultCategories.task,text:'整理本周工作',
      schedule:{date:day(),time:due.toTimeString().slice(0,5),repeat:'none',remind:false}});
    for (const [scene,id] of [['deadline',restoredRadarId],['due',sealId],['overdue','falling-petals']])
      await ball().locator(`[data-effect-id="${id}"] [data-ball-scenario="${scene}"]`).waitFor({timeout:12000});
  } finally {
    await main.evaluate(() => {Date.now=window.qaClock; delete window.qaClock;});
  }
  pass('桌面实球临期播放雷达、到期切换印章、逾期回到默认花瓣');
  await change(main,{type:'setTrashed',id:'qa-clock',trashed:true});
  await setSettings({reducedMotion:true});
  await wait(async()=> await ball().locator('.ball-effect-overlay').evaluate(n=>!n.getAnimations({subtree:true}).length),'应用减少动效');
  await setSettings({reducedMotion:false});
  await wait(async()=> await ball().locator('.ball-effect-overlay').evaluate(n=>n.getAnimations({subtree:true}).length>0),'恢复动效');
  pass('关闭和恢复动画作用于混搭的桌面实球');
  const file = path.join(run,'已导出的搭配.json');
  await pickFile('导出当前搭配','导出悬笺球方案', file, true);
  await catalog().getByRole('status').filter({hasText:'当前搭配已导出'}).waitFor();
  const portable = JSON.parse(fs.readFileSync(file,'utf8'));
  assert.deepEqual(portable.motionMix,composed.motionMix);
  assert.deepEqual(portable.layers,composed.layers);
  assert.equal(portable.base.size,96);
  await button(catalog(),'另存为个人方案').click();
  await catalog().getByLabel('搭配名称').fill('保存搭配回归');
  await button(catalog(),'保存副本').click();
  await wait(async()=>(await state()).data.settings.ballDesigns.some(item=>item.design.name==='保存搭配回归'),'保存混搭副本');
  assert.deepEqual(await active(),composed);
  main=await restart();
  assert.deepEqual(await active(),composed);
  await invoke(main,'open_workbench',{section:'settings'});
  bench=await getPage('workbench');
  await selectStudio();
  await button(catalog(),'恢复原动效').click();
  await wait(async()=>!(await active())?.motionMix,'恢复原动效');
  assert.deepEqual(await active(),asOnDisk);
  assert.equal((await state()).data.settings.floatingIslandSize,96);
  await bench.locator('details.ball-preset-custom > summary').click();
  await pickFile('导入 JSON','导入悬笺球方案',file);
  await button(bench,'仅应用').click();
  await wait(async()=>(await active())?.motionMix?.effects.length===3,'导入后应用');
  assert.deepEqual(await active(),portable);
  assert.equal((await state()).data.settings.floatingIslandSize,96);
  pass('Windows 文件选择器导出及导入完整搭配并保留实际尺寸，重启与一键恢复原动效通过');
  const selfPainted = path.join(run,'自绘球面的动效.json');
  fs.copyFileSync(path.resolve(__dirname,'../../docs/ball-design/examples/dusk-orbit.json'),selfPainted);
  await pickFile('导入动效','导入悬笺球方案',selfPainted);
  await catalog().getByRole('heading',{name:'暮色环线',exact:true}).waitFor();
  await button(catalog(),'应用动效').click();
  await wait(async()=> (await active()).motionMix.effects.some(e=>e.design.name==='暮色环线'),'外部动效叠在原底图上');
  const art = ball().locator('.ball-effect-overlay');
  assert(await art.locator('[data-layer-id]').count()>0);
  assert.equal(await art.locator('[data-layer-id=silhouette]').count(),0);
  pass('外部自绘球面只取装饰，保留当前球面的底盘与配色');
  await catalog().getByLabel('应用范围').selectOption('focus');
  await button(catalog(),'磷光示波').click();
  await button(catalog(),'应用动效').click();
  await expectUi('focus','phosphor-scope');
  const beforeShape = (await active()).motionMix;
  await faces().getByText('短胶囊',{exact:true}).click();
  await wait(async () => (await state()).data.settings.floatingIslandShape === 'capsule','只切换内置形态');
  await faces().getByText('微光',{exact:true}).click();
  await wait(async () => (await state()).data.settings.floatingIslandStyle === 'glow','只切换内置球面');
  assert.deepEqual((await active()).motionMix,beforeShape);
  assert.equal(await faces().getByRole('radio',{name:'短胶囊',exact:true}).isChecked(),true);
  assert.equal(await faces().getByRole('radio',{name:'微光',exact:true}).isChecked(),true);
  assert.equal((await state()).data.settings.ballDesigns.length,2);
  pass('切换内置形态与球面后保留分状态动效并回显当前选项，内置动效不占个人球面库名额');
  const layer = id => ({id, geometry:{kind:'ellipse',cx:50,cy:50,rx:35,ry:35}, stroke:{color:'#35766B',width:2}});
  const oldScene = {content:'icon',icon:'spark',layerIds:['ordinary']};
  const old = {format:'edgenote.ball-design',version:1,name:'只有常驻状态的球面',
    layers:[layer('ordinary'),layer('unused')],states:{idle:oldScene,empty:oldScene}};
  const orbit = require('../../src/ball-effects/cinnabar-orbit.json');
  await change(bench,{type:'applyBallDesign',design:{...old,motionMix:{
    effects:[{id:'orbit',design:orbit}],defaultEffect:'orbit'}}});
  await ball().hover();
  await ball().locator('.ball-effect-overlay svg[data-ball-scenario=hover]').waitFor();
  const baseGraphic = ball().locator('.ball-design-backdrop svg');
  assert(['idle','empty'].includes(await baseGraphic.getAttribute('data-ball-scenario')));
  assert.equal(await baseGraphic.locator('[data-layer-id=unused]').count(),0);
  assert.equal(await ball().locator('.island-ball-face').getAttribute('data-ball-icon'),'spark');
  pass('旧方案缺少悬停时保留原图标、读数和可见图层，叠加插件独立播放悬停反馈');

  const petalsId = 'falling-petals';
  const oldPetals = require('../../src-tauri/src/ball_effects_0_4_22/falling-petals.json');
  const newPetals = require('../../src/ball-effects/falling-petals.json');
  const mix = { defaultEffect: petalsId, effects: [{ id: petalsId, design: oldPetals }] };
  await change(bench, { type: 'applyBallDesign', design: { ...initial, motionMix: mix } });
  const beforeRefresh = await active();
  const ready = path.join(run, 'petals-refresh-ready.json');
  main = await restart(undefined, { EDGENOTE_REFRESH_BUILTIN_BALL_EFFECTS: '0.4.22', EDGENOTE_INSTALL_READY_FILE: ready });
  await wait(() => fs.existsSync(ready), '刷新内置花瓣后的启动回执');
  assert.deepEqual(await active(), { ...beforeRefresh, version: 2, motionMix: {
    defaultEffect: petalsId, effects: [{ id: petalsId, design: newPetals }],
  } });
  await invoke(main, 'open_workbench', { section: 'settings' });
  bench = await getPage('workbench');
  await selectStudio();
  await catalog().locator('[data-preview-effect="falling-petals"]').waitFor();
  assert.equal(await button(catalog(), '花瓣飘落').getAttribute('aria-pressed'), 'true');
  pass('真实重启时精确更新旧花瓣，打开内置动效直接预览桌面正在用的花瓣');
};
