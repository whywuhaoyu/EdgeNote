const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const test = require('node:test');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'sales/桌面效率套装.edgenote-pack.json'), 'utf8').replaceAll('\r\n', '\n');
const pack = JSON.parse(source);
const catalog = require('../src/sales-pack/catalog.json');
const samples = require('../src/sales-pack/samples.json');
const builtIn = require('../src/template-presets.json');

test('首售套装校验值、样品和公开目录对应，模板结构和示例可独立交付', () => {
  assert.equal(createHash('sha256').update(source).digest('hex'), catalog.sha256);
  assert.deepEqual(Object.keys(pack), ['format', 'version', 'id', 'items']);
  assert.equal(pack.items.length, 12);
  assert.equal(new Set(pack.items.map(item => item.id)).size, 12);
  assert.deepEqual(samples, pack.items.filter(item => catalog.items.find(row => row.id === item.id).sample));
  assert.deepEqual(samples.map(item => item.kind), ['ball', 'template']);
  for (const item of pack.items) {
    const listed = catalog.items.find(entry => entry.id === item.id);
    assert.equal(listed.name, item.design?.name ?? item.template?.name);
    assert.equal(listed.kind, item.kind);
    assert.equal(listed.design || listed.template || listed.example, undefined);
    if (item.kind === 'template') {
      assert.equal(item.template.id, item.id);
      assert.equal(item.template.bodyFormat, 'markdown');
      assert.match(item.example, /虚构示例/);
      assert(item.template.text.split('\n## ').length >= 3);
      assert(item.template.checklist.length > 0);
      assert(builtIn.every(template => !item.template.text.includes(template.body) && template.name !== item.template.name));
    }
  }
});
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, filename);
const { readContentPack, availableContentName } = require('../src/content-pack.ts');
const fixture = items => ({ version: 1, format: 'edgenote.content-pack', id: 'my-pack', items });
const file = source => {
  const text = typeof source === 'string' ? source : JSON.stringify(source);
  return { size: Buffer.byteLength(text), text: async () => text };
};

test('不同来源的离线模板和球面按原始 ID 验证并读取', async () => {
  const original = structuredClone(samples);
  original[1].template.name = '我写的模板';
  delete original[1].example;
  const checked = [];
  const result = await readContentPack(file(fixture(original)), async json => {
    const design = JSON.parse(json);
    checked.push(design.name);
    return design;
  });
  assert.deepEqual(checked, [original[0].design.name]);
  assert.equal(result[0].convertedMotion, true);
  assert(Object.values(result[0].design.states).every(scene => !scene.tracks?.length));
  assert(Object.values(original[0].design.states).some(scene => scene.tracks?.length), '原包保留动画');
  assert.equal(result[1].template.name, '我写的模板');
  assert.equal(result[1].template.id, result[1].id);
  assert.match(result[1].id, /^pack-[a-f0-9]{40}$/);
});

test('完整搭配只认内置标识和图层内容，外部文件名和作品名不作为凭据', async t => {
  const { importedBallSurface, staticBallSurface } = require('../src/ball-design.ts');
  const effect = require('../src/ball-effects/optical-prism.json');
  const entry = { id: 'optical-prism', design: structuredClone(effect) };
  const design = { format: 'edgenote.ball-design', version: 2, name: '独立命名的搭配', layers: [],
    motionMix: { defaultEffect: entry.id, effects: [entry] } };
  assert.equal(await importedBallSurface(design), design);
  const numbered = structuredClone(design);
  numbered.motionMix.defaultEffect = numbered.motionMix.effects[0].id = 'optical-prism-2';
  assert.equal(await importedBallSurface(numbered), numbered);
  const oldWindow = global.window;
  global.window = { __TAURI_INTERNALS__: { invoke: async (_name, { json }) => JSON.parse(json) } };
  t.after(() => { if (oldWindow === undefined) delete global.window; else global.window = oldWindow; });
  const different = structuredClone(design);
  different.motionMix.effects[0].design.layers[0].opacity = .51;
  await assert.rejects(importedBallSurface(different), /自定义球内动效/);
  numbered.motionMix.effects[0].design.layers[0].opacity = .51;
  await assert.rejects(importedBallSurface(numbered), /自定义球内动效/);
  const renamed = structuredClone(design);
  renamed.motionMix.effects[0].id = renamed.motionMix.defaultEffect = 'foreign-prism';
  await assert.rejects(importedBallSurface(renamed), /自定义球内动效/);
  const legacy = { ...design, motionMix: undefined, legacyAppearance: { motion:'ripple', ornament:'halo', intensity:45 } };
  assert.equal(staticBallSurface(legacy).legacyAppearance.motion, 'none');
  assert.equal(legacy.legacyAppearance.motion, 'ripple');
});

test('第三方包的同名条目分别安装，同一个包重开仍识别自己的条目', async () => {
  const item = samples[1];
  const first = await readContentPack(file(fixture([item])));
  const second = await readContentPack(file({ ...fixture([item]), id: 'another-pack' }));
  const firstAgain = await readContentPack(file(fixture([{ ...item, example: '更新示例' }])));
  assert.notEqual(first[0].id, second[0].id);
  assert.equal(first[0].id, firstAgain[0].id);
  const launch = await readContentPack(file({ ...fixture([item]), id: 'launch-office' }));
  assert.equal(launch[0].id, item.id);
});

test('损坏、过大、版本不支持、条目重复及被球面验证器拒绝的包不能预览', async () => {
  const item = samples[1];
  for (const bad of ['{', { ...fixture([item]), format: 'other' }, { ...fixture([item]), version: 2 },
    fixture([]), fixture(Array(65).fill(item)), fixture([item, item]), fixture([{ ...item, id: ' ..' }]),
    fixture([{ ...item, template: { ...item.template, id: 'mismatch' } }]), fixture([{ ...item, template: { ...item.template, checklist: [null] } }]),
    fixture([{ ...item, template: { ...item.template, textStyles: [{ start: -1, end: 1, bold: true }] } }]),
    fixture([{ ...item, example: {} }])]) {
    await assert.rejects(readContentPack(file(bad)));
  }
  await assert.rejects(readContentPack({ size: 1024 * 1024 + 1, text: () => assert.fail() }), /1 MiB/);
  await assert.rejects(readContentPack(file(fixture(samples)), () => { throw new Error('图层无效'); }), /第 1 项.*图层无效/);
});

test('重名内容保留已有名字，并且长名称加后缀仍可保存', () => {
  const name = '纸'.repeat(32);
  const first = availableContentName([name], name);
  assert.equal([...first].length, 32);
  const second = availableContentName([name, first], name);
  assert.notEqual(first, second);
  assert.equal([...second].length, 32);
  assert.equal(availableContentName(['笔记'], name), name);
});
