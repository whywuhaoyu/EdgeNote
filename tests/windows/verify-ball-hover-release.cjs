const assert = require('node:assert/strict');

module.exports = async function verifyHoverRelease({ main, bench, state, change, wait, pass, report }) {
  const ball = main.getByTestId('floating-island-ball');
  const settings = (await state()).data.settings;
  await change(bench,{type:'setSettings',settings:{...settings,dock:'float',floatingIslandDisplay:'count',
    floatingIslandAutoShape:false,floatingIslandShape:'circle',floatingIslandSize:96,islandMotion:'soft',reducedMotion:false}});
  await main.emulateMedia({reducedMotion:'no-preference',forcedColors:'none'});
  await bench.emulateMedia({reducedMotion:'no-preference',forcedColors:'none'});
  await bench.getByRole('tab',{name:'外观',exact:true}).click();
  await bench.getByRole('group',{name:'外观对象'}).getByRole('button',{name:'悬笺球',exact:true}).click();
  const shell = bench.getByRole('region',{name:'球体动效',exact:true});
  const preview = shell.locator('.island-preview-ball-frame');
  report.hoverRelease = [];
  const inspect = (surface, action) => surface.evaluate((node, action) => {
    const tracks = node.getAnimations().filter(a => a.id === 'edgenote-ball-shell');
    const a = tracks[0];
    if (!a) return {count:0};
    if (action === 'hold') node.__qaHover = a;
    const frame = node.closest('.island-ball-frame');
    const ornaments = [...frame.querySelectorAll('[data-shell-ornament]')].flatMap(item =>
      item.getAnimations().map(anim => ({kind:item.dataset.shellOrnament, rate:anim.playbackRate,time:Number(anim.currentTime)})));
    return {count:tracks.length, same:a === node.__qaHover, duration:a.effect.getTiming().duration,
      rate:a.playbackRate, time:Number(a.currentTime), state:a.playState, ornaments,
      keyframes:a.effect.getKeyframes().map(frame => ({transform:frame.transform, easing:frame.easing}))};
  }, action);
  for (const version of [1,2]) {
    const frames = version === 1
      ? [{at:0},{at:.45,turn:-3,lift:-2},{at:1,lift:-4}]
      : [{at:0,easing:'ease-in'},{at:.45,shift:4,lift:-1,turn:4,scale:.95,scaleX:1.06,scaleY:.90,easing:'ease-out'},
        {at:1,shift:2,lift:-4,scaleX:1.04,scaleY:.90}];
    const hover = {durationMs:1500,frames};
    if (version === 2) hover.ornaments = [{kind:'plane',size:12,color:'#7997BA',
      frames:[{at:0,angle:0},{at:.5,angle:-60},{at:1,angle:-120}]}];
    const motion = {format:'edgenote.ball-shell-motion',version,name:'悬停回落 v'+version,states:{hover}};
    const id = 'user-qa-hover-v'+version;
    await change(bench,{type:'applyBallShell',id,motion});
    await shell.locator('input[value="'+id+'"]').check();
    for (const [name,page,target] of [['桌面',main,ball],['设置',bench,preview]]) {
      const capsule = version === 2 && name === '设置';
      if (capsule) await change(bench,{type:'setSettings',settings:{...(await state()).data.settings,floatingIslandShape:'capsule'}});
      const surface = target.locator('.island-ball-surface');
      const leave = async () => {
        if (name === '桌面') await page.mouse.move(-8,-8);
        else { const box = await target.boundingBox(); await page.mouse.move(box.x-4,box.y-4); }
      };
      await target.scrollIntoViewIfNeeded();
      await leave();
      await target.hover();
      await wait(async () => (await inspect(surface)).duration === 1500, name+'悬停启动');
      const hitBox = await target.boundingBox();
      await wait(async () => (await inspect(surface)).state === 'finished', name+'自然到达悬停末帧');
      const held = await inspect(surface,'hold');
      assert.equal(held.state,'finished');
      assert.deepEqual(await target.boundingBox(),hitBox, '末帧同一命中区域');
      assert.deepEqual(held.keyframes.map(f => f.easing),version === 1 ? ['linear','linear','linear'] : ['ease-in','ease-out','linear']);
      if (version === 2) {
        assert(held.keyframes[1].transform.includes(capsule ? 'translate(2%, -1%)' : 'translate(4%, -1%)'),
          '横移按短边球径计算');
        assert.match(held.keyframes[1].transform,/scale\([^,]+, [^)]+\)/);
        assert.deepEqual(held.ornaments,[{kind:'plane',rate:1,time:1500}]);
      }
      await leave();
      const returning = await wait(async () => {
        const a = await inspect(surface);
        return a.same && a.rate === -1 && a.time > 0 && a.time < 1500 && a;
      }, name+'沿同一动画倒放');
      assert.equal(returning.count,1);
      if (version === 2) {
        assert.equal(returning.ornaments[0].rate,-1);
        assert(Math.abs(returning.ornaments[0].time-returning.time)<35,'外物与球面沿同一时间点倒放');
      }
      await target.hover();
      const reentered = await inspect(surface);
      assert.equal(reentered.same,true, name+'中途移回沿原轨迹继续');
      assert.equal(reentered.rate,1);
      assert.equal(reentered.count,1);
      assert.ok(reentered.time > 0);
      await leave();
      await wait(async () => (await inspect(surface)).count === 0, name+'回落完成后静止');
      assert.equal(await target.locator('[data-shell-ornament]').count(),0);
      report.hoverRelease.push({name,version,held,returnTime:returning.time,reenterTime:reentered.time});
      if (name === '设置') {
        await shell.getByRole('button',{name:'重播',exact:true}).click();
        await wait(async () => (await inspect(surface)).duration === 1500, '鼠标在外时重播选定的悬停轨迹');
      }
    }
  }
  pass('桌面与设置实窗的 v1 和 v2 悬停均持住末帧、原路回落、中途重入保持同一轨迹；v2 横移、非均匀缩放与分段缓动实际进入播放器');
  const ambient = require('../../src/ball-shell-presets.json').find(p =>
    p.motion.version === 2 && !p.motion.states.hover && p.motion.states.idle?.ornaments?.length);
  await change(bench,{type:'applyBallShell',id:ambient.id});
  await shell.locator('input[value="'+ambient.id+'"]').check();
  for (const [page,target] of [[main,ball],[bench,preview]]) {
    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();
    await page.mouse.move(box.x-4,box.y-4);
    const surface = target.locator('.island-ball-surface');
    await wait(async () => (await inspect(surface)).duration === ambient.motion.states.idle.durationMs,'待机已开始');
    const before = await inspect(surface,'hold');
    await target.hover();
    assert.equal(await target.locator('.island-ball-face').getAttribute('data-interaction'),'hover');
    await wait(async () => {
      const a = await inspect(surface);
      return a.same && a.state === 'running' && a.time > before.time && a.ornaments.length === before.ornaments.length;
    },'未定义悬停时原待机时间线持续推进');
    await page.mouse.move(box.x-4,box.y-4);
    assert.equal((await inspect(surface)).same,true);
  }
  pass('没有专属悬停动作的 v2 球体在桌面和预览均连续运行；鼠标经过时保留原待机时间线与外物');
};
