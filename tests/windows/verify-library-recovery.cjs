const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');

async function digest(file) {
  const hash = createHash('sha256');
  for await (const bytes of fs.createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
}

async function verifyCapacity({ main, invoke, state, wait, pass, restart, dataDir, getPid }) {
  const pathToLibrary = path.join(dataDir, 'edgenote-v3.json');
  const limit = 256 * 1024 * 1024;
  const padding = Buffer.alloc(1024 * 1024, ' ');
  const original = await state();
  const baseline = process.env.EDGENOTE_QA_LIBRARY_CAPACITY === 'baseline';
  for (const bytes of [limit - 1, limit, limit + 1]) {
    main = await restart(() => {
      const handle = fs.openSync(pathToLibrary, 'a');
      try {
        let remaining = bytes - fs.fstatSync(handle).size;
        while (remaining) remaining -= fs.writeSync(handle, padding, 0, Math.min(remaining, padding.length));
      } finally {
        fs.closeSync(handle);
      }
      assert.equal(fs.statSync(pathToLibrary).size, bytes);
    });
    if (baseline && bytes > limit) {
      await assert.rejects(() => state(), /备份超过 256 MB/);
      pass(`0.4.25 拒绝合法但超过旧字节上限的主资料库（${bytes} 字节），原件保留`);
    } else {
      const reopened = await state();
      assert.deepEqual(reopened.data, original.data);
      pass(`${bytes} 字节的合法资料库能在真实 Windows 进程重开，全部纸笺与设置保持`);
    }
  }
  if (baseline) return;

  const originalIdentity = path.join(dataDir, 'large-source.json');
  fs.copyFileSync(pathToLibrary, originalIdentity, fs.constants.COPYFILE_EXCL);
  const savedSource = await digest(originalIdentity);
  const opening = invoke(main, 'preview_backup');
  await wait(() => {
    const selected = spawnSync('python', [path.join(__dirname, 'select-owned-file.py'),
      String(getPid()), '选择悬笺备份', originalIdentity], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    if (selected.status === 2) return false;
    assert.equal(selected.status, 0, selected.stderr);
    return true;
  }, '原生大库选取对话框');
  const preview = await opening;
  assert.equal(preview.itemCount, original.data.items.length);
  assert.equal(preview.fileReferenceCount, 0);
  const restored = await invoke(main, 'restore_backup', {
    path: originalIdentity, generation: preview.generation, expectedRevision: preview.revision,
  });
  assert.equal(restored.applied, true);
  assert.deepEqual(restored.snapshot.data, original.data);
  assert.equal(await digest(originalIdentity), savedSource, '源资料库不被覆盖');
  await restart();
  assert.deepEqual((await state()).data, original.data);
  pass('超过旧上限的源库可以预览恢复并再次重开，纸笺和设置完整，原件 SHA-256 不变');
}

// restart(beforeLaunch) 在隔离进程正常退出后、再次启动前布置只属于本轮的故障。
module.exports = async function verifyLibraryRecovery(context) {
  if (process.env.EDGENOTE_QA_LIBRARY_CAPACITY) return verifyCapacity(context);
  let { main } = context;
  const { invoke, state, wait, shot, pass, restart, getPage, getPid, run, dataDir } = context;
  const file = path.join(dataDir, 'edgenote-v3.json');
  const backup = file + '.bak';
  const stored = await state();
  const original = fs.readFileSync(file);
  const dismissLoadError = async bench => {
    await bench.getByRole('alertdialog', { name: '无法读取纸笺中心', exact: true })
      .getByRole('button', { name: '知道了', exact: true }).click();
  };
  const openWorkbench = async () => {
    await invoke(main, 'open_workbench', { section: 'all' });
    return getPage('workbench');
  };
  const chooseBackup = async (bench, selected) => {
    const opening = bench.getByRole('button', { name: '从备份恢复', exact: true }).click();
    await wait(() => {
      const selectedFile = spawnSync('python', [path.join(__dirname, 'select-owned-file.py'),
        String(getPid()), '选择悬笺备份', selected, '--filter-substring', '.json.bak'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      if (selectedFile.status === 2) return false;
      assert.equal(selectedFile.status, 0, selectedFile.stderr);
      return true;
    }, '原生备份选择框');
    await opening;
  };
  const expandIsland = async () => {
    const app = main.getByTestId('app');
    if (await app.getAttribute('data-mode') !== 'peek') {
      await main.getByTestId('capsule').dispatchEvent('mouseover', { relatedTarget: null });
    }
    await wait(async () => await app.getAttribute('data-mode') === 'peek', '读取失败时展开快捷面板');
  };
  main = await restart(() => fs.writeFileSync(file, '损坏的隔离测试资料'));
  await expandIsland();
  const islandRetry = main.getByRole('button', { name: '重新读取', exact: true });
  await islandRetry.waitFor();
  await main.locator('button.island-feed-link[aria-label="打开纸笺中心"]').waitFor();
  await shot(main, 'library-island-load-error');
  fs.writeFileSync(file, original);
  await islandRetry.click();
  await wait(async () => { try { return (await state()).data.items.length === stored.data.items.length; } catch { return false; } }, '快捷面板重读修好的资料');
  assert.deepEqual((await state()).data, stored.data);
  pass('快捷面板读取失败可重试，修好文件后无需重启即可恢复');

  const noteItem = stored.data.items.find(item => !item.archived && !item.trashed);
  assert(noteItem);
  await invoke(main, 'open_note_window', { id: noteItem.id });
  const note = await getPage('note');
  await note.locator('.note-writing').waitFor();
  await note.addInitScript(() => {
    const nativeFetch = window.fetch.bind(window);
    let fail = true;
    window.fetch = (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input.url);
      if (fail && url.hostname === 'ipc.localhost' && decodeURIComponent(url.pathname) === '/load_snapshot') {
        fail = false;
        window.__edgenoteRecoveryFaultTriggered = true;
        return Promise.resolve(new Response('隔离读取故障', {
          headers: { 'Content-Type': 'text/plain', 'Tauri-Response': 'error' },
        }));
      }
      return nativeFetch(input, init);
    };
  });
  await note.reload();
  const noteRetry = note.getByRole('button', { name: '重新读取', exact: true });
  await noteRetry.waitFor();
  assert(await note.evaluate(() => window.__edgenoteRecoveryFaultTriggered));
  await shot(note, 'library-note-load-error');
  await noteRetry.click();
  await note.locator('.note-writing').waitFor();
  assert.equal(await note.getByRole('textbox', { name: '纸笺标题', exact: true }).inputValue(), noteItem.text.split('\n')[0]);
  pass('独立纸笺读取失败可重试并回到原正文，无需改走纸笺中心');

  main = await restart(() => fs.writeFileSync(file, '损坏的隔离测试资料'));
  await expandIsland();
  await main.locator('button.island-feed-link[aria-label="打开纸笺中心"]').click();
  let bench = await wait(() => getPage('workbench'), '从快捷面板进入读取失败的纸笺中心');
  await dismissLoadError(bench);
  await bench.getByRole('button', { name: '重试', exact: true }).click();
  await wait(async () => await bench.getByRole('button', { name: '重试', exact: true }).isEnabled(), '失败后允许再试');
  assert.equal(fs.readFileSync(file, 'utf8'), '损坏的隔离测试资料');
  fs.writeFileSync(file, original);
  await bench.getByRole('button', { name: '重试', exact: true }).click();
  await wait(async () => (await state()).data.items.length === stored.data.items.length, '原进程重读修好的资料');
  await bench.locator('article[data-entry-id]').first().waitFor();
  assert.deepEqual((await state()).data, stored.data);
  await shot(bench, 'library-retry-recovered');
  pass('资料修好后点重试可在原进程找回纸笺、分类与设置，重复失败没有覆盖文件');

  main = await restart(() => {
    fs.copyFileSync(file, backup);
    fs.renameSync(file, path.join(run, 'retained-main-before-backup-test.json'));
  });
  bench = await openWorkbench();
  await dismissLoadError(bench);
  const backupBytes = fs.readFileSync(backup);
  await bench.getByRole('button', { name: '重试', exact: true }).click();
  await wait(async () => await bench.getByRole('button', { name: '重试', exact: true }).isEnabled(), '主文件缺失保护');
  assert(!fs.existsSync(file));
  assert.deepEqual(fs.readFileSync(backup), backupBytes);

  const damaged = path.join(run, 'damaged.json.bak');
  fs.writeFileSync(damaged, '损坏的备份');
  await chooseBackup(bench, damaged);
  const invalidBackup = bench.getByRole('alertdialog', { name: '无法预览备份', exact: true });
  await invalidBackup.waitFor();
  await invalidBackup.getByRole('button', { name: '知道了', exact: true }).click();
  assert(!fs.existsSync(file));
  assert.deepEqual(fs.readFileSync(backup), backupBytes);
  await chooseBackup(bench, backup);
  const preview = bench.getByRole('dialog', { name: '恢复备份', exact: true });
  await preview.waitFor();
  await shot(bench, 'library-bak-preview');
  // 隔离目录内用同名空目录阻挡恢复写入，验证失败后仍保留已选的备份。
  fs.mkdirSync(file);
  await preview.getByRole('button', { name: '确认恢复', exact: true }).click();
  const failedRestore = bench.getByRole('alertdialog', { name: '无法恢复备份', exact: true });
  await failedRestore.waitFor();
  await failedRestore.getByRole('button', { name: '知道了', exact: true }).click();
  assert(await preview.isVisible());
  assert.deepEqual(fs.readFileSync(backup), backupBytes);
  fs.renameSync(file, path.join(run, 'simulated-unwritable-main'));
  await preview.getByRole('button', { name: '确认恢复', exact: true }).click();
  await wait(async () => { try { return (await state()).generation > stored.generation; } catch { return false; } }, '自动备份恢复');
  assert.deepEqual((await state()).data, stored.data);
  main = await restart();
  bench = await openWorkbench();
  await bench.locator('article[data-entry-id]').first().waitFor();
  assert.deepEqual((await state()).data, stored.data);
  await shot(bench, 'library-bak-restored-restarted');
  pass('自动备用文件可从原生文件框预览恢复并重启，损坏备份被拒绝且原件完整');
};
