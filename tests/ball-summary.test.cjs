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

const { resolveBallSummary, buildBallTipCard } = require('../src/ball-summary.ts');

const nowMs = new Date('2026-12-08T10:25:00+08:00').getTime();

test('距截止超过 60 分钟（如 5时35分）时，圆球智能摘要不锁死读数，交还计数与悬停标题', () => {
  const dueAtMs = new Date('2026-12-08T16:00:00+08:00').getTime();
  const res = resolveBallSummary({
    display: 'smart',
    shape: 'circle',
    pendingCount: 6,
    hasSubject: true,
    isUpcomingFallback: false,
    floatIdleEmpty: false,
    deadlineGlance: { kind: 'deadline', label: '距截止', title: '距截止还有 5时35分', compactValue: '5时35分' },
    dueAtMs,
    nowMs,
    overdue: false,
    hasCountdown: true,
  });
  assert.equal(res.holdReadout, false);
  assert.equal(res.activity, undefined);
  assert.equal(res.scenario, 'idle');
});

test('距截止 60 分钟内进入临期倒计时保护读数', () => {
  const dueAtMs = nowMs + 38 * 60_000;
  const res = resolveBallSummary({
    display: 'smart',
    shape: 'circle',
    pendingCount: 6,
    hasSubject: true,
    isUpcomingFallback: false,
    floatIdleEmpty: false,
    deadlineGlance: { kind: 'deadline', label: '距截止', title: '距截止还有 38:00', compactValue: '38:00' },
    dueAtMs,
    nowMs,
    overdue: false,
    hasCountdown: true,
  });
  assert.equal(res.holdReadout, true);
  assert.equal(res.activity?.kind, 'deadline');
  assert.equal(res.activity?.compactValue, '38:00');
});

test('已逾期或专注进行中时始终锁定关键读数', () => {
  const overdueRes = resolveBallSummary({
    display: 'smart',
    shape: 'circle',
    pendingCount: 4,
    hasSubject: true,
    isUpcomingFallback: false,
    floatIdleEmpty: false,
    deadlinePhase: 'overdue',
    nowMs,
    overdue: true,
    hasCountdown: false,
  });
  assert.equal(overdueRes.holdReadout, true);
  assert.equal(overdueRes.activity?.compactValue, '逾期');
  assert.equal(overdueRes.scenario, 'overdue');

  const focusRes = resolveBallSummary({
    display: 'smart',
    shape: 'circle',
    pendingCount: 4,
    hasSubject: true,
    isUpcomingFallback: false,
    floatIdleEmpty: false,
    focusGlance: { kind: 'focus', label: '专注中', title: '专注中，剩余 24:15', compactValue: '24:15', progress: 0.9 },
    nowMs,
    overdue: false,
    hasCountdown: false,
  });
  assert.equal(focusRes.holdReadout, true);
  assert.equal(focusRes.activity?.kind, 'focus');
  assert.equal(focusRes.scenario, 'focus');
});

test('悬停浮卡按当前主题自动生成深浅配色与状态圆点', () => {
  const light = buildBallTipCard({
    title: '每周四完成周报发给张总',
    meta: '12/10 11:00',
    countText: '未完成 6 项',
    theme: 'warm',
    priority: 'important',
  });
  assert.equal(light.paper, '#F8F5EB');
  assert.equal(light.ink, '#252A25');
  assert.ok(light.dotColor);
  assert.match(light.border, /^#[0-9a-f]{6}$/i);

  const dark = buildBallTipCard({
    title: '五局附件上传接口问题排查',
    meta: '今日 16:00 · 还有 5时35分',
    countText: '未完成 6 项',
    theme: 'graphite',
    urgent: true,
  });
  assert.equal(dark.paper, '#242A34');
  assert.equal(dark.ink, '#F0F4FA');
  assert.equal(dark.dotColor, '#F0786C');
});
