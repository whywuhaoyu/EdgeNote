const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

function load(name, dependencies = {}) {
  const file = path.resolve(__dirname, '../src', name + '.ts');
  const compiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  const source = new Module(file, module);
  source.filename = file;
  source.paths = module.paths;
  const loadDependency = source.require.bind(source);
  source.require = id => dependencies[id] ?? loadDependency(id);
  source._compile(compiled, file);
  return source.exports;
}

const { parseQuickReminder } = load('quick-reminder', { './calendar-utils': load('calendar-utils') });
const wednesday = new Date(2026, 10, 18, 12);
const choice = (date, time) => ({ date, time });
const expected = (title, ...choices) => ({ title, choices });

for (const [input, result] of [
  ['明早九点提醒我提交报价', expected('提交报价', choice('2026-11-19', '09:00'))],
  ['请提醒我：明早九点半，提交Ａ类报价', expected('提交Ａ类报价', choice('2026-11-19', '09:30'))],
  ['明天15:30 跟进客户', expected('跟进客户', choice('2026-11-19', '15:30'))],
  ['明天下午3点提醒同事帮我取件', expected('提醒同事帮我取件', choice('2026-11-19', '15:00'))],
  ['明天，下午三点开会', expected('开会', choice('2026-11-19', '15:00'))],
  ['下午3点提醒同事帮我取件', expected('提醒同事帮我取件', choice('2026-11-18', '15:00'))],
  ['15:30 跟进客户', expected('跟进客户', choice('2026-11-18', '15:30'))],
  ['三点提醒我发邮件', expected('发邮件', choice('2026-11-18', '15:00'))],
  ['后天下午两点一刻提醒我准备材料', expected('准备材料', choice('2026-11-20', '14:15'))],
  ['今晚上七点三刻取快递', expected('取快递', choice('2026-11-18', '19:45'))],
  ['明天凌晨十二点十分发车', expected('发车', choice('2026-11-19', '00:10'))],
  ['明早九点零五分发通知', expected('发通知', choice('2026-11-19', '09:05'))],
  ['明天九点开会', expected('开会', choice('2026-11-19', '09:00'), choice('2026-11-19', '21:00'))],
  ['本周五16:00 对账', expected('对账', choice('2026-11-20', '16:00'))],
  ['下周五９：０５ 对账', expected('对账', choice('2026-11-27', '09:05'))],
  ['周五19:00 对账', expected('对账', choice('2026-11-20', '19:00'), choice('2026-11-27', '19:00'))],
  ['周三九点 对账', expected('对账', choice('2026-11-18', '21:00'), choice('2026-11-25', '09:00'), choice('2026-11-25', '21:00'))],
  ['周三09:00 对账', expected('对账', choice('2026-11-25', '09:00'), choice('2026-12-02', '09:00'))],
  ['2026-12-01 08:15 提交报告', expected('提交报告', choice('2026-12-01', '08:15'))],
  ['今早九点取快递', expected('取快递')],
  ['今天12:00 取快递', expected('取快递')],
  ['本周一九点对账', expected('对账')],
  ['今天24:00取快递', expected('取快递')],
  ['明早九点六十分取快递', expected('取快递')],
  ['明早下午三点取快递', expected('取快递')],
  ['2027-02-29 09:00 对账', expected('对账')],
  ['明天提醒我提交报价', expected('提交报价')],
  ['明天下午提醒我提交报价', expected('提交报价')],
  ['明天9:300提醒我提交报价', expected('提交报价')],
  ['明天08:005，提醒我开会', expected('开会')],
  ['明天9:5提醒我开会', expected('开会', choice('2026-11-19', '09:05'))],
  ['明早九点十五分钟提醒我开会', expected('开会', choice('2026-11-19', '09:15'))],
  ['请提醒我提交报价', expected('提交报价')],
  ['下周五，提醒我：提交报价', expected('提交报价')],
  ['提交报价，明早九点提醒我', expected('提交报价')],
  ['提交报价，明天下午提醒我', expected('提交报价')],
  ['客户提醒我提交报价', null],
  ['提交报价，明天客户提醒我', null],
  ['明天提交报价', null],
  ['明早九点', null],
  ['https://example.com/明天九点发邮件', null],
  ['明早九点.docx', null],
  ['明天9:300发邮件', null],
  ['明天9:5号楼送材料', null],
  ['明天九点5发送', null],
  ['三点意见需要汇总', null],
  ['15:30:47 日志', null],
  ['明早九点 5号楼送材料', expected('5号楼送材料', choice('2026-11-19', '09:00'))],
  ['半小时后提醒我看锅', expected('看锅', choice('2026-11-18', '12:30'))],
  ['45分钟后复盘会议纪要', expected('复盘会议纪要', choice('2026-11-18', '12:45'))],
  ['两小时后回拨电话', expected('回拨电话', choice('2026-11-18', '14:00'))],
  ['12月1日 08:15 提交报告', expected('提交报告', choice('2026-12-01', '08:15'))]
]) {
  assert.deepEqual(parseQuickReminder(input, wednesday), result, input);
}

assert.deepEqual(parseQuickReminder('明早八点领取材料', new Date(2026, 11, 31, 20)),
  expected('领取材料', choice('2027-01-01', '08:00')));
console.log('通过 49 项中文快记时间识别检查。');
