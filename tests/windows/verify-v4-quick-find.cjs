const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');

const title = '悬笺 · 全局快速定位';
const needle = '核对全局检索';
const archiveTitle = '旧版归档定位签';
const duplicateTitle = '同名纸笺验收';

const qaPalettes = [
  { id: 'find-night', name: '验收夜青', colors: { paper: '#18243A', ink: '#EAF4FF',
    button: '#53E1EC', buttonText: '#092238', control: '#202F49', focus: '#64DCE8' } },
  { id: 'find-plum', name: '验收暗梅', colors: { paper: '#362034', ink: '#FFF2ED',
    button: '#FFACAD', buttonText: '#341022', control: '#462A3E', focus: '#FFC398' } },
];

// 装在页面脚本之前，否则 getPage 返回时第一帧很可能已经结束。
function observeQuickFindPaint() {
  if (new URLSearchParams(location.search).get('view') !== 'quick-find') return;
  let samples = [];
  let raf;
  const sample = source => {
    const panel = document.querySelector('.quick-find');
    const input = panel?.querySelector('.quick-find-search');
    if (!input || !input.getClientRects().length || document.hidden) return;
    const style = getComputedStyle(panel);
    if (style.visibility !== 'visible' || style.opacity === '0') return;
    const colors = [style.backgroundColor, style.color, getComputedStyle(input).backgroundColor,
      style.getPropertyValue('--palette-focus').trim().toUpperCase()];
    const last = samples.at(-1);
    if (last && colors.every((color, index) => color === last.colors[index])) {
      if (source === 'frame') last.frames++;
    } else {
      samples.push({ ms: Math.round(performance.now()), source, colors, frames: Number(source === 'frame') });
    }
  };
  const observer = new MutationObserver(() => sample('mutation'));
  const onFrame = () => { sample('frame'); raf = requestAnimationFrame(onFrame); };
  const start = () => {
    samples = [];
    observer.observe(document, { childList: true, attributes: true, subtree: true });
    raf = requestAnimationFrame(onFrame);
  };
  window.__quickFindPaint = {
    start,
    async finish() {
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(Error('定位窗未产生可见帧')), 5000);
        requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timeout); resolve(); }));
      });
      cancelAnimationFrame(raf);
      observer.disconnect();
      return samples;
    },
  };
  start();
}

async function checkQuickFindPaint(find, report, phase, palette) {
  const samples = await find.evaluate(() => window.__quickFindPaint.finish());
  report.quickFindPaint[phase] = samples;
  assert(samples.some(sample => sample.frames > 0), phase + ' 缺少已布局的动画帧');
  const rgb = hex => 'rgb(' + hex.slice(1).match(/../g).map(byte => parseInt(byte, 16)).join(', ') + ')';
  const { paper, ink, control, focus } = palette.colors;
  for (const sample of samples) {
    assert.deepEqual(sample.colors, [rgb(paper), rgb(ink), rgb(control), focus],
      phase + ' 出现错误的纸面、文字、输入框或焦点配色：' + JSON.stringify(sample));
  }
}

function fixtures(item, size) {
  const items = [
    item('find-active', needle + '\n交付前核对归属分类和版本。', 'note'),
    item('find-second', needle + '附件\n核对说明和参考图片。', 'task'),
    item('find-body', '纸样参考\n特殊检索短语在正文里。', 'note', null, { tags: ['试验标记'] }),
    item('find-archive', archiveTitle + '\n已归档仍保留原事项。', 'note', null, { archived: true }),
    item('find-trash', '废纸篓私密定位签', 'note', null, { trashed: true }),
    item('find-deleted', '随后删除定位签', 'note'),
    item('find-duplicate-old', duplicateTitle + '\n旧稿已经交付。', 'note', null,
      { updatedAt: '2026-11-17T01:30:00Z' }),
    item('find-duplicate-new', duplicateTitle + '\n等插图确认后再交付。', 'note', null,
      { updatedAt: '2026-11-19T06:42:00Z' }),
  ];
  for (let index = 0; items.length < size; index++) {
    items.push(item('find-load-' + index, '检索压测 ' + index + '\n' + '逐项核对、整理交付资料。'.repeat(40) +
      '压测正文编号 ' + index, 'note', null, { tags: ['压测标签'] }));
  }
  return items;
}

function openFromNativeTray(pid, command = 1005) {
  // 隔离桌面无 Explorer。对测试进程自己的托盘消息窗口发送同一菜单命令。
  const code = [
    'import ctypes as c, ctypes.wintypes as w, os, sys',
    'u = c.WinDLL("user32", use_last_error=True)',
    'k = c.WinDLL("kernel32", use_last_error=True)',
    'u.GetThreadDesktop.argtypes, u.GetThreadDesktop.restype = [w.DWORD], w.HANDLE',
    'u.OpenInputDesktop.argtypes, u.OpenInputDesktop.restype = [w.DWORD,w.BOOL,w.DWORD], w.HANDLE',
    'u.CloseDesktop.argtypes = [w.HANDLE]',
    'u.GetUserObjectInformationW.argtypes = [w.HANDLE,c.c_int,c.c_void_p,w.DWORD,c.c_void_p]',
    'u.GetWindowThreadProcessId.argtypes = [w.HWND,c.POINTER(w.DWORD)]',
    'u.GetClassNameW.argtypes = [w.HWND,w.LPWSTR,c.c_int]',
    'u.PostMessageW.argtypes = [w.HWND,w.UINT,w.WPARAM,w.LPARAM]',
    'def name(h):',
    '    result = c.create_unicode_buffer(256)',
    '    assert h and u.GetUserObjectInformationW(h,2,result,c.sizeof(result),None)',
    '    return result.value',
    'expected = os.environ["EDGENOTE_QA_DESKTOP"]',
    'active = u.OpenInputDesktop(0,False,1)',
    'try:',
    '    assert name(active) != expected and name(u.GetThreadDesktop(k.GetCurrentThreadId())) == expected',
    'finally:',
    '    u.CloseDesktop(active)',
    'pid, found = int(sys.argv[1]), []',
    'def owns(hwnd):',
    '    owner, klass = w.DWORD(), c.create_unicode_buffer(128)',
    '    u.GetWindowThreadProcessId(hwnd,c.byref(owner))',
    '    u.GetClassNameW(hwnd,klass,128)',
    '    return owner.value == pid and klass.value == "tray_icon_app"',
    '@c.WINFUNCTYPE(w.BOOL,w.HWND,w.LPARAM)',
    'def enum(hwnd, _):',
    '    if owns(hwnd): found.append(hwnd)',
    '    return True',
    'u.EnumWindows(enum,0)',
    'assert len(found) == 1 and owns(found[0]), "找不到唯一匹配的隔离托盘消息窗口"',
    'assert u.PostMessageW(found[0], 0x0111, int(sys.argv[2]), 0), c.WinError(c.get_last_error())',
  ].join('\n');
  const sent = spawnSync('python', ['-X', 'utf8', '-c', code, String(pid), String(command)], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
  assert.equal(sent.status, 0, sent.stderr || sent.error?.message);
}

async function measureVisibleResults(input, count) {
  const indices = [3, 401, 657, 211, 762, 71, 420, 341, 136, 777, 232, 9];
  const p95 = await input.evaluate(async (element, indices) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const titles = () => [...document.querySelectorAll('[role="option"] .quick-find-row-title')].map(node => node.textContent);
    const sample = (query, expected) => new Promise((resolve, reject) => {
      const start = performance.now();
      const observer = new MutationObserver(() => {
        if (titles()[0] !== expected) return;
        observer.disconnect();
        clearTimeout(timer);
        resolve(performance.now() - start);
      });
      const timer = setTimeout(() => {
        observer.disconnect();
        reject(Error('首条结果未呈现：' + expected));
      }, 5000);
      observer.observe(document.querySelector('[role="listbox"]'), { childList: true, subtree: true, characterData: true });
      setter.call(element, query);
      element.dispatchEvent(new InputEvent('input', { bubbles: true, data: query, inputType: 'insertText' }));
    });
    await sample('压测正文编号 52', '检索压测 52');
    const times = [];
    for (const index of indices) times.push(await sample('压测正文编号 ' + index, '检索压测 ' + index));
    times.sort((a, b) => a - b);
    return times[Math.ceil(times.length * .95) - 1];
  }, indices);
  assert(p95 <= 250, count + ' 条记录的首条结果 DOM P95 超过 250 ms：' + p95.toFixed(1));
  return { entries: count, samples: indices.length, p95Ms: Number(p95.toFixed(2)), from: 'input', to: 'first result DOM' };
}

module.exports = async function verifyQuickFind({ main, invoke, state, change, wait, shot, pass, probe,
  windowFor, getPage, report, run, dataDir, getPid }) {
  const was = await state();
  assert.equal(was.data.items.length, 1000);
  const runtimeStatus = await invoke(main, 'get_runtime_status');
  assert.equal(typeof runtimeStatus.shortcutRegistered, 'boolean');
  assert.equal(typeof runtimeStatus.quickFindShortcutRegistered, 'boolean');
  report.quickFindRuntimeStatus = runtimeStatus;

  assert(!windowFor(title), '首次唤出前未显示定位窗');
  // 走设置正常的写盘链路，覆盖与 AI 配色「保存并应用」相同的命名配色结构。
  const applyPalette = palette => change(main, { type: 'setSettings', settings: {
    ...was.data.settings, islandTheme: 'custom', namedPalettes: qaPalettes, activeNamedPalette: palette.id,
  } });
  await applyPalette(qaPalettes[0]);
  await main.context().addInitScript(observeQuickFindPaint);
  report.quickFindPaint = {};
  const cold = performance.now();
  await invoke(main, 'open_quick_find');
  const find = await getPage('quick-find');
  const input = find.getByRole('combobox', { name: '搜索纸笺' });
  const includeArchived = find.getByRole('checkbox', { name: '含归档' });
  const noResults = find.getByRole('status').filter({ hasText: '没有找到相关纸笺' });
  const titles = () => find.locator('[role="option"] .quick-find-row-title').allTextContents();
  const row = text => find.locator('[role="option"]').filter({
    has: find.locator('.quick-find-row-title').filter({ hasText: new RegExp('^' + text.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&') + '$') }),
  });
  const frame = await wait(() => windowFor(title), '真实定位浮窗');
  const close = () => wait(() => !windowFor(title), '定位浮窗已隐藏');
  const ready = () => wait(async () => (await input.inputValue()) === '' && !await includeArchived.isChecked(), '定位窗口已清空');
  const open = async () => { await invoke(main, 'open_quick_find'); await ready(); };
  await wait(async () => await input.evaluate(node => node === document.activeElement), '首次唤出自动聚焦搜索');
  assert.deepEqual(await titles(), ['今日纸笺', '全部纸笺', '月历']);
  report.quickFindColdOpenMs = Math.round(performance.now() - cold);
  await checkQuickFindPaint(find, report, 'cold', qaPalettes[0]);
  const workArea = probe('monitor-work', frame.hwnd);
  assert(frame.left >= workArea.left && frame.top >= workArea.top);
  assert(frame.left + frame.width <= workArea.right && frame.top + frame.height <= workArea.bottom);
  assert(probe('window-state', frame.hwnd).topmost);
  await shot(find, 'quick-find-01-entry');
  pass('冷启动按需显示真实置顶浮窗，首屏只有三个快捷入口并聚焦搜索框');

  await input.fill(duplicateTitle);
  await wait(async () => await row(duplicateTitle).count() === 2, '两张同名纸笺');
  const timestamps = row(duplicateTitle).locator('time');
  assert.deepEqual(await timestamps.evaluateAll(nodes => nodes.map(node => node.dateTime)),
    ['2026-11-19T06:42:00.000Z', '2026-11-17T01:30:00.000Z']);
  assert.match(await row(duplicateTitle).first().innerText(), /等插图确认后再交付/);
  assert.match(await row(duplicateTitle).last().innerText(), /旧稿已经交付/);
  await shot(find, 'quick-find-duplicate-titles');
  pass('同名纸笺按原有更新时间排序，各有时间、摘要及分类');

  await input.fill(needle);
  await row(needle).waitFor();
  assert.deepEqual(await titles(), [needle, needle + '附件']);
  assert.equal(await find.locator('.quick-find-row-updated').count(), 0);
  await shot(find, 'quick-find-02-results');
  await find.evaluate(() => window.__quickFindPaint.start());
  await invoke(main, 'open_quick_find');
  await checkQuickFindPaint(find, report, 'alreadyOpen', qaPalettes[0]);
  assert.equal(windowFor(title).hwnd, frame.hwnd);
  assert.equal(await input.inputValue(), needle);
  await input.evaluate(element => {
    element.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '核对' }));
    element.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowDown' }));
    element.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }));
  });
  assert.equal(windowFor(title).hwnd, frame.hwnd);
  assert.equal(await row(needle).getAttribute('aria-selected'), 'true');
  await input.evaluate(element => element.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '核对' })));
  await input.press('ArrowDown');
  assert.equal(await row(needle + '附件').getAttribute('aria-selected'), 'true');
  await input.press('ArrowUp');
  assert.equal(await row(needle).getAttribute('aria-selected'), 'true');
  await input.press('Escape');
  await close();
  await find.evaluate(() => window.__quickFindPaint.start());
  await open();
  await checkQuickFindPaint(find, report, 'reopen', qaPalettes[0]);
  assert.equal(windowFor(title).hwnd, frame.hwnd);
  assert.equal(await input.evaluate(node => node === document.activeElement), true);
  pass('重复唤出复用同一 HWND，关闭重开忘记查询，组合输入期间方向键和回车不误定位');

  await input.press('Escape');
  await close();
  await applyPalette(qaPalettes[1]);
  await find.evaluate(() => window.__quickFindPaint.start());
  await open();
  await checkQuickFindPaint(find, report, 'changedWhileClosed', qaPalettes[1]);
  assert.equal(windowFor(title).hwnd, frame.hwnd);
  await shot(find, 'quick-find-changed-theme');
  await change(main, { type: 'setSettings', settings: was.data.settings });
  pass('首次唤出、同主题重开、隐藏换色后重开的定位窗从首个已布局帧使用正确的命名配色');

  await input.press('Escape');
  await close();
  await find.evaluate(() => {
    // 仅拦截这次显示回执。下一次仍由 Windows 实际显示和聚焦窗口。
    const nativeFetch = window.fetch;
    window.fetch = function (url, options) {
      if (new URL(url, location.href).pathname === '/present_quick_find') {
        window.fetch = nativeFetch;
        return Promise.resolve(new Response('验收模拟首次显示失败', {
          headers: { 'Content-Type': 'text/plain', 'Tauri-Response': 'error' },
        }));
      }
      return nativeFetch.call(window, url, options);
    };
  });
  await invoke(main, 'open_quick_find');
  const presentIssue = find.locator('.quick-find-issue').filter({ hasText: '验收模拟首次显示失败' });
  await wait(async () => (await presentIssue.count()) === 1, '首次显示回执失败');
  assert(!windowFor(title));
  const interrupted = await invoke(find, 'get_quick_find_request');
  await invoke(main, 'open_quick_find');
  const recovered = await wait(() => windowFor(title), '再次唤出后恢复定位窗口');
  assert.equal(recovered.hwnd, frame.hwnd);
  assert.equal((await invoke(find, 'get_quick_find_request')).requestId, interrupted.requestId);
  assert.equal(await presentIssue.count(), 0);
  assert.equal(await input.evaluate(node => node === document.activeElement), true);
  pass('首次显示回执失败后，再次呼出同一请求即可恢复窗口与搜索焦点，并清除旧错误');

  await input.fill(archiveTitle);
  await noResults.waitFor();
  await shot(find, 'quick-find-03-no-results');
  await find.keyboard.press('Tab');
  await wait(async () => includeArchived.evaluate(node => node === document.activeElement), 'Tab 聚焦含归档');
  await find.keyboard.press('Space');
  await row(archiveTitle).waitFor();
  assert.equal(await includeArchived.isChecked(), true);
  assert.equal(await includeArchived.evaluate(node => node === document.activeElement), true, '键盘勾选保留复选框焦点');
  assert.match(await row(archiveTitle).innerText(), /归档/);
  await input.fill('废纸篓私密定位签');
  await noResults.waitFor();
  await input.fill('#试验标记');
  await row('纸样参考').waitFor();
  assert.match(await row('纸样参考').innerText(), /#试验标记/);
  await input.fill('特殊检索短语');
  await row('纸样参考').waitFor();
  assert.match(await row('纸样参考').innerText(), /特殊检索短语在正文里/);
  await input.fill('');
  assert.equal(await input.inputValue(), '');
  assert.deepEqual(await titles(), ['今日纸笺', '全部纸笺', '月历']);
  await find.getByRole('button', { name: '关闭快速定位' }).click();
  await close();
  openFromNativeTray(getPid());
  await wait(() => windowFor(title), '托盘命令打开定位窗');
  await ready();
  pass('含归档只有主动启用才查找归档，废纸篓始终排除；标签、正文摘要、清空、关闭和托盘入口正确');

  await input.fill(needle);
  await row(needle).waitFor();
  await row(needle).click();
  await close();
  const bench = await getPage('workbench');
  const located = id => bench.locator('[data-entry-id="' + id + '"][data-quick-located="true"]');
  await located('find-active').waitFor();
  assert.equal(await bench.getByRole('button', { name: '返回原列表', exact: true }).count(), 0);
  assert.equal(await bench.locator('[data-entry-editor]').count(), 0);
  assert.equal(await bench.locator('[data-entry-id="find-active"]').evaluate(node => {
    const box = node.getBoundingClientRect();
    return box.bottom > 0 && box.top < innerHeight && node === document.activeElement;
  }), true);
  await shot(bench, 'quick-find-05-workbench-reveal');

  const toolbar = bench.getByRole('button', { name: '全局快速定位', exact: true });
  const listSearch = bench.getByLabel('搜索纸笺和标签', { exact: true });
  await bench.keyboard.press('Control+f');
  await wait(async () => listSearch.evaluate(node => node === document.activeElement), 'Ctrl+F 继续聚焦列表搜索');
  assert(!windowFor(title));
  await listSearch.fill('局部范围遮挡目标');
  await toolbar.click();
  await wait(() => windowFor(title), '纸笺中心按钮再次打开定位窗');
  await ready();
  await input.fill(archiveTitle);
  await includeArchived.click();
  await row(archiveTitle).waitFor();
  await wait(async () => input.evaluate(node => node === document.activeElement), '鼠标勾选含归档后回到搜索框');
  await shot(find, 'quick-find-04-archive');
  await find.keyboard.press('Enter');
  await close();
  await located('find-archive').waitFor();
  assert.equal(await bench.locator('[data-entry-editor]').count(), 0);
  pass('键盘勾选含归档保留复选框焦点，鼠标勾选后回到搜索框可直接回车，定位只滚动高亮事项');

  await bench.getByRole('button', { name: '新建纸笺' }).click();
  const editor = bench.getByRole('textbox', { name: '纸笺标题' });
  await editor.fill('验收保留的未保存草稿');
  await invoke(main, 'open_workbench', { entryId: 'find-second', entryHandoff: {
    generation: (await state()).generation, intent: 'edit',
  } });
  await bench.getByText('打开纸笺的请求已保留。处理完当前编辑后可以继续。', { exact: true }).waitFor();
  await open();
  await input.fill(needle);
  await row(needle).waitFor();
  await input.press('Enter');
  const deferred = bench.locator('.workbench-location-banner');
  await deferred.waitFor();
  await bench.getByText('定位请求已保留。处理完当前编辑后可以继续。', { exact: true }).waitFor();
  assert.equal(await editor.inputValue(), '验收保留的未保存草稿');
  assert.equal(await located('find-active').count(), 0);
  await shot(bench, 'quick-find-06-dirty-draft');
  await bench.getByRole('button', { name: '关闭编辑' }).click();
  await bench.getByRole('dialog', { name: '放弃当前草稿' }).getByRole('button', { name: '放弃草稿' }).click();
  await editor.waitFor({ state: 'hidden' });
  await close();
  await shot(bench, 'quick-find-06b-deferred');
  await deferred.getByRole('button', { name: '继续定位' }).click();
  await located('find-active').waitFor();
  await deferred.waitFor({ state: 'hidden' });
  assert.equal(await bench.locator('[data-entry-editor]').count(), 0);
  pass('有未保存编辑时保留原草稿，打开与定位连续请求只保留最近目标，处理完草稿后可主动继续');

  const returnList = bench.getByRole('button', { name: '返回原列表', exact: true });
  const benchTitle = text => bench.getByRole('heading', { name: text, exact: true });
  const list = bench.getByRole('region', { name: '纸笺列表', exact: true });
  const listSort = bench.getByLabel('排序', { exact: true });
  const locateArchived = async () => {
    await toolbar.click();
    await wait(() => windowFor(title), '从当前列表打开定位窗');
    await ready();
    await input.fill(archiveTitle);
    await includeArchived.click();
    await row(archiveTitle).click();
    await close();
    await located('find-archive').waitFor();
    await returnList.waitFor();
  };
  const setListScroll = () => list.evaluate(node => {
    node.scrollTop = 550;
    if (node.scrollTop < 500) throw Error('验收列表不能滚动到预定位置');
    return node.scrollTop;
  });
  const checkListScroll = async top => {
    assert.equal(await list.evaluate(node => node.scrollTop), top);
    assert.equal(await list.evaluate(node => node === document.activeElement), true);
  };
  await bench.getByRole('button', { name: '工作台账', exact: true }).click();
  await benchTitle('工作台账').waitFor();
  await listSearch.fill('检索压测');
  await listSort.selectOption('title');
  const categoryScroll = await setListScroll();
  await locateArchived();
  await shot(bench, 'quick-find-return-to-list');
  await returnList.click();
  await benchTitle('工作台账').waitFor();
  assert.equal(await listSearch.inputValue(), '检索压测');
  assert.equal(await listSort.inputValue(), 'title');
  await checkListScroll(categoryScroll);

  const savedView = { id: 'qa-return-view', name: '定位回程验收视图', sortMode: 'date',
    filters: { keyword: '', categoryId: 'work', kind: 'note', tags: ['压测标签'], priority: 'all', status: 'all', deadline: 'all' } };
  await change(bench, { type: 'saveView', view: savedView, expectedRevision: null });
  await bench.getByRole('button', { name: '常用视图', exact: true }).click();
  const savedViewButton = bench.getByRole('button', { name: savedView.name, exact: true });
  await savedViewButton.click();
  await benchTitle(savedView.name).waitFor();
  await listSearch.fill('逐项核对');
  await listSort.selectOption('new');
  const viewScroll = await setListScroll();
  await locateArchived();
  await returnList.click();
  await benchTitle(savedView.name).waitFor();
  assert.equal(await savedViewButton.getAttribute('aria-pressed'), 'true');
  assert.equal(await listSearch.inputValue(), '逐项核对');
  assert.equal(await listSort.inputValue(), 'new');
  assert.match(await bench.locator('.saved-view-conditions').innerText(), /#压测标签/);
  await checkListScroll(viewScroll);

  await locateArchived();
  const savedRevision = (await state()).data.savedViews.find(value => value.id === savedView.id).revision;
  await change(bench, { type: 'deleteView', id: savedView.id, expectedRevision: savedRevision });
  await returnList.waitFor({ state: 'hidden' });
  await locateArchived();
  await bench.getByRole('button', { name: '今日纸笺', exact: true }).click();
  await returnList.waitFor({ state: 'hidden' });
  pass('全局定位可恢复工作台账和常用视图的原条件、输入、排序与滚动；删除原视图或主动换页会清除回程');

  await open();
  await input.fill('随后删除定位签');
  await row('随后删除定位签').waitFor();
  const beforeDelete = (await state()).generation;
  await change(main, { type: 'setTrashed', id: 'find-deleted', trashed: true });
  await noResults.waitFor();
  await assert.rejects(invoke(find, 'quick_find_navigate', {
    target: { kind: 'entry', id: 'find-deleted', generation: beforeDelete, includeArchived: false },
  }), /不存在|废纸篓/);
  assert(windowFor(title), '被删除目标的失败不关闭搜索窗');
  pass('搜索已显示结果随后移入废纸篓时会自动移除，过时结果直达请求由原生层拒绝');

  report.quickFindPerformance = [await measureVisibleResults(input, 1000)];
  await change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, islandTheme: 'graphite', uiFontScale: 120 } });
  await wait(async () => (await find.getByTestId('quick-find').getAttribute('data-tone')) === 'dark', '已切换石墨深色定位窗');
  await input.fill(duplicateTitle);
  await wait(async () => await timestamps.count() === 2, '深色大字号显示同名纸笺更新时间');
  assert(await timestamps.evaluateAll(nodes => nodes.every(node => {
    const time = node.getBoundingClientRect();
    const detail = node.parentElement.getBoundingClientRect();
    return document.documentElement.hasAttribute('data-large-font') && time.left >= detail.left && time.right <= detail.right + 1;
  })));
  await shot(find, 'quick-find-07-dark');

  await input.press('Escape');
  await close();
  await locateArchived();
  await open();
  const previousGeneration = (await state()).generation;
  const legacyDir = path.join(run, '新资料库');
  fs.mkdirSync(legacyDir);
  const legacyPath = path.join(legacyDir, 'edgenote.json');
  const initialData = JSON.parse(fs.readFileSync(path.join(dataDir, 'edgenote-v2.json'), 'utf8')).data;
  const legacyItems = fixtures((id, text, kind, schedule = null, extra = {}) => ({
    ...initialData.items[0], id, text, kind, schedule, ...extra,
  }), 10000);
  legacyItems[0].text = '切换后同标识的新资料库条目';
  fs.writeFileSync(legacyPath, JSON.stringify({ ...initialData, items: legacyItems }));
  const pick = invoke(bench, 'preview_library', { rollback: false });
  pick.catch(() => {});
  await wait(() => {
    const selection = spawnSync('python', [
      path.join(__dirname, 'select-owned-file.py'), String(getPid()), '选择旧库文件', legacyPath,
    ], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    if (selection.status === 2) return false;
    assert.equal(selection.status, 0, selection.error?.message || selection.stderr);
    return true;
  }, '选择另一隔离资料库的原生文件对话框', 10000);
  const preview = await pick;
  const changed = await invoke(bench, 'switch_library', { token: preview.token });
  assert.equal(changed.applied, true);
  assert(changed.snapshot.generation > previousGeneration);
  assert.equal(changed.snapshot.data.items.length, 10000);
  await returnList.waitFor({ state: 'hidden' });
  await ready();
  await find.getByRole('alert').filter({ hasText: '资料库已切换' }).waitFor();
  await assert.rejects(invoke(find, 'quick_find_navigate', {
    target: { kind: 'entry', id: 'find-active', generation: previousGeneration, includeArchived: false },
  }), /资料库已切换/);
  await input.fill('切换后同标识');
  await row(legacyItems[0].text).waitFor();
  report.quickFindPerformance.push(await measureVisibleResults(input, 10000));
  await input.press('Escape');
  await close();
  pass('真实切换资料库后清除查询与回程，同标识旧代次请求无法打开新资料；千条和万条热态首条结果均小于目标');
};

module.exports.fixtures = fixtures;
module.exports.openFromNativeTray = openFromNativeTray;
