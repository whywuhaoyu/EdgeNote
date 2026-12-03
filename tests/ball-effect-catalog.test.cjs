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

test('内置库展示八个插画及科技动效，停用作品不随设置页加载', () => {
  const index = readFileSync(path.join(folder, 'index.ts'), 'utf8');
  const files = [...index.matchAll(/from '\.\/([^']+)\.json'/g)].map(([, id]) => id);
  assert.deepEqual(files, ['falling-petals', 'optical-prism', 'phosphor-scope', 'eink-matrix',
    'paper-crane', 'lantern-firefly', 'celadon-koi', 'ginkgo-breeze']);
  assert.deepEqual([...index.matchAll(/\bid: '([^']+)', design:/g)].map(([, id]) => id), files);
  assert.equal(new Set(assets.map(({ design }) => design.name)).size, assets.length);
});

test('内置与历史动效符合对应版本预算，各状态只引用可见图层', () => {
  const illustrated = new Set(['falling-petals', 'paper-crane', 'lantern-firefly', 'celadon-koi', 'ginkgo-breeze',
    'optical-prism', 'phosphor-scope', 'eink-matrix']);
  for (const { id, bytes, design } of assets) {
    assert.equal(design.version, illustrated.has(id) ? 2 : 1, id);
    assert.equal(design.format, 'edgenote.ball-design', id);
    assert.ok(bytes <= (design.version === 2 ? 256 : 64) * 1024, id);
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

test('各动效的常驻读数伴随可见的循环位移或轮廓变化，到期效果在六秒内结束', () => {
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

test('细花瓣沿读数两侧分批落下，单瓣更小且日常落瓣频率提高', () => {
  const current = assets.find(asset => asset.id === 'falling-petals').design;
  const previous = require('./fixtures/ball-effects-0.4.27/falling-petals.json');
  const falling = design => design.states.idle.tracks.filter(t => t.repeat && t.property === 'translateY');
  const frequency = tracks => tracks.reduce((sum, t) => sum + 1000 / t.durationMs, 0);
  const tracks = falling(current);
  assert.equal(tracks.length, 6);
  assert.ok(frequency(tracks) >= 4 * frequency(falling(previous)));
  for (const track of tracks) {
    const g = current.layers.find(layer => layer.id === track.layerId).geometry;
    assert.equal(g.kind, 'image');
    assert.ok(Math.max(g.width, g.height) <= 9.5);
    assert.ok(g.x + g.width < 45 || g.x > 55);
  }
  const phases = current.states.idle.tracks.filter(t => t.property === 'opacity')
    .map(t => t.keyframes.find(f => f.value === 0)?.offset);
  assert.ok(!phases.includes(undefined) && new Set(phases).size === tracks.length);
});

test('五款微动效在球缘分布多个小主体，各常驻状态均错峰移动', () => {
  const designs = ['optical-prism', 'paper-crane', 'lantern-firefly', 'celadon-koi', 'ginkgo-breeze'];
  for (const id of designs) {
    const { design } = assets.find(asset => asset.id === id);
    const translations = scene => scene.tracks.filter(track => track.repeat &&
      ['translateX', 'translateY'].includes(track.property) && new Set(track.keyframes.map(frame => frame.value)).size > 1);
    // 单独统计有移动轨道的透明贴图，球底纸纹和静态水纹不计入主体。
    const moving = new Set(translations(design.states.idle).map(track => track.layerId));
    const motifs = design.layers.filter(layer => layer.geometry.kind === 'image' && moving.has(layer.id));
    assert.ok(motifs.length >= 4 && motifs.length <= 7, id);
    const quadrants = new Set();
    for (const layer of motifs) {
      const { x, y, width, height } = layer.geometry;
      const pixelsAt48 = Math.max(width, height) * 48 / 100;
      assert.ok(pixelsAt48 >= 2 && pixelsAt48 <= 5, `${id}/${layer.id} ${pixelsAt48}px`);
      const cx = x + width / 2, cy = y + height / 2;
      assert.ok(Math.hypot(cx - 50, cy - 50) >= 25 && (layer.opacity ?? 1) >= .35, layer.id);
      quadrants.add(`${cx < 50}/${cy < 50}`);
    }
    assert.ok(quadrants.size >= 3, `${id} 静态主体集中在同一侧`);
    for (const name of ['idle', 'empty', 'upcoming', 'hover', 'focus', 'deadline']) {
      const scene = design.states[name];
      const tracks = translations(scene);
      const rhythms = new Set();
      for (const layer of motifs) {
        const track = tracks.find(item => item.layerId === layer.id);
        assert.ok(track && (!scene.layerIds || scene.layerIds.includes(layer.id)), `${id}/${name}/${layer.id}`);
        const peak = Math.max(...track.keyframes.map(frame => frame.value));
        const peakTime = track.keyframes.find(frame => frame.value === peak).offset;
        rhythms.add(`${track.durationMs}/${peakTime}`);
      }
      assert.ok(rhythms.size >= 2, `${id}/${name} 主体同时同速移动`);
    }
  }
});

test('两款科技效果的三组矢量图元各自围绕球缘运动', () => {
  for (const id of ['phosphor-scope', 'eink-matrix']) {
    const { design } = assets.find(asset => asset.id === id);
    const motifs = design.layers.filter(layer => layer.id.startsWith('motif-'));
    assert.equal(motifs.length, 3);
    for (const motif of motifs) {
      assert.equal(motif.geometry.kind, 'path');
      const points = motif.geometry.commands.filter(point => point.op !== 'Z');
      assert.ok(points.every(({x,y}) => Math.hypot(x - 50, y - 50) > 22), '中央预留读数');
      const components = points.filter(point => point.op === 'M').length;
      assert.equal(id === 'phosphor-scope' ? components === 2 : components >= 3, true, '双刃流光或三至四片色块');
      const track = design.states.idle.tracks.find(item => item.layerId === motif.id && item.property === 'translateX');
      assert.ok(track?.repeat && track.keyframes.some(frame => frame.value !== 0));
    }
  }
});
