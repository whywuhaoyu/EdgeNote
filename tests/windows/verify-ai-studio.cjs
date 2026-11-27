const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { isolatedSnapshotPath, withSnapshotSharingFailure } = require('./verify-v3-paper.cjs');

module.exports = async function verifyAiStudio({ main, bench, invoke, state, wait, shot, pass, restart, getPage, run, getPid, probe, windowFor }) {
  const provider = 'glm';
  const testKey = 'edgenote-isolated-' + randomUUID();
  const visibleTab = (page, name) => page.getByRole('tab', { name, exact: true });
  const button = (page, name) => page.getByRole('button', { name, exact: true });
  const getStatus = async page => (await invoke(page, 'get_ai_providers')).find(item => item.id === provider).credentialSaved;
  const chooseFile = async (studio, name, title, file, save = false) => {
    const pressed = button(studio, name).click();
    pressed.catch(() => {});
    await wait(() => {
      const result = spawnSync('python', [path.join(__dirname, 'select-owned-file.py'), String(getPid()), title, file,
        ...(save ? ['--save'] : [])], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      if (result.status === 2) return false;
      assert.equal(result.status, 0, result.error?.message || result.stderr);
      return true;
    }, '隔离原生文件选择器 ' + title, 10000);
    await pressed;
  };
  let credentialPage = bench;
  const providers = await invoke(bench, 'get_ai_providers');
  assert.deepEqual(providers.map(item => item.id).sort(), ['deepseek', 'glm', 'moonshot', 'openai', 'siliconflow']);
  assert(providers.every(item => new Set(item.models.map(model => model.id)).size >= 2));
  assert.equal(await getStatus(bench), false, '使用独立测试资料库和独立凭据标识');
  try {
    await visibleTab(bench, 'AI').click();
    await bench.getByRole('combobox', { name: '模型服务' }).selectOption(provider);
    const models = providers.find(item => item.id === provider).models;
    const model = bench.getByRole('combobox', { name: '模型', exact: true });
    await model.selectOption(':custom');
    await bench.getByRole('textbox', { name: '自定义模型名称' }).fill('glm-test/custom-model');
    await button(bench, '使用此模型').click();
    await bench.getByText('模型已选定。', { exact: true }).waitFor();
    await model.selectOption(models[1].id);
    const key = bench.getByLabel('接口密钥', { exact: true });
    await key.fill(testKey);
    await button(bench, '保存密钥').click();
    await bench.getByText('已保存密钥', { exact: true }).waitFor();
    assert.equal(await key.inputValue(), '', '保存后密钥输入框清空');
    assert.equal(await getStatus(bench), true);
    await shot(bench, 'ai-settings-credential');
    await bench.reload();
    await bench.locator('.workbench').waitFor();
    await invoke(main, 'open_workbench', { section: 'settings' });
    await visibleTab(bench, 'AI').click();
    await bench.getByText('已保存密钥', { exact: true }).waitFor();
    assert.equal(await bench.getByRole('combobox', { name: '模型服务' }).inputValue(), provider);
    assert.equal(await model.inputValue(), models[1].id);
    assert.equal(await key.inputValue(), '');
    assert(!(JSON.stringify(await state()).includes(testKey)));
    assert(await bench.evaluate(secret => !Object.values(localStorage).some(value => value.includes(secret)), testKey));
    pass('五个云服务、模型预设和手动模型可使用，隔离 Windows 凭据真实写入，重载后模型与密钥状态保留，资料和 Web 存储无密钥');

    const legacyColors = { paper: '#F1ECE1', ink: '#202C26', button: '#224C41', buttonText: '#FFFFFF' };
    const legacyTheme = { id: 'legacy-theme', name: '旧纸四颜色', colors: legacyColors };
    const original = await state();
    const oldTheme = await invoke(bench, 'apply_operation', { generation: original.generation, operation: {
      type: 'setSettings', settings: { ...original.data.settings, namedPalettes: [legacyTheme] },
    } });
    assert.ok(oldTheme.applied, '四字段旧配色可继续保存');
    const color = { ...legacyColors, surface: '#FBF7EF', muted: '#4A5952', accent: '#35546D', border: '#A7B6BA',
      control: '#FFFEFA', controlBorder: '#526660', hover: '#E2EBE7', selected: '#D2E2DF', focus: '#54275F',
      checked: '#492E67', checkedText: '#FFFFFF', success: '#245241', warning: '#714219', danger: '#7B3137' };
    const suggestions = [
      '以旧纸和松针为灵感，背景用暖白，侧栏和卡片稍浅，正文用深松墨，辅助文字用灰绿。主按钮用深绿和白字，次按钮及链接用稳重蓝绿。输入框、下拉与关闭的开关保留浅色底和清楚边线，开启、复选勾与滑杆进度沿用松绿。悬停略加浅绿，选中加深，焦点用清晰描边。完成、临期和逾期采用可区分的绿、赭、红，弱化大面积高饱和度。',
      '以雨后松林为灵感，窗口用柔和灰白，侧栏、卡片和弹窗提高一层明度。正文与标题是深松墨，次要文字是冷灰绿，主按钮深绿配浅字，链接和次按钮采用灰蓝。边线简洁，搜索、下拉和开关关闭态用浅底，开启、复选和滑杆使用紫灰作为区分。悬停和选中分两级浅绿，焦点描边加深，禁用态降饱和。完成、临期、逾期保留稳定的绿、琥珀和朱砂，兼顾文字对比。',
      '用森林营地的夜色作深色主题，整窗取近黑蓝，侧栏、菜单、卡片和弹窗采用分层暖岩灰。标题和正文以浅杏色照亮，日期与占位使用偏米灰，主按钮是温暖铜橙配深色文字，次按钮和链接以淡松绿强调。输入与下拉用细铜灰线，开关未启用用深灰，开启和已勾复选框、滑杆用暖红铜。悬停提亮，选中再加半级暖色，焦点用杏白描边，禁用保留可读。完成用青绿，临期用明金，逾期与错误用低饱和朱砂。',
      '参考浅色瓷器，窗口用偏白的雾青，侧栏、菜单、卡片和弹窗向浅蓝过渡。标题和正文使用深墨蓝，日期与辅助文字用灰绿，主按钮用深青配白字。输入框、下拉、关闭态开关和复选框用浅底和清晰灰线，开启态与滑杆统一用深青。悬停略微偏蓝，选中加深一级，焦点描边用冷蓝，禁用状态留足对比。完成、临期与逾期分别使用青绿、琥珀、暗红。',
    ];
    const directions = ['old-paper', 'rain-pines', 'copper-camp', 'porcelain'];
    const ballSuggestion = '用墨蓝描出连续圆面，中心留给读数，沿轮廓放一枚低速移动的青色光点。';
    const selectedBall = {
      format: 'edgenote.ball-design', version: 1, name: 'AI 细环', base: { style: 'outline' },
      layers: [{ id: 'ring', geometry: { kind: 'ellipse', cx: 50, cy: 50, rx: 42, ry: 42 },
        stroke: { color: '#39594A', width: 3 } }],
      states: { idle: { tracks: [{ layerId: 'ring', property: 'opacity', durationMs: 2600, repeat: true,
        easing: 'ease-in-out', keyframes: [{ offset: 0, value: .45 }, { offset: .5, value: .9 }, { offset: 1, value: .45 }] }] } },
    };
    await bench.evaluate(({ color, selectedBall, suggestions, directions, ballSuggestion }) => {
      const nativeFetch = window.fetch.bind(window);
      const calls = [];
      const commands = ['suggest_ai_description', 'generate_theme_palette', 'generate_ball_design'];
      const mock = {
        calls, failNext: false, suggestionErrors: [], suggestionsReturned: 0,
        holdNextPalette: false, holdNextSuggestion: false, holdNextBall: false,
      };
      window.__edgenoteAiTest = mock;
      window.fetch = async (input, options) => {
        const url = new URL(input instanceof Request ? input.url : input, location.href);
        const command = url.pathname.slice(1);
        if (url.origin !== 'http://ipc.localhost' || !commands.includes(command)) return nativeFetch(input, options);
        const args = JSON.parse(options.body);
        calls.push({ command, ...args.request });
        const reply = (payload, status) => new Response(JSON.stringify(payload), { headers: {
          'Content-Type': 'application/json', 'Tauri-Response': status,
        } });
        if (mock.failNext) {
          mock.failNext = false;
          return reply('模拟服务暂时不可用。', 'error');
        }
        if (command === 'suggest_ai_description') {
          const error = mock.suggestionErrors.shift();
          if (error) return reply(error, 'error');
          if (args.request.target === 'ball') return reply({ description: ballSuggestion }, 'ok');
          const index = mock.suggestionsReturned++;
          if (mock.holdNextSuggestion) {
            mock.holdNextSuggestion = false;
            await new Promise(resolve => { mock.releaseSuggestion = resolve; });
          }
          return reply({ description: suggestions[index], directionId: directions[index] }, 'ok');
        }
        if (command === 'generate_theme_palette' && mock.holdNextPalette) {
          mock.holdNextPalette = false;
          await new Promise(resolve => { mock.releasePalette = resolve; });
          return reply({ name: '过时回包', colors: color }, 'ok');
        }
        if (command === 'generate_ball_design' && mock.holdNextBall) {
          mock.holdNextBall = false;
          await new Promise(resolve => { mock.releaseBall = resolve; });
          return reply({ ...selectedBall, name: '恢复前发出的球面' }, 'ok');
        }
        return reply(command === 'generate_theme_palette' ? { name: '雨后松林', colors: color } : selectedBall, 'ok');
      };
    }, { color, selectedBall, suggestions, directions, ballSuggestion });

    await visibleTab(bench, '外观').click();
    assert(await bench.locator('.named-palette-library').evaluate(node => Boolean(
      node.compareDocumentPosition(document.querySelector('.palette-generator')) & Node.DOCUMENT_POSITION_FOLLOWING)),
    '已有配色库在 AI 生成区上方');
    const themeControls = bench.locator('.island-theme-color-settings');
    const expandedColors = themeControls.locator('.theme-color-details');
    const expandColors = async () => {
      await expandedColors.locator('summary').waitFor();
      if (!(await expandedColors.evaluate(node => node.open))) await expandedColors.locator('summary').click();
      assert.equal(await themeControls.locator('input[type=color]:visible').count(), 18);
    };
    const chooseRice = async () => {
      await bench.locator('.island-theme-swatches label').filter({ has: bench.locator('input[value=rice]') }).click();
      await wait(async () => (await state()).data.settings.islandTheme === 'rice' &&
        await themeControls.getByRole('heading', { name: '生宣配色' }).count() === 1, '应用生宣主题');
    };
    await chooseRice();
    await expandColors();
    await shot(bench, 'theme-rice-full-colors');
    const nativeFocus = themeControls.getByLabel('焦点描边', { exact: true });
    await nativeFocus.evaluate(node => {
      node.value = '#354868';
      node.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await wait(async () => {
      const data = (await state()).data.settings;
      return data.islandPalette?.rice?.focus === '#354868' && Object.keys(data.islandPalette.rice).length === 1;
    }, '内置主题只保存显式修改的一项');
    await button(themeControls, '恢复当前主题').click();
    await wait(async () => !(await state()).data.settings.islandPalette?.rice, '恢复生宣只清除该主题覆盖');
    await button(bench, '应用配色 ' + legacyTheme.name).click();
    await wait(async () => (await state()).data.settings.activeNamedPalette === legacyTheme.id, '应用旧四色主题');
    await expandColors();
    assert.deepEqual((await state()).data.settings.namedPalettes.find(item => item.id === legacyTheme.id).colors, legacyColors);
    await shot(bench, 'theme-legacy-full-colors');
    await chooseRice();
    pass('生宣和旧四色主题都能展开完整十八项，查看旧配色不改原数据，内置主题只保存修改项并可恢复');
    await button(bench, '生成配色').click();
    const themeGenerator = bench.getByRole('region', { name: 'AI 配色' });
    const prompt = themeGenerator.getByRole('textbox', { name: '配色描述' });
    await prompt.fill('偏暖，用森林色');
    await bench.evaluate(() => window.__edgenoteAiTest.suggestionErrors.push('模型没有返回主题描述，请重试。'));
    await button(themeGenerator, 'AI 帮我写描述').click();
    const suggestion = themeGenerator.getByRole('group', { name: 'AI 建议描述' });
    await suggestion.getByText(suggestions[0]).waitFor();
    await bench.evaluate(() => { window.__edgenoteAiTest.holdNextSuggestion = true; });
    await button(themeGenerator, '换一条描述').click();
    await wait(() => bench.evaluate(() => typeof window.__edgenoteAiTest.releaseSuggestion === 'function'), '新建议已发出');
    await suggestion.waitFor({ state: 'detached' });
    assert.equal(await prompt.inputValue(), '偏暖，用森林色', '等待新建议时收起旧建议并保留原文');
    await bench.evaluate(() => { window.__edgenoteAiTest.releaseSuggestion(); });
    await suggestion.getByText(suggestions[1]).waitFor();
    await shot(bench, 'ai-palette-suggestion');
    await prompt.press('Tab');
    assert.equal(await prompt.inputValue(), suggestions[1]);
    assert.equal(await prompt.getAttribute('maxlength'), '420');
    assert.equal(await suggestion.count(), 0);
    await prompt.press('Tab');
    assert(await prompt.evaluate(element => document.activeElement !== element), '采纳后 Tab 恢复正常导航');
    const calls = await bench.evaluate(() => window.__edgenoteAiTest.calls);
    assert.equal(calls.length, 3);
    assert.equal(calls[0].description, '偏暖，用森林色');
    assert.equal(calls[1].description, calls[0].description);
    assert.equal(calls[2].previous, suggestions[0]);
    assert.equal(new Set(calls.map(call => call.variation)).size, 3);
    assert(calls.every(call => call.provider === provider && call.model === models[1].id && !('apiKey' in call)));
    await button(themeGenerator, 'AI 帮我写描述').click();
    await suggestion.getByText(suggestions[2]).waitFor();
    const third = await bench.evaluate(() => window.__edgenoteAiTest.calls.at(-1));
    assert.equal(third.description, '偏暖，用森林色', '采纳后继续写描述仍遵循用户原始偏好');
    assert.deepEqual(third.recent, [1, 0].map(index => ({ description: suggestions[index], directionId: directions[index] })));
    await prompt.press('Tab');
    assert.equal(await prompt.inputValue(), suggestions[2]);
    const suggestionButton = button(themeGenerator, 'AI 帮我写描述');
    await bench.evaluate(() => window.__edgenoteAiTest.suggestionErrors.push(
      '模型返回的主题描述被截断，请重试。', '模型返回的主题描述格式不正确，请重试。'));
    await suggestionButton.click();
    await themeGenerator.getByRole('alert').filter({ hasText: '模型返回的主题描述格式不正确，请重试。' }).waitFor();
    const failedCount = await bench.evaluate(() => window.__edgenoteAiTest.calls.length);
    assert.equal(failedCount, 6, '持续的回包问题只自动增加一次请求');
    assert.equal(await prompt.inputValue(), suggestions[2], '重试失败保留原描述');
    await bench.evaluate(() => { window.__edgenoteAiTest.failNext = true; });
    await suggestionButton.click();
    await themeGenerator.getByRole('alert').filter({ hasText: '模拟服务暂时不可用。' }).waitFor();
    assert.equal(await bench.evaluate(() => window.__edgenoteAiTest.calls.length), failedCount + 1, '接口错误只请求一次');
    pass('主题 AI 建议空白回包重试后可采纳，重复格式故障只试一次且保留原描述，服务错误直接返回');
    await bench.evaluate(() => { window.__edgenoteAiTest.failNext = true; });
    await button(themeGenerator, '生成预览').click();
    await themeGenerator.getByText('模拟服务暂时不可用。', { exact: true }).waitFor();
    await button(themeGenerator, '生成预览').click();
    const preview = themeGenerator.getByRole('group', { name: '配色预览' });
    await preview.waitFor();
    assert.equal((await state()).data.settings.activeNamedPalette, undefined);
    assert.equal(await preview.getByRole('textbox', { name: '方案名称' }).inputValue(), '雨后松林', 'AI 名称自动回填');
    await preview.getByRole('img', { name: /主题效果示意/ }).waitFor();
    await preview.scrollIntoViewIfNeeded();
    await shot(bench, 'ai-palette-review');
    const cloudCallCount = () => bench.evaluate(() => window.__edgenoteAiTest.calls.length);
    const callsBeforeSave = await cloudCallCount();
    const themeDescription = await prompt.inputValue();
    const paletteName = preview.getByRole('textbox', { name: '方案名称' });
    await paletteName.fill('雨后松林 · 工作');
    const themeServices = button(themeGenerator, '模型设置');
    await themeServices.click();
    await button(bench, '返回主题外观').click();
    assert.equal(await prompt.inputValue(), themeDescription);
    assert.equal(await paletteName.inputValue(), '雨后松林 · 工作');
    await wait(() => themeServices.evaluate(node => node === document.activeElement), '返回后焦点回到模型设置');
    await preview.scrollIntoViewIfNeeded();
    await shot(bench, 'ai-theme-return-retained');
    await paletteName.fill('雨后松林');
    const paletteFile = isolatedSnapshotPath();
    const diskSettings = () => JSON.parse(fs.readFileSync(paletteFile, 'utf8')).data.settings;
    let pendingId;
    await withSnapshotSharingFailure(paletteFile, wait, async () => {
      await button(preview, '保存并应用').click();
      await bench.getByRole('alertdialog', { name: '内容尚未写入磁盘' }).getByRole('button', { name: '知道了' }).click();
      await button(preview, '重试保存').waitFor();
      const pending = await state();
      assert.ok(pending.saveError && pending.savedRevision < pending.revision);
      pendingId = pending.data.settings.activeNamedPalette;
      assert.ok(pendingId);
      assert.equal(await paletteName.inputValue(), '雨后松林');
      assert.equal(await prompt.inputValue(), themeDescription);
      assert(!(diskSettings().namedPalettes ?? []).some(item => item.id === pendingId));
      await button(preview, '重试保存').scrollIntoViewIfNeeded();
      await shot(bench, 'ai-theme-preserved-after-write-error');
    });
    await button(preview, '重试保存').click();
    await preview.waitFor({ state: 'detached' });
    const saved = await wait(async () => {
      const data = (await state()).data.settings;
      return data.namedPalettes?.find(item => item.id === data.activeNamedPalette && item.name === '雨后松林');
    }, '命名配色保存到资料库');
    assert.deepEqual(Object.keys(saved.colors).sort(), Object.keys(color).sort());
    assert.equal(saved.id, pendingId);
    assert.equal(diskSettings().namedPalettes.filter(item => item.name === saved.name).length, 1);
    assert.equal(diskSettings().activeNamedPalette, saved.id);
    assert.equal(await cloudCallCount(), callsBeforeSave, '往返与写盘重试不需要再次请求 AI');
    pass('主题模型设置往返保留描述、预览和手改名称；隔离文件拒绝写入时保留候选，以同一 ID 重试后只落盘一套');
    assert.equal(saved.colors.paper, color.paper);
    await wait(() => bench.locator('.workbench').evaluate(node =>
      getComputedStyle(node).getPropertyValue('--island-paper').includes('#F1ECE1')), '命名配色实时渲染');
    await button(themeGenerator, '生成预览').click();
    await wait(async () => await preview.getByRole('textbox', { name: '方案名称' }).inputValue() === '雨后松林 2', 'AI 同名主题自动顺延');
    await button(bench, '重命名配色 雨后松林').click();
    await bench.getByRole('textbox', { name: '新的配色名称' }).fill('松林晨雾');
    await button(bench, '保存名称').click();
    await button(bench, '应用配色 松林晨雾').waitFor();
    await shot(bench, 'ai-palette-library');
    pass('详细描述可 Tab 采纳；主题生成失败可重试，同一回包自动命名，重名顺延，预览后保存全部色值');

    await preview.getByRole('textbox', { name: '方案名称' }).fill('未保存的旧预览名称');
    await button(themeGenerator, 'AI 帮我写描述').click();
    await suggestion.getByText(suggestions[3]).waitFor();
    await preview.waitFor({ state: 'detached' });
    assert.equal((await state()).data.settings.activeNamedPalette, saved.id, '新建议只清预览，继续使用已保存主题');
    await prompt.press('Tab');
    assert.equal(await prompt.inputValue(), suggestions[3]);
    await bench.evaluate(() => { window.__edgenoteAiTest.holdNextPalette = true; });
    await button(themeGenerator, '生成预览').click();
    await wait(() => bench.evaluate(() => typeof window.__edgenoteAiTest.releasePalette === 'function'), '旧生成请求已发出');
    const replacement = '降低饱和度，使用偏灰的深蓝和浅米色。';
    await prompt.fill(replacement);
    await button(themeGenerator, '生成预览').click();
    await preview.waitFor();
    const previewName = preview.getByRole('textbox', { name: '方案名称' });
    const currentResultName = await previewName.inputValue();
    await bench.evaluate(async () => {
      window.__edgenoteAiTest.releasePalette();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    assert.equal(await previewName.inputValue(), currentResultName, '旧回包不能覆盖后来描述的结果');
    await themeGenerator.getByRole('combobox', { name: '生成偏好' }).selectOption({ label: '浅色纸面' });
    await preview.waitFor({ state: 'detached' });
    assert.equal(await prompt.inputValue(), replacement, '切换生成偏好只清旧结果并保留描述');
    const failureDraft = '给纸面增加暖灰和松绿色调。';
    await prompt.fill(failureDraft);
    await preview.waitFor({ state: 'detached' });
    await bench.evaluate(() => { window.__edgenoteAiTest.failNext = true; });
    await button(themeGenerator, '生成预览').click();
    await themeGenerator.getByRole('alert').filter({ hasText: '模拟服务暂时不可用。' }).waitFor();
    assert.equal(await prompt.inputValue(), failureDraft);
    assert.equal(await preview.count(), 0);
    assert.equal((await state()).data.settings.activeNamedPalette, saved.id);
    pass('主题新建议和生成偏好会清除旧预览与名称，手改描述后旧回包失效，失败保留描述和已应用主题');

    const paletteLibrary = bench.getByRole('region', { name: '我的配色', exact: true });
    const palettePages = paletteLibrary.getByRole('navigation', { name: '配色分页' });
    const paletteRows = paletteLibrary.locator('.named-palette-list > li');
    const { namedPalettes: originalThemes, activeNamedPalette: originalActiveTheme, islandTheme: originalTheme } = (await state()).data.settings;
    const updatePaletteFixture = async patch => {
      const current = await state();
      const result = await invoke(bench, 'apply_operation', { generation: current.generation, operation: {
        type: 'setSettings', settings: { ...current.data.settings, ...patch },
      } });
      assert.ok(result.applied, '隔离资料库的分页配色写入成功');
    };
    assert.equal(await palettePages.count(), 0, '配色未满一页时没有分页控件');
    const pagingThemes = Array.from({ length: 6 - originalThemes.length }, (_, index) => {
      const number = originalThemes.length + index + 1;
      return { id: 'native-palette-page-' + number, name: '分页配色 ' + number, colors: legacyColors };
    });
    const lastTheme = pagingThemes.at(-1);
    try {
      await updatePaletteFixture({ namedPalettes: [...originalThemes, ...pagingThemes] });
      await palettePages.waitFor();
      assert.equal(await paletteRows.count(), 5);
      assert.equal(await button(palettePages, '上一页').isDisabled(), true);
      assert.equal(await button(palettePages, '第 1 页').getAttribute('aria-current'), 'page');
      const editableRow = paletteRows.filter({ has: button(bench, '应用配色 ' + legacyTheme.name) });
      const colors = await editableRow.locator('button').evaluateAll(buttons => buttons.map(node => getComputedStyle(node).backgroundColor));
      assert.equal(new Set(colors).size, 3, '应用、重命名和移除采用不同底色');
      assert.equal(await button(paletteLibrary, '应用配色 ' + lastTheme.name).count(), 0, '次页配色未插入首页');
      await palettePages.scrollIntoViewIfNeeded();
      await shot(bench, 'ai-palette-pagination-first');
      await button(palettePages, '下一页').click();
      assert.equal(await paletteRows.count(), 1);
      assert.equal(await button(palettePages, '下一页').isDisabled(), true);
      await button(palettePages, '上一页').click();
      assert.equal(await paletteRows.count(), 5);
      await button(palettePages, '第 2 页').click();
      assert.equal(await button(palettePages, '第 2 页').getAttribute('aria-current'), 'page');
      const applyLast = button(paletteLibrary, '应用配色 ' + lastTheme.name);
      assert.equal(await applyLast.getAttribute('aria-pressed'), 'false');
      await applyLast.click();
      await wait(async () => (await state()).data.settings.activeNamedPalette === lastTheme.id &&
        await applyLast.isDisabled() && await applyLast.getAttribute('aria-pressed') === 'true', '次页配色真正应用并标记为使用中');
      await shot(bench, 'ai-palette-pagination-active');
      await button(paletteLibrary, '移除配色 ' + lastTheme.name).click();
      const removal = bench.getByRole('dialog', { name: '移除配色「' + lastTheme.name + '」？', exact: true });
      await button(removal, '移除配色').click();
      await wait(async () => {
        const settings = (await state()).data.settings;
        return settings.activeNamedPalette === undefined && !settings.namedPalettes.some(item => item.id === lastTheme.id) &&
          await paletteRows.count() === 5 && await palettePages.count() === 0;
      }, '移除末页唯一配色后回到首页');
      await button(themeGenerator, '生成预览').click();
      await previewName.fill('第二页验收方案');
      const beforePageSave = await cloudCallCount();
      await withSnapshotSharingFailure(paletteFile, wait, async () => {
        await button(preview, '保存并应用').click();
        await bench.getByRole('alertdialog', { name: '内容尚未写入磁盘' }).getByRole('button', { name: '知道了' }).click();
        await button(preview, '重试保存').waitFor();
      });
      await button(bench.locator('.settings-feedback'), '重试保存').click();
      await preview.waitFor({ state: 'detached' });
      const newlyActive = button(paletteLibrary, '应用配色 第二页验收方案');
      assert.equal(await newlyActive.getAttribute('aria-pressed'), 'true');
      assert.equal(await button(palettePages, '第 2 页').getAttribute('aria-current'), 'page');
      assert.equal(diskSettings().namedPalettes.filter(item => item.name === '第二页验收方案').length, 1);
      assert.equal(await cloudCallCount(), beforePageSave);
      pass('也可从设置顶部重试写盘，成功后定位第六套配色的所在页、显示使用中并结束预览');
    } finally {
      await updatePaletteFixture({ namedPalettes: originalThemes, activeNamedPalette: originalActiveTheme, islandTheme: originalTheme });
    }
    await button(paletteLibrary, '应用配色 松林晨雾').waitFor();
    pass('原生配色库每页五套，三种操作分色，次页应用状态写盘，确认移除末页最后一项后回到首页');

    const usesRole = (item, property, token) => item.evaluate((node, [property, token]) => {
      const candidate = document.createElement('i');
      node.parentElement.append(candidate);
      candidate.style.color = `var(${token})`;
      const expected = getComputedStyle(candidate).color;
      candidate.remove();
      return Boolean(getComputedStyle(node).getPropertyValue(token).trim()) && getComputedStyle(node)[property] === expected;
    }, [property, token]);
    await expandColors();
    assert.equal(await bench.locator('.theme-color-details input[type=color]').count(), 14);
    await visibleTab(bench, '通用').click();
    const enabledSwitch = bench.getByRole('switch', { name: '画布网格吸附', exact: true });
    const disabledSwitch = bench.getByRole('switch', { name: '减少动效', exact: true });
    if (!(await enabledSwitch.isChecked())) await enabledSwitch.click();
    if (await disabledSwitch.isChecked()) await disabledSwitch.click();
    await wait(async () => await enabledSwitch.isChecked() && !(await disabledSwitch.isChecked()) &&
      await usesRole(enabledSwitch, 'backgroundColor', '--palette-checked') &&
      await usesRole(disabledSwitch, 'backgroundColor', '--palette-control'), '真实开关开启与关闭态套用不同主题色');
    await shot(bench, 'ai-theme-real-switches');
    await button(bench, '返回纸笺中心').click();
    const workbenchSurface = bench.locator('.workbench-main');
    await workbenchSurface.waitFor();
    await button(bench, '纸笺看板').click();
    assert(await usesRole(workbenchSurface, 'backgroundColor', '--palette-surface'));
    assert(await usesRole(bench.locator('.workbench-create'), 'backgroundColor', '--island-button'));
    const search = bench.locator('.workbench-search');
    assert(await usesRole(search, 'backgroundColor', '--palette-control'));
    await search.locator('input').focus();
    await wait(() => usesRole(search, 'borderTopColor', '--palette-focus'), '真实搜索框焦点描边套用主题');
    const snapshot = await state();
    const fixture = await invoke(bench, 'apply_operation', { generation: snapshot.generation, operation: {
      type: 'saveEntry', id: 'theme-control-fixture', expectedRevision: null, kind: 'task',
      text: '确认本周纸笺\n核对正文字色和控件状态', priority: 'important', categoryId: snapshot.data.defaultCategories.task, schedule: null,
    } });
    assert.ok(fixture.applied);
    const card = bench.locator('.workbench-entry[data-entry-id="theme-control-fixture"]');
    await card.waitFor();
    assert(await usesRole(card, 'backgroundColor', '--island-paper'));
    assert(await usesRole(card.locator('.entry-priority'), 'color', '--palette-warning'));
    await card.getByRole('checkbox').click();
    await card.locator('.entry-completed-status').waitFor();
    await wait(() => usesRole(card.getByRole('checkbox'), 'backgroundColor', '--palette-checked'), '完成勾选套用主题');
    assert(await usesRole(card.locator('.entry-completed-status'), 'color', '--palette-success'));
    await shot(bench, 'ai-theme-real-workbench');
    await invoke(main, 'open_workbench', { section: 'settings' });
    await visibleTab(bench, '外观').click();
    pass('写盘主题的真实开关、搜索焦点、主要按钮和窗口表面采用对应色值，额外色值可在主题设置编辑');

    await button(bench, '悬笺球').click();
    const ballStudio = bench.locator('.ball-preset-settings');
    await ballStudio.locator('summary').click();
    const ballPrompt = ballStudio.getByRole('textbox', { name: '悬笺球方案描述' });
    await ballPrompt.fill('细环，低速涟漪，颜色松绿');
    await ballStudio.getByRole('combobox', { name: '生成偏好' }).selectOption({ label: '轻柔动效' });
    await button(ballStudio, '生成预览').click();
    await wait(async () => await ballStudio.getByRole('textbox', { name: '方案名称' }).inputValue() === 'AI 细环', '球面方案回填');
    const fullPreview = bench.locator('.island-ball-preview-settings');
    await fullPreview.locator('.ball-design-visual ellipse[stroke="#39594A"]').waitFor();
    assert.equal(await ballStudio.locator('.ball-design-visual').count(), 0, '仅使用原有大预览');
    assert.equal((await state()).data.settings.activeBallDesign, undefined);
    await button(ballStudio, '查看预览').click();
    await shot(bench, 'ball-design-shared-preview');
    assert.equal(await bench.evaluate(() => window.__edgenoteAiTest.calls.at(-1).command), 'generate_ball_design');
    assert.match(await bench.evaluate(() => window.__edgenoteAiTest.calls.at(-1).description), /偏好：优先克制/);
    await ballStudio.getByRole('textbox', { name: '方案名称' }).fill('松墨细环');
    const ballServices = button(ballStudio, '模型设置');
    const beforeBallReturn = await cloudCallCount();
    await ballServices.click();
    await button(bench, '返回悬笺球外观').click();
    assert.equal(await ballPrompt.inputValue(), '细环，低速涟漪，颜色松绿');
    assert.equal(await ballStudio.getByRole('textbox', { name: '方案名称' }).inputValue(), '松墨细环');
    await fullPreview.locator('.ball-design-visual ellipse[stroke="#39594A"]').waitFor();
    assert.equal(await cloudCallCount(), beforeBallReturn);
    await ballStudio.getByRole('textbox', { name: '方案名称' }).scrollIntoViewIfNeeded();
    await shot(bench, 'ai-ball-return-retained');
    pass('悬笺球模型设置往返保留编辑区、球面候选、名称与原始描述');
    await button(ballStudio, '保存方案').click();
    const ballPreset = await wait(async () => (await state()).data.settings.ballDesigns?.find(item =>
      item.design.name === '松墨细环'), '命名球面方案保存');
    assert.equal(ballPreset.design.layers[0].stroke.color, '#39594A');
    assert.equal((await state()).data.settings.activeBallDesign, undefined, '保存不会更换桌面球面');
    await button(ballStudio, '应用到悬笺球').click();
    await wait(async () => (await state()).data.settings.activeBallDesign?.id === ballPreset.id, '应用已保存方案');
    const host = windowFor('悬笺 · 纸笺中心');
    assert.ok(host, '偏好设置原生窗口已打开');
    const scale = host.dpi / 96;
    try {
      for (const [width, height] of [[1060, 760], [700, 520]]) {
        probe('resize', host.hwnd, Math.round(width * scale), Math.round(height * scale));
        await wait(async () => await bench.evaluate(expected => Math.abs(innerWidth - expected) <= 2, width),
          '插件库原生窗口宽度 ' + width);
        await ballStudio.locator('summary').evaluate(node => node.scrollIntoView({ block: 'start' }));
        const layout = await ballStudio.evaluate(node => {
          const library = node.querySelector('.ball-preset-library');
          const editor = node.querySelector('.ball-preset-editor');
          const row = node.querySelector('.ball-preset-library li');
          const content = node.querySelector('.ball-preset-content');
          const groups = [library, editor, row].map(element => element.getBoundingClientRect());
          return { sameStart: Math.abs(groups[0].left - groups[1].left) <= 1,
            sameEnd: Math.abs(groups[0].right - groups[1].right) <= 1,
            gap: groups[1].top - groups[0].bottom, rowFill: groups[2].width >= groups[0].width - 12,
            noOverflow: content.scrollWidth <= content.clientWidth + 1 };
        });
        assert(layout.sameStart && layout.sameEnd && layout.gap >= 3 && layout.gap <= 20 && layout.rowFill && layout.noOverflow,
          '库与编辑器上下等宽，单行铺满，内部无横向溢出 ' + JSON.stringify(layout));
        await shot(bench, width === 1060 ? 'ai-ball-preset' : 'ai-ball-preset-narrow');
      }
    } finally {
      probe('resize', host.hwnd, host.width, host.height);
    }
    pass('AI 返回标准球面 JSON，直接在上方大预览绘制，命名保存后可单独应用');
    pass('插件库在 1060 与 700 像素 Windows 窗口内上下等宽，方案行占满可用宽度');

    const ballAiResult = ballStudio.getByRole('group', { name: '方案预览与保存' });
    await button(ballStudio, 'AI 帮我写描述').click();
    await ballStudio.getByRole('group', { name: 'AI 建议描述' }).getByText(ballSuggestion).waitFor();
    await ballAiResult.waitFor({ state: 'detached' });
    assert.equal((await state()).data.settings.activeBallDesign.id, ballPreset.id);
    await fullPreview.locator('.ball-design-visual ellipse[stroke="#39594A"]').waitFor();
    await ballPrompt.press('Tab');
    assert.equal(await ballPrompt.inputValue(), ballSuggestion);
    pass('球面新建议同步清除 AI 名称和候选，上方预览回到原来正在使用的方案');

    await button(ballStudio, 'JSON 编辑').click();
    const editor = ballStudio.getByRole('textbox', { name: '方案 JSON' });
    await editor.fill('');
    await button(ballStudio, '载入示例').click();
    await button(ballStudio, '验证并预览').click();
    await ballStudio.getByText('验证通过。', { exact: true }).waitFor();
    const validExample = JSON.parse(await editor.inputValue());
    await editor.fill(JSON.stringify({ ...validExample, rawSvg: '<script />' }));
    assert(await button(ballStudio, '应用到悬笺球').isDisabled());
    assert(await button(ballStudio, '保存方案').isDisabled());
    await button(ballStudio, '验证并预览').click();
    await ballStudio.getByRole('alert').waitFor();
    assert.equal((await state()).data.settings.activeBallDesign.id, ballPreset.id, '非法 JSON 保留原运行中的方案');
    await button(ballStudio, '取消预览').click();

    const exported = path.join(run, '球面方案往返.json');
    await chooseFile(ballStudio, '导出 JSON', '导出悬笺球方案', exported, true);
    await ballStudio.getByText('JSON 方案已导出。', { exact: true }).waitFor();
    const fileDesign = JSON.parse(fs.readFileSync(exported, 'utf8'));
    assert.equal(fileDesign.name, ballPreset.design.name);
    assert.deepEqual(fileDesign.layers, ballPreset.design.layers);
    await chooseFile(ballStudio, '导入 JSON', '导入悬笺球方案', exported);
    await ballStudio.getByText('已导入预览。', { exact: true }).waitFor();
    assert.equal((await state()).data.settings.ballDesigns.length, 1);
    assert.equal((await state()).data.settings.activeBallDesign.id, ballPreset.id);
    const example = path.join(run, '静玉流光.json');
    fs.copyFileSync(path.join(__dirname, '..', '..', 'docs', 'ball-design', 'examples', 'quiet-jade.json'), example);
    await chooseFile(ballStudio, '导入 JSON', '导入悬笺球方案', example);
    await wait(async () => await ballStudio.getByRole('textbox', { name: '方案名称' }).inputValue() === '静玉流光', '仓库示例导入');
    assert.equal((await state()).data.settings.activeBallDesign.id, ballPreset.id);
    await shot(bench, 'ball-design-json-imported');
    pass('JSON 示例通过原生文件框导入，非法字段会被拒绝，导出与回导通过且只创建预览');

    const verifiedJson = await editor.inputValue();
    await button(ballStudio, 'AI 生成').click();
    const beforeResetPrompt = '透明球面和低速光点，读数保持高对比。';
    await ballPrompt.fill(beforeResetPrompt);
    await bench.evaluate(() => { window.__edgenoteAiTest.holdNextBall = true; });
    await button(ballStudio, '生成预览').click();
    await wait(() => bench.evaluate(() => typeof window.__edgenoteAiTest.releaseBall === 'function'), '恢复前的 AI 请求已发出');
    await button(bench, '重置外观设置').click();
    await button(bench.getByRole('dialog'), '重置外观').click();
    await wait(async () => {
      const settings = (await state()).data.settings;
      return !settings.activeBallDesign && settings.islandTheme === 'warm';
    }, '全局恢复应用内置默认外观');
    await fullPreview.locator('.ball-design-visual').waitFor({ state: 'detached' });
    await ballAiResult.getByText('方案草稿已保留').waitFor();
    assert.equal(await ballPrompt.inputValue(), beforeResetPrompt);
    await bench.evaluate(async () => {
      window.__edgenoteAiTest.releaseBall();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    assert.equal(await fullPreview.locator('.ball-design-visual').count(), 0, '迟到的球面结果不能覆盖默认预览');
    assert.equal(await ballAiResult.getByRole('textbox', { name: '方案名称' }).inputValue(), '静玉流光');
    await button(ballStudio, 'JSON 编辑').click();
    assert.equal(await editor.inputValue(), verifiedJson, '保留已验证的 JSON 候选');
    assert(await button(ballStudio, '保存方案').isEnabled());
    await shot(bench, 'ball-reset-retained-verified-json');
    await button(ballStudio, '应用方案 松墨细环').click();
    await wait(async () => (await state()).data.settings.activeBallDesign?.id === ballPreset.id, '恢复验收前已应用球面');
    await button(bench, '主题').click();
    await button(bench, '应用配色 松林晨雾').click();
    await wait(async () => (await state()).data.settings.activeNamedPalette === saved.id, '恢复验收前已应用主题');
    pass('全局恢复清除上方试用预览，使恢复前发出的 AI 回包失效，说明和已验证 JSON 草稿可继续编辑');

    const fresh = await restart();
    await invoke(fresh, 'open_workbench', { section: 'all' });
    credentialPage = await getPage('workbench');
    assert.equal(await getStatus(credentialPage), true, '换进程和 WebView 配置后 Windows 本机凭据仍可读');
    const rail = credentialPage.getByRole('combobox', { name: '纸墨预设' });
    await wait(async () => await rail.inputValue() === 'saved:' + saved.id, '已命名主题在启动后保持选中');
    await rail.selectOption('warm');
    await wait(async () => (await invoke(fresh, 'load_snapshot')).data.settings.islandTheme === 'warm', '切换原内置主题');
    await rail.selectOption('saved:' + saved.id);
    await wait(async () => (await invoke(fresh, 'load_snapshot')).data.settings.activeNamedPalette === saved.id, '从主题入口重选命名方案');
    const reopened = (await invoke(fresh, 'load_snapshot')).data.settings;
    assert.deepEqual(reopened.namedPalettes.find(item => item.id === legacyTheme.id), legacyTheme);
    assert.deepEqual(reopened.namedPalettes.find(item => item.id === saved.id).colors, saved.colors);
    assert.equal(reopened.activeBallDesign.id, ballPreset.id);
    assert.deepEqual(reopened.ballDesigns[0].design, ballPreset.design);
    pass('进程重启后保留主题和球面方案，侧栏可与内置主题来回切换，并保持四行底栏');

    const legacyPreset = { id: 'test-ball-legacy', name: '旧版柔环', style: 'glow',
      appearance: { motion: 'ripple', ornament: 'double-ring', accent: '#39594A', intensity: 55 } };
    const legacySeed = await invoke(fresh, 'load_snapshot');
    const seeded = await invoke(credentialPage, 'apply_operation', { generation: legacySeed.generation, operation: {
      type: 'setSettings', settings: { ...legacySeed.data.settings, floatingBallPresets: [legacyPreset] },
    } });
    assert(seeded.applied);
    const freshSettings = async () => (await invoke(fresh, 'load_snapshot')).data.settings;
    await invoke(fresh, 'open_workbench', { section: 'settings' });
    await visibleTab(credentialPage, '外观').click();
    await button(credentialPage, '悬笺球').click();
    const freshStudio = credentialPage.locator('.ball-preset-settings');
    await freshStudio.locator('summary').click();
    await button(freshStudio, '恢复默认圆球').click();
    await freshStudio.getByText('已恢复默认圆球。', { exact: true }).waitFor();
    assert.equal((await freshSettings()).activeBallDesign, undefined);
    await button(freshStudio, 'JSON 编辑').click();
    const draftEditor = freshStudio.getByRole('textbox', { name: '方案 JSON' });
    await button(freshStudio, '载入示例').click();
    await button(freshStudio, '验证并预览').click();
    await freshStudio.getByText('验证通过。', { exact: true }).waitFor();
    const draft = JSON.parse(await draftEditor.inputValue());
    const otherPreview = credentialPage.locator('.island-ball-preview-settings .ball-design-visual ellipse[stroke="' + draft.layers[0].stroke.color + '"]');
    await otherPreview.waitFor();
    const draftText = JSON.stringify({ ...draft, name: '还没保存的草稿' });
    await draftEditor.fill(draftText);
    await button(freshStudio, '应用方案 松墨细环').click();
    await freshStudio.getByText('已应用，切换到桌面悬笺球后可见。', { exact: true }).waitFor();
    assert.equal((await freshSettings()).activeBallDesign.id, ballPreset.id);
    await credentialPage.locator('.island-ball-preview-settings .ball-design-visual ellipse[stroke="#39594A"]').waitFor();
    assert.equal(await draftEditor.inputValue(), draftText, '直接应用列表方案会显示新效果并保留另一个未验证 JSON');
    await button(freshStudio, '恢复默认圆球').click();
    await freshStudio.getByText('已恢复默认圆球。', { exact: true }).waitFor();
    assert.equal(await draftEditor.inputValue(), draftText, '恢复桌面默认球面保留未验证的编辑草稿');
    await button(freshStudio, '应用方案 松墨细环').click();
    await freshStudio.getByText('已应用，切换到桌面悬笺球后可见。', { exact: true }).waitFor();
    await button(freshStudio, '取消预览').click();
    const used = freshStudio.locator('.ball-preset-item').filter({ hasText: '松墨细环' });
    await used.locator('small').waitFor();
    assert.match(await used.locator('small').innerText(), /使用中$/);
    await used.click();
    await freshStudio.getByRole('textbox', { name: '方案名称' }).fill('松墨细环复版');
    await button(freshStudio, '更新方案').click();
    await freshStudio.getByText('方案已保存。', { exact: true }).waitFor();
    assert.equal((await freshSettings()).activeBallDesign.design.name, '松墨细环');
    await button(freshStudio, '应用方案 松墨细环复版').click();
    await wait(async () => (await freshSettings()).activeBallDesign?.design.name === '松墨细环复版', '更新后可单独应用');
    await button(freshStudio, '移除方案 松墨细环复版').click();
    const remove = credentialPage.getByRole('dialog', { name: '移除悬笺球方案' });
    await button(remove, '移除方案').click();
    await freshStudio.getByText('方案已移除。', { exact: true }).waitFor();
    const afterRemove = await freshSettings();
    assert.equal(afterRemove.ballDesigns?.length ?? 0, 0);
    assert.deepEqual(afterRemove.activeBallDesign.design, { ...ballPreset.design, name: '松墨细环复版' });
    assert.equal(afterRemove.activeBallDesign.id, undefined);
    await button(freshStudio, '旧版柔环').click();
    await button(freshStudio, '应用到悬笺球').click();
    await wait(async () => (await freshSettings()).activeBallDesign?.design.legacyAppearance?.motion === 'ripple', '旧版效果仍可应用');
    await button(freshStudio, '另存为插件').click();
    await freshStudio.getByText('方案已保存。', { exact: true }).waitFor();
    const afterLegacy = await freshSettings();
    assert.deepEqual(afterLegacy.floatingBallPresets, [legacyPreset]);
    assert.deepEqual(afterLegacy.ballDesigns[0].design.legacyAppearance, legacyPreset.appearance);
    pass('库内可直接切换内置与插件，移除正在用的方案保留桌面效果，旧版可应用并另存为插件');

    await invoke(fresh, 'open_workbench', { section: 'settings' });
    await visibleTab(credentialPage, 'AI').click();
    await credentialPage.getByRole('combobox', { name: '模型服务' }).selectOption(provider);
    await button(credentialPage, '移除密钥').click();
    const discard = credentialPage.getByRole('dialog', { name: '移除本机密钥？' });
    await button(discard, '移除密钥').click();
    await credentialPage.getByText('待配置密钥', { exact: true }).waitFor();
    assert.equal(await getStatus(credentialPage), false);
  } finally {
    if (!credentialPage.isClosed() && await getStatus(credentialPage)) {
      assert.equal(await invoke(credentialPage, 'remove_ai_credential', { provider }), false);
      assert.equal(await getStatus(credentialPage), false);
    }
  }
  pass('测试专用凭据已移除，正式资料库与系统配置未参与验收');
};
