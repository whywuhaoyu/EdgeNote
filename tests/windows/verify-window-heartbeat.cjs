const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');

module.exports = async function verifyWindowHeartbeat({ main, bench, state, change, wait, invoke, pass, probe, windowFor, getPid, report, sleep, run }) {
  assert.match(process.env.EDGENOTE_QA_DESKTOP, /^EdgeNoteQA\d+$/);
  report.scope = 'windows-window-heartbeat';
  const pid = getPid();
  const mainHwnd = windowFor('悬笺 EdgeNote').hwnd;
  const benchHwnd = windowFor('悬笺 · 纸笺中心').hwnd;
  const monitor = spawn('python', ['-X', 'utf8', path.join(__dirname, 'window-heartbeat.py'), String(pid), String(mainHwnd), String(benchHwnd)],
    { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], timeout: 65000 });
  let monitorError = '';
  monitor.stderr.on('data', chunk => { monitorError += chunk.toString(); });
  const closed = once(monitor, 'close');
  const file = path.join(run, 'native-heartbeat.jsonl');
  const readRows = () => fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
  const stages = report.heartbeatStages = [];
  const stage = name => { stages.push({ name, epochMs: Date.now() }); };
  const ipc = report.workbenchReads = [];
  const checkApp = async name => {
    const jsStart = performance.now();
    assert.equal(await bench.evaluate(() => document.visibilityState), 'visible');
    const ipcStart = performance.now();
    const snapshot = await invoke(bench, 'load_snapshot');
    assert.ok(snapshot.generation > 0);
    ipc.push({ name, jsMs: Math.round(ipcStart - jsStart), ipcMs: Math.round(performance.now() - ipcStart) });
  };
  let rejectTimer;
  const interactions = async () => {
    stage('启动');
    await wait(() => fs.existsSync(file) && fs.statSync(file).size > 0, '独立原生心跳启动');
    await checkApp('初始');
    const settings = (await state()).data.settings;
    await change(bench, { type: 'setSettings', settings: { ...settings, dock: 'float', floatingIslandSize: 96,
      floatingIslandCrossMonitor: true, floatingIslandDisplay: 'smart', floatingBallEmptyMode: 'next' } });
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const date = [tomorrow.getFullYear(), tomorrow.getMonth() + 1, tomorrow.getDate()].map(n => String(n).padStart(2, '0')).join('-');
    await change(bench, { type: 'saveEntry', id: 'heartbeat-reminder', expectedRevision: null, kind: 'task',
      text: '每周四完成周报发给团队', categoryId: (await state()).data.defaultCategories.task, schedule: { date, time: '11:00', repeat: 'none', remind: false } });
    const ball = main.getByTestId('floating-island-ball');
    await ball.locator('.island-ball-upcoming').waitFor();
    stage('悬停和拖动');
    // Normal WebView pointer events let the app open and close its own native title tip.
    const direction = [-1, 1, -1, 1, -1, 1];
    for (const [index, sign] of direction.entries()) {
      await main.mouse.move(-8, -8);
      await ball.hover();
      await wait(() => probe('ball-title-tip', pid).length > 0, '真实悬停标题');
      const start = await ball.evaluate(el => {
        const r = el.getBoundingClientRect();
        return { x: screenX + r.x + r.width / 2, y: screenY + r.y + r.height / 2 };
      });
      await main.mouse.down();
      try {
        for (let step = 1; step <= 8; step++) {
          const origin = await main.evaluate(() => ({ x: screenX, y: screenY }));
          await main.mouse.move(start.x + sign * step * 7 - origin.x, start.y + sign * step * 4 - origin.y);
          await sleep(18);
        }
      } finally { await main.mouse.up(); }
      await wait(async () => !await ball.evaluate(el => el.hasAttribute('data-interacting')), '松开后结束移动');
      await checkApp('第' + (index + 1) + '次松手');
    }
    stage('原生鼠标消息');
    const moved = probe('drag-reminder', mainHwnd, pid);
    assert.ok(new Set(moved.map(pair => pair.join(','))).size >= 5);
    await checkApp('原生鼠标移动后');
    stage('单击与工作台切换');
    await ball.click();
    await wait(async () => await main.getByTestId('app').getAttribute('data-mode') === 'peek', '单击展开');
    await bench.getByRole('tab', { name: '外观', exact: true }).click();
    await checkApp('单击展开后');
    pass('隔离窗口完成六次真实悬停起拖及松手、Win32 鼠标拖动、面板单击展开与工作台交互');
    await sleep(170);
  };
  try {
    await Promise.race([interactions(), new Promise((_, reject) => {
      rejectTimer = setTimeout(() => reject(Error('窗口交互超过 45 秒，请查看独立心跳与阶段报告')), 45000);
    })]);
  } finally {
    clearTimeout(rejectTimer);
    fs.writeFileSync(path.join(run, 'end-heartbeat'), '');
    const [code] = await closed;
    assert.equal(code, 0, '原生心跳运行失败 ' + monitorError);
    const rows = readRows();
    report.isolatedPhysicalCursor = rows[0]?.physicalCursor;
    report.nativeHeartbeat = Object.fromEntries(['main', 'workbench'].map(name => {
      const samples = rows.map(row => row[name]);
      return [name, { samples: samples.length, timedOut: samples.filter(s => !s.ok).length,
        osHung: samples.filter(s => s.hung).length, maxMs: Math.max(...samples.map(s => s.ms)) }];
    }));
  }
  for (const summary of Object.values(report.nativeHeartbeat)) {
    assert.ok(summary.samples > 10);
    assert.equal(summary.timedOut, 0);
    assert.equal(summary.osHung, 0);
  }
  pass('主球与工作台均持续回复独立 WM_NULL 心跳，窗口始终可处理消息，JS 与原生命令分别回包');
};
