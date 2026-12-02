const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function seedLegacy(run, dataDir, day) {
  const directory = path.join(run, '旧纸笺 库');
  fs.mkdirSync(directory);
  const file = path.join(directory, 'edgenote.json');
  const { data } = JSON.parse(fs.readFileSync(path.join(dataDir, 'edgenote-v2.json'), 'utf8'));
  const seedItem = data.items[0];
  data.items = [{
    ...seedItem, id: 'legacy-review', categoryId: 'work', text: '准备周五需求评审\n核对评审范围和交付时间。',
    schedule: { date: day(7), time: '14:30', repeat: 'none', remind: true },
    tags: ['讨论', '项目'],
    checklist: [
      { id: 'agenda', text: '准备会议议程', done: true },
      { id: 'document', text: '整理评审资料', done: false },
    ],
    references: [{ kind: 'url', target: 'https://example.com/review' }],
  }, {
    ...seedItem, id: 'legacy-other', kind: 'note', categoryId: null,
    text: '旧库的发布记录\n这条纸笺没有修改历史。', schedule: null,
  }, {
    ...seedItem, id: 'legacy-uncategorized-task', kind: 'task', categoryId: null,
    text: '旧库未分类任务', schedule: null,
  }];
  fs.writeFileSync(file, JSON.stringify(data));
  return { directory, file };
}

const normalized = value => path.normalize(value.trim().replace(/^\\\\\?\\/, '')).toLowerCase();
const snapshotFile = directory => path.join(directory, 'edgenote-v3.json');
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const itemIn = (snapshot, id) => snapshot.data.items.find(item => item.id === id);

function jsonFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const location = path.join(directory, entry.name);
    if (entry.isDirectory()) return jsonFiles(location);
    return entry.name.endsWith('.json') ? [location] : [];
  });
}

function findRecovery(directory, known, entryId, text) {
  const backups = path.join(directory, 'library-backups');
  if (!fs.existsSync(backups)) return undefined;
  return jsonFiles(backups).filter(file => !known.has(file) && path.basename(file).startsWith('before-switch-')).find(file => {
    const snapshot = readJson(file);
    return snapshot.data?.items?.some(item => item.id === entryId && item.text === text);
  });
}

module.exports = async function verifyLibraryHistory({
  bench, invoke, state, change, wait, shot, pass, restart, openSettings, run, dataDir, digest, day, getPid,
}) {
  const privacyMarker = 'EDGENOTE_QA_PRIVATE_TRIAL_' + randomUUID();
  const draftMarker = 'EDGENOTE_QA_PRIVATE_DRAFT_' + randomUUID();
  const original = await change(bench, {
    type: 'saveEntry', id: 'trial-export-private', expectedRevision: null,
    kind: 'note', text: '隔离资料库部署包检查\n' + privacyMarker, categoryId: null, schedule: null,
  });
  const originalItems = original.data.items;
  const legacy = seedLegacy(run, dataDir, day);
  const oldHash = digest(legacy.file);
  const wrongDirectory = path.join(run, '不支持的库');
  fs.mkdirSync(wrongDirectory);
  const wrongFile = path.join(wrongDirectory, 'edgenote.json');
  fs.writeFileSync(wrongFile, '{"version":99}');
  const wrongHash = digest(wrongFile);
  const button = (name, container = bench) => container.getByRole('button', { name, exact: true });
  const switchDialog = () => bench.getByRole('dialog', { name: '切换数据目录', exact: true });
  const rollbackDialog = () => bench.getByRole('dialog', { name: '回退数据目录', exact: true });
  const historyDialog = () => bench.getByRole('dialog', { name: '修改历史', exact: true });
  const card = id => bench.locator('article[data-entry-id="' + id + '"]');
  const entry = id => state().then(snapshot => itemIn(snapshot, id));
  const showData = async () => {
    bench = await openSettings();
    bench.setDefaultTimeout(10000);
    await bench.getByRole('tab', { name: '数据与备份', exact: true }).click();
  };
  const checkDirectory = async expected => {
    const currentPath = bench.getByTestId('current-library-path');
    await wait(async () => await currentPath.isVisible()
      && normalized(await currentPath.innerText()) === normalized(expected), '确认显示正在使用的数据目录 ' + expected);
  };
  const chooseFile = async (name, title, file, save = false) => {
    const pressed = button(name).click();
    // 模态选择器出现时浏览器甚至可能仍在等待 click 的回执。
    pressed.catch(() => {});
    await wait(() => {
      const result = spawnSync('python', [
        path.join(__dirname, 'select-owned-file.py'), String(getPid()), title, file, ...(save ? ['--save'] : []),
      ], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      if (result.status === 2) return false;
      assert.equal(result.status, 0, result.error?.message || result.stderr);
      return true;
    }, '隔离桌面原生文件选择器', 10000);
    await pressed;
  };
  const select = file => chooseFile('选择旧库', '选择旧库文件', file);
  const openHistory = async id => {
    const menu = card(id);
    await menu.locator('.entry-more summary').click();
    await button('修改历史', menu).click();
    await historyDialog().waitFor();
  };

  await showData();
  async function openPaletteDraft() {
    await bench.getByRole('tab', { name: '外观', exact: true }).click();
    await button('主题', bench.getByRole('group', { name: '外观对象' })).click();
    const generator = bench.locator('.palette-generator');
    const toggle = generator.getByRole('button', { name: '生成配色', exact: true });
    if (await toggle.isVisible()) await toggle.click();
    return generator.getByRole('textbox', { name: '配色描述', exact: true });
  }
  await (await openPaletteDraft()).fill(draftMarker);
  await bench.getByRole('tab', { name: '数据与备份', exact: true }).click();
  const privateBackup = path.join(run, '完整资料含设置草稿.json');
  await chooseFile('导出资料库备份', '保存悬笺备份', privateBackup, true);
  await wait(() => fs.existsSync(privateBackup), '个人完整备份生成');
  assert(JSON.stringify(readJson(privateBackup).workspace.settingsDrafts).includes(draftMarker));
  const exportPackage = file => chooseFile('导出一键部署包', '导出一键部署包', file, true);
  const share = bench.getByRole('region', { name: '分享悬笺' });
  const trialZip = path.join(run, '悬笺 试用包.zip');
  assert(fs.readFileSync(snapshotFile(dataDir), 'utf8').includes(privacyMarker), '隔离纸笺标记必须已经落盘');
  const dataHash = digest(snapshotFile(dataDir));
  await exportPackage('--cancel');
  assert.equal(await share.getByRole('status').count(), 0);
  assert.equal(await share.getByRole('alert').count(), 0);
  await exportPackage(trialZip);
  const exported = share.getByRole('status').filter({ hasText: '已导出部署包' });
  await exported.waitFor();
  assert.equal(normalized((await exported.textContent()).split(' · ')[1]), normalized(trialZip));
  assert.equal(digest(snapshotFile(dataDir)), dataHash);
  const project = path.resolve(__dirname, '..', '..');
  const candidate = process.env.EDGENOTE_QA_EXE;
  const candidateDir = path.dirname(path.resolve(candidate));
  const nativeRoot = path.dirname(candidateDir);
  const privateDirectories = [
    ['用户目录', process.env.USERPROFILE], ['项目目录', project], ['运行目录', run], ['资料目录', dataDir],
    ['候选目录', candidateDir], ['构建目录', path.basename(nativeRoot) === 'dist-native' ? path.dirname(nativeRoot) : undefined],
    ['Cargo 缓存目录', process.env.CARGO_HOME], ['Cargo 目标目录', process.env.CARGO_TARGET_DIR],
    ['Cargo 中间产物目录', process.env.CARGO_BUILD_BUILD_DIR],
  ].filter(([, directory]) => directory && path.isAbsolute(directory)
    && path.resolve(directory) !== path.parse(directory).root);
  const verification = spawnSync('python', ['-X', 'utf8', '-c', String.raw`
import hashlib, json, pathlib, re, sys, zipfile

def require(condition, check):
    if not condition:
        sys.exit(check)

def normalized(text):
    return re.sub(r"[\\/]+", "/", text).casefold().rstrip("/")

archive, expected_sha, licenses, version, marker, draft_marker, roots_json = sys.argv[1:]
private_roots = [(label, normalized(root)) for label, root in json.loads(roots_json)]
pdb_path = re.compile(r'''(?i)(?:[a-z]:[\\/]+|[\\/]{2,}(?:[\w.-]+[\\/]+|\?[\\/]+))[^\x00-\x1f\x7f<>"|?*:]{1,1024}\.pdb\b''')
with zipfile.ZipFile(archive) as package:
    names = package.namelist()
    notices = {"第三方许可/" + ("组件说明.md" if p.name == "README.md" else p.name) for p in pathlib.Path(licenses).iterdir() if p.is_file()}
    require(set(names) == {"EdgeNote.exe", "一键部署.cmd", "部署悬笺.ps1", "部署清单.json", "使用说明.txt", "LICENSE"} | notices and len(names) == len(set(names)), "核对包内文件清单")
    require(package.testzip() is None, "核对 ZIP 校验和")
    executable_sha = hashlib.sha256(package.read("EdgeNote.exe")).hexdigest()
    require(executable_sha == expected_sha.lower(), "核对程序 SHA-256")
    require(json.loads(package.read("部署清单.json")) == {"format": 1, "application": "local.edgenote.prototype", "version": version, "sha256": executable_sha}, "核对部署清单")

    for name in names:
        payload = package.read(name)
        # 可执行文件中的 Windows 宽字符串可能出现在任意字节对齐位置。
        for encoding, offset in (("utf-8", 0), ("utf-16-le", 0), ("utf-16-le", 1)):
            text = payload[offset:].decode(encoding, "replace")
            require(marker not in text, "包内成员含隔离纸笺标记 · " + name)
            require(draft_marker not in text, "包内成员含设置草稿标记 · " + name)
            folded = normalized(text)
            for label, root in private_roots:
                require(root not in folded, "包内成员含发送者路径 · " + label + " · " + name)
            require(not pdb_path.search(text), "包内成员含 PDB 绝对路径 · " + name)
`, trialZip, digest(candidate), path.join(project, 'docs', 'third-party'), require('../../package.json').version, privacyMarker, draftMarker,
    JSON.stringify(privateDirectories)], {
    encoding: 'utf8', windowsHide: true, timeout: 20000,
  });
  const verificationLabel = verification.stderr?.trim();
  const safeFailureLabel = verificationLabel && !verificationLabel.includes('\n') && /^(核对|包内成员含)/.test(verificationLabel);
  assert.equal(verification.status, 0, safeFailureLabel ? verificationLabel : '检查部署包文件、完整性与隐私失败');
  pass('解压检查通过，部署包各成员均无隔离纸笺标记、发送者本机目录和 PDB 绝对路径');
  await exportPackage('--cancel');
  await button('导出一键部署包', share).waitFor();
  assert.equal(normalized((await exported.textContent()).split(' · ')[1]), normalized(trialZip));
  // 隔离窗口仍与用户共用系统剪贴板，只替换该 WebView 的调用并核对内容与反馈。
  const clipboardWrites = [];
  await bench.exposeFunction('auditClipboardWrite', value => { clipboardWrites.push(value); });
  const copyPackagePath = button('复制部署包路径', share);
  await bench.evaluate(() => Object.defineProperty(navigator.clipboard, 'writeText', {
    configurable: true, value: text => window.auditClipboardWrite(text),
  }));
  try {
    await copyPackagePath.click();
    await share.getByRole('status').filter({ hasText: '已复制部署包路径。' }).waitFor();
    assert.deepEqual(clipboardWrites.map(normalized), [normalized(trialZip)]);
    await share.evaluate(region => region.scrollIntoView({ block: 'end' }));
    await shot(bench, 'share-trial-package');
    await bench.evaluate(() => Object.defineProperty(navigator.clipboard, 'writeText', {
      configurable: true, value: () => Promise.reject(new Error('clipboard unavailable')),
    }));
    await copyPackagePath.click();
    await share.getByRole('alert').filter({ hasText: '可选中路径' }).waitFor();
  } finally {
    await bench.evaluate(() => { delete navigator.clipboard.writeText; });
  }
  assert.equal(await exported.evaluate(node => getComputedStyle(node).userSelect), 'text');
  const packageHash = digest(trialZip);
  await exportPackage(trialZip);
  await share.getByRole('alert').filter({ hasText: '已有同名文件' }).waitFor();
  assert.equal(digest(trialZip), packageHash);
  assert.equal(digest(snapshotFile(dataDir)), dataHash);
  assert.equal(normalized((await exported.textContent()).split(' · ')[1]), normalized(trialZip));
  pass('部署包可从设置导出，取消或重名失败保留上次结果，路径可复制，包内仅当前程序、部署、说明与许可');
  const savedSettings = (await state()).data.settings;
  await change(bench, { type: 'setSettings', settings: { ...savedSettings, islandTheme: 'aurora' } });
  await wait(() => bench.locator('.workbench').getAttribute('data-tone').then(tone => tone === 'dark'), '数据与备份应用深色主题');
  assert.equal(await exported.evaluate(node => getComputedStyle(node).color === getComputedStyle(node.parentElement).color), true);
  await share.evaluate(region => region.scrollIntoView({ block: 'end' }));
  await shot(bench, 'share-trial-package-dark');
  await change(bench, { type: 'setSettings', settings: savedSettings });
  await checkDirectory(dataDir);
  await shot(bench, 'library-01-current');
  await select('--cancel');
  await checkDirectory(dataDir);
  assert.equal(await switchDialog().isVisible(), false);
  const sourceBefore = new Set(jsonFiles(dataDir));
  await select(wrongFile);
  const invalid = bench.getByRole('region', { name: '数据目录', exact: true }).getByRole('alert');
  await invalid.waitFor();
  assert.match(await invalid.innerText(), /不受支持|旧库.*无效|无法读取|数据格式异常/);
  await checkDirectory(dataDir);
  assert.equal(digest(wrongFile), wrongHash);
  assert.deepEqual(fs.readdirSync(wrongDirectory), ['edgenote.json']);
  assert.deepEqual(new Set(jsonFiles(dataDir)), sourceBefore);
  pass('从 Windows 对话框取消或选择不支持的库均保持当前目录与原文件');

  await select(legacy.file);
  await switchDialog().waitFor();
  await shot(bench, 'library-02-switch-preview');
  assert.equal(digest(legacy.file), oldHash);
  assert.deepEqual(fs.readdirSync(legacy.directory), ['edgenote.json']);
  assert.deepEqual(new Set(jsonFiles(dataDir)), sourceBefore);
  assert.deepEqual((await state()).data.items, originalItems);
  await button('取消', switchDialog()).click();
  await switchDialog().waitFor({ state: 'hidden' });
  await checkDirectory(dataDir);

  await select(legacy.file);
  await button('备份并切换', switchDialog()).click();
  await switchDialog().waitFor({ state: 'hidden' });
  await checkDirectory(legacy.directory);
  const switched = await state();
  assert.equal(await (await openPaletteDraft()).inputValue(), '');
  await bench.getByRole('tab', { name: '数据与备份', exact: true }).click();
  assert(switched.generation > original.generation);
  assert.equal(switched.version, 3);
  assert.equal(switched.data.items.length, 3);
  assert.equal(itemIn(switched, 'legacy-review').categoryId, 'work');
  const defaults = switched.data.defaultCategories;
  assert.equal(switched.data.categories.find(category => category.id === defaults.note)?.name, '便签');
  assert.equal(switched.data.categories.find(category => category.id === defaults.task)?.name, '待办');
  assert.equal(itemIn(switched, 'legacy-other').categoryId, defaults.note);
  assert.equal(itemIn(switched, 'legacy-uncategorized-task').categoryId, defaults.task);
  assert.equal(digest(legacy.file), oldHash);
  const switchBackup = findRecovery(dataDir, sourceBefore, 'paper-a', originalItems.find(item => item.id === 'paper-a').text);
  assert(switchBackup, '切换前必须留下可读取且含有原事项的快照');
  const stale = await invoke(bench, 'apply_operation', {
    generation: original.generation,
    operation: {
      type: 'saveEntry', id: 'stale-window', expectedRevision: null,
      kind: 'note', text: '旧窗口延后提交', categoryId: null, schedule: null,
    },
  });
  assert.equal(stale.applied, false, '切换前的旧窗口不能把事项写进新库');
  assert.equal(await entry('stale-window'), undefined);
  await shot(bench, 'library-03-switched');
  pass('只读预览后备份并切入旧库，已分类事项保留归属，未分类便签和待办各自接入默认分类，旧版文件原样保留');

  await restart();
  await showData();
  await checkDirectory(legacy.directory);
  assert.deepEqual((await state()).data.defaultCategories, defaults);
  assert.equal((await entry('legacy-other')).categoryId, defaults.note);
  assert.equal((await entry('legacy-uncategorized-task')).categoryId, defaults.task);
  await button('返回纸笺中心').click();
  await openHistory('legacy-other');
  await historyDialog().getByText('暂无修改历史', { exact: true }).waitFor();
  assert.equal(await historyDialog().getByTestId('history-version').count(), 0);
  const emptyRestore = button('恢复此版本', historyDialog());
  if (await emptyRestore.count()) assert(await emptyRestore.isDisabled());
  await shot(bench, 'history-01-empty');
  await button('关闭', historyDialog()).last().click();
  await historyDialog().waitFor({ state: 'hidden' });
  pass('重新启动仍使用旧库，未修改便签无伪造的历史记录');

  const review = await entry('legacy-review');
  const title = '准备周五需求评审';
  await button(title, card('legacy-review')).click();
  const editor = bench.locator('form.workbench-editor');
  const body = editor.getByRole('textbox', { name: '纸笺正文', exact: true });
  const tags = editor.getByRole('textbox', { name: '添加标签' });
  const firstUpdate = title + '\n记录设计组提出的两项补充。';
  await body.fill(firstUpdate.slice(title.length + 1));
  await editor.locator('.entry-editor-disclosure > summary').filter({ hasText: '标签、清单与附件' }).click();
  await button('移除标签：讨论', editor).click();
  await tags.fill('待反馈');
  await tags.press('Enter');
  await editor.getByRole('checkbox', { name: '准备会议议程' }).uncheck();
  await button('保存', editor).click();
  await editor.waitFor({ state: 'hidden' });
  await wait(async () => (await entry(review.id)).text === firstUpdate, '真实工作台保存变更');

  // 用非内容字段的晚近修改验证历史恢复的字段边界。
  let current = await entry(review.id);
  const secondSchedule = { date: day(8), time: '09:45', repeat: 'none', remind: false };
  await change(bench, {
    type: 'saveEntry', id: current.id, expectedRevision: current.revision, kind: current.kind,
    text: current.text, categoryId: null, priority: true, schedule: secondSchedule,
    references: [{ kind: 'url', target: 'https://example.com/updated-review' }],
  });
  await card(review.id).getByText('紧急', { exact: true }).waitFor();
  await card(review.id).getByRole('checkbox', { name: '整理评审资料' }).click();
  await wait(async () => (await entry(review.id)).checklist.find(row => row.id === 'document').done, '列表勾选留下历史');
  await button(title, card(review.id)).click();
  const secondUpdate = title + '\n新增：确认终稿与签收日期。';
  await body.fill(secondUpdate.slice(title.length + 1));
  await button('保存', editor).click();
  await editor.waitFor({ state: 'hidden' });
  current = await entry(review.id);
  assert.equal(current.text, secondUpdate);
  assert.notDeepEqual(current.schedule, review.schedule);
  assert.notDeepEqual(current.checklist, review.checklist);

  await openHistory(review.id);
  const versions = historyDialog().getByTestId('history-version');
  await wait(async () => await versions.count() === 3, '历史记录正文、标签和清单真实改动');
  await versions.last().click();
  assert.match(await historyDialog().innerText(), /核对评审范围和交付时间/);
  await shot(bench, 'history-02-version');
  const other = await entry('legacy-other');
  await button('恢复此版本', historyDialog()).click();
  await wait(async () => (await entry(review.id)).text === review.text, '仅恢复选定历史版本');
  const restored = await entry(review.id);
  for (const field of ['text', 'tags', 'checklist']) assert.deepEqual(restored[field], review[field]);
  for (const field of ['kind', 'categoryId', 'priority', 'schedule', 'references', 'completedDates'])
    assert.deepEqual(restored[field], current[field]);
  assert.deepEqual(await entry('legacy-other'), other);
  await historyDialog().waitFor({ state: 'hidden' });
  await openHistory(review.id);
  await historyDialog().getByTestId('history-version').first().click();
  assert.match(await historyDialog().innerText(), /确认终稿与签收日期/);
  await button('关闭', historyDialog()).last().click();
  await historyDialog().waitFor({ state: 'hidden' });
  pass('单条历史还原正文、标签、清单，排期、引用、归属及其他事项保持当前值，恢复之前的内容仍可预览');

  // 继续走产品保存入口，确认落盘到旧库，而不是启动根。
  await button('新建纸笺').click();
  const bookmark = '切换之后新记的一项';
  await editor.getByRole('textbox', { name: '纸笺标题', exact: true }).fill(bookmark);
  await button('创建纸笺', editor).click();
  await editor.waitFor({ state: 'hidden' });
  const added = (await state()).data.items.find(item => item.text === bookmark);
  assert(added);
  assert(itemIn(readJson(snapshotFile(legacy.directory)), added.id));
  assert.equal(itemIn(readJson(snapshotFile(dataDir)), added.id), undefined);

  await restart();
  await showData();
  await checkDirectory(legacy.directory);
  await button('返回纸笺中心').click();
  await openHistory(review.id);
  await wait(async () => await historyDialog().getByTestId('history-version').count() === 4, '重启后历史记录仍在');
  await button('关闭', historyDialog()).last().click();
  pass('重启后仍可查看恢复前后的历史，旧库新增事项已落盘');

  await showData();
  const previousBackups = new Set(jsonFiles(dataDir));
  await button('回退到上一个目录').click();
  await rollbackDialog().waitFor();
  await shot(bench, 'library-04-rollback-preview');
  await button('备份并回退', rollbackDialog()).click();
  await rollbackDialog().waitFor({ state: 'hidden' });
  await checkDirectory(dataDir);
  assert(findRecovery(dataDir, previousBackups, added.id, bookmark),
    '回退前应备份刚才写入的内容');
  assert.deepEqual((await state()).data.items, originalItems);
  pass('回退前备份刚写入的旧库，返回原目录后两套数据各自保留');

  await restart();
  await showData();
  await checkDirectory(dataDir);
  assert.deepEqual((await state()).data.items, originalItems);
  assert.equal(itemIn(readJson(snapshotFile(legacy.directory)), added.id).text, bookmark);
  assert.equal(digest(legacy.file), oldHash);
  await shot(bench, 'library-05-reopened-after-rollback');
  pass('回退后的目录选择跨重启生效，原始旧库文件和切入后的新记录均保留');
  assert.equal(await (await openPaletteDraft()).inputValue(), draftMarker);
  pass('主题草稿随完整备份保存，部署包内无草稿标记；切库隔离并在回退重开后恢复原稿');
};
