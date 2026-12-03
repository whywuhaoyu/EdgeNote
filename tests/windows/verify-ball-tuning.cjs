const assert = require('node:assert/strict');

module.exports = async function verifyBallTuning({main, bench, invoke, state, change, wait, shot, pass, restart, getPage, report}) {
  report.scope = 'windows-ball-effect-tuning';
  const region = () => bench.getByRole('region', {name:'球内动效', exact:true});
  const mode = name => region().getByRole('button', {name, exact:true});
  const choose = id => region().locator('[data-effect-choice="' + id + '"]').click();
  const saved = async () => (await state()).data.settings.activeBallDesign?.design?.motionMix;
  async function open() {
    await invoke(main, 'open_workbench', {section:'settings'});
    bench = await getPage('workbench');
    await bench.getByRole('tab', {name:'外观', exact:true}).click();
    await bench.getByRole('group', {name:'外观对象'}).getByRole('button', {name:'悬笺球', exact:true}).click();
    await region().waitFor();
  }
  async function updateSettings(patch) {
    const current = (await state()).data.settings;
    await change(bench, {type:'setSettings', settings:{...current, ...patch}});
  }
  const preview = () => region().locator('.ball-effect-preview .ball-effect-overlay svg').first();
  const live = () => main.getByTestId('floating-island-ball').locator('.ball-effect-overlay svg').first();
  const counts = locator => locator.evaluate(svg => ({
    count:Number(svg.dataset.ballMotifCount), size:Number(svg.dataset.ballMotifSize), speed:Number(svg.dataset.ballMotifSpeed),
    actual:svg.querySelectorAll('g[data-ball-motif]').length,
  }));
  const geometry = locator => locator.locator('[data-ball-motif]').first().evaluate(node => ({
    scale: Array.from(node.querySelector('[data-motif-scale]').transform.baseVal).find(transform => transform.type === 3)?.matrix.a,
    cycle: node.getAnimations({subtree:true})[0]?.effect.getTiming().duration,
  }));
  await open();
  await bench.emulateMedia({reducedMotion:'no-preference',forcedColors:'none'});
  await updateSettings({dock:'float', floatingIslandSize:48, reducedMotion:false});
  await choose('celadon-koi');
  assert.equal(await mode('随球径').getAttribute('aria-pressed'), 'true');
  const small = await wait(async () => { const result = await counts(preview()); return result.actual > 0 && result; }, '小球鱼群已就绪');
  await updateSettings({floatingIslandSize:96});
  const large = await wait(async () => {
    const current = await counts(preview());
    return current.count !== small.count && current;
  }, '实际球径改变时自动调整鱼群');
  assert.equal(small.count, small.actual);
  assert.equal(large.count, large.actual);
  const autoGeometry = await geometry(preview());
  pass('48 和 96 像素的预览随球径改变实际鱼群数量');

  await mode('手动').click();
  await region().getByRole('group',{name:'动效预览背景'}).getByRole('button',{name:'浅色'}).click();
  for (const [label, fraction] of [['数量',.45],['大小',.58],['速度',.4]]) {
    const slider = region().getByRole('slider',{name:label,exact:true});
    const box = await slider.boundingBox();
    await slider.click({position:{x:box.width * fraction, y:box.height / 2}});
  }
  await mode('手动').focus();
  await shot(bench,'球内图案-鱼群试播','allow');
  for (const label of ['数量','大小','速度']) {
    const slider = region().getByRole('slider', {name:label, exact:true});
    await slider.focus();
    await slider.press('End');
  }
  const manual = {count:12, size:180, speed:200};
  assert.deepEqual(await counts(preview()), {...manual,actual:12});
  const manualGeometry = await geometry(preview());
  assert(Math.abs(manualGeometry.scale - 1.8) < .001, '鱼的几何图形已放大');
  assert(Math.abs(manualGeometry.cycle * manual.speed - autoGeometry.cycle * large.speed) < 2, '实际关键帧时长随速度反比改变');
  assert.equal((await saved())?.tuning?.['celadon-koi'], undefined);
  await shot(bench,'球内图案-手动试播','allow');
  await mode('应用动效').click();
  await wait(async () => (await saved())?.tuning?.['celadon-koi']?.count === 12, '写入手动调节');
  await wait(async () => (await counts(live())).actual === 12, '实际桌面球同步');
  assert.deepEqual(await counts(live()), {...manual,actual:12});
  pass('手动数量、大小和速度先在预览生效，点应用后三项同步到桌面球');

  await choose('falling-petals');
  await mode('应用动效').click();
  await wait(async () => (await saved())?.defaultEffect === 'falling-petals', '切换到花瓣');
  main = await restart();
  await open();
  await choose('celadon-koi');
  assert.deepEqual(await counts(preview()), {...manual,actual:12});
  assert.deepEqual((await saved()).tuning['celadon-koi'], manual);
  await mode('随球径').click();
  await mode('应用动效').click();
  await wait(async () => (await saved())?.defaultEffect === 'celadon-koi' && !(await saved()).tuning?.['celadon-koi'], '恢复随球径');
  await wait(async () => (await counts(live())).actual === large.count, '桌面恢复自动数量');
  assert.deepEqual(await counts(live()), large);
  pass('换款及重启后保留每款设置，可以恢复随球径');
};
