const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => {
  const { outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  module._compile(outputText, filename);
};

const { deadlineApproach, enteredDeadlineRange } = require('../src/floating-entry-motion.ts');
const dueAt = 600_000;
const approach = (now, key = 'paper-1:2026-11-21') => deadlineApproach(key, dueAt, now);

test('截止前五分钟进入提示范围，到点和过期后退出', () => {
  assert.equal(approach(299_999).near, false);
  assert.equal(approach(300_000).near, true);
  assert.equal(approach(599_999).near, true);
  assert.equal(approach(600_000).near, false);
  assert.equal(approach(600_001).near, false);
});

test('只对同一期从范围外进入范围内触发，启动和切换只显示静态', () => {
  const outside = approach(299_999);
  const inside = approach(300_000);
  assert.equal(enteredDeadlineRange(outside, inside), true);
  assert.equal(enteredDeadlineRange(undefined, inside), false);
  assert.equal(enteredDeadlineRange(inside, approach(301_000)), false);
  assert.equal(enteredDeadlineRange(outside, approach(300_000, 'paper-1:2026-11-22')), false);
});
