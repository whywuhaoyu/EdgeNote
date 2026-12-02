const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const startOffset = () => -((new Date().getDay() + 6) % 7);
const bundledOffsets = monday => [monday - 4, monday - 2];

function seed(item, rule, day) {
  const monday = startOffset();
  const priorFriday = monday - 3;
  const priorSaturday = monday - 2;
  const nextMonday = monday + 7;
  const bundled = bundledOffsets(monday);
  const created = (offset, time = '12:00:00') => new Date(day(offset) + 'T' + time).toISOString();
  const earlier = { createdAt: created(monday - 16) };
  const items = [
    item('c3-monday-note', '周一新纸笺\n边界用例。', 'note', null, { createdAt: created(monday, '00:00:00') }),
    item('c3-sunday-note', '上周日新纸笺', 'note', null, { createdAt: created(monday - 1, '23:59:00') }),
    item('c3-overdue', '仍未处理的逾期纸笺', 'task', rule(monday - 12, '09:00'), earlier),
    item('c3-this-week', '本周尚待处理纸笺', 'task', rule(monday + 6, null), earlier),
    item('c3-next-week', '下周一安排', 'task', rule(nextMonday, '14:00'), earlier),
    item('c3-skipped-next', '已经跳过的下周安排', 'task', rule(nextMonday, '08:00', 'weekly'), {
      ...earlier, overrides: { [day(nextMonday)]: { date: day(nextMonday), time: '08:00', skipped: true } },
    }),
    item('c3-old-checked', '没有日期记录的旧完成', 'task', rule(monday - 7, '15:00'), { ...earlier, done: true }),
    item('c3-last-archived', '上周完成并归档的纸笺', 'task', rule(monday - 8, null), { ...earlier, done: true, archived: true }),
    item('c3-last-active', '待重勾的上周完成纸笺', 'task', rule(monday - 7, null), { ...earlier, done: true }),
    item('c3-this-done', '早已到期但本周才完成', 'task', rule(priorFriday, null), { ...earlier, done: true }),
    item('c3-bundled', '本周两次完成的周期纸笺', 'task', rule(bundled[0], '10:00', 'daily'), {
      ...earlier, completedDates: bundled.map(day),
    }),
    item('c3-shifted', '跨周改期的周期纸笺', 'task', rule(priorFriday, '08:00', 'weekly'), {
      ...earlier, completedDates: [day(priorFriday)],
      overrides: {
        [day(priorFriday)]: { date: day(0), time: '09:00', skipped: false },
        [day(monday + 4)]: { date: day(monday + 4), time: '08:00', skipped: true },
      },
    }),
  ];
  return {
    version: 3, generation: 1, revision: 1,
    data: {
      version: 1, items, completionTrackingStartedOn: day(monday - 5),
      completionRecords: [
        { entryId: 'c3-last-archived', occurrenceDate: null, completedOn: day(priorSaturday) },
        { entryId: 'c3-last-active', occurrenceDate: null, completedOn: day(priorSaturday) },
        { entryId: 'c3-this-done', occurrenceDate: null, completedOn: day(0) },
        { entryId: 'c3-shifted', occurrenceDate: day(priorFriday), completedOn: day(0) },
        { entryId: 'c3-bundled', occurrenceDate: day(bundled[0]), completedOn: day(monday) },
        { entryId: 'c3-bundled', occurrenceDate: day(bundled[1]), completedOn: day(0) },
      ],
      settings: { dock: 'top', monitor: null, hideFullscreen: true, paperPreset: 'warm', islandTheme: 'warm' },
      draft: { text: '', kind: 'note', categoryId: null }, categories: [{ id: 'work', name: '工作台账' }],
    },
    workspace: { currentEntryId: null, nodes: {}, groups: {}, windows: {}, viewport: { x: 0, y: 0, zoom: 1 } },
    calendarPreferences: { opacity: 1, embedded: false, topmost: false, showLunar: true, weekStart: 'sunday' },
    reminders: { receipts: [] }, focus: null,
  };
}

module.exports = async function verifyWeeklyReview({ main, bench, invoke, state, change, wait, shot, pass, probe,
  windowFor, getPage, restart, run, day, getPid }) {
  const monday = startOffset();
  const button = (scope, name) => scope.getByRole('button', { name, exact: typeof name === 'string' });
  const review = () => bench.getByTestId('weekly-review');
  const group = key => review().locator('[data-review-group="' + key + '"]');
  const row = (key, id) => group(key).locator('[data-entry-id="' + id + '"]');
  const editor = () => bench.getByRole('dialog', { name: '新建纸笺', exact: true });
  const openGroup = async key => {
    const section = group(key);
    const accordion = section.locator('summary, button[aria-expanded]').first();
    await accordion.waitFor();
    const expanded = await accordion.evaluate(element => element.tagName === 'SUMMARY'
      ? element.closest('details')?.open : element.getAttribute('aria-expanded') === 'true');
    if (!expanded) await accordion.click();
    return section;
  };
  const openReview = async () => {
    const workbench = bench.locator('.workbench');
    if (await workbench.getAttribute('data-view') === 'settings') {
      await button(bench, '返回纸笺中心').click({ timeout: 5000 });
      await wait(async () => await workbench.getAttribute('data-view') === 'list', '离开数据设置，返回纸笺中心', 5000);
    }
    await button(bench, '今日纸笺').click({ timeout: 5000 });
    await button(bench, '周回顾').click({ timeout: 5000 });
    await review().getByRole('heading', { name: '周回顾', exact: true }).waitFor();
  };
  const selectWeek = async name => {
    const selector = button(review(), name);
    await selector.click();
    assert.equal(await selector.getAttribute('aria-pressed'), 'true');
  };
  const located = id => bench.locator('article[data-entry-id="' + id + '"][data-quick-located="true"]');
  const reveal = async (key, id) => {
    await openGroup(key);
    await row(key, id).click();
    await located(id).waitFor({ timeout: 2000 });
    assert(await located(id).evaluate(element => {
      const rect = element.getBoundingClientRect();
      return element === document.activeElement && rect.bottom > 0 && rect.top < innerHeight;
    }));
    assert.equal(await bench.locator('[data-entry-editor]').count(), 0);
  };
  const setComplete = (done, id, date) => change(bench, { type: 'setDone', id, date, done });
  const waitForRow = (key, id) => row(key, id).waitFor({ timeout: 5000 });
  const resize = async (width, height) => {
    const native = windowFor('悬笺 · 纸笺中心');
    assert(native);
    probe('resize', native.hwnd, Math.round(width * native.dpi / 96), Math.round(height * native.dpi / 96));
    await wait(() => bench.evaluate(([w, h]) => Math.abs(innerWidth - w) <= 2 && Math.abs(innerHeight - h) <= 2,
      [width, height]), `真实 ${width}×${height} 工作台`);
  };
  const checkWeekRange = async (first, last) => {
    const range = review().locator('.weekly-review-range');
    const dateTimes = await range.locator('time').evaluateAll(values => values.map(value => value.dateTime));
    if (dateTimes.length) assert.deepEqual(dateTimes, [day(first), day(last)]);
    else {
      assert.equal(await range.getAttribute('data-week-start'), day(first));
      assert.equal(await range.getAttribute('data-week-end'), day(last));
    }
  };

  const original = await state();
  assert.equal(original.data.completionTrackingStartedOn, day(monday - 5));
  await bench.getByRole('heading', { name: '今日纸笺', level: 1, exact: true }).waitFor({ timeout: 10000 });
  await button(bench, '纸笺看板').click();
  await bench.getByRole('heading', { name: '全部纸笺', level: 1, exact: true }).waitFor({ timeout: 5000 });
  await button(bench.locator('article[data-entry-id="c3-this-week"]'), '本周尚待处理纸笺').click();
  const entryEditor = bench.getByRole('dialog', { name: '编辑纸笺', exact: true });
  await entryEditor.waitFor();
  const scheduledDate = entryEditor.getByRole('textbox', { name: '截止日期', exact: true });
  const initialDate = await scheduledDate.inputValue();
  await scheduledDate.fill('2026-');
  assert.equal(await scheduledDate.getAttribute('aria-invalid'), 'true');
  await button(entryEditor, '保存').click();
  const validation = bench.getByRole('alertdialog', { name: '请检查截止日期', exact: true });
  await validation.waitFor({ timeout: 5000 });
  assert.match(await validation.innerText(), /YYYY-MM-DD/);
  assert.equal(await review().count(), 0);
  await button(validation, '知道了').click();
  await validation.waitFor({ state: 'hidden' });
  assert.equal(await scheduledDate.inputValue(), '2026-');
  await wait(() => scheduledDate.evaluate(element => element === document.activeElement), '日期提示关闭后回到原字段', 5000);
  await scheduledDate.fill(initialDate);
  assert.equal(await scheduledDate.getAttribute('aria-invalid'), null);
  await button(entryEditor, '取消').click();
  await entryEditor.waitFor({ state: 'hidden' });
  pass('编辑框日期未填完整时保留输入并聚焦，处理后可进入周回顾');

  await openReview();
  await resize(800, 540);
  assert.equal(await bench.locator('.workbench').getAttribute('data-theme'), 'warm');
  assert.equal(await button(review(), '本周').getAttribute('aria-pressed'), 'true');
  await checkWeekRange(monday, monday + 6);
  await shot(bench, 'weekly-review-01-current');
  await openGroup('created');
  await waitForRow('created', 'c3-monday-note');
  assert.equal(await row('created', 'c3-sunday-note').count(), 0);
  await openGroup('pending');
  await waitForRow('pending', 'c3-overdue');
  await waitForRow('pending', 'c3-this-week');
  await openGroup('upcoming');
  await waitForRow('upcoming', 'c3-next-week');
  assert.equal(await row('upcoming', 'c3-skipped-next').count(), 0);
  pass('按 Windows 本地日期以周一至周日分周，新增、待处理和下周安排符合边界与跳过规则');

  await openGroup('completed');
  await waitForRow('completed', 'c3-this-done');
  await waitForRow('completed', 'c3-shifted');
  assert.equal(await row('completed', 'c3-shifted').locator('time').getAttribute('datetime'), day(0));
  assert.equal(await row('completed', 'c3-shifted').getAttribute('data-occurrence-date'), day(monday - 3));
  assert.equal(await row('completed', 'c3-old-checked').count(), 0);
  assert.equal(await row('completed', 'c3-last-archived').count(), 0);
  const bundled = row('completed', 'c3-bundled');
  await bundled.waitFor();
  assert.equal(await bundled.count(), 1);
  const bundledDates = await bundled.locator('time[data-occurrence-date]').evaluateAll(values => values.map(value =>
    [value.getAttribute('data-occurrence-date'), value.dateTime]));
  assert.deepEqual(bundledDates.sort(), [[day(bundledOffsets(monday)[0]), day(monday)], [day(bundledOffsets(monday)[1]), day(0)]]);
  await shot(bench, 'weekly-review-02-completed');
  await selectWeek('上周');
  await checkWeekRange(monday - 7, monday - 1);
  await openGroup('created');
  await waitForRow('created', 'c3-sunday-note');
  assert.equal(await row('created', 'c3-monday-note').count(), 0);
  await openGroup('completed');
  await waitForRow('completed', 'c3-last-archived');
  assert.equal(await row('completed', 'c3-shifted').count(), 0);
  const since = day(monday - 5);
  const [, sinceMonth, sinceDay] = since.split('-').map(Number);
  assert.match(await review().locator('[data-coverage=partial]').innerText(), new RegExp(
    since + '|' + sinceMonth + '月\\s*' + sinceDay + '日|' + sinceMonth + '/' + sinceDay));
  await shot(bench, 'weekly-review-03-previous-partial');
  pass('实际完成日独立于原排期、改期和最后编辑时间，多期完成归入同一张纸笺，上周标出追踪起始日');

  const createdToggle = group('created').getByRole('button', { name: /新增纸笺/ });
  await createdToggle.click();
  assert.equal(await createdToggle.getAttribute('aria-expanded'), 'false');
  await review().evaluate(node => { node.scrollTop = 96; });
  await row('completed', 'c3-last-archived').scrollIntoViewIfNeeded();
  const readingTop = await review().evaluate(node => node.scrollTop);
  assert.ok(readingTop > 0, '从已经滚动的回顾页开始定位');
  await reveal('completed', 'c3-last-archived');
  await bench.getByRole('heading', { name: '归档', exact: true }).waitFor();
  await shot(bench, 'weekly-review-04a-return');
  await button(bench, '返回周回顾').click();
  await review().waitFor();
  assert.equal(await button(review(), '上周').getAttribute('aria-pressed'), 'true');
  assert.equal(await createdToggle.getAttribute('aria-expanded'), 'false');
  assert.equal(await row('completed', 'c3-last-archived').evaluate(node => node === document.activeElement), true);
  assert.ok(Math.abs(await review().evaluate(node => node.scrollTop) - readingTop) <= 1);
  assert.equal(await button(bench, '返回周回顾').count(), 0);
  await shot(bench, 'weekly-review-04b-returned');
  await selectWeek('本周');
  await reveal('completed', 'c3-shifted');
  await bench.getByRole('heading', { name: '全部纸笺', exact: true }).waitFor();
  await shot(bench, 'weekly-review-04-reveal');
  pass('回顾定位到原行并聚焦，不打开编辑器；从归档返回时恢复上周、折叠状态、阅读位置和焦点');

  await button(bench, '纸笺看板').click();
  assert.equal(await button(bench, '返回周回顾').count(), 0);
  await openReview();
  await selectWeek('本周');
  await openGroup('completed');
  const originalOccurrence = day(monday - 3);
  await setComplete(false, 'c3-shifted', originalOccurrence);
  await row('completed', 'c3-shifted').waitFor({ state: 'hidden' });
  assert.equal((await state()).data.completionRecords.some(record => record.entryId === 'c3-shifted'), false);
  await setComplete(true, 'c3-shifted', originalOccurrence);
  await waitForRow('completed', 'c3-shifted');
  assert.deepEqual((await state()).data.completionRecords.find(record => record.entryId === 'c3-shifted'),
    { entryId: 'c3-shifted', occurrenceDate: originalOccurrence, completedOn: day(0) });
  await selectWeek('上周');
  await reveal('completed', 'c3-last-active');
  const rechecked = bench.locator('article[data-entry-id="c3-last-active"]');
  await rechecked.getByRole('checkbox', { name: /^撤销完成/ }).click();
  await rechecked.getByRole('checkbox', { name: /^完成本次/ }).click();
  await openReview();
  assert.equal(await button(review(), '上周').getAttribute('aria-pressed'), 'true');
  await openGroup('completed');
  assert.equal(await row('completed', 'c3-last-active').count(), 0);
  await selectWeek('本周');
  await waitForRow('completed', 'c3-last-active');
  assert.deepEqual((await state()).data.completionRecords.find(record => record.entryId === 'c3-last-active'),
    { entryId: 'c3-last-active', occurrenceDate: null, completedOn: day(0) });
  pass('撤销周期完成会即时移除记录，重勾上周完成的纸笺按当天计入本周');

  const beforeWriting = (await state()).data.items.length;
  await button(review(), '写周回顾').click();
  await editor().waitFor();
  const body = editor().locator('textarea');
  assert.match(await body.inputValue(), /周回顾/);
  assert.equal((await state()).data.items.length, beforeWriting);
  await shot(bench, 'weekly-review-05-write');
  await body.fill('本地回顾验收稿\n这段正文由验收操作确认后保存。');
  await button(editor(), '创建纸笺').click();
  await editor().waitFor({ state: 'hidden' });
  await wait(async () => (await state()).data.items.some(item => item.kind === 'note'
    && item.text.startsWith('本地回顾验收稿')), '用户确认后才创建纸笺');
  pass('写周回顾复用可编辑的纸笺创建窗口，确认保存后才写入资料库');

  await openReview();
  await resize(700, 520);
  await change(bench, { type: 'setSettings', settings: { ...(await state()).data.settings, islandTheme: 'graphite', uiFontScale: 120 } });
  await wait(async () => await bench.locator('.workbench').getAttribute('data-theme') === 'graphite', '周回顾切换深色大字号');
  await openGroup('completed');
  assert(await review().evaluate(element => element.scrollWidth <= element.clientWidth + 1
    && document.documentElement.scrollWidth <= innerWidth + 1));
  await shot(bench, 'weekly-review-06-narrow-dark');
  await button(review(), '返回今日纸笺').click();
  await review().waitFor({ state: 'hidden' });
  pass('窄窗大字号深色主题可查看内容与返回今日纸笺，周回顾没有横向溢出');
  await resize(800, 540);
  await change(bench, { type: 'setSettings', settings: { ...(await state()).data.settings, islandTheme: 'warm', uiFontScale: 100 } });
  await wait(async () => await bench.locator('.workbench').getAttribute('data-theme') === 'warm', '恢复暖白周回顾截图尺寸');

  const file = path.join(run, '周回顾完整备份.json');
  const legacy = path.join(run, '旧库无完成日期备份.json');
  const chooseFile = async (control, title, filename, save = false) => {
    const click = control.click();
    click.catch(() => {});
    await wait(() => {
      const result = spawnSync('python', [path.join(__dirname, 'select-owned-file.py'), String(getPid()),
        title, filename, ...(save ? ['--save'] : [])], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      if (result.status === 2) return false;
      assert.equal(result.status, 0, result.error?.message || result.stderr);
      return true;
    }, title, 10000);
    await click;
  };
  async function openDataSettings() {
    await invoke(main, 'open_workbench', { section: 'settings' });
    await bench.getByRole('tab', { name: '数据与备份', exact: true }).click();
  }
  async function restore(filename) {
    await openDataSettings();
    await chooseFile(button(bench, '恢复备份'), '选择悬笺备份', filename);
    const restoreDialog = bench.getByRole('dialog', { name: '恢复备份', exact: true });
    await button(restoreDialog, '确认恢复').click();
    await restoreDialog.waitFor({ state: 'hidden' });
  }
  await openDataSettings();
  await chooseFile(button(bench, '导出资料库备份'), '保存悬笺备份', file, true);
  const backup = await wait(() => {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error; return false; }
  }, '收到真实整库导出');
  assert.equal(backup.data.completionTrackingStartedOn, day(monday - 5));
  assert((backup.data.completionRecords ?? []).some(record => record.entryId === 'c3-shifted'));
  const oldBackup = structuredClone(backup);
  delete oldBackup.data.completionTrackingStartedOn;
  delete oldBackup.data.completionRecords;
  fs.writeFileSync(legacy, JSON.stringify(oldBackup));

  await restore(legacy);
  const olderStore = await state();
  assert.deepEqual(olderStore.data.completionRecords, []);
  assert.equal(olderStore.data.items.find(item => item.id === 'c3-old-checked').done, true);
  assert.equal(olderStore.data.completionTrackingStartedOn, day(0));
  await openReview();
  await selectWeek('上周');
  await openGroup('completed');
  assert.match(await review().locator('[data-coverage=unknown]').innerText(), /当周尚未记录/);
  assert.equal(await row('completed', 'c3-old-checked').count(), 0);
  assert.equal(await row('completed', 'c3-last-archived').count(), 0);
  await shot(bench, 'weekly-review-07-legacy-no-history');
  pass('恢复旧库仍保留既有勾选状态，历史周给出尚未记录提示');

  await restore(file);
  assert.deepEqual((await state()).data.completionRecords, backup.data.completionRecords);
  main = await restart();
  assert.equal((await state()).data.completionTrackingStartedOn, backup.data.completionTrackingStartedOn);
  assert.deepEqual((await state()).data.completionRecords, backup.data.completionRecords);
  await invoke(main, 'open_workbench', { section: 'today' });
  bench = await getPage('workbench');
  await openReview();
  await selectWeek('本周');
  await openGroup('completed');
  await waitForRow('completed', 'c3-shifted');
  pass('还原整库并重新启动应用后，记录起始日、完成期次及周回顾列表一致');
};

module.exports.seed = seed;
