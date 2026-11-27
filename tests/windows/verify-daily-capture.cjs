const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { isolatedSnapshotPath, withSnapshotSharingFailure } = require('./verify-v3-paper.cjs');
const { openFromNativeTray } = require('./verify-v4-quick-find.cjs');

function postCaptureHotkey(pid) {
  // 只向隔离候选自己的快捷键线程投递原生消息，物理按键仍需交互桌面测。
  const code = [
    'import ctypes as c, ctypes.wintypes as w, os, sys',
    'u, k = c.WinDLL("user32", use_last_error=True), c.WinDLL("kernel32", use_last_error=True)',
    'u.GetThreadDesktop.argtypes, u.GetThreadDesktop.restype = [w.DWORD], w.HANDLE',
    'u.GetUserObjectInformationW.argtypes = [w.HANDLE,c.c_int,c.c_void_p,w.DWORD,c.c_void_p]',
    'u.PostThreadMessageW.argtypes = [w.DWORD,w.UINT,w.WPARAM,w.LPARAM]',
    'k.CreateToolhelp32Snapshot.argtypes, k.CreateToolhelp32Snapshot.restype = [w.DWORD,w.DWORD], w.HANDLE',
    'k.OpenThread.argtypes, k.OpenThread.restype = [w.DWORD,w.BOOL,w.DWORD], w.HANDLE',
    'k.GetThreadDescription.argtypes = [w.HANDLE,c.POINTER(w.LPWSTR)]',
    'k.CloseHandle.argtypes = [w.HANDLE]',
    'k.LocalFree.argtypes, k.LocalFree.restype = [c.c_void_p], c.c_void_p',
    'class THREADENTRY32(c.Structure):',
    '    _fields_ = [(name, w.DWORD) for name in ("size","usage","tid","pid","base","delta","flags")]',
    'k.Thread32First.argtypes = k.Thread32Next.argtypes = [w.HANDLE, c.POINTER(THREADENTRY32)]',
    'def desktop(thread):',
    '    value = c.create_unicode_buffer(256)',
    '    assert u.GetUserObjectInformationW(u.GetThreadDesktop(thread),2,value,c.sizeof(value),None)',
    '    return value.value',
    'expected = os.environ["EDGENOTE_QA_DESKTOP"]',
    'assert desktop(k.GetCurrentThreadId()) == expected and expected.startswith("EdgeNoteQA") and expected.removeprefix("EdgeNoteQA").isdigit()',
    'snapshot = k.CreateToolhelp32Snapshot(4, 0)',
    'assert snapshot != c.c_void_p(-1).value',
    'entry, matches = THREADENTRY32(), []',
    'entry.size = c.sizeof(entry)',
    'try:',
    '    valid = k.Thread32First(snapshot, c.byref(entry))',
    '    while valid:',
    '        if entry.pid == int(sys.argv[1]):',
    '            handle = k.OpenThread(0x0800, False, entry.tid)',
    '            if handle:',
    '                description = w.LPWSTR()',
    '                try:',
    '                    if k.GetThreadDescription(handle, c.byref(description)) == 0 and description.value == "edgenote-shortcuts":',
    '                        assert desktop(entry.tid) == expected',
    '                        matches.append(entry.tid)',
    '                finally:',
    '                    if description: k.LocalFree(c.cast(description, c.c_void_p))',
    '                    k.CloseHandle(handle)',
    '        entry.size = c.sizeof(entry)',
    '        valid = k.Thread32Next(snapshot, c.byref(entry))',
    'finally:',
    '    k.CloseHandle(snapshot)',
    'assert len(matches) == 1, "找不到唯一的隔离快捷键线程"',
    'assert u.PostThreadMessageW(matches[0], 0x0312, 1, (0x4E << 16) | 3), c.WinError(c.get_last_error())',
  ].join('\n');
  const result = spawnSync('python', ['-X', 'utf8', '-c', code, String(pid)], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
}

function ownsSingleInstanceWindow(pid) {
  const code = [
    'import ctypes as c, ctypes.wintypes as w, os, sys',
    'u, k = c.windll.user32, c.windll.kernel32',
    'u.GetThreadDesktop.argtypes, u.GetThreadDesktop.restype = [w.DWORD], w.HANDLE',
    'u.GetUserObjectInformationW.argtypes = [w.HANDLE,c.c_int,c.c_void_p,w.DWORD,c.c_void_p]',
    'u.FindWindowW.argtypes, u.FindWindowW.restype = [w.LPCWSTR,w.LPCWSTR], w.HWND',
    'u.GetWindowThreadProcessId.argtypes = [w.HWND,c.POINTER(w.DWORD)]',
    'desktop = c.create_unicode_buffer(256)',
    'assert u.GetUserObjectInformationW(u.GetThreadDesktop(k.GetCurrentThreadId()),2,desktop,c.sizeof(desktop),None)',
    'assert desktop.value == os.environ["EDGENOTE_QA_DESKTOP"]',
    'name = sys.argv[1]',
    'window = u.FindWindowW(name + "-sic", name + "-siw")',
    'owner = w.DWORD()',
    'if window: u.GetWindowThreadProcessId(window,c.byref(owner))',
    'print(owner.value)',
  ].join('\n');
  const name = require('../../src-tauri/tauri.conf.json').identifier;
  const result = spawnSync('python', ['-X', 'utf8', '-c', code, name], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  const owner = Number(result.stdout.trim());
  assert(owner === 0 || owner === pid, '单实例接收窗口必须属于隔离候选');
  return owner === pid;
}

module.exports = async function verifyDailyCapture({ main, bench, invoke, state, change, wait, shot, pass,
  windowFor, run, dataDir, getPid, report, exe, secondInstanceProfile, checkQaSpace, realCaptureInput = false, restart }) {
  const app = main.getByTestId('app');
  const field = main.getByRole('textbox', { name: '快记内容', exact: true });
  const button = name => main.getByRole('button', { name, exact: true });
  const realInput = action => {
    const helper = path.join(__dirname, 'verify-real-capture-input.ps1');
    const result = spawnSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-STA', '-File', helper,
      '-Action', action, '-CandidatePid', String(getPid()), '-CandidateExe', exe,
      '-CandidateDataDir', dataDir], { encoding: 'utf8', windowsHide: true, timeout: 14000 });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    return JSON.parse(result.stdout.trim());
  };
  const tray = () => realCaptureInput ? realInput('TrayClick') : openFromNativeTray(getPid(), 1000);
  const hasFocus = () => field.evaluate(node => document.activeElement === node);
  const waitMode = expected => wait(async () => await app.getAttribute('data-mode') === expected, '纸笺岛进入 ' + expected);
  const frame = () => windowFor('悬笺 EdgeNote');
  const frameBounds = ({ hwnd, left, top, width, height }) => ({ hwnd, left, top, width, height });
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const startSecondInstance = () => {
    checkQaSpace();
    assert.equal(path.dirname(dataDir), run);
    assert(fs.existsSync(exe));
    const result = spawnSync(exe, ['--data-dir', dataDir], {
      cwd: run, windowsHide: true, timeout: 6000, encoding: 'utf8',
      env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: secondInstanceProfile },
    });
    assert.equal(result.status, 0, result.stderr || result.error?.message || '隔离二次启动应交给已运行的候选版');
  };
  const secondInstanceAvailable = ownsSingleInstanceWindow(getPid());
  if (realCaptureInput) {
    assert(secondInstanceAvailable, '候选必须拥有 Default 桌面的单实例接收窗口');
    report.requiredEntryChecks = {
      globalHotkey: false, trayClick: false, secondInstance: false, draftProtection: false, restartDraft: false,
    };
  }
  const required = report.requiredEntryChecks;
  if (!secondInstanceAvailable) {
    report.pendingDesktopChecks ??= [];
    report.pendingDesktopChecks.push('隔离候选未持有同桌面的单实例接收窗口，第二实例转发须在独占 Windows 会话实机检查。');
  }

  await change(main, { type: 'setSettings', settings: { ...(await state()).data.settings,
    dock: 'top', islandPanelHeight: 510, islandExpandTrigger: 'click', topIslandAutoHide: false } });
  await bench.getByRole('tab', { name: '运行', exact: true }).click();
  const shortcutRows = bench.locator('.settings-runtime-shortcuts dl > div');
  const runtime = realCaptureInput
    ? await wait(async () => {
      const status = await invoke(main, 'get_runtime_status');
      return status.shortcutRegistered && status;
    }, 'Default 桌面的 Ctrl+Alt+N 已由候选注册')
    : await invoke(main, 'get_runtime_status');
  report.captureShortcuts = { capture: runtime.shortcutRegistered, find: runtime.quickFindShortcutRegistered };
  await wait(async () => (await shortcutRows.nth(0).locator('.settings-shortcut-status').innerText()) ===
    (runtime.shortcutRegistered ? '可用' : '快速记录快捷键不可用，可从托盘打开。'), '快记热键显示实际状态');
  assert.equal(await shortcutRows.nth(1).locator('.settings-shortcut-status').innerText(),
    runtime.quickFindShortcutRegistered ? '可用' : '定位快捷键不可用，可从托盘或纸笺中心打开。');
  await shot(bench, 'daily-capture-runtime-shortcuts');
  pass('运行设置分别显示两组实际快捷键注册状态');

  const trayEvidence = tray();
  await waitMode('capture');
  await field.waitFor();
  if (realCaptureInput) {
    required.trayClick = true;
    report.explorerTrayInput = trayEvidence;
    pass('在 Default 桌面经 Explorer 通知区点击悬笺，实际打开独立快记');
  }
  await field.fill('原生入口复用快记草稿');
  await button('快记截止').click();
  await main.locator('#capture-schedule').waitFor();
  await wait(async () => await app.getAttribute('data-capture-layout') === 'captureDetails' && frame(), '独立快记已展开排期区');
  const standalone = frameBounds(frame());
  await field.evaluate(node => node.blur());
  if (secondInstanceAvailable) startSecondInstance();
  else tray();
  await wait(hasFocus, '原生入口返回原独立快记输入框');
  assert.deepEqual(frameBounds(frame()), standalone);
  assert.equal(await field.inputValue(), '原生入口复用快记草稿');
  assert.equal(await button('快记截止').getAttribute('aria-expanded'), 'true');
  if (realCaptureInput) required.secondInstance = true;
  await field.fill('');
  await button('取消').click();
  await waitMode('compact');
  pass(secondInstanceAvailable ? '托盘菜单实际打开快记，实际二次启动只聚焦已打开的编辑区并保留展开区和尺寸'
    : '托盘菜单实际打开快记，重复唤起只聚焦已打开的编辑区并保留展开区和尺寸');

  if (realCaptureInput) {
    report.keyboardInput = realInput('Hotkey');
    await waitMode('capture');
    await field.waitFor();
    await wait(hasFocus, '全局热键聚焦快记输入框');
    required.globalHotkey = true;
    await button('取消').click();
    await waitMode('compact');
    pass('Default 桌面键盘输入经过 Windows 全局热键注册，Ctrl+Alt+N 实际打开并聚焦快记');
  } else if (runtime.shortcutRegistered) {
    postCaptureHotkey(getPid());
    await waitMode('capture');
    await field.waitFor();
    await button('取消').click();
    await waitMode('compact');
    pass('隔离快捷键线程收到原生 WM_HOTKEY 后打开快记');
  } else {
    report.pendingDesktopChecks ??= [];
    report.pendingDesktopChecks.push('隔离候选未注册 Ctrl+Alt+N，已验证设置内显示托盘备用入口。');
  }
  if (!realCaptureInput) {
    report.pendingDesktopChecks ??= [];
    report.pendingDesktopChecks.push('物理 Ctrl+Alt+N 和 Explorer 托盘交互在正常输入桌面待验。');
  }

  await main.getByTestId('capsule').evaluate(node => node.click());
  await waitMode('peek');
  await button('快记').evaluate(node => node.click());
  await field.waitFor();
  await wait(() => frame() && Math.abs(frame().height - Math.round(510 * frame().dpi / 96)) < 2, '快捷面板保持 510 像素');
  const inline = frameBounds(frame());
  await field.evaluate(node => node.blur());
  tray();
  await wait(hasFocus, '托盘返回原面板快记输入框');
  assert.deepEqual(frameBounds(frame()), inline);

  const text = '隔离实际原生入口保护待重试草稿';
  const file = isolatedSnapshotPath();
  await field.fill(text);
  await wait(() => JSON.parse(fs.readFileSync(file, 'utf8')).data.drafts?.['island-capture']?.text === text, '保护前草稿已写盘');
  const retry = button('重试保存');
  let pendingId;
  await withSnapshotSharingFailure(file, wait, async () => {
    await button('存入纸笺').click();
    await retry.waitFor();
    const pending = await state();
    const items = pending.data.items.filter(item => item.text === text);
    assert.equal(items.length, 1);
    pendingId = items[0].id;
    assert(pending.saveError);
    const reopen = realCaptureInput ? [tray, () => realInput('Hotkey'), startSecondInstance] : [
      tray, secondInstanceAvailable ? startSecondInstance : runtime.shortcutRegistered ? () => postCaptureHotkey(getPid()) : tray,
    ];
    for (const trigger of reopen) {
      trigger();
      await main.getByText('快记尚未写盘，请先重试保存。', { exact: true }).waitFor();
      await pause(350);
      assert.deepEqual(frameBounds(frame()), inline);
      assert.equal(await app.getAttribute('data-mode'), 'peek');
      assert.equal(await field.inputValue(), text);
      assert(await retry.isEnabled());
    }
    await shot(main, 'daily-capture-protected');
  });
  await retry.click();
  await wait(async () => {
    const result = await state();
    return result.savedRevision === result.revision && !result.saveError && result.data.items.some(item => item.id === pendingId);
  }, '保护后原纸笺写盘');
  assert.deepEqual((await state()).data.items.filter(item => item.text === text).map(item => item.id), [pendingId]);
  if (realCaptureInput) required.draftProtection = true;
  await field.waitFor({ state: 'hidden' });
  await button('收起快捷面板').evaluate(node => node.click());
  await waitMode('compact');
  pass('面板待重试时原生入口保持窗口大小与草稿，解除占用后同一纸笺写盘一次');

  const categories = (await state()).data;
  const defaultCategory = categories.defaultCategories.note;
  const otherCategory = categories.categories.find(item => item.id !== defaultCategory);
  assert(otherCategory);
  const template = { id: 'daily-capture-category', name: '快记分类优先', favorite: false, kind: 'note',
    categoryId: otherCategory.id, text: '主动选回默认分类后套用的快记', tags: [], priorityLevel: 'normal', checklist: [] };
  await change(main, { type: 'saveTemplate', template, expectedRevision: null });
  tray();
  await waitMode('capture');
  await button('快记分类').click();
  const picker = main.getByRole('combobox', { name: '选择快记分类' });
  assert.equal(await picker.inputValue(), '', '未手选时显示使用默认分类');
  await picker.selectOption(defaultCategory);
  await picker.selectOption(otherCategory.id);
  await picker.selectOption(defaultCategory);
  await button('插入模板').click();
  const panel = main.getByRole('dialog', { name: '插入模板', exact: true });
  await panel.getByRole('searchbox', { name: '搜索模板' }).fill(template.name);
  await panel.getByRole('button', { name: new RegExp('^' + template.name) }).click();
  assert.equal(await field.inputValue(), template.text);
  await button('存入纸笺').click();
  const saved = await wait(async () => (await state()).data.items.find(item => item.text === template.text), '手选默认分类的模板快记');
  assert.equal(saved.categoryId, defaultCategory);
  pass('快记明确选回默认分类仍优先于模板分类');

  if (realCaptureInput) {
    const restartText = '实机候选正常退出后的隔离快记草稿';
    await field.waitFor({ state: 'hidden' });
    tray();
    await field.waitFor();
    await field.fill(restartText);
    await wait(() => JSON.parse(fs.readFileSync(file, 'utf8')).data.drafts?.['island-capture']?.text === restartText,
      '退出前草稿落盘');
    const priorPid = getPid();
    const reopened = await restart();
    assert.notEqual(getPid(), priorPid);
    await wait(async () => (await invoke(reopened, 'get_runtime_status')).shortcutRegistered, '重新启动后 Ctrl+Alt+N 已注册');
    realInput('Hotkey');
    const resumed = reopened.getByRole('textbox', { name: '快记内容', exact: true });
    await resumed.waitFor();
    assert.equal(await resumed.inputValue(), restartText);
    assert(!(await state()).data.items.some(item => item.text === restartText), '重启后仍是草稿');
    await shot(reopened, 'daily-capture-restarted-draft');
    required.restartDraft = true;
    pass('正常退出并重新启动后，实际热键打开原草稿，内容未被转成纸笺');
  }
};
