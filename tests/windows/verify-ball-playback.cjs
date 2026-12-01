const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

module.exports = async ({ main, bench, change, state, wait, sleep, pass, restart, run, invoke, getPage }) => {
  const old = require('../fixtures/ball-effects-0.4.23/meeting-waves.json');
  const current = require('../../src/ball-effects/meeting-waves.json');
  const update = async patch => change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, ...patch } });
  await update({ dock: 'float', reducedMotion: false, islandMotion: 'soft', islandContent: 'tasks', floatingBallEmptyMode: 'idle' });
  await change(bench, { type: 'applyBallDesign', design: old });
  await update({ floatingIslandSize: 72 });
  const ready = path.join(run, 'catalog-ready.json');
  main = await restart(undefined, { EDGENOTE_INSTALL_READY_FILE: ready, EDGENOTE_REFRESH_BUILTIN_BALL_EFFECTS: '0.4.23' });
  await wait(() => fs.existsSync(ready), '更新当前整套动效的回执');
  const settings = (await state()).data.settings;
  assert.deepEqual(settings.activeBallDesign.design, current);
  assert.equal(settings.floatingIslandSize, 72);
  pass('安装重启时识别完整旧插件，替换当前整套动效，保留用户设定的尺寸');

  const design = { ...current, states: { idle: current.states.idle, empty: current.states.empty } };
  await invoke(main, 'open_workbench', { section: 'settings' });
  bench = await getPage('workbench');
  await change(bench, { type: 'applyBallDesign', design });
  await update({ floatingIslandShape: 'circle', floatingBallEmptyMode: 'idle' });
  const ball = main.getByTestId('floating-island-ball');
  const svg = ball.locator('.ball-design-visual svg');
  await main.mouse.move(-8,-8);
  await wait(() => svg.evaluate(n => n.getAnimations({ subtree: true }).some(a => a.currentTime > 130)), '装饰已开始移动');
  await svg.evaluate(n => { window.qaRunningTrack = n.getAnimations({ subtree: true })[0]; });
  const time = await main.evaluate(() => window.qaRunningTrack.currentTime);
  await change(main, { type: 'saveEntry', id: 'unrelated-note', expectedRevision: null, kind: 'note',
    categoryId: (await state()).data.defaultCategories.note, text: '修改与球面无关的纸笺' });
  await sleep(220);
  assert(await svg.evaluate((n, before) => n.getAnimations({ subtree: true }).includes(window.qaRunningTrack)
    && window.qaRunningTrack.currentTime > before, time));
  await ball.hover();
  await wait(() => main.evaluate(() => window.qaRunningTrack.playState === 'paused'), '旧插件悬停时停在当前位置');
  const paused = await main.evaluate(async () => {
    const track = window.qaRunningTrack;
    await track.ready;
    return track.currentTime;
  });
  await sleep(180);
  assert.equal(await main.evaluate(() => window.qaRunningTrack.currentTime), paused);
  await main.mouse.move(-8,-8);
  await wait(() => main.evaluate(t => window.qaRunningTrack.currentTime > t + 60, paused), '鼠标离开后继续播放');
  await update({ reducedMotion: true });
  await wait(() => svg.evaluate(n => n.getAnimations({ subtree: true }).length === 0), '减少动效清除动画');
  pass('保存无关纸笺保持当前动画对象，悬停原位暂停，移开连续播放，减少动效停止');
};
