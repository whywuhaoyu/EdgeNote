const assert = require('node:assert/strict');

const up = 'matrix(-1, 0, 0, -1, 0, 0)';

function pickerIndicator(picker) {
  return picker.evaluate(node => {
    const indicator = node.previousElementSibling;
    const style = getComputedStyle(indicator);
    return { open: node.matches(':open'), angle: style.transform, seconds: parseFloat(style.transitionDuration) };
  });
}

async function observePickerTransition(picker) {
  await picker.evaluate(node => {
    const arrow = node.previousElementSibling;
    delete arrow.dataset.qaTransformSample;
    function sample(event) {
      if (event.propertyName !== 'transform') return;
      arrow.removeEventListener('transitionrun', sample);
      const transition = arrow.getAnimations().find(animation => animation.transitionProperty === 'transform');
      if (!transition) return;
      const duration = transition.effect.getComputedTiming().duration;
      // Sample explicit progress so backgrounded WebViews or slower machines do not miss the frame.
      transition.pause();
      transition.currentTime = duration / 2;
      const angle = getComputedStyle(arrow).transform;
      arrow.dataset.qaTransformSample = JSON.stringify({
        open: node.matches(':open'), duration, angle, sine: new DOMMatrixReadOnly(angle === 'none' ? undefined : angle).b,
      });
      transition.play();
    }
    arrow.addEventListener('transitionrun', sample);
  });
}

async function assertPickerMotion(picker, keyboard, wait, label, shot) {
  await picker.focus();
  assert.deepEqual(await pickerIndicator(picker), { open: false, angle: 'none', seconds: .15 }, label + '聚焦时箭头仍朝下');
  const initial = await picker.inputValue();
  const checkSample = async open => {
    const sample = await wait(() => picker.evaluate(node => {
      const value = node.previousElementSibling.dataset.qaTransformSample;
      return value && JSON.parse(value);
    }), label + (open ? '展开' : '收起') + '动画中间帧');
    assert.equal(sample.open, open, label + '动画与原生列表同步');
    assert.equal(sample.duration, 150, label + '箭头过渡时长');
    assert.ok(Math.abs(sample.sine) > .1, label + '旋转应经过中间角度，实际 ' + sample.angle);
    await wait(async () => {
      const actual = await pickerIndicator(picker);
      return actual.open === open && actual.angle === (open ? up : 'none');
    }, label + (open ? '展开朝上' : '收起恢复朝下'));
  };

  await observePickerTransition(picker);
  await picker.click();
  await checkSample(true);
  if (shot) await shot();
  await observePickerTransition(picker);
  await keyboard.press('Escape');
  await checkSample(false);
  assert.equal(await picker.inputValue(), initial, label + '取消后仍保留已选项');
}

async function verifyCaretMotion({ bench, state, change, wait, shot, pass }) {
  const sort = bench.getByRole('combobox', { name: '排序', exact: true });
  await assertPickerMotion(sort, bench.keyboard, wait, '列表排序', () => shot(bench, 'sort-caret-open'));
  await sort.press('Alt+ArrowDown');
  await wait(async () => (await pickerIndicator(sort)).open, '用键盘展开原生列表');
  await bench.keyboard.press('Escape');
  await wait(async () => {
    const indicator = await pickerIndicator(sort);
    return !indicator.open && indicator.angle === 'none';
  }, '用键盘关闭原生列表');
  pass('工作台排序保留原生鼠标和键盘操作，展开和收起均经过实际旋转中间帧');

  const preset = bench.getByRole('combobox', { name: '纸墨预设', exact: true });
  await assertPickerMotion(preset, bench.keyboard, wait, '纸墨预设');
  await bench.getByRole('button', { name: '新建纸笺', exact: true }).click();
  const editor = bench.getByRole('dialog', { name: '新建纸笺', exact: true });
  await assertPickerMotion(editor.getByRole('combobox', { name: '归属分类', exact: true }), bench.keyboard, wait, '新建纸笺归属分类');
  await assertPickerMotion(editor.getByRole('combobox', { name: '优先级', exact: true }), bench.keyboard, wait, '新建纸笺优先级');
  const plan = editor.locator('summary.paper-disclosure').filter({ hasText: '截止与提醒' });
  const fold = () => plan.evaluate(node => {
    const icon = getComputedStyle(node, '::after');
    return {
      open: node.parentElement.open, image: icon.maskImage,
      expand: icon.getPropertyValue('--paper-expand').trim(),
      collapse: icon.getPropertyValue('--paper-collapse').trim(),
    };
  });
  const showsFoldMark = async expectedOpen => {
    const icon = await fold();
    const mark = expectedOpen ? icon.collapse : icon.expand;
    return icon.open === expectedOpen && mark !== '' && icon.image === mark;
  };
  assert(await showsFoldMark(false), '收起的编辑区标题显示加号');
  await plan.press('Space');
  await wait(() => showsFoldMark(true), '键盘展开编辑区时显示减号');
  await plan.press('Space');
  await wait(() => showsFoldMark(false), '键盘收起编辑区时重新显示加号');
  await editor.getByRole('button', { name: '取消', exact: true }).click();
  pass('新建纸笺的原生下拉随开合旋转，截止与提醒折叠栏随键盘切换加号和减号');

  await bench.getByRole('button', { name: '设置', exact: true }).click();
  await bench.getByRole('tab', { name: '停靠', exact: true }).click();
  const speed = bench.getByRole('combobox', { name: '收起速度', exact: true });
  await assertPickerMotion(speed, bench.keyboard, wait, '事务岛收起速度');
  const monitor = bench.getByRole('button', { name: '目标显示器', exact: true });
  await wait(() => monitor.isEnabled(), '隔离桌面的显示器选择已加载');
  const monitorAngle = () => monitor.evaluate(node => getComputedStyle(node, '::after').transform);
  assert.equal(await monitorAngle(), 'none');
  await monitor.click();
  await wait(async () => await monitorAngle() === up && await monitor.getAttribute('aria-expanded') === 'true',
    '显示器弹层展开后箭头朝上');
  await bench.keyboard.press('Escape');
  await wait(async () => await monitorAngle() === 'none' && await monitor.getAttribute('aria-expanded') === 'false',
    '显示器弹层收起后箭头朝下');
  pass('纸墨预设、事务岛速度和自定义显示器选择器跟随开合状态');

  const settings = (await state()).data.settings;
  await change(bench, { type: 'setSettings', settings: { ...settings, reducedMotion: true } });
  const duration = async label => {
    await wait(async () => (await pickerIndicator(speed)).seconds <= .001, label + '与箭头同步');
    await speed.click();
    await wait(async () => {
      const indicator = await pickerIndicator(speed);
      return indicator.open && indicator.angle === up;
    }, label + '下仍能正确展开');
    await bench.keyboard.press('Escape');
    await wait(async () => {
      const indicator = await pickerIndicator(speed);
      return !indicator.open && indicator.angle === 'none';
    }, label + '下仍能正确收起');
  };
  await duration('应用减少动效');
  await change(bench, { type: 'setSettings', settings });
  await wait(async () => (await pickerIndicator(speed)).seconds === .15, '已恢复应用动效');
  await bench.emulateMedia({ reducedMotion: 'reduce' });
  await duration('系统减少动效');
  await bench.emulateMedia({ reducedMotion: null, forcedColors: 'active' });
  assert.deepEqual(await speed.evaluate(node => ({
    appearance: getComputedStyle(node).appearance,
    indicator: getComputedStyle(node.previousElementSibling).display,
  })), { appearance: 'auto', indicator: 'none' }, '高对比度下使用系统的下拉箭头');
  await bench.emulateMedia({ reducedMotion: 'no-preference', forcedColors: null });
  pass('系统和应用减少动效均即时更新箭头方向，系统高对比度保留原生下拉样式');

  await bench.getByRole('tab', { name: '外观', exact: true }).click();
  await bench.getByRole('group', { name: '外观对象', exact: true }).getByRole('button', { name: '字体', exact: true }).click();
  for (const label of ['中文字体', '英文字体']) {
    await assertPickerMotion(bench.getByRole('combobox', { name: label, exact: true }), bench.keyboard, wait, label);
  }
  await bench.getByRole('button', { name: '返回纸笺中心', exact: true }).click();
  await bench.getByRole('navigation', { name: '纸笺中心导航', exact: true }).getByRole('button', { name: '月历', exact: true }).click();
  await bench.getByTestId('calendar-settings').click();
  await assertPickerMotion(bench.getByTestId('calendar-week-start'), bench.keyboard, wait, '月历周起始日');
  await assertPickerMotion(bench.getByTestId('calendar-category'), bench.keyboard, wait, '月历分类');
  pass('字体设置与内嵌月历下拉打开、取消后均正确更新箭头，取消时保留选项');
}

module.exports = { assertPickerMotion, pickerIndicator, verifyCaretMotion };
