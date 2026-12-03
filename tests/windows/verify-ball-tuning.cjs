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
  async function dragFromCurrent(slider) {
    await slider.scrollIntoViewIfNeeded();
    const rect = await slider.boundingBox();
    const ratio = await slider.evaluate(input => (input.valueAsNumber - Number(input.min)) / (Number(input.max) - Number(input.min)));
    const y = rect.y + rect.height / 2, grip = 7;
    await bench.mouse.move(rect.x + grip + (rect.width - grip * 2) * ratio, y);
    await bench.mouse.down();
    await bench.mouse.move(rect.x + rect.width - 1, y, {steps:12});
    await bench.mouse.up();
  }
  await open();
  await bench.emulateMedia({reducedMotion:'no-preference',forcedColors:'none'});
  await updateSettings({dock:'float', floatingIslandSize:88, reducedMotion:false});
  await choose('falling-petals');
  await mode('应用动效').click();
  await wait(async () => (await saved())?.defaultEffect === 'falling-petals', '实球使用自动花瓣');
  const automatic = await counts(live());
  for (const [key,label,maximum] of [['count','数量',12],['size','大小',180],['speed','速度',200]]) {
    assert.equal(await mode('随球径').getAttribute('aria-pressed'),'true');
    const slider = region().getByRole('slider',{name:label,exact:true});
    assert(await slider.isEnabled());
    await dragFromCurrent(slider);
    assert.equal(await mode('手动').getAttribute('aria-pressed'),'true');
    const expected = {...automatic, [key]:maximum};
    expected.actual = expected.count;
    assert.deepEqual(await counts(preview()),expected);
    await region().getByText('待应用',{exact:true}).waitFor();
    assert.deepEqual(await counts(live()),automatic);
    await mode('随球径').click();
    assert.deepEqual(await counts(preview()),automatic);
  }
  const size = region().getByRole('slider',{name:'大小',exact:true});
  await size.focus();
  await size.press('ArrowRight');
  assert.equal(await size.inputValue(),String(automatic.size+1));
  assert.equal(await mode('手动').getAttribute('aria-pressed'),'true');
  await mode('应用动效').click();
  await wait(async () => (await counts(live())).size === automatic.size+1, '当前花瓣的调整已应用到桌面球');
  await mode('随球径').click();
  await mode('应用动效').click();
  await wait(async () => (await counts(live())).size === automatic.size && !(await saved()).tuning?.['falling-petals'], '花瓣恢复自动');
  pass('自动花瓣的三条滑杆可直接从把手拖到末端，首次按方向键也切手动，试播后可一次应用或恢复随球径');
  await updateSettings({floatingIslandSize:48});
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
