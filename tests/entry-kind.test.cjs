const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function loadTs(filePath) {
  const source = fs.readFileSync(filePath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const mod = { exports: {} };
  vm.runInNewContext(transpiled, { module: mod, exports: mod.exports, require });
  return mod.exports;
}

const { resolveNewEntryKind } = loadTs(path.join(__dirname, '..', 'src', 'entry-kind.ts'));
const defaults = { note: 'default-note', task: 'default-task' };

test('选择默认待办分类时新建纸笺自动归为 task', () => {
  assert.equal(
    resolveNewEntryKind({
      currentKind: 'note',
      categoryId: 'default-task',
      schedule: null,
      defaultCategories: defaults,
    }),
    'task',
  );
});

test('设置截止日期或提醒时新建纸笺自动归为 task', () => {
  assert.equal(
    resolveNewEntryKind({
      currentKind: 'note',
      categoryId: 'default-note',
      schedule: { date: '2026-12-08', time: '19:00', repeat: 'none', remind: false },
      defaultCategories: defaults,
    }),
    'task',
  );
  assert.equal(
    resolveNewEntryKind({
      currentKind: 'note',
      categoryId: null,
      schedule: { date: '2026-12-08', time: null, repeat: 'none', remind: false },
      defaultCategories: defaults,
    }),
    'task',
  );
});

test('选回默认便签分类且无排期时归为 note，自定义分类保留原类型', () => {
  assert.equal(
    resolveNewEntryKind({
      currentKind: 'task',
      categoryId: 'default-note',
      schedule: null,
      defaultCategories: defaults,
    }),
    'note',
  );
  assert.equal(
    resolveNewEntryKind({
      currentKind: 'task',
      categoryId: 'custom-work',
      schedule: null,
      defaultCategories: defaults,
    }),
    'task',
  );
  assert.equal(
    resolveNewEntryKind({
      currentKind: 'note',
      categoryId: 'custom-work',
      schedule: null,
      defaultCategories: defaults,
    }),
    'note',
  );
});
