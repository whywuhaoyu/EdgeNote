const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function loadTsModule(relativePath) {
  const fullPath = path.join(__dirname, '..', relativePath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const mod = { exports: {} };
  const fn = new Function('exports', 'require', 'module', outputText);
  fn(mod.exports, require, mod);
  return mod.exports;
}

const liquid = loadTsModule('src/island-liquid.ts');

test('liquidEdgeMetrics computes exact wing-extended dimensions for normal and strip modes', () => {
  assert.deepEqual(liquid.liquidEdgeMetrics('top', false, 576, 112), { width: 600, height: 42, fillet: 12, radius: 20 });
  assert.deepEqual(liquid.liquidEdgeMetrics('top', true, 576, 112), { width: 246, height: 6, fillet: 3, radius: 3 });
  assert.deepEqual(liquid.liquidEdgeMetrics('left', false, 576, 112), { width: 38, height: 136, fillet: 12, radius: 10 });
  assert.deepEqual(liquid.liquidEdgeMetrics('right', true, 576, 112), { width: 6, height: 118, fillet: 3, radius: 3 });
});

test('buildLiquidEdgePath creates closed valid Bezier paths in pixel and normalized coordinates', () => {
  for (const dock of ['top', 'left', 'right']) {
    for (const edgeStrip of [false, true]) {
      const m = liquid.liquidEdgeMetrics(dock, edgeStrip, 576, 112);
      const pixelPath = liquid.buildLiquidEdgePath(dock, m.width, m.height, m.fillet, m.radius);
      assert.ok(pixelPath.startsWith('M '), `${dock} pixel path starts with M`);
      assert.ok(pixelPath.endsWith('Z'), `${dock} pixel path is closed`);
      assert.equal((pixelPath.match(/ C /g) || []).length, 4, `${dock} has 4 cubic Bezier corners`);

      const normPath = liquid.buildLiquidEdgePath(dock, m.width, m.height, m.fillet, m.radius, { normalized: true });
      const nums = normPath.match(/-?\d+(?:\.\d+)?/g).map(Number);
      for (const n of nums) {
        assert.ok(n >= -0.0001 && n <= 1.0001, `${dock} normalized coord out of [0,1]: ${n}`);
      }

      const strokePath = liquid.buildLiquidEdgePath(dock, m.width, m.height, m.fillet, m.radius, { openFlushEdge: true });
      assert.ok(!strokePath.endsWith('Z'), `${dock} open rim stroke omits flush edge`);
    }
  }
});
