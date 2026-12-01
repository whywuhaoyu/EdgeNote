const assert = require('node:assert/strict');

const boardButton = (name, page) => page.getByRole('button', {name, exact:true});
const categoryIcon = control => control.locator(':scope > svg.glyph > path').getAttribute('d');

async function verifyStandaloneCategoryTags({ main, invoke, state, wait, shot, pass, report, day }) {
  const defaults = (await state()).data.defaultCategories;
  await invoke(main, 'plugin:event|emit', {event:'request-open', payload:null});
  await wait(async () => await main.getByTestId('app').getAttribute('data-mode') === 'capture', '打开独立快记');
  const title = '记录快记分类归档验证';
  const field = main.getByRole('textbox', {name:'快记内容', exact:true});
  await field.fill(title);
  const categoryButton = boardButton('快记分类',main);
  assert.equal(await categoryButton.innerText(),'便签','新建事项默认第一个便签分类');
  await categoryButton.click();
  const newCategoryDialog = main.getByRole('dialog', {name:'新建分类', exact:true});
  const categoryInput = newCategoryDialog.getByRole('textbox', {name:'分类名称', exact:true});
  const saveCategory = boardButton('保存',newCategoryDialog);
  await main.getByTestId('capture-category').getByRole('button', {name:'新建分类',exact:true}).click();
  await categoryInput.fill('便签');
  await newCategoryDialog.getByText('已有同名分类。',{exact:true}).waitFor();
  assert(!(await saveCategory.isEnabled()),'同名分类不能提交');
  const categoryName = '验收资料';
  await categoryInput.fill(categoryName);
  const newCategoryIcon = await categoryIcon(newCategoryDialog.locator('.category-name-field'));
  await shot(main,'island-content-08-capture-category');
  await saveCategory.click();
  await newCategoryDialog.waitFor({state:'hidden'});
  const added = await wait(async () => {
    const data = (await state()).data;
    return data.categories.find(category => category.name === categoryName);
  }, '快记新分类已落盘');
  assert.equal(await field.inputValue(),title,'新增分类后保留快记标题');
  await wait(async () => (await categoryButton.innerText()).includes(categoryName), '新增分类自动选中');
  assert.equal(await categoryIcon(categoryButton), newCategoryIcon, '快记分类新增时即时显示的图标与保存后相同');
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
    const group = element.closest('.paper-add-field');
    const style = getComputedStyle(group);
    const inputStyle = getComputedStyle(element);
    return {
      border:style.borderTopStyle === 'none' || style.borderTopColor === 'rgba(0, 0, 0, 0)' ? 0 : parseFloat(style.borderTopWidth),
      outline:style.outlineStyle === 'none' || style.outlineColor === 'rgba(0, 0, 0, 0)' ? 0 : parseFloat(style.outlineWidth),
      offset:parseFloat(style.outlineOffset),
      inputBorder:parseFloat(inputStyle.borderTopWidth), inputOutline:inputStyle.outlineStyle,
      inputShadow:inputStyle.boxShadow, embeddedButton:Boolean(group.querySelector('.paper-add-button')),
    };
  });
  assert.ok(focusLine.border || focusLine.outline,'快记标签键盘焦点保留可见边线');
  assert.ok(!focusLine.border || !focusLine.outline ||
    (focusLine.offset <= 0 && -focusLine.offset - focusLine.outline <= focusLine.border),
  '焦点描边和控件边线连续，没有分离的第二层边框');
  assert.equal(focusLine.inputBorder,0);
  assert.equal(focusLine.inputOutline,'none');
  assert.equal(focusLine.inputShadow,'none');
  assert.equal(focusLine.embeddedButton,true);
  report.captureTagFocusLine = focusLine;
  await shot(main,'island-content-09-tag-focus');
  await tagInput.fill('交付，验收');
  await boardButton('确认添加标签',main).click();
  await tagInput.fill('提醒');
  await tagInput.press('Enter');
  const addTag = boardButton('确认添加标签',main);
  await tagInput.fill('重点');
  await tagInput.press('Tab');
  await wait(async () => await addTag.evaluate(node => document.activeElement === node), 'Tab 到添加按钮');
  assert.equal(await addTag.isEnabled(),true,'同组切换焦点时保留待提交标签');
  await addTag.press('Enter');
  await wait(async () => await tagInput.evaluate(node => document.activeElement === node), '添加后焦点回到标签输入框');
  await boardButton('设置快记标签',main).click();
  await boardButton('存入纸笺',main).click();
  await wait(async () => {
    const snapshot = await state();
    return snapshot.savedRevision === snapshot.revision
      && snapshot.data.items.some(item => item.text === title && item.categoryId === added.id
        && item.schedule?.date === day(2) && item.schedule.time === '14:30' && item.schedule.remind
        && item.tags?.join('|') === '交付|验收|提醒|重点');
  }, '快记正文、分类、截止与提醒同时保存');
  pass('快记默认便签分类，分类新建与选择保留正文，任意分类可设截止与提醒，标签焦点单边线');
}

async function verifySidebarCreate({ main, wait, shot, pass }) {
  const newCategoryDialog = main.getByRole('dialog', {name:'新建分类', exact:true});
  const categoryInput = newCategoryDialog.getByRole('textbox', {name:'分类名称', exact:true});
  const saveCategory = boardButton('保存',newCategoryDialog);
  const field = main.getByRole('textbox', {name:'快记内容', exact:true});
  await boardButton('新建分类',main).click();
  await categoryInput.fill('会议排期');
  assert.ok(await newCategoryDialog.evaluate(dialog => {
    const rect = dialog.getBoundingClientRect();
    return rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight;
  }),'从分类栏打开时弹窗完整留在事务岛内');
  await shot(main,'island-feed-category-dialog');
  await saveCategory.click();
  await main.getByRole('tab',{name:'会议排期',exact:true,selected:true}).waitFor();
  await field.waitFor({state:'hidden'});
  await wait(async () => await boardButton('新建分类',main).evaluate(node => document.activeElement === node), '新建分类后焦点回到分类栏');
  pass('分类栏直接新建分类，仍留在事务列表，焦点回到入口');
}

module.exports = async function verifyIslandContent({
  main, bench, invoke, state, change, wait, shot, pass, probe, windowFor, restart, getPage, report, day,
}) {
  const app = () => main.getByTestId('app');
  const capsule = () => main.getByTestId('capsule');
  const boardButton = (name, page = bench) => page.getByRole('button', {name, exact:true});
  const cards = () => bench.locator('article[data-entry-id]');
  const category = name => bench.locator('.category-rail').getByRole('button', {name, exact:true});
  const categoryIcon = control => control.locator(':scope > svg.glyph > path').getAttribute('d');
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
  const peek = async (activation = 'hover') => {
    await collapse();
    if (activation === 'click') await capsule().dispatchEvent('click');
    else await capsule().dispatchEvent('mouseover', {relatedTarget:null});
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
    await bench.getByRole('group', {name:'外观对象', exact:true}).getByRole('button', {name:'纸笺岛', exact:true}).click();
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
  const grip = (page, name) => boardButton('拖动排序：' + name, page);
  const gripShown = control => control.evaluate(element => getComputedStyle(element.parentElement).opacity === '1');
  const startPointerDrag = async (page, name, sourceRow, targetRow, position = 'before', centered = false) => {
    const control = grip(page, name);
    await targetRow.scrollIntoViewIfNeeded();
    await sourceRow.scrollIntoViewIfNeeded();
    await (page === main ? control : sourceRow).hover();
    await wait(() => gripShown(control), '悬停显示拖动握柄 ' + name);
    const source = await control.boundingBox();
    const target = await targetRow.boundingBox();
    assert.ok(source && target, '拖动的源行和目标行均可见');
    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
    await page.mouse.down();
    try {
      const fraction = centered ? 0.5 : position === 'before' ? 0.22 : 0.78;
      await page.mouse.move(target.x + target.width / 2, target.y + target.height * fraction, {steps:10});
      await wait(async () => await targetRow.getAttribute('data-sort-drop') === position, '拖动显示插入位置 ' + name);
    } catch (error) {
      await page.mouse.up();
      throw error;
    }
  };

  const fixture = await state();
  assert.equal(fixture.data.settings.islandContent, 'auto', '旧库未设置时走自动模式');
  assert.deepEqual(fixture.data.categories.map(category => category.name), ['便签','待办']);
  const defaults = fixture.data.defaultCategories;
  assert.ok(defaults.note && defaults.task && defaults.note !== defaults.task,'便签和待办是独立默认分类');
  assert.equal(fixture.data.items.length, 0);
  await peek();
  await assertFrame(510,'empty');
  assert.equal(await feedTab('全部').getAttribute('aria-selected'),'true');
  await feed().getByRole('heading',{name:'还没有纸笺',exact:true}).waitFor();
  await shot(main,'island-content-01-empty-hover');
  await collapse();
  pass('空库第一次悬停保持 576×510 的默认面板尺寸');

  await seedEntry('recent-note','发布回顾摘要\n补充本周事项。','note');
  await seedEntry('backlog-task','未排期的接口验收','task',null,defaults.note);
  await seedEntry('future-task','下周安排部署','note',scheduled(7),defaults.task);

  await invoke(main, 'open_workbench', {section:'today'});
  await bench.getByRole('heading', {name:'今日纸笺', exact:true}).waitFor();
  await countIn('全部纸笺',0);
  await countIn('便签',0);
  await countIn('待办',0);
  assert.equal(await cards().count(),0);
  await shot(bench,'island-content-02-today');
  await boardButton('查看纸笺看板').click();
  await wait(async () => await cards().count() === 3, '便签看板可见便签、未排期与未来任务');
  await countIn('全部纸笺',3);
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
  const iconLabels = ['便签', '待办', '项目跟进'];
  const workbenchCategoryIcons = await Promise.all(iconLabels.map(name => categoryIcon(category(name))));
  assert.equal(new Set(workbenchCategoryIcons).size, iconLabels.length, '便签、待办和项目各有图标');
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
  assert.deepEqual(await Promise.all(iconLabels.map(name => categoryIcon(feedTab(name)))), workbenchCategoryIcons,
    '事务岛与工作台使用相同的分类图标');
  pass('便签、待办、项目跟进的图标各异，工作台与事务岛一致');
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
  const list = feed().getByRole('tabpanel', {name:'便签', exact:true}).locator('.island-feed-scroll');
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
  const boardLink = () => main.locator('header.island-feed-head').getByRole('button', {name:'打开纸笺中心', exact:true});
  await boardLink().hover();
  assert.ok(!(await boardLink().evaluate(element => getComputedStyle(element).textDecorationLine)).includes('underline'),
    '看板入口悬停没有下划线');
  await shot(main,'island-content-06-task-list');
  await selectFeed('项目跟进');
  await assertFrame(510,'list');
  const complete = (verb, title) => feed().getByRole('checkbox',{name:`${verb}：${title}`,exact:true});
  await complete('完成纸笺','确认今日交付').click();
  const completed = () => feed().getByLabel('已完成',{exact:true});
  await completed().getByRole('button',{name:'确认今日交付',exact:true}).waitFor();
  assert.equal(await feed().getByLabel('未完成',{exact:true}).count(),0);
  assert.ok((await state()).data.items.find(item => item.id === 'today-task').done);
  await shot(main,'island-content-13-completed');
  await complete('撤销完成','确认今日交付').click();
  await feed().getByLabel('未完成',{exact:true}).getByRole('button',{name:'确认今日交付',exact:true}).waitFor();
  assert.equal(await completed().count(),0);
  await boardLink().click();
  await mode('compact');
  await bench.getByRole('heading',{name:'项目跟进',exact:true}).waitFor();
  assert.equal(await cards().count(),1);
  pass('悬停可切换默认分类与自定义分类，长列表可滚动；自定义分类中的旧便签能完成、撤销并打开同分类看板');

  const boardEntry = bench.locator('article[data-entry-id=today-task]');
  await boardEntry.getByRole('checkbox',{name:'完成本次：确认今日交付',exact:true}).click();
  const boardUndo = boardEntry.getByRole('button',{name:'撤销此项完成：确认今日交付',exact:true});
  await boardUndo.waitFor();
  assert.equal(await boardEntry.locator('.entry-completed-status').innerText(),'已完成');
  await bench.getByRole('button',{name:'筛选纸笺',exact:true}).click();
  const doneFilters = bench.getByRole('dialog',{name:'筛选纸笺',exact:true});
  await doneFilters.getByText('已完成',{exact:true}).click();
  await doneFilters.getByRole('button',{name:'应用筛选',exact:true}).click();
  await boardUndo.waitFor();
  await bench.locator('.workbench-heading').getByText('共 1 项',{exact:true}).waitFor();
  await shot(bench,'island-content-16-board-completed');
  await boardUndo.click();
  await boardEntry.waitFor({state:'hidden'});
  await bench.locator('.workbench-heading').getByText('共 0 项',{exact:true}).waitFor();
  pass('工作台同一事项可勾选完成，在已完成筛选中可见并撤销，筛选结果计数同步更新');

  await collapse();
  await selectAppearance();
  await selectContent('指定分类','category');
  await bench.getByRole('combobox',{name:'纸笺岛展示分类',exact:true}).selectOption(defaults.note);
  await wait(async () => (await state()).data.settings.islandCategoryId === defaults.note, '指定显示便签分类已保存');
  const widthSettings = (await state()).data.settings;
  await change(main, {type:'setSettings', settings:{...widthSettings, islandExpandTrigger:'click'}});
  await collapse();
  const sizeSlider = () => bench.getByRole('slider',{name:'顶部胶囊宽度',exact:true});
  const compactWidth = async width => {
    let actual;
    try {
      await wait(async () => {
        const frame = windowFor('悬笺 EdgeNote');
        actual = { frame, mode: await app().getAttribute('data-mode') };
        return frame && frame.width === Math.round(width * frame.dpi / 96) && actual.mode === 'compact';
      }, '原生顶部胶囊宽度 ' + width);
    } catch (error) {
      throw Error(`${error.message}，实测 ${JSON.stringify(actual)}`, { cause: error });
    }
  };
  for (const width of [360,880]) {
    await sizeSlider().fill(String(width));
    await wait(async () => {
      const snapshot = await state();
      return snapshot.data.settings.islandWidth === width && snapshot.savedRevision === snapshot.revision;
    }, '胶囊宽度保存 ' + width);
    await compactWidth(width);
  }
  for (const [label, key, value] of [['侧边收起条长度数值','islandSideLength',164], ['纸笺面板高度数值','islandPanelHeight',620]]) {
    if (key === 'islandPanelHeight') await bench.getByRole('group', {name:'外观对象',exact:true}).getByRole('button', {name:'纸笺面板',exact:true}).click();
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
  await peek('click');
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
  await peek('click');
  await assertFrame(620,'current');
  await main.getByRole('button', {name:'发布回顾摘要',exact:true}).waitFor();
  await invoke(main, 'open_workbench', {section:'settings'});
  bench = await getPage('workbench');
  await selectAppearance();
  assert.equal(await contentRadio('指定分类').isChecked(),true);
  assert.equal(await sizeSlider().inputValue(),'880');
  pass('顶部胶囊宽度、侧边收起长度与展开高度均驱动原生窗口，指定分类和三项尺寸在重启后保留');

  await collapse();
  await change(main, {type:'setSettings', settings:{...(await state()).data.settings, islandExpandTrigger:widthSettings.islandExpandTrigger ?? 'hover'}});
  await verifyStandaloneCategoryTags({ main, invoke, state, wait, shot, pass, report, day });
  const field = main.getByRole('textbox', {name:'快记内容', exact:true});
  const categoryButton = boardButton('快记分类',main);

  const upcoming = new Date(Date.now() + 45 * 60_000);
  const upcomingDay = upcoming.getDate() === new Date().getDate() ? day() : day(1);
  await change(main, {type:'saveEntry', id:'deadline-soon', text:'核对即将到期的合同', kind:'task', categoryId:defaults.note,
    schedule:{date:upcomingDay,time:upcoming.toTimeString().slice(0,5),repeat:'none',remind:false}, priority:'urgent', expectedRevision:null});
  await seedEntry('deadline-today','今天交付周报','task',{date:day(),time:null,repeat:'none',remind:false},defaults.note);
  await seedEntry('deadline-expired','昨日截止的资料','task',scheduled(-1),defaults.note);
  await peek();
  const deadlineRow = text => main.locator('.island-event').filter({has:feedEntry(text)});
  const urgentDeadline = deadlineRow('核对即将到期的合同').locator('.island-deadline-label').filter({hasText:'即将到期'});
  await urgentDeadline.waitFor();
  assert.equal(await urgentDeadline.getAttribute('title'),'即将到期 · 紧急');
  await deadlineRow('今天交付周报').getByText('今日',{exact:true}).waitFor();
  await deadlineRow('昨日截止的资料').getByText('已逾期',{exact:true}).waitFor();
  const ordered = await feed().locator('[data-feed-group=pending] .island-event > button').allTextContents();
  assert.ok(ordered.indexOf('今天交付周报') < ordered.indexOf('昨日截止的资料'), '较晚截止排在前面');
  assert.ok(ordered.indexOf('昨日截止的资料') < ordered.indexOf('发布回顾摘要'), '无截止排到最后');
  await shot(main,'island-content-19-deadlines');
  await deadlineRow('昨日截止的资料').getByRole('checkbox').click();
  await deadlineRow('昨日截止的资料').getByRole('checkbox',{name:'撤销完成：昨日截止的资料',exact:true}).waitFor();
  assert.equal(await deadlineRow('昨日截止的资料').getAttribute('data-deadline'),null);
  assert.equal(await deadlineRow('昨日截止的资料').locator('.order-grip').count(),0,'已完成分组没有拖动手柄');
  pass('今日、临近到期与逾期分别展示，紧急等级可与期限标记并存，完成后不再标为逾期');

  const placements = () => feed().locator('.island-feed-layout');
  for (const [placement, orientation] of [['top','horizontal'], ['right','vertical'], ['left','vertical']]) {
    const {data:{settings}} = await state();
    await change(main, {type:'setSettings',settings:{...settings,islandCategoryPlacement:placement}});
    await wait(async () => await placements().getAttribute('data-category-placement') === placement, '切换分类位置 ' + placement);
    assert.equal(await feed().getByRole('tablist').getAttribute('aria-orientation'),orientation);
    await shot(main,'island-category-'+placement);
  }
  await verifySidebarCreate({ main, wait, shot, pass });
  await selectFeed('待办');
  const futureEntry = feedEntry('下周安排部署');
  await futureEntry.waitFor();
  await boardButton('快记',main).click();
  await mode('peek');
  const inlineDraft = '分类内快记验证\n这段正文应显示在悬笺自己的预览中。';
  await field.fill(inlineDraft);
  assert.equal(await categoryButton.innerText(),'待办');
  await futureEntry.waitFor({state:'hidden'});
  await boardButton('快记截止',main).click();
  const draftDate = main.getByLabel('快记截止日期',{exact:true});
  const draftTime = main.getByLabel('快记截止时间',{exact:true});
  assert.equal(await draftDate.inputValue(),day(0),'新建快记默认今天全天');
  assert.equal(await draftTime.inputValue(),'');
  const sample = '明天下午3点提醒同事帮我取件';
  const beforeRecognition = (await state()).data.items;
  await field.fill(sample);
  assert.equal(await draftDate.inputValue(),day(1),'输入自然语言时预填提取的日期');
  assert.equal(await draftTime.inputValue(),'15:00','输入自然语言时预填提取的时间');
  assert.deepEqual((await state()).data.items,beforeRecognition,'预填排期不会创建事项或提醒');
  await shot(main,'island-inline-recognized-time');
  await draftDate.fill(day(2));
  await draftTime.fill('16:20');
  await field.fill(inlineDraft);
  assert.equal(await draftDate.inputValue(),day(2),'手动排期不被文字变化覆盖');
  assert.equal(await draftTime.inputValue(),'16:20');
  await shot(main,'island-inline-capture');
  await boardButton('取消',main).click();
  await futureEntry.waitFor();
  await field.waitFor({state:'hidden'});
  await boardButton('快记',main).click();
  assert.equal(await field.inputValue(),inlineDraft);
  assert.equal(await categoryButton.innerText(),'待办');
  await boardButton('快记截止',main).click();
  assert.equal(await draftDate.inputValue(),day(2));
  assert.equal(await draftTime.inputValue(),'16:20');
  await boardButton('清除安排',main).click();
  await field.fill(sample);
  await boardButton('取消',main).click();
  await field.waitFor({state:'hidden'});
  assert.equal((await state()).data.drafts['island-capture'].captureDateCleared,true,'显式清除安排随草稿保存');
  await boardButton('快记',main).click();
  await boardButton('快记截止',main).click();
  assert.equal(await draftDate.inputValue(),'','重开草稿后显式清除仍优先于识别与今天默认');
  assert.equal(await draftTime.inputValue(),'');
  await field.fill(inlineDraft);
  await boardButton('存入纸笺',main).click();
  const inlineEntry = feedEntry('分类内快记验证');
  await inlineEntry.waitFor();
  const savedInline = (await state()).data.items.find(item => item.text.startsWith('分类内快记验证'));
  assert.equal(savedInline.categoryId,defaults.task);
  assert.equal(savedInline.schedule ?? null,null,'显式无排期保存为无截止日期');
  pass('面板快记默认今天全天，提取明天下午的时刻，手动修改和清除安排均随草稿保留');
  await inlineEntry.hover();
  const bodyPreview = main.getByRole('complementary',{name:'纸笺正文预览'});
  await bodyPreview.getByText('这段正文应显示在悬笺自己的预览中。',{exact:true}).waitFor();
  assert.equal(await inlineEntry.getAttribute('title'),null);
  assert.equal(await bodyPreview.getByRole('button',{ name:'调整排期',exact:true }).count(), 0);
  assert.ok(await bodyPreview.evaluate(node => {
    const rect = node.getBoundingClientRect();
    return rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight;
  }), '正文浮层不得越过事务面板');
  await shot(main,'island-body-preview');
  await main.getByRole('button',{name:'关闭正文预览',exact:true}).click();
  const read = boardButton('查看正文：分类内快记验证',main);
  await read.click();
  const reader = main.getByRole('dialog',{ name:'分类内快记验证',exact:true });
  await reader.getByRole('button',{ name:'调整排期',exact:true }).waitFor();
  await reader.getByRole('button',{ name:'编辑正文',exact:true }).waitFor();
  await shot(main,'island-body-reader');
  await main.keyboard.press('Escape');
  await reader.waitFor({ state:'hidden' });
  assert.ok(await read.evaluate(node => node === document.activeElement),'主动阅读层关闭后焦点返回查看正文');
  await boardLink().click();
  await mode('compact');
  pass('分类位置可切换，快记独立显示并保留草稿；悬停预览不越界，主动阅读关闭后返回焦点，打开看板自动收起');

  const categoryOrder = async () => (await state()).data.categories.map(entry => entry.id);
  const visibleCategoryOrder = () => bench.locator('.category-order-row').evaluateAll(rows => rows.map(row => row.dataset.orderId));
  const categoryRow = name => bench.locator('.category-order-row').filter({has:boardButton(name)});
  assert.equal(await category('调整分类顺序').count(),0,'分类标题不再占用旧排序入口');
  assert.match(await bench.locator('.category-overview').innerText(), /^\d+ 个分类$/);
  await bench.mouse.move(1,1);
  assert.equal(await gripShown(grip(bench,'项目跟进')),false,'平时隐藏分类拖动握柄');
  await startPointerDrag(bench,'项目跟进',categoryRow('项目跟进'),categoryRow('便签'));
  try { await shot(bench,'island-content-20-category-order'); }
  finally { await bench.mouse.up(); }
  await wait(async () => (await categoryOrder())[0] === projectCategory && (await visibleCategoryOrder())[0] === projectCategory, '常态分类拖动调整成功并保存');
  assert.deepEqual((await visibleCategoryOrder()).slice(0,3),[projectCategory,defaults.note,defaults.task]);
  await startPointerDrag(bench,'便签',categoryRow('便签'),categoryRow('待办'),'after',true);
  await bench.mouse.up();
  await wait(async () => (await categoryOrder())[1] === defaults.task && (await visibleCategoryOrder())[1] === defaults.task, '拖到相邻分类正中也能跨行调整');
  assert.deepEqual((await visibleCategoryOrder()).slice(0,3),[projectCategory,defaults.task,defaults.note]);
  await bench.mouse.move(1,1);
  await category('待办').focus();
  await bench.keyboard.press('Tab');
  assert.ok(await gripShown(grip(bench,'待办')), '键盘聚焦行末手柄时显示');
  await bench.keyboard.press('ArrowUp');
  await wait(async () => (await categoryOrder())[0] === defaults.task, '键盘可向上调整分类');
  await grip(bench,'待办').press('ArrowDown');
  await wait(async () => (await categoryOrder())[0] === projectCategory, '键盘可向下恢复分类');
  assert.equal(await bench.locator('.category-order-row :is(.order-up, .order-down)').count(),0,'分类行不显示上下箭头');
  assert.equal(await bench.locator('.category-options').getByRole('button').first().getAttribute('aria-label'),'全部纸笺');
  await peek();
  const feedCategoryOrder = () => feed().getByRole('tab').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')));
  await wait(async () => (await feedCategoryOrder()).slice(0,4).join('|') === '全部|项目跟进|待办|便签', '事务岛采用看板自定义分类顺序');
  await selectFeed('待办');
  const pendingTitles = () => feed().locator('[data-feed-group=pending] .island-event > button').allTextContents();
  const inlineTitle = '分类内快记验证';
  const futureTitle = '下周安排部署';
  assert.equal((await pendingTitles())[0], futureTitle, '当前分类先用默认截止倒序');
  await change(main, {type:'setCurrent', id:'future-task'});
  const compactTitle = () => capsule().locator('.island-capsule-text').textContent();
  const expectCompactFirst = async title => {
    await collapse();
    await wait(async () => await compactTitle() === title, '收起显示首项 ' + title);
  };
  await expectCompactFirst(futureTitle);
  await peek();
  await main.mouse.move(1,1);
  assert.equal(await gripShown(grip(main,inlineTitle)),false,'平时隐藏事项拖动握柄');
  const beginEventDrag = (from, to, position = 'before', centered = false) =>
    startPointerDrag(main,from,deadlineRow(from),deadlineRow(to),position,centered);
  await beginEventDrag(inlineTitle,futureTitle,'before',true);
  try { await shot(main,'island-content-21-event-order'); }
  finally { await main.mouse.up(); }
  await wait(async () => (await pendingTitles())[0] === inlineTitle, '直接拖动后未排期事项按手动顺序提前');
  await expectCompactFirst(inlineTitle);
  assert.equal(await capsule().locator('.island-deadline-countdown').count(),0,'无截止首项不借用其他事项的倒计时');
  await shot(main,'island-content-22-compact-first');
  await main.locator('.island-compact-done').dispatchEvent('click');
  await wait(async () => (await state()).data.items.some(item => item.text.startsWith(inlineTitle) && item.done), '收起完成的是手动首项');
  assert.equal((await state()).data.items.find(item => item.id === 'future-task').done, false, '原当前事项不受首项完成影响');
  await expectCompactFirst(futureTitle);
  await peek();
  await feed().getByRole('checkbox',{name:'撤销完成：' + inlineTitle,exact:true}).click();
  await wait(async () => (await pendingTitles())[0] === inlineTitle, '撤销完成后恢复原手动首项');
  await beginEventDrag(futureTitle,inlineTitle);
  await main.keyboard.press('Escape');
  await main.mouse.up();
  assert.equal(await deadlineRow(inlineTitle).getAttribute('data-sort-drop'),null,'Esc 取消显示落点');
  assert.equal((await pendingTitles())[0], inlineTitle, '取消拖动保留上次已保存顺序');
  assert.equal(await boardButton('调整顺序',main).count(),0);
  assert.equal(await feed().getByText('手动优先', {exact:true}).count(),0);
  assert.equal(await feed().locator(':is(.order-up, .order-down)').count(),0,'事项行不显示上下箭头');
  await grip(main,inlineTitle).press('ArrowDown');
  await wait(async () => (await pendingTitles())[0] === futureTitle, '握柄接收键盘下方向键');
  await grip(main,inlineTitle).press('ArrowUp');
  await wait(async () => (await pendingTitles())[0] === inlineTitle, '握柄接收键盘上方向键');

  const timedFixture = (minutesAhead, remind) => {
    const now = new Date();
    const at = new Date(now.getTime() + minutesAhead * 60_000);
    at.setSeconds(0,0);
    return { at, schedule:{date:day(at.getDate() === now.getDate() ? 0 : 1),
      time:at.toTimeString().slice(0,5), repeat:'none', remind} };
  };
  const timedTitle = '检查当前首项倒计时：验证较长的事务标题能否正确省略';
  const reminderTitle = '另一事项的独立提醒';
  const due = timedFixture(47,false);
  const reminder = timedFixture(33,true);
  await seedEntry('sorting-current-deadline',timedTitle,'task',due.schedule,defaults.task);
  await seedEntry('sorting-other-reminder',reminderTitle,'task',reminder.schedule,defaults.task);
  await deadlineRow(timedTitle).hover();
  assert.equal(await gripShown(grip(main,timedTitle)), false, '鼠标在事项正文上时仍隐藏拖柄');
  await grip(main,timedTitle).hover();
  await wait(() => gripShown(grip(main,timedTitle)), '右侧区域显示拖柄');
  const aligned = await deadlineRow(timedTitle).evaluate(row => {
    const middle = selector => {
      const box = row.querySelector(selector).getBoundingClientRect();
      return box.top + box.height / 2;
    };
    return Math.abs(middle('.island-event-labels') - middle('.order-grip'));
  });
  assert(aligned <= 2, '事项操作区与排序手柄垂直居中');
  await shot(main,'island-content-21b-order-alignment');
  await beginEventDrag(timedTitle,inlineTitle);
  await main.mouse.up();
  await wait(async () => (await pendingTitles())[0] === timedTitle, '定时事项拖到首位');
  const assertFirstCountdown = async () => {
    await expectCompactFirst(timedTitle);
    const timer = capsule().locator('.island-deadline-countdown');
    await timer.waitFor();
    assert.equal(await timer.getAttribute('datetime'),due.at.toISOString(),'倒计时的截止时间属于排序首项');
    assert.equal(await capsule().locator('time').count(),1,'收起只有一个时间');
    assert.doesNotMatch(await capsule().innerText(),new RegExp(reminderTitle));
    const firstText = await timer.innerText();
    assert.match(firstText,/^还有\s+\d{2}:\d{2}$/);
    const later = await wait(async () => {
      const value = await timer.innerText();
      return value !== firstText ? value : null;
    },'当前首项倒计时随时间递减');
    assert.ok(later < firstText, '倒计时重新读数应变小');
    return { title:timedTitle, at:await timer.getAttribute('datetime'), firstText,later };
  };
  const countdownBeforeRestart = await assertFirstCountdown();
  await shot(main,'island-content-26-first-deadline');
  const capsuleSettings = (await state()).data.settings;
  await change(main,{type:'setSettings',settings:{...capsuleSettings,islandWidth:320}});
  await compactWidth(320);
  const progressLayout = await wait(() => capsule().evaluate(button => {
    if (innerWidth !== 320) return null;
    const surface = button.parentElement.getBoundingClientRect();
    const indicator = button.querySelector('.island-capsule-indicator').getBoundingClientRect();
    const progress = button.querySelector('.island-capsule-progress').getBoundingClientRect();
    const fill = button.querySelector('.island-capsule-progress > i').getBoundingClientRect();
    const title = button.querySelector('.island-capsule-text');
    const timer = button.querySelector('time').getBoundingClientRect();
    const done = button.parentElement.querySelector('.island-compact-done').getBoundingClientRect();
    return { left:indicator.left - surface.left, textGap:title.getBoundingClientRect().left - indicator.right,
      centered:Math.abs(progress.top + progress.height / 2 - surface.top - surface.height / 2) <= 1,
      fill:fill.width, track:progress.width,
      titleEllipsized:title.scrollWidth > title.clientWidth && getComputedStyle(title).textOverflow === 'ellipsis',
      timerClearsDone:timer.right < progress.left && progress.right < done.left && done.right < surface.right };
  }), '最窄宽度下的 WebView 与原生胶囊同步');
  assert.ok(progressLayout.left >= 11 && progressLayout.textGap >= 6, '状态点与胶囊边缘和标题之间有留白');
  assert.ok(progressLayout.centered && progressLayout.fill > 0 && progressLayout.fill < progressLayout.track, '倒计时线性进度有部分填充');
  assert.ok(progressLayout.titleEllipsized && progressLayout.timerClearsDone,'长标题省略，倒计时、进度与完成按钮均可见');
  report.compactProgressLayout = progressLayout;
  await shot(main,'island-content-26b-compact-progress-narrow');
  await change(main,{type:'setSettings',settings:capsuleSettings});
  pass('最窄顶部胶囊中的状态点与横向进度居中，首项倒计时和完成按钮保留');
  await peek();
  const reminderPreview = feed().locator('.island-reminder-preview');
  await reminderPreview.getByText(reminderTitle,{exact:true}).waitFor();
  assert.equal(await reminderPreview.locator('time').getAttribute('datetime'),reminder.at.toISOString());
  const {data:{settings}} = await state();
  await change(main,{type:'setSettings',settings:{...settings,islandCategoryId:defaults.task}});
  const saved = await wait(async () => {
    const current = await state();
    return current.workspace.islandOrder?.includes('sorting-current-deadline') &&
      current.data.settings.islandCategoryId === defaults.task && current.savedRevision === current.revision ? current : null;
  }, '手动顺序与选择分类落盘');
  const islandOrder = saved.workspace.islandOrder;
  const savedCategoryOrder = saved.data.categories.map(entry => entry.id);
  await seedEntry('new-sorted-task','新建的远期部署','note',scheduled(30),defaults.task);
  const expectedPending = await wait(async () => {
    const items = await pendingTitles();
    return items.includes('新建的远期部署') ? items : null;
  }, '手动排序后新增事项');
  assert.equal(expectedPending.at(-1),'新建的远期部署', '新事项排在手动事项之后');
  main = await restart();
  assert.deepEqual((await state()).workspace.islandOrder,islandOrder);
  assert.deepEqual(await categoryOrder(),savedCategoryOrder);
  const countdownAfterRestart = await assertFirstCountdown();
  await invoke(main,'open_workbench',{section:'all'});
  bench = await getPage('workbench');
  await wait(async () => (await visibleCategoryOrder()).join('|') === savedCategoryOrder.join('|'), '重启后工作台显示原分类顺序');
  await shot(bench,'island-content-27-category-order-restarted');
  await peek();
  await selectFeed('待办');
  assert.deepEqual(await pendingTitles(),expectedPending,'重启后事务面板的可见顺序保持一致');
  report.islandOrderAfterRestart = { categoryIds:savedCategoryOrder, itemTitles:expectedPending,
    countdownBeforeRestart, countdownAfterRestart, separateReminder:reminderTitle };
  await shot(main,'island-content-28-event-order-restarted');
  await boardButton('纸笺面板工具',main).click();
  await boardButton('恢复默认排序',main).click();
  await wait(async () => (await pendingTitles())[0] === '新建的远期部署', '恢复后远期事项重新按截止倒序');
  await wait(async () => !(await state()).workspace.islandOrder?.length, '恢复默认持久化');
  await expectCompactFirst('新建的远期部署');
  pass('真实鼠标拖动改变两处顺序，事务面板右侧悬停才显示对齐的拖柄，取消、键盘移动和工具菜单恢复默认可用');
  pass('拖动首项后只显示该项正在递减的倒计时，其他提醒仅在展开面板显示；重启后两处界面顺序和首项倒计时保留');

  const oldName = '超过新上限也保留的分类名称示例';
  await change(main,{type:'saveCategory', id:'category-name-legacy', name:oldName});
  await invoke(main,'open_workbench',{section:'settings'});
  bench = await getPage('workbench');
  await bench.getByRole('tab',{name:'通用',exact:true}).click();
  const nameLimit = bench.getByRole('spinbutton',{name:'分类名称字数上限',exact:true});
  await nameLimit.fill('4');
  await nameLimit.press('Enter');
  await wait(async () => (await state()).data.settings.categoryNameLimit === 4, '分类名称上限持久化');
  await shot(bench,'island-content-24-category-name-limit');
  await invoke(main,'open_workbench',{section:'all'});
  const oldLabel = category(oldName).locator('.category-label');
  await oldLabel.waitFor();
  assert.deepEqual(await oldLabel.evaluate(node => {
    const style = getComputedStyle(node);
    return [style.whiteSpace, style.textOverflow, node.scrollWidth > node.clientWidth];
  }),['nowrap','ellipsis',true], '长分类省略显示，完整名称仍可访问');
  await category('新建分类').click();
  const form = bench.locator('.category-form');
  const fieldName = form.getByRole('textbox',{name:'分类名称',exact:true});
  const nameFieldIcon = () => categoryIcon(form.locator('.category-name-field'));
  const saveName = form.getByRole('button',{name:'保存',exact:true});
  await fieldName.fill('超过四字不得保存');
  assert(await saveName.isDisabled());
  await fieldName.fill('灵感');
  const ideasIcon = await nameFieldIcon();
  await fieldName.fill('重复任务');
  assert.notEqual(await nameFieldIcon(), ideasIcon, '分类名称从灵感改为重复任务时即时更新图标');
  await fieldName.fill('研测分类');
  const previewIcon = await nameFieldIcon();
  await saveName.click();
  const createdCategory = await wait(async () => (await state()).data.categories.find(value => value.name === '研测分类'), '四字分类已创建');
  assert.equal(await categoryIcon(category('研测分类')), previewIcon, '工作台分类实时图标与保存后相同');
  pass('工作台和快记的分类图标随输入显示，保存后沿用相同图标');
  const categoryActions = boardButton('分类操作：研测分类');
  await categoryActions.click();
  const deleteCategory = bench.getByRole('menu',{name:'研测分类的分类操作',exact:true})
    .getByRole('menuitem',{name:'删除分类',exact:true});
  await deleteCategory.waitFor();
  assert(await deleteCategory.isEnabled(),'空分类可以删除');
  await bench.keyboard.press('Escape');
  await seedEntry('archived-category-entry','归档分类切换验收','note',null,createdCategory.id);
  await categoryActions.click();
  await wait(() => deleteCategory.isDisabled(),'尚有未归档事项时不能删分类');
  await bench.keyboard.press('Escape');
  await change(main,{type:'setArchived',id:'archived-category-entry',archived:true});
  await categoryActions.click();
  await wait(() => deleteCategory.isEnabled(),'分类只剩归档事项时可删除');
  await deleteCategory.click();
  await bench.getByRole('dialog',{name:'删除分类「研测分类」',exact:true}).getByRole('button',{name:'删除分类',exact:true}).click();
  await wait(async () => !(await categoryOrder()).includes(createdCategory.id),'分类已删除');
  await category('归档').click();
  const archivedEntry = bench.locator('[data-entry-id=archived-category-entry]');
  assert.equal(await archivedEntry.locator('.entry-category').textContent(),'归档');
  await archivedEntry.locator('.entry-open').click();
  const archiveLabel = bench.locator('.workbench-editor .entry-archive-category');
  assert.equal(await archiveLabel.textContent(),'归档');
  await shot(bench,'island-content-25-fixed-archive-category');
  await change(main,{type:'setArchived',id:'archived-category-entry',archived:false});
  assert.equal((await state()).data.items.find(item => item.id === 'archived-category-entry').categoryId,defaults.note);
  pass('分类设置名称长度、长名称单行省略、删除空分类与归档归属固定均验证');

  const dailyTitle = '核对每日交接表';
  await seedEntry('panel-recurring',dailyTitle,'task',{date:day(1), time:'10:00', repeat:'daily', remind:true}, projectCategory);
  await peek();
  await selectFeed('项目跟进');
  const recurring = deadlineRow(dailyTitle);
  assert.equal(await recurring.locator('time').getAttribute('datetime'), day(1) + 'T10:00');
  await recurring.getByRole('checkbox').click();
  await wait(async () => {
    const item = (await state()).data.items.find(entry => entry.id === 'panel-recurring');
    return !item.done && item.completedDates.includes(day(1)) &&
      await recurring.locator('time').getAttribute('datetime') === day(2) + 'T10:00';
  }, '重复事项仅完成当前期，列表显示下一期');
  const nextReminder = feed().locator('.island-reminder-preview');
  await nextReminder.getByText(dailyTitle, {exact:true}).waitFor();
  assert.equal(await nextReminder.locator('time').getAttribute('datetime'), new Date(day(2) + 'T10:00').toISOString());
  pass('纸笺面板完成重复事项的一期后，列表和下个提醒都转到下一天同一时刻');
};

module.exports.verifyCategoryTags = async function verifyCategoryTags(context) {
  const { main, bench, state, change, wait, pass, shot } = context;
  const { data: { settings } } = await state();
  await change(main, { type: 'setSettings', settings: { ...settings, dock: 'right', islandExpandTrigger: 'click' } });
  const app = main.getByTestId('app');
  await wait(async () => (await app.getAttribute('class')).includes('dock-right'), '事务岛停靠右侧');
  await verifyStandaloneCategoryTags(context);
  await wait(async () => await app.getAttribute('data-mode') === 'peek', '保存快记后打开事务列表');
  await verifySidebarCreate(context);
  const boardLink = main.locator('header.island-feed-head').getByRole('button', { name: '打开纸笺中心', exact: true });
  await shot(main, 'island-feed-panel-header');
  await boardLink.click();
  await wait(async () => await app.getAttribute('data-mode') === 'compact', '打开纸笺中心时收起快捷面板');
  await bench.getByRole('heading', { name: '会议排期', exact: true }).waitFor();
  pass('快捷面板标题栏的纸笺中心按钮打开所选分类');
};
