const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { isolatedSnapshotPath, withSnapshotSharingFailure } = require('./verify-v3-paper.cjs');

module.exports = async function verifyDailyCalendar({
  main, bench, invoke, state, change, wait, shot, pass, probe, windowFor, getPage, restart, run, getPid, day,
}) {
  const today = day(0);
  const tomorrow = day(1);
  const inlineId = 'calendar-inline';
  const windowId = 'calendar-window';
  const onDay = (surface, date) => surface.getByTestId(`calendar-day-${date}`);
  const quickInput = surface => surface.getByTestId('calendar-quick-entry');
  const targetDay = surface => surface.locator('#calendar-quick-target time').getAttribute('datetime');
  const dayDraft = (text, kind, date) => ({
    text, kind, categoryId: null, schedule: { date, time: null, repeat: 'none', remind: false },
  });
  const openInline = async () => {
    await invoke(main, 'open_workbench', { section: 'calendar' });
    bench = await getPage('workbench');
    const surface = bench.getByTestId('calendar-app');
    await surface.waitFor();
    await wait(() => quickInput(surface).isEnabled(), '内嵌月历资料库已载入');
    return surface;
  };
  const openDesktop = async () => {
    await invoke(main, 'open_calendar');
    const page = await getPage('calendar');
    const surface = page.getByTestId('calendar-app');
    await surface.waitFor();
    await wait(() => quickInput(surface).isEnabled(), '独立月历资料库已载入');
    return { page, surface };
  };
  const waitSaved = (text, label) => wait(async () => {
    const current = await state();
    return current.savedRevision === current.revision && current.data.items.find(item => item.text === text);
  }, label);
  const pickFile = async (command, args, title, file) => {
    const choice = invoke(bench, command, args);
    choice.catch(() => {});
    await wait(() => {
      const selected = spawnSync('python', [
        path.join(__dirname, 'select-owned-file.py'), String(getPid()), title, file,
      ], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      if (selected.status === 2) return false;
      assert.equal(selected.status, 0, selected.error?.message || selected.stderr);
      return true;
    }, '已在原生文件对话框中选择隔离资料', 10000);
    return choice;
  };

  let inline = await openInline();
  await inline.getByTestId('calendar-today').click();
  const inlineInput = quickInput(inline);
  assert.equal(await targetDay(inline), today);
  assert.equal(await inline.getByRole('button', { name: '待办', exact: true }).getAttribute('aria-pressed'), 'true');
  await inline.getByRole('button', { name: '纸笺', exact: true }).click();
  const first = '换日后仍按原日期记录';
  await inlineInput.fill(first);
  await onDay(inline, tomorrow).click();
  assert.equal(await targetDay(inline), today);
  await inline.getByRole('button', { name: '改为选中日期' }).waitFor();
  await shot(bench, 'daily-calendar-01-locked-day');
  await inlineInput.press('Enter');
  const firstSaved = await waitSaved(first, '无需模板即可写入今日普通纸笺');
  assert.equal(firstSaved.kind, 'note');
  assert.equal(firstSaved.schedule.date, today);
  await wait(async () => await inlineInput.inputValue() === '', '已清除提交完成的日历草稿');
  assert.equal(await targetDay(inline), tomorrow);
  assert.equal((await state()).data.drafts?.[inlineId], undefined);
  pass('内嵌月历空白跟随选中日，普通纸笺录入后锁定原日期且与换日解耦');

  await onDay(inline, today).focus();
  assert.equal(await inline.getByRole('grid').getByRole('row').count(), 7);
  assert.equal(await inline.locator('.calendar-grid [tabindex="0"]').count(), 1);
  const dayEntry = onDay(inline, today).getByRole('button', { name: /换日后仍按原日期记录/ });
  assert.equal(await dayEntry.getAttribute('tabindex'), '-1');
  await bench.keyboard.press('ArrowRight');
  await wait(() => onDay(inline, tomorrow).evaluate(day => day === document.activeElement), '右方向键选中并聚焦次日');
  await bench.keyboard.press('Tab');
  assert.equal(await inline.locator('.calendar-agenda').evaluate(agenda => agenda.contains(document.activeElement)), true);
  await dayEntry.click();
  const editor = bench.getByRole('dialog', { name: '编辑纸笺', exact: true });
  await editor.waitFor();
  await editor.getByRole('button', { name: '关闭编辑', exact: true }).click();
  await editor.waitFor({ state: 'hidden' });
  pass('月历日期格有语义周行且只有一个 Tab 停靠，格内纸笺仍可用鼠标打开');

  const keepInline = '内嵌月历继续核对';
  await inline.getByTestId('calendar-today').click();
  await inlineInput.fill(keepInline);
  await onDay(inline, tomorrow).click();
  await inline.getByRole('button', { name: '改为选中日期' }).click();
  await wait(async () => (await state()).data.drafts?.[inlineId]?.schedule?.date === tomorrow, '明确改期已写入内嵌草稿');
  let { page: desktop, surface: windowSurface } = await openDesktop();
  assert.equal(await quickInput(windowSurface).inputValue(), '');
  const template = {
    id: 'daily-calendar-qa-template', name: '快填验收模板', favorite: true, kind: 'note',
    categoryId: (await state()).data.defaultCategories.note,
    text: '独立月历记录草稿\n复核资料', tags: ['验收'],
    textStyles: [{ start: 0, end: 2, bold: true }], priorityLevel: 'important',
    checklist: [{ id: 'calendar-qa-step', text: '复核步骤', done: false }],
  };
  await change(main, { type: 'saveTemplate', expectedRevision: null, template });
  await windowSurface.getByRole('button', { name: '插入模板纸笺', exact: true }).click();
  await windowSurface.getByRole('dialog', { name: '插入模板' }).getByRole('button', { name: /^快填验收模板/ }).click();
  const keepDesktop = template.text;
  await wait(async () => (await state()).data.drafts?.[windowId]?.text === keepDesktop, '独立月历写入自身草稿');
  assert.equal(await inlineInput.inputValue(), keepInline);
  await desktop.getByTestId('calendar-close').click();
  await wait(() => !windowFor('悬笺 · 月历'), '快填草稿保存后隐藏独立月历窗口');
  ({ page: desktop, surface: windowSurface } = await openDesktop());
  assert.equal(await quickInput(windowSurface).inputValue(), keepDesktop);
  assert.equal(await targetDay(windowSurface), today);
  await shot(desktop, 'daily-calendar-02-window-draft');
  main = await restart();
  inline = await openInline();
  ({ page: desktop, surface: windowSurface } = await openDesktop());
  assert.equal(await quickInput(inline).inputValue(), keepInline);
  assert.equal(await targetDay(inline), tomorrow);
  assert.equal(await quickInput(windowSurface).inputValue(), keepDesktop);
  assert.equal(await targetDay(windowSurface), today);
  assert.equal(await windowSurface.getByRole('button', { name: '纸笺', exact: true }).getAttribute('aria-pressed'), 'true');
  const reopenedDraft = (await state()).data.drafts[windowId];
  assert.deepEqual(reopenedDraft.tags, template.tags);
  assert.deepEqual(reopenedDraft.textStyles, template.textStyles);
  assert.equal(reopenedDraft.priorityLevel, template.priorityLevel);
  assert.equal(reopenedDraft.checklist[0].text, template.checklist[0].text);
  pass('独立、内嵌各自保存草稿，重新打开与整进程重启能还原日期、类型、正文和模板字段');

  const initialSettings = (await state()).data.settings;
  const latestFrame = windowFor('悬笺 · 事务中心');
  const scale = latestFrame.dpi / 96;
  const width = Math.round(700 * scale);
  const height = Math.round(520 * scale);
  await change(main, { type: 'setSettings', settings: { ...initialSettings, islandTheme: 'graphite', uiFontScale: 120 } });
  probe('resize', latestFrame.hwnd, width, height);
  await wait(async () => {
    const frame = windowFor('悬笺 · 事务中心');
    return frame?.width === width && frame?.height === height && await inline.getAttribute('data-tone') === 'dark';
  }, '已调整到 700×520 石墨色及 120% 字号');
  assert.equal(await inline.evaluate(node => node.clientWidth === node.scrollWidth), true);
  await shot(bench, 'daily-calendar-03-narrow-dark-120');
  probe('resize', latestFrame.hwnd, latestFrame.width, latestFrame.height);
  await change(main, { type: 'setSettings', settings: initialSettings });

  const filename = isolatedSnapshotPath();
  const readDisk = () => JSON.parse(fs.readFileSync(filename, 'utf8')).data;
  const retryDraft = windowSurface.getByRole('button', { name: '重试写入草稿', exact: true });
  const updatedDesktop = '写盘受阻后仍然保留的快填草稿';
  await withSnapshotSharingFailure(filename, wait, async () => {
    await quickInput(windowSurface).fill(updatedDesktop);
    await retryDraft.waitFor();
    assert.notEqual(readDisk().drafts[windowId].text, updatedDesktop);
    await assert.rejects(invoke(main, 'exit_app'), /草稿|保存|写入/);
    assert.equal(await quickInput(windowSurface).inputValue(), updatedDesktop);
    await shot(desktop, 'daily-calendar-04-draft-write-blocked');
  });
  await retryDraft.click();
  await wait(() => readDisk().drafts[windowId].text === updatedDesktop, '草稿重试写入原资料库');
  await retryDraft.waitFor({ state: 'hidden' });
  const retryEntry = windowSurface.getByRole('button', { name: '重试保存', exact: true });
  let pendingEntryId;
  await withSnapshotSharingFailure(filename, wait, async () => {
    await quickInput(windowSurface).press('Control+Enter');
    await retryEntry.waitFor();
    const pending = (await state()).data.items.filter(item => item.text === updatedDesktop);
    assert.equal(pending.length, 1);
    pendingEntryId = pending[0].id;
    assert.equal(readDisk().items.filter(item => item.text === updatedDesktop).length, 0);
    assert.equal(await quickInput(windowSurface).inputValue(), updatedDesktop);
  });
  await retryEntry.click();
  const afterRetry = await waitSaved(updatedDesktop, '重试把已提交的新记录写入本机');
  assert.equal(afterRetry.id, pendingEntryId);
  assert.equal(afterRetry.schedule.date, today);
  assert.equal(readDisk().items.filter(item => item.text === updatedDesktop).length, 1);
  assert.equal(readDisk().drafts[windowId], undefined);
  pass('草稿写盘失败时退出被拦，草稿和纸笺均可重试，重复提交只写入同一条纸笺');

  const backup = path.join(run, '月历草稿验收备份.json');
  const backupSnapshot = JSON.parse(fs.readFileSync(filename, 'utf8'));
  const backupDraft = dayDraft('备份里的独立月历草稿', 'note', day(3));
  backupSnapshot.data.drafts[windowId] = backupDraft;
  fs.writeFileSync(backup, JSON.stringify(backupSnapshot));
  const originalDraft = '恢复前应进入安全副本';
  await quickInput(windowSurface).fill(originalDraft);
  const selectedBackup = await pickFile('preview_backup', {}, '选择悬笺备份', backup);
  assert.equal(readDisk().drafts[windowId].text, originalDraft);
  const restored = await invoke(bench, 'restore_backup', {
    path: selectedBackup.path, generation: selectedBackup.generation, expectedRevision: selectedBackup.revision,
  });
  assert.equal(restored.applied, true);
  await wait(async () => await quickInput(windowSurface).inputValue() === backupDraft.text, '恢复后载入备份草稿');
  assert.equal(await targetDay(windowSurface), backupDraft.schedule.date);
  assert.ok(fs.readdirSync(path.dirname(filename)).some(name => {
    if (!name.includes('before-restore')) return false;
    const recovery = JSON.parse(fs.readFileSync(path.join(path.dirname(filename), name), 'utf8'));
    return recovery.data.drafts[windowId]?.text === originalDraft;
  }), '恢复前安全副本包含当前快填草稿');
  pass('选中并恢复备份前保存现有快填，恢复后按备份草稿继续，当前草稿留在安全副本');

  const alternativeDirectory = path.join(run, '快填验收备份资料');
  fs.mkdirSync(alternativeDirectory);
  const alternative = path.join(alternativeDirectory, 'edgenote.json');
  const newInline = dayDraft('另一资料库内嵌纸笺草稿', 'note', day(2));
  const newDesktop = dayDraft('另一资料库独立待办草稿', 'task', day(3));
  fs.writeFileSync(alternative, JSON.stringify({
    ...readDisk(), items: [], drafts: { [inlineId]: newInline, [windowId]: newDesktop },
  }));
  const preview = await pickFile('preview_library', { rollback: false }, '选择旧库文件', alternative);
  const switched = await invoke(bench, 'switch_library', { token: preview.token });
  assert.equal(switched.applied, true);
  await wait(async () => await quickInput(inline).inputValue() === newInline.text &&
    await quickInput(windowSurface).inputValue() === newDesktop.text, '各入口已加载目标库对应的草稿');
  assert.equal(await targetDay(inline), newInline.schedule.date);
  assert.equal(await targetDay(windowSurface), newDesktop.schedule.date);
  assert.equal(readDisk().drafts[inlineId].text, keepInline);
  await shot(bench, 'daily-calendar-05-switched-library');
  pass('切库加载目标库草稿，旧库原草稿仍在且原日期不会串入新库');
};
