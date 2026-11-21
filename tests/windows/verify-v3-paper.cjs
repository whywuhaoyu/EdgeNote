const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { assertPickerMotion, pickerIndicator } = require('./verify-v3-caret-motion.cjs');

function isolatedSnapshotPath() {
  const inputDesktopTest = process.argv.includes('--daily-capture-input');
  assert.match(process.env.EDGENOTE_QA_DESKTOP ?? '', inputDesktopTest ? /^Default$/ : /^EdgeNoteQA\d+$/);
  const work = fs.realpathSync(path.resolve(__dirname, '../../work'));
  const run = fs.realpathSync(process.env.EDGENOTE_QA_DIR);
  assert.equal(path.dirname(run), work);
  assert.match(path.basename(run), inputDesktopTest ? /^paid-v3-real-entry-[a-z0-9_-]+$/i : /^paid-v3-[a-z0-9_-]+$/i);
  const expected = path.join(run, 'data', 'edgenote-v3.json');
  assert.equal(fs.realpathSync(expected), expected, '隔离资料文件不得通过重解析点指向别处');
  assert.ok(fs.statSync(expected).isFile());
  return expected;
}

async function assertInlineFormat(textbox, selector, expectedText, wait) {
  await wait(() => textbox.evaluate((input, selector) => {
    const layer = input.parentElement.querySelector('.text-format-ink');
    return Boolean(layer?.querySelector(selector));
  }, selector), '格式直接出现在正文编辑区');
  const state = await textbox.evaluate((input, selector) => {
    const editor = input.parentElement;
    const layer = editor.querySelector('.text-format-ink');
    const styled = layer.querySelector(selector);
    const inputBox = input.getBoundingClientRect();
    const area = layer.getBoundingClientRect();
    const textBox = styled.getBoundingClientRect();
    return {
      text: styled.textContent,
      colored: getComputedStyle(styled).color !== getComputedStyle(input).color,
      nativeEditor: input.tagName === 'TEXTAREA' && input.getAttribute('data-text-format-live') === 'true',
      decorative: layer.getAttribute('aria-hidden') === 'true' && getComputedStyle(layer).pointerEvents === 'none',
      contained: area.left >= inputBox.left - 1 && area.top >= inputBox.top - 1 &&
        area.right <= inputBox.right + 1 && area.bottom <= inputBox.bottom + 1 &&
        textBox.width > 0 && textBox.top >= area.top - 1 && textBox.bottom <= area.bottom + 1,
      previews: editor.querySelectorAll('.text-format-preview, [aria-label="格式预览"]').length,
    };
  }, selector);
  assert.deepEqual(state, {
    text: expectedText, colored: true, nativeEditor: true, decorative: true, contained: true, previews: 0,
  });
}

async function withSnapshotSharingFailure(file, wait, action) {
  // Read/write sharing still permits disk inspection but denies the DELETE access ReplaceFileW needs.
  const command = `$ErrorActionPreference = 'Stop'
$file = [IO.File]::Open($env:EDGENOTE_QA_LOCK_TARGET, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
try { [Console]::WriteLine('LOCKED'); [void][Console]::ReadLine() }
finally { $file.Dispose() }`;
  const helper = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    env: { ...process.env, EDGENOTE_QA_LOCK_TARGET: file }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
  });
  let output = '', errors = '', startError;
  helper.stdout.on('data', chunk => { output += chunk.toString(); });
  helper.stderr.on('data', chunk => { errors += chunk.toString(); });
  helper.on('error', error => { startError = error; });
  const joined = new Promise(resolve => helper.once('close', resolve));
  let exitCode;
  try {
    await wait(() => {
      if (startError || helper.exitCode !== null) throw Error('隔离文件句柄未建立：' + (startError ?? errors));
      return /(?:^|\n)LOCKED\r?\n/.test(output);
    }, '独立进程已持有隔离资料文件的共享读句柄');
    await action();
  } finally {
    if (!helper.stdin.destroyed) helper.stdin.end();
    exitCode = await joined;
  }
  assert.equal(exitCode, 0, errors || '隔离文件句柄已正常释放');
}

async function assertOverlayPicker(picker, keyboard, wait, label) {
  const indicator = () => picker.evaluate(node => ({
    open: node.matches(':open'),
    angle: getComputedStyle(node.previousElementSibling).transform,
  }));
  const initial = await picker.inputValue();
  assert.deepEqual(await indicator(), { open: false, angle: 'none' }, label + '初始箭头朝下');
  await picker.click();
  await wait(async () => {
    const actual = await indicator();
    return actual.open && actual.angle === 'matrix(-1, 0, 0, -1, 0, 0)';
  }, label + '展开后箭头朝上');
  await keyboard.press('Escape');
  await wait(async () => {
    const actual = await indicator();
    return !actual.open && actual.angle === 'none';
  }, label + '收起后箭头恢复朝下');
  assert.equal(await picker.inputValue(), initial, label + '取消后保留已选项');
}

module.exports = async function verifyPaper({ bench, invoke, state, change, day, wait, shot, pass, getPage, probe, windowFor, visual }) {
  const search = bench.getByRole('searchbox', { name: '搜索纸笺和标签' });
  const entry = async id => (await state()).data.items.find(item => item.id === id);
  const title = '评审纪要', other = '书单', checkText = '整理本次结论';
  const card = name => bench.locator('.workbench-entry').filter({ has: bench.getByRole('button', { name, exact: true }) });
  const restored = name => bench.getByRole('button', { name: '还原：' + name });
  const openMore = async name => card(name).locator('summary.entry-menu-trigger, .entry-more summary').click();
  const list = () => bench.getByRole('button', { name: '列表', exact: true }).click();
  const geometry = () => windowFor('悬笺 · 正文编辑');
  const noteBody = page => page.getByRole('textbox', { name: '正文', exact: true });
  const noteReader = page => page.locator('.note-body-reader');
  const noteFor = id => wait(() => bench.context().pages().find(page => {
    const params = new URL(page.url()).searchParams;
    return params.get('view') === 'note' && params.get('id') === id;
  }), '打开指定事项的原生独立便签');
  let note;
  try {
    await bench.getByRole('button', { name: '纸笺看板', exact: true }).click();
    const pin = bench.getByRole('button', { name: '纸笺中心置顶' });
    const pinBackground = await pin.evaluate(node => getComputedStyle(node).backgroundColor);
    assert.equal(await pin.getAttribute('aria-pressed'), 'false');
    await pin.click();
    await wait(() => (probe('info', windowFor('悬笺 · 纸笺中心').hwnd).exStyle & 8) !== 0, '工作台原生窗口置顶');
    await wait(async () => await pin.getAttribute('aria-pressed') === 'true', '同步显示已置顶');
    assert.equal(await pin.getAttribute('title'), '取消置顶');
    assert.notEqual(await pin.evaluate(node => getComputedStyle(node).backgroundColor), pinBackground);
    if (visual) await shot(bench, 'workbench-pin-active');
    await pin.click();
    await wait(() => (probe('info', windowFor('悬笺 · 纸笺中心').hwnd).exStyle & 8) === 0, '取消原生纸笺中心置顶');
    await wait(async () => await pin.getAttribute('aria-pressed') === 'false', '同步回到未置顶');
    await bench.getByRole('button', { name: '全部纸笺', exact: true }).click();
    for (const date of [day(-1), day()]) await change(bench, { type: 'setDone', id: 'repeat-two', date, done: false });
    await bench.getByRole('button', { name: '今日与逾期', exact: true }).click();
    await bench.getByRole('heading', { name: '今日与逾期', exact: true }).waitFor();
    assert.equal(await bench.locator('article[data-entry-id^="backlog-"]').count(), 0);
    assert.equal(await bench.locator('article[data-entry-id="repeat-two"]').count(), 2);
    await bench.getByRole('button', { name: '今日纸笺', exact: true }).click();
    const periods = bench.locator('article[data-entry-id="repeat-two"]');
    await wait(async () => await periods.count() === 2, '工作台今日列表按原期日显示两条');
    const firstPeriod = periods.and(bench.locator(`[data-occurrence="${day(-1)}"]`));
    const secondPeriod = periods.and(bench.locator(`[data-occurrence="${day()}"]`));
    await firstPeriod.locator('.entry-open').press('Enter');
    const occurrenceEditor = bench.getByRole('form', { name: '编辑纸笺', exact: true });
    await occurrenceEditor.waitFor();
    const scheduleEditor = bench.getByRole('dialog', { name: /^设置提醒与周期规则/ });
    assert.equal(await scheduleEditor.count(), 0);
    await occurrenceEditor.getByRole('button', { name: '调整本次排期', exact: true }).waitFor();
    assert.equal(await occurrenceEditor.getByRole('textbox', { name: '截止日期', exact: true }).count(), 0);
    assert.equal(await firstPeriod.getAttribute('data-editing'), 'true');
    assert.equal(await firstPeriod.locator('.entry-open').getAttribute('aria-current'), 'true');
    assert.equal(await secondPeriod.getAttribute('data-editing'), null, '同一事项的另一期不应被误标');
    await secondPeriod.locator('.entry-open').press('Enter');
    assert.equal(await secondPeriod.getAttribute('data-editing'), 'true', '未改动时可切到另一期对应的行');
    await occurrenceEditor.getByRole('button', { name: '关闭编辑', exact: true }).click();
    await occurrenceEditor.waitFor({ state: 'hidden' });
    await firstPeriod.locator('.entry-more > summary').click();
    await firstPeriod.getByRole('button', { name: '调整本次排期', exact: true }).click();
    await scheduleEditor.waitFor();
    await scheduleEditor.getByRole('button', { name: '关闭编辑', exact: true }).click();
    await scheduleEditor.waitFor({ state: 'hidden' });
    assert.equal(await firstPeriod.getAttribute('data-editing'), null, '放弃编辑后取消高亮');
    for (const date of [day(-1), day()]) {
      await periods.and(bench.locator(`[data-occurrence="${date}"]`)).getByRole('checkbox').click();
      await wait(async () => (await entry('repeat-two')).completedDates.includes(date), '单独完成原期日 ' + date);
    }
    pass('工作台今日页中移到同一天的两个期次可分别识别与完成');
    await bench.getByRole('button', { name: '纸笺看板', exact: true }).click();
    await search.fill(title);
    const originalText = (await entry('paper-a')).text;
    const cardBorder = await card(title).evaluate(node => getComputedStyle(node).borderTopColor);
    await card(title).getByRole('button', { name: title, exact: true }).evaluate(button => {
      const frames = [];
      const request = window.requestAnimationFrame;
      window.requestAnimationFrame = callback => { frames.push(callback); return 0; };
      window.releaseEditorFrames = () => {
        window.requestAnimationFrame = request;
        return new Promise(resolve => request.call(window, time => {
          frames.forEach(callback => callback(time));
          resolve();
        }));
      };
      button.click();
    });
    const editor = bench.getByRole('form', { name: '编辑纸笺', exact: true });
    const extras = editor.locator('details.entry-editor-disclosure').filter({
      has: bench.getByText('标签、清单与附件', { exact: true }),
    });
    const tags = extras.getByRole('textbox', { name: '添加标签' });
    const addTag = extras.getByRole('button', { name: '确认添加标签' });
    const checkInput = extras.getByRole('textbox', { name: '新清单项' });
    const addCheck = extras.getByRole('button', { name: '添加清单项', exact: true });
    try {
      assert.equal(await extras.getAttribute('open'), null, '标签与清单默认收起');
      const summary = extras.locator('summary');
      assert.equal(await summary.evaluate(node => getComputedStyle(node, '::after').transform), 'matrix(0, -1, 1, 0, 0, 0)');
      assert.equal(await summary.evaluate(node => getComputedStyle(node, '::after').width), '18px');
      await summary.press('Enter');
      assert.notEqual(await extras.getAttribute('open'), null, '键盘可展开标签与清单');
      await tags.focus();
    } finally {
      await bench.evaluate(() => window.releaseEditorFrames());
    }
    assert.ok(await tags.evaluate(node => node === document.activeElement),'编辑器的延迟聚焦不应抢走已聚焦的标签框');
    const summary = extras.locator('summary');
    const disclosureArrow = () => summary.evaluate(node => getComputedStyle(node, '::after').transform);
    await wait(async () => await disclosureArrow() === 'matrix(1, 0, 0, 1, 0, 0)', '展开时箭头朝下');
    await summary.click();
    await wait(async () => await disclosureArrow() === 'matrix(0, -1, 1, 0, 0, 0)', '点击收起后箭头恢复朝右');
    assert.equal(await extras.getAttribute('open'), null);
    await summary.press('Enter');
    await wait(async () => await disclosureArrow() === 'matrix(1, 0, 0, 1, 0, 0)', '再次展开时箭头朝下');
    await tags.focus();
    assert.deepEqual(await tags.evaluate(node => ({
      border: getComputedStyle(node).borderTopWidth, inputOutline: getComputedStyle(node).outlineStyle,
      fieldOutline: getComputedStyle(node.parentElement).outlineStyle,
    })), { border: '0px', inputOutline: 'none', fieldOutline: 'solid' }, '标签输入只由外层绘制焦点');
    const tagBox = await tags.locator('..').boundingBox();
    const checkBox = await checkInput.locator('..').boundingBox();
    assert.ok(tagBox && checkBox && Math.abs(tagBox.x - checkBox.x) < 1 && Math.abs(tagBox.width - checkBox.width) < 1,
      '标签与清单的录入控件上下对齐');
    assert.equal(await addTag.isEnabled(), false);
    assert.equal(await addCheck.isEnabled(), false);
    await shot(bench, 'workbench-tag-field');
    await card(title).locator('.entry-editing-mark', { hasText: '编辑中' }).waitFor();
    assert.equal(await card(title).locator('.entry-open').getAttribute('aria-current'), 'true');
    await wait(() => card(title).evaluate((node, previous) => getComputedStyle(node).borderTopColor !== previous, cardBorder),
      '编辑框聚焦时来源卡片仍有强调色边框');
    if (visual) {
      await search.clear();
      await card(title).scrollIntoViewIfNeeded();
      assert.equal(await card(other).getAttribute('data-editing'), null);
      await shot(bench, '08-workbench-editing-state');
      await search.fill(title);
    }
    await tags.fill('讨论，样式审查，讨论');
    await addTag.click();
    assert.equal(await tags.inputValue(), '');
    assert.ok(await tags.evaluate(node => node === document.activeElement), '添加标签后可以接着输入');
    assert.equal(await editor.getByRole('button', { name: '移除标签：讨论', exact: true }).count(), 1);
    await editor.getByRole('button', { name: '移除标签：样式审查', exact: true }).click();
    await tags.fill('键盘添加');
    await tags.press('Enter');
    await editor.getByRole('button', { name: '移除标签：键盘添加', exact: true }).waitFor();
    await editor.getByRole('button', { name: '移除标签：键盘添加', exact: true }).click();
    const closeEditor = editor.getByRole('button', { name: '关闭编辑', exact: true });
    await closeEditor.click();
    const confirmation = bench.getByRole('dialog', { name: '放弃当前草稿', exact: true });
    await confirmation.waitFor();
    assert.equal(await confirmation.getByRole('button', { name: '取消', exact: true }).evaluate(node => node === document.activeElement), true);
    await shot(bench, '08-workbench-confirmation');
    await bench.keyboard.press('Escape');
    await confirmation.waitFor({ state: 'hidden' });
    assert.equal(await closeEditor.evaluate(node => node === document.activeElement), true);
    await editor.getByRole('button', { name: '移除标签：讨论', exact: true }).waitFor();
    await checkInput.fill(checkText);
    await checkInput.press('Enter');
    const temporaryCheck = '待移除的核对项';
    await checkInput.fill(temporaryCheck);
    await addCheck.press('Space');
    assert.ok(await checkInput.evaluate(node => node === document.activeElement), '添加清单项后可以接着输入');
    await extras.getByRole('button', { name: '移除清单项：' + temporaryCheck }).click();
    if (visual) {
      await extras.evaluate(node => node.scrollIntoView({ block: 'center' }));
      await shot(bench, 'workbench-tags-checklist-open');
    }
    await editor.getByRole('combobox', { name: '优先级', exact: true }).selectOption('important');
    const richDraft = editor.getByRole('textbox', { name: '纸笺内容', exact: true });
    await richDraft.evaluate(input => { input.focus(); const start = input.value.indexOf('\n') + 1; input.setSelectionRange(start, start + 4); });
    await richDraft.press('Control+b');
    await richDraft.press('Control+i');
    await editor.getByRole('button', { name: '朱红', exact: true }).click();
    const richRed = '[data-text-color=red][data-text-bold=true][data-text-italic=true]';
    await assertInlineFormat(richDraft, richRed, '讨论交付', wait);
    await richDraft.press('Control+z');
    await wait(() => richDraft.evaluate(input => !input.parentElement.querySelector('.text-format-ink [data-text-color=red]')),
      '撤销颜色后原位编辑区取消着色');
    assert.equal(await richDraft.inputValue(), originalText);
    await richDraft.press('Control+y');
    await assertInlineFormat(richDraft, richRed, '讨论交付', wait);
    await shot(bench, '08-workbench-inline-format');
    if (visual) await shot(bench, '08-workbench-editor');
    await tags.fill('交接');
    await editor.getByRole('button', { name: '保存', exact: true }).click();
    await wait(async () => {
      const savedTags = (await entry('paper-a')).tags ?? [];
      return ['讨论', '交接'].every(tag => savedTags.includes(tag));
    }, '保存已添加和输入后直接保存的标签');
    await wait(async () => await card(title).getAttribute('data-editing') === null, '保存后清除编辑高亮');
    assert.equal((await entry('paper-a')).priorityLevel, 'important');
    assert.equal((await entry('paper-a')).text, originalText, '录入标签不应改写便签正文');
    assert.deepEqual((await entry('paper-a')).checklist.map(row => row.text), [checkText], '只有工作台能增删清单结构');
    const textStyles = (await entry('paper-a')).textStyles;
    assert.equal(textStyles.length,1);
    assert.equal(textStyles[0].color,'red');
    assert.ok(textStyles[0].bold && textStyles[0].italic);
    assert.equal(originalText.slice(textStyles[0].start,textStyles[0].end),'讨论交付');
    pass('工作台颜色即时显示在原编辑区，可撤销与重做，保存原有正文和格式');
    await search.fill('#讨论');
    assert.equal(await card(title).count(), 1);
    assert.equal(await card(other).count(), 0);
    await card(title).getByRole('checkbox', { name: checkText }).click();
    await wait(async () => (await entry('paper-a')).checklist?.find(row => row.text === checkText)?.done, '列表勾选清单');
    await openMore(title);
    await card(title).getByRole('button', { name: '列表置顶：' + title }).click();
    await wait(async () => (await entry('paper-a')).pinned, '将重点评审纪要置顶');
    await search.clear();
    const urgent = bench.locator('.workbench-entry.entry-overdue');
    assert.equal(await urgent.count(), 1);
    assert.match(await urgent.locator('.entry-overdue-tag').innerText(), /逾期 \d+ (分钟|小时|天)/);
    await card(title).getByLabel('已置顶', { exact: true }).waitFor();
    assert.equal(await card(title).locator('.entry-word-count').innerText(), [...(await entry('paper-a')).text].length + ' 字');
    await shot(bench, '08-workbench');
    pass('应用内草稿确认的 Esc 取消后保留编辑与焦点，工作台正确保存标签、清单和重要等级');

    const showItem = name => card(name).locator('.entry-open').click();
    await showItem(title);
    await wait(async () => await card(title).getAttribute('data-editing') === 'true', '首条事项取得工作台编辑权');
    await showItem(other);
    await wait(async () => await card(other).getAttribute('data-editing') === 'true', '未改动时另一事项取得工作台编辑权');
    const otherText = (await entry('paper-b')).text;
    const temporary = otherText + '\n切换保护验证';
    await richDraft.fill(temporary);
    await wait(async () => (await state()).data.drafts?.main?.text === temporary, '正在编辑的草稿落盘');
    await showItem(title);
    await bench.getByRole('alertdialog', { name: '请先处理当前编辑' }).getByRole('button', { name: '继续编辑' }).click();
    assert.equal(await richDraft.inputValue(), temporary);
    await richDraft.fill(otherText);
    await showItem(title);
    await wait(async () => await card(title).getAttribute('data-editing') === 'true', '改回原内容后可以切换事项');
    await editor.getByRole('button', { name: '关闭编辑', exact: true }).click();
    await editor.waitFor({ state: 'hidden' });
    await wait(async () => !(await state()).data.drafts?.main, '改回原内容后可切换且清理旧草稿');
    pass('编辑未改可直接切换，真实改动会保护草稿，改回原内容后可继续切换');

    const preset = bench.getByRole('combobox', { name: '纸墨预设', exact: true });
    const archive = bench.getByRole('button', { name: '归档', exact: true });
    const before = (await state()).data.settings.islandTheme || 'warm';
    assert.equal(await preset.locator('option').count(), 10);
    await assertOverlayPicker(preset, bench.keyboard, wait, '纸墨预设');
    await archive.click();
    await wait(async () => await archive.getAttribute('aria-pressed') === 'true', '侧栏归档选中');
    const archiveColors = new Set();
    for (const theme of ['rice', 'graphite', 'aurora', before]) {
      await preset.selectOption(theme);
      await wait(async () => (await state()).data.settings.islandTheme === theme &&
        await bench.locator('.workbench').getAttribute('data-theme') === theme, '应用纸墨预设 ' + theme);
      const selectedColors = await archive.evaluate(node => ({
        background: getComputedStyle(node).backgroundColor,
        foreground: getComputedStyle(node).color,
        marker: getComputedStyle(node, '::before').backgroundColor,
      }));
      assert.equal(selectedColors.foreground, selectedColors.marker, '选中图标和标记采用当前主题强调色');
      archiveColors.add(selectedColors.background);
      if (visual && theme === 'aurora') await shot(bench, 'workbench-archive-dark');
    }
    assert.ok(archiveColors.size >= 3, '归档选中背景随主题变化');
    const sort = bench.getByRole('combobox', { name: '排序', exact: true });
    assert.ok(await sort.evaluate(node => {
      const arrow = getComputedStyle(node.previousElementSibling);
      return getComputedStyle(node).appearance === 'none' && arrow.backgroundImage.includes('image/svg+xml') && arrow.width === '18px';
    }),
      '中间列表继续使用带纸面风格箭头的排序');
    await sort.selectOption('date');
    if (visual) await shot(bench, 'workbench-sort-closed');
    await assertPickerMotion(sort, bench.keyboard, wait, '排序', visual ? () => shot(bench, 'workbench-sort-open') : undefined);
    await sort.press('Alt+ArrowDown');
    await wait(async () => (await pickerIndicator(sort)).open, '键盘实际打开原生排序列表');
    await bench.keyboard.press('ArrowDown');
    await bench.keyboard.press('Enter');
    await wait(async () => {
      const indicator = await pickerIndicator(sort);
      return !indicator.open && indicator.angle === 'none';
    }, '键盘选择后收起排序列表并恢复箭头');
    assert.equal(await sort.inputValue(), 'new');
    await sort.selectOption('date');
    await archive.click();
    pass('归档选中随主题变化，排序箭头随鼠标打开、键盘取消和选择切换，置顶与窗口状态同步');

    const originalSettings = (await state()).data.settings;
    await bench.getByRole('button', { name: '设置', exact: true }).click();
    await bench.getByRole('tab', { name: '外观', exact: true }).click();
    await bench.getByRole('group', { name: '外观对象', exact: true }).getByRole('button', { name: '纸笺岛', exact: true }).click();
    try {
      const categoryMode = bench.getByRole('radio', { name: '指定分类', exact: true });
      if (!await categoryMode.isChecked()) await categoryMode.evaluate(node => node.click());
      const categorySettings = await wait(async () => {
        const snapshot = await state();
        return snapshot.data.settings.islandContent === 'category' && snapshot.savedRevision === snapshot.revision && snapshot.data.settings;
      }, '选择指定分类并等待设置保存');
      const picker = bench.getByRole('combobox', { name: '纸笺岛展示分类', exact: true });
      await assertOverlayPicker(picker, bench.keyboard, wait, '纸笺岛展示分类');
      assert.deepEqual((await state()).data.settings, categorySettings, '打开和取消分类列表不写入设置');
    } finally {
      if (originalSettings.islandContent !== 'category') await change(bench, { type: 'setSettings', settings: originalSettings });
    }
    await bench.getByRole('button', { name: '返回纸笺中心', exact: true }).click();
    pass('纸墨预设和纸笺岛展示分类的箭头随展开、收起切换，取消后保留选项');
    await search.fill('#讨论');
    const canvasCategory = 'visual-canvas';
    await change(bench, { type: 'saveCategory', id: canvasCategory, name: '画布走查' });
    for (const id of ['paper-a', 'paper-b']) {
      const item = await entry(id);
      await change(bench, { type: 'saveEntry', id, expectedRevision: item.revision, kind: item.kind, text: item.text,
        categoryId: canvasCategory, schedule: item.schedule });
    }
    const fence = String.fromCharCode(96).repeat(3);
    for (const [id, text] of [
      ['paper-points', '评审要点\n- 对齐发布范围\n- 确认下周交付时间'],
      ['paper-quote', '阅读摘录\n> 每次记录一个清楚的问题，给下一次讨论留下入口。'],
      ['paper-code', ['提醒示例', fence + 'ts', 'const minutes = 15;', 'const delay = minutes * 60_000;', fence].join('\n')],
    ]) await change(bench, { type: 'saveEntry', id, expectedRevision: null, kind: 'note', text, categoryId: canvasCategory, schedule: null });
    const snapshot = await state();
    const output = await invoke(bench, 'apply_operation', { generation: snapshot.generation, operation: { type: 'setGroups', groups: { ...snapshot.workspace.groups, review: { name: '评审工作区' } }, nodes: {
      'paper-a': { x: 36, y: 126, width: 284, height: 224, groupId: 'review' },
      'paper-points': { x: 341, y: 126, width: 268, height: 120, groupId: 'review' },
      'paper-code': { x: 341, y: 259, width: 268, height: 142, groupId: 'review' },
      'paper-quote': { x: 43, y: 380, width: 283, height: 138, groupId: null },
      'paper-b': { x: 678, y: 184, width: 188, height: 137, groupId: null },
    } } });
    assert.ok(output.applied, output.error);
    await bench.getByRole('button', { name: '画布', exact: true }).click();
    await bench.getByRole('button', { name: '画布走查', exact: true }).click();
    await search.clear();
    const canvas = bench.locator('.canvas');
    const snap = canvas.getByRole('button', { name: '网格吸附' });
    if (await snap.getAttribute('aria-pressed') !== 'true') await snap.click();
    await canvas.getByRole('button', { name: title, exact: true }).click();
    await canvas.locator('.canvas-stage').press('ArrowRight');
    await wait(async () => {
      const x = (await state()).workspace.nodes['paper-a']?.x;
      return x !== 36 && x % 24 === 0;
    }, '纸笺移动按24像素网格吸附');
    assert.equal(await canvas.getByRole('checkbox', { name: checkText }).isChecked(), true);
    await canvas.getByRole('checkbox', { name: checkText }).click();
    await wait(async () => (await entry('paper-a')).checklist.find(row => row.text === checkText)?.done === false, '画布取消完成清单项');
    await canvas.locator('.canvas-stage').press('Escape');
    await canvas.getByRole('button', { name: `编辑：${title}`, exact: true }).press('Enter');
    const editedNote = canvas.locator('.canvas-note[data-editing=true]');
    const canvasEditor = editor.getByRole('button', { name: '关闭编辑', exact: true });
    await editedNote.getByRole('button', { name: `正在编辑：${title}`, exact: true }).waitFor();
    assert.equal(await editedNote.getByRole('button', { name: `正在编辑：${title}`, exact: true }).getAttribute('aria-current'), 'true');
    assert.equal(await editedNote.evaluate(node => node.classList.contains('selected')), false, '编辑高亮不会改变画布拖选');
    if (visual) await shot(bench, '07-canvas-editing-state');
    await canvasEditor.click();
    await editedNote.waitFor({ state: 'hidden' });
    assert.equal(await confirmation.count(), 0, '未改动的画布编辑可以直接关闭');
    pass('列表按原期日标记实际编辑对象，聚焦编辑器仍高亮，画布编辑与拖选互不影响');
    await canvas.getByText('评审工作区', { exact: true }).waitFor();
    assert.equal(await canvas.locator('[data-paper-type=points] li').count(), 2);
    assert.match(await canvas.locator('[data-paper-type=quote] blockquote').innerText(), /下一次讨论/);
    assert.match(await canvas.locator('[data-paper-type=code] pre code').innerText(), /const delay = minutes \* 60_000/);
    assert.equal(await canvas.locator('[data-paper-type=code] .canvas-code-label').innerText(), 'ts');
    await shot(bench, '07-canvas');
    await canvas.getByRole('button', { name: '适应全部', exact: true }).click();
    await wait(() => canvas.locator('.canvas-group').filter({ hasText: '评审工作区' }).evaluate(group => {
      const frame = group.getBoundingClientRect();
      const stage = group.closest('.canvas-stage').getBoundingClientRect();
      return frame.top >= stage.top && frame.right <= stage.right && frame.bottom <= stage.bottom && frame.left >= stage.left;
    }), '适应全部后分组标题与边框完整留在画布内');
    if (visual) await shot(bench, '07-canvas-fit-group');
    pass('暖白与生宣预设能往返切换；画布按24像素移动，清单进度可与工作台互通');
    pass('画布适应全部按分组外沿留出边距，组名和边框完整可见');
    await list();
    await search.fill('#讨论');
    const desktopAction = card(title).getByRole('button', { name: '编辑正文：' + title, exact: true });
    await desktopAction.waitFor({ state: 'visible' });
    await desktopAction.scrollIntoViewIfNeeded();
    await wait(async () => (await desktopAction.textContent())?.trim() === '编辑正文', '正文入口显示用户可读名称');
    assert.equal(await desktopAction.getAttribute('aria-keyshortcuts'), 'F4');
    assert.match(await desktopAction.getAttribute('title'), /F4/);
    await search.press('F4');
    assert.equal(Boolean((await state()).workspace.windows['paper-a']?.visible), false);
    await showItem(title);
    const benchEditText = originalText + '\n工作台已补充验收记录';
    await richDraft.fill(benchEditText);
    await wait(async () => (await state()).data.drafts?.main?.text === benchEditText, '纸笺中心未保存内容已留在草稿中');
    const bodyBlocked = bench.getByRole('alertdialog', { name: '暂时无法编辑正文', exact: true });
    for (const [index, open] of [() => desktopAction.click(), () => card(title).press('F4')].entries()) {
      await open();
      await bodyBlocked.waitFor();
      assert.match(await bodyBlocked.innerText(), /请先保存或取消/);
      assert.equal(geometry(), undefined, '同一事项已有编辑权时，不显示正文窗口');
      assert.equal(bench.context().pages().some(page => new URL(page.url()).searchParams.get('view') === 'note'), false,
        '被拦截时也不创建隐藏的正文 WebView');
      if (index === 0) await shot(bench, '08-body-open-blocked');
      await bodyBlocked.getByRole('button', { name: '知道了', exact: true }).click();
    }
    const { generation: blockGeneration } = await state();
    await assert.rejects(() => invoke(bench, 'open_note_window', { id: 'paper-a', generation: blockGeneration }), /正在纸笺中心编辑/);
    assert.equal((await entry('paper-a')).text, originalText);
    assert.equal(await richDraft.inputValue(), benchEditText);
    await editor.getByRole('button', { name: '保存', exact: true }).click();
    await editor.waitFor({ state: 'hidden' });
    pass('纸笺中心编辑同一事项时，正文按钮、F4 和原生命令均拦截打开，草稿不受影响');

    await card(title).press('F4');
    note = await noteFor('paper-a');
    const editNote = note.getByRole('button', { name: '编辑正文', exact: true });
    const draftBody = noteBody(note);
    const draftCheck = note.getByRole('checkbox', { name: checkText });
    await draftBody.waitFor();
    assert.match(await draftBody.inputValue(), /工作台已补充验收记录/);
    assert.equal(await note.getByRole('textbox', { name: '新清单项', exact: true }).count(), 0);
    assert.equal(await note.getByRole('button', { name: /^移除清单项/ }).count(), 0);
    assert.equal(await draftCheck.isChecked(), false);
    await draftCheck.click();
    await note.getByRole('button', { name: '保存内容', exact: true }).click();
    await wait(() => card(title).getByRole('checkbox', { name: checkText }).isChecked(), '正文窗口勾选同步纸笺中心');
    await editNote.waitFor();
    await shot(note, '09-note-reading');
    await editNote.click();
    await draftBody.fill('已记录讨论要点');
    await wait(async () => await card(title).getByRole('checkbox', { name: checkText }).isDisabled(),
      '桌面便签编辑时工作台同事项清单不可勾选');
    const lockedEntry = await entry('paper-a');
    const { generation: editGeneration } = await state();
    const blockedChecklist = await invoke(bench, 'apply_operation', { generation: editGeneration, operation: {
      type: 'setChecklist', id: 'paper-a', expectedRevision: lockedEntry.revision,
      checklist: lockedEntry.checklist.map(row => row.text === checkText ? { ...row, done: !row.done } : row),
    } });
    assert.equal(blockedChecklist.applied, false);
    assert.match(blockedChecklist.error, /正在编辑正文/);
    assert.deepEqual((await entry('paper-a')).checklist, lockedEntry.checklist, '原生拦截保留已保存清单');
    assert.equal((await entry('paper-a')).revision, lockedEntry.revision);
    await assert.rejects(() => invoke(note, 'claim_entry_edit', { id: 'paper-b', generation: editGeneration }),
      /请在该纸笺的正文窗口或纸笺中心中编辑/);
    const activeOwners = await invoke(bench, 'get_entry_edit_owners');
    assert.equal(activeOwners.owners['paper-a'], 'note');
    assert.equal(activeOwners.owners['paper-b'], undefined, '桌面便签不能占用其它事项');
    pass('原生保存拒绝其它窗口写入桌面便签已占用的清单，桌面便签只能认领自身事项');
    await showItem(title);
    const noteEditingAlert = bench.getByRole('alertdialog', { name: '暂时无法编辑纸笺', exact: true });
    await noteEditingAlert.waitFor();
    await shot(bench, '08-workbench-note-editing');
    await noteEditingAlert.getByRole('button', { name: '知道了', exact: true }).click();
    assert.equal(await editor.count(), 0);
    assert.equal(await draftBody.inputValue(), '已记录讨论要点');
    assert.equal((await entry('paper-a')).text, benchEditText, '工作台尝试切换不会提交桌面草稿');
    await search.fill(other);
    await showItem(other);
    const otherIndependentText = otherText + '\n另一事项可并行编辑';
    await richDraft.fill(otherIndependentText);
    await editor.getByRole('button', { name: '保存', exact: true }).click();
    await wait(async () => (await entry('paper-b')).text === otherIndependentText, '桌面编辑期间工作台可保存另一事项');
    assert.equal(await draftBody.inputValue(), '已记录讨论要点');
    await search.fill('#讨论');
    pass('桌面便签编辑时工作台无法改同一事项，另一个事项可以并行保存，桌面草稿保留');

    const beforeFold = await wait(geometry, '独立便签原生窗口');
    if (visual) {
      await shot(note, '09-note-focused');
      await draftBody.blur();
    }
    assert.ok(await note.locator('.note-content').evaluate(content => content.scrollHeight <= content.clientHeight + 2),
      '默认正文窗口的书写区和一条清单可同屏显示');
    await shot(note, '09-note');
    const saveStatus = note.locator('.note-save-status');
    await wait(async () => (await saveStatus.innerText()) === '草稿已保留', '便签正文草稿先完成落盘');
    await note.clock.install();
    await note.clock.pauseAt(new Date(Date.now() + 1000));
    try {
      await draftCheck.evaluate(input => input.click());
      await wait(async () => !await draftCheck.isChecked(), '独立便签本地草稿已更新清单');
      assert.equal(await saveStatus.innerText(), '编辑草稿', '正文相同而清单仍在等待保存时不能显示草稿已保留');
    } finally {
      await note.clock.resume();
    }
    await wait(async () => {
      const saved = await state();
      const row = saved.data.drafts?.['note-paper-a']?.checklist?.find(item => item.text === checkText);
      return row?.done === false && saved.savedRevision >= saved.revision && (await saveStatus.innerText()) === '草稿已保留';
    }, '独立便签清单草稿落盘后才显示保留');
    await draftCheck.click();
    await note.getByRole('button', { name: '收起窗口' }).click();
    const work = await probe('monitor-work', beforeFold.hwnd);
    let lastGeometry;
    const folded = await wait(async () => {
      const rect = await geometry();
      lastGeometry = rect;
      return rect && rect.width < rect.height && Math.abs(rect.left + rect.width - work.right) <= 2 && rect;
    }, '右侧竖条紧贴所在屏幕工作区右边缘').catch(async error => {
      const layout = (await state()).workspace.windows['paper-a'];
      throw Error(error.message + ' ' + JSON.stringify({ beforeFold, work, lastGeometry, direct:probe('window-state', beforeFold.hwnd), layout, text: await note.locator('body').innerText().catch(() => '') }));
    });
    assert.ok(folded.width < beforeFold.width / 3);
    await shot(note, '09-note-folded');
    await note.getByRole('button', { name: /展开窗口/ }).click();
    await wait(async () => {
      const rect = await geometry();
      return rect && ['left', 'top', 'width', 'height'].every(key => Math.abs(rect[key] - beforeFold[key]) <= 2);
    }, '展开还原原位置与尺寸');
    const body = noteBody(note);
    assert.equal(await body.inputValue(), '已记录讨论要点');
    await body.fill('已记录讨论要点，并补充最终结论');
    await note.getByRole('button', { name: '保存内容', exact: true }).click();
    await wait(async () => (await entry('paper-a')).text.includes('并补充最终结论'), '展开继续编辑并保存');
    assert.equal((await entry('paper-a')).schedule.date, day(2), '编辑桌面便签保留其月历日期');
    await editNote.waitFor();
    assert.match(await noteReader(note).innerText(), /并补充最终结论/);
    await wait(() => card(title).getByRole('checkbox', { name: checkText }).isEnabled(), '桌面保存后还回同事项的工作台编辑权');
    await note.locator('.note-footer').getByRole('button', { name: '编辑纸笺', exact: true }).click();
    await editor.waitFor();
    assert.match(await richDraft.inputValue(), /并补充最终结论/);
    await editor.getByRole('button', { name: '关闭编辑', exact: true }).click();
    await editor.waitFor({ state: 'hidden' });
    await desktopAction.click();
    await body.waitFor();
    await body.fill('关闭窗口前保留的桌面草稿');
    await note.getByRole('button', { name: '关闭窗口' }).click();
    await wait(async () => !geometry() &&
      (await state()).data.drafts?.['note-paper-a']?.text === title + '\n关闭窗口前保留的桌面草稿',
    '关闭独立便签先持久化未保存正文');
    await showItem(title);
    assert.match(await richDraft.inputValue(), /并补充最终结论/);
    await editor.getByRole('button', { name: '关闭编辑', exact: true }).click();
    await editor.waitFor({ state: 'hidden' });
    await card(title).getByRole('button', { name: '编辑正文：' + title, exact: true }).click();
    await wait(geometry, '点击桌面便签按钮打开同一独立窗口');
    await body.waitFor();
    assert.equal(await body.inputValue(), '关闭窗口前保留的桌面草稿');
    const cancelEdit = note.getByRole('button', { name: '取消编辑', exact: true });
    await cancelEdit.click();
    const noteConfirmation = note.getByRole('dialog', { name: '放弃当前草稿', exact: true });
    await noteConfirmation.waitFor();
    await shot(note, '09-note-confirmation');
    await noteConfirmation.getByRole('button', { name: '取消', exact: true }).click();
    assert.equal(await body.inputValue(), '关闭窗口前保留的桌面草稿');
    await cancelEdit.click();
    await noteConfirmation.getByRole('button', { name: '放弃草稿', exact: true }).click();
    await wait(async () => !(await state()).data.drafts?.['note-paper-a'] && await body.count() === 0,
      '确认放弃后只清除便签草稿并恢复阅读');
    assert.match((await entry('paper-a')).text, /并补充最终结论/);
    await note.getByRole('button', { name: '关闭窗口' }).click();
    note = undefined;
    pass('独立便签可贴边收起，展开仍保留编辑，保存后工作台读取新正文和原日期');
    pass('关闭独立便签保留草稿并释放同事项编辑权，重开直接继续编辑，确认放弃才删除草稿');

    await wait(() => !geometry(), '关闭独立便签后再打开旧草稿');
    const savedEntry = await entry('paper-a');
    const legacyText = savedEntry.text + '\n旧草稿中的补充';
    await change(bench, { type:'saveDraft', id:'note-paper-a', draft:{
      kind:'note', editingId:'paper-a', baseRevision:savedEntry.revision, text:legacyText,
      categoryId:savedEntry.categoryId, schedule:savedEntry.schedule,
    } });
    await card(title).press('F4');
    note = await getPage('note');
    // 模拟首次载入数据库中已存在的旧草稿，保持本次显式编辑权。
    await note.reload();
    await noteBody(note).waitFor();
    await wait(async () => (await noteBody(note).inputValue()).includes('旧草稿中的补充'),
      '独立便签读取存量草稿');
    await note.getByRole('checkbox',{name:checkText}).waitFor();
    if (visual) await shot(note, '09-note-legacy-checklist');
    await note.getByRole('button',{name:'保存内容',exact:true}).click();
    await wait(async () => (await entry('paper-a')).text === legacyText,'正常保存旧正文草稿');
    assert.deepEqual((await entry('paper-a')).checklist,savedEntry.checklist,'旧正文草稿不会覆盖原清单');
    await note.getByRole('button',{name:'编辑正文',exact:true}).waitFor();
    assert.match(await noteReader(note).innerText(), /旧草稿中的补充/);
    await note.getByRole('button',{name:'关闭窗口'}).click();
    note = undefined;
    pass('旧版独立便签的纯正文草稿重开、保存后保留原有清单');

    await wait(() => !geometry(), '关闭原独立便签');
    const titleOnlyId = 'paper-empty-body';
    const titleOnly = '待补正文的测试事项';
    const firstLine = '整理本次验证结论';
    const secondLine = '记录下一步核对事项';
    const enteredBody = firstLine + '\n' + secondLine;
    await change(bench, { type: 'saveEntry', id: titleOnlyId, expectedRevision: null, kind: 'task',
      text: titleOnly, categoryId: canvasCategory, schedule: null });
    await search.fill(titleOnly);
    await card(titleOnly).press('F4');
    note = await noteFor(titleOnlyId);
    const emptyBody = noteBody(note);
    await emptyBody.waitFor();
    assert.equal(await note.getByRole('region', { name: '待办清单', exact: true }).count(), 0, '空清单不占用正文窗口空间');
    assert.equal(await note.locator('.note-heading-title').textContent(), titleOnly);
    const savedSettings = (await state()).data.settings;
    const themes = ['rice', 'graphite'];
    const noteColors = [];
    for (const islandTheme of themes) {
      await change(bench, { type: 'setSettings', settings: { ...savedSettings, islandTheme } });
      const frame = note.locator('.note-window');
      await wait(async () => await frame.getAttribute('data-theme') === islandTheme, '正文窗口实时跟随纸墨主题');
      noteColors.push(await emptyBody.evaluate(field => [
        getComputedStyle(field.closest('.note-window')).backgroundColor, getComputedStyle(field).backgroundColor,
        getComputedStyle(field).color,
      ]));
      await shot(note, '09-note-body-' + islandTheme);
    }
    assert.ok(noteColors[0].every((color, i) => color !== noteColors[1][i]), '窗口、正文底色和文字颜色均随主题切换');
    await change(bench, { type: 'setSettings', settings: savedSettings });
    await emptyBody.blur();
    assert.equal(await emptyBody.inputValue(), '', '仅标题的事项打开时正文为空');
    const emptyStyle = await emptyBody.evaluate(input => {
      const style = getComputedStyle(input);
      return { tag: input.tagName, focused: input === document.activeElement, height: input.getBoundingClientRect().height,
        border: style.borderTopStyle, borderWidth: parseFloat(style.borderTopWidth), borderColor: style.borderTopColor };
    });
    assert.equal(emptyStyle.tag, 'TEXTAREA');
    assert.equal(emptyStyle.focused, false);
    assert.ok(emptyStyle.height >= 180, '空正文提供宽敞的多行书写区');
    assert.equal(emptyStyle.border, 'solid');
    assert.ok(emptyStyle.borderWidth >= 1 && !['transparent', 'rgba(0, 0, 0, 0)'].includes(emptyStyle.borderColor),
      '空正文即使没有焦点也能看见边框');
    await shot(note, '09-note-body-empty');
    await emptyBody.click();
    assert.ok(await emptyBody.evaluate(input => input === document.activeElement), '点击正文区域中间即可输入');
    await note.keyboard.insertText(firstLine);
    await note.keyboard.press('Enter');
    await note.keyboard.insertText(secondLine);
    assert.equal(await emptyBody.inputValue(), enteredBody);
    await emptyBody.press('Control+Home');
    await emptyBody.press('Shift+End');
    assert.equal(await emptyBody.evaluate(input => input.value.slice(input.selectionStart, input.selectionEnd)), firstLine);
    await note.getByRole('button', { name: '靛蓝', exact: true }).click();
    await assertInlineFormat(emptyBody, '[data-text-color=blue]', firstLine, wait);
    await shot(note, '09-note-inline-format');
    assert.ok(await note.getByRole('button', { name: '保存内容', exact: true }).isEnabled());
    await emptyBody.press('Control+Enter');
    await wait(async () => {
      const snapshot = await state();
      return snapshot.savedRevision >= snapshot.revision &&
        snapshot.data.items.find(item => item.id === titleOnlyId)?.text === titleOnly + '\n' + enteredBody;
    }, '多行正文和原有标题一起保存到该事项');
    const [noteStyle] = (await entry(titleOnlyId)).textStyles;
    assert.equal(noteStyle.color, 'blue');
    assert.equal(noteStyle.start, titleOnly.length + 1, '正文颜色的存储偏移从标题后开始');
    assert.equal(noteStyle.end, noteStyle.start + firstLine.length);
    await wait(() => card(titleOnly).locator('.entry-summary', { hasText: firstLine }).isVisible(),
      '正文同步到工作台同一张卡片');
    await note.getByRole('button', { name: '关闭窗口' }).click();
    await wait(() => !geometry(), '关闭已保存正文的独立窗口');
    await card(titleOnly).press('F4');
    await wait(geometry, '重新打开同一事项的独立窗口');
    await emptyBody.waitFor();
    assert.equal(await emptyBody.inputValue(), enteredBody);
    await assertInlineFormat(emptyBody, '[data-text-color=blue]', firstLine, wait);
    await shot(note, '09-note-body-reopened');
    await note.getByRole('button', { name: '关闭窗口' }).click();
    note = undefined;
    pass('只有标题的事项按 F4 可录入多行正文并原位着色，颜色随正文保存，重开可继续编辑');

    await search.clear();
    for (const name of [title, other]) {
      await search.fill(name);
      await openMore(name);
      await card(name).getByRole('button', { name: '移入废纸篓：' + name }).click();
      await wait(async () => (await entry(name === title ? 'paper-a' : 'paper-b')).trashed, '单条移入废纸篓');
    }
    await search.clear();
    await bench.getByRole('button', { name: /废纸篓/ }).first().click();
    await restored(title).click();
    await wait(async () => !(await entry('paper-a')).trashed, '仅还原指定条目');
    assert.ok((await entry('paper-b')).trashed);
    assert.ok((await entry('paper-a')).tags.includes('讨论'));
    assert.ok((await entry('paper-a')).checklist.find(row => row.text === checkText).done);
    await restored(other).click();
    await wait(async () => !(await entry('paper-b')).trashed, '还原第二条测试便签');
    pass('误删两条后可只还原所选纸笺，原文、标签和清单均保留');
    await bench.getByRole('button', { name: '纸笺看板', exact: true }).click();

    const snapshotFile = isolatedSnapshotPath();
    const diskSnapshot = () => JSON.parse(fs.readFileSync(snapshotFile, 'utf8'));
    const paperText = snapshot => snapshot.data.items.find(item => item.id === 'paper-a').text;
    const draftPersisted = (key, text) => wait(async () => {
      const snapshot = await state();
      return snapshot.savedRevision >= snapshot.revision &&
        snapshot.data.drafts?.[key]?.text === text && diskSnapshot().data.drafts?.[key]?.text === text;
    }, '正在编辑的草稿已真实写入隔离资料文件');
    const assertSaveStillPending = async (key, owner, before, after) => {
      const snapshot = await state();
      assert.match(snapshot.saveError, /保存未完成/);
      assert.ok(snapshot.savedRevision < snapshot.revision, '失败不能标成已保存');
      assert.equal(paperText(snapshot), after, '内存中的提交内容仍然可恢复');
      const disk = diskSnapshot();
      assert.equal(paperText(disk), before, '磁盘原正文仍在');
      assert.equal(disk.data.drafts?.[key]?.text, after, '落盘失败保留已持久化的新草稿');
      assert.equal((await invoke(bench, 'get_entry_edit_owners')).owners['paper-a'], owner, '写盘失败时不释放编辑权');
    };
    const waitForSaveRecovery = (key, text) => wait(async () => {
      const snapshot = await state();
      const disk = diskSnapshot();
      const owner = (await invoke(bench, 'get_entry_edit_owners')).owners['paper-a'];
      return !owner && !snapshot.saveError && snapshot.savedRevision >= snapshot.revision &&
        paperText(disk) === text && !disk.data.drafts?.[key];
    }, '重试后完整写盘、清除草稿、释放编辑权');
    const diskFailureAlert = bench.getByRole('alertdialog', { name: '内容尚未写入磁盘', exact: true });

    await search.fill(title);
    const beforeBenchFailure = (await entry('paper-a')).text;
    const benchRetryText = beforeBenchFailure + '\n工作台重试后写入的正文';
    await showItem(title);
    await richDraft.fill(benchRetryText);
    await draftPersisted('main', benchRetryText);
    const pendingWorkbench = bench.getByRole('region', { name: '纸笺待保存', exact: true });
    await withSnapshotSharingFailure(snapshotFile, wait, async () => {
      await editor.getByRole('button', { name: '保存', exact: true }).click();
      await diskFailureAlert.getByRole('button', { name: '知道了', exact: true }).click();
      await pendingWorkbench.getByRole('button', { name: '重试保存', exact: true }).waitFor();
      assert.equal(await bench.getByRole('button', { name: '重试保存', exact: true }).count(), 1, '编辑待保存时只显示一个重试入口');
      await assertSaveStillPending('main', 'workbench', beforeBenchFailure, benchRetryText);
      await shot(bench, '08-workbench-save-pending');
    });
    await pendingWorkbench.getByRole('button', { name: '重试保存', exact: true }).click();
    await pendingWorkbench.waitFor({ state: 'hidden' });
    await waitForSaveRecovery('main', benchRetryText);
    pass('工作台写盘失败显示待保存，保留磁盘草稿和编辑权，重试成功才写盘并解锁');

    await card(title).press('F4');
    note = await noteFor('paper-a');
    const noteRetryText = benchRetryText + '\n重试后写入的正文';
    await noteBody(note).waitFor();
    await noteBody(note).fill(noteRetryText.slice(title.length + 1));
    await draftPersisted('note-paper-a', noteRetryText);
    const retryNote = note.locator('.note-footer').getByRole('button', { name: '重试保存', exact: true });
    await withSnapshotSharingFailure(snapshotFile, wait, async () => {
      await note.getByRole('button', { name: '保存内容', exact: true }).click();
      await retryNote.waitFor();
      assert.equal(await note.locator('.note-save-status').innerText(), '待保存');
      const errorLayout = await note.locator('.note-save-error').evaluate(banner => ({
        iconWidth: banner.querySelector('.glyph').getBoundingClientRect().width,
        textWidth: banner.querySelector('span:not(.glyph)').getBoundingClientRect().width,
        bannerWidth: banner.clientWidth,
      }));
      assert.ok(errorLayout.iconWidth <= 20 && errorLayout.textWidth > errorLayout.bannerWidth * .7,
        '失败提示图标保持原尺寸，正文使用余下宽度');
      assert.equal(await noteBody(note).inputValue(), noteRetryText.slice(title.length + 1));
      await assertSaveStillPending('note-paper-a', 'note', benchRetryText, noteRetryText);
      await shot(note, '09-note-save-pending');
    });
    await retryNote.click();
    await note.getByRole('button', { name: '编辑正文', exact: true }).waitFor();
    await waitForSaveRecovery('note-paper-a', noteRetryText);
    assert.equal(await noteReader(note).textContent(), noteRetryText.slice(title.length + 1));
    await note.getByRole('button', { name: '关闭窗口', exact: true }).click();
    note = undefined;
    if (await diskFailureAlert.isVisible()) await diskFailureAlert.getByRole('button', { name: '知道了', exact: true }).click();
    pass('桌面便签写盘失败保留正文和编辑权，明确待保存，重试成功才回到阅读态并解锁');
  } finally {
    if (note && !note.isClosed()) await invoke(note, 'close_aux_window').catch(() => {});
  }
};

module.exports.isolatedSnapshotPath = isolatedSnapshotPath;
module.exports.withSnapshotSharingFailure = withSnapshotSharingFailure;
