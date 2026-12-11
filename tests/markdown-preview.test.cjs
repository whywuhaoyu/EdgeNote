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
  extractMarkdownImages,
  countMarkdownImages,
  markdownToPlainSummary,
  stripMarkdownForSearch,
  countPaperWords,
} = require('../src/markdown-preview.ts');
const { validTextStyles, textColors, textBackgrounds } = require('../src/text-styles.ts');
const { transformWikiLinksWithStyles } = require('../src/wiki-links.ts');

test('markdown-preview 清洗图片 URL 语法，提取缩略图列表并准确计字', () => {
  const body = '![Snipaste_2026-12-11_15-52-52](edgenote-asset://b748fed6eed6d1ec1d9af35b.png)\n整理 **定时任务** 与 [[周报]]';
  const images = extractMarkdownImages(body);
  assert.equal(images.length, 1);
  assert.equal(images[0].src, 'edgenote-asset://b748fed6eed6d1ec1d9af35b.png');
  assert.equal(countMarkdownImages(body), 1);

  const summary = markdownToPlainSummary(body);
  assert.equal(summary, '整理 定时任务 与 周报');
  assert.ok(!summary.includes('edgenote-asset://'));

  const imageOnly = '![Snipaste_2026-12-11_15-52-52](edgenote-asset://b748fed6eed6d1ec1d9af35b.png)';
  assert.equal(markdownToPlainSummary(imageOnly), '');
  assert.equal(countPaperWords(`定时任务梳理优化\n${imageOnly}`, 'markdown'), 8);

  const searchClean = stripMarkdownForSearch(body);
  assert.ok(!searchClean.includes('edgenote-asset://'));
  assert.ok(!searchClean.includes('b748fed6eed6d1ec1d9af35b'));
});

test('text-styles 支持 12 种预设文字色、7 种荧光高亮与自定义 #RRGGBB', () => {
  assert.equal(Object.keys(textColors).length, 12);
  assert.equal(Object.keys(textBackgrounds).length, 7);
  assert.equal(validTextStyles('悬笺彩色文本', [
    { start: 0, end: 2, color: 'coral' },
    { start: 2, end: 4, color: '#FF3366', background: 'yellow' },
    { start: 4, end: 6, background: '#00CC88' },
  ]), true);
  assert.equal(validTextStyles('非法色', [{ start: 0, end: 2, color: 'notacolor' }]), false);
  assert.equal(validTextStyles('非法色', [{ start: 0, end: 2, background: '#12345' }]), false);
});

test('transformWikiLinksWithStyles 同步重映射双链后的彩色文字偏移，不再错位', () => {
  const titlePrefix = '标题\n';
  const body = '先看 [[周报]] 再看重点文字';
  const targetIdx = body.indexOf('重点文字');
  const spans = [{ start: titlePrefix.length + targetIdx, end: titlePrefix.length + targetIdx + 4, color: 'red', background: 'yellow' }];
  const { markdown, textStyles } = transformWikiLinksWithStyles(body, spans, titlePrefix.length);
  assert.ok(markdown.includes('edgenote-wiki://'));
  assert.equal(textStyles.length, 1);
  const mappedLocalStart = textStyles[0].start - titlePrefix.length;
  const mappedLocalEnd = textStyles[0].end - titlePrefix.length;
  assert.equal(markdown.slice(mappedLocalStart, mappedLocalEnd), '重点文字');
});
