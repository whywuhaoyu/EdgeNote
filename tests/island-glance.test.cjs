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

const glance = loadTsModule('src/island-glance.ts');

test('cycleCompactGlance wraps forward and backward cleanly', () => {
  assert.equal(glance.cycleCompactGlance('auto', 100), 'progress');
  assert.equal(glance.cycleCompactGlance('progress', 100), 'clock');
  assert.equal(glance.cycleCompactGlance('clock', 100), 'auto');
  assert.equal(glance.cycleCompactGlance('auto', -100), 'clock');
  assert.equal(glance.cycleCompactGlance('clock', -100), 'progress');
  assert.equal(glance.cycleCompactGlance('progress', 0), 'progress');
});

test('formatCompactProgress summarizes today completion, overdue, and total pending', () => {
  assert.equal(glance.formatCompactProgress(2, 3, 1, 8), '今日已完成 2/5 · 逾期 1');
  assert.equal(glance.formatCompactProgress(3, 0, 0, 4), '今日已完成 3/3 · 共 4 项未完成');
  assert.equal(glance.formatCompactProgress(0, 0, 0, 0), '今日暂无排期');
});

test('formatCompactClock formats solar time, weekday, solar term, and lunar date', () => {
  const sample = new Date(2026, 11, 7, 17, 5);
  assert.equal(
    glance.formatCompactClock(sample, { lunarDate: '十月廿八', solarTerm: '大雪' }),
    '12月7日 周一 17:05 · 大雪 · 农历十月廿八',
  );
  assert.equal(
    glance.formatCompactClock(sample, { lunarDate: '十月廿八' }),
    '12月7日 周一 17:05 · 农历十月廿八',
  );
});
