const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { isolatedSnapshotPath, withSnapshotSharingFailure } = require('./verify-v3-paper.cjs');

module.exports = async function verifyTemplates({ main, bench, invoke, state, change, wait, shot, pass, probe, windowFor,
  restart, run, getPid }) {
  const button = (scope, name) => scope.getByRole('button', { name, exact: true });
  const app = main.getByTestId('app');
  const capture = () => main.getByRole('textbox', { name: '快记内容', exact: true });
  const settingsTab = bench.getByRole('tab', { name: '纸笺模板', exact: true });
  const name = '发布前核对';
  const title = '发布事项';
  const body = '核对候选和备份\n复核验收结果';
  const fullText = title + '\n' + body;
  await change(bench, { type: 'setSettings', settings: { ...(await state()).data.settings, islandTheme: 'rice', paperPreset: 'rice' } });
  await wait(async () => await bench.locator('.workbench').getAttribute('data-theme') === 'rice', '生宣主题');
  await settingsTab.click();
  const library = bench.getByRole('region', { name: '纸笺模板' });
  for (const expected of ['会议纪要', '工作复盘', '灵感随记']) {
    assert((await state()).data.templates.some(item => item.name === expected), `旧库有默认模板 ${expected}`);
  }
  // 模拟已使用一段时间的资料库，部分内置模板尚未加入“我的模板”。
  for (const id of ['weekly-report', 'project-kickoff']) {
    const item = (await state()).data.templates.find(template => template.id === id);
    if (item) await change(bench, { type: 'deleteTemplate', id, expectedRevision: item.revision });
  }
  const baselineTemplates = (await state()).data.templates;
  const search = library.getByRole('searchbox', { name: '搜索模板' });
  const pickRow = title => library.locator('.template-option').filter({ has: bench.getByTitle(title, { exact: true }) });
  const currentName = library.getByRole('textbox', { name: '模板名称', exact: true });
  const currentBody = library.getByRole('textbox', { name: /^纸笺正文/ });
  const attributes = async scope => {
    const summary = scope.getByText('纸笺属性', { exact: true });
    if (!await summary.evaluate(node => node.closest('details').open)) await summary.click();
  };
  const switchTo = async title => {
    await pickRow(title).click();
    await wait(async () => await currentName.inputValue() === title, '显示模板 ' + title);
  };
  await search.fill('工作周报');
  await pickRow('工作周报').waitFor();
  assert.equal(await library.locator('.template-option:visible').count(), 1, '搜索结果同时过滤我的模板和内置模板');
  await switchTo('工作周报');
  const aiDraft = button(library, 'AI 辅助起草');
  await aiDraft.click();
  await library.getByRole('region', { name: 'AI 起草' }).waitFor();
  await aiDraft.click();
  await button(library, '预览').click();
  await library.getByRole('region', { name: '正文预览' }).getByRole('table').waitFor();
  await search.fill('项目启动');
  await switchTo('项目启动');
  assert.equal(await pickRow('项目启动').getAttribute('aria-pressed'), 'true', '内置模板有可访问的选中状态');
  await search.fill('无此模板名字测试');
  assert.equal(await library.locator('.template-option:visible').count(), 0);
  assert.equal(await library.getByText('没有匹配的模板。', { exact: true }).count(), 1);
  await search.fill('');
  await switchTo('会议纪要');
  const originalBody = await currentBody.inputValue();
  await currentBody.focus();
  await currentBody.evaluate(node => node.setSelectionRange(0, 0));
  await button(library, '插入表格').click();
  assert.match(await currentBody.inputValue(), /\| 项目 \| 说明 \|\n\| --- \| --- \|/);
  await wait(() => currentBody.evaluate(node => node.value.slice(node.selectionStart, node.selectionEnd) === '项目'), '表格插入后恢复正文焦点并选中新表头');
  await button(library, '预览').click();
  assert.equal(await library.getByRole('region', { name: '正文预览' }).getByRole('table').count(), 2);
  await button(library, '返回编辑').click();
  await currentBody.fill(originalBody);
  await switchTo('工作复盘');
  const browsed = await wait(async () => {
    const snapshot = await state();
    return !snapshot.workspace.settingsDrafts?.template && snapshot;
  }, '切换模板后的草稿清除已写盘');
  assert.deepEqual(browsed.data.templates, baselineTemplates, '单纯浏览、预览或还原修改不更新模板或版本');
  assert(!browsed.workspace.settingsDrafts?.template, '切换后没有无意义的模板草稿');
  pass('浏览内置、搜索两组和修改后还原均可直接切换，原件和草稿状态正确');
  const leave = bench.getByRole('dialog', { name: '保存模板修改？' });
  const checkLeaveLayout = () => leave.evaluate(dialog => {
    const style = getComputedStyle(dialog);
    const header = dialog.querySelector('header');
    const close = header.querySelector('button');
    const paper = getComputedStyle(document.querySelector('.workbench')).getPropertyValue('--island-paper').trim();
    const box = dialog.getBoundingClientRect();
    return style.borderTopWidth === '1px' && style.borderRadius === '8px' &&
      style.getPropertyValue('--data-paper').trim() === paper && getComputedStyle(header).display === 'flex' &&
      close.getBoundingClientRect().left > box.left + box.width / 2 &&
      dialog.scrollWidth <= dialog.clientWidth + 1 &&
      document.activeElement === dialog.querySelector('[data-continue-editing]');
  });
  await currentBody.fill('仅待放弃的修改');
  await pickRow('会议纪要').click();
  assert(await checkLeaveLayout(), '未保存确认沿用主题纸色、细边框、右上角关闭和安全初始焦点');
  await shot(bench, 'template-leave-dialog-rice');
  await bench.keyboard.press('Escape');
  await leave.waitFor({ state: 'hidden' });
  assert.equal(await currentBody.inputValue(), '仅待放弃的修改');
  await pickRow('会议纪要').click();
  await button(leave, '继续编辑').click();
  assert.equal(await currentBody.inputValue(), '仅待放弃的修改');
  await pickRow('会议纪要').click();
  await button(leave, '放弃修改').click();
  assert.equal(await currentBody.inputValue(), originalBody, '放弃后准确打开原目标');
  assert.deepEqual((await state()).data.templates, baselineTemplates);
  await currentBody.fill(originalBody + '\n\n本次保存并切换。');
  await pickRow('工作复盘').click();
  await button(leave, '保存并切换').click();
  await wait(async () => await currentName.inputValue() === '工作复盘', '落盘并打开所选模板');
  const afterSwitch = await state();
  assert(afterSwitch.data.templates.find(item => item.name === '会议纪要').text.endsWith('\n\n本次保存并切换。'));
  assert(!afterSwitch.workspace.settingsDrafts?.template);
  pass('真正修改时可继续编辑、放弃或保存后切换，磁盘内容与所选操作一致');
  const legacyTitle = '旧格式样张';
  const legacyText = legacyTitle + '\n# 原样显示\n\n强调字';
  await change(bench, { type: 'saveTemplate', expectedRevision: null, template: {
    id: 'qa-legacy-template', name: legacyTitle, text: legacyText, kind: 'note', categoryId: null,
    favorite: false, priorityLevel: 'normal', tags: [], checklist: [],
    textStyles: [{ start: legacyText.length - 3, end: legacyText.length, bold: true, color: 'red' }],
  } });
  const legacySource = (await state()).data.templates.find(item => item.id === 'qa-legacy-template');
  await switchTo(legacyTitle);
  assert.equal(await currentBody.count(), 0, '旧版富文本原件以只读形式打开');
  await button(library, '转为 Markdown 副本').click();
  assert.equal(await library.getByRole('textbox', { name: '纸笺标题' }).inputValue(), legacyTitle);
  await button(library, '预览').click();
  const legacyPreview = library.getByRole('region', { name: '正文预览' });
  assert.equal(await legacyPreview.getByRole('heading').count(), 0, '旧纸笺的井号在副本中保留为字面文本');
  assert.equal(await legacyPreview.locator('strong').innerText(), '强调字');
  assert.equal(await legacyPreview.locator('strong [data-text-color=red]').innerText(), '强调字');
  await button(library, '保存模板').click();
  const copy = await wait(async () => (await state()).data.templates.find(item => item.name === legacyTitle + '（Markdown）'), '保存 Markdown 副本');
  assert.notEqual(copy.id, legacySource.id);
  assert.equal(copy.bodyFormat, 'markdown');
  assert(copy.textStyles.some(span => span.color === 'red'), '旧模板字色在 Markdown 副本中可继续编辑');
  assert.deepEqual((await state()).data.templates.find(item => item.id === legacySource.id), legacySource);
  pass('旧格式副本保留字面内容和可表达样式，原模板 ID、版本及自定义字色完整保留');
  const longId = 'qa-markdown-expansion';
  const longName = '转义长度边界';
  await change(bench, { type: 'saveTemplate', expectedRevision: null, template: {
    id: longId, name: longName, text: longName + '\n' + '# \n'.repeat(3100),
    kind: 'note', favorite: false, priorityLevel: 'normal', categoryId: null, tags: [], checklist: [],
  } });
  const beforeLongCopy = (await state()).data.templates;
  await switchTo(longName);
  await button(library, '转为 Markdown 副本').click();
  await library.getByText(/转换后的标题和正文超过.*上限/).waitFor();
  assert.equal(await currentName.inputValue(), longName);
  assert(!((await state()).workspace.settingsDrafts?.template));
  assert.deepEqual((await state()).data.templates, beforeLongCopy);
  pass('合法旧稿转义后超过草稿上限，原地显示原因并保留原件');
  await button(library, '新建模板').click();
  await library.getByRole('textbox', { name: '模板名称' }).fill(name);
  await attributes(library);
  const taskType = library.getByRole('checkbox', { name: '支持勾选完成' });
  assert(!(await taskType.isChecked()));
  await taskType.check();
  const category = (await state()).data.categories.find(item => item.name === '工作台账');
  assert(category);
  const categoryPicker = library.getByRole('combobox', { name: '归属分类' });
  await taskType.press('Tab');
  assert(await categoryPicker.evaluate(node => {
    const style = getComputedStyle(node);
    const width = parseFloat(style.outlineWidth);
    return document.activeElement === node && node.matches(':focus-visible') && style.outlineStyle === 'solid'
      && width > 0 && width <= 1.05 && parseFloat(style.outlineOffset) < 0;
  }), '键盘聚焦分类时仍显示可见的单线纸墨细边');
  await shot(bench, 'template-library-field-focus');
  await categoryPicker.selectOption(category.id);
  await library.getByRole('textbox', { name: '纸笺标题' }).fill(title);
  await library.getByRole('textbox', { name: '纸笺正文' }).fill(body);
  await library.getByRole('combobox', { name: '优先级' }).selectOption('urgent');
  await library.getByRole('checkbox', { name: '设为常用' }).check();
  const tag = library.getByRole('textbox', { name: '添加标签' });
  await tag.fill('发布'); await tag.press('Enter');
  const step = library.getByRole('textbox', { name: '新清单项' });
  assert(await library.locator('.template-details').evaluate(details => {
    const rect = (selector) => details.querySelector(selector).getBoundingClientRect();
    const tagField = rect('.paper-tag-editor .paper-add-field');
    const stepField = rect('.paper-checklist-editor .paper-add-field');
    const tagHeading = rect('.paper-tag-editor .paper-editor-heading');
    const stepHeading = rect('.paper-checklist-editor .paper-editor-heading');
    const tagInput = rect('.paper-tag-editor .paper-add-field > input');
    const tagButton = rect('.paper-tag-editor .paper-add-button');
    const stepButton = rect('.paper-checklist-editor .paper-add-button');
    const chips = rect('.paper-tag-list');
    const grid = getComputedStyle(details).gridTemplateColumns.split(' ').length;
    const aligned = grid === 1 ? stepHeading.top >= chips.bottom && Math.abs(tagHeading.left - stepHeading.left) < 1
      : grid === 2 && Math.abs(tagHeading.top - stepHeading.top) < 1 && Math.abs(tagField.top - stepField.top) < 1;
    return aligned && Math.abs(tagField.height - stepField.height) < 1 && chips.top >= tagField.bottom
      && tagInput.height >= 30 && Math.abs(tagButton.height - stepButton.height) < 1
      && Math.abs(tagButton.height - tagInput.height) < 1 && tagButton.left > tagInput.right;
  }), '已增加标签时，两栏标题和输入框仍对齐');
  await step.fill('回读摘要'); await step.press('Enter');
  await bench.getByRole('tab', { name: '外观', exact: true }).click();
  await settingsTab.click();
  assert.equal(await library.getByRole('textbox', { name: '纸笺正文' }).inputValue(), body);
  await attributes(library);
  assert(await library.getByRole('checkbox', { name: '设为常用' }).isChecked(), '切换设置页保留未保存字段');
  // 仅暂缓这一条真实 IPC，验证页面卸载后的保存回执仍完成草稿交接。
  await bench.evaluate(targetName => {
    const original = window.fetch;
    window.fetch = async function(input, options) {
      const url = new URL(input instanceof Request ? input.url : input, location.href);
      if (url.origin === 'http://ipc.localhost' && url.pathname === '/apply_operation' && typeof options?.body === 'string') {
        const { operation } = JSON.parse(options.body);
        if (operation?.type === 'saveTemplate' && operation.template.name === targetName) {
          window.fetch = original;
          await new Promise(resolve => { window.__releaseTemplateSave = resolve; });
        }
      }
      return original.call(window, input, options);
    };
  }, name);
  try {
    await button(library, '保存模板').click();
    await wait(() => bench.evaluate(() => Boolean(window.__releaseTemplateSave)), '模板保存请求已发出');
    await bench.getByRole('tab', { name: '通用', exact: true }).click();
    await library.waitFor({ state: 'hidden' });
  } finally {
    await bench.evaluate(() => { window.__releaseTemplateSave?.(); delete window.__releaseTemplateSave; });
  }
  const template = await wait(async () => (await state()).data.templates.find(item => item.name === name), '创建模板');
  await settingsTab.click();
  await wait(async () => !(await state()).workspace.settingsDrafts?.template, '离页期间成功写盘后草稿仍已清理');
  await switchTo(name);
  assert.equal(await button(library, '另存为新模板').count(), 0, '还原模板页没有伪造版本冲突');
  assert.deepEqual([template.kind, template.categoryId, template.priorityLevel, template.tags, template.favorite],
    ['task', category.id, 'urgent', ['发布'], true]);
  assert.equal(template.checklist[0].done, false);
  await shot(bench, 'template-library-management');
  pass('模板可在纸笺中心建立并保存类型、分类、优先级、标签、清单和常用标识');

  const choose = async (page, keyboard = false, templateName = name) => {
    await button(page, '插入模板').click();
    const picker = page.getByRole('dialog', { name: '插入模板', exact: true });
    const search = picker.getByRole('searchbox', { name: '搜索模板' });
    await search.fill(templateName);
    const option = picker.getByTitle(templateName, { exact: true }).locator('..');
    await option.waitFor();
    if (templateName === name) assert.equal(await option.locator('small').innerText(), category.name, '选择器显示所属分类');
    assert(await picker.evaluate(node => {
      const bounds = node.getBoundingClientRect();
      return bounds.left >= 0 && bounds.top >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight;
    }), '模板选择器位于真实窗口内');
    if (keyboard) await search.press('Enter');
    else await option.click();
    await picker.waitFor({ state: 'hidden' });
  };
  await invoke(main, 'plugin:event|emit', { event: 'request-open', payload: null });
  await capture().waitFor();
  await choose(main, true);
  assert.equal(await capture().inputValue(), fullText);
  await shot(main, 'template-standalone-applied');
  await button(main, '存入纸笺').click();
  const standalone = await wait(async () => (await state()).data.items.find(item => item.text === fullText), '独立快记保存计划');
  assert.equal(standalone.categoryId, category.id);
  assert.deepEqual(standalone.tags, ['发布']);
  assert.equal(standalone.priorityLevel ?? (standalone.priority ? 'urgent' : 'normal'), 'urgent');
  assert.equal(standalone.checklist[0].text, '回读摘要');
  assert.notEqual(standalone.checklist[0].id, template.checklist[0].id);

  await wait(async () => await app.getAttribute('data-mode') === 'peek', '快记保存后返回快捷面板');
  const panel = main.getByTestId('island-feed');
  await button(panel, '快记').click();
  await capture().fill('原快记\n甲乙');
  await capture().evaluate(node => node.setSelectionRange(5, 5));
  await button(panel, '插入模板').click();
  const picker = main.getByRole('dialog', { name: '插入模板', exact: true });
  await picker.getByRole('searchbox', { name: '搜索模板' }).fill(name);
  assert.match(await picker.innerText(), /仅插入正文/);
  await shot(main, 'template-inline-picker');
  await picker.getByRole('button', { name: new RegExp('^' + name) }).click();
  assert.equal(await capture().inputValue(), '原快记\n甲' + body + '乙');
  await button(panel, '存入纸笺').click();
  const inserted = await wait(async () => (await state()).data.items.find(item => item.text === '原快记\n甲' + body + '乙'), '内联快记保存插入的正文');
  assert.equal(inserted.kind, 'note');
  assert.equal(inserted.tags?.length ?? 0, 0);
  assert.equal(inserted.checklist?.length ?? 0, 0);
  pass('独立快记套用并保存结构，面板内非空草稿只在光标插入正文');

  await invoke(main, 'open_workbench', { section: 'calendar' });
  const calendar = bench.getByTestId('calendar-app');
  const calendarInput = calendar.getByTestId('calendar-quick-entry');
  const calendarDate = await calendar.locator('#calendar-quick-target time').getAttribute('datetime');
  await button(calendar, '插入模板纸笺').click();
  const calendarPicker = calendar.getByRole('dialog', { name: '插入模板' });
  await calendarPicker.getByRole('searchbox', { name: '搜索模板' }).fill(copy.name);
  await calendarPicker.locator('.template-option').filter({ has: bench.getByTitle(copy.name, { exact: true }) }).click();
  assert.equal(await calendarInput.inputValue(), copy.text);
  await calendarInput.press('Control+Enter');
  const planned = await wait(async () => (await state()).data.items.find(item => item.text === copy.text), '月历存入 Markdown 模板');
  assert.equal(planned.bodyFormat, 'markdown');
  assert.equal(planned.schedule.date, calendarDate);
  pass('月历从空白套用 Markdown 模板，源码与选中的日期一起保存');

  await invoke(main, 'open_workbench', { section: 'all' });
  await bench.locator('.workbench-create').click();
  const editor = bench.getByRole('dialog', { name: '新建纸笺', exact: true });
  const noteCategory = (await state()).data.defaultCategories.note;
  const editorCategory = editor.getByRole('combobox', { name: '归属分类' });
  const editorTitle = editor.getByRole('textbox', { name: '纸笺标题' });
  const editorText = editor.getByRole('textbox', { name: '纸笺正文' });
  const editorToolbar = editor.getByRole('group', { name: '正文工具', exact: true });
  await button(editorToolbar, '插入模板').waitFor();
  await button(editorToolbar, '加粗').waitFor();
  const titleHint = editor.getByText('请先填写纸笺标题。', { exact: true });
  assert.equal(await titleHint.count(), 0);
  await editorText.fill('先记下正文');
  await titleHint.waitFor();
  assert.equal(await editorTitle.getAttribute('aria-invalid'), 'true');
  assert(await button(editor, '创建纸笺').isDisabled());
  await editorTitle.fill('补上标题');
  assert.equal(await titleHint.count(), 0);
  assert(await button(editor, '创建纸笺').isEnabled());
  await editorText.fill('');
  await editorTitle.fill('');
  await editorCategory.selectOption(category.id);
  await editorCategory.selectOption(noteCategory);
  await choose(editor);
  assert.equal(await editorCategory.inputValue(), noteCategory);
  assert.equal(await editorTitle.inputValue(), title);
  assert.equal(await editorText.inputValue(), body);
  await editorTitle.fill('原纸笺');
  await editorText.fill('甲乙');
  await editorText.evaluate(node => node.setSelectionRange(1, 1));
  await choose(editor, true);
  assert.equal(await editorTitle.inputValue(), '原纸笺');
  assert.equal(await editorText.inputValue(), '甲\n\n' + body + '\n\n乙');
  await wait(async () => editorText.evaluate((node, offset) => document.activeElement === node
    && node.selectionStart === offset && node.selectionEnd === offset, body.length + 3), '插入后恢复正文焦点与光标');
  await shot(bench, 'template-editor-toolbar');
  await editorText.fill('甲乙');
  await editorText.evaluate(node => node.setSelectionRange(0, 0));
  await editorTitle.focus();
  await choose(editor);
  assert.equal(await editorText.inputValue(), '甲乙\n\n' + body);
  pass('纸笺中心缺标题就地提示，编辑标题后套模板追加至文末，正文光标支持中间插入');
  await editorTitle.fill('独立的纸笺副本');
  await editorText.fill('');
  await button(editor, '创建纸笺').click();
  const created = await wait(async () => (await state()).data.items.find(item => item.text === '独立的纸笺副本'), '纸笺中心创建副本');
  assert.equal(created.kind, 'task');
  assert.equal(created.categoryId, noteCategory);
  assert.equal(created.checklist[0].done, false);
  const card = bench.locator(`article[data-entry-id="${created.id}"]`);
  await card.press('F4');
  const note = await wait(() => bench.context().pages().find(page => {
    const params = new URL(page.url()).searchParams;
    return params.get('view') === 'note' && params.get('id') === created.id;
  }), '独立正文编辑窗');
  const noteText = note.getByRole('textbox', { name: '正文', exact: true });
  const noteTitle = note.getByRole('textbox', { name: '纸笺标题', exact: true });
  await noteText.fill('甲乙');
  await noteTitle.fill('');
  await note.getByText('请先填写纸笺标题。', { exact: true }).waitFor();
  assert(await button(note, '保存内容').isDisabled());
  await noteTitle.fill('独立的纸笺副本');
  await noteText.focus();
  await noteText.evaluate(node => node.setSelectionRange(1, 1));
  await choose(note);
  assert.equal(await noteText.inputValue(), '甲\n\n' + body + '\n\n乙');
  await wait(() => noteText.evaluate((node, offset) => document.activeElement === node
    && node.selectionStart === offset && node.selectionEnd === offset, body.length + 3), '独立窗口插入后恢复正文焦点与光标');
  await noteText.fill('甲乙');
  assert.equal(await noteText.inputValue(), '甲乙');
  await noteText.evaluate(node => node.setSelectionRange(0, 0));
  await noteTitle.focus();
  await choose(note);
  assert.equal(await noteText.inputValue(), '甲乙\n\n' + body);
  await button(note, '取消编辑').click();
  await button(note.getByRole('dialog', { name: '放弃当前草稿', exact: true }), '放弃草稿').click();
  await wait(() => !windowFor('悬笺 · 正文编辑'), '独立正文编辑窗退出');
  pass('独立正文编辑窗缺标题时可见原因，标题与正文的模板插入位置正确，取消保留原纸笺');
  const legacyNoteId = 'qa-legacy-styled-note';
  const oldText = '旧纸笺\n原有样式。';
  const oldStyles = [{ start: 4, end: 6, bold: true, color: 'blue' }];
  await change(main, { type: 'saveEntry', id: legacyNoteId, expectedRevision: null, kind: 'note', text: oldText,
    textStyles: oldStyles, categoryId: noteCategory, schedule: null });
  await invoke(bench, 'open_note_window', { id: legacyNoteId, generation: (await state()).generation });
  const oldNote = await wait(() => bench.context().pages().find(page => new URL(page.url()).searchParams.get('id') === legacyNoteId), '旧正文编辑窗');
  const oldBody = oldNote.getByRole('textbox', { name: '正文', exact: true });
  await oldBody.focus();
  await oldBody.evaluate(node => node.setSelectionRange(node.value.length, node.value.length));
  await choose(oldNote, false, '会议纪要');
  const insertedOld = await oldBody.inputValue();
  assert.match(insertedOld, /行动：待填写；负责人：待填写/);
  assert(!insertedOld.includes('## ') && !insertedOld.includes('| ---'), '向旧富文本插入表格和标题时显示可读内容');
  await button(oldNote, '保存内容').click();
  const kept = await wait(async () => (await state()).data.items.find(item => item.id === legacyNoteId && item.text.endsWith(insertedOld)), '旧正文已保存');
  assert.equal(kept.bodyFormat, undefined);
  assert.deepEqual(kept.textStyles, oldStyles);
  if (!oldNote.isClosed()) await button(oldNote, '关闭窗口').click();
  pass('旧纸笺插入 Markdown 表格和标题时得到可读正文，原有字色及粗体保留');
  await card.getByLabel('更多：独立的纸笺副本').click();
  await button(card, '另存为模板').click();
  await library.getByRole('textbox', { name: '模板名称' }).fill('由纸笺另存');
  await button(library, '保存模板').click();
  const savedFromEntry = await wait(async () => (await state()).data.templates.find(item => item.name === '由纸笺另存'), '纸笺另存模板');
  assert.equal(savedFromEntry.text, created.text);
  assert.equal(savedFromEntry.checklist[0].done, false);
  assert.equal(savedFromEntry.schedule, undefined);
  const remove = button(library, '删除模板');
  assert(await remove.evaluate(node => {
    const style = getComputedStyle(node);
    return style.borderTopStyle === 'solid' && parseFloat(style.borderTopWidth) > 0 && Boolean(node.querySelector('svg'));
  }), '删除模板是有边框和图标的按钮');
  await remove.click();
  await button(bench.getByRole('dialog', { name: '删除模板「由纸笺另存」？' }), '删除模板').click();
  await wait(async () => !(await state()).data.templates.some(item => item.id === savedFromEntry.id), '确认删除模板');
  assert((await state()).data.items.some(item => item.id === created.id));
  pass('在正文工具栏套用模板会保留明确选定的分类，非空内容在光标处插入并恢复正文焦点，删除模板保留原纸笺');

  const dataTab = bench.getByRole('tab', { name: '数据与备份', exact: true });
  await button(library, '新建模板').click();
  const privateDraftName = '测试用私人模板草稿';
  await library.getByRole('textbox', { name: '模板名称' }).fill(privateDraftName);
  const backupFile = path.join(run, '模板整库备份.json');
  const selectBackupFile = async (control, title, save = false) => {
    const clicked = control.click();
    clicked.catch(() => {});
    await wait(() => {
      const selection = spawnSync('python', [path.join(__dirname, 'select-owned-file.py'),
        String(getPid()), title, backupFile, ...(save ? ['--save'] : [])],
      { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      if (selection.status === 2) return false;
      assert.equal(selection.status, 0, selection.error?.message || selection.stderr);
      return true;
    }, title, 10000);
    await clicked;
  };
  await dataTab.click();
  await selectBackupFile(button(bench, '导出资料库备份'), '保存悬笺备份', true);
  const exported = await wait(() => {
    try { return JSON.parse(fs.readFileSync(backupFile, 'utf8')); }
    catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
      return false;
    }
  }, '已写出整库备份');
  assert.deepEqual(exported.data.templates.find(item => item.id === template.id), template);
  assert.equal(exported.workspace.settingsDrafts.template.template.name, privateDraftName);
  assert(!exported.data.templates.some(item => item.name === privateDraftName));
  await settingsTab.click();
  const discardCurrent = async () => {
    await button(library, '取消').click();
    await button(leave, '放弃修改').click();
    await wait(async () => !(await state()).workspace.settingsDrafts?.template, '主动放弃模板草稿');
  };
  await discardCurrent();

  const original = windowFor('悬笺 · 纸笺中心');
  assert(original);
  probe('resize', original.hwnd, Math.round(700 * original.dpi / 96), Math.round(520 * original.dpi / 96));
  await wait(async () => await bench.evaluate(() => Math.abs(innerWidth - 700) <= 2), '模板设置窄窗');
  await shot(bench, 'template-library-narrow');
  await change(bench, { type: 'setSettings', settings: { ...(await state()).data.settings, islandTheme: 'graphite', uiFontScale: 120 } });
  await wait(async () => await bench.locator('.workbench').getAttribute('data-theme') === 'graphite', '石墨主题');
  assert(await library.evaluate(node => node.scrollWidth <= node.clientWidth + 1), '窄窗大字体模板设置无横向溢出');
  const scrollStyle = node => ({
    button: getComputedStyle(node, '::-webkit-scrollbar-button').display,
    width: getComputedStyle(node, '::-webkit-scrollbar').width,
  });
  const scrollList = library.locator('aside .template-options');
  assert.deepEqual(await scrollList.evaluate(scrollStyle), { button: 'none', width: '10px' });
  assert(await scrollList.evaluate(node => {
    node.scrollTop = node.scrollHeight;
    const reached = node.scrollTop > 0 && Math.abs(node.scrollTop - node.scrollHeight + node.clientHeight) <= 1;
    node.scrollTop = 0;
    return reached;
  }), '窄窗模板列表可滚到末尾');
  await shot(bench, 'template-library-narrow-dark');
  await button(library, '新建模板').click();
  await currentName.fill('窄窗未保存的模板');
  await button(library, '取消').click();
  assert(await checkLeaveLayout(), '石墨窄窗大字号的确认框主题正确且没有横向溢出');
  await button(leave, '保存修改').waitFor();
  await shot(bench, 'template-leave-dialog-dark-narrow');
  await button(leave, '关闭确认框').click();
  assert.equal(await currentName.inputValue(), '窄窗未保存的模板');
  await discardCurrent();
  await attributes(library);
  await library.getByRole('textbox', { name: '新清单项' }).scrollIntoViewIfNeeded();
  await shot(bench, 'template-properties-narrow-dark');
  const emptyLibrary = async () => {
    for (const item of (await state()).data.templates) {
      await pickRow(item.name).click();
      await button(library, '删除模板').click();
      await button(bench.getByRole('dialog', { name: `删除模板「${item.name}」？` }), '删除模板').click();
      await wait(async () => !(await state()).data.templates.some(candidate => candidate.id === item.id), '删除 ' + item.name);
    }
  };
  await emptyLibrary();
  await library.getByText('还没有模板。', { exact: true }).waitFor();
  await button(library, '新建模板').click();
  await library.getByRole('textbox', { name: '模板名称' }).fill('删空后新建');
  await library.getByRole('textbox', { name: '纸笺正文' }).fill('新的纸笺');
  await button(library, '保存模板').click();
  await wait(async () => (await state()).data.templates.some(item => item.name === '删空后新建'), '从空模板库新建');
  pass('删除全部模板后可从空态重新创建，仍保留已经创建的事项');

  await dataTab.click();
  await selectBackupFile(button(bench, '恢复备份'), '选择悬笺备份');
  const restoreDialog = bench.getByRole('dialog', { name: '恢复备份' });
  await restoreDialog.waitFor();
  await shot(bench, 'template-restore-preview');
  await button(restoreDialog, '确认恢复').click();
  await restoreDialog.waitFor({ state: 'hidden' });
  const restored = await wait(async () => (await state()).data.templates.find(item => item.id === template.id), '恢复备份中的模板');
  assert.deepEqual(restored, template);
  assert((await state()).data.items.some(item => item.id === created.id));
  pass('通过 Windows 文件对话框导出与恢复整库备份，模板字段和既有事项回读一致');
  await settingsTab.click();
  assert.equal(await library.getByRole('textbox', { name: '模板名称' }).inputValue(), privateDraftName);
  await discardCurrent();
  await emptyLibrary();
  const reopenTemplates = async () => {
    const nextMain = await restart();
    await invoke(nextMain, 'open_workbench', { section: 'settings' });
    const nextBench = await wait(() => nextMain.context().pages().find(page =>
      new URL(page.url()).searchParams.get('view') === 'workbench'), '重开纸笺中心');
    await nextBench.getByRole('tab', { name: '纸笺模板', exact: true }).click();
    return { page: nextBench, library: nextBench.getByRole('region', { name: '纸笺模板' }) };
  };
  let reopened = await reopenTemplates();
  assert.deepEqual((await state()).data.templates, [], '删空后重启不补种模板');
  assert((await state()).data.items.some(item => item.id === created.id));
  pass('使用同一个候选程序重启，空模板库和既有事项均保持');
  const field = label => reopened.library.getByRole('textbox', label === '纸笺正文' ? { name: /^纸笺正文/ } : { name: label, exact: true });
  const action = name => button(reopened.library, name);
  const savedDraft = async () => (await state()).workspace.settingsDrafts?.template;
  const layeredBody = [
    '', '## 核对材料', '', '第一行', '软换行。  ', '硬换行后。\\', '反斜线后。', '', '',
    '- [ ] 记录结果', '', '| 项目 | 状态 |', '| --- | --- |', '| 样例 | **已核对** |',
    '', '```text', '  保留代码缩进', '```', '',
  ].join('\n');
  await action('新建模板').click();
  await field('模板名称').fill('重开未提交');
  await field('纸笺正文').fill(layeredBody);
  await attributes(reopened.library);
  await field('添加标签').fill('发布'); await field('添加标签').press('Enter');
  await field('新清单项').fill('未添加的检查步骤');
  reopened = await reopenTemplates();
  assert.equal(await field('模板名称').inputValue(), '重开未提交');
  assert.equal(await field('纸笺标题').inputValue(), '');
  assert.equal(await field('纸笺正文').inputValue(), layeredBody);
  assert.deepEqual((await savedDraft()).template.tags, ['发布']);
  assert.equal(await field('新清单项').inputValue(), '未添加的检查步骤');
  assert.deepEqual((await state()).data.templates, []);
  await field('新清单项').press('Enter');
  await wait(async () => { const d = await savedDraft(); return d && !d.pendingStep && d.template.checklist.length === 1; }, '清单已加入模板草稿');
  const snapshotPath = isolatedSnapshotPath();
  await withSnapshotSharingFailure(snapshotPath, wait, async () => {
    await reopened.library.getByRole('searchbox', { name: '搜索模板' }).fill('工作周报');
    await reopened.library.locator('.template-option').filter({ has: reopened.page.getByTitle('工作周报', { exact: true }) }).click();
    await button(reopened.page.getByRole('dialog', { name: '保存模板修改？' }), '保存并切换').click();
    await action('重试保存模板').waitFor();
    assert.equal(await field('纸笺正文').inputValue(), layeredBody);
    const disk = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
    assert.equal(disk.workspace.settingsDrafts.template.content.body, layeredBody);
    assert.deepEqual(disk.data.templates, []);
  });
  await reopened.library.getByRole('searchbox', { name: '搜索模板' }).fill('');
  await action('重试保存模板').click();
  const restoredName = await wait(async () => {
    const snap = await state();
    return !snap.workspace.settingsDrafts?.template && snap.data.templates.find(t => t.name === '重开未提交');
  }, '成功落盘后模板和草稿一次交接');
  assert.equal(restoredName.text, restoredName.name + '\n' + layeredBody);
  assert.equal(restoredName.bodyFormat, 'markdown');
  assert.equal(await field('纸笺正文').inputValue(), layeredBody, '保存后重新读取 Markdown 正文保留空行、行尾双空格和代码缩进');
  await action('预览').click();
  const markdownPreview = reopened.library.getByRole('region', { name: '正文预览' });
  assert.equal(await markdownPreview.getByRole('heading', { level: 2 }).innerText(), '核对材料');
  assert.equal(await markdownPreview.locator('table td strong').innerText(), '已核对');
  assert.deepEqual(await markdownPreview.locator('table').evaluate(scrollStyle), { button: 'none', width: '10px' });
  assert.deepEqual(await markdownPreview.evaluate(scrollStyle), { button: 'none', width: '10px' });
  assert.deepEqual(await markdownPreview.locator('p').first().evaluate(node => ({
    breaks: node.querySelectorAll('br').length, whitespace: getComputedStyle(node).whiteSpace,
  })), { breaks: 2, whitespace: 'normal' }, '普通单次换行由 Markdown 合段，仅行尾双空格与反斜线产生硬换行');
  assert.equal(await markdownPreview.locator('pre code').textContent(), '  保留代码缩进\n');
  assert(await markdownPreview.getByRole('checkbox').isDisabled(), '正文任务列表预览为只读');
  await shot(reopened.page, 'template-markdown-readback');
  await action('返回编辑').click();
  assert.equal(await field('纸笺正文').inputValue(), layeredBody);
  assert(!(await savedDraft()), '查看已保存模板的预览没有写草稿');
  await field('纸笺正文').fill('仍须保留的本地改动');
  await wait(async () => (await savedDraft())?.content?.body === '仍须保留的本地改动', '保留有原版本的模板编辑');
  await change(reopened.page, { type: 'setTemplateFavorite', id: restoredName.id, favorite: true, expectedRevision: restoredName.revision });
  reopened = await reopenTemplates();
  await action('另存为新模板').waitFor();
  assert.equal(await field('纸笺正文').inputValue(), '仍须保留的本地改动');
  await action('另存为新模板').click();
  assert.equal(await field('模板名称').inputValue(), '重开未提交（副本）');
  await action('保存模板').click();
  await wait(async () => (await state()).data.templates.length === 2 && !(await savedDraft()), '冲突模板另存后清除草稿');
  const originalTemplate = (await state()).data.templates.find(t => t.id === restoredName.id);
  assert.equal(originalTemplate.favorite, true);
  assert.equal(originalTemplate.text, restoredName.text);
  await reopened.library.locator('.template-option').filter({ has: reopened.page.getByTitle('重开未提交', { exact: true }) }).click();
  await field('纸笺正文').fill('源模板已删除的草稿');
  await change(reopened.page, { type: 'deleteTemplate', id: originalTemplate.id, expectedRevision: originalTemplate.revision });
  await action('另存为新模板').waitFor();
  assert.equal(await action('查看最新版本').count(), 0);
  await action('另存为新模板').click();
  assert.equal(await field('模板名称').inputValue(), '重开未提交（副本2）');
  await action('保存模板').click();
  await wait(async () => (await state()).data.templates.length === 2 && !(await savedDraft()), '原模板删除后另存');
  await reopenTemplates();
  assert(!(await savedDraft()));
  pass('模板草稿退出重开保留空标题、多行正文、标签和待加步骤；写入失败原地重试，模板变更或删除均能另存且已保存草稿不会复活');
};
