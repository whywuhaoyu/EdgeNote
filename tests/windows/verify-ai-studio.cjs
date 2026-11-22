const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

module.exports = async function verifyAiStudio({ main, bench, invoke, state, wait, shot, pass, restart, getPage }) {
  const provider = 'glm';
  const testKey = 'edgenote-isolated-' + randomUUID();
  const visibleTab = (page, name) => page.getByRole('tab', { name, exact: true });
  const button = (page, name) => page.getByRole('button', { name, exact: true });
  const getStatus = async page => (await invoke(page, 'get_ai_providers')).find(item => item.id === provider).credentialSaved;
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

    const color = { paper: '#F1ECE1', ink: '#202C26', button: '#224C41', buttonText: '#FFFFFF' };
    const selectedBall = { name: 'AI 细环', style: 'outline', appearance: { motion: 'ripple', ornament: 'double-ring', accent: '#39594A', intensity: 55 } };
    await bench.evaluate(({ color, selectedBall }) => {
      const nativeFetch = window.fetch.bind(window);
      const calls = [];
      const commands = ['suggest_ai_description', 'generate_theme_palette', 'generate_ball_preset'];
      window.__edgenoteAiTest = { calls, failNext: false };
      window.fetch = async (input, options) => {
        const url = new URL(input instanceof Request ? input.url : input, location.href);
        const command = url.pathname.slice(1);
        if (url.origin !== 'http://ipc.localhost' || !commands.includes(command)) return nativeFetch(input, options);
        const args = JSON.parse(options.body);
        calls.push({ command, ...args.request });
        const reply = (payload, status) => new Response(JSON.stringify(payload), { headers: {
          'Content-Type': 'application/json', 'Tauri-Response': status,
        } });
        if (window.__edgenoteAiTest.failNext) {
          window.__edgenoteAiTest.failNext = false;
          return reply('模拟服务暂时不可用。', 'error');
        }
        if (command === 'suggest_ai_description') {
          const count = calls.filter(item => item.command === command).length;
          return reply({ description: count === 1 ? '旧纸与松针绿，保留温暖光线。' : '雨后森林的清亮绿与浅暖白。' }, 'ok');
        }
        return reply(command === 'generate_theme_palette' ? color : selectedBall, 'ok');
      };
    }, { color, selectedBall });

    await visibleTab(bench, '外观').click();
    await button(bench, '生成配色').click();
    const themeGenerator = bench.getByRole('region', { name: 'AI 配色' });
    const prompt = themeGenerator.getByRole('textbox', { name: '配色描述' });
    await prompt.fill('偏暖，用森林色');
    await button(themeGenerator, 'AI 帮我写描述').click();
    const suggestion = themeGenerator.getByRole('group', { name: 'AI 建议描述' });
    await suggestion.getByText('旧纸与松针绿，保留温暖光线。').waitFor();
    await button(themeGenerator, '换一条描述').click();
    await suggestion.getByText('雨后森林的清亮绿与浅暖白。').waitFor();
    await shot(bench, 'ai-palette-suggestion');
    await prompt.press('Tab');
    assert.equal(await prompt.inputValue(), '雨后森林的清亮绿与浅暖白。');
    assert.equal(await suggestion.count(), 0);
    await prompt.press('Tab');
    assert(await prompt.evaluate(element => document.activeElement !== element), '采纳后 Tab 恢复正常导航');
    const calls = await bench.evaluate(() => window.__edgenoteAiTest.calls);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].description, '偏暖，用森林色');
    assert.equal(calls[1].previous, '旧纸与松针绿，保留温暖光线。');
    assert.notEqual(calls[0].variation, calls[1].variation);
    assert(calls.every(call => call.provider === provider && call.model === models[1].id && !('apiKey' in call)));
    await bench.evaluate(() => { window.__edgenoteAiTest.failNext = true; });
    await button(themeGenerator, '生成预览').click();
    await themeGenerator.getByText('模拟服务暂时不可用。', { exact: true }).waitFor();
    await button(themeGenerator, '生成预览').click();
    const preview = themeGenerator.getByRole('group', { name: '配色预览' });
    await preview.waitFor();
    assert.equal((await state()).data.settings.activeNamedPalette, undefined);
    await preview.getByRole('textbox', { name: '方案名称' }).fill('雨后松林');
    await shot(bench, 'ai-palette-review');
    await button(preview, '保存并应用').click();
    const saved = await wait(async () => {
      const data = (await state()).data.settings;
      return data.namedPalettes?.find(item => item.id === data.activeNamedPalette && item.name === '雨后松林');
    }, '命名配色保存到资料库');
    assert.deepEqual(saved.colors, color);
    await wait(() => bench.locator('.workbench').evaluate(node =>
      getComputedStyle(node).getPropertyValue('--island-paper').includes('#F1ECE1')), '命名配色实时渲染');
    await button(bench, '重命名配色 雨后松林').click();
    await bench.getByRole('textbox', { name: '新的配色名称' }).fill('松林晨雾');
    await button(bench, '保存名称').click();
    await button(bench, '应用配色 松林晨雾').waitFor();
    await shot(bench, 'ai-palette-library');
    pass('两次描述建议不同，可带引导，Tab 采纳一次且恢复导航；模拟请求失败可重试，配色先预览再命名、应用和重命名');

    await button(bench, '悬笺球').click();
    const ballStudio = bench.locator('.ball-preset-settings');
    await ballStudio.locator('summary').click();
    const ballPrompt = ballStudio.getByRole('textbox', { name: '悬笺球方案描述' });
    await ballPrompt.fill('细环，低速涟漪，颜色松绿');
    await ballStudio.getByRole('combobox', { name: '生成偏好' }).selectOption({ label: '轻柔动效' });
    await button(ballStudio, '生成预览').click();
    await wait(async () => await ballStudio.getByRole('textbox', { name: '方案名称' }).inputValue() === 'AI 细环', '球面方案回填');
    assert(!((await state()).data.settings.floatingBallAppearance?.motion === 'ripple'));
    await button(ballStudio, '保存方案').click();
    await button(ballStudio, '应用到悬笺球').click();
    await wait(async () => (await state()).data.settings.floatingBallAppearance?.motion === 'ripple', '应用待机动效');
    await shot(bench, 'ai-ball-preset');
    assert.equal((await state()).data.settings.floatingBallPresets[0].appearance.accent, '#39594A');
    assert.match(await bench.evaluate(() => window.__edgenoteAiTest.calls.at(-1).description), /偏好：优先克制/);
    pass('AI 球面只在已知效果和饰边内组合，工作台可预览、保存、应用方案');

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
    assert.equal((await invoke(fresh, 'load_snapshot')).data.settings.floatingBallAppearance.motion, 'ripple');
    pass('进程重启后保留主题和球面方案，侧栏可与内置主题来回切换，并保持四行底栏');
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
