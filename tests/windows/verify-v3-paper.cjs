const assert = require('node:assert/strict');

module.exports = async function verifyPaper({ bench, invoke, state, change, day, wait, shot, pass, getPage, probe, windowFor, visual }) {
  const search = bench.getByRole('searchbox', { name: '搜索事项和便签' });
  const entry = async id => (await state()).data.items.find(item => item.id === id);
  const title = '评审纪要', other = '书单', checkText = '整理本次结论';
  const card = name => bench.locator('.workbench-entry').filter({ has: bench.getByRole('button', { name, exact: true }) });
  const restored = name => bench.getByRole('button', { name: '还原：' + name });
  const openMore = async name => card(name).locator('summary.entry-menu-trigger, .entry-more summary').click();
  const list = () => bench.getByRole('button', { name: '列表', exact: true }).click();
  const geometry = () => windowFor('悬笺 · 桌面便签');
  let note;
  try {
    await bench.getByRole('button', { name: '便签看板', exact: true }).click();
    const pin = bench.getByRole('button', { name: '工作台置顶' });
    await pin.click();
    await wait(() => (probe('info', windowFor('悬笺 · 工作台').hwnd).exStyle & 8) !== 0, '工作台原生窗口置顶');
    await pin.click();
    await wait(() => (probe('info', windowFor('悬笺 · 工作台').hwnd).exStyle & 8) === 0, '取消原生工作台置顶');
    await bench.getByRole('button', { name: '全部事项', exact: true }).click();
    for (const date of [day(-1), day()]) await change(bench, { type: 'setDone', id: 'repeat-two', date, done: false });
    await bench.getByRole('button', { name: '今日与逾期', exact: true }).click();
    await bench.getByRole('heading', { name: '今日与逾期', exact: true }).waitFor();
    assert.equal(await bench.locator('article[data-entry-id^="backlog-"]').count(), 0);
    assert.equal(await bench.locator('article[data-entry-id="repeat-two"]').count(), 2);
    await bench.getByRole('button', { name: '今日事务', exact: true }).click();
    const periods = bench.locator('article[data-entry-id="repeat-two"]');
    await wait(async () => await periods.count() === 2, '工作台今日列表按原期日显示两条');
    const firstPeriod = periods.and(bench.locator(`[data-occurrence="${day(-1)}"]`));
    const secondPeriod = periods.and(bench.locator(`[data-occurrence="${day()}"]`));
    await firstPeriod.locator('.entry-open').press('Enter');
    const occurrenceEditor = bench.getByRole('form', { name: '编辑事项', exact: true });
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
    await bench.getByRole('button', { name: '便签看板', exact: true }).click();
    await search.fill(title);
    const originalText = (await entry('paper-a')).text;
    const cardBorder = await card(title).evaluate(node => getComputedStyle(node).borderTopColor);
    await card(title).getByRole('button', { name: title, exact: true }).evaluate(button => {
      const frames = [];
      const request = window.requestAnimationFrame;
      window.requestAnimationFrame = callback => { frames.push(callback); return 0; };
      try { button.click(); }
      finally { window.requestAnimationFrame = request; }
      window.releaseEditorFrames = () => new Promise(resolve => request.call(window, time => {
        frames.forEach(callback => callback(time));
        resolve();
      }));
    });
    const editor = bench.getByRole('form', { name: '编辑事项', exact: true });
    const extras = editor.locator('details.entry-editor-disclosure').filter({
      has: bench.getByText('标签、清单与附件', { exact: true }),
    });
    const tags = extras.getByRole('textbox', { name: '添加标签' });
    assert.equal(await extras.getAttribute('open'), null, '标签与清单默认收起');
    await extras.locator('summary').click();
    await tags.focus();
    await bench.evaluate(() => window.releaseEditorFrames());
    assert.ok(await tags.evaluate(node => node === document.activeElement),'编辑器的延迟聚焦不应抢走已聚焦的标签框');
    assert.deepEqual(await tags.evaluate(node => ({
      border: getComputedStyle(node).borderTopWidth, inputOutline: getComputedStyle(node).outlineStyle,
      fieldOutline: getComputedStyle(node.parentElement).outlineStyle,
    })), { border: '0px', inputOutline: 'none', fieldOutline: 'solid' }, '标签输入只由外层绘制焦点');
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
    await tags.fill('讨论');
    assert.equal(await tags.inputValue(),'讨论');
    await tags.press('Enter');
    await editor.getByRole('button', { name: '移除标签：讨论', exact: true }).waitFor();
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
    await extras.getByRole('textbox', { name: '新清单项' }).fill(checkText);
    await extras.getByRole('button', { name: '添加清单项' }).click();
    await editor.getByRole('combobox', { name: '优先级', exact: true }).selectOption('important');
    const richDraft = editor.getByRole('textbox', { name: '事项内容', exact: true });
    await richDraft.evaluate(input => { input.focus(); const start = input.value.indexOf('\n') + 1; input.setSelectionRange(start, start + 4); });
    await richDraft.press('Control+b');
    await richDraft.press('Control+i');
    await editor.getByRole('button', { name: '朱红', exact: true }).click();
    await editor.locator('.text-format-preview [data-text-color=red][data-text-bold=true][data-text-italic=true]').waitFor();
    if (visual) await shot(bench, '08-workbench-editor');
    await editor.getByRole('button', { name: '保存', exact: true }).click();
    await wait(async () => (await entry('paper-a')).tags?.includes('讨论'), '保存标签');
    await wait(async () => await card(title).getAttribute('data-editing') === null, '保存后清除编辑高亮');
    assert.equal((await entry('paper-a')).priorityLevel, 'important');
    assert.equal((await entry('paper-a')).text, originalText, '录入标签不应改写便签正文');
    const textStyles = (await entry('paper-a')).textStyles;
    assert.equal(textStyles.length,1);
    assert.equal(textStyles[0].color,'red');
    assert.ok(textStyles[0].bold && textStyles[0].italic);
    assert.equal(originalText.slice(textStyles[0].start,textStyles[0].end),'讨论交付');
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
    await showItem(other);
    assert.equal(await card(other).getAttribute('data-editing'), 'true');
    const otherText = (await entry('paper-b')).text;
    const temporary = otherText + '\n切换保护验证';
    await richDraft.fill(temporary);
    await wait(async () => (await state()).data.drafts?.main?.text === temporary, '正在编辑的草稿落盘');
    await showItem(title);
    await bench.getByRole('alertdialog', { name: '请先处理当前编辑' }).getByRole('button', { name: '继续编辑' }).click();
    assert.equal(await richDraft.inputValue(), temporary);
    await richDraft.fill(otherText);
    await showItem(title);
    assert.equal(await card(title).getAttribute('data-editing'), 'true');
    await editor.getByRole('button', { name: '关闭编辑', exact: true }).click();
    await editor.waitFor({ state: 'hidden' });
    await wait(async () => !(await state()).data.drafts?.main, '改回原内容后可切换且清理旧草稿');
    pass('编辑未改可直接切换，真实改动会保护草稿，改回原内容后可继续切换');

    const preset = bench.getByRole('combobox', { name: '纸墨预设', exact: true });
    const before = (await state()).data.settings.islandTheme || 'warm';
    assert.equal(await preset.locator('option').count(), 10);
    for (const theme of ['rice', 'graphite', 'aurora', before]) {
      await preset.selectOption(theme);
      await wait(async () => (await state()).data.settings.islandTheme === theme &&
        await bench.locator('.workbench').getAttribute('data-theme') === theme, '应用纸墨预设 ' + theme);
    }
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
    await search.press('F4');
    assert.equal(Boolean((await state()).workspace.windows['paper-a']?.visible), false);
    await card(title).press('F4');
    note = await getPage('note');
    assert.equal(new URL(note.url()).searchParams.get('id'), 'paper-a');
    pass('工作台 F4 打开当前焦点纸笺；搜索框内 F4 不打开窗口');
    const beforeFold = await wait(geometry, '独立便签原生窗口');
    assert.equal(await note.getByRole('checkbox', { name: checkText }).isChecked(), false);
    await note.getByRole('checkbox', { name: checkText }).click();
    await wait(() => card(title).getByRole('checkbox', { name: checkText }).isChecked(), '独立便签勾选同步工作台');
    const draftBody = note.getByRole('textbox', { name: '编辑便签', exact: true });
    await draftBody.fill('已记录讨论要点');
    if (visual) {
      await shot(note, '09-note-focused');
      await draftBody.blur();
    }
    await shot(note, '09-note');
    const saveStatus = note.locator('.note-save-status');
    await wait(async () => (await saveStatus.innerText()) === '草稿已保留', '便签正文草稿先完成落盘');
    const draftCheck = note.getByRole('checkbox', { name: checkText });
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
    await note.getByRole('button', { name: '收起便签' }).click();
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
    await note.getByRole('button', { name: /展开便签/ }).click();
    await wait(async () => {
      const rect = await geometry();
      return rect && ['left', 'top', 'width', 'height'].every(key => Math.abs(rect[key] - beforeFold[key]) <= 2);
    }, '展开还原原位置与尺寸');
    const body = note.getByRole('textbox', { name: '编辑便签', exact: true });
    assert.equal(await body.inputValue(), '已记录讨论要点');
    await body.fill('已记录讨论要点，并补充最终结论');
    await note.getByRole('button', { name: '保存内容', exact: true }).click();
    await wait(async () => (await entry('paper-a')).text.includes('并补充最终结论'), '展开继续编辑并保存');
    assert.equal((await entry('paper-a')).schedule.date, day(2), '编辑桌面便签保留其月历日期');
    const addLine = note.getByRole('textbox', { name: '新清单项' });
    await addLine.fill('寄出修改稿');
    const revisionBeforeAdd = (await entry('paper-a')).revision;
    // Make one real write through the workbench in the interval between editing and submitting.
    // Both window messages are started in one JS turn so the note uses its displayed revision.
    await note.evaluate(async ({ expected, generation, priority }) => {
      const internals = window.__TAURI_INTERNALS__;
      const write = internals.invoke('apply_operation', { generation, operation: { type: 'setPriority', id:'paper-a', priority } });
      const input = document.querySelector('input[aria-label="新清单项"]');
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      const result = await write;
      if (!result.applied || result.snapshot.data.items.find(i => i.id === 'paper-a').revision !== expected + 1)
        throw Error('无法布置并发编辑');
    }, { expected: revisionBeforeAdd, generation:(await state()).generation, priority:!(await entry('paper-a')).priority });
    await wait(async()=>await note.getByText(/清单已在另一窗口更改/).count()>0,'独立便签收到清单版本冲突');
    assert.equal(await addLine.inputValue(),'寄出修改稿');
    assert(!(await entry('paper-a')).checklist.some(row=>row.text==='寄出修改稿'));
    await addLine.press('Enter');
    await wait(async () => (await entry('paper-a')).checklist.filter(row => row.text === '寄出修改稿').length === 1, '清单冲突后保留输入并成功重试');
    pass('桌面保存正文保留月历日期，清单写入发生冲突仍可直接重试');
    await note.getByRole('button', { name: '关闭便签' }).click();
    note = undefined;
    pass('独立便签贴右边收成竖条，回到原位后能继续编辑上次草稿；清单三处一致');
    pass('独立便签清单编辑与落盘反馈一致');

    await wait(() => !geometry(), '关闭独立便签后再打开旧草稿');
    const savedEntry = await entry('paper-a');
    const legacyText = savedEntry.text + '\n旧草稿中的补充';
    await change(bench, { type:'saveDraft', id:'note-paper-a', draft:{
      kind:'note', editingId:'paper-a', baseRevision:savedEntry.revision, text:legacyText,
      categoryId:savedEntry.categoryId, schedule:savedEntry.schedule,
    } });
    await card(title).press('F4');
    note = await getPage('note');
    // 关闭便签只是隐藏同一个 WebView，重新加载才能从磁盘快照读取旧草稿。
    await note.reload();
    await wait(async () => (await note.getByRole('textbox',{name:'编辑便签',exact:true}).inputValue()).includes('旧草稿中的补充'),
      '独立便签读取存量草稿');
    await note.getByRole('checkbox',{name:checkText}).waitFor();
    if (visual) await shot(note, '09-note-legacy-checklist');
    await note.getByRole('button',{name:'保存内容',exact:true}).click();
    await wait(async () => (await entry('paper-a')).text === legacyText,'正常保存旧正文草稿');
    assert.deepEqual((await entry('paper-a')).checklist,savedEntry.checklist,'旧正文草稿不会覆盖原清单');
    await note.getByRole('textbox',{name:'编辑便签',exact:true}).fill('独立窗口待确认的正文');
    await change(bench, {type:'setPriority', id:'paper-a', priority:false});
    const discard = note.getByRole('button', {name:'放弃此稿',exact:true});
    await discard.click();
    const noteConfirmation = note.getByRole('dialog', {name:'放弃当前草稿',exact:true});
    await noteConfirmation.waitFor();
    await shot(note, '09-note-confirmation');
    await noteConfirmation.getByRole('button', {name:'取消',exact:true}).click();
    assert.equal(await note.getByRole('textbox',{name:'编辑便签',exact:true}).inputValue(), '独立窗口待确认的正文');
    await discard.click();
    await noteConfirmation.getByRole('button', {name:'放弃草稿',exact:true}).click();
    await wait(async () => !(await state()).data.drafts?.['note-paper-a'] &&
      !(await note.getByRole('textbox',{name:'编辑便签',exact:true}).inputValue()).includes('独立窗口待确认的正文'), '独立窗口确认后才清除草稿');
    assert.equal((await entry('paper-a')).text, legacyText);
    pass('独立窗口使用应用内确认框，取消保留草稿，确认只清除草稿');
    await note.getByRole('button',{name:'关闭便签'}).click();
    note = undefined;
    pass('旧版独立便签的纯正文草稿重开、保存后保留原有清单');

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
    await bench.getByRole('button', { name: '便签看板', exact: true }).click();
  } finally {
    if (note && !note.isClosed()) await invoke(note, 'close_aux_window').catch(() => {});
  }
};
