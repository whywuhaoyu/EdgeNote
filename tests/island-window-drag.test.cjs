const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const ts = require('typescript');
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, file);
const { useIslandWindowDrag } = require('../src/island-window-drag.ts');

const turn = () => new Promise(resolve => setImmediate(resolve));
const target = { setPointerCapture() {}, hasPointerCapture: () => false };
const pointer = (screenX, pointerId = 1) => ({ currentTarget: target, screenX, screenY: 0,
  pointerId, button: 0, isPrimary: true, isTrusted: true, pointerType: 'mouse' });

function startDrag(move) {
  const events = { moves: [], active: [], errors: [], drops: 0 };
  let drag;
  function Case() {
    drag = useIslandWindowDrag(true, (x, y, commit, action) => {
      events.moves.push({ x, commit, action });
      return move(x, commit);
    }, e => events.errors.push(e.message), active => events.active.push(active), () => events.drops++);
    return null;
  }
  renderToStaticMarkup(React.createElement(Case));
  drag.handle.onPointerDown(pointer(0));
  return { drag, events };
}

for (const cancel of [false, true]) test('移动失败后仍发送已排队的' + (cancel ? '取消' : '松手提交'), async () => {
  let fail;
  const { drag, events } = startDrag((x, commit) => {
    if (x === 20 && !commit) return new Promise((_, reject) => { fail = reject; });
  });
  await turn();
  drag.handle.onPointerMove(pointer(10));
  await turn();
  drag.handle.onPointerMove(pointer(20));
  if (cancel) drag.cancel();
  else drag.handle.onPointerUp(pointer(30));
  drag.handle.onLostPointerCapture(pointer(0));
  fail(Error('移动失败'));
  await turn();
  assert.deepEqual(events.moves.filter(e => e.commit), [{ x: cancel ? 0 : 30, commit: true, action: cancel ? 'cancel' : 'move' }]);
  assert.equal(events.drops, cancel ? 0 : 1);
  assert.deepEqual(events.errors, ['移动失败']);
  assert.deepEqual(events.active, [true, false]);
});

test('已释放手势的延迟错误不影响新手势，最终提交失败不重试', async () => {
  let fail;
  const { drag, events } = startDrag((x, commit) => {
    if (commit) return Promise.reject(Error('提交失败'));
    if (x === 10) return new Promise((_, reject) => { fail = reject; });
  });
  await turn();
  drag.handle.onPointerMove(pointer(10));
  drag.release();
  drag.handle.onPointerDown(pointer(0, 2));
  fail(Error('旧手势失败'));
  await turn();
  assert.equal(drag.isActive(), true);
  assert.deepEqual(events.errors, []);
  drag.handle.onPointerMove(pointer(20, 2));
  drag.handle.onPointerUp(pointer(21, 2));
  await turn();
  assert.equal(events.moves.filter(e => e.commit).length, 1);
  assert.deepEqual(events.errors, ['提交失败']);
  assert.deepEqual(events.active, [true, false, true, false]);
  assert.equal(events.drops, 0);
});
