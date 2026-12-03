const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => {
  const output = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  module._compile(output, filename);
};
const { remapTextStyles, sameTextStyles, textareaDocument } = require('../src/text-styles.ts');

test('连续相同字的 Delete 与退格只移除对应位置的格式', () => {
  const styles = [{ start: 1, end: 2, bold: true }];
  for (const [at, inputType] of [[1, 'deleteContentForward'], [2, 'deleteContentBackward']]) {
    assert.deepEqual(remapTextStyles('甲甲甲', '甲甲', styles, { start: at, end: at }, inputType), []);
  }
  const shifted = remapTextStyles('甲甲甲', '甲甲', styles, { start: 1, end: 1 }, 'deleteContentBackward');
  assert.ok(sameTextStyles(shifted, [{ start: 0, end: 1, bold: true }]));
});

test('删除表情与多个字按 UTF-16 长度计算，旧 CRLF 折算后使用相同偏移', () => {
  const { text, styles, start } = textareaDocument('标题\r\n🙂🙂🙂', [{ start: 6, end: 8, color: 'blue' }], 4);
  const at = start + 2;
  assert.deepEqual(remapTextStyles(text, '标题\n🙂🙂', styles, { start: at, end: at }, 'deleteContentForward'), []);
  assert.deepEqual(remapTextStyles('甲甲甲甲甲', '甲甲甲', [{ start: 2, end: 4, italic: true }],
    { start: 4, end: 4 }, 'deleteWordBackward'), []);
});

test('Markdown 源码字色跨链接、粗体、转义和代码后仍只落在选中文字', async () => {
  const { unified } = await import('unified');
  const { default: parse } = await import('remark-parse');
  const { default: gfm } = await import('remark-gfm');
  const { default: rehype } = await import('remark-rehype');
  const { markPaperColors } = require('../src/markdown-colors.ts');
  const { coloredMarkdownCopy } = require('../src/template-markdown.ts');
  function coloredText(source, spans, start = 0) {
    const pipeline = unified().use(parse).use(gfm).use(rehype).use(markPaperColors, spans, start);
    const text = [];
    function collect(node) {
      if (node.properties?.['data-text-color']) text.push(node.children[0].value);
      node.children?.forEach(collect);
    }
    collect(pipeline.runSync(pipeline.parse(source), source));
    return text.join('');
  }
  for (const [source, selection, visible] of [
    ['# 前**甲**与[乙](https://example.com)尾', '甲**与[乙', '甲与乙'],
    ['> 第一行\n> 纸🌱色', '纸🌱', '纸🌱'], ['题 \\* 与 &amp;', '\\* 与 &amp;', '* 与 &'],
    ['| 甲 | 乙 |\n|---|---|\n| 格 | 色 |', '色', '色'], ['```js\nconst ok = true\n```', 'ok', 'ok'],
  ]) {
    const at = 3 + source.indexOf(selection);
    assert.equal(coloredText(source, [{start:at, end:at + selection.length, color:'blue'}], 3), visible);
  }
  const copy = coloredMarkdownCopy('字 🌱*&\n\n字', [{start:2, end:6, color:'red', bold:true}]);
  assert.equal(coloredText(copy.text, copy.textStyles), '🌱*&');
});
