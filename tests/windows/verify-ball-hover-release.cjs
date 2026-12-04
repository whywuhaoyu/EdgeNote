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
    const layers = [...frame.querySelectorAll('[data-shell-layer]')].flatMap(layer => layer.getAnimations().map(anim => {
      if (action === 'hold') layer.__qaHeld = anim;
      return {kind:layer.dataset.shellLayer, same:layer.__qaHeld === anim, rate:anim.playbackRate,
        time:Number(anim.currentTime), opacity:Number(getComputedStyle(layer).opacity)};
    }));
    const pieces = [...node.querySelectorAll(':scope > [data-shell-piece]')].flatMap(piece => piece.getAnimations().map(anim => {
      if (action === 'hold') piece.__qaHeld = anim;
      const transform = new DOMMatrix(getComputedStyle(piece).transform);
      return {same:anim === piece.__qaHeld,rate:anim.playbackRate,time:Number(anim.currentTime),
        side:Number(piece.dataset.shellPiece),x:transform.m41,y:transform.m42,cut:getComputedStyle(piece).clipPath};
    }));
    return {count:tracks.length, same:a === node.__qaHover, duration:a.effect.getTiming().duration,
      rate:a.playbackRate, time:Number(a.currentTime), state:a.playState, ornaments, layers, pieces,
      keyframes:a.effect.getKeyframes().map(frame => ({transform:frame.transform, easing:frame.easing}))};
  }, action);
  for (const version of [1,2,3]) {
    const frames = version === 1
      ? [{at:0},{at:.45,turn:-3,lift:-2},{at:1,lift:-4}]
      : [{at:0,easing:'ease-in'},{at:.45,shift:4,lift:-1,turn:4,scale:.95,scaleX:1.06,scaleY:.90,easing:'ease-out'},
        {at:1,shift:2,lift:-4,scaleX:1.04,scaleY:.90}];
    const hover = {durationMs:1500,frames};
    if (version === 3) {
      // 静止的球面仅用图层持住悬停末帧，移出后也要原路回放。
      hover.frames = [{at:0},{at:1}];
      hover.layers = [{kind:'contour',color:'#407798',width:4,points:[[8,15],[40,32],[88,62]],
        frames:[{at:0,opacity:.1,reveal:0},{at:.5,x:6,opacity:.5,reveal:.6},{at:1,x:12,opacity:.8,reveal:1}]}];
      hover.split = {axis:'diagonal',frames:[{at:0},{at:.5,gap:6,slide:5,fold:15},{at:1,gap:12,slide:10,fold:35}]};
      await change(bench,{type:'setSettings',settings:{...(await state()).data.settings,floatingIslandShape:'circle'}});
    }
    if (version === 2) hover.ornaments = [{kind:'plane',size:12,color:'#7997BA',
      frames:[{at:0,angle:0},{at:.5,angle:-60},{at:1,angle:-120}]}];
    const motion = {format:'edgenote.ball-shell-motion',version,name:'悬停回落 v'+version,states:{hover}};
    const id = 'user-qa-hover-v'+version;
    await change(bench,{type:'applyBallShell',id,motion});
    await shell.locator('input[value="'+id+'"]').check();
    for (const [name,page,target] of [['桌面',main,ball],['设置',bench,preview]]) {
      const capsule = version >= 2 && name === '设置';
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
      assert.deepEqual(held.keyframes.map(f => f.easing),version === 3 ? ['linear','linear'] :
        version === 1 ? ['linear','linear','linear'] : ['ease-in','ease-out','linear']);
      if (version === 2) {
        assert(held.keyframes[1].transform.includes(capsule ? 'translate(2%, -1%)' : 'translate(4%, -1%)'),
          '横移按短边球径计算');
        assert.match(held.keyframes[1].transform,/scale\([^,]+, [^)]+\)/);
        assert.deepEqual(held.ornaments,[{kind:'plane',rate:1,time:1500}]);
      }
      if (version === 3) {
        assert.deepEqual(held.layers,[{kind:'contour',same:true,rate:1,time:1500,opacity:.8}]);
        assert.equal(await surface.getAttribute('data-shell-split'),'diagonal');
        assert.equal(await surface.locator('.island-ball-face').count(),1);
        assert.equal(await surface.locator('[data-shell-piece] :is(button,input,[tabindex],.island-ball-face,[id])').count(),0);
        assert.equal(held.pieces.length,2);
        assert(held.pieces.every(p=>p.same && p.rate===1 && p.time===1500 && p.cut.startsWith('polygon')));
        assert(held.pieces[0].x < -1 && held.pieces[1].x > 1);
        assert.notEqual(held.pieces[0].cut,held.pieces[1].cut);
        assert.equal(await surface.evaluate(s=>getComputedStyle(s).backgroundColor),'rgba(0, 0, 0, 0)');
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
      if (version === 3) {
        assert.equal(returning.layers.length,1);
        assert(returning.layers[0].same && returning.layers[0].rate === -1);
        assert(Math.abs(returning.layers[0].time-returning.time)<35,'v3 图层与整球反播时间吻合');
        assert(returning.layers[0].opacity < held.layers[0].opacity);
        assert(returning.pieces.every(p=>p.same && p.rate===-1 && Math.abs(p.time-returning.time)<35));
      }
      await target.hover();
      const reentered = await inspect(surface);
      assert.equal(reentered.same,true, name+'中途移回沿原轨迹继续');
      assert.equal(reentered.rate,1);
      assert.equal(reentered.count,1);
      assert.ok(reentered.time > 0);
      if (version === 3) {
        assert(reentered.layers[0].same && reentered.layers[0].rate === 1);
        assert(Math.abs(reentered.layers[0].time-reentered.time)<35,'v3 图层与整球在同一进度原地转回正播');
        assert(reentered.pieces.every(p=>p.same && p.rate===1 && Math.abs(p.time-reentered.time)<35));
      }
      await leave();
      await wait(async () => (await inspect(surface)).count === 0, name+'回落完成后静止');
      assert.equal(await target.locator('[data-shell-ornament]').count(),0);
      if (version === 3) {
        assert.equal(await target.locator('[data-shell-layer]').count(),0);
        assert.equal(await surface.getAttribute('data-shell-split'),null);
        assert.equal(await target.locator('[data-shell-piece]:visible').count(),0);
      }
      report.hoverRelease.push({name,version,held,returnTime:returning.time,reenterTime:reentered.time});
      if (name === '设置') {
        await shell.getByRole('button',{name:'重播',exact:true}).click();
        await wait(async () => (await inspect(surface)).duration === 1500, '鼠标在外时重播选定的悬停轨迹');
      }
    }
  }
  pass('桌面与设置实窗的 v1 和 v2 悬停均持住末帧、原路回落、中途重入保持同一轨迹；v2 横移、非均匀缩放与分段缓动实际进入播放器');
  pass('桌面与设置实窗中，静止球体的 v3 图层持住悬停末帧，移出与中途重入沿原时间线反播和正播，退回起点时卸载图层');
  pass('圆球与胶囊的两侧表皮独立裁剪、相向错移和翻折，与图层同步反播和重入，中心只保留一组读数和命中区域');
  await change(bench,{type:'applyBallShell',id:'split-register'});
  const splitSurface = ball.locator('.island-ball-surface');
  await main.mouse.move(-8,-8);
  await wait(async () => Boolean(await splitSurface.getAttribute('data-shell-split')),'桌面球启用内置错位重组');
  await main.emulateMedia({reducedMotion:'reduce'});
  await wait(async () => !(await splitSurface.getAttribute('data-shell-split')),'减少动态后恢复原始球面');
  assert.equal(await splitSurface.locator('[data-shell-piece]:visible').count(),0);
  await main.emulateMedia({reducedMotion:'no-preference'});
  await wait(async () => Boolean(await splitSurface.getAttribute('data-shell-split')),'恢复桌面分片');
  const bounds = await ball.boundingBox();
  await ball.hover();
  await main.mouse.down();
  await main.mouse.move(bounds.x+8,bounds.y+8);
  await wait(async () => await ball.locator('.island-ball-face').getAttribute('data-interaction') === 'dragging','分片方案开始拖动');
  assert.equal(await splitSurface.getAttribute('data-shell-split'),null);
  await main.keyboard.press('Escape'); await main.mouse.up(); await main.mouse.move(-8,-8);
  await wait(async () => Boolean(await splitSurface.getAttribute('data-shell-split')),'取消拖动后分片恢复待机');
  pass('内置错位重组遇到减少动态或拖动时恢复完整球面，恢复动态与取消拖动后继续待机');
  const ambient = require('../../src/ball-shell-retired.json').find(p =>
    p.motion.version === 2 && !p.motion.states.hover && p.motion.states.idle?.ornaments?.length);
  const legacy = 'user-qa-legacy-v2';
  await change(bench,{type:'applyBallShell',id:legacy,motion:ambient.motion});
  await shell.locator('input[value="'+legacy+'"]').check();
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
