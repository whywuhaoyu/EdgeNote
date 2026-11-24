const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

module.exports = async function verifyWorkbenchEdit({ bench, state, wait, shot, pass, probe, windowFor, run, dataDir, getPid }) {
  const button = (name, holder = bench) => holder.getByRole('button', { name, exact: true });
  const createCategory = button('新建分类', bench.locator('.category-rail'));
  const categoryDialog = bench.getByRole('dialog', { name: '新建分类', exact: true });
  const categoryName = categoryDialog.getByRole('textbox', { name: '分类名称', exact: true });
  const categoryIcon = holder => holder.locator(':scope > svg.glyph > path').getAttribute('d');
  const focused = locator => locator.evaluate(node => document.activeElement === node);
  const categoryActions = name => button(`分类操作：${name}`);
  const categoryMenu = name => bench.getByRole('menu', { name: `${name}的分类操作`, exact: true });

  await createCategory.click();
  await wait(() => focused(categoryName), '分类弹窗名称获得焦点');
  assert(await button('保存', categoryDialog).isDisabled());
  await categoryName.fill('归档');
  await categoryDialog.getByText('「归档」是系统分类。', { exact: true }).waitFor();
  const existing = (await state()).data.categories[0].name;
  await categoryName.fill(existing);
  await categoryDialog.getByText('已有同名分类。', { exact: true }).waitFor();
  await categoryName.fill('x'.repeat((await state()).data.settings.categoryNameLimit + 1));
  assert.equal(await categoryName.getAttribute('aria-invalid'), 'true');
  assert(await button('保存', categoryDialog).isDisabled());
  await categoryName.press('Escape');
  await categoryDialog.waitFor({ state: 'hidden' });
  assert(await focused(createCategory), '关闭分类弹窗后焦点回到触发按钮');

  const original = await wait(() => windowFor('悬笺 · 纸笺中心'), '工作台原生窗口');
  const scale = original.dpi / 96;
  const resize = async (width, height) => {
    probe('resize', original.hwnd, width, height);
    await wait(async () => {
      const actual = windowFor('悬笺 · 纸笺中心');
      const viewport = await bench.evaluate(() => [innerWidth * devicePixelRatio, innerHeight * devicePixelRatio]);
      return actual?.hwnd === original.hwnd && Math.abs(actual.width - width) <= 1 && Math.abs(actual.height - height) <= 1 &&
        Math.abs(viewport[0] - width) <= 2 && Math.abs(viewport[1] - height) <= 2;
    }, '工作台原生和 WebView 完成缩放');
  };
  const categoryTitle = '项目附件回归';
  try {
    await resize(Math.round(700 * scale), Math.round(520 * scale));
    for (const label of ['全部纸笺', '今日与逾期', '工作台账']) {
      const text = button(label, bench.locator('.category-rail')).locator('.category-label');
      assert(await text.evaluate(node => node.scrollWidth <= node.clientWidth), `窄窗完整显示短分类 ${label}`);
    }
    await createCategory.click();
    await categoryName.fill(categoryTitle);
    const icon = await categoryIcon(categoryDialog.locator('.category-name-field'));
    assert(await categoryDialog.locator('.category-name-field > .glyph').evaluate(node => {
      const style = getComputedStyle(node);
      return style.backgroundColor === 'rgba(0, 0, 0, 0)' && style.boxShadow === 'none' && style.filter === 'none';
    }), '分类预览图标采用无底块的线稿');
    assert(await categoryDialog.evaluate(node => {
      const { left, top, right, bottom } = node.getBoundingClientRect();
      return left >= 0 && top >= 0 && right <= innerWidth + 1 && bottom <= innerHeight + 1 && node.scrollWidth <= node.clientWidth + 1;
    }), '窄窗内完整显示分类弹窗和按钮');
    await shot(bench, 'category-dialog-narrow');
    await button('保存', categoryDialog).click();
    await categoryDialog.waitFor({ state: 'hidden' });
    assert.equal(await categoryIcon(button(categoryTitle, bench.locator('.category-rail'))), icon);
    assert(await focused(createCategory), '保存后焦点回到分类入口');
  } finally {
    await resize(original.width, original.height);
  }

  const categoryRow = bench.locator('.category-order-row').filter({ has: categoryActions(categoryTitle) });
  await categoryRow.hover();
  assert(await categoryRow.evaluate(node => {
    const grip = node.querySelector('.order-grip').getBoundingClientRect();
    const count = node.querySelector('.category-count').getBoundingClientRect();
    return Math.abs(grip.left + grip.width / 2 - count.left - count.width / 2) < 1 &&
      Math.abs(grip.top + grip.height / 2 - count.top - count.height / 2) < 1;
  }), '分类拖柄和事项数字严格居中对齐');
  await categoryActions(categoryTitle).press('Enter');
  const actions = categoryMenu(categoryTitle);
  assert(await focused(actions.getByRole('menuitem', { name: '重命名', exact: true })));
  await bench.keyboard.press('ArrowDown');
  assert(await focused(actions.getByRole('menuitem', { name: '删除分类', exact: true })));
  await bench.keyboard.press('Escape');
  await actions.waitFor({ state: 'hidden' });
  assert(await focused(categoryActions(categoryTitle)), '关菜单后焦点回到分类操作');
  await categoryActions(categoryTitle).press('ArrowDown');
  await actions.getByRole('menuitem', { name: '重命名', exact: true }).press('Enter');
  const rename = bench.getByRole('dialog', { name: '重命名分类', exact: true });
  const renameInput = rename.getByRole('textbox', { name: '分类名称', exact: true });
  assert.equal(await renameInput.inputValue(), categoryTitle);
  const nextName = '学习附件回归';
  await renameInput.fill(nextName);
  const renameIcon = await categoryIcon(rename.locator('.category-name-field'));
  await button('保存', rename).click();
  await rename.waitFor({ state: 'hidden' });
  const category = await wait(async () => (await state()).data.categories.find(item => item.name === nextName), '保存分类改名');
  assert.equal(await categoryIcon(button(nextName, bench.locator('.category-rail'))), renameIcon);
  assert(await focused(categoryActions(nextName)), '退出重命名弹窗后焦点回到原分类操作');
  assert.equal(await bench.locator('.workbench-heading').getByRole('button', { name: /重命名|删除分类/ }).count(), 0);
  const baseline = await state();
  const systemName = baseline.data.categories.find(value => value.id === baseline.data.defaultCategories.note).name;
  await categoryActions(systemName).press('Enter');
  const builtInDelete = categoryMenu(systemName).getByRole('menuitem', { name: '删除分类', exact: true });
  assert(await builtInDelete.isDisabled());
  await builtInDelete.getByText('系统分类不可删除。', { exact: true }).waitFor();
  await bench.keyboard.press('Escape');
  pass('分类图标无底块，分类数字与拖柄对齐，重命名和删除放在分类行菜单，支持键盘与系统分类保护');

  const testFile = name => {
    const target = path.join(run, name);
    fs.writeFileSync(target, '仅用于隔离验收。', { flag: 'wx' });
    return target;
  };
  const firstName = '附件选择验收一.txt';
  const secondName = '附件选择验收二.txt';
  const firstFile = testFile(firstName);
  const secondFile = testFile(secondName);
  const editor = bench.locator('form.workbench-editor');
  const editorTitle = editor.getByRole('textbox', { name: '纸笺标题', exact: true });
  const editorText = editor.getByRole('textbox', { name: '纸笺正文', exact: true });
  const attachments = editor.getByRole('region', { name: '引用与附件', exact: true });
  const selectFile = async target => {
    const addAttachment = button('添加附件', attachments);
    const pressed = addAttachment.click();
    pressed.catch(() => {});
    await wait(() => {
      const result = spawnSync('python', [path.join(__dirname, 'select-owned-file.py'), String(getPid()), '选择要引用的文件', target],
        { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      if (result.status === 2) return false;
      assert.equal(result.status, 0, result.error?.message || result.stderr);
      return true;
    }, '选择隔离目录内的合成附件或取消', 10000);
    await pressed;
    await wait(() => addAttachment.isEnabled(), '文件选择返回纸笺中心');
  };
  const expandAttachments = async () => {
    await editor.locator('summary').filter({ hasText: '标签、清单与附件' }).click();
    await button('添加附件', attachments).waitFor();
  };
  const storedFileNames = entry => (entry.references ?? []).map(reference => path.basename(reference.target));

  const itemTitle = '工作台附件验收事项';
  const priorityField = editor.locator('.editor-priority-field select');
  await bench.locator('.workbench-create').click();
  await editorTitle.fill(itemTitle);
  const fieldColor = () => priorityField.evaluate(node => getComputedStyle(node).color);
  const normalColor = await fieldColor();
  await priorityField.selectOption('urgent');
  const urgentColor = await fieldColor();
  await priorityField.selectOption('important');
  const importantColor = await fieldColor();
  assert.equal(new Set([normalColor, urgentColor, importantColor]).size, 3, '三个优先级字段颜色不同');
  await expandAttachments();
  await selectFile('--cancel');
  assert.equal(await attachments.locator('.editor-references-row').count(), 0);
  await selectFile(firstFile);
  await attachments.getByText(firstName, { exact: false }).waitFor();
  await shot(bench, 'new-entry-native-attachment');
  await button('创建纸笺', editor).click();
  await editor.waitFor({ state: 'hidden' });
  const item = await wait(async () => (await state()).data.items.find(entry => entry.text === itemTitle), '新建事项及附件已写入');
  assert.equal(item.categoryId, category.id);
  assert.deepEqual(storedFileNames(item), [firstName]);
  const itemRow = bench.locator('article[data-entry-id="' + item.id + '"]');
  assert.equal(await itemRow.locator('.entry-priority[data-priority=important]').innerText(), '重要');
  const desktopNote = itemRow.getByRole('button', { name: `编辑正文：${itemTitle}`, exact: true });
  assert.equal(await desktopNote.getAttribute('aria-keyshortcuts'), 'F4');
  assert(await desktopNote.evaluate(node => {
    const style = getComputedStyle(node);
    return node.getBoundingClientRect().height >= 28 && style.borderRadius === '6px' && Boolean(node.querySelector('svg')) && node.textContent.trim() === '编辑正文';
  }), '正文按钮显示笔形图标和文字，保留 F4');

  const openItem = async () => {
    await itemRow.locator('.entry-open').click();
    await expandAttachments();
  };
  await openItem();
  const editDialog = bench.getByRole('dialog', { name: '编辑纸笺', exact: true });
  await editDialog.waitFor();
  assert(await editDialog.evaluate(node => {
    const bounds = node.getBoundingClientRect();
    return node.matches(':modal') && Math.abs(bounds.left + bounds.width / 2 - innerWidth / 2) <= 1;
  }), '编辑纸笺使用居中的独立弹窗');
  assert(await editor.locator('.entry-editor-sections').evaluate(node => {
    const cards = [...node.querySelectorAll(':scope > details')];
    return cards.length === 3 && cards.every((card, index) => {
      const style = getComputedStyle(card);
      const hasBorder = style.borderTopStyle === 'solid' && style.borderBottomStyle === 'solid' &&
        parseFloat(style.borderTopWidth) * devicePixelRatio >= 0.99 && parseFloat(style.borderBottomWidth) * devicePixelRatio >= 0.99;
      return hasBorder && (!index || card.getBoundingClientRect().top - cards[index - 1].getBoundingClientRect().bottom >= 7);
    });
  }), '截止与提醒、标签清单附件和专注各有独立边框和间距');
  await attachments.getByText(firstName, { exact: false }).waitFor();
  assert(await button('在资源管理器中显示', attachments).isEnabled());
  await selectFile(firstFile);
  assert.equal(await attachments.locator('.editor-references-row').count(), 1, '再次选择同一文件不重复添加');
  await selectFile(secondFile);
  await attachments.getByText(secondName, { exact: false }).waitFor();
  const templateTrigger = button('插入模板', editDialog);
  await templateTrigger.click();
  const templatePicker = bench.getByRole('dialog', { name: '插入模板', exact: true });
  await templatePicker.waitFor();
  await templatePicker.getByRole('searchbox').press('Escape');
  await templatePicker.waitFor({ state: 'hidden' });
  assert(await editDialog.isVisible(), '关闭模板选择器后仍留在编辑纸笺弹窗');
  assert(await focused(templateTrigger), '关闭模板选择器后恢复编辑工具栏焦点');
  assert.equal(await editorTitle.inputValue(), itemTitle);
  assert.equal(await attachments.locator('.editor-references-row').count(), 2, '开关模板选择器保留事项草稿中的附件');
  await attachments.getByRole('button', { name: /移除引用：附件选择验收一/ }).click();
  await button('保存', editor).click();
  await editor.waitFor({ state: 'hidden' });
  await openItem();
  assert.equal(await attachments.locator('.editor-references-row').count(), 1);
  await attachments.getByText(secondName, { exact: false }).waitFor();
  const disk = JSON.parse(fs.readFileSync(path.join(dataDir, 'edgenote-v3.json'), 'utf8'));
  assert.deepEqual(storedFileNames(disk.data.items.find(entry => entry.id === item.id)), [secondName]);
  assert(fs.existsSync(firstFile), '移除引用保留原文件');
  await shot(bench, 'edit-entry-attachment-reopened');
  const beforeTemplate = (await state()).data;
  const savedEntry = beforeTemplate.items.find(entry => entry.id === item.id);
  const template = beforeTemplate.templates.find(value => value.name === '会议纪要');
  const templateCategory = beforeTemplate.categories.find(category => category.id ===
    (template.categoryId ?? beforeTemplate.defaultCategories[template.kind]));
  await templateTrigger.click();
  const templateRow = templatePicker.locator('.template-option').filter({ hasText: template.name });
  await templateRow.getByText(templateCategory.name, { exact: true }).waitFor();
  await shot(bench, 'edit-entry-template-categories');
  await templateRow.click();
  await templatePicker.waitFor({ state: 'hidden' });
  assert.equal(await editorTitle.inputValue(), itemTitle);
  assert.equal(await editorText.inputValue(), template.text.split('\n').slice(1).join('\n'));
  await button('保存', editor).click();
  await editor.waitFor({ state: 'hidden' });
  const withTemplate = await wait(async () => (await state()).data.items.find(entry => entry.id === item.id &&
    entry.text.startsWith(itemTitle + '\n')), '编辑纸笺插入模板内容已写入');
  assert.deepEqual([withTemplate.kind, withTemplate.categoryId, withTemplate.priorityLevel, withTemplate.references, withTemplate.schedule],
    [savedEntry.kind, savedEntry.categoryId, savedEntry.priorityLevel, savedEntry.references, savedEntry.schedule]);
  pass('工作台原生文件选择支持取消、新建和编辑附加、同文件去重、保存重开、移除引用，保留原文件');
  pass('已有纸笺在居中弹窗编辑，模板显示分类，插入正文保留标题、分类、优先级、排期与附件');
  await bench.locator('.workbench-status').getByText('已记下', { exact: true }).waitFor();
  await button('设置').click();
  await bench.getByRole('tab', { name: '停靠', exact: true }).click();
  await bench.getByText('自动保存', { exact: true }).waitFor();
  assert.equal(await bench.getByText('已记下', { exact: true }).count(), 0, '设置不显示上一条纸笺的保存提示');
  await shot(bench, 'settings-no-entry-saved-notice');
  pass('新建或编辑后的保存提示留在纸笺页面，进入设置与停靠页时只保留设置自己的反馈');
};
