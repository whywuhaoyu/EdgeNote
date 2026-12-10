const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function loadTsModule(relativePath) {
  const fullPath = path.join(__dirname, '..', relativePath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const mod = { exports: {} };
  const fn = new Function('exports', 'require', 'module', outputText);
  fn(mod.exports, require, mod);
  return mod.exports;
}

const companion = loadTsModule('src/spirit-companion.ts');

function baseCtx(overrides = {}) {
  return {
    now: new Date('2026-12-10T09:00:00'),
    todayKey: '2026-12-10',
    pendingCount: 3,
    todayCount: 2,
    doneTodayCount: 1,
    overdueCount: 0,
    focusRunning: false,
    ...overrides,
  };
}

test('triggers due-soon bubbles at 15m and 5m tiers exactly once each', () => {
  let mem = companion.createSpiritMemory();
  const dueAt = new Date('2026-12-10T09:14:00').getTime();
  const ctx15 = baseCtx({
    nextReminder: { key: 'a/2026-12-10', title: '给张总发周报', atMs: dueAt },
  });
  const first = companion.evaluateProactiveSpiritSpeech(ctx15, mem);
  assert.equal(first.speech.kind, 'due-soon');
  assert.equal(first.speech.urgent, false);
  assert.match(first.speech.title, /14 分钟/);
  mem = first.nextMemory;

  // 同一 15m 档位不会重复弹
  assert.equal(companion.evaluateProactiveSpiritSpeech(ctx15, mem), null);

  // 进入 5m 档位时再次精准提醒（即使专注中也会提示 5m 紧急档）
  const ctx5 = baseCtx({
    now: new Date('2026-12-10T09:10:00'),
    focusRunning: true,
    nextReminder: { key: 'a/2026-12-10', title: '给张总发周报', atMs: dueAt },
  });
  const urgent = companion.evaluateProactiveSpiritSpeech(ctx5, mem);
  assert.equal(urgent.speech.kind, 'due-soon');
  assert.equal(urgent.speech.urgent, true);
  assert.match(urgent.speech.title, /4 分钟/);
});

test('nudges overdue items gently with 30-minute cooldown and stays quiet during focus', () => {
  const mem = companion.createSpiritMemory();
  const ctx = baseCtx({ overdueCount: 2, firstOverdueTitle: '完成周报' });
  const focusSilent = companion.evaluateProactiveSpiritSpeech({ ...ctx, focusRunning: true }, mem);
  assert.equal(focusSilent, null);

  const first = companion.evaluateProactiveSpiritSpeech(ctx, mem);
  assert.equal(first.speech.kind, 'overdue');
  assert.equal(first.speech.mood, 'worried');
  assert.match(first.speech.title, /2 项待办已逾期/);

  const tooSoon = companion.evaluateProactiveSpiritSpeech(
    baseCtx({ now: new Date('2026-12-10T09:10:00'), overdueCount: 2, firstOverdueTitle: '完成周报' }),
    first.nextMemory,
  );
  assert.notEqual(tooSoon?.speech.kind, 'overdue');

  const afterCooldown = companion.evaluateProactiveSpiritSpeech(
    baseCtx({ now: new Date('2026-12-10T09:31:00'), overdueCount: 2, firstOverdueTitle: '完成周报' }),
    first.nextMemory,
  );
  assert.equal(afterCooldown.speech.kind, 'overdue');
});

test('weather alerts and solar-term/makeup greetings respect dedup and priority', () => {
  let mem = companion.createSpiritMemory();
  const weather = {
    city: '北京', resolvedName: '北京', temperature: 14, apparentTemperature: 13,
    tempMin: 9, tempMax: 16, precipitationProbability: 75, weatherCode: 61,
    condition: '有雨', kind: 'rain', advice: '正在下雨，出门记得带伞', fetchedAt: 0,
  };
  const weatherRes = companion.evaluateProactiveSpiritSpeech(baseCtx({ weather }), mem);
  assert.equal(weatherRes.speech.kind, 'weather');
  assert.match(weatherRes.speech.title, /带伞/);
  mem = weatherRes.nextMemory;

  // 跳过全局最短间隔后，问候语触发且带节气名
  const greetRes = companion.evaluateProactiveSpiritSpeech(
    baseCtx({
      now: new Date('2026-12-10T09:05:00'),
      weather,
      lunar: { lunarDate: '十一月初二', solarTerm: '大雪' },
      workStatus: 'makeup',
    }),
    mem,
  );
  assert.equal(greetRes.speech.kind, 'greeting');
  assert.match(greetRes.speech.title, /大雪/);
  assert.equal(greetRes.speech.meta, '纸灵 · 大雪');

  // 同一上午不再重复问候
  const repeatGreet = companion.evaluateProactiveSpiritSpeech(
    baseCtx({
      now: new Date('2026-12-10T09:30:00'),
      weather,
      lunar: { lunarDate: '十一月初二', solarTerm: '大雪' },
    }),
    greetRes.nextMemory,
  );
  assert.equal(repeatGreet, null);
});

test('task completion, all-clear, focus-done, wake, and pet speeches format cleanly', () => {
  const clear = companion.buildTaskCompleteSpeech(4, 0, 1000);
  assert.equal(clear.kind, 'all-clear');
  assert.equal(clear.mood, 'celebrate');

  const done = companion.buildTaskCompleteSpeech(2, 1, 2000);
  assert.equal(done.kind, 'task-done');

  const focus = companion.buildFocusFinishedSpeech(25, 3000);
  assert.equal(focus.kind, 'focus-done');
  assert.match(focus.title, /25 分钟/);

  const wake = companion.buildWakeSpeech(baseCtx({ overdueCount: 1 }), 4000);
  assert.equal(wake.kind, 'wake');

  const pet = companion.buildPetSpeech(baseCtx(), 5000, 2);
  assert.equal(pet.kind, 'pet');
  assert.equal(pet.mood, 'love');
});
