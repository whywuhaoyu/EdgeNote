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
  extractWikiLinks,
  resolveWikiTarget,
  collectBacklinks,
  computeWikiCanvasEdges,
  transformWikiLinksToMarkdown,
} = require('../src/wiki-links.ts');

const makeEntry = (id, text, extra = {}) => ({
  id,
  text,
  kind: 'note',
  done: false,
  archived: false,
  trashed: false,
  ...extra,
});

test('解析 [[双链]] 与 [[目标|别名]] 并忽略代码块与行内代码中的写法', () => {
  const md = [
    '参考 [[短信通道切换]] 和 [[五局附件上传接口问题排查|附件排查]]',
    '行内代码 `[[不要解析]]` 应忽略',
    '```md',
    '[[代码块里也不要解析]]',
    '```',
  ].join('\n');

  const links = extractWikiLinks(md);
  assert.equal(links.length, 2);
  assert.equal(links[0].target, '短信通道切换');
  assert.equal(links[0].display, '短信通道切换');
  assert.equal(links[1].target, '五局附件上传接口问题排查');
  assert.equal(links[1].alias, '附件排查');
  assert.equal(links[1].display, '附件排查');
});

test('准确解析目标、统计反向链接并自动推导画布去重连线', () => {
  const a = makeEntry('a', '周报汇总\n本周重点：[[短信通道切换]] 与 [[不存在的文档]]');
  const b = makeEntry('b', '短信通道切换\n已完成联调，详见 [[周报汇总|本周周报]]');
  const c = makeEntry('c', '已删除记录\n引用 [[短信通道切换]]', { trashed: true });
  const items = [a, b, c];

  assert.equal(resolveWikiTarget('短信通道切换', items, 'a')?.id, 'b');
  assert.equal(resolveWikiTarget('不存在的文档', items, 'a'), null);

  const backlinks = collectBacklinks('b', items);
  assert.equal(backlinks.length, 1);
  assert.equal(backlinks[0].entry.id, 'a');
  assert.ok(backlinks[0].snippet.includes('短信通道切换'));
  assert.ok(!backlinks[0].snippet.includes('[['));

  // 手动连线已包含 a->b 时，自动双链只补充 b->a，不重复画 a->b
  const edges = computeWikiCanvasEdges([a, b], [{ id: 'manual-1', sourceId: 'a', targetId: 'b', label: '依赖' }]);
  assert.equal(edges.length, 1);
  assert.equal(edges[0].sourceId, 'b');
  assert.equal(edges[0].targetId, 'a');
  assert.equal(edges[0].autoWiki, true);
});

test('transformWikiLinksToMarkdown 保留代码块并转换普通双链为 edgenote-wiki 协议链接', () => {
  const md = '查看 [[项目周报|周报]] 与 `[[raw]]`';
  const out = transformWikiLinksToMarkdown(md);
  assert.equal(out, `查看 [周报](edgenote-wiki://${encodeURIComponent('项目周报')}) 与 \`[[raw]]\``);
});
