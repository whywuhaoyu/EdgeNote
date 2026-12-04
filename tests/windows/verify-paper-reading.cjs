const assert = require('node:assert/strict');
const fs = require('node:fs');
const { isolatedSnapshotPath, withSnapshotSharingFailure } = require('./verify-v3-paper.cjs');

const repeatTitle = '校对设计样张';
const singleTitle = '准备周五需求评审';
const archiveTitle = '已经交付的排版纪要';
const noteTitle = '没有预设日期的纸笺';

function fixtures(item, rule, day) {
  return [
    item('pending', singleTitle + '\n核对本周里程碑。', 'task', rule(0, '23:55')),
    item('repeat-two', repeatTitle + '\n讨论交付日期与回访事项。\n\n' +
      Array.from({ length: 20 }, (_, index) => `第 ${index + 1} 条核对记录，检查排版、内容和链接。`).join('\n'),
      'task', rule(-1, '14:30', 'daily'), {
        overrides: { [day(-1)]: { date: day(), time: '13:00', skipped: false } },
      }),
    item('reader-archive', archiveTitle + '\n归档后仍可阅读正文。', 'note', null, { archived: true }),
    item('reader-note', noteTitle + '\n这段正文没有截止时间。', 'note'),
  ];
}

module.exports = async function verifyPaperReading({ main, bench, invoke, state, change, wait, shot, pass, probe, windowFor, getPage, day }) {
  const button = (holder, name) => holder.getByRole('button', { name, exact: true });
  const row = (id, original) => bench.locator(`[data-entry-id="${id}"]${original ? `[data-occurrence="${original}"]` : ''}`);
  const previewButton = (holder, title) => button(holder, `查看正文：${title}`);
  const reader = bench.locator('.workbench-paper-reader[open]');
  const active = locator => locator.evaluate(node => node === document.activeElement);
  const record = async id => (await state()).data.items.find(item => item.id === id);
  const frame = await wait(() => windowFor('悬笺 · 纸笺中心'), '纸笺中心原生窗口');
  const resize = async (width, height) => {
    probe('resize', frame.hwnd, width, height);
    await wait(() => bench.evaluate(([width, height]) => Math.abs(innerWidth * devicePixelRatio - width) <= 2 &&
      Math.abs(innerHeight * devicePixelRatio - height) <= 2, [width, height]), '纸笺中心窗口调整尺寸');
  };

  const occurrence = row('repeat-two', day(-1));
  const repeatTrigger = previewButton(occurrence, repeatTitle);
  assert(await repeatTrigger.evaluate(node => {
    const button = node.getBoundingClientRect();
    const previous = node.previousElementSibling?.getBoundingClientRect();
    return node.scrollWidth <= node.clientWidth + 1 && (!previous || previous.right <= button.left + 1);
  }), '查看正文的图标和文字不得压住原有日期');
  await repeatTrigger.click();
  await reader.waitFor();
  const close = button(reader, '关闭正文预览');
  await wait(() => active(close), '阅读浮层初始焦点');
  assert.equal(await bench.locator('[data-entry-editor]').count(), 0);
  await reader.getByText(`原期 ${day(-1)}`, { exact: true }).waitFor();
  const body = reader.getByRole('textbox', { name: '纸笺正文', exact: true });
  assert.equal(await body.getAttribute('aria-readonly'), 'true');
  assert.equal(await body.getAttribute('contenteditable'), null);
  assert(await body.evaluate(node => node.scrollHeight > node.clientHeight));
  await body.focus();
  await body.press('End');
  await wait(() => body.evaluate(node => node.scrollTop > 0), '键盘滚动正文');
  assert(await button(reader, '完成本次').isVisible());
  await body.evaluate(node => { node.scrollTop = 0; });
  await shot(bench, 'reading-workbench-light');
  await body.press('Escape');
  await reader.waitFor({ state: 'hidden' });
  await wait(() => active(repeatTrigger), 'Esc 恢复到阅读触发键');
  pass('纸笺中心键盘打开只读正文，长正文独立滚动，Esc 返回原按钮');

  const frameScale = frame.dpi / 96;
  await change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, islandTheme: 'graphite', uiFontScale: 120 } });
  await resize(Math.round(700 * frameScale), Math.round(520 * frameScale));
  await repeatTrigger.press('Enter');
  await bench.locator('.workbench[data-tone=dark]').waitFor();
  assert(await reader.evaluate(node => {
    const bounds = node.getBoundingClientRect();
    return document.documentElement.hasAttribute('data-large-font') && bounds.left >= 0 && bounds.top >= 0 &&
      bounds.right <= innerWidth && bounds.bottom <= innerHeight && node.scrollWidth <= node.clientWidth + 1;
  }));
  await shot(bench, 'reading-workbench-dark-narrow-120');
  await button(reader, '完成本次').click();
  await wait(async () => (await record('repeat-two')).completedDates.includes(day(-1)), '改期重复待办记录原期');
  assert(!(await record('repeat-two')).completedDates.includes(day()));
  await button(reader, '撤销完成').click();
  await wait(async () => !(await record('repeat-two')).completedDates.includes(day(-1)), '撤销移除原期完成记录');
  await button(reader, '调整排期').click();
  await reader.waitFor({ state: 'hidden' });
  await bench.locator('.schedule-editor-dialog[open]').waitFor();
  assert.match(await bench.locator('.schedule-editor-dialog .context-date').innerText(), new RegExp(day(-1)));
  await bench.getByRole('dialog').getByRole('button', { name: '关闭编辑' }).click();
  await resize(frame.width, frame.height);
  pass('深色窄窗 120% 中动作可达，完成、撤销与排期使用改期前的原期次');

  const singleTrigger = previewButton(row('pending'), singleTitle);
  await singleTrigger.click();
  const saved = isolatedSnapshotPath();
  const before = (await state()).revision;
  await withSnapshotSharingFailure(saved, wait, async () => {
    await button(reader, '完成本次').click();
    await reader.getByRole('alert').filter({ hasText: '尚未写入' }).waitFor();
    assert.equal((await record('pending')).done, true);
    assert.equal(JSON.parse(fs.readFileSync(saved, 'utf8')).data.items.find(item => item.id === 'pending').done, false);
    assert(await button(reader, '撤销完成').isDisabled());
    await shot(bench, 'reading-write-failure');
  });
  await button(reader, '重试保存').click();
  await wait(async () => {
    const snapshot = await state();
    return !snapshot.saveError && snapshot.savedRevision === snapshot.revision;
  }, '恢复写盘后保存完成状态');
  assert.equal((await state()).revision, before + 1, '重试只写盘，完成动作只提交一次');
  assert.equal(JSON.parse(fs.readFileSync(saved, 'utf8')).data.items.find(item => item.id === 'pending').done, true);
  await close.click();
  pass('写盘失败保留原纸笺和完成状态，原地重试只写盘');

  const note = row('reader-note');
  await previewButton(note, noteTitle).click();
  await button(reader, '调整排期').click();
  await reader.waitFor({ state: 'hidden' });
  const editor = bench.locator('[data-entry-editor]');
  await editor.waitFor();
  await wait(() => editor.evaluate(node => node.querySelector('.schedule-field input') === document.activeElement), '无日期纸笺聚焦日期');
  await button(editor, '关闭编辑').click();
  await editor.waitFor({ state: 'hidden' });
  await button(note, noteTitle).click();
  await editor.waitFor();
  const priorNote = await record('reader-note');
  const localEdit = priorNote.text + '\n本窗口未提交的写作草稿。';
  const otherEdit = priorNote.text + '\n外部已保存版本。';
  const draftText = editor.getByRole('textbox', { name: '纸笺正文', exact: true });
  const localBody = localEdit.slice(localEdit.indexOf('\n') + 1);
  assert.equal(await editor.getByRole('textbox', { name: '纸笺标题', exact: true }).inputValue(), noteTitle);
  await draftText.fill(localBody);
  await change(bench, { type: 'saveEntry', id: priorNote.id, expectedRevision: priorNote.revision ?? 0,
    kind: priorNote.kind, text: otherEdit, categoryId: priorNote.categoryId, schedule: priorNote.schedule ?? null });
  const draftConflict = editor.getByRole('region', { name: '编辑冲突', exact: true });
  await draftConflict.waitFor();
  assert.equal(await draftText.inputValue(), localBody);
  assert(await button(editor, '保存').isDisabled());
  await draftConflict.getByText('查看已保存内容', { exact: true }).click();
  await draftConflict.getByText('外部已保存版本。', { exact: false }).waitFor();
  await shot(bench, 'reading-draft-conflict');
  await button(draftConflict, '保留此稿').click();
  await button(bench.getByRole('dialog', { name: '保留当前草稿' }), '保留此稿').click();
  await draftConflict.waitFor({ state: 'hidden' });
  await button(editor, '保存').click();
  await editor.waitFor({ state: 'hidden' });
  await wait(async () => (await record('reader-note')).text === localEdit, '选择保留的草稿才覆盖上一保存版本');
  pass('无日期纸笺打开原排期字段，点标题弹窗编辑，遇到版本更新保留草稿并可先查看对照');

  await previewButton(note, noteTitle).click();
  await button(reader, '编辑正文').click();
  await reader.waitFor({ state: 'hidden' });
  const bodyEditor = await getPage('note');
  await bodyEditor.locator('.note-window[data-editing=true]').waitFor();
  assert.equal(await editor.count(), 0);
  await button(bodyEditor, '取消编辑').click();
  await wait(() => !windowFor('悬笺 · 正文编辑'), '未改动时取消直接关闭独立正文窗');
  pass('纸笺中心阅读浮层直达同张纸笺的独立正文编辑，取消未修改的正文直接关闭窗口');

  await previewButton(note, noteTitle).click();
  await button(reader, '编辑正文').click();
  const bodyText = bodyEditor.getByRole('textbox', { name: '正文', exact: true });
  await bodyText.waitFor();
  const textBeforeTemplate = await bodyText.inputValue();
  await bodyText.press('Control+End');
  await button(bodyEditor, '插入模板').click();
  const bodyTemplatePicker = bodyEditor.getByRole('dialog', { name: '插入模板', exact: true });
  await bodyTemplatePicker.locator('.template-option').filter({ hasText: '会议纪要' }).click();
  await bodyTemplatePicker.waitFor({ state: 'hidden' });
  assert((await bodyText.inputValue()).includes('讨论事项：'));
  assert((await bodyText.inputValue()).startsWith(textBeforeTemplate), '模板插入后保留已有正文');
  await button(bodyEditor, '取消编辑').click();
  const bodyDiscard = bodyEditor.getByRole('dialog', { name: '放弃当前草稿', exact: true });
  await button(bodyDiscard, '放弃草稿').click();
  await wait(() => !windowFor('悬笺 · 正文编辑'), '确认放弃后关闭正文窗');
  assert.equal((await record('reader-note')).text, localEdit);
  pass('独立正文编辑可插入模板正文，确认放弃后关闭窗口并保留已保存的纸笺');

  await button(bench.locator('.category-rail'), '归档').click();
  await previewButton(row('reader-archive'), archiveTitle).click();
  await reader.getByText('归档后仍可阅读正文。', { exact: true }).waitFor();
  assert.equal(await reader.locator('.paper-reader-actions').count(), 0);
  await shot(bench, 'reading-archived');
  await change(main, { type: 'setTrashed', id: 'reader-archive', trashed: true });
  await reader.waitFor({ state: 'hidden' });
  await wait(() => bench.locator('.entry-list').evaluate(node => document.activeElement === node), '目标删除后回到列表');
  pass('归档可以只读，其他窗口移入废纸篓后退出失效的阅读层');

  const app = main.getByTestId('app');
  const expand = async () => {
    if (await app.getAttribute('data-mode') === 'peek') return;
    await main.getByTestId('capsule').dispatchEvent('mouseover', { relatedTarget: null });
    await wait(async () => await app.getAttribute('data-mode') === 'peek', '快捷面板展开');
  };
  await change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, islandTheme: 'warm', uiFontScale: 100 } });
  await expand();
  const islandTrigger = main.locator(`[data-island-reader-target="repeat-two:${day(-1)}"]`);
  const islandReader = main.locator('.island-body-preview[data-active=true]');
  const islandTitle = islandTrigger.locator('xpath=ancestor::div[contains(@class,"island-event ") or @class="island-event"]').getByRole('button', { name: repeatTitle, exact: true });
  await islandTitle.hover();
  await main.getByRole('complementary', { name: '纸笺正文预览' }).waitFor();
  assert.equal(await bench.locator('[data-entry-editor]').count(), 0);
  await shot(main, 'reading-island-hover');
  await islandTrigger.press('Enter');
  await islandReader.waitFor();
  assert(await islandReader.evaluate(node => node.tagName === 'DIALOG' && node.matches(':modal')), '主动阅读使用原生模态对话框');
  await wait(() => active(button(islandReader, '关闭正文预览')), '快捷面板阅读焦点');
  await main.locator('.island-feed-scroll').dispatchEvent('scroll');
  assert(await islandReader.isVisible(), '背景列表滚动不得关闭主动阅读');
  await shot(main, 'reading-island-light');
  await button(islandReader, '关闭正文预览').press('Escape');
  await islandReader.waitFor({ state: 'hidden' });
  await wait(() => active(islandTrigger), '快捷面板 Esc 回到触发按钮');
  await change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, dock: 'right', islandTheme: 'graphite', uiFontScale: 120 } });
  await app.and(main.locator('.dock-right[data-tone=dark]')).waitFor();
  await expand();
  await islandTrigger.click();
  assert(await islandReader.evaluate(node => {
    const bounds = node.getBoundingClientRect();
    return bounds.left >= 0 && bounds.top >= 0 && bounds.right <= innerWidth + 1 && bounds.bottom <= innerHeight + 1;
  }));
  await change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, islandPanelHeight: 320 } });
  await wait(() => main.evaluate(() => innerHeight === 320), '快捷面板真实缩放');
  assert(await islandReader.evaluate(node => {
    const bounds = node.getBoundingClientRect();
    return node.matches(':modal') && bounds.left >= 0 && bounds.top >= 0 && bounds.right <= innerWidth + 1 && bounds.bottom <= innerHeight + 1;
  }), '缩放后主动阅读保持模态且不越界');
  await shot(main, 'reading-island-dark-120');
  await button(islandReader, '完成本次').click();
  await wait(async () => (await record('repeat-two')).completedDates.includes(day(-1)), '快捷面板完成的是原期');
  await button(islandReader, '撤销完成').click();
  await wait(async () => !(await record('repeat-two')).completedDates.includes(day(-1)), '快捷面板撤销原期完成');
  await button(islandReader, '关闭正文预览').click();
  pass('快捷面板悬停只读，主动阅读支持键盘、深色 120% 和原期完成、撤销');

  await button(bench, '纸笺看板').click();
  await button(row('reader-note'), noteTitle).click();
  const content = editor.getByRole('textbox', { name: '纸笺正文', exact: true });
  await content.fill('保留这段未保存的正文');
  await expand();
  await islandTrigger.click();
  await button(islandReader, '编辑正文').click();
  const islandBodyEditor = await wait(() => bench.context().pages().find(page => {
    const query = new URL(page.url()).searchParams;
    return query.get('view') === 'note' && query.get('id') === 'repeat-two';
  }), '快捷面板直达同张纸笺的正文窗口');
  await islandBodyEditor.locator('.note-window[data-editing=true]').waitFor();
  assert.equal(await content.inputValue(), '保留这段未保存的正文');
  await button(islandBodyEditor, '关闭窗口').click();
  await islandBodyEditor.locator('.note-window[data-editing=true]').waitFor({ state: 'hidden' });
  pass('快捷面板直接打开同张纸笺的独立正文，同时保留中心另一张纸笺的草稿');
  await expand();
  await islandTrigger.click();
  await button(islandReader, '调整排期').click();
  const protectedLocation = bench.getByRole('region', { name: '待打开的纸笺' });
  await editor.getByText('打开纸笺的请求已保留。处理完当前编辑后可以继续。', { exact: true }).waitFor();
  assert.equal(await content.inputValue(), '保留这段未保存的正文');
  assert.equal(await bench.locator('.schedule-editor-dialog[open]').count(), 0);
  await shot(bench, 'reading-protected-handoff');
  await button(editor, '关闭编辑').click();
  const discardDialog = bench.getByRole('dialog', { name: '放弃当前草稿' });
  assert.equal(await discardDialog.getAttribute('data-discard-draft'), 'true');
  await shot(bench, 'reading-discard-draft');
  await button(discardDialog, '放弃草稿').click();
  await button(protectedLocation, '继续打开').click();
  const schedule = bench.locator('.schedule-editor-dialog[open]');
  await schedule.waitFor();
  assert.match(await bench.locator('.schedule-editor-dialog .context-date').innerText(), new RegExp(day(-1)));
  pass('快捷面板排期先保留纸笺中心的草稿，确认继续后打开原期');

  const newDate = day(2);
  await schedule.getByRole('textbox', { name: '日期', exact: true }).fill(newDate);
  await wait(async () => {
    const snapshot = await state();
    return snapshot.savedRevision === snapshot.revision && Object.values(snapshot.data.drafts ?? {}).some(draft =>
      draft.editingId === 'repeat-two' && draft.occurrenceEdit?.date === newDate);
  }, '排期草稿已保存，再单独阻断确认写盘');
  const originalRevision = (await record('repeat-two')).occurrenceRevisions?.[day(-1)] ?? 0;
  await withSnapshotSharingFailure(saved, wait, async () => {
    await button(schedule, '确认应用').click();
    await bench.getByRole('heading', { name: '排期待保存', exact: true }).waitFor();
    assert.equal((await record('repeat-two')).overrides[day(-1)].date, newDate);
    assert.equal(JSON.parse(fs.readFileSync(saved, 'utf8')).data.items.find(item => item.id === 'repeat-two').overrides[day(-1)].date, day());
  });
  const storageAlert = bench.getByRole('alertdialog', { name: '内容尚未写入磁盘' });
  if (await storageAlert.isVisible()) await button(storageAlert, '知道了').click();
  await button(schedule, '重试保存').click();
  await schedule.waitFor({ state: 'hidden' });
  assert.equal((await record('repeat-two')).occurrenceRevisions[day(-1)], originalRevision + 1);
  assert.equal(JSON.parse(fs.readFileSync(saved, 'utf8')).data.items.find(item => item.id === 'repeat-two').overrides[day(-1)].date, newDate);
  pass('排期遇到文件占用后可重试，原期只应用一次并退出排期层');
};

module.exports.fixtures = fixtures;
