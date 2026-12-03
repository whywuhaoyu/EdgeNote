const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

module.exports = async ({main, bench, invoke, state, wait, shot, pass, restart, getPage, getPid, probe, report, run}) => {
  report.scope = 'windows-ball-shell-plugins';
  const region = () => bench.getByRole('region', {name:'球体动效',exact:true});
  const button = name => region().getByRole('button', {name,exact:true});
  const select = () => region().getByRole('combobox', {name:'选择球体动效'});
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
  const imported = { format:'edgenote.ball-shell-motion', version:1, name:'文件短弹',
    states:{pressed:{durationMs:180,frames:[{at:0},{at:1,scale:0.91}]}} };
  const generated = { ...imported,name:'模型轻抬',states:{hover:{durationMs:420,frames:[{at:0},{at:1,lift:-2}]}} };
  const file = path.join(run,'shell-import.json');
  fs.writeFileSync(file,JSON.stringify(imported));
  const before = (await state()).data.settings;
  await assert.rejects(() => invoke(bench,'generate_ball_shell',{
    request:{provider:'deepseek',model:'deepseek-flash',description:'   '}
  }), /设计描述/);
  await pick('导入','导入球体动效','--cancel');
  assert.equal(await select().inputValue(),'');
  const wrong = path.join(run,'content.json');
  fs.writeFileSync(wrong,JSON.stringify({format:'edgenote.ball-design',version:1,name:'纸面',layers:[]}));
  await pick('导入','导入球体动效',wrong);
  await region().getByRole('alert').filter({hasText:'球体动效插件 JSON'}).waitFor();
  assert.deepEqual((await state()).data.settings,before);
  await pick('导入','导入球体动效',file);
  await wait(async () => await select().inputValue() === 'proposal','导入只试播');
  assert.equal((await state()).data.settings.activeBallShell,undefined);
  await button('保存并应用').click();
  const firstId = await wait(async () => (await state()).data.settings.activeBallShell,'球体插件已写入');
  assert.deepEqual((await state()).data.settings.ballShellPlugins,[{id:firstId,motion:imported}]);
  await wait(async () => await select().inputValue() === firstId && await button('导出').isEnabled(), '球体插件已选中并可导出');
  await shot(bench,'球体插件-已应用');
  const exported = path.join(run,'shell-export.json');
  await pick('导出','导出球体动效',exported,true);
  await wait(() => fs.existsSync(exported),'导出文件完整落盘');
  assert.deepEqual(JSON.parse(fs.readFileSync(exported)),imported);
  pass('原生文件选择器取消、错类型、有效试播、保存并应用及导出往返通过');

  // 只替换模型服务状态和模型回包；候选预览、草稿、写盘、重开均使用真实 IPC。
  await bench.addInitScript(candidate => {
    localStorage.setItem('edgenote-ai-connection',JSON.stringify({provider:'deepseek',models:{deepseek:'deepseek-flash'}}));
    const fetch = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const url = new URL(input instanceof Request ? input.url : input,location.href);
      if (url.origin !== 'http://ipc.localhost') return fetch(input,options);
      const reply = (payload,kind) => new Response(JSON.stringify(payload),{headers:{'Content-Type':'application/json','Tauri-Response':kind}});
      if (url.pathname === '/get_ai_providers') return reply([{id:'deepseek',label:'验收模型',
        models:[{id:'deepseek-flash',label:'验收模型'}],credentialSaved:true}],'ok');
      if (url.pathname !== '/generate_ball_shell') return fetch(input,options);
      window.__shellRequests = (window.__shellRequests ?? 0) + 1;
      return window.__shellRequests === 1 ? reply('模型服务暂时不可用。','error') : reply(candidate,'ok');
    };
  },generated);
  await bench.reload();
  await bench.locator('.workbench').waitFor();
  await invoke(main,'open_workbench',{section:'settings'});
  await enter();
  assert.equal(await select().inputValue(),firstId);
  await button('AI 生成').click();
  await region().getByRole('textbox',{name:'球体动效描述'}).fill('移入时整个球缓缓向上。');
  await button('生成预览').click();
  await region().getByRole('alert').filter({hasText:'模型服务暂时不可用'}).waitFor();
  assert.equal((await state()).data.settings.activeBallShell,firstId);
  await button('生成预览').click();
  await wait(async () => (await state()).workspace.settingsDrafts?.shell?.candidate?.name === generated.name,'候选草稿落盘');
  assert.equal((await state()).data.settings.activeBallShell,firstId);
  pass('模拟 AI 请求失败后可重试，模型回包仅展示预览，当前方案仍在使用');
  main = await restart();
  await invoke(main,'open_workbench',{section:'settings'});
  bench = await getPage('workbench');
  await enter();
  assert.equal(await select().inputValue(),'proposal');
  await shot(bench,'球体插件-重开后待应用');
  await button('保存并应用').click();
  const second = await wait(async () => {
    const {settings} = (await state()).data;
    return settings.activeBallShell !== firstId && settings.ballShellPlugins?.length === 2 && settings;
  },'新插件已保存并应用');
  assert.equal(second.ballShellPlugins.find(p => p.id === second.activeBallShell).motion.name,generated.name);
  assert.deepEqual(before.activeBallDesign,second.activeBallDesign);
  assert.deepEqual(before.ballDesigns,second.ballDesigns);
  await select().selectOption('');
  await button('应用').click();
  await wait(async () => !(await state()).data.settings.activeBallShell,'恢复经典反馈');
  assert.equal((await state()).data.settings.ballShellPlugins.length,2);
  pass('重开后可以继续应用生成草稿，恢复经典反馈时保留插件库及球面和内容搭配');
};
