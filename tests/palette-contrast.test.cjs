const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => {
  const { outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  module._compile(outputText, filename);
};

const { islandThemeStyle } = require('../src/island-appearance.ts');

test('较深自定义选中背景不会导致全局正文、次要文字、强调色与状态色被压成纯黑 #000000', () => {
  const style = islandThemeStyle('custom', {
    paper: '#F6F0E4',
    surface: '#EFE7D8',
    selected: '#6D6257',
    hover: '#7D7266',
    control: '#FAF6ED',
    ink: '#2A2520',
    muted: '#6E665D',
    accent: '#7A5428',
    success: '#2E6A52',
    warning: '#9A6318',
    danger: '#A63A2C',
    button: '#7A5428',
    buttonText: '#FFFFFF',
  });
  assert.notEqual(style['--island-ink'], '#000000', 'ink must not collapse to pure black');
  assert.notEqual(style['--island-muted'], '#000000', 'muted must not collapse to pure black');
  assert.notEqual(style['--island-brass'], '#000000', 'accent must not collapse to pure black');
  assert.notEqual(style['--palette-success'], '#000000', 'success must preserve green hue');
  assert.notEqual(style['--palette-warning'], '#000000', 'warning must preserve amber hue');
  assert.notEqual(style['--palette-danger'], '#000000', 'danger must preserve red hue');
  // 选中底色会被保护提升，同时主表面仍保留清晰层次
  assert.notEqual(style['--island-ink'], style['--island-muted'], 'ink and muted must remain visually distinct');
});
