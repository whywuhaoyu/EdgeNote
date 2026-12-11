const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const moduleCache = new Map();
function loadTsModule(relativePath) {
  const fullPath = path.resolve(__dirname, '..', relativePath);
  if (moduleCache.has(fullPath)) return moduleCache.get(fullPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const mod = { exports: {} };
  moduleCache.set(fullPath, mod.exports);
  const localRequire = (specifier) => {
    if (specifier.startsWith('.')) {
      const candidate = path.resolve(path.dirname(fullPath), `${specifier}.ts`);
      if (fs.existsSync(candidate)) return loadTsModule(path.relative(path.join(__dirname, '..'), candidate));
    }
    return require(specifier);
  };
  const fn = new Function('exports', 'require', 'module', outputText);
  fn(mod.exports, localRequire, mod);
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

test('supports 4 personas, growth levels, custom proactive intervals, sedentary rest, and quiet hours', () => {
  assert.equal(companion.SPIRIT_PERSONAS.length, 4);
  assert.equal(companion.SPIRIT_ACCESSORIES.length, 10);

  const lv1 = companion.resolveSpiritLevel({ totalCompleted: 0, totalFocusMinutes: 0, totalPets: 0 });
  assert.equal(lv1.level, 1);
  assert.equal(lv1.title, '初砚纸灵');

  const lv3 = companion.resolveSpiritLevel({ totalCompleted: 20, totalFocusMinutes: 100, totalPets: 10 });
  assert.equal(lv3.level, 3);
  assert.equal(lv3.title, '案头知己');

  // 跨午夜免打扰时段 22:30 - 08:00
  const quietCfg = { quietHoursEnabled: true, quietStart: '22:30', quietEnd: '08:00' };
  assert.equal(companion.isInQuietHours(new Date('2026-12-10T23:15:00'), quietCfg), true);
  assert.equal(companion.isInQuietHours(new Date('2026-12-10T07:45:00'), quietCfg), true);
  assert.equal(companion.isInQuietHours(new Date('2026-12-10T10:00:00'), quietCfg), false);
  // 日间免打扰时段 12:00 - 13:30
  assert.equal(companion.isInQuietHours(new Date('2026-12-10T12:30:00'), { quietHoursEnabled: true, quietStart: '12:00', quietEnd: '13:30' }), true);

  // 免打扰期间不主动冒泡
  const mutedRes = companion.evaluateProactiveSpiritSpeech(
    baseCtx({
      now: new Date('2026-12-10T23:15:00'),
      overdueCount: 2,
      firstOverdueTitle: '发周报',
      proactiveConfig: quietCfg,
    }),
    companion.createSpiritMemory(),
  );
  assert.equal(mutedRes, null);

  // 自定义临期提前 30 分钟 + 毒舌性格 + 自定义气泡时长
  const customDue = companion.evaluateProactiveSpiritSpeech(
    baseCtx({
      now: new Date('2026-12-10T09:00:00'),
      persona: 'strict',
      proactiveConfig: { dueSoonMinutes: 30, bubbleDurationSeconds: 10 },
      nextReminder: { key: 'x/2026-12-10', title: '开评审会', atMs: new Date('2026-12-10T09:26:00').getTime() },
    }),
    companion.createSpiritMemory(),
  );
  assert.equal(customDue.speech.kind, 'due-soon');
  assert.equal(customDue.speech.durationMs, 11500);
  assert.match(customDue.speech.title, /只剩 26 分钟.*快搞定/);

  // 逾期复催设为 0（仅提醒一次）不会对同一逾期签名重复催促
  const onceCfg = { overdueIntervalMinutes: 0, minGapMinutes: 1 };
  const once1 = companion.evaluateProactiveSpiritSpeech(
    baseCtx({ overdueCount: 1, firstOverdueTitle: '核对报表', proactiveConfig: onceCfg }),
    companion.createSpiritMemory(),
  );
  assert.equal(once1.speech.kind, 'overdue');
  const once2 = companion.evaluateProactiveSpiritSpeech(
    baseCtx({
      now: new Date('2026-12-10T11:30:00'),
      overdueCount: 1,
      firstOverdueTitle: '核对报表',
      proactiveConfig: { ...onceCfg, greeting: false },
    }),
    once1.nextMemory,
  );
  assert.equal(once2, null);

  // 久坐喝水关怀触发
  const restRes = companion.evaluateProactiveSpiritSpeech(
    baseCtx({
      persona: 'cheerful',
      activeWorkMs: 46 * 60_000,
      proactiveConfig: { rest: true, restIntervalMinutes: 45, greeting: false, weather: false },
    }),
    companion.createSpiritMemory(),
  );
  assert.equal(restRes.speech.kind, 'rest');
  assert.match(restRes.speech.title, /45 分钟/);
});

test('supports custom spirit name, companion days, milestones, hourly chime, level-up and pet combos', () => {
  assert.equal(companion.resolveSpiritName(''), '纸灵');
  assert.equal(companion.resolveSpiritName('  小墨  '), '小墨');
  assert.equal(companion.resolveSpiritName('一二三四五六七八九十十一'), '一二三四五六七八九十');

  const days = companion.resolveSpiritCompanionDays(
    { firstActiveDate: '2026-12-01' },
    new Date('2026-12-10T10:00:00'),
  );
  assert.equal(days, 10);

  const stamps = companion.resolveSpiritMilestones(
    { totalCompleted: 12, totalFocusMinutes: 65, totalPets: 5, firstActiveDate: '2026-12-01' },
    true,
  );
  assert.equal(stamps.length, 5);
  assert.equal(stamps.find(s => s.id === 'meet')?.unlocked, true);
  assert.equal(stamps.find(s => s.id === 'diligent')?.unlocked, true);
  assert.equal(stamps.find(s => s.id === 'flow')?.unlocked, true);
  assert.equal(stamps.find(s => s.id === 'bond')?.unlocked, false);
  assert.equal(stamps.find(s => s.id === 'master')?.unlocked, false);

  // 整点报时仅在 00-05 分内触发一次，并带自定义昵称署名
  const chimeRes = companion.evaluateProactiveSpiritSpeech(
    baseCtx({
      now: new Date('2026-12-10T15:02:00'),
      spiritName: '团子',
      persona: 'cheerful',
      proactiveConfig: { hourlyChime: true, greeting: false, weather: false },
    }),
    companion.createSpiritMemory(),
  );
  assert.equal(chimeRes.speech.kind, 'hourly-chime');
  assert.equal(chimeRes.speech.meta, '团子 · 整点报时');
  assert.match(chimeRes.speech.title, /下午 3 点/);

  const repeatChime = companion.evaluateProactiveSpiritSpeech(
    baseCtx({
      now: new Date('2026-12-10T15:04:00'),
      spiritName: '团子',
      proactiveConfig: { hourlyChime: true, greeting: false, weather: false, minGapMinutes: 1 },
    }),
    chimeRes.nextMemory,
  );
  assert.equal(repeatChime, null);

  // 升级祝贺与连摸 3/5 次彩蛋
  const lv2 = companion.resolveSpiritLevel({ totalCompleted: 10, totalFocusMinutes: 0, totalPets: 0 });
  const lvSpeech = companion.buildLevelUpSpeech(lv2, 1000, 'strict', 6, '小墨');
  assert.equal(lvSpeech.kind, 'level-up');
  assert.equal(lvSpeech.meta, '小墨 · 成长进阶');
  assert.match(lvSpeech.title, /Lv\.2/);

  const combo3 = companion.buildPetSpeech(baseCtx({ spiritName: '小墨', persona: 'strict' }), 2000, 3, 3);
  assert.equal(combo3.mood, 'pout');
  assert.equal(combo3.meta, '小墨 · 开心贴贴');

  const combo5 = companion.buildPetSpeech(baseCtx({ spiritName: '小墨', persona: 'cheerful' }), 3000, 5, 5);
  assert.equal(combo5.mood, 'star');
  assert.match(combo5.meta, /连摸彩蛋 ×5/);

  // 4 种性格午安与预览语库各不相同
  const noonTitles = new Set(['scholar', 'cheerful', 'concise', 'strict'].map(persona => (
    companion.evaluateProactiveSpiritSpeech(
      baseCtx({ now: new Date('2026-12-10T12:30:00'), persona, proactiveConfig: { weather: false } }),
      companion.createSpiritMemory(),
    )?.speech.title
  )));
  assert.equal(noonTitles.size, 4);

  const samples = companion.buildSpiritPreviewSamples('strict', '小墨');
  assert.ok(samples.length >= 5);
  assert.ok(samples.every(s => s.meta.startsWith('小墨 · ')));
});

test('humanized task hover speech and idle thought bubble format speaker, persona copy, and metadata', () => {
  const ctx = baseCtx({ spiritName: '团子', persona: 'cheerful' });
  const normal = companion.buildSpiritTaskHoverSpeech(ctx, {
    subjectTitle: '先完成小红书后台账号注册',
    scheduleMeta: '今日 17:00 · 还有 8 时 45 分',
    countText: '今日 2 项',
  });
  assert.equal(normal.speaker, '团子 · 记挂着');
  assert.match(normal.title, /小红书后台账号注册/);
  assert.equal(normal.meta, '今日 17:00 · 还有 8 时 45 分');
  assert.equal(normal.countText, '今日 2 项 · 单击展开处理');

  const focused = companion.buildSpiritTaskHoverSpeech(baseCtx({ spiritName: '小墨', persona: 'strict' }), {
    subjectTitle: '核对季度报表',
    focused: true,
    scheduleMeta: '剩余 18 分钟',
  });
  assert.equal(focused.speaker, '小墨 · 陪你专注');
  assert.match(focused.title, /别分心/);

  const urgent = companion.buildSpiritTaskHoverSpeech(baseCtx({ spiritName: '小墨', persona: 'concise' }), {
    subjectTitle: '提交周报',
    urgent: true,
    scheduleMeta: '已逾期 · 今日 11:15',
  });
  assert.equal(urgent.speaker, '小墨 · 急事提醒');
  assert.match(urgent.title, /紧急待办/);

  const idle = companion.buildIdleSpiritHoverSummary(baseCtx({
    spiritName: '团子',
    persona: 'scholar',
    doneTodayCount: 3,
    lunar: { lunarDate: '十一月初二' },
    weather: {
      city: '丰台区', resolvedName: '丰台区', temperature: 14, apparentTemperature: 13,
      tempMin: 9, tempMax: 16, precipitationProbability: 10, weatherCode: 0,
      condition: '晴', kind: 'clear', advice: '', fetchedAt: 0,
    },
  }));
  assert.equal(idle.speaker, '团子 · 悠闲守候');
  assert.equal(idle.thought, true);
  assert.match(idle.title, /3 项/);
  assert.match(idle.meta, /丰台区 晴 14°C/);
  assert.match(idle.countText, /十一月初二/);
});
