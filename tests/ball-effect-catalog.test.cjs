const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const folder = path.join(__dirname, '..', 'src', 'ball-effects');
const assets = readdirSync(folder).filter(file => file.endsWith('.json')).map(file => {
  const contents = readFileSync(path.join(folder, file));
  return { id: path.basename(file, '.json'), bytes: contents.length, design: JSON.parse(contents.toString('utf8')) };
});
const states = ['idle', 'empty', 'upcoming', 'hover', 'pressed', 'focus', 'deadline', 'due', 'overdue'];

test('内置目录的六组名称和单独发行的 30 份插件逐项对应', () => {
  const index = readFileSync(path.join(folder, 'index.ts'), 'utf8');
  const groups = [...index.matchAll(/category: '([^']+)', ids: \[([^\]]+)\]/g)].map(([, category, ids]) =>
    ({ category, ids: [...ids.matchAll(/'([^']+)'/g)].map(match => match[1]) }));
  assert.deepEqual(groups.map(group => group.category), ['环绕', '扫描', '水波', '机械', '纸墨', '微景']);
  assert.ok(groups.every(group => group.ids.length === 5));
  assert.deepEqual(groups.flatMap(group => group.ids).sort(), assets.map(asset => asset.id).sort());
  assert.equal(new Set(assets.map(({ design }) => design.name)).size, 30);
  assert.equal(assets.find(asset => asset.id === 'cinnabar-orbit')?.design.name, '朱砂绕珠');
});

test('每款内置动效符合独立 v1 文件预算且所有状态只引用可见图层', () => {
  for (const { id, bytes, design } of assets) {
    assert.equal(design.version, 1, id);
    assert.equal(design.format, 'edgenote.ball-design', id);
    assert.ok(bytes <= 64 * 1024, id);
    const layers = new Map(design.layers.map(layer => [layer.id, layer]));
    assert.ok(layers.size === design.layers.length && layers.size <= 16, id);
    assert.deepEqual(Object.keys(design.states).sort(), [...states].sort(), id);
    for (const [name, scene] of Object.entries(design.states)) {
      const visible = new Set(scene.layerIds ?? layers.keys());
      for (const layer of visible) assert.ok(layers.has(layer), id + ' ' + layer);
      const tracks = scene.tracks ?? [];
      assert.ok(tracks.length <= 16, id);
      assert.equal(new Set(tracks.map(t => t.layerId + '/' + t.property)).size, tracks.length, id);
      for (const track of tracks) {
        assert.ok(visible.has(track.layerId), id + ' ' + name);
        assert.ok(track.keyframes.length <= 12, id);
        assert.ok(track.durationMs >= 300 && track.durationMs <= 20_000, id);
        assert.equal(track.keyframes[0].offset, 0, id);
        assert.equal(track.keyframes.at(-1).offset, 1, id);
        assert.ok(track.keyframes.slice(1).every((frame, i) => frame.offset > track.keyframes[i].offset), id);
      }
    }
  }
});

test('内置插件的常驻读数各有可见的循环位移或轮廓变化，到期效果在六秒内结束', () => {
  const designs = new Set();
  for (const { id, design } of assets) {
    const layers = new Map(design.layers.map(layer => [layer.id, layer]));
    for (const name of ['idle', 'empty', 'upcoming', 'deadline']) {
      const hasMovingGeometry = design.states[name].tracks.some(track => {
        const layer = layers.get(track.layerId);
        if (!track.repeat || (layer.opacity ?? 1) < .2) return false;
        if (!['rotate', 'scale', 'translateX', 'translateY'].includes(track.property)) return false;
        if (track.property === 'rotate' && layer.geometry.kind === 'ellipse' && layer.geometry.rx === layer.geometry.ry) return false;
        return new Set(track.keyframes.map(frame => frame.value)).size > 1;
      });
      assert.ok(hasMovingGeometry, id + ' ' + name);
    }
    assert.equal(design.states.deadline.content, 'timer', id);
    assert.equal(design.states.due.content, 'status', id);
    assert.equal(design.states.overdue.icon, 'alert', id);
    assert.ok(design.states.due.tracks.length > 0 && design.states.due.tracks.every(track =>
      !track.repeat && track.durationMs <= 6000), id);
    const fingerprint = JSON.stringify(design.layers.map(layer => layer.geometry));
    assert.ok(!designs.has(fingerprint), id);
    designs.add(fingerprint);
  }
});

test('沙漏到期时壳体和砂面绕同一转轴同步翻转', () => {
  const design = assets.find(asset => asset.id === 'sandglass').design;
  const due = design.states.due;
  const turns = due.tracks.filter(track => track.property === 'rotate');
  assert.equal(turns.length, 2);
  assert.deepEqual(due.layerIds.filter(id => id !== 'past-due').sort(), turns.map(t => t.layerId).sort());
  assert.deepEqual(turns[0].keyframes, turns[1].keyframes);
  assert.equal(turns[0].durationMs, turns[1].durationMs);
  assert.equal(Math.abs(turns[0].keyframes.at(-1).value - turns[0].keyframes[0].value), 180);
  const axes = turns.map(({ layerId }) => {
    const { geometry } = design.layers.find(layer => layer.id === layerId);
    const points = geometry.commands.filter(command => command.op !== 'Z');
    return ['x', 'y'].map(axis => {
      const values = points.flatMap(command => [command[axis], command[axis + '1'], command[axis + '2']])
        .filter(value => value !== undefined);
      return (Math.min(...values) + Math.max(...values)) / 2;
    });
  });
  assert.deepEqual(axes[0], axes[1]);
});
