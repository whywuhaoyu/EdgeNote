const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { performance } = require('node:perf_hooks');
const { test } = require('node:test');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => {
  const { outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  module._compile(outputText, filename);
};

const { createQuickFindIndex, searchQuickFind, paperMatchExcerpt, parsePaperQuery } = require('../src/quick-find-search.ts');
const categories = [{ id: 'work', name: '工作' }];
const entry = (id, text, details = {}) => ({
  id, text, kind: 'note', done: false, archived: false, categoryId: null, completedDates: [],
  createdAt: '2026-11-18T09:00:00Z', updatedAt: '2026-11-19T09:00:00Z', ...details,
});
const ids = results => results.map(row => row.id);

test('面板与中心展示深处的命中片段，保留原文大小写、标签和完整表情', () => {
  const note = entry('excerpt', '样张\n' + '背景。'.repeat(30) + 'İ😀边界 check123。', { tags: ['Report'] });
  const excerpt = query => paperMatchExcerpt(note, '样张', parsePaperQuery(query));
  assert.equal(excerpt('i\u0307😀').hit, 'İ😀');
  assert.equal(excerpt('CHECK123').hit, 'check123');
  assert.equal(excerpt('CHECK123').before[0], '…');
  assert.deepEqual(excerpt('＃report'), { before: '#', hit: 'Report', after: '' });
  assert.equal(excerpt('样张'), undefined);
  assert.equal(excerpt('#不存在'), undefined);
});

test('标题精确、前缀、包含、标签、正文依次排序，同档按时间倒序', () => {
  const index = createQuickFindIndex([
    entry('body', '正文笔记\n准备发布说明', { updatedAt: '2026-11-22T09:00:00Z' }),
    entry('tag', '检查清单', { tags: ['发布准备'] }),
    entry('contains', '准备发布'),
    entry('prefix', '发布前核对', { updatedAt: '2026-11-21T08:00:00+08:00' }),
    entry('exact-old', '发布', { updatedAt: '2026-11-21T06:00:00+08:00' }),
    entry('exact-new', '发布', { updatedAt: '2026-11-20T23:00:00Z' }),
  ], categories);

  assert.deepEqual(ids(searchQuickFind(index, ' 发布 ')),
    ['exact-new', 'exact-old', 'prefix', 'contains', 'tag', 'body']);
  assert.deepEqual(ids(searchQuickFind(index, '发布', false, 2)), ['exact-new', 'exact-old']);
  assert.deepEqual(searchQuickFind(index, '发布').map(result => result.exactTitle), [true, true, false, false, false, false]);
  assert.equal(searchQuickFind(index, '发布').at(-2).snippet, '#发布准备');
  assert.equal(searchQuickFind(index, '发布').at(-1).snippet, '准备发布说明');
});

test('标签专查、归档开关和废纸篓隔离均使用当前资料库的已保存条目', () => {
  const index = createQuickFindIndex([
    entry('active', '设计清单', { categoryId: 'work', tags: ['ÜI'] }),
    entry('archive', '已归档事项', { archived: true, tags: ['üi'] }),
    entry('trash', '已删除事项', { trashed: true, tags: ['üi'] }),
    entry('archive-trash', '先归档后删除事项', { archived: true, trashed: true, tags: ['üi'] }),
    entry('only-title', 'üi 标题'),
    entry('only-body', '阅读\nüi 是验证词'),
    entry('attachment', '附件引用', { references: [{ kind: 'file', target: 'üi.txt' }] }),
  ], categories);

  assert.deepEqual(ids(searchQuickFind(index, '＃ÜI')), ['active']);
  assert.deepEqual(ids(searchQuickFind(index, '#üi', true)), ['active', 'archive']);
  assert.deepEqual(ids(searchQuickFind(index, 'üi')), ['only-title', 'active', 'only-body']);
  assert.equal(searchQuickFind(index, '#üi')[0].category, '工作');
  assert.equal(searchQuickFind(index, '#üi', true)[1].archived, true);
  assert.deepEqual(searchQuickFind(index, ''), []);
  assert.deepEqual(searchQuickFind(index, '# '), []);
});

test('正文摘要围绕真正命中处截取，大小写展开与代理对不会让摘要错位或乱码', () => {
  const title = '读书笔记';
  const context = '🙂前文'.repeat(70);
  const index = createQuickFindIndex([
    entry('matched', title + '\r\n' + 'İ'.repeat(60) + context + '\n关键答案🚀' + context),
  ], []);

  const [result] = searchQuickFind(index, '关键答案🚀');
  assert.equal(result.title, title);
  assert.equal(result.category, '未分类');
  assert.equal(result.snippet.isWellFormed(), true);
  assert.match(result.snippet, /^….*关键答案🚀.*…$/);
  assert.ok(result.snippet.length < 100);
});

test('标题命中的摘要优先展示正文中的命中，其次展示正文开头', () => {
  const index = createQuickFindIndex([
    entry('excerpt', '项目\n' + '背景说明'.repeat(50) + '关键项目见结尾'),
    entry('opening', '项目方案\n首段提供简短背景。'),
  ], []);
  const [excerpt, opening] = searchQuickFind(index, '项目');
  assert.match(excerpt.snippet, /^….*关键项目见结尾$/);
  assert.equal(opening.snippet, '首段提供简短背景。');
});

test('千条与万条记录热态查询返回匹配并限制首批结果', context => {
  for (const size of [1_000, 10_000]) {
    const items = Array.from({ length: size }, (_, index) =>
      entry(String(index), `项目 ${index}\n${'整理检查、准备资料。'.repeat(32)}节点 ${index}`, {
        tags: ['工作'],
        categoryId: 'work',
      }));
    const index = createQuickFindIndex(items, categories);
    const queries = ['项目', '#工作', '整理检查', '不存在', `节点 ${size - 1}`];
    queries.forEach(query => searchQuickFind(index, query));
    const elapsed = Array.from({ length: 35 }, (_, sample) => {
      const start = performance.now();
      searchQuickFind(index, queries[sample % queries.length]);
      return performance.now() - start;
    }).sort((a, b) => a - b);
    context.diagnostic(`${size} 条热态查询 P95 ${elapsed[Math.ceil(elapsed.length * .95) - 1].toFixed(2)} ms（纯匹配层）`);
    assert.equal(searchQuickFind(index, '#工作').length, 40);
    assert.equal(searchQuickFind(index, `节点 ${size - 1}`)[0].id, String(size - 1));
  }
});
