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
  continueMarkdownLine,
  toggleTaskCheckboxAtIndex,
  toggleTaskCheckboxAtLine,
  extractMarkdownOutline,
  computeMarkdownStats,
  buildMarkdownEdit,
  filterSlashCommands,
} = require('../src/markdown-editor-ops.ts');

test('回车续行支持任务清单、有序/无序列表与引用，并在空项时优雅退出', () => {
  assert.deepEqual(continueMarkdownLine('  - [x] 已完成一项'), { kind: 'continue', insert: '\n  - [ ] ' });
  assert.deepEqual(continueMarkdownLine('- [ ]   '), { kind: 'exit' });
  assert.deepEqual(continueMarkdownLine('2. 第二步'), { kind: 'continue', insert: '\n3. ' });
  assert.deepEqual(continueMarkdownLine('3. '), { kind: 'exit' });
  assert.deepEqual(continueMarkdownLine('- 要点'), { kind: 'continue', insert: '\n- ' });
  assert.deepEqual(continueMarkdownLine('> 摘录内容'), { kind: 'continue', insert: '\n> ' });
  assert.equal(continueMarkdownLine('普通正文'), null);
});

test('复选框按序号和行号原地切换，且跳过围栏代码块中的示例文本', () => {
  const md = [
    '# 清单',
    '- [ ] 第一项',
    '```markdown',
    '- [ ] 代码块中的示例不要动',
    '```',
    '- [x] 第二项',
  ].join('\n');
  const toggledSecond = toggleTaskCheckboxAtIndex(md, 1);
  assert.ok(toggledSecond.includes('- [ ] 代码块中的示例不要动'));
  assert.ok(toggledSecond.includes('- [ ] 第二项'));

  const toggledLine = toggleTaskCheckboxAtLine(md, 1);
  assert.ok(toggledLine.includes('- [x] 第一项'));
});

test('大纲提取与字数/待办统计正确跳过代码块与图片语法', () => {
  const md = [
    '# 主标题',
    '## 进展更新',
    '```python',
    '# 这不是标题',
    '```',
    '- [x] 完成接口联调',
    '- [ ] 编写验收文档',
    '![截图](edgenote-asset://0123456789abcdef01234567.png)',
    'Today progress 共 12 项。',
  ].join('\n');
  const outline = extractMarkdownOutline(md);
  assert.deepEqual(outline.map(h => [h.level, h.text]), [[1, '主标题'], [2, '进展更新']]);

  const stats = computeMarkdownStats(md);
  assert.equal(stats.tasksTotal, 2);
  assert.equal(stats.tasksDone, 1);
  assert.ok(stats.words >= 15);
});

test('格式操作支持标题切换、删除线、链接包装和斜杠命令过滤', () => {
  const h = buildMarkdownEdit('## 原标题', 0, 6, 'h1');
  assert.equal(h.insert, '# 原标题');
  const s = buildMarkdownEdit('重要文字', 0, 4, 'strike');
  assert.equal(s.insert, '~~重要文字~~');
  const url = buildMarkdownEdit('https://example.com', 0, 19, 'link');
  assert.equal(url.insert, '[链接文字](https://example.com)');
  assert.ok(filterSlashCommands('table').some(c => c.id === 'table'));
  assert.ok(filterSlashCommands('任务').some(c => c.id === 'task'));
});
