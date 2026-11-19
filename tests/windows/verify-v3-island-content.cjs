const assert = require('node:assert/strict');

module.exports = async function verifyIslandContent({
  main, bench, invoke, state, change, wait, shot, pass, probe, windowFor, restart, getPage, report, day,
}) {
  const app = () => main.getByTestId('app');
  const capsule = () => main.getByTestId('capsule');
  const boardButton = (name, page = bench) => page.getByRole('button', {name, exact:true});
  const cards = () => bench.locator('article[data-entry-id]');
  const category = name => bench.locator('.category-rail').getByRole('button', {name, exact:true});
  const countIn = async (name, count) => {
    await wait(async () => {
      const text = await category(name).locator('.category-count').textContent();
      return text.match(/^\s*(\d+)/)?.[1] === String(count);
    }, name + ' 分类数量 ' + count);
  };
  const mode = expected => wait(async () => await app().getAttribute('data-mode') === expected, '事务岛 ' + expected);
  const collapse = async () => {
    if (await app().getAttribute('data-mode') !== 'compact') {
      await app().dispatchEvent('keydown', {key:'Escape', bubbles:true});
    }
    await mode('compact');
  };
  const peek = async () => {
    await collapse();
    await capsule().dispatchEvent('mouseover', {relatedTarget:null});
    await mode('peek');
  };
  const assertFrame = async (height, layout, dock = 'top') => {
    if (layout) await wait(async () => await app().getAttribute('data-peek-layout') === layout, '事务岛布局 ' + layout);
    const expectedWidth = dock === 'top' ? 576 : 360;
    const frame = await wait(async () => {
      const native = windowFor('悬笺 EdgeNote');
      if (!native) return null;
      const [width, contentHeight] = await main.evaluate(() => [innerWidth, innerHeight]);
      if (width !== expectedWidth || contentHeight !== height) return null;
      const scale = native.dpi / 96;
      if (native.width !== Math.round(expectedWidth * scale) || native.height !== Math.round(height * scale)) return null;
      const work = probe('monitor-work', native.hwnd);
      const aligned = dock === 'right' ? native.left + native.width === work.right : native.top === work.top;
      return aligned ? native : null;
    }, '原生停靠窗口 ' + dock + ' ' + expectedWidth + '×' + height);
    const region = probe('region', frame.hwnd);
    assert.ok(region.center && region.edges.every(Boolean), '事务岛直边不裁切');
    assert.deepEqual(region.corners, dock === 'right' ? [false,true,false,true] : [false,false,false,false], '事务岛圆角裁剪');
    (report.islandContentFrames ??= []).push({dock, layout, frame, region});
  };
  const iconPositions = async () => bench.locator('.category-choice > .glyph').evaluateAll(icons =>
    icons.map(icon => +(icon.getBoundingClientRect().left - icon.closest('.category-rail').getBoundingClientRect().left).toFixed(2)));
  const selectAppearance = async () => {
    await invoke(main, 'open_workbench', {section:'settings'});
    await bench.getByRole('tab', {name:'外观', exact:true}).click();
  };
  const contentRadio = name => bench.getByRole('group', {name:/^显示内容/}).getByRole('radio', {name, exact:true});
  const selectContent = async (label, value) => {
    const radio = contentRadio(label);
    await radio.evaluate(element => element.click());
    await wait(async () => await radio.isChecked(), label + ' 已选中');
    await wait(async () => {
      const snapshot = await state();
      return snapshot.data.settings.islandContent === value && snapshot.savedRevision === snapshot.revision;
    }, label + ' 已保存');
  };
  const selectDock = async dock => {
    await collapse();
    const {data: {settings}} = await state();
    await change(main, {type:'setSettings', settings:{...settings,dock}});
    await wait(async () => (await app().getAttribute('class')).includes('dock-' + dock), '事务岛位置 ' + dock);
  };
  const seedEntry = (id, text, kind, schedule = null, categoryId = null) =>
    change(main, {type:'saveEntry', id, text, kind, schedule, categoryId, expectedRevision:null});
  const scheduled = days => ({date:day(days), time:'14:30', repeat:'none', remind:false});
  const feed = () => main.getByTestId('island-feed');
  const feedTab = name => feed().getByRole('tab', {name, exact:true});
  const selectFeed = async name => {
    const tab = feedTab(name);
    await tab.click();
    await wait(async () => await tab.getAttribute('aria-selected') === 'true', '悬停筛选 ' + name);
    assert.equal(await app().getAttribute('data-mode'),'peek','切换筛选不关掉事务岛');
  };
  const feedEntry = title => main.getByRole('button', {name:title, exact:true});

  const fixture = await state();
  assert.equal(fixture.data.settings.islandContent, 'auto', '旧库未设置时走自动模式');
  assert.deepEqual(fixture.data.categories.map(category => category.name), ['便签','待办']);
  const defaults = fixture.data.defaultCategories;
  assert.ok(defaults.note && defaults.task && defaults.note !== defaults.task,'便签和待办是独立默认分类');
  assert.equal(fixture.data.items.length, 0);
  await peek();
  await assertFrame(510,'empty');
  assert.equal(await feedTab('全部').getAttribute('aria-selected'),'true');
  await feed().getByText('暂无事项',{exact:true}).waitFor();
  await shot(main,'island-content-01-empty-hover');
  await collapse();
  pass('空库第一次悬停保持 576×510 的默认面板尺寸');

  await seedEntry('recent-note','发布回顾摘要\n补充本周事项。','note');
  await seedEntry('backlog-task','未排期的接口验收','task',null,defaults.note);
  await seedEntry('future-task','下周安排部署','note',scheduled(7),defaults.task);

  await invoke(main, 'open_workbench', {section:'today'});
  await bench.getByRole('heading', {name:'今日事务', exact:true}).waitFor();
  await countIn('全部事项',0);
  await countIn('便签',0);
  await countIn('待办',0);
  assert.equal(await cards().count(),0);
  await shot(bench,'island-content-02-today');
  await boardButton('查看便签看板').click();
  await wait(async () => await cards().count() === 3, '便签看板可见便签、未排期与未来任务');
  await countIn('全部事项',3);
  await countIn('便签',2);
  await countIn('待办',1);
  assert.deepEqual((await cards().evaluateAll(elements => elements.map(element => element.dataset.entryId))).sort(),
    ['backlog-task','future-task','recent-note']);
  const allIcons = await iconPositions();
  assert.ok(allIcons.length >= 4);
  assert.equal(new Set(allIcons).size, 1, '工作台分类图标共用左沿');
  await category('便签').click();
  await wait(async () => await cards().count() === 2,'便签分类按分类归属筛选');
  assert.equal(await bench.locator('[data-entry-id=backlog-task]').count(),1,'便签分类显示旧 task 条目');
  assert.deepEqual(await iconPositions(), allIcons, '选中分类不会使图标右移');
  await shot(bench,'island-content-03-board');
  pass('今日事务不计未排期任务、未来任务和普通便签，分类数字与当前页一致，便签看板可见全部 3 条');

  const projectCategory = 'fixture-project';
  await change(main,{type:'saveCategory', id:projectCategory, name:'项目跟进'});
  await seedEntry('today-task','确认今日交付','note',scheduled(0),projectCategory);
  await seedEntry('task-checklist','补充部署清单','note',null,defaults.task);
  await seedEntry('note-1','走查记录','note');
  await seedEntry('note-2','打包工作纪要','note');
  await seedEntry('note-3','调查走访记录','note');
  for (let index = 0; index < 12; index += 1) {
    await seedEntry('note-extra-' + index, '补充纪要 ' + (index + 1), 'note');
  }
  await seedEntry('note-4','最终报告归档','note');
  await selectAppearance();
  for (const name of ['自动', '今日待办', '指定分类']) {
    await contentRadio(name).waitFor({state:'attached'});
  }
  await selectContent('今日待办','today');
  await shot(bench,'island-content-04-settings');
  const shell = [];
  for (const [name, file] of [['运行','11-settings-runtime'], ['数据与备份','12-settings-data']]) {
    await bench.getByRole('tab', {name, exact:true}).click();
    const typography = await bench.evaluate(() => {
      const font = selector => {
        const style = getComputedStyle(document.querySelector(selector));
        return {size:style.fontSize, line:style.lineHeight, family:style.fontFamily};
      };
      return {
        brand:font('.workbench-brand'),
        returnButton:font('.island-settings-return'),
        headerBackground:getComputedStyle(document.querySelector('.workbench-titlebar')).backgroundColor,
      };
    });
    shell.push(typography);
    await shot(bench,'island-content-' + file);
  }
  assert.deepEqual(shell[0],shell[1],'运行、数据与备份共用标题和返回入口字形与底色');
  assert.equal(shell[0].brand.size,'16px');
  assert.equal(shell[0].returnButton.size,'14px');
  report.islandSettingsShell = shell;
  await selectAppearance();
  pass('设置的运行与数据页共用 16px 标题、14px 返回入口和同一暖纸题栏');
  await wait(async () => (await capsule().innerText()).includes('确认今日交付'), '今日待办胶囊按时间而非旧类型显示');
  await peek();
  await selectFeed('全部');
  await assertFrame(510,'current');
  await feed().getByLabel('未完成',{exact:true}).waitFor();
  for (const title of ['确认今日交付','未排期的接口验收','下周安排部署','发布回顾摘要','走查记录','打包工作纪要','调查走访记录','最终报告归档']) {
    await feedEntry(title).waitFor();
  }
  await shot(main,'island-content-05-all-scroll');
  await selectDock('right');
  await peek();
  await selectFeed('全部');
  await assertFrame(510,'current','right');
  await feed().getByLabel('未完成',{exact:true}).waitFor();
  await feedEntry('发布回顾摘要').waitFor();
  await shot(main,'island-content-10-right-mixed');
  await selectDock('top');
  await peek();
  await selectFeed('便签');
  await assertFrame(510,'current');
  assert.equal(await feedEntry('确认今日交付').count(),0);
  await feedEntry('未排期的接口验收').waitFor();
  for (const title of ['发布回顾摘要','走查记录','打包工作纪要','调查走访记录','最终报告归档']) await feedEntry(title).waitFor();
  await feedEntry('发布回顾摘要').scrollIntoViewIfNeeded();
  const list = feed().getByRole('tabpanel', {name:'便签', exact:true});
  await wait(() => list.evaluate(element => element.scrollTop > 0), '滚动到最早录入的便签');
  await selectFeed('待办');
  await assertFrame(510,'list');
  assert.equal(await feedEntry('发布回顾摘要').count(),0);
  await feedEntry('下周安排部署').waitFor();
  await feedEntry('补充部署清单').waitFor();
  const checkboxLefts = await feed().locator('[data-feed-group=pending] input[type=checkbox]').evaluateAll(elements =>
    elements.map(element => +element.getBoundingClientRect().left.toFixed(2)));
  assert.equal(checkboxLefts.length,2);
  assert.equal(checkboxLefts[0],checkboxLefts[1],'有日期和无日期的其他待办复选框对齐');
  const boardLink = main.getByRole('button', {name:'打开便签看板', exact:true});
  await boardLink.hover();
  assert.ok(!(await boardLink.evaluate(element => getComputedStyle(element).textDecorationLine)).includes('underline'),
    '看板入口悬停没有下划线');
  await shot(main,'island-content-06-task-list');
  await selectFeed('项目跟进');
  await assertFrame(510,'list');
  const complete = (verb, title) => feed().getByRole('checkbox',{name:`${verb}：${title}`,exact:true});
  await complete('完成事项','确认今日交付').click();
  const completed = () => feed().getByLabel('已完成',{exact:true});
  await completed().getByRole('button',{name:'确认今日交付',exact:true}).waitFor();
  assert.equal(await feed().getByLabel('未完成',{exact:true}).count(),0);
  assert.ok((await state()).data.items.find(item => item.id === 'today-task').done);
  await shot(main,'island-content-13-completed');
  await complete('撤销完成','确认今日交付').click();
  await feed().getByLabel('未完成',{exact:true}).getByRole('button',{name:'确认今日交付',exact:true}).waitFor();
  assert.equal(await completed().count(),0);
  await main.getByRole('button',{name:'打开便签看板',exact:true}).click();
  await mode('compact');
  await bench.getByRole('heading',{name:'项目跟进',exact:true}).waitFor();
  assert.equal(await cards().count(),1);
  pass('悬停可切换默认分类与自定义分类，长列表可滚动；自定义分类中的旧便签能完成、撤销并打开同分类看板');

  const boardEntry = bench.locator('article[data-entry-id=today-task]');
  await boardEntry.getByRole('checkbox',{name:'完成本次：确认今日交付',exact:true}).click();
  const boardUndo = boardEntry.getByRole('button',{name:'撤销此项完成：确认今日交付',exact:true});
  await boardUndo.waitFor();
  assert.equal(await boardEntry.locator('.entry-completed-status').innerText(),'已完成');
  await bench.locator('summary[aria-label="筛选事项"]').click();
  await bench.getByRole('navigation',{name:'事项状态',exact:true}).getByRole('button',{name:'已完成',exact:true}).click();
  await boardUndo.waitFor();
  await countIn('项目跟进',1);
  await shot(bench,'island-content-16-board-completed');
  await boardUndo.click();
  await countIn('项目跟进',0);
  await boardEntry.waitFor({state:'hidden'});
  pass('工作台同一事项可勾选完成，在已完成筛选中可见并撤销，分类计数同步更新');

  await collapse();
  await selectAppearance();
  await selectContent('指定分类','category');
  await bench.getByRole('combobox',{name:'事务岛展示分类',exact:true}).selectOption(defaults.note);
  await wait(async () => (await state()).data.settings.islandCategoryId === defaults.note, '指定显示便签分类已保存');
  const sizeSlider = () => bench.getByRole('slider',{name:'顶部胶囊宽度',exact:true});
  const compactWidth = width => wait(async () => {
    const frame = windowFor('悬笺 EdgeNote');
    return frame && frame.width === Math.round(width * frame.dpi / 96) && await app().getAttribute('data-mode') === 'compact';
  }, '原生顶部胶囊宽度 ' + width);
  for (const width of [360,880]) {
    await sizeSlider().fill(String(width));
    await wait(async () => {
      const snapshot = await state();
      return snapshot.data.settings.islandWidth === width && snapshot.savedRevision === snapshot.revision;
    }, '胶囊宽度保存 ' + width);
    await compactWidth(width);
  }
  for (const [label, key, value] of [['侧边收起条长度数值','islandSideLength',164], ['展开面板高度数值','islandPanelHeight',620]]) {
    const input = bench.getByRole('spinbutton',{name:label,exact:true});
    await input.fill(String(value));
    await input.press('Enter');
    await wait(async () => {
      const snapshot = await state();
      return snapshot.data.settings[key] === value && snapshot.savedRevision === snapshot.revision;
    }, label + ' 已精确保存');
  }
  await shot(bench,'island-content-14-settings-category-width');
  await selectDock('right');
  await wait(() => {
    const frame = windowFor('悬笺 EdgeNote');
    return frame && frame.height === Math.round(164 * frame.dpi / 96);
  }, '右侧原生收起条高度 164');
  await shot(main,'island-content-18-side-length');
  await selectDock('top');
  await wait(async () => /便签|最终报告归档|补充纪要/u.test(await capsule().innerText()), '指定便签分类胶囊');
  await peek();
  await assertFrame(620,'current');
  await main.getByRole('button', {name:'发布回顾摘要',exact:true}).waitFor();
  await feedEntry('未排期的接口验收').waitFor();
  assert.equal(await feedEntry('确认今日交付').count(),0);
  await shot(main,'island-content-07-note-list');
  main = await restart();
  const restarted = (await state()).data.settings;
  assert.equal(restarted.islandContent,'category');
  assert.equal(restarted.islandCategoryId,defaults.note);
  assert.equal(restarted.islandWidth,880);
  assert.equal(restarted.islandSideLength,164);
  assert.equal(restarted.islandPanelHeight,620);
  await compactWidth(880);
  await peek();
  await assertFrame(620,'current');
  await main.getByRole('button', {name:'发布回顾摘要',exact:true}).waitFor();
  await invoke(main, 'open_workbench', {section:'settings'});
  bench = await getPage('workbench');
  await bench.getByRole('tab', {name:'外观', exact:true}).click();
  assert.equal(await contentRadio('指定分类').isChecked(),true);
  assert.equal(await sizeSlider().inputValue(),'880');
  pass('顶部胶囊宽度、侧边收起长度与展开高度均驱动原生窗口，指定分类和三项尺寸在重启后保留');

  await collapse();
  await capsule().dispatchEvent('click');
  await mode('capture');
  const title = '记录快记分类归档验证';
  const field = main.getByRole('textbox', {name:'快记内容', exact:true});
  await field.fill(title);
  const categoryButton = boardButton('快记分类',main);
  assert.equal(await categoryButton.innerText(),'便签','新建事项默认第一个便签分类');
  await categoryButton.click();
  const categoryInput = main.getByRole('textbox', {name:'输入分类名称', exact:true});
  if (!await categoryInput.isVisible()) await boardButton('新建分类',main).click();
  const categoryName = '验收资料';
  await categoryInput.fill(categoryName);
  await shot(main,'island-content-08-capture-category');
  await boardButton('添加',main).click();
  const added = await wait(async () => {
    const data = (await state()).data;
    return data.categories.find(category => category.name === categoryName);
  }, '快记新分类已落盘');
  assert.equal(await field.inputValue(),title,'新增分类后保留快记标题');
  await wait(async () => (await categoryButton.innerText()).includes(categoryName), '新增分类自动选中');
  if (await categoryButton.getAttribute('aria-expanded') !== 'true') await categoryButton.click();
  const categorySelect = main.getByRole('combobox', {name:'选择快记分类', exact:true});
  await categorySelect.selectOption(defaults.note);
  await categorySelect.selectOption(added.id);
  await wait(async () => (await categoryButton.innerText()).includes(categoryName), '选择已有分类');

  await boardButton('快记截止',main).click();
  const captureDate = main.getByLabel('快记截止日期',{exact:true});
  const captureTime = main.getByLabel('快记截止时间',{exact:true});
  await captureDate.fill(day(2));
  await captureTime.fill('14:30');
  report.captureDateTimeFocus = [];
  for (const field of [captureDate, captureTime]) {
    await field.focus();
    const style = await field.evaluate(element => {
      const {borderWidth,borderColor,outlineStyle,boxShadow} = getComputedStyle(element);
      return {type:element.closest('.schedule-field').dataset.kind, focusVisible:element.matches(':focus-visible'), borderWidth,borderColor,outlineStyle,boxShadow};
    });
    assert.equal(style.focusVisible,true);
    assert.equal(style.borderWidth,'1px');
    assert.equal(style.borderColor,'rgb(118, 84, 36)');
    assert.equal(style.outlineStyle,'none');
    assert.equal(style.boxShadow,'none');
    report.captureDateTimeFocus.push(style);
    await shot(main,'island-content-17-capture-' + style.type + '-focus');
  }
  await main.getByRole('checkbox',{name:'到时提醒',exact:true}).setChecked(true);
  await shot(main,'island-content-15-capture-deadline');
  await boardButton('设置快记标签',main).click();
  const tagInput = main.getByRole('textbox', {name:'快记标签', exact:true});
  await tagInput.focus();
  const focusLine = await tagInput.evaluate(element => {
    const style = getComputedStyle(element);
    return {
      border:style.borderTopStyle === 'none' || style.borderTopColor === 'rgba(0, 0, 0, 0)' ? 0 : parseFloat(style.borderTopWidth),
      outline:style.outlineStyle === 'none' || style.outlineColor === 'rgba(0, 0, 0, 0)' ? 0 : parseFloat(style.outlineWidth),
      offset:parseFloat(style.outlineOffset),
    };
  });
  assert.ok(focusLine.border || focusLine.outline,'快记标签键盘焦点保留可见边线');
  assert.ok(!focusLine.border || !focusLine.outline ||
    (focusLine.offset <= 0 && -focusLine.offset - focusLine.outline <= focusLine.border),
  '焦点描边和控件边线连续，没有分离的第二层边框');
  report.captureTagFocusLine = focusLine;
  await shot(main,'island-content-09-tag-focus');
  await boardButton('设置快记标签',main).click();
  await boardButton('存入纸笺',main).click();
  await wait(async () => {
    const snapshot = await state();
    return snapshot.savedRevision === snapshot.revision
      && snapshot.data.items.some(item => item.text === title && item.categoryId === added.id
        && item.schedule?.date === day(2) && item.schedule.time === '14:30' && item.schedule.remind);
  }, '快记正文、分类、截止与提醒同时保存');
  pass('快记默认便签分类，分类新建与选择保留正文，任意分类可设截止与提醒，标签焦点单边线');

  const upcoming = new Date(Date.now() + 45 * 60_000);
  const upcomingDay = upcoming.getDate() === new Date().getDate() ? day() : day(1);
  await change(main, {type:'saveEntry', id:'deadline-soon', text:'核对即将到期的合同', kind:'task', categoryId:defaults.note,
    schedule:{date:upcomingDay,time:upcoming.toTimeString().slice(0,5),repeat:'none',remind:false}, priority:'urgent', expectedRevision:null});
  await seedEntry('deadline-today','今天交付周报','task',{date:day(),time:null,repeat:'none',remind:false},defaults.note);
  await seedEntry('deadline-expired','昨日截止的资料','task',scheduled(-1),defaults.note);
  await peek();
  const deadlineRow = text => main.locator('.island-event').filter({has:feedEntry(text)});
  await deadlineRow('核对即将到期的合同').getByText('即将到期',{exact:true}).waitFor();
  await deadlineRow('核对即将到期的合同').getByText('紧急',{exact:true}).waitFor();
  await deadlineRow('今天交付周报').getByText('今日',{exact:true}).waitFor();
  await deadlineRow('昨日截止的资料').getByText('已逾期',{exact:true}).waitFor();
  const ordered = await feed().locator('[data-feed-group=pending] .island-event > button').allTextContents();
  assert.ok(ordered.indexOf('今天交付周报') < ordered.indexOf('昨日截止的资料'), '较晚截止排在前面');
  assert.ok(ordered.indexOf('昨日截止的资料') < ordered.indexOf('发布回顾摘要'), '无截止排到最后');
  await shot(main,'island-content-19-deadlines');
  await deadlineRow('昨日截止的资料').getByRole('checkbox').click();
  await deadlineRow('昨日截止的资料').getByText('已完成',{exact:true}).waitFor();
  assert.equal(await deadlineRow('昨日截止的资料').getAttribute('data-deadline'),null);
  pass('今日、临近到期与逾期分别展示，紧急等级可与期限标记并存，完成后不再标为逾期');

  const placements = () => feed().locator('.island-feed-layout');
  for (const [placement, orientation] of [['top','horizontal'], ['right','vertical'], ['left','vertical']]) {
    const {data:{settings}} = await state();
    await change(main, {type:'setSettings',settings:{...settings,islandCategoryPlacement:placement}});
    await wait(async () => await placements().getAttribute('data-category-placement') === placement, '切换分类位置 ' + placement);
    assert.equal(await feed().getByRole('tablist').getAttribute('aria-orientation'),orientation);
    await shot(main,'island-category-'+placement);
  }
  await selectFeed('待办');
  await boardButton('快记',main).click();
  await mode('peek');
  await field.fill('分类内快记验证\n这段正文应显示在悬笺自己的预览中。');
  assert.equal(await categoryButton.innerText(),'待办');
  await feedEntry('下周安排部署').waitFor();
  await shot(main,'island-inline-capture');
  await boardButton('存入纸笺',main).click();
  const inlineEntry = feedEntry('分类内快记验证');
  await inlineEntry.waitFor();
  assert.equal((await state()).data.items.find(item => item.text.startsWith('分类内快记验证')).categoryId, defaults.task);
  await inlineEntry.hover();
  const bodyPreview = main.getByRole('complementary',{name:'事项正文预览'});
  await bodyPreview.getByText('这段正文应显示在悬笺自己的预览中。',{exact:true}).waitFor();
  assert.equal(await inlineEntry.getAttribute('title'),null);
  assert.ok(await bodyPreview.evaluate(node => {
    const rect = node.getBoundingClientRect();
    return rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight;
  }), '正文浮层不得越过事务面板');
  await shot(main,'island-body-preview');
  await main.getByRole('button',{name:'关闭正文预览',exact:true}).click();
  await boardButton('打开便签看板',main).click();
  await mode('compact');
  pass('分类位置可切换，当前分类内直接快记，正文预览不越界，打开看板自动收起');

  const categoryOrder = async () => (await state()).data.categories.map(entry => entry.id);
  await category('调整分类顺序').click();
  const projectGrip = category('拖动排序：项目跟进');
  await projectGrip.dragTo(category('便签'), {targetPosition:{x:12,y:5}});
  await wait(async () => (await categoryOrder())[0] === projectCategory, '分类拖动调整成功并保存');
  await category('上移：待办').click();
  await wait(async () => (await categoryOrder())[1] === defaults.task, '分类上移按钮生效');
  await shot(bench,'island-content-20-category-order');
  await category('完成分类排序').click();
  assert.equal(await bench.locator('.category-options').getByRole('button').first().getAttribute('aria-label'),'全部事项');
  await peek();
  const feedCategoryOrder = () => feed().getByRole('tab').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')));
  await wait(async () => (await feedCategoryOrder()).slice(0,4).join('|') === '全部|项目跟进|待办|便签', '事务岛采用看板自定义分类顺序');
  await selectFeed('待办');
  const pendingTitles = () => feed().locator('[data-feed-group=pending] .island-event > button').allTextContents();
  const inlineTitle = '分类内快记验证';
  const futureTitle = '下周安排部署';
  assert.equal((await pendingTitles())[0], futureTitle, '当前分类先用默认截止倒序');
  await boardButton('调整顺序',main).click();
  await boardButton('上移：' + inlineTitle, main).click();
  await wait(async () => (await pendingTitles())[0] === inlineTitle, '未排期事项按手动顺序提前');
  await shot(main,'island-content-21-event-order');
  await boardButton('完成排序',main).click();
  const saved = await wait(async () => {
    const current = await state();
    return current.workspace.islandOrder?.length && current.savedRevision === current.revision ? current : null;
  }, '手动顺序落盘');
  const islandOrder = saved.workspace.islandOrder;
  const savedCategoryOrder = saved.data.categories.map(entry => entry.id);
  await seedEntry('new-sorted-task','新建的远期部署','note',scheduled(30),defaults.task);
  await wait(async () => (await pendingTitles()).length >= 4, '发布排序后新增事项');
  assert.equal((await pendingTitles()).at(-1),'新建的远期部署', '新事项排在手动事项之后');
  main = await restart();
  assert.deepEqual((await state()).workspace.islandOrder,islandOrder);
  assert.deepEqual(await categoryOrder(),savedCategoryOrder);
  await peek();
  await selectFeed('待办');
  assert.equal((await pendingTitles())[0],inlineTitle);
  await boardButton('调整顺序',main).click();
  await boardButton('恢复默认排序',main).click();
  await wait(async () => (await pendingTitles())[0] === '新建的远期部署', '恢复后远期事项重新按截止倒序');
  await wait(async () => !(await state()).workspace.islandOrder?.length, '恢复默认持久化');
  await boardButton('完成排序',main).click();
  pass('分类可拖动与键盘按钮调整并共享顺序，事务岛手动优先、新项按默认排序、重启保留并能恢复默认');
};
