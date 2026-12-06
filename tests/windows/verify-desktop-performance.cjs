const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const petals = require('../../src/ball-effects/falling-petals.json');

function processTree(rootPid) {
  const script = `
    $all = @(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate,WorkingSetSize,KernelModeTime,UserModeTime,WriteTransferCount,WriteOperationCount)
    $known = [Collections.Generic.HashSet[uint32]]::new()
    [void]$known.Add(${rootPid})
    do {
      $old = $known.Count
      foreach ($p in $all) { if ($known.Contains($p.ParentProcessId)) { [void]$known.Add($p.ProcessId) } }
    } while ($known.Count -ne $old)
    $selected = @($all | Where-Object { $known.Contains($_.ProcessId) })
    $selected | ForEach-Object {
      [pscustomobject]@{
        id=$_.ProcessId; start=$_.CreationDate.ToString('o'); cpuTicks=($_.KernelModeTime + $_.UserModeTime)
        memory=$_.WorkingSetSize; written=$_.WriteTransferCount; writes=$_.WriteOperationCount
      }
    } | ConvertTo-Json -AsArray -Compress
  `;
  return JSON.parse(execFileSync('pwsh', ['-NoProfile', '-Command', script], {
    encoding: 'utf8', windowsHide: true, timeout: 15000,
  }));
}

function measure(left, right, seconds, checkpointWrites, checkpointBytes) {
  const prior = new Map(left.map(p => [p.id + ':' + p.start, p]));
  const result = { processCount: right.length, elapsedSeconds: seconds, cpuSeconds: 0, memory: 0,
    processIoBytes: 0, processIoOperations: 0, checkpointWrites, checkpointBytes };
  for (const p of right) {
    const previous = prior.get(p.id + ':' + p.start);
    result.cpuSeconds += (p.cpuTicks - (previous?.cpuTicks ?? 0)) / 1e7;
    result.memory += p.memory;
    result.processIoBytes += p.written - (previous?.written ?? 0);
    result.processIoOperations += p.writes - (previous?.writes ?? 0);
  }
  result.percentOfOneCpu = result.cpuSeconds / seconds * 100;
  return result;
}

module.exports = async ({ main, state, invoke, change, getPage, wait, pass, sleep, run, dataDir, report, count, pid }) => {
  const short = process.argv.includes('--desktop-perf-short');
  const settings = { ...(await state()).data.settings, dock: 'float', floatingIslandSize: 96, reducedMotion: false, islandMotion: 'soft' };
  assert.equal((await state()).data.items.length, count);
  await change(main, { type: 'setSettings', settings: { ...settings, reducedMotion: true } });
  await wait(() => main.getByTestId('floating-island-ball').isVisible(), '性能验收悬笺球');
  const archive = path.join(run, 'performance.json');
  const results = { count, mode: short ? 'short' : 'full', samples: {}, latencyMs: [] };
  report.performance = results;
  const publish = () => fs.writeFileSync(archive, JSON.stringify(results, null, 2));
  const library = path.join(dataDir, 'edgenote-v3.json');
  const sidecar = path.join(dataDir, 'edgenote-focus-checkpoint.json');
  const fileStamp = file => {
    try { return fs.statSync(file); } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  };
  const sample = async (name, seconds) => {
    await sleep(1000);
    const first = processTree(pid);
    assert(first.some(p => p.id === pid) && first.length >= 2, '统计程序及 WebView2 子进程');
    const started = performance.now();
    let prior = fs.statSync(library).mtimeMs, writes = 0, bytes = 0;
    let sidecarPrior = fileStamp(sidecar)?.mtimeMs, sidecarWrites = 0, sidecarBytes = 0;
    do {
      await sleep(1000);
      const current = fs.statSync(library);
      if (current.mtimeMs !== prior) {
        writes++;
        bytes += current.size;
        prior = current.mtimeMs;
      }
      const checkpoint = fileStamp(sidecar);
      if (checkpoint && checkpoint.mtimeMs !== sidecarPrior) {
        sidecarWrites++;
        sidecarBytes += checkpoint.size;
        sidecarPrior = checkpoint.mtimeMs;
      }
    } while (performance.now() - started < seconds * 1000);
    const latest = processTree(pid);
    results.samples[name] = { ...measure(first, latest, (performance.now() - started) / 1000, writes, bytes),
      sidecarWrites, sidecarBytes };
    publish();
    pass(`${count} 条纸笺：完成 ${name} 进程树采样`);
  };
  await sample('静置', short ? 15 : 60);
  await invoke(main, 'open_workbench', { section: 'settings' });
  const bench = await getPage('workbench');
  await change(bench, { type: 'applyBallDesign', design: petals });
  await change(main, { type: 'setSettings', settings: { ...(await state()).data.settings, reducedMotion: false } });
  await invoke(bench, 'close_aux_window');
  await main.mouse.move(-8, -8);
  const svg = main.locator('.ball-design-visual svg');
  await wait(() => svg.evaluate(node => node.getAnimations({ subtree: true }).some(animation => animation.playState === 'running')), '桌面花瓣正在播放');
  await sample('动态球', short ? 15 : 60);

  await invoke(main, 'focus_control', { action: 'start', entryId: 'perf-0', durationSeconds: 1500, generation: (await state()).generation });
  await wait(async () => (await state()).focus?.status === 'running', '专注开始');
  await sample('动态球及专注', short ? 26 : 1500);
  const active = await state();
  if (active.focus?.status === 'running') {
    const ended = await invoke(main, 'focus_control', { action: 'end', generation: active.generation });
    assert.equal(ended.error, null);
  }
  const ball = main.getByTestId('floating-island-ball');
  await ball.press('Enter');
  await wait(async () => await main.getByTestId('app').getAttribute('data-mode') === 'peek', '打开含大量纸笺的面板');
  if (count > 100) {
    const pending = main.locator('[data-feed-group="pending"]');
    assert.equal(await pending.locator('.island-event').count(), 100, '先绘制首批纸笺');
    await pending.getByRole('button', { name: /显示更多/ }).press('Enter');
    await wait(async () => await pending.locator('.island-event').count() === 200, '加载第二批纸笺');
    await main.getByRole('button', { name: '查找纸笺', exact: true }).press('Enter');
    await main.getByRole('textbox', { name: '查找纸笺', exact: true }).fill('待跟进事项');
    const readers = pending.locator('[data-island-reader-target]');
    await wait(async () => await readers.count() === 100, '查找结果从首批开始');
    await readers.last().press('ArrowDown');
    const more = pending.getByRole('button', { name: /显示更多/ });
    assert(await more.evaluate(node => node === document.activeElement), '批末方向键聚焦更多结果');
    await more.press('Enter');
    await wait(() => readers.nth(100).evaluate(node => node === document.activeElement), '键盘加载后定位下一张');
    await main.getByRole('button', { name: '结束查找', exact: true }).press('Enter');
  }
  await main.getByRole('button', { name: '快记', exact: true }).click();
  const field = main.getByRole('textbox', { name: '快记内容' });
  await field.evaluate(node => {
    window.qaInputLag = [];
    node.addEventListener('keydown', event => {
      const started = event.timeStamp;
      if (event.key === 'x') requestAnimationFrame(() => requestAnimationFrame(() => {
        window.qaInputLag.push(performance.now() - started);
      }));
    });
  });
  for (let i = 0; i < 24; i++) {
    await field.press('x');
    await wait(() => main.evaluate(n => window.qaInputLag.length >= n, i + 1), '纸笺输入完成一帧');
  }
  results.latencyMs = await main.evaluate(() => window.qaInputLag);
  const sorted = results.latencyMs.slice().sort((a, b) => a - b);
  results.inputP95Ms = sorted[Math.ceil(sorted.length * .95) - 1];
  publish();
  assert.equal(results.samples['静置'].checkpointWrites, 0, '静置期间主资料库文件零落盘写入');
  assert.ok(results.samples['静置'].percentOfOneCpu < 15, `静置 CPU 占用应低于预算（实测 ${results.samples['静置'].percentOfOneCpu.toFixed(2)}%）`);
  assert.ok(results.inputP95Ms < 120, `快记输入 P95 延迟应低于 120ms（实测 ${results.inputP95Ms.toFixed(1)}ms）`);
  pass(`${count} 条纸笺：输入到下一帧的 P95 为 ${results.inputP95Ms.toFixed(1)} ms（静置零写盘、预算达标）`);
};
