const assert = require('node:assert/strict');

module.exports = async function verifyPressRelease({main, bench, change, state, wait, pass}) {
  const settings = (await state()).data.settings;
  await change(bench, {type:'setSettings', settings:{...settings,dock:'float',floatingIslandDisplay:'count',
    floatingIslandSize:48,islandMotion:'soft',reducedMotion:false}});
  await change(bench, {type:'applyBallShell',id:'soft-landing'});
  await main.emulateMedia({reducedMotion:'no-preference',forcedColors:'none'});
  const ball=main.getByTestId('floating-island-ball');
  const surface=ball.locator(':scope > .island-ball-surface');
  const close=main.getByRole('button',{name:'收起纸笺面板',exact:true});
  await ball.hover(); await main.mouse.down();
  await wait(()=>surface.evaluate(el=>el.getAnimations().some(a=>a.id==='edgenote-ball-shell' && a.playState==='finished')),'真实按下到达保持姿态');
  await surface.evaluate(el=>{
    window.__releasePoses=[];
    el.parentElement.addEventListener('pointerup',()=>{
      function sample() {
        if (!el.isConnected) return;
        const anim=el.getAnimations().find(a=>a.id==='edgenote-ball-shell');
        if (anim?.playbackRate < 0) window.__releasePoses.push(getComputedStyle(el).transform);
        requestAnimationFrame(sample);
      }
      requestAnimationFrame(sample);
    },{once:true});
  });
  await main.mouse.up(); await close.waitFor();
  const poses=await main.evaluate(()=>window.__releasePoses);
  assert(new Set(poses).size>=2,'展开前应在真实球面上呈现多个松手回弹姿态');
  await close.click(); await ball.focus(); await main.keyboard.press('Enter'); await close.waitFor();
  await close.click(); await ball.waitFor();
  pass('48 像素真实按压后回弹并打开面板，键盘打开和收起正常');
};
