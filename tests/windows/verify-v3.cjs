const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { createQaStorage, nativeBuildRoot } = require('./qa-storage.cjs');
const { chromium } = require(process.env.EDGENOTE_PLAYWRIGHT || 'playwright');
const run = process.env.EDGENOTE_QA_DIR;
if (!run || !process.env.EDGENOTE_QA_DESKTOP) throw Error('请通过 isolated-v3.py 运行');
const islandAppearance = process.argv.includes('--island-appearance');
const surfaceMaterial = process.argv.includes('--surface-material');
const wallpaper = process.argv.includes('--wallpaper');
const settingsChrome = process.argv.includes('--settings-chrome');
const settingsPolish = settingsChrome || process.argv.includes('--settings-polish');
const salesContent = process.argv.includes('--sales-content');
const firstRunPath = ['write', 'ball', 'skip', 'existing'].find(value => process.argv.includes('--first-run-' + value));
const perfScale = [100, 1000, 10000].find(value => process.argv.includes('--desktop-perf-' + value));
const firstSaleReminders = process.argv.includes('--first-sale-reminders');
const layoutPolish = process.argv.includes('--layout-polish');
const panelDensity = process.argv.includes('--panel-density');
const fontSize = process.argv.includes('--font-size');
const islandContent = process.argv.includes('--island-content');
const islandCategoryTags = process.argv.includes('--island-category-tags');
const ballEmptyDay = process.argv.includes('--ball-empty-day');
const islandFloat = ballEmptyDay || process.argv.includes('--island-float');
const ballTextFit = process.argv.includes('--ball-text-fit');
const overlayFrames = process.argv.includes('--ball-overlay-frames');
const ballEffectFrames = overlayFrames || process.argv.includes('--ball-effect-frames') || process.argv.includes('--ball-full-cycle') ||
  process.argv.includes('--ball-deadline-frames');
const ballPlayback = process.argv.includes('--ball-playback');
const ballDrag = process.argv.includes('--ball-drag');
const windowHeartbeat = process.argv.includes('--window-heartbeat');
const shellPlayback = process.argv.includes('--ball-shell-playback');
const shellFiles = process.argv.includes('--ball-shell-plugins');
const ballTuning = process.argv.includes('--ball-tuning');
const ballMix = process.argv.includes('--ball-mix') || shellPlayback || shellFiles || ballTuning;
const desktopEntry = ballTextFit || ballEffectFrames || ballMix || ballPlayback || ballDrag || windowHeartbeat || process.argv.includes('--desktop-entry');
const realCaptureInput = process.argv.includes('--daily-capture-input');
const dailyCapture = realCaptureInput || process.argv.includes('--daily-capture');
if (realCaptureInput) {
  assert.equal(process.env.EDGENOTE_QA_DESKTOP, 'Default');
  const actualRun = fs.realpathSync(run);
  assert.equal(path.dirname(actualRun), fs.realpathSync(path.resolve(__dirname, '../../work')));
  assert.match(path.basename(actualRun), /^paid-v3-real-entry-[a-z0-9_-]+$/i);
}
const dailyCalendar = process.argv.includes('--daily-calendar');
const dailyWorkbench = process.argv.includes('--daily-workbench');
const dailyFlow = dailyCapture || dailyCalendar || dailyWorkbench;
const islandTiming = process.argv.includes('--island-timing');
const quickCapture = process.argv.includes('--quick-capture');
const caretMotion = process.argv.includes('--caret-motion');
const libraryRecovery = process.argv.includes('--library-recovery');
const rescheduledReminder = process.argv.includes('--rescheduled-reminder');
const libraryHistory = process.argv.includes('--library-history') || libraryRecovery || rescheduledReminder || settingsPolish || layoutPolish || salesContent;
const workbenchEdit = process.argv.includes('--workbench-edit');
const paperColors = process.argv.includes('--paper-colors');
const paperReading = process.argv.includes('--paper-reading') || paperColors;
const templates = process.argv.includes('--templates');
const quickFind = process.argv.includes('--quick-find');
const popupTheme = process.argv.includes('--popup-theme');
const savedViews = process.argv.includes('--saved-views');
const weeklyReview = process.argv.includes('--weekly-review');
const canvasCalendar = process.argv.includes('--canvas-calendar');
const rules = process.argv.includes('--rules');
const visual = process.argv.includes('--visual');
const typography = visual && process.argv.includes('--island-typography');
const pageStitch = typography && process.argv.includes('--page-stitch');
const candidateVersion = require('../../package.json').version;
const releaseFolder = visual ? `EdgeNote-Windows-${candidateVersion}-视觉复验` : `EdgeNote-Windows-${candidateVersion}`;
if (panelDensity && (!process.env.EDGENOTE_QA_EXE || !/^EdgeNoteQA\d+$/.test(process.env.EDGENOTE_QA_DESKTOP))) throw Error('面板验收须指定当前候选并使用后台隔离桌面');
if ((firstRunPath || perfScale || firstSaleReminders) && (!process.env.EDGENOTE_QA_EXE || !/^EdgeNoteQA\d+$/.test(process.env.EDGENOTE_QA_DESKTOP)))
  throw Error('首售验收须指定候选程序并使用后台隔离桌面');
if ((popupTheme || dailyFlow || desktopEntry || wallpaper || islandAppearance || surfaceMaterial || fontSize || islandContent || islandCategoryTags || islandFloat || islandTiming || quickCapture || quickFind || savedViews || weeklyReview || caretMotion || libraryHistory || workbenchEdit || paperReading || canvasCalendar || rules) && !process.env.EDGENOTE_QA_EXE) throw Error('定向验收请用 EDGENOTE_QA_EXE 指定本次构建');
if (islandContent && !process.env.EDGENOTE_QA_DESKTOP) throw Error('纸笺岛内容验收须由 isolated-v3.py 启动');
const exe = path.resolve(process.env.EDGENOTE_QA_EXE || path.join(nativeBuildRoot, releaseFolder, 'EdgeNote.exe'));
if (!fs.existsSync(exe)) throw Error('找不到验收候选程序，请先构建或通过 EDGENOTE_QA_EXE 指定：' + exe);
const port = 19000 + process.pid % 10000;
const endpoint = 'http://127.0.0.1:' + port;
const dataDir = path.join(run, 'data');
const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const report = { exe, sha256: digest(exe), ...(desktopEntry ? {scope:'windows-desktop-entry'} : fontSize ? {scope:'windows-font-size'} : surfaceMaterial ? {scope:'windows-surface-material'} : rules ? {scope:'windows-schedule-rules'} : workbenchEdit ? {scope:'windows-workbench-edit'} : canvasCalendar ? {scope:'windows-canvas-calendar'} : libraryHistory ? {scope:'windows-library-history'} : caretMotion ? {scope:'windows-caret-motion'} : quickCapture ? {scope:'windows-quick-capture'} : islandFloat ? {scope:'windows-island-float'} : islandTiming ? {scope:'windows-island-timing'} : islandCategoryTags ? {scope:'windows-island-category-tags'} : islandContent ? {scope:'windows-island-content'} : islandAppearance ? {scope:'windows-island-appearance'} : visual ? {scope:'windows-stitch-visual'} : {}), checks: [], captures: [], errors: [] };
let main, child, browser, qaStorage;
const hasExited = proc => proc.exitCode !== null || proc.signalCode !== null;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const log = value => fs.appendFileSync(path.join(run, 'progress.log'), new Date().toISOString() + ' ' + value + '\n');
const pass = check => { report.checks.push(check); log(check); };
async function wait(fn, label, limit = 18000) {
  const until = Date.now() + limit;
  do { const value = await fn(); if (value) return value; await sleep(180); } while (Date.now() < until);
  throw Error('等待超时 ' + label);
}
const day = n => { const d = new Date(); d.setDate(d.getDate() + (n || 0)); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-'); };
const invoke = (page, command, args = {}) => page.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), { command,args });
const state = () => invoke(main, 'load_snapshot');
async function change(page, operation, generation) {
  const result = await invoke(page,'apply_operation',{generation: generation ?? (await state()).generation, operation});
  assert(result.applied && !result.error && !result.snapshot.saveError, result.error || result.snapshot.saveError);
  return result.snapshot;
}
const probe = (...args) => {
  const result = spawnSync('python', [path.join(__dirname,'desktop_probe.py'), ...args.map(String)], { encoding:'utf8', windowsHide:true });
  if (result.status !== 0) throw Error(result.stderr);
  return result.stdout.trim() ? JSON.parse(result.stdout.trim()) : null;
};
const windowFor = title => probe('query', child.pid).windows.find(w => w.title === title);
const getPage = view => wait(() => browser.contexts()[0].pages().find(p => new URL(p.url()).searchParams.get('view') === view),view);
async function shot(page, name, animations = 'disabled') {
  const view = new URL(page.url()).searchParams.get('view');
  const title = {workbench:'悬笺 · 纸笺中心',calendar:'悬笺 · 月历',note:'悬笺 · 正文编辑',reminders:'悬笺 · 提醒','quick-find':'悬笺 · 全局快速定位'}[view] || '悬笺 EdgeNote';
  let native = windowFor(title);
  if (dailyFlow || desktopEntry || wallpaper || fontSize || surfaceMaterial || islandFloat || islandTiming || islandContent || islandCategoryTags || quickCapture || quickFind || savedViews || weeklyReview || libraryHistory || workbenchEdit || paperReading || canvasCalendar || (pageStitch && view)) await page.evaluate(() => document.fonts.ready.then(() => null));
  if (typography && !view) {
    const expectedHeight = {
      '06-compact':42, '06-expanded':510, '06-expanded-active':510, '06-capture':320, '06-capture-schedule':320,
      '06-capture-date-focus':320,
    }[name];
    if (name === '06-compact') await page.mouse.move(-8,-8);
    await page.evaluate(() => document.fonts.ready.then(() => null));
    native = await wait(async () => {
      const frame = windowFor(title);
      const size = await page.evaluate(() => [Math.round(innerWidth * devicePixelRatio), Math.round(innerHeight * devicePixelRatio)]);
      if (!frame || frame.width !== size[0] || frame.height !== size[1]) return null;
      return expectedHeight && frame.height !== Math.round(expectedHeight * frame.dpi / 96) ? null : frame;
    }, name + ' 原生窗口与 WebView 尺寸同步');
  } else if (pageStitch && view === 'note') {
    native = await wait(async () => {
      const frame = windowFor(title);
      const size = await page.evaluate(() => [Math.round(innerWidth * devicePixelRatio), Math.round(innerHeight * devicePixelRatio)]);
      return frame && frame.width === size[0] && frame.height === size[1] ? frame : null;
    }, name + ' 独立便签 HWND 与 WebView 尺寸同步');
  }
  if (!quickFind) await page.screenshot({ path:path.join(run, name + '.png'), timeout:10000, animations });
  if (dailyFlow || desktopEntry || wallpaper || visual || fontSize || surfaceMaterial || islandAppearance || islandContent || islandCategoryTags || islandFloat || islandTiming || quickCapture || quickFind || savedViews || weeklyReview || caretMotion || libraryHistory || workbenchEdit || paperReading || canvasCalendar || rules) assert.ok(native, '缺少可捕获的真实 Windows 窗口：' + name);
  if (native) {
    const nativePath = path.join(run,name+'-hwnd.png');
    const capture = () => {
      const result = spawnSync('python',[path.join(__dirname,'print-owned.py'),String(native.hwnd),String(child.pid),nativePath],{encoding:'utf8',windowsHide:true});
      if (result.status !== 0) throw Error(result.stderr);
    };
    if (quickFind && name === 'quick-find-01-entry') {
      await wait(() => {
        capture();
        // 初次同步的原生画面可能只有单色底，等待首帧实际文字输出后才记入证据。
        return fs.statSync(nativePath).size > 4096;
      }, '定位窗首帧实拍已有内容', 5000);
    } else capture();
  }
  let islandStyle;
  if (typography && !view && native) {
    const region = probe('region', native.hwnd);
    assert.deepEqual(region.edges, [true,true,true,true], name + ' 四条直边必须全部命中');
    islandStyle = await page.evaluate(() => {
      const style = selector => {
        const element = document.querySelector(selector);
        if (!element) return null;
        const {fontFamily, fontSize, fontWeight, lineHeight, color, backgroundColor, borderWidth, width, height, borderRadius} = getComputedStyle(element);
        return {fontFamily, fontSize, fontWeight, lineHeight, color, backgroundColor, borderWidth, width, height, borderRadius};
      };
      return {
        fonts:[...document.fonts].filter(font => font.status === 'loaded').map(font => font.family.replaceAll('"','')),
        surface:style('.island.compact .island-compact-surface, .island:not(.compact)'),
        title:style('.island-capsule .island-capsule-text, .island-current-title'),
        timer:style('.island-focus, .island-capsule-meta, .island-deadline-countdown, .island-capsule-deadline'),
        task:style('.island-event button'), checkbox:style('.island-event input'),
        action:style('.island-detail .primary-button, .island-compact-done'),
        input:style('.island-capture'),
      };
    });
    assert.equal(islandStyle.surface.borderWidth, '0px');
    if (name === '06-compact') {
      assert.equal(islandStyle.title.fontSize, '14px');
      assert.equal(islandStyle.title.fontWeight, '600');
      assert.equal(islandStyle.timer.fontSize, '11px');
      assert.equal(islandStyle.action.backgroundColor, 'rgb(239, 236, 224)');
    }
    if (name === '06-expanded-active') {
      // “纸笺岛-动态分类与完成”将原来的大标题与 26px 倒计时压成一行专注信息。
      assert.equal(islandStyle.title.fontSize, '14px');
      assert.equal(islandStyle.title.fontWeight, '600');
      assert.equal(islandStyle.timer.fontSize, '18px');
      assert.equal(islandStyle.task.fontSize, '13px');
      assert.equal(islandStyle.checkbox.width, '12px');
      assert.equal(islandStyle.action.fontSize, '12px');
      assert.equal(islandStyle.action.borderRadius, '4px');
      for (const family of ['Work Sans','JetBrains Mono']) assert.ok(islandStyle.fonts.includes(family), '未加载离线字体 '+family);
    }
    if (name === '06-capture') assert.equal(islandStyle.input.fontSize, '14px');
    islandStyle.region=region;
  }
  const stitchSelectors = {
    '08-workbench': ['.workbench-heading h1', '.entry-open strong', '.entry-summary', '.workbench-create', '.workbench-tabs button', '.entry-desktop'],
    '08-workbench-editor': ['.workbench-editor h2', '.workbench-editor input', '.workbench-editor .primary-button'],
    '07-canvas': ['.canvas-stage', '.canvas-title strong', '.canvas-code pre', '.canvas-tools button'],
    '09-note': ['.note-heading-title', '.note-text', '.note-footer', '.note-titlebar button'],
    '09-note-focused': ['.note-text', '.note-footer .primary-button'],
    '09-note-folded': ['.note-edge-title', '.note-edge-slip', '.note-edge-open > .glyph'],
    '10-calendar': ['.calendar-navigation h1', '.day-number', '.agenda-date h2', '.agenda-item-title', '.agenda-time', '.agenda-quick-input', '.agenda-complete', '.calendar-legend'],
    '10-calendar-ganzhi': ['.day-number'],
    '12-settings': ['.workbench-brand', '.island-settings-return', '.settings-dock legend', '.settings-row', '.settings-dock-option',
      '.settings-row input[role=switch]', '.settings-row select'],
    '12-settings-data': ['.settings-section button'],
  };
  const pageStyle = pageStitch && stitchSelectors[name] ? await page.evaluate(selectors => {
    const samples = {};
    for (const selector of selectors) {
      const element = document.querySelector(selector);
      if (!element) continue;
      const {fontFamily,fontSize,fontWeight,lineHeight,color,backgroundColor,borderWidth,borderColor,borderRadius,width,height} = getComputedStyle(element);
      samples[selector] = {fontFamily,fontSize,fontWeight,lineHeight,color,backgroundColor,borderWidth,borderColor,borderRadius,width,height};
    }
    return {samples, fonts:[...document.fonts].filter(face => face.status === 'loaded').map(face => face.family.replaceAll('"',''))};
  }, stitchSelectors[name]) : null;
  if (pageStyle) {
    const expected = {
      '08-workbench': {
        '.workbench-heading h1':{fontSize:'18px',fontWeight:'600'},
        '.entry-open strong':{fontSize:'14px',fontWeight:'600'},
        '.entry-summary':{fontSize:'13px',color:'rgb(102, 100, 88)'},
        '.workbench-create':{fontSize:'12px',height:'28px',borderRadius:'4px'},
        '.entry-desktop':{fontSize:'12px',height:'28px',borderWidth:'1px'},
      },
      '07-canvas': {'.canvas-title strong':{fontSize:'18px',fontWeight:'600'},'.canvas-code pre':{fontSize:'12px'}},
      '09-note': {'.note-heading-title':{fontSize:'17.5px',fontWeight:'650'},'.note-text':{fontSize:'14px'}},
      '10-calendar': {'.calendar-navigation h1':{fontSize:'20px',fontWeight:'700'},'.agenda-item-title':{fontSize:'14px'}},
      '12-settings': {
        '.workbench-brand':{fontSize:'16px'},
        '.island-settings-return':{fontSize:'14px'},
        '.settings-dock legend':{fontSize:'16px',fontWeight:'600'},
        '.settings-row input[role=switch]':{width:'36px',height:'20px'},
      },
    }[name] ?? {};
    for (const [selector, properties] of Object.entries(expected)) {
      for (const [property, value] of Object.entries(properties)) {
        assert.equal(pageStyle.samples[selector]?.[property], value, name+' '+selector+' '+property);
      }
    }
  }
  report.captures.push({name, native, ...(islandStyle ? {islandStyle} : {}), ...(pageStyle ? {pageStyle} : {}), ...(quickFind ? {windowFile:name+'-hwnd.png'} : dailyFlow || desktopEntry || visual || fontSize || surfaceMaterial || islandAppearance || islandContent || islandCategoryTags || islandFloat || islandTiming || quickCapture || savedViews || weeklyReview || libraryHistory || workbenchEdit || paperReading || canvasCalendar ? { windowFile:name+'-hwnd.png', clientFile:name+'.png' } : {}), ...(view ? {} : {material:await page.getByTestId('app').getAttribute('data-material'),reason:await page.getByTestId('app').getAttribute('data-material-reason')})});
}
function seed() {
  fs.mkdirSync(dataDir);
  if (salesContent) return;
  if (firstRunPath && firstRunPath !== 'existing') return;
  const stamp = new Date().toISOString();
  const item = (id,text,kind,schedule=null,extra={}) => ({id,text,kind,schedule,createdAt:stamp,updatedAt:stamp,archived:false,done:false,categoryId:'work',completedDates:[],...extra});
  const rule = (n,time,repeat='none',remind=false) => ({date:day(n),time,repeat,remind});
  if (panelDensity) {
    const file = path.join(dataDir, 'edgenote-v3.json');
    fs.writeFileSync(file, JSON.stringify(require('./verify-panel-density.cjs').seed(item, rule)));
    return digest(file);
  }
  if (weeklyReview) {
    const file = path.join(dataDir, 'edgenote-v3.json');
    fs.writeFileSync(file, JSON.stringify(require('./verify-weekly-review.cjs').seed(item, rule, day)));
    return digest(file);
  }
  const items = desktopEntry ? [] : [item('paper-a','评审纪要\n讨论交付日期与回访事项。','note',rule(2,islandAppearance ? '09:15' : null)),item('paper-b','书单\n下周的三本书。','note'),
    item('repeat-two','校对设计样张','task',rule(-1,'14:30','daily'),{overrides:{[day(-1)]:{date:day(),time:'13:00',skipped:false}}}),
    item('pending','准备周五需求评审\n核对本周里程碑。','task',rule(0,'00:00','none',!fontSize && !surfaceMaterial && !islandAppearance && !islandTiming && !quickCapture && !libraryHistory && !workbenchEdit && !canvasCalendar)),
    item('agenda-four','寄出样品','task',rule(0,'15:00'))];
  if (perfScale) {
    items.length = 0;
    for (let i = 0; i < perfScale; i++) {
      const text = '待跟进事项 ' + i + '\n' + '核对进度、负责人、沟通记录和下次约定。'.repeat(12);
      items.push(item('perf-' + i, text, 'task', rule(i % 20 + 1, '15:00', 'none', i % 3 === 0)));
    }
  } else if (firstSaleReminders) {
    items.length = 0;
  } else if (popupTheme) {
    items.splice(0, items.length, item('pending', '弹窗配色验收\n检查首帧与读取完成后的纸面。', 'note'));
  } else if (quickFind) {
    items.splice(0, items.length, ...require('./verify-v4-quick-find.cjs').fixtures(item, 1000));
  } else if (savedViews) {
    items.splice(0, items.length, ...require('./verify-saved-views.cjs').fixtures(item, rule, day));
  } else if (paperReading) {
    items.splice(0, items.length, ...require('./verify-paper-reading.cjs').fixtures(item, rule, day));
  } else if (dailyFlow || desktopEntry || islandContent || ballEmptyDay) {
    items.length = 0;
    if (ballTextFit) {
      for (let i = 0; i < 100; i++) items.push(item('ball-count-' + i, '后续事项 ' + i, 'task', rule(12, '18:00')));
    }
  } else if (islandAppearance) {
    items.push(item('appearance-reminder','仅用于验收的后续提醒','task',rule(1,'08:30','none',true)));
  } else if (!fontSize && !surfaceMaterial && !quickCapture && !libraryHistory && !workbenchEdit && !islandTiming) {
    if (visual) items.push(item('pending-secondary','整理样张交付记录\n供团队核对交付日期与印刷数量。','note',rule(0,'00:01','none',true)));
    for(let i=0;i<897;i++) items.push(item('backlog-'+i,'待排期 '+i,'task'));
  }
  const seed = {version:2,generation:1,revision:1,data:{version:1,items,
    settings:{dock:'top',monitor:null,hideFullscreen:true,...(islandAppearance ? {paperPreset:'rice',reducedMotion:true,solidIslandFallback:true} : quickFind ? {paperPreset:'rice',islandTheme:'rice'} : savedViews ? {paperPreset:'warm',islandTheme:'warm'} : islandContent || quickCapture ? {solidIslandFallback:true} : {})},draft:{text:'',kind:'task',categoryId:null},categories:islandContent ? [] : [{id:'work',name:'工作台账'}, ...(savedViews ? require('./verify-saved-views.cjs').extraCategories : [])]},
    workspace:{currentEntryId:perfScale ? 'perf-0' : dailyFlow || desktopEntry || islandContent || ballEmptyDay || firstSaleReminders ? null : quickFind ? 'find-active' : savedViews ? 'c2-single' : 'pending',nodes:{},groups:{},windows:{},viewport:{x:0,y:0,zoom:1}},
    calendarPreferences:{opacity:1,embedded:false,topmost:false,showLunar:true,weekStart:'sunday'},reminders:{receipts:[]},focus:null};
  const oldFile = path.join(dataDir,'edgenote-v2.json');
  fs.writeFileSync(oldFile,JSON.stringify(seed));
  return digest(oldFile);
}
async function islandFlow() {
  const app = main.getByTestId('app');
  await main.getByTestId('capsule').dispatchEvent('mouseover', { relatedTarget:null });
  await wait(async()=>await app.getAttribute('data-mode')==='peek','悬停展开');
  const pin = main.locator('.island-pin');
  const pinStyle = () => pin.evaluate(button => {
    const icon = getComputedStyle(button.querySelector('svg'));
    return {
      background: getComputedStyle(button).backgroundColor,
      color: icon.color,
      fill: icon.fill,
      transform: icon.transform,
    };
  });
  assert.equal(await pin.getAttribute('aria-pressed'), 'false');
  const unpinned = await pinStyle();
  assert.equal(unpinned.fill, 'none');
  assert.equal(unpinned.transform, 'none');
  await shot(main, '06-pin-default');
  await main.getByLabel('固定展开',{exact:true}).click();
  assert.equal(await pin.getAttribute('aria-pressed'), 'true');
  await wait(async () => {
    const { background, transform } = await pinStyle();
    return background !== unpinned.background && transform !== 'none' && transform !== 'matrix(1, 0, 0, 1, 0, 0)';
  }, '固定按钮的底色和图钉变化');
  const pinned = await pinStyle();
  assert.equal(pinned.fill, pinned.color, '固定时图钉实心');
  await app.dispatchEvent('mouseout',{relatedTarget:null});
  await sleep(900);
  assert.equal(await app.getAttribute('data-mode'),'peek');
  const todayRows = main.locator('.island-event[data-deadline]');
  assert.equal(await todayRows.count(),visual ? 5 : 4);
  assert.equal(await todayRows.filter({hasText:'准备周五需求评审'}).getByText('已逾期',{exact:true}).count(),1);
  await shot(main,'06-expanded');
  const boxes = main.getByRole('checkbox',{name:'完成纸笺：校对设计样张',exact:true});
  assert.equal(await boxes.count(),2);
  await boxes.first().click();
  await wait(async()=>await boxes.count()===1,'同日第二期仍可单独勾选');
  await boxes.click();
  assert.deepEqual((await state()).data.items.find(i=>i.id==='repeat-two').completedDates.sort(),[day(-1),day()].sort());
  await main.getByLabel('恢复自动收起',{exact:true}).click();
  assert.equal(await pin.getAttribute('aria-pressed'), 'false');
  await wait(async () => {
    const { fill, transform } = await pinStyle();
    return fill === unpinned.fill && transform === unpinned.transform;
  }, '解除固定后恢复空心直立图钉');
  await app.dispatchEvent('mouseout',{relatedTarget:null});
  await wait(async()=>await app.getAttribute('data-mode')==='compact','恢复自动收起');
  assert.equal(await main.locator('.island-capsule-text').textContent(), '评审纪要');
  assert.match(await main.locator('.island-capsule-deadline').textContent(), /全天$/);
  assert.equal(await main.locator('.island-capsule time, .island-capsule-meta').count(), 0, '全天首项无虚构倒计时，也不借用延期提醒或另一项的专注时间');
  assert.doesNotMatch(await main.getByTestId('capsule').getAttribute('aria-label'), /准备周五需求评审/);
  await shot(main,'06-compact');
  const native = windowFor('悬笺 EdgeNote');
  const region = probe('region',native.hwnd);
  assert(region.center && region.corners.every(value=>!value));
  const sampled=spawnSync('python',['-c',
    "from PIL import Image; import sys,json; im=Image.open(sys.argv[1]).convert('RGBA'); w,h=im.size; print(json.dumps({'size':[w,h],'webviewCornerAlpha':[im.getpixel(q)[3] for q in [(0,0),(w-1,0),(w-1,h-1),(0,h-1)]],'surfaceRGBA':im.getpixel((w//2,5))}))",
    path.join(run,'06-compact.png')],{windowsHide:true,encoding:'utf8'});
  assert.equal(sampled.status,0,sampled.stderr);
  const pixels=JSON.parse(sampled.stdout);
  assert(pixels.webviewCornerAlpha.every(v=>v===0));
  fs.writeFileSync(path.join(run,'compact-region.json'),JSON.stringify({...pixels,regionCorners:region.corners,regionEdges:region.edges,regionCenter:region.center},null,2));
  pass('897 条无日期事项未计入今天；有日期的旧便签参与排期，同日两期分别完成；固定触发实心倾斜图钉及主题色，解除后恢复自动收起');
  const capsule=main.getByTestId('capsule');
  assert.equal(await capsule.getAttribute('title'),null);
  assert.equal(await capsule.locator('[title]').count(),0);
  await capsule.click();
  await wait(async()=>await app.getAttribute('data-mode')==='peek','胶囊单击仅打开事项面板');
  assert.equal(await main.getByLabel('快记内容').count(),0);
  await invoke(main,'plugin:event|emit',{event:'request-open',payload:null});
  await wait(async()=>await app.getAttribute('data-mode')==='capture','快捷键与托盘共用的独立快记事件');
  await main.getByRole('heading', { name: '快速记录', exact: true }).waitFor();
  pass('收起胶囊无原生长提示，单击显示事项面板，独立快记入口由专门事件打开');
  await main.getByLabel('快记内容').fill('周五提交设计反馈');
  await main.getByLabel('设置快记标签').click();
  await main.getByLabel('快记标签',{exact:true}).fill('设计，回访');
  await main.getByLabel('快记标签',{exact:true}).press('Enter');
  await main.getByRole('button',{name:'快记截止',exact:true}).click();
  const quickDate=main.getByRole('textbox',{name:'快记截止日期',exact:true});
  const quickTime=main.getByRole('textbox',{name:'快记截止时间',exact:true});
  const dateTrigger=main.getByRole('button',{name:'选择快记截止日期',exact:true});
  const timeTrigger=main.getByRole('button',{name:'选择快记截止时间',exact:true});
  await dateTrigger.click();
  const datePicker=main.getByRole('dialog',{name:'选择快记截止日期',exact:true});
  await wait(async () => await datePicker.evaluate(dialog => dialog.clientHeight >= dialog.scrollHeight - 1), '日期面板完整显示在快记窗口');
  await shot(main,'06-capture-date-picker');
  await datePicker.getByRole('button',{name:day(0),exact:true}).press('ArrowRight');
  assert.equal(await datePicker.getByRole('button',{name:day(1),exact:true}).evaluate(button => button === document.activeElement),true);
  await datePicker.getByRole('button',{name:'明天',exact:true}).click();
  assert.equal(await quickDate.inputValue(),day(1));
  await timeTrigger.click();
  const timePicker=main.getByRole('dialog',{name:'选择快记截止时间',exact:true});
  await timePicker.getByRole('button',{name:'确定',exact:true}).press('Escape');
  await timePicker.waitFor({state:'hidden'});
  assert.equal(await quickTime.inputValue(),'');
  assert.equal(await timeTrigger.evaluate(button => button === document.activeElement),true);
  await timeTrigger.click();
  await timePicker.getByRole('button',{name:'45分',exact:true}).click();
  await shot(main,'06-capture-time-picker');
  await timePicker.getByRole('button',{name:'确定',exact:true}).click();
  assert.equal(await quickTime.inputValue(),'09:45');
  await quickTime.fill('25:14');
  await main.getByRole('button',{name:'存入纸笺'}).click();
  await main.getByText('请输入有效时间，格式为 HH:MM（24 小时制）。',{exact:true}).waitFor();
  await quickTime.fill('09:45');
  pass('快记日期和时间面板在原生窗口内显示并可选值，Esc 返回控件并保留草稿');
  await main.getByRole('checkbox',{name:'到时提醒',exact:true}).check();
  if (pageStitch) {
    report.quickScheduleFocus=[];
    for (const field of [quickDate, quickTime]) {
      await field.focus();
      const focus = await field.evaluate(element => {
        const {borderWidth,borderColor,outlineStyle,boxShadow}=getComputedStyle(element);
        return {type:element.closest('.schedule-field').dataset.kind,focusVisible:element.matches(':focus-visible'),borderWidth,borderColor,outlineStyle,boxShadow};
      });
      assert.equal(focus.focusVisible,true);
      assert.equal(focus.borderWidth,'1px');
      assert.equal(focus.borderColor,'rgb(118, 84, 36)');
      assert.equal(focus.outlineStyle,'none');
      assert.equal(focus.boxShadow,'none');
      report.quickScheduleFocus.push(focus);
      if (focus.type==='date') await shot(main,'06-capture-date-focus');
    }
    pass('快记日期和时间分别聚焦，仅保留一圈 1px 黄铜边线');
  }
  await shot(main,'06-capture-schedule');
  await main.getByRole('button',{name:'快记截止',exact:true}).click();
  await shot(main,'06-capture');
  await main.getByRole('button',{name:'存入纸笺'}).click();
  const entry = await wait(async()=>(await state()).data.items.find(i=>i.text==='周五提交设计反馈'),'快记保存');
  assert.deepEqual(entry.tags,['设计','回访']); assert(entry.schedule.remind);
  assert.equal(entry.schedule.time,'09:45'); assert.equal(entry.schedule.date,day(1));
  pass('从岛快记带两个标签和次日上午提醒的待办');
}

async function visualDock(bench) {
  const app = main.getByTestId('app');
  const compactWidth = Number(process.env.EDGENOTE_QA_SIDE_WIDTH || 38);
  assert.ok(Number.isInteger(compactWidth) && compactWidth > 0);
  const windowForIsland = () => windowFor('悬笺 EdgeNote');
  const collapse = async () => {
    await app.dispatchEvent('keydown',{key:'Escape',bubbles:true});
    await wait(async () => await app.getAttribute('data-mode') === 'compact', '收起快捷面板');
  };
  await collapse();
  await change(main, {type:'setFocus', action:'end'});
  const settingsTab = name => bench.getByRole('tab', {name,exact:true});
  const chooseDock = name => bench.getByRole('radio', {name,exact:true}).evaluate(input => input.click());
  await bench.getByRole('button', {name:'设置',exact:true}).click();
  await bench.locator('.workbench-settings').waitFor();
  const activeCategories = await bench.locator('.category-choice[aria-pressed=true]').count();
  assert.equal(activeCategories, 0, '打开偏好设置后分类栏无重复选中');
  assert.equal(await settingsTab('停靠').getAttribute('aria-selected'), 'true');
  report.settingsSelection = {activeCategories, settingsSelected:true};
  await shot(bench, '12-settings');
  await settingsTab('数据与备份').click();
  await bench.getByRole('button', {name:'救出当前内容',exact:true}).scrollIntoViewIfNeeded();
  await shot(bench, '12-settings-data');
  await settingsTab('停靠').click();
  const checkGeometry = async (side, expanded) => {
    const native = await wait(() => {
      const current = windowForIsland();
      if (!current) return null;
      const scale = current.dpi / 96;
      const width = Math.round((expanded ? 360 : compactWidth) * scale);
      const height = Math.round((expanded ? 510 : 112) * scale);
      if (current.width !== width || current.height !== height) return null;
      const screen = probe('monitor-work',current.hwnd);
      const isDocked = side === 'left' ? current.left === screen.left : current.left + current.width === screen.right;
      return isDocked ? current : null;
    }, side + ' 工作区原生几何');
    const region = probe('region', native.hwnd);
    assert.ok(region.center);
    assert.deepEqual(region.corners, side === 'left' ? [true,false,true,false] : [false,true,false,true]);
    (report.dockRegions ??= []).push({ side, expanded, native, region });
  };
  for (const [side, title] of [['left','屏幕左侧'],['right','屏幕右侧']]) {
    await chooseDock(title);
    await wait(async () => (await state()).data.settings.dock === side && (await app.getAttribute('class')).includes('dock-'+side), '设置停靠 ' + title);
    await checkGeometry(side,false);
    assert.equal(await main.locator('.island-edge-arrow').getAttribute('data-direction'), side === 'left' ? 'right' : 'left');
    await shot(main,'06-'+side+'-compact');
    await main.getByTestId('capsule').dispatchEvent('mouseover',{relatedTarget:null});
    await wait(async () => await app.getAttribute('data-mode') === 'peek', '贴边展开 ' + title);
    await checkGeometry(side,true);
    const direction = await main.getByLabel('收起快捷面板',{exact:true}).getAttribute('data-direction');
    assert.equal(direction, side, '展开时箭头朝贴靠侧收起');
    (report.dockFoldArrows ??= {})[side] = direction;
    await shot(main,'06-'+side+'-expanded');
    await collapse();
  }
  await chooseDock('顶部中央');
  await wait(async () => (await state()).data.settings.dock === 'top', '恢复顶部停靠');
  pass('设置的停靠选项驱动真实左/右边缘，收起和展开尺寸与原生裁剪相符');
}

async function launch(tested, env, debugEndpoint = endpoint) {
  qaStorage.checkSpace();
  if (env.EDGENOTE_QA_DESKTOP) {
    // 单实例插件找到同桌面的接收窗口时会向其转发，先在隔离桌面只读确认。
    const check = spawnSync('python', ['-c', [
      'import ctypes as c, ctypes.wintypes as w, sys',
      'user, kernel = c.windll.user32, c.windll.kernel32',
      'user.GetThreadDesktop.argtypes, user.GetThreadDesktop.restype = [w.DWORD], w.HANDLE',
      'user.GetUserObjectInformationW.argtypes = [w.HANDLE, c.c_int, c.c_void_p, w.DWORD, c.c_void_p]',
      'user.FindWindowW.argtypes, user.FindWindowW.restype = [w.LPCWSTR, w.LPCWSTR], w.HWND',
      'desktop = user.GetThreadDesktop(kernel.GetCurrentThreadId())',
      'name = c.create_unicode_buffer(256)',
      'assert user.GetUserObjectInformationW(desktop, 2, name, c.sizeof(name), None)',
      'assert name.value == sys.argv[1], f"Unexpected desktop: {name.value}"',
      'assert not user.FindWindowW(sys.argv[2] + "-sic", sys.argv[2] + "-siw"), "An EdgeNote instance is on the test desktop"',
    ].join('\n'),env.EDGENOTE_QA_DESKTOP,require('../../src-tauri/tauri.conf.json').identifier], {encoding:'utf8',windowsHide:true});
    assert.equal(check.status,0,check.stderr || String(check.error || '无法确认测试桌面'));
  }
  child = spawn(tested, ['--data-dir', dataDir], { cwd: run, env, windowsHide: true, stdio: 'ignore' });
  await new Promise((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', reject);
  });
  await wait(async()=>{if(hasExited(child)) throw Error('启动退出 '+(child.exitCode ?? child.signalCode));try{return (await fetch(debugEndpoint+'/json/version')).ok;}catch{return false;}},'WebView2',35000);
  browser=await chromium.connectOverCDP(debugEndpoint);
  main=await wait(()=>browser.contexts()[0].pages().find(p=>p.url().includes('tauri.localhost')&&!p.url().includes('view=')),'主窗口');
  const observe = p=>p.on('pageerror',err=>report.errors.push(String(err)));
  browser.contexts()[0].pages().forEach(observe); browser.contexts()[0].on('page',observe);
  return main;
}

async function verify() {
  // 真实热键和托盘验收的安全校验要求候选 EXE 与隔离 data 同轮存放。
  qaStorage = createQaStorage(run, realCaptureInput);
  const { scratchDirectory, stagedExecutable: tested } = qaStorage;
  report.qaStorage = { scratchDirectory, stagedExecutable: tested };
  const original = seed();
  const env = {...process.env, WEBVIEW2_USER_DATA_FOLDER:path.join(scratchDirectory,'webview'),WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port='+port};
  fs.copyFileSync(exe, tested);
  assert.equal(digest(tested), report.sha256);
  await launch(tested, env);
  let restartCount = 0;
  const restart = async (beforeLaunch, launchEnvironment = {}) => {
    void invoke(main, 'exit_app').catch(() => {});
    await wait(()=>hasExited(child),'保存后正常退出以验证重启');
    assert.equal(child.exitCode,0);
    await browser.close().catch(()=>{});
    main = child = browser = null;
    if (beforeLaunch) await beforeLaunch();
    const restartPort = port + ++restartCount;
    return launch(tested,{
      ...env, ...launchEnvironment,
      WEBVIEW2_USER_DATA_FOLDER:path.join(scratchDirectory,'webview-restart-' + restartCount),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port='+restartPort,
    },'http://127.0.0.1:'+restartPort);
  };
  if (salesContent) {
    report.scope = 'windows-sales-content';
    await main.getByRole('button', { name: '跳过', exact: true }).click();
    await wait(async () => !(await state()).workspace.firstRun, '结束新库引导后测试套装');
    await invoke(main, 'open_workbench', { section: 'settings' });
    await require('./verify-sales-content.cjs')({
      main, bench: await getPage('workbench'), state, invoke, change, wait, pass, shot, day, windowFor, getPid: () => child.pid, run, report, restart, getPage,
    });
    return;
  }
  if (firstRunPath) {
    report.scope = 'windows-first-run-' + firstRunPath;
    await require('./verify-first-run.cjs')({
      main, state, wait, shot, pass, restart, day, profile: firstRunPath,
    });
    return;
  }
  if (process.argv.includes('--first-sale')) {
    report.scope = 'windows-first-sale-license';
    await require('./verify-first-sale.cjs')({
      main, state, invoke, change, getPage, wait, shot, pass, restart, dataDir, getPid: () => child.pid, run,
    });
    return;
  }
  if (perfScale) {
    report.scope = 'windows-desktop-performance';
    await require('./verify-desktop-performance.cjs')({
      main, state, invoke, change, getPage, wait, pass, sleep, run, dataDir, report, count: perfScale, pid: child.pid,
    });
    return;
  }
  if (firstSaleReminders) {
    report.scope = 'windows-first-sale-reminders';
    await require('./verify-first-sale-reminders.cjs')({ main, state, invoke, change, wait, shot, pass, restart, getPage, day, sleep });
    return;
  }
  if (ballMix) {
    report.scope = 'windows-ball-mix';
    await invoke(main,'open_workbench',{section:'settings'});
    const verifyMix = ballTuning ? require('./verify-ball-tuning.cjs') : shellPlayback ? require('./verify-ball-shell-playback.cjs') :
      shellFiles ? require('./verify-ball-shell-files.cjs') : require('./verify-ball-mix.cjs');
    await verifyMix({main, bench:await getPage('workbench'), invoke, state, change, wait, shot, pass, restart, getPage, probe, windowFor, report, getPid:()=>child.pid, day, run});
    return;
  }
  if (panelDensity) {
    report.scope = 'windows-panel-density';
    await require('./verify-panel-density.cjs').verify({ main, invoke, state, change, wait, shot, pass, restart, getPage, report, probe, windowFor });
    return;
  }
  if (popupTheme) {
    report.scope = 'windows-popup-theme';
    await require('./verify-popup-theme.cjs')({ main, invoke, state, change, wait, shot, pass, windowFor, getPage, day, report });
    return;
  }
  if (settingsPolish || layoutPolish) {
    report.scope = settingsChrome ? 'windows-settings-chrome' : settingsPolish ? 'windows-settings-polish' : 'windows-layout-polish';
    await invoke(main, 'open_workbench', { section: settingsPolish ? 'settings' : 'all' });
    const bench = await getPage('workbench');
    const verifySettings = settingsChrome ? require('./verify-settings-chrome.cjs')
      : settingsPolish ? require('./verify-settings-polish.cjs') : require('./verify-layout-polish.cjs');
    await verifySettings({
      main, bench, invoke, state, change, wait, shot, pass, restart, getPage, day, report, run, dataDir, sleep, probe, windowFor,
    });
    return;
  }
  if (dailyFlow) {
    report.scope = realCaptureInput ? 'windows-real-capture-input' :
      dailyCapture ? 'windows-daily-capture' : dailyCalendar ? 'windows-daily-calendar' : 'windows-daily-workbench';
    await invoke(main, 'open_workbench', { section: dailyCapture ? 'settings' : 'all' });
    const bench = await getPage('workbench');
    const verifyDaily = dailyCapture ? require('./verify-daily-capture.cjs') :
      dailyCalendar ? require('./verify-daily-calendar.cjs') : require('./verify-daily-today.cjs');
    await verifyDaily({ main, bench, invoke, state, change, wait, shot, pass, probe, windowFor, getPage, restart,
      run, dataDir, getPid: () => child.pid, day, exe: tested, report, sleep, realCaptureInput,
      secondInstanceProfile: path.join(scratchDirectory, 'webview-second-instance'), checkQaSpace: qaStorage.checkSpace });
    return;
  }
  if (quickFind) {
    report.scope = 'windows-quick-find';
    await require('./verify-v4-quick-find.cjs')({ main, invoke, state, change, wait, shot, pass, probe,
      windowFor, getPage, report, run, dataDir, getPid: () => child.pid });
    return;
  }
  if (wallpaper) {
    report.scope = 'windows-wallpaper';
    await require('./verify-wallpaper.cjs')({ main, invoke, state, change, wait, shot, pass, restart, getPage });
    return;
  }
  if (process.argv.includes('--ai-studio')) {
    report.scope = 'windows-ai-studio';
    await invoke(main, 'open_workbench', { section: 'settings' });
    const bench = await getPage('workbench');
    await require('./verify-ai-studio.cjs')({ main, bench, invoke, state, wait, shot, pass, restart, getPage, run, probe, windowFor, getPid: () => child.pid });
    return;
  }
  if (paperReading) {
    report.scope = paperColors ? 'windows-paper-colors' : 'windows-paper-reading';
    await invoke(main, 'open_workbench', { section: 'all' });
    const bench = await getPage('workbench');
    const verify = paperColors ? require('./verify-paper-colors.cjs') : require('./verify-paper-reading.cjs');
    await verify({ main, bench, invoke, state, change, wait, shot, pass, probe, windowFor, getPage, day, restart, report });
    return;
  }
  if (savedViews) {
    report.scope = 'windows-saved-views';
    await invoke(main, 'open_workbench', { section: 'all' });
    const bench = await getPage('workbench');
    await require('./verify-saved-views.cjs')({ main, bench, invoke, state, change, wait, shot, pass, probe,
      windowFor, getPage, restart, run, dataDir, day, getPid: () => child.pid });
    return;
  }
  if (weeklyReview) {
    report.scope = 'windows-weekly-review';
    await invoke(main, 'open_workbench', { section: 'today' });
    const bench = await getPage('workbench');
    await require('./verify-weekly-review.cjs')({ main, bench, invoke, state, change, wait, shot, pass, probe,
      windowFor, getPage, restart, run, day, getPid: () => child.pid });
    return;
  }
  if (templates) {
    report.scope = 'windows-template-library';
    await invoke(main, 'open_workbench', { section: 'settings' });
    const bench = await getPage('workbench');
    await require('./verify-v4-templates.cjs')({ main, bench, invoke, state, change, wait, shot, pass, probe, windowFor,
      restart, run, getPid: () => child.pid });
    return;
  }
  if (islandCategoryTags) {
    report.scope = 'windows-island-category-tags';
    await invoke(main, 'open_workbench', { section: 'all' });
    const bench = await getPage('workbench');
    await require('./verify-v3-island-content.cjs').verifyCategoryTags({ main, bench, invoke, state, change, wait, shot, pass, report, day });
    return;
  }
  if (caretMotion) {
    await invoke(main, 'open_workbench', { section: 'all' });
    const bench = await getPage('workbench');
    await require('./verify-v3-caret-motion.cjs').verifyCaretMotion({ bench, state, change, wait, shot, pass });
    return;
  }
  if (workbenchEdit) {
    await invoke(main, 'open_workbench', { section: 'all' });
    const bench = await getPage('workbench');
    await require('./verify-v3-workbench-edit.cjs')({
      bench, state, wait, shot, pass, probe, windowFor, run, dataDir, getPid: () => child.pid,
    });
    return;
  }
  if (rules) {
    assert.equal((await state()).version,3);
    assert.equal(digest(path.join(dataDir,'edgenote-v2.json')),original);
    await invoke(main,'open_workbench',{});
    const bench=await getPage('workbench');
    await require('./verify-v3-rules.cjs')({ main, bench, invoke, state, wait, shot, pass, getPage, day });
    return;
  }
  if (canvasCalendar) {
    await invoke(main,'open_workbench',{section:'archive'});
    const bench=await getPage('workbench');
    await require('./verify-v3-canvas-calendar.cjs')({
      main, bench, invoke, state, change, wait, shot, pass, probe, windowFor, getPage, report,
    });
    return;
  }
  if (quickCapture) {
    assert.equal((await state()).version,3);
    assert.equal(digest(path.join(dataDir,'edgenote-v2.json')),original);
    assert(windowFor('悬笺 EdgeNote'));
    await invoke(main,'open_workbench',{section:'settings'});
    const bench=await getPage('workbench');
    await require('./verify-v3-quick-capture.cjs')({
      main, bench, invoke, state, wait, shot, pass, probe, windowFor, day, sleep, run, dataDir, report,
    });
    return;
  }
  if (desktopEntry || fontSize || surfaceMaterial || islandAppearance || islandContent || islandFloat || islandTiming || libraryHistory) {
    assert.equal((await state()).version,3);
    assert.equal(digest(path.join(dataDir,'edgenote-v2.json')),original);
    assert(windowFor('悬笺 EdgeNote'));
    await invoke(main,'open_workbench',{section:'settings'});
    const bench=await getPage('workbench');
    if (desktopEntry) {
      if (ballEffectFrames) {
        await require('./verify-ball-effect-frames.cjs')({
          main, bench, state, change, wait, pass, shot, windowFor, getPid: () => child.pid, day, report, run, overlayFrames,
        });
        return;
      }
      const verify = windowHeartbeat ? require('./verify-window-heartbeat.cjs') : ballDrag ? require('./verify-ball-drag.cjs') : ballPlayback ? require('./verify-ball-playback.cjs')
        : ballTextFit ? require('./verify-ball-text-fit.cjs') : require('./verify-desktop-entry.cjs');
      await verify({ main, bench, invoke, state, change, wait, shot, pass, probe, windowFor, getPid: () => child.pid, restart, getPage, report, sleep, run });
      return;
    }
    if (fontSize || surfaceMaterial) {
      const verifyAppearance = fontSize ? require('./verify-v3-font-size.cjs') : require('./verify-v3-surface-material.cjs');
      await verifyAppearance({ main, bench, invoke, state, change, wait, shot, pass, probe, windowFor, restart, getPage, report, day });
      return;
    }
    if (islandFloat) {
      if (ballEmptyDay) {
        report.scope = 'windows-ball-empty-day';
        await require('./verify-ball-empty-day.cjs')({ main, bench, state, change, wait, shot, pass, restart, day, windowFor, probe, getPage });
        return;
      }
      await require('./verify-v3-island-float.cjs')({ main, bench, invoke, state, change, wait, shot, pass, probe, windowFor, restart, report });
      return;
    }
    if (islandTiming) {
      await require('./verify-v3-island-timing.cjs')({ main, bench, invoke, state, change, wait, shot, pass, restart, getPage, report, sleep, day });
      return;
    }
    if (islandContent) {
      await require('./verify-v3-island-content.cjs')({
        main, bench, invoke, state, change, wait, shot, pass, probe, windowFor, restart, getPage, report, day,
      });
      return;
    }
    if (libraryHistory) {
      if (libraryRecovery || rescheduledReminder) {
        const kit = { main, bench, invoke, state, change, wait, shot, pass, restart, getPage, run, dataDir,
          windowFor, getPid: () => child.pid };
        report.scope = libraryRecovery ? 'windows-library-recovery' : 'windows-rescheduled-reminder';
        if (libraryRecovery) await require('./verify-library-recovery.cjs')(kit);
        else await require('./verify-v3-reminder-view.cjs').checkRescheduled(kit);
        return;
      }
      const openSettings = async () => {
        await invoke(main, 'open_workbench', { section: 'settings' });
        return getPage('workbench');
      };
      await require('./verify-v3-library-history.cjs')({
        bench, invoke, state, change, wait, shot, pass, restart, openSettings, run, dataDir, digest, day,
        getPid: () => child.pid,
      });
      return;
    }
    await require('./verify-v3-island-appearance.cjs')({
      main, bench, invoke, state, change, wait, shot, pass, probe, windowFor, restart, dataDir, report,
    });
    return;
  }
  if (!process.argv.includes('--short')) {
    const cdp = await main.context().newCDPSession(main);
    const scripts=[], sheets=[];
    cdp.on('Debugger.scriptParsed',e=>scripts.push(e));
    cdp.on('CSS.styleSheetAdded',e=>sheets.push(e.header));
    try {
      await cdp.send('Debugger.enable');
      await cdp.send('DOM.enable'); await cdp.send('CSS.enable');
      const js=await wait(()=>scripts.find(s=>s.url.endsWith('/assets/edgenote.js')),'主脚本',3500);
      const css=await wait(()=>sheets.find(s=>s.sourceURL.endsWith('/assets/index.css')),'主样式',3500);
      const code=(await cdp.send('Debugger.getScriptSource',{scriptId:js.scriptId})).scriptSource;
      const style=(await cdp.send('CSS.getStyleSheetText',{styleSheetId:css.styleSheetId})).text;
      for(const [asset,bytes] of [['edgenote.js',code],['index.css',style]]) {
        assert.equal(createHash('sha256').update(bytes).digest('hex'),digest(path.resolve(__dirname,'../../dist-web-release-0.3/assets',asset)));
      }
      pass('验证运行中的正式包所加载的 JS 和 CSS 与本次构建一致');
    } catch(error) {
      if (error.code==='ERR_ASSERTION') throw error;
      report.resourceInspection=String(error);
      log('WebView资源检查 '+String(error));
    } finally { await cdp.detach(); }
    if (process.argv.includes('--assets-only')) return;
  }
  assert.equal((await state()).version,3);
  assert.equal(digest(path.join(dataDir,'edgenote-v2.json')),original);
  assert(windowFor('悬笺 EdgeNote'));
  pass('隔离桌面启动正式包并迁移 0.2 数据，保留原文件');
  const reminders=await getPage('reminders');
  const card=reminders.getByTestId('reminder-pending');
  const reminderQa=require('./verify-v3-reminder-view.cjs');
  await reminderQa.checkArrival({reminders,card,invoke,shot,pass});
  if (visual) {
    await reminderQa.checkLongContent({main,reminders,card,state,change,shot,pass});
    const secondary=reminders.getByTestId('reminder-pending-secondary');
    await secondary.waitFor();
    await shot(reminders,'13-reminders-queue');
    await secondary.getByText('查看详情',{exact:true}).click();
    await secondary.getByText('供团队核对交付日期与印刷数量。',{exact:true}).scrollIntoViewIfNeeded();
    await shot(reminders,'13-reminders-details');
    await secondary.getByRole('button',{name:'知道了',exact:true}).click();
    await secondary.waitFor({state:'hidden'});
    assert.ok(windowFor('悬笺 · 提醒'), '还有待处理提醒时不隐藏窗口');
    await shot(reminders,'13-reminders-single');
    await change(main,{type:'setFocus',action:'start',entryId:'pending',minutes:25});
    await main.getByTestId('capsule').dispatchEvent('mouseover',{relatedTarget:null});
    const app=main.getByTestId('app');
    await wait(async()=>await app.getAttribute('data-mode')==='peek','到期事项的展开状态');
    await main.getByRole('button',{name:'推迟 15 分钟',exact:true}).waitFor();
    await shot(main,'06-expanded-active');
    await app.dispatchEvent('keydown',{key:'Escape',bubbles:true});
    await wait(async()=>await app.getAttribute('data-mode')==='compact','收起到期事项');
  }
  await card.getByRole('button',{name:'5 分钟后',exact:true}).click();
  const snooze=await wait(async()=>(await state()).reminders.receipts.find(r=>r.itemId==='pending'&&r.status==='snoozed'),'回执延时');
  await wait(()=>!windowFor('悬笺 · 提醒'),'延后最后一条提醒后自动隐藏提醒窗口', 3000);
  const target=snooze.snoozeUntil*1000;
  const hhmm=new Date(target).toTimeString().slice(0,5);
  const reminderApp=main.getByTestId('app');
  const reminderCapsule=main.getByTestId('capsule');
  assert.doesNotMatch(await reminderCapsule.getAttribute('aria-label'), /准备周五需求评审/);
  await reminderCapsule.dispatchEvent('click');
  await wait(async()=>await reminderApp.getAttribute('data-mode')==='peek','展开面板查看延期提醒');
  const reminderPreview = main.locator('.island-reminder-preview');
  await reminderPreview.waitFor();
  assert.equal(await reminderPreview.locator('.island-reminder-preview-title').textContent(),'准备周五需求评审');
  const displayed = reminderPreview.locator('time');
  assert.equal(Date.parse(await displayed.getAttribute('datetime')), target,'展开面板使用回执的实际触发时间');
  assert.match(await displayed.textContent(),new RegExp(hhmm+'$'));
  const countdown = reminderPreview.locator('strong');
  const firstCountdown = await countdown.textContent();
  assert.match(firstCountdown, /^还有\s0[45]:[0-5]\d$/);
  const nextCountdown = await wait(async () => {
    const value = await countdown.textContent();
    return value !== firstCountdown ? value : false;
  }, '延期提醒在展开面板内实时倒数');
  const toSeconds = value => value.slice(3).split(':').map(Number).reduce((total, part) => total * 60 + part, 0);
  const countdownElapsed = toSeconds(firstCountdown) - toSeconds(nextCountdown);
  assert.ok(countdownElapsed >= 1 && countdownElapsed <= 10, `延期提醒应向前倒数，实际 ${firstCountdown} → ${nextCountdown}`);
  report.snooze={key:snooze.key,target:new Date(target).toISOString(), displayed:hhmm,
    countdown: { before: firstCountdown, after: nextCountdown, elapsedSeconds: countdownElapsed }};
  await reminderApp.dispatchEvent('keydown',{key:'Escape',bubbles:true});
  await wait(async()=>await reminderApp.getAttribute('data-mode')==='compact','查看延期后收起快捷面板');
  pass('点击提醒窗的 5 分钟后，展开面板下一提醒显示 '+hhmm+' 并逐秒倒数');
  await change(main,{type:'setFocus',action:'start',entryId:'pending',minutes:25});
  const runPart=async(name,fn)=>{try{await fn();}catch(e){report.errors.push(name+' '+String(e.stack||e));log(report.errors.at(-1));}};
  await runPart('纸笺岛',islandFlow);
  await invoke(main,'open_workbench',{});
  const bench=await getPage('workbench');
  const kit={main,bench,invoke,state,change,wait,shot,pass,getPage,day,probe,windowFor,visual};
  await runPart('工作台',()=>require('./verify-v3-paper.cjs')(kit));
  await runPart('月历',()=>require('./verify-v3-rules.cjs')(kit));
  if (visual) await runPart('设置和贴边',()=>visualDock(bench));
  if(process.argv.includes('--short') || visual) return;
  await bench.getByRole('button', { name:'月历', exact:true }).click();
  const calendar=bench;
  await calendar.getByTestId('calendar-today').click();
  await calendar.getByRole('searchbox',{name:'搜索日历纸笺'}).fill('准备周五需求评审');
  const calendarRow=calendar.locator('.agenda-card').filter({has:calendar.getByTestId('agenda-entry-pending-'+day())});
  await wait(async()=>(await calendarRow.locator('.agenda-meta').innerText()).includes(hhmm),'月历同一期展示实际延期时间');
  pass('月历、小岛使用同一延后触发时间 '+hhmm);
  if (windowFor('悬笺 · 纸笺中心')) await invoke(bench,'close_aux_window').catch(()=>{});
  await wait(()=>!windowFor('悬笺 · 提醒'),'等待前提醒保持隐藏');
  log('开始等待实际触发 '+new Date(target).toISOString());
  await wait(async()=> {
    const fd=await invoke(main,'get_due_reminders');
    return fd.find(r=>r.key===snooze.key);
  },'同一期实际重新到期',Math.max(15000,target-Date.now()+20000));
  await wait(async()=>windowFor('悬笺 · 提醒') && await card.isVisible(),'原生提醒窗再次出现');
  await reminderQa.checkDelayed({card,target,pass});
  const shown=await card.locator('time').getAttribute('dateTime');
  assert.equal(Date.parse(shown),target);
  report.snooze.reopened=new Date().toISOString(); report.snooze.rendered=shown;
  await shot(reminders,'reminder-reopened');
  pass('实际等待五分钟，原生调度再次弹窗，显示时间与延期回执一致');
  const app=main.getByTestId('app');
  if (await app.getAttribute('data-mode')==='compact') await main.getByTestId('capsule').dispatchEvent('mouseover',{relatedTarget:null});
  await main.getByRole('button',{name:'推迟 15 分钟'}).click();
  const again=await wait(async()=>(await state()).reminders.receipts.find(r=>r.key===snooze.key&&r.status==='snoozed'),'小岛推迟15分钟');
  assert(Math.abs(again.snoozeUntil*1000-Date.now()-15*60000)<6000);
  const time=new Date(again.snoozeUntil*1000).toTimeString().slice(0,5);
  await wait(async()=>(await main.locator('.island-postponed').innerText()).includes(time),'当前事项显示新的延迟时间');
  const agenda=main.locator('.island-event').filter({hasText:'准备周五需求评审'});
  await wait(async()=>(await agenda.locator('.island-event-reminder-delay').innerText()).includes(time),'今日清单同时展示截止时间和实际延期时间');
  await shot(main,'06-snoozed-15');
  pass('在岛上直接推迟15分钟，当前事项、今日清单和真实回执同为 '+time);
}
(async()=>{
  let spaceMonitor;
  try {
    const spaceLimit = new Promise((_, reject) => {
      spaceMonitor = setInterval(() => {
        try { qaStorage?.checkSpace(); } catch (error) { reject(error); }
      }, 3000);
    });
    await Promise.race([verify(), spaceLimit]);
  }
  catch(e){report.errors.push(String(e.stack||e));log(report.errors.at(-1));}
  finally{
    clearInterval(spaceMonitor);
    if(main && child && !hasExited(child)){
      void invoke(main, 'exit_app').catch(() => {});
      try {await wait(()=>hasExited(child),'正常退出',10000);assert.equal(child.exitCode,0);pass('验收进程正常退出');}catch(e){report.errors.push(String(e));}
    }
    if (child?.pid && !hasExited(child)) {
      try {
        child.kill();
        await wait(() => hasExited(child), '验收候选退出', 5000);
      } catch (error) {
        report.errors.push(String(error));
      }
    }
    if(browser) await browser.close().catch(()=>{});
    const resultFile = path.join(run, 'results.json');
    const saveResult = () => fs.writeFileSync(resultFile, JSON.stringify(report, null, 2));
    saveResult();
    if (qaStorage) {
      try {
        // 先留存验收证据，清理任务才可认定这轮的临时文件可回收。
        await qaStorage.finish(report.errors.length ? 'failed' : 'passed');
      } catch (error) {
        report.errors.push(String(error));
        log(report.errors.at(-1));
        saveResult();
      }
    }
    process.exitCode = report.errors.length ? 1 : 0;
  }
})();
