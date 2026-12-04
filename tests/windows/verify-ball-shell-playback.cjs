const assert = require('node:assert/strict');

module.exports = async function verifyBallShellPlayback({ main, bench, state, change, wait, shot, day, pass, report }) {
  report.scope = 'windows-ball-shell-playback';
  const ball = main.getByTestId('floating-island-ball');
  const surface = ball.locator('.island-ball-surface');
  const face = ball.locator('.island-ball-face');
  const value = face.locator('.island-ball-value');
  const update = async patch => change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, ...patch } });
  const setShell = id => change(bench, { type: 'applyBallShell', id });
  const animations = () => surface.evaluate(node => node.getAnimations().filter(a => a.id === 'edgenote-ball-shell')
    .map(a => ({ duration: a.effect.getTiming().duration, loop: a.effect.getTiming().iterations === Infinity })));
  const expectShell = async (duration, loop) => wait(async () => {
    const running = await animations();
    return running.length === 1 && running[0].duration === duration && running[0].loop === loop;
  }, '实际球面播放对应动作');
  async function releasePress() {
    // 拖开再取消，避免鼠标抬起触发正常的单击展开。
    const box = await ball.boundingBox();
    await main.mouse.move(box.x + 10, box.y + 10);
    await main.keyboard.press('Escape');
    await main.mouse.up();
    await main.mouse.move(-8, -8);
    await wait(() => face.getAttribute('data-interaction').then(v => !v), '结束手势');
  }
  const testDay = day(1);
  const dueAt = new Date(testDay + 'T13:00:00').getTime();
  await main.clock.setFixedTime(dueAt - 120000);
  await main.reload();
  await update({ dock:'float', floatingIslandAutoShape:false, floatingIslandShape:'circle', floatingIslandSize:96,
    floatingIslandDisplay:'smart', islandCompactContent:'detail', islandContent:'today', floatingBallEmptyMode:'next',
    islandMotion:'soft', reducedMotion:false });
  await main.emulateMedia({ reducedMotion:'no-preference', forcedColors:'none' });
  await main.mouse.move(-8, -8);
  await change(main, { type:'saveEntry', id:'qa-shell-timer', expectedRevision:null, kind:'task',
    text:'每周四完成周报发给项目组', categoryId:(await state()).data.defaultCategories.task,
    schedule:{ date:testDay, time:'13:00', repeat:'none', remind:false } });
  report.pressReadouts = [];
  for (const [phase, offset, expected] of [['临期', -120000, '02:00'], ['到期', 1250, '到期'], ['逾期', 8000, '逾期']]) {
    await main.clock.setFixedTime(dueAt + offset);
    await wait(() => value.textContent().then(t => t === expected), phase);
    for (const pressed of [false, true]) {
      if (pressed) {
        await ball.hover();
        await main.mouse.down();
        await wait(() => face.getAttribute('data-interaction').then(v => v === 'pressed'), '按下悬笺球');
      }
      assert.equal(await value.isVisible(), true, '各手势中持续显示期限读数');
      assert.equal(await value.textContent(), expected);
      assert.equal(await ball.locator('.ball-interaction-rim, .island-ball-feedback').count(), 0);
      if (offset < 0) {
        assert.equal(await ball.locator('.island-ball-progress').count(), 1);
        assert.equal(await ball.locator('.ball-glaze-rim').count(), 0);
      }
      await shot(main, phase + (pressed ? '-按下' : '-常态'), 'allow');
      report.pressReadouts.push({ phase, pressed, expected });
    }
    await releasePress();
  }
  pass('倒计时、到期和逾期均在真实按下时保留读数，单一进度环和按压反馈不重叠');
  await update({ floatingIslandDisplay:'count' });
  await setShell('paper-breath');
  await expectShell(3100, true);
  const hitBox = await ball.boundingBox();
  await ball.hover();
  await main.mouse.down();
  await expectShell(180, false);
  assert.equal(await surface.evaluate(n => n.getAnimations().length), 1);
  assert.deepEqual(await ball.boundingBox(), hitBox, '球面变形时窗口命中框位置和尺寸保持稳定');
  await main.mouse.move(hitBox.x + 10, hitBox.y + 10);
  await wait(() => face.getAttribute('data-interaction').then(v => v === 'dragging'), '已起拖');
  assert.deepEqual(await animations(), [], '原生拖动过程中球体恢复原位');
  await main.keyboard.press('Escape'); await main.mouse.up(); await main.mouse.move(-8, -8);
  await expectShell(3100, true);
  await main.emulateMedia({ reducedMotion:'reduce' });
  await wait(() => animations().then(a => a.length === 0), '系统减少动作');
  await main.emulateMedia({ reducedMotion:'no-preference' });
  await expectShell(3100, true);
  await update({ reducedMotion:true });
  await wait(() => animations().then(a => a.length === 0), '应用减少动作');
  await update({ reducedMotion:false });
  await setShell('still');
  await wait(() => animations().then(a => a.length === 0), '明确选择静止');
  pass('球体插件日常循环与按下单次变形，拖动停止，取消拖动恢复，系统与应用减少动效及静止方案均生效');
  const falling = require('../../src/ball-effects/falling-petals.json');
  await change(bench, { type:'applyBallDesign', design:{format:'edgenote.ball-design', version:2, name:'读数留白',
    layers:[], motionMix:{defaultEffect:'falling-petals', effects:[{id:'falling-petals', design:falling}]} } });
  await change(bench, { type:'applyBallShell', id:'user-qa-tilt', motion:{format:'edgenote.ball-shell-motion',version:1,
    name:'双向倾转',states:{idle:{durationMs:3000, frames:[{at:0},{at:.25,turn:8},{at:.75,turn:-8},{at:1}]}}} });
  await update({floatingIslandDisplay:'smart'});
  const saveTask = async (date, time, text) => {
    const {data} = await state();
    const task = data.items.find(row => row.id === 'qa-shell-timer');
    await change(main, { type:'saveEntry', id:task.id, expectedRevision:task.revision, kind:'task', text,
      categoryId:task.categoryId, schedule:{date,time,repeat:'none',remind:false} });
  };
  async function geometry(time) {
    return surface.evaluate(async (node, time) => {
      const shell = node.getAnimations().find(a => a.id === 'edgenote-ball-shell');
      shell.pause();
      shell.currentTime = time;
      // 强制在当前倾角按刚更新的读数重新生成遮罩。
      const readout = node.querySelector('.island-ball-face');
      readout.dataset.qaReadoutFrame = String(time);
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      const angle = new DOMMatrix(getComputedStyle(node).transform);
      const rects = [...node.querySelectorAll('.ball-effect-overlay mask g rect')].map(r =>
        ['x','y','width','height'].map(k => Number(r.getAttribute(k))));
      return {angle:Math.round(Math.atan2(angle.b, angle.a) * 180 / Math.PI), rects};
    },time);
  }
  report.tiltMask = {};
  for (const mode of ['标题', '倒计时']) {
    await saveTask(mode === '标题' ? day(2) : testDay, mode === '标题' ? '11:00' : '13:02', '每周四完成周报发给项目组');
    if (mode === '标题') await ball.locator('.island-ball-upcoming').waitFor();
    else await value.waitFor();
    await expectShell(3000, true);
    const reference = await geometry(0);
    assert(reference.rects.length > 0);
    for (const [time, angle] of [[750,8],[2250,-8]]) {
      const sample = await geometry(time);
      assert.equal(sample.angle,angle);
      assert.equal(sample.rects.length,reference.rects.length);
      for (const [i, [x,y,w,h]] of reference.rects.entries()) {
        const [sx,sy,sw,sh] = sample.rects[i];
        assert(sx <= x+.15 && sy <= y+.15 && sx+sw >= x+w-.15 && sy+sh >= y+h-.15,
          mode + '倾转后仍覆盖同一行文字和抗锯齿余量');
      }
      report.tiltMask[mode+angle] = sample.rects;
    }
  }
  pass('±8° 的实际球体插件与内置花瓣搭配，标题和倒计时各行读数的遮罩完整覆盖原留白');
  await require('./verify-ball-hover-release.cjs')({main,bench,state,change,wait,pass,report});
  await require('./verify-ball-press-release.cjs')({main,bench,state,change,wait,pass});
};
