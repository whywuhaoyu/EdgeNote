const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const ts = require('typescript');
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, file);

const { resolveBallInteraction, changeBallEffect, clearBallEffects, clearBallStateEffect, sceneEffect, sameBallDesign } = require('../src/ball-design.ts');
const base = { name: '原图', states: { focus: { icon: 'clock', content: 'timer', layerIds: ['focus'] } } };
const source = { id: 'orbit', design: require('../src/ball-effects/cinnabar-orbit.json') };

test('每款球内图案保留各自调节，恢复自动只影响选中款式', () => {
  const fish = { id: 'celadon-koi', design: require('../src/ball-effects/celadon-koi.json') };
  const petals = { id: 'falling-petals', design: require('../src/ball-effects/falling-petals.json') };
  const sizes = { count: 12, size: 180, speed: 50 };
  const second = changeBallEffect(changeBallEffect(base, fish, 'all', sizes), petals, 'all', { count: 1, size: 50, speed: 200 });
  assert.deepEqual(second.motionMix.effects.map(effect => effect.id), [petals.id]);
  const saved = JSON.parse(JSON.stringify(second));
  const again = changeBallEffect(saved, fish, 'all');
  assert.deepEqual(again.motionMix.tuning[fish.id], sizes);
  const automatic = changeBallEffect(again, fish, 'all', null);
  assert.deepEqual(automatic.motionMix.tuning, { [petals.id]: { count: 1, size: 50, speed: 200 } });
  assert.deepEqual(automatic.motionMix.effects[0].design, fish.design);
});

test('自动图元随球径调整，手动加至十二个后仍保留原图与错开的外围位置', () => {
  const { autoBallEffectTuning, placeBallMotifs } = require('../src/ball-effect-tuning.ts');
  const fish = { id: 'celadon-koi', design: require('../src/ball-effects/celadon-koi.json') };
  const small = autoBallEffectTuning(fish, 48), large = autoBallEffectTuning(fish, 96);
  assert(small.count < large.count && small.size > large.size);
  const motifs = fish.design.layers.filter(layer => layer.id.startsWith('koi-'));
  const bounds = g => ({left:g.x, right:g.x + g.width, top:g.y, bottom:g.y + g.height});
  const placed = placeBallMotifs(motifs, fish.id, {count:12, size:180, speed:50}, bounds);
  assert.equal(new Set(placed.map(item => item.layer.id)).size, 12);
  assert.equal(new Set(placed.map(({placement:p}) => Math.atan2(p.cy + p.dy - 50, p.cx + p.dx - 50).toFixed(3))).size,12);
  assert.deepEqual(placed.slice(0,4).map(item => item.layer), motifs);
  assert(placed.every(({placement:p}) => Math.hypot(p.cx+p.dx-50,p.cy+p.dy-50) >= 30 && p.scale===1.8));
  assert(placed.slice(motifs.length).every(({placement:p}) => p.phase > 0 && p.phase < 1));
});

test('旧底面混搭贴图后提升外层版本，保留原图及各状态插件的独立版本', () => {
  const original = { ...base, version: 1, layers: [] };
  const v2 = { id: 'texture', design: { ...source.design, version: 2, layers: [
    { id: 'petal', geometry: { kind: 'image', x: 5, y: 22, width: 12, height: 9, png: 'iVBORw0KGgo=' } },
  ] } };
  const first = changeBallEffect(original, v2, 'all');
  assert.equal(first.version, 2);
  const overrides = changeBallEffect(first, source, 'hover');
  assert.equal(overrides.version, 2);
  assert.equal(sceneEffect(overrides, 'hover').design.version, 1);
  assert.deepEqual(sceneEffect(overrides, 'idle').design, v2.design);
  const focusOnly = changeBallEffect(original, v2, 'focus');
  assert.equal(focusOnly.version, 2);
  assert.equal(clearBallStateEffect(focusOnly, 'focus', [original]), original);
  assert.equal(clearBallEffects(first, [original]), original);
  assert.equal(clearBallEffects(changeBallEffect(v2.design, source, 'all'), [original]).version, 2);
  assert.deepEqual(original, { ...base, version: 1, layers: [] });
});

test('从 IPC 重读的贴图方案忽略字段顺序，但能区分图片和轨道变化', () => {
  const left = { version: 2, layout: undefined, layers: [{ id: 'glaze', geometry: { kind: 'image', png: 'a'.repeat(80000) } }] };
  const right = { layers: [{ geometry: { png: 'a'.repeat(80000), kind: 'image' }, id: 'glaze' }], version: 2 };
  assert.equal(sameBallDesign(left, right), true);
  assert.equal(sameBallDesign(left, { ...right, states: {} }), false);
  right.layers[0].geometry.png += 'b';
  assert.equal(sameBallDesign(left, right), false);
});

test('导入插件与内置插件同标识时，替换一个状态保留其他状态原有的嵌入快照', () => {
  const imported = { id: source.id, design: { ...source.design, name: '另一个版本' } };
  const initial = changeBallEffect(base, imported, 'all');
  const next = changeBallEffect(initial, source, 'deadline');
  assert.equal(next.motionMix.defaultEffect, 'orbit');
  assert.equal(next.motionMix.states.deadline, 'orbit-2');
  assert.equal(next.motionMix.effects.find(effect => effect.id === 'orbit').design.name, '另一个版本');
  const retry = changeBallEffect(next, source, 'due');
  assert.equal(retry.motionMix.effects.length, 2);
  assert.equal(retry.motionMix.states.due, 'orbit-2');
});

test('装饰独立响应悬停和按下，原方案仍显示专注计时与相应的底图层', () => {
  const mixed = changeBallEffect(base, source, 'all');
  for (const pointer of ['hover', 'pressed']) {
    const frame = resolveBallInteraction(mixed, 'focus', pointer);
    assert.equal(frame.scenario, 'focus');
    assert.deepEqual(mixed.states[frame.scenario], base.states.focus);
    assert.equal(frame.effectScenario, pointer);
    assert.equal(frame.effect.id, source.id);
    assert.equal(frame.pauseDecoration, false);
    assert.equal(resolveBallInteraction(base, 'focus', pointer).pauseDecoration, true);
  }
});

test('单状态恢复后继承默认，保留其他状态共用的插件；最后一个例外清除后使用原球面', () => {
  const also = { id: 'custom', design: { ...source.design, name: '自选动效' } };
  for (const original of [base, changeBallEffect(base, source, 'all')]) {
    const both = changeBallEffect(changeBallEffect(original, also, 'due'), also, 'deadline');
    const inherited = clearBallStateEffect(both, 'deadline');
    assert.equal(sceneEffect(inherited, 'deadline')?.id, original.motionMix?.defaultEffect);
    assert.equal(sceneEffect(inherited, 'due').id, also.id);
    assert.equal(clearBallStateEffect(inherited, 'empty'), inherited);
    assert.equal(both.motionMix.states.deadline, also.id);
    assert.deepEqual(clearBallStateEffect(inherited, 'due'), original);
  }
});

test('到期短动效保留自身优先级，单独设置日常动效仍允许原球面播放悬停', () => {
  const withHover = { ...base, states: { ...base.states, hover: { icon: 'note' } } };
  const due = resolveBallInteraction(changeBallEffect(withHover, source, 'due'), 'due', 'hover');
  assert.equal(due.scenario, 'hover');
  assert.equal(due.effectScenario, 'due');
  assert.equal(due.effect.id, source.id);
  const unmapped = resolveBallInteraction(changeBallEffect(withHover, source, 'idle'), 'idle', 'hover');
  assert.equal(unmapped.scenario, 'hover');
  assert.equal(unmapped.effect, undefined);
  assert.equal(unmapped.pauseDecoration, false);
});
