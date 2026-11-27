const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// restart(beforeLaunch) 在隔离进程正常退出后、再次启动前布置只属于本轮的故障。
module.exports = async function verifyLibraryRecovery({ main, invoke, state, wait, shot, pass, restart,
  getPage, getPid, run, dataDir }) {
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
  main = await restart(() => fs.writeFileSync(file, '损坏的隔离测试资料'));
  let bench = await openWorkbench();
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
