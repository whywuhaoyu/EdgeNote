const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// Start isolated-v3.py with --ball-mix to get an empty fixture.
module.exports = async ({main, bench, invoke, state, change, wait, shot, pass, restart, getPage, getPid, day, run}) => {
  const initial = require('../../docs/ball-design/examples/quiet-jade.json');
  const active = async () => (await state()).data.settings.activeBallDesign?.design;
  const button = (root, name) => root.getByRole('button', { name, exact: true });
  const ball = () => main.getByTestId('floating-island-ball');
  const catalog = () => bench.getByRole('region', { name: '动态插件', exact: true });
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
  const setSettings = async patch => change(bench, { type: 'setSettings', settings: { ...(await state()).data.settings, ...patch } });
  await main.emulateMedia({reducedMotion:'no-preference'});
  await setSettings({ dock:'float', reducedMotion:false, islandMotion:'soft', islandContent:'tasks', islandCompactContent:'detail' });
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
  await button(catalog(),'恢复原动效').click();
  await wait(async()=>!(await active())?.motionMix,'升级后恢复原动效');
  pass('安装时仅为活动副本启用朱砂绕珠，保留原始方案和手调尺寸，支持还原');
  const expectUi = async (scope, id) => wait(async () => {
    const mix = (await active())?.motionMix;
    return (scope === 'all' ? mix?.defaultEffect : mix?.states?.[scope]) === id;
  }, '保留状态选择 ' + id);
  await button(catalog(), '朱砂绕珠').click();
  await button(catalog(), '只用动效').click();
  await expectUi('all','cinnabar-orbit');
  await ball().locator('[data-effect-id=cinnabar-orbit]').waitFor();
  assert.equal((await state()).data.settings.floatingIslandSize,96);
  assert.deepEqual({...await active(), motionMix:undefined}, {...asOnDisk,motionMix:undefined});
  const search = catalog().getByRole('searchbox', { name:'搜索动效' });
  const preview = catalog().locator('.ball-effect-preview');
  const savedBeforeBrowse = await active();
  await search.fill('不存在的插件');
  await catalog().getByText('找不到匹配的动效').waitFor();
  assert.equal(await button(catalog(), '只用动效').count(), 0);
  await search.press('Escape');
  assert.equal(await search.inputValue(), '');
  await button(catalog(), '朱砂绕珠').focus();
  await button(catalog(), '朱砂绕珠').press('End');
  assert.equal(await button(catalog(), '珠链接力').getAttribute('aria-pressed'),'true');
  await search.fill('雷达');
  await button(catalog(), '雷达扇扫').click();
  assert.equal(await catalog().locator('[data-effect-choice]').count(),1);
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
  pass('跨类检索、无结果、键盘选择、背景联动和试播通过，试播下一件与重播到期均保留应用目标');
  await button(catalog(), '只用动效').click();
  await expectUi('deadline','radar-sweep');
  await button(catalog(), '纸墨').click();
  await button(catalog(), '印章落印').click();
  await catalog().getByLabel('应用范围').selectOption('due');
  await button(catalog(), '只用动效').click();
  await expectUi('due','seal-impression');
  await catalog().locator('.ball-effect-detail').scrollIntoViewIfNeeded();
  await shot(bench,'ball-library-mix','allow');
  let composed = await active();
  assert.equal(composed.motionMix.effects.length,3);
  pass('从插件库整套叠加并独立替换临期与到期，原尺寸、底图和个人方案均保留');
  const deadlineBinding = button(catalog(), '临近截止 · 雷达扇扫');
  assert.equal(await deadlineBinding.count(), 1, '允许从现有搭配直接定位单个状态');
  await search.fill('找不到的动效');
  await deadlineBinding.click();
  const chosenRadar = button(catalog(), '雷达扇扫');
  await wait(() => chosenRadar.evaluate(node => document.activeElement === node), '跳到绑定的插件并置焦');
  assert.equal(await search.inputValue(), '');
  assert.equal(await catalog().getByLabel('试播状态').inputValue(), 'deadline');
  assert.equal(await catalog().getByLabel('应用范围').inputValue(), 'deadline');
  assert.deepEqual(await active(), composed);
  await button(catalog(), '恢复此状态').click();
  await wait(async () => !(await active())?.motionMix?.states?.deadline, '临期恢复继承');
  const reset = await active();
  assert.equal(reset.motionMix.defaultEffect, 'cinnabar-orbit');
  assert.deepEqual(reset.motionMix.states, {due:'seal-impression'});
  assert.ok(!reset.motionMix.effects.some(effect => effect.id === 'radar-sweep'));
  assert.deepEqual({...reset, motionMix:undefined}, {...composed, motionMix:undefined});
  await button(catalog(), '只用动效').click();
  await expectUi('deadline', 'radar-sweep');
  composed = await active();
  pass('从当前搭配定位状态，单独恢复临期会回到默认绕珠，同时保留到期印章和原球面');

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
    for (const [scene,id] of [['deadline','radar-sweep'],['due','seal-impression'],['overdue','cinnabar-orbit']])
      await ball().locator('[data-effect-id='+id+'] [data-ball-scenario='+scene+']').waitFor({timeout:12000});
  } finally {
    await main.evaluate(() => {Date.now=window.qaClock; delete window.qaClock;});
  }
  pass('桌面实球临期播放雷达、到期切换印章、逾期回到整套默认动效');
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
  await button(catalog(),'暮色环线').waitFor();
  await button(catalog(),'只用动效').click();
  await wait(async()=> (await active()).motionMix.effects.some(e=>e.design.name==='暮色环线'),'外部动效叠在原底图上');
  const art = ball().locator('.ball-effect-overlay');
  assert(await art.locator('[data-layer-id]').count()>0);
  assert.equal(await art.locator('[data-layer-id=silhouette]').count(),0);
  pass('外部自绘球面只取装饰，保留当前球面的底盘与配色');
  await button(catalog(),'机械').click();
  await button(catalog(),'沙漏落砂').click();
  await button(catalog(),'应用整套').click();
  await wait(async()=>(await active())?.name==='沙漏落砂','应用整套');
  assert.equal((await state()).data.settings.ballDesigns.length,2);
  pass('应用整套沙漏与原动效独立，内置插件不占个人库名额');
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
  assert.deepEqual(await active(), { ...beforeRefresh, motionMix: {
    defaultEffect: petalsId, effects: [{ id: petalsId, design: newPetals }],
  } });
  await invoke(main, 'open_workbench', { section: 'settings' });
  bench = await getPage('workbench');
  await selectStudio();
  await catalog().locator('[data-preview-effect="falling-petals"]').waitFor();
  assert.equal(await button(catalog(), '微景').getAttribute('aria-pressed'), 'true');
  pass('真实重启时精确更新旧花瓣，打开动态插件直接预览桌面正在用的花瓣');
};
