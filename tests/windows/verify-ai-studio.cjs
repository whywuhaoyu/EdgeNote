const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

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

    const color = { paper: '#F1ECE1', ink: '#202C26', button: '#224C41', buttonText: '#FFFFFF' };
    const selectedBall = {
      format: 'edgenote.ball-design', version: 1, name: 'AI 细环', base: { style: 'outline' },
      layers: [{ id: 'ring', geometry: { kind: 'ellipse', cx: 50, cy: 50, rx: 42, ry: 42 },
        stroke: { color: '#39594A', width: 3 } }],
      states: { idle: { tracks: [{ layerId: 'ring', property: 'opacity', durationMs: 2600, repeat: true,
        easing: 'ease-in-out', keyframes: [{ offset: 0, value: .45 }, { offset: .5, value: .9 }, { offset: 1, value: .45 }] }] } },
    };
    await bench.evaluate(({ color, selectedBall }) => {
      const nativeFetch = window.fetch.bind(window);
      const calls = [];
      const commands = ['suggest_ai_description', 'generate_theme_palette', 'generate_ball_design'];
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
    assert(await bench.locator('.named-palette-library').evaluate(node => Boolean(
      node.compareDocumentPosition(document.querySelector('.palette-generator')) & Node.DOCUMENT_POSITION_FOLLOWING)),
    '已有配色库在 AI 生成区上方');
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
    const fullPreview = bench.locator('.island-ball-preview-settings');
    await fullPreview.locator('.ball-design-visual ellipse[stroke="#39594A"]').waitFor();
    assert.equal(await ballStudio.locator('.ball-design-visual').count(), 0, '仅使用原有大预览');
    assert.equal((await state()).data.settings.activeBallDesign, undefined);
    await button(ballStudio, '查看预览').click();
    await shot(bench, 'ball-design-shared-preview');
    assert.equal(await bench.evaluate(() => window.__edgenoteAiTest.calls.at(-1).command), 'generate_ball_design');
    assert.match(await bench.evaluate(() => window.__edgenoteAiTest.calls.at(-1).description), /偏好：优先克制/);
    await ballStudio.getByRole('textbox', { name: '方案名称' }).fill('松墨细环');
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
    await button(freshStudio, '恢复内置球面').click();
    await freshStudio.getByText('已恢复内置球面。', { exact: true }).waitFor();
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
