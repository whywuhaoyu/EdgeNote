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

const { isCommandQuery, filterPaletteCommands } = require('../src/command-palette.ts');

test('半角 > 和中文全角 》 都能进入命令面板模式', () => {
  assert.equal(isCommandQuery('>穿透'), true);
  assert.equal(isCommandQuery('  》毛玻璃'), true);
  assert.equal(isCommandQuery('周报'), false);
});

test('支持中英文关键词匹配命令并反映当前实时状态徽标', () => {
  const ctx = {
    settings: { dock: 'float', realBackdropBlur: true, excludeFromCapture: true, islandTheme: 'graphite' },
    clickThrough: true,
    hoverPaused: false,
  };
  const clickCmds = filterPaletteCommands('>穿透', ctx);
  assert.equal(clickCmds[0].id, 'cmd-toggle-click-through');
  assert.equal(clickCmds[0].badge, '已开启');

  const acrylicCmds = filterPaletteCommands('>acrylic', ctx);
  assert.equal(acrylicCmds[0].id, 'cmd-toggle-acrylic');
  assert.equal(acrylicCmds[0].badge, '毛玻璃');

  const exportCmds = filterPaletteCommands('>obsidian', ctx);
  assert.equal(exportCmds[0].id, 'cmd-export-markdown');
});

test('支持 >待办 与 >纸笺 单行直建以及无命中指令时的兜底直建', () => {
  const taskCmds = filterPaletteCommands('>待办 下午四点确认发版单', {});
  assert.equal(taskCmds[0].action.kind, 'quickCreate');
  assert.equal(taskCmds[0].action.entryKind, 'task');
  assert.equal(taskCmds[0].action.text, '下午四点确认发版单');

  const noteCmds = filterPaletteCommands('》纸笺 接口排查关键字段记录', {});
  assert.equal(noteCmds[0].action.kind, 'quickCreate');
  assert.equal(noteCmds[0].action.entryKind, 'note');
  assert.equal(noteCmds[0].action.text, '接口排查关键字段记录');

  const fallback = filterPaletteCommands('>给张总发季度复盘邮件', {});
  assert.equal(fallback.length, 2);
  assert.equal(fallback[0].action.kind, 'quickCreate');
  assert.equal(fallback[0].action.entryKind, 'task');
});
