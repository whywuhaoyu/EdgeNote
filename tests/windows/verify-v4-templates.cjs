const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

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
  await button(library, '新建模板').click();
  await library.getByRole('textbox', { name: '模板名称' }).fill(name);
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
    return Math.abs(tagHeading.top - stepHeading.top) < 1 && Math.abs(tagField.top - stepField.top) < 1
      && Math.abs(tagField.height - stepField.height) < 1 && chips.top >= tagField.bottom
      && Math.abs(tagInput.height - 34) < 1 && Math.abs(tagButton.height - stepButton.height) < 1
      && Math.abs(tagButton.height - tagInput.height) < 1 && tagButton.left > tagInput.right;
  }), '已增加标签时，两栏标题和输入框仍对齐');
  await step.fill('回读摘要'); await step.press('Enter');
  await bench.getByRole('tab', { name: '外观', exact: true }).click();
  await settingsTab.click();
  assert.equal(await library.getByRole('textbox', { name: '纸笺正文' }).inputValue(), body);
  assert(await library.getByRole('checkbox', { name: '设为常用' }).isChecked(), '切换设置页保留未保存字段');
  await button(library, '保存模板').click();
  const template = await wait(async () => (await state()).data.templates.find(item => item.name === name), '创建模板');
  assert.deepEqual([template.kind, template.categoryId, template.priorityLevel, template.tags, template.favorite],
    ['task', category.id, 'urgent', ['发布'], true]);
  assert.equal(template.checklist[0].done, false);
  await shot(bench, 'template-library-management');
  pass('模板可在纸笺中心建立并保存类型、分类、优先级、标签、清单和常用标识');

  const choose = async (page, keyboard = false) => {
    await button(page, '插入模板').click();
    const picker = page.getByRole('dialog', { name: '插入模板', exact: true });
    const search = picker.getByRole('searchbox', { name: '搜索模板' });
    await search.fill(name);
    const option = picker.getByRole('button', { name: new RegExp('^' + name) });
    await option.waitFor();
    assert.equal(await option.locator('small').innerText(), category.name, '选择器显示所属分类');
    assert(await picker.evaluate(node => {
      const bounds = node.getBoundingClientRect();
      return bounds.left >= 0 && bounds.top >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight;
    }), '模板选择器位于真实窗口内');
    if (keyboard) await search.press('Enter');
    else await picker.getByRole('button', { name: new RegExp('^' + name) }).click();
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
  await editorTitle.fill('独立的纸笺副本');
  await editorText.fill('');
  await button(editor, '创建纸笺').click();
  const created = await wait(async () => (await state()).data.items.find(item => item.text === '独立的纸笺副本'), '纸笺中心创建副本');
  assert.equal(created.kind, 'task');
  assert.equal(created.categoryId, noteCategory);
  assert.equal(created.checklist[0].done, false);
  const card = bench.locator(`article[data-entry-id="${created.id}"]`);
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
  await selectBackupFile(button(bench, '导出完整备份'), '保存悬笺备份', true);
  const exported = await wait(() => {
    try { return JSON.parse(fs.readFileSync(backupFile, 'utf8')); }
    catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
      return false;
    }
  }, '已写出整库备份');
  assert.deepEqual(exported.data.templates.find(item => item.id === template.id), template);
  await settingsTab.click();

  const original = windowFor('悬笺 · 纸笺中心');
  assert(original);
  probe('resize', original.hwnd, Math.round(700 * original.dpi / 96), Math.round(520 * original.dpi / 96));
  await wait(async () => await bench.evaluate(() => Math.abs(innerWidth - 700) <= 2), '模板设置窄窗');
  await shot(bench, 'template-library-narrow');
  await change(bench, { type: 'setSettings', settings: { ...(await state()).data.settings, islandTheme: 'graphite', uiFontScale: 120 } });
  await wait(async () => await bench.locator('.workbench').getAttribute('data-theme') === 'graphite', '石墨主题');
  assert(await library.evaluate(node => node.scrollWidth <= node.clientWidth + 1), '窄窗大字体模板设置无横向溢出');
  await shot(bench, 'template-library-narrow-dark');
  const emptyLibrary = async () => {
    for (const item of (await state()).data.templates) {
      await library.getByRole('button', { name: new RegExp('^' + item.name) }).click();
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
  await emptyLibrary();
  await restart();
  assert.deepEqual((await state()).data.templates, [], '删空后重启不补种模板');
  assert((await state()).data.items.some(item => item.id === created.id));
  pass('使用同一个候选程序重启，空模板库和既有事项均保持');
};
