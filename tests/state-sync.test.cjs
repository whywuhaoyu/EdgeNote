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

const { createVisibilitySyncGate } = require('../src/state-sync.ts');

test('可见窗口收到数据和专注变更时立即同步', () => {
  let dataCount = 0;
  let focusCount = 0;
  const gate = createVisibilitySyncGate({
    isDocumentHidden: () => false,
    onSyncData: () => { dataCount += 1; },
    onSyncFocus: () => { focusCount += 1; },
  });

  gate.notifyDataChanged();
  gate.notifyFocusChanged();
  assert.equal(dataCount, 1);
  assert.equal(focusCount, 1);
  assert.deepEqual(gate.isStale(), { data: false, focus: false });
});

test('隐藏窗口静默忽略数据与专注广播，恢复可见后只补一次全量同步', () => {
  let hidden = true;
  let dataCount = 0;
  let focusCount = 0;
  const gate = createVisibilitySyncGate({
    isDocumentHidden: () => hidden,
    onSyncData: () => { dataCount += 1; },
    onSyncFocus: () => { focusCount += 1; },
  });

  gate.notifyDataChanged();
  gate.notifyDataChanged();
  gate.notifyFocusChanged();
  assert.equal(dataCount, 0);
  assert.equal(focusCount, 0);
  assert.deepEqual(gate.isStale(), { data: true, focus: true });

  hidden = false;
  gate.notifyVisible();
  assert.equal(dataCount, 1);
  assert.equal(focusCount, 0);
  assert.deepEqual(gate.isStale(), { data: false, focus: false });

  // 无新变更再次触发可见不会重复刷新
  gate.notifyVisible();
  assert.equal(dataCount, 1);
});

test('原生 window-hidden 挂起期间同样拦截刷新，window-shown 立即补同步', () => {
  let dataCount = 0;
  let focusCount = 0;
  const gate = createVisibilitySyncGate({
    isDocumentHidden: () => false,
    onSyncData: () => { dataCount += 1; },
    onSyncFocus: () => { focusCount += 1; },
  });

  gate.notifyHidden();
  gate.notifyFocusChanged();
  assert.equal(focusCount, 0);
  assert.deepEqual(gate.isStale(), { data: false, focus: true });

  gate.notifyVisible();
  assert.equal(dataCount, 0);
  assert.equal(focusCount, 1);
  assert.deepEqual(gate.isStale(), { data: false, focus: false });
});
