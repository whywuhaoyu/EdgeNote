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

const {
  parseChangelog,
  tokenizeInlineMarkdown,
  filterChangelogReleases,
} = require('../src/changelog-model.ts');

const sample = `# 更新记录

## 0.4.36 · 2026-12-08
> 统一悬浮球顺序、重构智能摘要与三模 Markdown 编辑器。

- 新增：三模 **Markdown** 编辑器，支持 \`Ctrl+V\` 粘贴截图。
- 优化：原生主题悬浮卡片替换系统提示框。
- 修复：设置导航拖拽排序失效的问题。

## 0.4.35 · 2026-12-04

- 新增「软着陆」「掠光」动效。
- 修复正文阅读弹层交互。
`;

test('解析版本号、日期、摘要与语义分类（新增/优化/修复）', () => {
  const list = parseChangelog(sample);
  assert.equal(list.length, 2);
  assert.equal(list[0].versionToken, '0.4.36');
  assert.equal(list[0].date, '2026-12-08');
  assert.equal(list[0].summary, '统一悬浮球顺序、重构智能摘要与三模 Markdown 编辑器。');
  assert.deepEqual(list[0].entries.map(e => e.kind), ['feat', 'improve', 'fix']);
});

test('正确解析行内反引号代码与加粗标记，不再暴露原始符号', () => {
  const tokens = tokenizeInlineMarkdown('支持 **Markdown** 与 `Ctrl+V` 贴图');
  assert.deepEqual(tokens, [
    { type: 'text', value: '支持 ' },
    { type: 'strong', value: 'Markdown' },
    { type: 'text', value: ' 与 ' },
    { type: 'code', value: 'Ctrl+V' },
    { type: 'text', value: ' 贴图' },
  ]);
});

test('按关键词与变更类别准确筛选版本记录', () => {
  const list = parseChangelog(sample);
  const onlyFixes = filterChangelogReleases(list, '', 'fix');
  assert.equal(onlyFixes.length, 2);
  assert.equal(onlyFixes[0].entries.length, 1);
  assert.ok(onlyFixes[0].entries[0].text.includes('设置导航拖拽'));

  const byKeyword = filterChangelogReleases(list, '截图', 'all');
  assert.equal(byKeyword.length, 1);
  assert.equal(byKeyword[0].versionToken, '0.4.36');
});
