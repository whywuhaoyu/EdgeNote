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

const spirit = loadTsModule('src/ball-spirit.ts');

test('pickNextHoverMood never repeats the previous mood', () => {
  for (const prev of spirit.SPIRIT_HOVER_MOODS) {
    for (const r of [0, 0.25, 0.5, 0.75, 0.999]) {
      const next = spirit.pickNextHoverMood(prev, r);
      assert.notEqual(next, prev);
      assert.ok(spirit.SPIRIT_HOVER_MOODS.includes(next));
    }
  }
});

test('resolveSpiritMood maps all 9 BallScenario states and priority overrides', () => {
  assert.equal(spirit.resolveSpiritMood({ scenario: 'idle', drowsy: false, celebrating: false }), 'curious');
  assert.equal(spirit.resolveSpiritMood({ scenario: 'empty', drowsy: true, celebrating: false }), 'sleepy');
  assert.equal(spirit.resolveSpiritMood({ scenario: 'idle', interaction: 'hover', drowsy: true, celebrating: false, hoverMood: 'wink' }), 'wink');
  assert.equal(spirit.resolveSpiritMood({ scenario: 'focus', drowsy: true, celebrating: false }), 'focus');
  assert.equal(spirit.resolveSpiritMood({ scenario: 'deadline', drowsy: false, celebrating: false }), 'surprised');
  assert.equal(spirit.resolveSpiritMood({ scenario: 'due', drowsy: false, celebrating: false }), 'surprised');
  assert.equal(spirit.resolveSpiritMood({ scenario: 'overdue', drowsy: false, celebrating: false }), 'worried');
  assert.equal(spirit.resolveSpiritMood({ scenario: 'upcoming', drowsy: true, celebrating: false }), 'curious');
  assert.equal(spirit.resolveSpiritMood({ scenario: 'idle', interaction: 'pressed', drowsy: false, celebrating: false }), 'squish');
  assert.equal(spirit.resolveSpiritMood({ scenario: 'overdue', interaction: 'pressed', drowsy: false, celebrating: true }), 'celebrate');
});

test('stepSpiritSpring converges smoothly to target pose without exploding on large dt', () => {
  const initial = spirit.spiritTargetPose('curious');
  const target = spirit.spiritTargetPose('surprised', { pointerX: 0.8, pointerY: -0.5 });
  let state = spirit.createSpiritSpringState(initial);
  let pose = initial;
  for (let i = 0; i < 120; i += 1) {
    const stepped = spirit.stepSpiritSpring(state, target, i === 0 ? 1.5 : 1 / 60, 'surprised');
    state = stepped.state;
    pose = stepped.pose;
    assert.ok(Number.isFinite(pose.gazeX) && Number.isFinite(pose.openL));
  }
  assert.ok(Math.abs(pose.gazeX - target.gazeX) < 0.02);
  assert.ok(Math.abs(pose.openL - target.openL) < 0.02);
});

test('blink closes both open eyes except winking right eye and happy arcs', () => {
  const open = spirit.spiritTargetPose('curious', { blink: 0 });
  const blinking = spirit.spiritTargetPose('curious', { blink: 1 });
  assert.ok(blinking.openL < 0.2 && blinking.openR < 0.2);
  assert.ok(open.openL > 0.9);
  const happy = spirit.spiritTargetPose('happy', { blink: 1 });
  assert.equal(happy.openL, 0.82);
});

test('sculpted eyelids and mouths differentiate focus, pout, worried, smug, sleepy, dizzy and love', () => {
  const focus = spirit.spiritTargetPose('focus');
  const pout = spirit.spiritTargetPose('pout');
  const worried = spirit.spiritTargetPose('worried');
  const sleepy = spirit.spiritTargetPose('sleepy');
  const smug = spirit.spiritTargetPose('smug');
  assert.ok(focus.lidTopL > 0.15 && focus.lidTiltL > 0.5, 'focus slants eyelids inward');
  assert.ok(pout.lidTopL > 0.15 && pout.lidTiltL > 0.5, 'pout slants eyelids inward');
  assert.ok(worried.lidTopL > 0.15 && worried.lidTiltL < -0.5, 'worried tilts eyelids outward');
  assert.ok(sleepy.lidTopL > 0.45 && Math.abs(sleepy.lidTiltL) < 0.05, 'sleepy drops eyelids flat');
  assert.notEqual(smug.lidTopL, smug.lidTopR, 'smug uses asymmetric eyelids');
  assert.equal(spirit.spiritMouthForMood('focus'), 'flat');
  assert.equal(spirit.spiritMouthForMood('pout'), 'flat');
  assert.equal(spirit.spiritMouthForMood('worried'), 'frown');
  assert.equal(spirit.spiritMouthForMood('happy'), 'cat');
  assert.equal(spirit.spiritMouthForMood('celebrate'), 'grin');
  assert.equal(spirit.spiritMouthForMood('surprised'), 'openO');
  assert.equal(spirit.spiritMouthForMood('dizzy'), 'wavy');
  assert.equal(spirit.spiritMouthForMood('smug'), 'smirk');
  assert.equal(spirit.resolveSpiritMood({ scenario: 'idle', interaction: 'settled', drowsy: false, celebrating: false }), 'dizzy');
});

test('curious eyes remain symmetric across idle, upcoming, glance and pointer tracking', () => {
  const cases = [
    spirit.spiritTargetPose('curious', { scenario: 'idle' }),
    spirit.spiritTargetPose('curious', { scenario: 'upcoming' }),
    spirit.spiritTargetPose('curious', { scenario: 'idle', glanceX: 0.8, glanceY: -0.4 }),
    spirit.spiritTargetPose('curious', { scenario: 'idle', pointerX: -0.7, pointerY: 0.2 }),
    spirit.spiritTargetPose('curious', { scenario: 'idle', pointerX: 0.7, pointerY: -0.3 }),
  ];
  for (const pose of cases) {
    assert.equal(pose.openL, pose.openR, 'left and right eyes must have identical height');
    assert.equal(pose.widthL, pose.widthR, 'left and right eyes must have identical width');
  }
  assert.equal(cases[1].tilt, 0, 'upcoming resting face should stay horizontally level');
});

test('eyebrows express focus, worried, surprised, and asymmetric smug states', () => {
  const focus = spirit.spiritTargetPose('focus');
  const surprised = spirit.spiritTargetPose('surprised');
  const smug = spirit.spiritTargetPose('smug');
  assert.ok(focus.browL < -0.3 && focus.browR < -0.3);
  assert.ok(surprised.browL > 0.6 && surprised.browR > 0.6);
  assert.ok(smug.browL < 0 && smug.browR > 0.4);
});

test('evaluateSpiritCompatibility enforces 3-tier mutual exclusion and graceful degradation', () => {
  const splitMotion = {
    format: 'edgenote.ball-shell-motion', version: 3, name: '错位重组',
    states: { idle: { durationMs: 2400, frames: [{ at: 0 }, { at: 1 }], split: { axis: 'diagonal', gap: 8 } } },
  };
  const splitCompat = spirit.evaluateSpiritCompatibility({ spirit: true, shellMotion: splitMotion });
  assert.equal(splitCompat.suspendShellMotion, true);
  assert.ok(splitCompat.notices.length > 0);

  const bounceMotion = {
    format: 'edgenote.ball-shell-motion', version: 3, name: '软着陆',
    states: {
      idle: { durationMs: 2400, frames: [{ at: 0, lift: 0 }, { at: 0.5, lift: -7, scaleY: 0.8 }, { at: 1, lift: 0 }] },
      pressed: { durationMs: 180, frames: [{ at: 0 }, { at: 0.5, scaleY: 0.81 }, { at: 1 }] },
    },
  };
  const bounceCompat = spirit.evaluateSpiritCompatibility({ spirit: true, shellMotion: bounceMotion });
  assert.equal(bounceCompat.suspendShellMotion, false);
  assert.equal(bounceCompat.dampShellSquish, true);

  const imageDesign = {
    format: 'edgenote.ball-design', version: 2, name: '插画',
    layers: [{ id: 'art', geometry: { kind: 'image', x: 0, y: 0, width: 100, height: 100, png: 'data:image/png;base64,' } }],
  };
  const imageCompat = spirit.evaluateSpiritCompatibility({ spirit: true, design: imageDesign });
  assert.equal(imageCompat.suspendDesignLayers, true);

  const offCompat = spirit.evaluateSpiritCompatibility({ spirit: false, shellMotion: splitMotion, design: imageDesign });
  assert.equal(offCompat.suspendShellMotion, false);
  assert.equal(offCompat.suspendDesignLayers, false);
  assert.equal(offCompat.useSpiritMask, false);
});

test('six new moods (yawn, teary, proud, idea, vibing, peek) have distinct poses, mouths, and blink guards', () => {
  const yawnOpen = spirit.spiritTargetPose('yawn', { blink: 0 });
  const yawnBlink = spirit.spiritTargetPose('yawn', { blink: 1 });
  const teary = spirit.spiritTargetPose('teary');
  const proudOpen = spirit.spiritTargetPose('proud', { blink: 0 });
  const proudBlink = spirit.spiritTargetPose('proud', { blink: 1 });
  const idea = spirit.spiritTargetPose('idea');
  const vibingOpen = spirit.spiritTargetPose('vibing', { blink: 0 });
  const vibingBlink = spirit.spiritTargetPose('vibing', { blink: 1 });
  const peek = spirit.spiritTargetPose('peek');

  assert.equal(spirit.spiritMouthForMood('yawn'), 'yawn');
  assert.equal(spirit.spiritMouthForMood('teary'), 'wavy');
  assert.equal(spirit.spiritMouthForMood('proud'), 'smirk');
  assert.equal(spirit.spiritMouthForMood('idea'), 'openO');
  assert.equal(spirit.spiritMouthForMood('vibing'), 'cat');
  assert.equal(spirit.spiritMouthForMood('peek'), 'gentle');

  // 闭眼/眯眼型新表情在 blink=1 时不受眨眼系数二次压扁
  assert.equal(yawnBlink.openL, yawnOpen.openL);
  assert.equal(proudBlink.openL, proudOpen.openL);
  assert.equal(vibingBlink.openL, vibingOpen.openL);
  // 委屈、灵光、偷看拥有清晰区分的眉眼与歪头特征
  assert.ok(teary.lidTiltL < -0.8 && teary.browL > 0.5 && teary.sparkle > 0.5);
  assert.ok(idea.openL > 1.1 && idea.browL > 0.7 && idea.sparkle > 0.9);
  assert.ok(peek.gazeX > 0.6 && peek.tilt > 8 && peek.browR > peek.browL);
  // 悬停/发呆池已收录新表情
  assert.ok(spirit.SPIRIT_HOVER_MOODS.includes('proud'));
  assert.ok(spirit.SPIRIT_HOVER_MOODS.includes('peek'));
  assert.ok(spirit.SPIRIT_IDLE_MICRO_MOODS.includes('idea'));
  assert.ok(spirit.SPIRIT_IDLE_MICRO_MOODS.includes('vibing'));
  assert.ok(spirit.SPIRIT_IDLE_MICRO_MOODS.includes('peek'));
});

test('SPIRIT_MOOD_CATALOG exposes exact 24 unique moods including thinking, cool, and confused', () => {
  assert.equal(spirit.SPIRIT_MOOD_CATALOG.length, 24);
  const ids = new Set(spirit.SPIRIT_MOOD_CATALOG.map(item => item.id));
  const labels = new Set(spirit.SPIRIT_MOOD_CATALOG.map(item => item.label));
  assert.equal(ids.size, 24, 'all 24 mood ids must be unique');
  assert.equal(labels.size, 24, 'all 24 mood labels must be unique');
  for (const id of ['thinking', 'cool', 'confused']) {
    assert.ok(ids.has(id), `missing mood ${id}`);
  }
  for (const meta of spirit.SPIRIT_MOOD_CATALOG) {
    const pose = spirit.spiritTargetPose(meta.id);
    assert.ok(Number.isFinite(pose.openL) && Number.isFinite(pose.openR), `finite pose for ${meta.id}`);
    assert.ok(typeof spirit.spiritMouthForMood(meta.id) === 'string');
  }
  const confused = spirit.spiritTargetPose('confused');
  assert.ok(confused.openL > confused.openR + 0.3, 'confused uses distinct asymmetric eye sizes');
  const coolBlink = spirit.spiritTargetPose('cool', { blink: 1 });
  const coolOpen = spirit.spiritTargetPose('cool', { blink: 0 });
  assert.equal(coolBlink.openL, coolOpen.openL, 'cool shades do not flatten during blink');
});

test('spirit-shape-geometry defines unified 3-shape headgear & readout contract', () => {
  const geom = loadTsModule('src/spirit-shape-geometry.ts');
  const circle = geom.resolveSpiritShapeGeometry('circle');
  const rounded = geom.resolveSpiritShapeGeometry('rounded');
  const capsule = geom.resolveSpiritShapeGeometry('capsule');

  assert.equal(circle.viewWidth, 100);
  assert.equal(rounded.viewWidth, 100);
  assert.equal(capsule.viewWidth, 200);
  // 短胶囊五官与头饰恒定锚定在左侧 1:1 头像区中心 (50)，绝不横向拉伸
  assert.equal(capsule.faceCx, 50);
  assert.equal(capsule.headCx, 50);
  assert.equal(capsule.headSpan, 100);
  assert.ok(capsule.headphones.rightCupX < 102, 'capsule headphones stay on left spirit avatar');
  assert.notEqual(rounded.headphones.bandPath, circle.headphones.bandPath, 'rounded uses dedicated squircle headphone curve');

  assert.equal(geom.resolveSpiritReadoutLayout('circle', '2', false, false), 'orb');
  assert.equal(geom.resolveSpiritReadoutLayout('rounded', '99+', false, false), 'orb');
  assert.equal(geom.resolveSpiritReadoutLayout('circle', '逾期', true, false), 'pill');
  assert.equal(geom.resolveSpiritReadoutLayout('rounded', '24:59', false, true), 'pill');
  assert.equal(geom.resolveSpiritReadoutLayout('capsule', '2', false, false), 'capsule');
  assert.equal(geom.resolveSpiritReadoutLayout('capsule', undefined, false, false), 'none');
});
