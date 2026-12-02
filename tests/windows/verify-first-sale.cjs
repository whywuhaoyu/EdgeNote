const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

module.exports = async ({ main, state, invoke, change, getPage, wait, shot, pass, restart, dataDir, getPid, run }) => {
  const fixtures = process.env.EDGENOTE_SALES_QA_LICENSES;
  assert.ok(fixtures, '请设置测试许可目录');
  const ticket = tier => path.join(fixtures, tier + '.edgenote-license');
  const status = page => invoke(page, 'sales_entitlement');
  const settings = async () => {
    await invoke(main, 'open_workbench', { section: 'settings' });
    const bench = await getPage('workbench');
    await bench.getByRole('tab', { name: '数据与备份' }).click();
    await bench.getByRole('heading', { name: '购买与授权' }).waitFor();
    return bench;
  };
  const readTestDocument = tier => fs.readFileSync(ticket(tier), 'utf8');
  const orderFile = bench => bench.locator('input[accept^=".edgenote-license"]');
  const create = id => ({ type: 'saveEntry', id, expectedRevision: null, kind: 'note',
    text: '付费用户离线验收\n纸笺内容始终归用户。', categoryId: null, schedule: null });
  assert.equal((await status(main)).access, 'unlicensed');
  const bench = await settings();
  await assert.rejects(() => change(bench, create('needs-license')), /许可/);
  const forged = JSON.parse(readTestDocument('trial'));
  forged.payload = Buffer.from(Buffer.from(forged.payload, 'base64').toString().replace('"trial"', '"suite"')).toString('base64');
  await assert.rejects(() => invoke(bench, 'import_sales_license', { document: JSON.stringify(forged) }), /无法验证/);
  await orderFile(bench).setInputFiles(ticket('trial'));
  const trial = await wait(async () => { const value = await status(bench); return value.access === 'trial' && value; }, '试用签名与授权状态');
  assert.equal(trial.expiresAt - trial.startsAt, 14 * 24 * 60 * 60);
  await change(bench, create('trial-owned-content'));
  const pack = bench.getByRole('region', { name: '桌面效率套装' });
  await pack.getByRole('button', { name: '查看套装' }).click();
  await pack.getByRole('button', { name: '保存到我的球面' }).click();
  await wait(() => pack.getByText('已保存，保留你的版本').isVisible(), '试用可保存一个样例');
  await shot(bench, 'sales-trial-and-sample');
  pass('真实许可文件通过 Windows 签名验证，伪造权益拒绝，邀请试用可编辑且可选装球面样例');

  main = await restart(() => fs.copyFileSync(ticket('expired'), path.join(dataDir, 'edgenote-license.json')));
  const expiredBench = await settings();
  assert.equal((await status(main)).access, 'expired');
  assert.ok((await state()).data.items.some(item => item.id === 'trial-owned-content'));
  await assert.rejects(() => change(expiredBench, create('after-expiry')), /试用已到期/);
  await expiredBench.getByRole('button', { name: '关闭提醒弹窗' }).click();
  await wait(async () => (await status(main)).remindersMuted, '到期后仍可关闭现有弹窗');
  await shot(expiredBench, 'sales-expired-retains-data');
  await orderFile(expiredBench).setInputFiles(ticket('personal'));
  await wait(async () => (await status(main)).access === 'personal', '同库解锁买断');
  await change(expiredBench, create('after-purchase'));
  const missing = path.join(run, '旧电脑', '交接资料.txt');
  const replacement = path.join(run, '新电脑交接资料.txt');
  fs.writeFileSync(replacement, '换机模拟资料');
  await change(expiredBench, { ...create('relocated-file'), references: [{ kind: 'file', target: missing }] });
  await expiredBench.getByRole('button', { name: '检查失效引用' }).click();
  await expiredBench.getByText('发现 1 条失效引用').waitFor();
  const pressed = expiredBench.getByRole('button', { name: '重新选择文件…' }).click();
  pressed.catch(() => {});
  await wait(() => {
    const result = spawnSync('python', [
      path.join(__dirname, 'select-owned-file.py'), String(getPid()), '选择要引用的文件', replacement,
    ], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    if (result.status === 2) return false;
    assert.equal(result.status, 0, result.error?.message || result.stderr);
    return true;
  }, '在真实文件对话框选择新路径');
  await pressed;
  await wait(async () => (await state()).data.items.find(item => item.id === 'relocated-file')?.references[0]?.target === replacement,
    '原纸笺保留，外部引用切到新路径');
  assert.equal((await state()).data.items.find(item => item.id === 'relocated-file').text, create('relocated-file').text);
  pass('恢复后的失效路径可定位到纸笺，经 Windows 原生文件选择重绑，正文保持');
  assert.ok((await state()).data.items.some(item => item.id === 'trial-owned-content'));
  await orderFile(expiredBench).setInputFiles(ticket('suite'));
  await wait(async () => (await status(main)).access === 'suite', '补差应用套装');
  const suitePack = expiredBench.getByRole('region', { name: '桌面效率套装' });
  if (await suitePack.getByRole('button', { name: '查看套装' }).isVisible()) {
    await suitePack.getByRole('button', { name: '查看套装' }).click();
  }
  await suitePack.locator('input[type=file]').setInputFiles(path.resolve('sales/桌面效率套装.edgenote-pack.json'));
  await wait(() => suitePack.getByText('已保存，保留你的版本').isVisible(), '重复套装保留已装的球面');
  await shot(expiredBench, 'sales-suite-applied');
  assert.equal((await status(main)).expiresAt, null);
  await assert.rejects(() => invoke(expiredBench, 'import_sales_license', { document: readTestDocument('personal') }), /更高/);
  main = await restart();
  assert.equal((await status(main)).access, 'suite');
  assert.ok((await state()).data.items.some(item => item.id === 'after-purchase'));
  pass('到期保留纸笺和停止提醒入口，原库买断补差成功，重启续用且拒绝降档覆盖');
};
