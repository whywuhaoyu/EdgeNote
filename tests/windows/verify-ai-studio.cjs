const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { isolatedSnapshotPath, withSnapshotSharingFailure } = require('./verify-v3-paper.cjs');

async function assertCleanPaletteForm(studio) {
  const expand = studio.getByRole('button', { name: '生成配色', exact: true });
  if (await expand.isVisible()) await expand.click();
  assert.equal(await studio.getByRole('textbox', { name: '配色描述' }).inputValue(), '');
  assert.equal(await studio.getByRole('combobox', { name: '生成偏好' }).inputValue(), '');
  assert.equal(await studio.getByRole('group', { name: 'AI 建议描述' }).count(), 0);
  assert.equal(await studio.getByRole('group', { name: '配色预览' }).count(), 0);
  assert.equal(await studio.getByRole('button', { name: '放弃草稿' }).count(), 0);
  assert(await studio.getByRole('button', { name: '生成预览' }).isDisabled());
}

module.exports = async function verifyAiStudio({ main, bench, invoke, state, wait, shot, pass, restart, getPage, run, getPid, probe, windowFor }) {
  const provider = 'glm';
  const testKey = 'edgenote-isolated-' + randomUUID();
  const visibleTab = (page, name) => page.getByRole('tab', { name, exact: true });
  const button = (page, name) => page.getByRole('button', { name, exact: true });
  const getStatus = async page => (await invoke(page, 'get_ai_providers')).find(item => item.id === provider).credentialSaved;
  const layouts = {};
  const viewportSteps = {};
  async function recordViewport(step) {
    viewportSteps[step] = await bench.evaluate(() => {
      const rects = {};
      for (const selector of ['html', 'body', '#root', '.workbench', '.workbench-titlebar', '.workbench-settings', '.settings-panel',
        '.settings-sticky-bar']) {
        const el = document.querySelector(selector);
        rects[selector] = [el.scrollTop, el.getBoundingClientRect().top, el.clientHeight, el.scrollHeight];
      }
      return { scrollY, visualTop: visualViewport.offsetTop, rects };
    });
    fs.writeFileSync(path.join(run, 'ai-studio-viewport.json'), JSON.stringify(viewportSteps, null, 2));
    const checkpoint = viewportSteps[step];
    for (const selector of ['html', 'body', '#root', '.workbench']) {
      assert.equal(checkpoint.rects[selector][0], 0, step + ' ' + selector + ' 不随表单滚动');
    }
    assert(Math.abs(checkpoint.rects['.workbench-titlebar'][1]) <= 2 && checkpoint.scrollY === 0,
      step + ' 窗口标题栏保持可见');
  }
  const centerInSettings = anchor => anchor.evaluate(node => {
    const scroll = node.closest('.workbench-settings');
    const viewport = scroll.getBoundingClientRect();
    const target = node.getBoundingClientRect();
    const sticky = scroll.querySelector('.settings-sticky-bar').getBoundingClientRect().bottom;
    scroll.scrollTop += (target.top + target.bottom - Math.max(viewport.top, sticky) - viewport.bottom) / 2;
  });
  async function measureStudio(scope, anchor, scene) {
    await bench.evaluate(() => document.fonts.ready.then(() => null));
    const frameBefore = await bench.locator('.workbench').evaluate(node => node.getBoundingClientRect().top);
    await centerInSettings(anchor);
    const measured = await scope.evaluate(node => {
      const edge = node.getBoundingClientRect();
      const controls = [...node.querySelectorAll('button, textarea, input:not([type=hidden]), select, [role=alert], h2, h3, .ai-result-title, .theme-sample-selected')]
        .filter(element => element.getBoundingClientRect().width > 0)
        .map(element => {
          const rect = element.getBoundingClientRect();
          const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
          const textRects = [];
          for (let text = walker.nextNode(); text; text = walker.nextNode()) {
            if (!text.textContent.trim()) continue;
            const range = document.createRange();
            range.selectNodeContents(text);
            textRects.push(...[...range.getClientRects()].filter(r => r.width > 0));
          }
          const centers = textRects.map(r => (r.top + r.bottom) / 2).sort((a, b) => a - b);
          const lines = centers.filter((center, index) =>
            index === 0 || center - centers[index - 1] > parseFloat(getComputedStyle(element).fontSize) / 2).length;
          return { type: element.tagName, sampleNav: element.classList.contains('theme-sample-selected'), label: element.getAttribute('aria-label') ||
            (element.tagName === 'BUTTON' ? element.textContent.trim() : ''), width: Math.round(rect.width),
            x: Math.round(rect.left - edge.left), y: Math.round(rect.top - edge.top), height: Math.round(rect.height), lines,
            clippedText: textRects.some(r => r.left < rect.left - 1 || r.right > rect.right + 1),
            outside: rect.left < edge.left - 1 || rect.right > edge.right + 1 };
        });
      const parts = {};
      for (const [name, selector] of Object.entries({ toolbar: '.ai-composer-toolbar', model: '.ai-model-name',
        modelSettings: '.ai-composer-heading button', direction: '.ai-direction', editor: '.ai-composer-editor',
        palette: '.palette-generator-result', paragraph: '.ai-description-suggestion p', accept: '.ai-description-suggestion button',
        paletteGenerate: '.ai-composer-editor .palette-generator-actions .primary-button',
        paletteSave: '.ai-palette-save-actions .primary-button',
        name: '.ball-preset-save input', actions: '.ball-preset-save .ball-preset-actions' })) {
        const rect = node.querySelector(selector)?.getBoundingClientRect();
        if (rect?.width) parts[name] = { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      }
      return { window: [innerWidth, innerHeight], frameTop: document.querySelector('.workbench').getBoundingClientRect().top,
        tone: document.querySelector('.workbench').dataset.tone,
        fontScale: getComputedStyle(document.documentElement).getPropertyValue('--ui-font-scale').trim(),
        formWidth: Math.round(edge.width), overflow: node.scrollWidth - node.clientWidth, parts,
        pageOverflow: document.documentElement.scrollWidth - innerWidth, controls };
    });
    measured.frameTopBeforeCapture = frameBefore;
    layouts[scene] = measured;
    fs.writeFileSync(path.join(run, 'ai-studio-layout.json'), JSON.stringify(layouts, null, 2));
    await shot(bench, 'ai-studio-' + scene);
    assert(measured.overflow <= 1 && measured.pageOverflow <= 1, scene + ' 编辑区与整页没有横向溢出');
    assert.deepEqual(measured.controls.filter(control => control.outside), [], scene + ' 编辑控件没有越出边界');
    const titlesAndButtons = measured.controls.filter(control => control.sampleNav || ['H2', 'H3', 'STRONG', 'BUTTON'].includes(control.type));
    assert.deepEqual(titlesAndButtons.filter(control => control.lines > 1 || control.clippedText), [],
      scene + ' 短标题和按钮文字单行完整显示');
    const { toolbar, model, modelSettings, direction, editor, palette, paragraph, accept, name, actions, paletteGenerate, paletteSave } = measured.parts;
    const largeType = Number(measured.fontScale || 1) > 1;
    if (model) {
      const gap = modelSettings.left - model.right;
      assert(gap >= 0 && gap <= 16, scene + ' 模型名旁可直接进入模型设置');
      const sameRow = direction.top < model.bottom && model.top < direction.bottom;
      assert(sameRow || (largeType && direction.top >= model.bottom), scene + ' 模型和偏好同排，大字号可分行');
    }
    if (palette && measured.window[0] >= 1000 && !largeType) {
      assert(editor.right < palette.left && Math.abs(editor.top - palette.top) <= 2, scene + ' 宽窗编辑与预览并排、顶边对齐');
      assert(Math.abs(toolbar.left - editor.left) <= 2 && Math.abs(toolbar.right - palette.right) <= 2,
        scene + ' 工具栏铺满编辑和预览两列');
      assert(Math.abs(paletteGenerate.top - paletteSave.top) <= 1 && Math.abs(paletteGenerate.bottom - paletteSave.bottom) <= 1,
        scene + ' 左右操作按钮共用同一水平线');
    }
    if (palette && (measured.window[0] <= 700 || largeType)) {
      assert(editor.bottom <= palette.top && Math.abs(editor.left - palette.left) <= 2 &&
        Math.abs(editor.right - palette.right) <= 2, scene + ' 窄窗候选排在编辑器下方并与编辑器等宽');
    }
    if (accept) assert(paragraph.bottom <= accept.top + 1, scene + ' 采纳按钮独占建议末行');
    if (name && actions) {
      if (measured.window[0] >= 1000) assert(Math.abs(name.bottom - actions.bottom) <= 2 && name.right <= actions.left,
        scene + ' 宽窗方案名与保存操作底边对齐');
      else assert(actions.top >= name.bottom && Math.abs(name.right - actions.right) <= 2, scene + ' 窄窗名称满行，操作在下方');
    }
  }
  async function withNativeLayout(runScene, { width = 700, height = 520, tone = 'dark', fontScale = 120 } = {}) {
    const frame = windowFor('悬笺 · 纸笺中心');
    assert.ok(frame);
    const initial = (await state()).data.settings;
    const applySettings = async settings => {
      const result = await invoke(bench, 'apply_operation', { generation: (await state()).generation,
        operation: { type: 'setSettings', settings } });
      assert(result.applied && !result.snapshot.saveError);
    };
    try {
      probe('resize', frame.hwnd, Math.round(width * frame.dpi / 96), Math.round(height * frame.dpi / 96));
      await applySettings({ ...initial, islandTheme: tone === 'dark' ? 'graphite' : 'rice', activeNamedPalette: undefined,
        uiFontScale: fontScale });
      await wait(() => bench.evaluate(([w, h, tone, scale]) => Math.abs(innerWidth - w) <= 2 && Math.abs(innerHeight - h) <= 2 &&
        document.querySelector('.workbench')?.dataset.tone === tone &&
        Number(getComputedStyle(document.documentElement).getPropertyValue('--ui-font-scale').trim() || 1) === scale / 100,
      [width, height, tone, fontScale]), '应用隔离原生窗口尺寸、明暗主题与字号');
      await runScene();
    } finally {
      await applySettings(initial);
      probe('resize', frame.hwnd, frame.width, frame.height);
      await wait(() => bench.evaluate(width => Math.abs(innerWidth - width) <= 2, frame.width * 96 / frame.dpi),
        '恢复偏好设置窗口尺寸');
    }
  }
  async function checkEditorScroll(field, scene) {
    const themes = {};
    for (const tone of ['light', 'dark']) {
      await withNativeLayout(async () => {
        await centerInSettings(field);
        // 对比同为常态的滑块，避免上一步操作把鼠标留在外层滑块上。
        await bench.mouse.move(2, 2);
        themes[tone] = await field.evaluate(input => {
          const scrollStyle = node => {
            const thumb = getComputedStyle(node, '::-webkit-scrollbar-thumb');
            return { width: getComputedStyle(node, '::-webkit-scrollbar').width, thumb: thumb.backgroundColor,
              radius: thumb.borderTopLeftRadius, edge: thumb.borderLeftWidth,
              button: getComputedStyle(node, '::-webkit-scrollbar-button').display };
          };
          input.scrollTop = input.scrollHeight;
          return { field: scrollStyle(input), settings: scrollStyle(input.closest('.workbench-settings')),
            bottom: input.scrollTop, max: input.scrollHeight - input.clientHeight };
        });
        const { field: current, settings, bottom, max } = themes[tone];
        assert(max > 0 && bottom > 0 && Math.abs(bottom - max) <= 1, scene + ' 多行输入能滚动到末尾');
        assert.deepEqual(current, settings, scene + ' 输入框和设置外层的轨道、滑块和按钮样式一致');
        assert(Math.abs(parseFloat(current.width) - 10) <= 0.6);
        assert(Math.abs(parseFloat(current.edge) - 2) <= 0.6);
        assert(parseFloat(current.radius) > 0 && current.thumb !== 'rgba(0, 0, 0, 0)');
        assert.equal(current.button, 'none');
        await shot(bench, scene + '-scroll-' + tone + '-700-120');
        await field.evaluate(input => { input.scrollTop = 0; });
      }, { tone });
    }
    assert.notEqual(themes.light.field.thumb, themes.dark.field.thumb, scene + ' 滑块跟随明暗主题');
    fs.writeFileSync(path.join(run, scene + '-scroll.json'), JSON.stringify(themes, null, 2));
  }
  const completeOwnedPicker = async (pressed, title, file, save = false) => {
    pressed.catch(() => {});
    await wait(() => {
      const result = spawnSync('python', [path.join(__dirname, 'select-owned-file.py'), String(getPid()), title, file,
        ...(save ? ['--save'] : [])], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      if (result.status === 2) return false;
      assert.equal(result.status, 0, result.error?.message || result.stderr);
      return true;
    }, '隔离原生文件选择器 ' + title, 10000);
    return await pressed;
  };
  const chooseFile = (studio, name, title, file, save = false) =>
    completeOwnedPicker(button(studio, name).click(), title, file, save);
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
      checked: '#492E67', checkedText: '#FFFFFF', success: '#245241', warning: '#714219', danger: '#7B3137', spiritEye: '#244A52' };
    const suggestions = [
      '以旧纸和松针为灵感，背景用暖白，侧栏和卡片稍浅，正文用深松墨，辅助文字用灰绿。主按钮用深绿和白字，次按钮及链接用稳重蓝绿。输入框、下拉与关闭的开关保留浅色底和清楚边线，开启、复选勾与滑杆进度沿用松绿。悬停略加浅绿，选中加深，焦点用清晰描边。完成、临期和逾期采用可区分的绿、赭、红，弱化大面积高饱和度。',
      '以雨后松林为灵感，窗口用柔和灰白，侧栏、卡片和弹窗提高一层明度。正文与标题是深松墨，次要文字是冷灰绿，主按钮深绿配浅字，链接和次按钮采用灰蓝。边线简洁，搜索、下拉和开关关闭态用浅底，开启、复选和滑杆使用紫灰作为区分。悬停和选中分两级浅绿，焦点描边加深，禁用态降饱和。完成、临期、逾期保留稳定的绿、琥珀和朱砂，兼顾文字对比。',
      '用森林营地的夜色作深色主题，整窗取近黑蓝，侧栏、菜单、卡片和弹窗采用分层暖岩灰。标题和正文以浅杏色照亮，日期与占位使用偏米灰，主按钮是温暖铜橙配深色文字，次按钮和链接以淡松绿强调。输入与下拉用细铜灰线，开关未启用用深灰，开启和已勾复选框、滑杆用暖红铜。悬停提亮，选中再加半级暖色，焦点用杏白描边，禁用保留可读。完成用青绿，临期用明金，逾期与错误用低饱和朱砂。',
      '参考浅色瓷器，窗口用偏白的雾青，侧栏、菜单、卡片和弹窗向浅蓝过渡。标题和正文使用深墨蓝，日期与辅助文字用灰绿，主按钮用深青配白字。输入框、下拉、关闭态开关和复选框用浅底和清晰灰线，开启态与滑杆统一用深青。悬停略微偏蓝，选中加深一级，焦点描边用冷蓝，禁用状态留足对比。完成、临期与逾期分别使用青绿、琥珀、暗红。',
    ];
    const directions = ['old-paper', 'rain-pines', 'copper-camp', 'porcelain'];
    const ballSuggestions = [
      '把球面做成一枚磨砂青瓷印章，完整的圆沿占满外框，左上是一条冷白釉光，右下收成较深的青灰。底色从烟蓝过渡到墨绿，只有靠近外缘的细线使用浅青，中心保留一片连续安静的深色，不在数字后面贴矩形底板。数量放在右上角，浅米白的字与底色有明确反差，提醒标题优先单行，太长时在结尾省略。日常状态让一颗小光点沿边缘走完六秒一圈，只改变亮度和位置；悬停时让釉线稍微提亮，按下时内收一瞬便复位。专注时改用固定细环，临近截止才换琥珀边，关闭动效仍能读清所有信息。最小尺寸也要给中心图标、角标和外缘留出空隙，不压住正文。',
      '以傍晚投进书房的一束光为线索，把外形改成矮而舒展的圆角纸签。上缘保留窄窄的暖金色，主体由深海蓝缓慢过渡到紫黑，纹理只放在两端，文字所在的一段保持平整。标题靠左，倒计时另起一行使用较轻的数字，右侧徽标只占一角；浅杏色文字直接压在深底上，与边线分开，不加黑色描边。平时让短反光从左到右移动，约七秒就回到起点。悬停略微扩大反光，按下时边线收紧；专注时保留静态纸面，五分钟临期再用铜橙色强调倒计时。用户减少动效时停住装饰，调到最小尺寸后仍能看清数字，字和左右两个圆角始终保持间距。',
    ];
    // 用可区分的测试建议验证近期记录只发送八条，服务端的相似度由 Rust 测试覆盖。
    for (const motif of ['银杏叶脉', '银色刻度', '折纸尾翼', '冰湖等高线', '抛光铜钮', '夜航灯标', '细砂石纹', '朱红漆盒']) {
      ballSuggestions.push('以' + motif + '替换球面的装饰元素。' + ballSuggestions[0]);
    }
    const ballDirections = ['ball-porcelain', 'ball-two-ink', 'ball-clay', 'ball-metal', 'ball-geometric',
      'ball-rain-glass', 'ball-radio', 'ball-night-navigation', 'ball-mineral', 'ball-enamel'];
    const ballReplies = ballSuggestions.map((description, i) => ({ description, directionId: ballDirections[i] }));
    assert(ballSuggestions.every(text => [...text].length >= 220 && [...text].length <= 360));
    const selectedBall = {
      format: 'edgenote.ball-design', version: 1, name: 'AI 细环', base: { style: 'outline' },
      // 与原生低对比模型用例的修正结果相同：保留徽标底色，前景交给真实渲染器。
      layout: { badge: { x: 71, y: 27, scale: 1, background: '#374157' } },
      layers: [{ id: 'ring', geometry: { kind: 'ellipse', cx: 50, cy: 50, rx: 42, ry: 42 },
        stroke: { color: '#39594A', width: 3 } }],
      states: { idle: { tracks: [{ layerId: 'ring', property: 'opacity', durationMs: 2600, repeat: true,
        easing: 'ease-in-out', keyframes: [{ offset: 0, value: .45 }, { offset: .5, value: .9 }, { offset: 1, value: .45 }] }] } },
    };
    await bench.evaluate(({ color, selectedBall, suggestions, directions, ballReplies }) => {
      const nativeFetch = window.fetch.bind(window);
      const calls = [];
      const commands = ['suggest_ai_description', 'generate_theme_palette', 'generate_ball_design', 'generate_paper_draft'];
      const mock = {
        calls, failNext: false, suggestionErrors: [], suggestionsReturned: 0, ballSuggestionsReturned: 0, ballDesignError: '',
        holdNextPalette: false, holdNextSuggestion: false, holdNextBall: false,
      };
      window.__edgenoteAiTest = mock;
      window.fetch = async (input, options) => {
        const url = new URL(input instanceof Request ? input.url : input, location.href);
        const command = url.pathname.slice(1);
        if (url.origin !== 'http://ipc.localhost') return nativeFetch(input, options);
        if (command === 'apply_operation' && mock.holdNextPaletteClear) {
          const operation = JSON.parse(options.body).operation;
          if (operation?.type === 'setSettingsDraft' && operation.slot === 'palette' && operation.draft === null) {
            mock.holdNextPaletteClear = false;
            await new Promise(resolve => { mock.releasePaletteClear = resolve; });
          }
        }
        if (!commands.includes(command)) return nativeFetch(input, options);
        const args = JSON.parse(options.body);
        const reply = (payload, status) => new Response(JSON.stringify(payload), { headers: {
          'Content-Type': 'application/json', 'Tauri-Response': status,
        } });
        if (command === 'generate_paper_draft') {
          const papers = mock.paperCalls ??= [];
          papers.push(args.request);
          if (mock.rejectNextPaper) {
            mock.rejectNextPaper = false;
            await new Promise(resolve => { mock.releasePaperError = resolve; });
            return reply('与上次结构相近，请再次生成。','error');
          }
          return reply({title: '起草预览 ' + papers.length, body: '## 本周任务\n- 核对交接清单'}, 'ok');
        }
        calls.push({ command, ...args.request });
        if (mock.failNext) {
          mock.failNext = false;
          return reply('模拟服务暂时不可用。', 'error');
        }
        if (command === 'suggest_ai_description') {
          const error = mock.suggestionErrors.shift();
          if (error) return reply(error, 'error');
          if (args.request.target === 'ball') return reply(ballReplies[mock.ballSuggestionsReturned++], 'ok');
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
        if (command === 'generate_ball_design' && mock.ballDesignError) {
          const error = mock.ballDesignError;
          mock.ballDesignError = '';
          return reply(error, 'error');
        }
        return reply(command === 'generate_theme_palette' ? { name: '雨后松林', colors: color } : selectedBall, 'ok');
      };
    }, { color, selectedBall, suggestions, directions, ballReplies });

    const paperBrief = '准备周会的交接清单，保留待填写项';
    const draftTwice = async (area, first) => {
      await button(area, 'AI 辅助起草').click();
      const assistant = area.getByRole('region', {name:'AI 起草'});
      await assistant.getByRole('textbox').fill(paperBrief);
      for (const index of [first, first + 1]) {
        await button(assistant, '生成草稿').click();
        await assistant.getByText('起草预览 ' + index, {exact:true}).waitFor();
      }
    };
    await visibleTab(bench, '纸笺模板').click();
    const templatesRegion = bench.getByRole('region',{name:'纸笺模板'});
    await button(templatesRegion,'新建模板').click();
    await draftTwice(templatesRegion, 1);
    await invoke(main,'open_workbench',{section:'all'});
    await bench.locator('.workbench-create').click();
    const createNote = bench.getByRole('dialog',{name:'新建纸笺',exact:true});
    const enableMarkdown = button(createNote, '启用 Markdown');
    if (await enableMarkdown.isVisible()) await enableMarkdown.click();
    await draftTwice(createNote, 3);
    await bench.evaluate(()=>{ window.__edgenoteAiTest.rejectNextPaper = true; });
    await button(createNote, '生成草稿').click();
    await wait(()=>bench.evaluate(()=>typeof window.__edgenoteAiTest.releasePaperError === 'function'),'正在重新起草');
    assert(await button(createNote,'使用草稿').isDisabled());
    await bench.evaluate(()=>window.__edgenoteAiTest.releasePaperError());
    await createNote.getByRole('alert').filter({hasText:'与上次结构相近'}).waitFor();
    await createNote.getByText('起草预览 4', {exact:true}).waitFor();
    assert(await button(createNote,'使用草稿').isEnabled());
    await button(createNote, '取消').click();
    const paperCalls = await bench.evaluate(()=>window.__edgenoteAiTest.paperCalls);
    assert.deepEqual(paperCalls.map(call=>call.paperKind), ['template','template','note','note','note']);
    assert(paperCalls.every(call=>call.description.endsWith(paperBrief) && call.variation?.length === 36));
    assert.equal(new Set(paperCalls.map(call=>call.variation)).size, paperCalls.length);
    pass('模板和新纸笺多次起草保留原要求，变化标记和用途正确；生成失败时上次候选仍能使用');
    await invoke(main,'open_workbench',{section:'settings'});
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
    assert.equal(await prompt.getAttribute('aria-describedby'), null, '没有建议时不提示 Tab 采纳');
    await prompt.fill('偏暖，用森林色');
    await measureStudio(themeGenerator, prompt, 'theme-input');
    await bench.evaluate(() => window.__edgenoteAiTest.suggestionErrors.push('模型没有返回主题描述，请重试。'));
    await button(themeGenerator, 'AI 帮我写描述').click();
    const suggestion = themeGenerator.getByRole('group', { name: 'AI 建议描述' });
    await suggestion.getByText(suggestions[0]).waitFor();
    await shot(bench, 'ai-palette-suggestion');
    await recordViewport('before-resize');
    await withNativeLayout(async () => {
      await recordViewport('after-resize');
      const scroll = bench.locator('.workbench-settings');
      const position = await scroll.evaluate(node => node.scrollTop);
      await bench.mouse.move(38, 230);
      await bench.mouse.wheel(0, -180);
      await wait(() => scroll.evaluate((node, from) => node.scrollTop < from, position), '用户滚轮滚动偏好设置');
      await recordViewport('after-wheel');
      await bench.evaluate(() => { window.__edgenoteAiTest.holdNextSuggestion = true; });
      await button(themeGenerator, '换一条描述').click();
      await wait(() => bench.evaluate(() => typeof window.__edgenoteAiTest.releaseSuggestion === 'function'), '新建议已发出');
      await suggestion.waitFor({ state: 'detached' });
      assert.equal(await prompt.inputValue(), '偏暖，用森林色', '等待新建议时收起旧建议并保留原文');
      await recordViewport('after-click');
      await bench.evaluate(() => { window.__edgenoteAiTest.releaseSuggestion(); });
      await suggestion.getByText(suggestions[1]).waitFor();
      assert(await prompt.evaluate(node => document.getElementById(node.getAttribute('aria-describedby'))?.textContent.includes('Tab')));
      await recordViewport('after-suggestion');
      await measureStudio(themeGenerator, suggestion, 'theme-suggestion-dark-narrow');
      await recordViewport('after-scene-position');
      await prompt.press('Tab');
      await recordViewport('after-tab');
      await bench.keyboard.press('Tab');
      await recordViewport('after-focus-next');
      await bench.keyboard.press('Shift+Tab');
      await recordViewport('after-focus-previous');
    });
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
    await measureStudio(themeGenerator, preview, 'theme-preview');
    await withNativeLayout(() => measureStudio(themeGenerator, preview, 'theme-preview-dark-narrow'));
    await withNativeLayout(() => measureStudio(themeGenerator, preview, 'theme-preview-light-narrow'), { tone: 'light', fontScale: 100 });
    await withNativeLayout(() => measureStudio(themeGenerator, preview, 'theme-preview-dark-wide'), { width: 1060, height: 760 });
    pass('AI 配色宽窗的左右按钮同高同线，窄窗上下等宽');
    const cloudCallCount = () => bench.evaluate(() => window.__edgenoteAiTest.calls.length);
    const callsBeforeSave = await cloudCallCount();
    const themeDescription = await prompt.inputValue();
    const paletteName = preview.getByRole('textbox', { name: '方案名称' });
    await paletteName.fill('雨后松林 · 工作');
    await button(bench, '悬笺球').click();
    await button(bench, '主题').click();
    assert.equal(await paletteName.inputValue(), '雨后松林 · 工作');
    assert.equal(await prompt.inputValue(), themeDescription);
    assert.equal(await cloudCallCount(), callsBeforeSave);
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
    const paletteSlot = () => JSON.parse(fs.readFileSync(paletteFile, 'utf8')).workspace.settingsDrafts?.palette;
    const themeDraftOnDisk = () => paletteSlot()?.candidate;
    const waitForDisk = (condition, label) => wait(() => {
      try { return condition(); }
      // 旧文件轮作备份与临时文件就位之间，轮询可能短暂看到目标不存在。
      catch (error) { if (error.code === 'EBUSY' || error.code === 'ENOENT') return false; throw error; }
    }, label);
    await waitForDisk(() => themeDraftOnDisk()?.name === '雨后松林', '候选名称先随草稿落盘');
    const pendingDraft = paletteSlot();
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
      assert.deepEqual(paletteSlot(), pendingDraft, '真实写盘失败保留描述、生成偏好与全部候选字段');
      assert(!(diskSettings().namedPalettes ?? []).some(item => item.id === pendingId));
      await button(preview, '重试保存').scrollIntoViewIfNeeded();
      await measureStudio(themeGenerator, button(preview, '重试保存'), 'theme-write-error');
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
    await waitForDisk(() => !paletteSlot(), '表单内重试成功后主题草稿槽已整份从磁盘清除');
    await assertCleanPaletteForm(themeGenerator);
    await button(bench, '悬笺球').click();
    await button(bench, '主题').click();
    await assertCleanPaletteForm(themeGenerator);
    pass('主题模型设置往返保留描述、预览和手改名称；隔离文件拒绝写入时保留候选，以同一 ID 重试后只落盘一套');
    assert.equal(saved.colors.paper, color.paper);
    await wait(() => bench.locator('.workbench').evaluate(node =>
      getComputedStyle(node).getPropertyValue('--island-paper').includes('#F1ECE1')), '命名配色实时渲染');
    await prompt.fill('新建第二套配色，请继续使用雨后松林为名。');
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
      await waitForDisk(() => themeDraftOnDisk()?.name === '第二页验收方案', '保存正式方案前待测草稿已经落盘');
      await withSnapshotSharingFailure(paletteFile, wait, async () => {
        await button(preview, '保存并应用').click();
        await bench.getByRole('alertdialog', { name: '内容尚未写入磁盘' }).getByRole('button', { name: '知道了' }).click();
        await button(preview, '重试保存').waitFor();
      });
      await button(bench.locator('.settings-feedback'), '重试保存').click();
      await preview.waitFor({ state: 'detached' });
      await waitForDisk(() => !paletteSlot(), '从设置顶部重试成功也整份清除配色草稿');
      await assertCleanPaletteForm(themeGenerator);
      const newlyActive = button(paletteLibrary, '应用配色 第二页验收方案');
      assert.equal(await newlyActive.getAttribute('aria-pressed'), 'true');
      assert.equal(await button(palettePages, '第 2 页').getAttribute('aria-current'), 'page');
      assert.equal(diskSettings().namedPalettes.filter(item => item.name === '第二页验收方案').length, 1);
      assert.equal(await cloudCallCount(), beforePageSave);
      pass('也可从设置顶部重试写盘，成功后定位第六套配色的所在页、显示使用中并结束预览');

      await prompt.fill('用于验证配色已经保存、随后清理草稿单独失败的恢复。');
      await button(themeGenerator, '生成预览').click();
      await previewName.fill('草稿清理失败恢复');
      await waitForDisk(() => themeDraftOnDisk()?.name === '草稿清理失败恢复', '二阶段故障前草稿已落盘');
      await bench.evaluate(() => { window.__edgenoteAiTest.holdNextPaletteClear = true; });
      await button(preview, '保存并应用').click();
      await wait(() => bench.evaluate(() => typeof window.__edgenoteAiTest.releasePaletteClear === 'function'),
        '命名方案已保存，暂停随后清理草稿这一次真实写入');
      assert.equal(diskSettings().namedPalettes.filter(item => item.name === '草稿清理失败恢复').length, 1);
      assert.equal(themeDraftOnDisk().name, '草稿清理失败恢复');
      await withSnapshotSharingFailure(paletteFile, wait, async () => {
        await bench.evaluate(() => window.__edgenoteAiTest.releasePaletteClear());
        const alert = bench.getByRole('alertdialog');
        await button(alert, '知道了').click();
        await button(preview, '重试保存').waitFor();
        assert(await prompt.inputValue(), '清理失败恢复完整描述');
        assert.equal(themeDraftOnDisk().name, '草稿清理失败恢复');
      });
      const headerRetry = button(bench.locator('.settings-feedback'), '重试保存');
      // 文件锁释放后，250ms 自动写入也可能先于点击；两条恢复路径都应结束草稿。
      if (await headerRetry.isVisible()) await headerRetry.click();
      await preview.waitFor({ state: 'detached' });
      await waitForDisk(() => !paletteSlot(), '二阶段失败恢复后完整草稿再次清理并落盘');
      await assertCleanPaletteForm(themeGenerator);
      assert.equal(diskSettings().namedPalettes.filter(item => item.name === '草稿清理失败恢复').length, 1);
      // 原生写盘失败与草稿保存失败可能分别排入提示，恢复后逐一确认这次注入的错误。
      for (let count = 0; count < 3 && await bench.getByRole('alertdialog').isVisible(); count++) {
        const alert = bench.getByRole('alertdialog');
        assert.match(await alert.innerText(), /os error 32/, '只确认此次共享文件锁注入的写盘错误');
        await button(alert, '知道了').click();
      }
      assert.equal(await bench.getByRole('alertdialog').count(), 0);
      await centerInSettings(themeGenerator);
      await shot(bench, 'ai-theme-after-recovered-cleanup');
      pass('方案已落盘后单独拒绝草稿清理，顶部重试恢复完整清理且不重复创建配色');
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
    const ballStudio = bench.getByRole('region', { name: '球面方案', exact: true });
    const customBallSummary = ballStudio.locator('.ball-preset-custom > summary');
    await customBallSummary.click();
    const ballPrompt = ballStudio.getByRole('textbox', { name: '悬笺球方案描述' });
    const shortBallSeed = '细环，静态水线，颜色松绿';
    assert.equal(await ballPrompt.getAttribute('maxlength'), '800');
    await ballPrompt.fill(shortBallSeed);
    await measureStudio(ballStudio.locator('.ball-preset-editor'), ballPrompt, 'ball-input');
    await ballStudio.getByRole('combobox', { name: '生成偏好' }).selectOption({ label: '纸感留白' });
    await button(ballStudio, '生成预览').click();
    await wait(async () => await ballStudio.getByRole('textbox', { name: '方案名称' }).inputValue() === 'AI 细环', '球面方案回填');
    const fullPreview = bench.locator('.island-ball-preview-settings');
    await fullPreview.locator('.ball-design-visual ellipse[stroke="#39594A"]').waitFor();
    const renderedBadge = fullPreview.locator('.island-ball-face[data-has-badge] > .island-ball-value');
    await renderedBadge.waitFor();
    const contrast = await renderedBadge.evaluate(node => {
      const luminance = css => {
        const components = css.match(/[\d.]+/g).slice(0, 3).map(value => Number(value) / 255)
          .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
        return components[0] * .2126 + components[1] * .7152 + components[2] * .0722;
      };
      const { color, backgroundColor } = getComputedStyle(node);
      const [low, high] = [luminance(color), luminance(backgroundColor)].sort((a, b) => a - b);
      return { text: node.textContent, backgroundColor, color, ratio: (high + .05) / (low + .05) };
    });
    assert.match(contrast.text, /[1-9]/);
    assert.equal(contrast.backgroundColor, 'rgb(55, 65, 87)');
    assert(contrast.ratio >= 4.5, '真实徽标数字与模型指定的底色对比 ' + JSON.stringify(contrast));
    const inlinePreview = ballStudio.locator('.ball-preset-preview-stage');
    await inlinePreview.locator('.ball-design-visual ellipse[stroke="#39594A"]').waitFor();
    assert(await inlinePreview.evaluate(node => {
      const bounds = node.getBoundingClientRect();
      const scroller = node.closest('.workbench-settings');
      return bounds.top >= scroller.querySelector('.settings-sticky-bar').getBoundingClientRect().bottom - 1 &&
        bounds.bottom <= scroller.getBoundingClientRect().bottom + 1;
    }), '生成方案后编辑区的球面预览完整可见，无需手动滚动');
    await shot(bench, 'ball-design-inline-preview');
    assert.equal((await state()).data.settings.activeBallDesign, undefined);
    const reveal = button(ballStudio, '查看完整预览');
    const roundTripPreview = async scene => {
      await centerInSettings(reveal);
      await recordViewport(scene + '-editor');
      const scroller = bench.locator('.workbench-settings');
      const before = await scroller.evaluate(node => node.scrollTop);
      await reveal.press('Enter');
      const back = button(fullPreview, '返回编辑方案');
      await back.waitFor();
      await recordViewport(scene + '-preview');
      assert(await back.evaluate(node => {
        const rect = node.getBoundingClientRect();
        const sticky = document.querySelector('.settings-sticky-bar').getBoundingClientRect();
        return rect.top >= sticky.bottom - 1 && rect.bottom <= innerHeight;
      }), '预览返回按钮在吸顶工具栏下方完整可见');
      await shot(bench, scene);
      await back.press('Enter');
      await wait(() => reveal.evaluate(node => document.activeElement === node), '从预览返回原触发按钮');
      await recordViewport(scene + '-returned');
      assert(Math.abs(await scroller.evaluate(node => node.scrollTop) - before) <= 2, '返回编辑方案时恢复滚动位置');
    };
    await roundTripPreview('ball-design-shared-preview');
    assert.equal(await bench.evaluate(() => window.__edgenoteAiTest.calls.at(-1).command), 'generate_ball_design');
    assert.match(await bench.evaluate(() => window.__edgenoteAiTest.calls.at(-1).description), /偏好：纸质底面/);
    await ballStudio.getByRole('textbox', { name: '方案名称' }).fill('松墨细环');
    const ballServices = button(ballStudio, '模型设置');
    const beforeBallReturn = await cloudCallCount();
    await button(bench, '主题').click();
    await button(bench, '悬笺球').click();
    assert.equal(await ballStudio.getByRole('textbox', { name: '方案名称' }).inputValue(), '松墨细环');
    assert.equal(await ballPrompt.inputValue(), shortBallSeed);
    await fullPreview.locator('.ball-design-visual ellipse[stroke="#39594A"]').waitFor();
    await ballServices.click();
    await button(bench, '返回悬笺球外观').click();
    assert.equal(await ballPrompt.inputValue(), shortBallSeed);
    assert.equal(await ballStudio.getByRole('textbox', { name: '方案名称' }).inputValue(), '松墨细环');
    await fullPreview.locator('.ball-design-visual ellipse[stroke="#39594A"]').waitFor();
    assert.equal(await cloudCallCount(), beforeBallReturn);
    await ballStudio.getByRole('textbox', { name: '方案名称' }).scrollIntoViewIfNeeded();
    await shot(bench, 'ai-ball-return-retained');
    await measureStudio(ballStudio.locator('.ball-preset-editor'), ballStudio.getByRole('textbox', { name: '方案名称' }),
      'ball-preview');
    await withNativeLayout(async () => {
      await measureStudio(ballStudio.locator('.ball-preset-editor'), ballStudio.getByRole('textbox', { name: '方案名称' }),
        'ball-preview-dark-narrow');
      await roundTripPreview('ball-design-shared-preview-narrow');
    });
    pass('悬笺球模型设置往返保留编辑区、球面候选、名称与原始描述');
    await wait(async () => (await state()).workspace.settingsDrafts?.ball?.name === '松墨细环', '待保存球面名称进入隔离资料');
    const beforeBallSave = await state();
    await withSnapshotSharingFailure(paletteFile, wait, async () => {
      await button(ballStudio, '保存并应用').click();
      const alert = bench.getByRole('alertdialog', { name: '操作未完成' });
      await button(alert, '知道了').click();
      await ballStudio.locator('.ball-preset-feedback[data-error]').waitFor();
      const failed = await state();
      assert.equal(failed.revision, beforeBallSave.revision);
      assert.deepEqual(failed.data.settings.ballDesigns, beforeBallSave.data.settings.ballDesigns);
      assert.deepEqual(failed.data.settings.activeBallDesign, beforeBallSave.data.settings.activeBallDesign);
      assert.deepEqual(failed.workspace.settingsDrafts.ball, beforeBallSave.workspace.settingsDrafts.ball);
      assert.equal(await ballStudio.getByRole('textbox', { name: '方案名称' }).inputValue(), '松墨细环');
      assert.equal(await ballPrompt.inputValue(), shortBallSeed);
      await shot(bench, 'ai-ball-preserved-after-write-error');
    });
    await button(ballStudio, '保存并应用').click();
    await ballStudio.getByText('方案已保存并应用。', { exact: true }).waitFor();
    const ballPreset = await wait(async () => (await state()).data.settings.ballDesigns?.find(item =>
      item.design.name === '松墨细环'), '命名球面方案保存并应用');
    assert.equal(ballPreset.design.layers[0].stroke.color, '#39594A');
    assert(Object.values(ballPreset.design.states ?? {}).every(scene => !scene.tracks?.length), '模型意外返回的绘图轨道不会进入新球面');
    const committedBall = await state();
    assert.equal(committedBall.revision, beforeBallSave.revision + 1);
    assert.deepEqual(committedBall.data.settings.activeBallDesign, ballPreset);
    assert.equal(committedBall.workspace.settingsDrafts.ball.candidate, undefined);
    assert.deepEqual(diskSettings().activeBallDesign, ballPreset);
    const host = windowFor('悬笺 · 纸笺中心');
    assert.ok(host, '偏好设置原生窗口已打开');
    const scale = host.dpi / 96;
    try {
      for (const [width, height] of [[1060, 760], [700, 520]]) {
        probe('resize', host.hwnd, Math.round(width * scale), Math.round(height * scale));
        await wait(async () => await bench.evaluate(expected => Math.abs(innerWidth - expected) <= 2, width),
          '插件库原生窗口宽度 ' + width);
        await customBallSummary.evaluate(node => node.scrollIntoView({ block: 'start' }));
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
    pass('AI 球面预览可原子保存并应用。真实写盘失败保留原桌面球面和编辑草稿，重试一次完成保存、应用与候选清理');
    pass('插件库在 1060 与 700 像素 Windows 窗口内上下等宽，方案行占满可用宽度');

    const ballAiResult = ballStudio.getByRole('group', { name: '方案预览与保存' });
    const writeBall = button(ballStudio, 'AI 帮我写描述');
    const ballSuggestionPanel = ballStudio.getByRole('group', { name: 'AI 建议描述' });
    const ballName = ballAiResult.getByRole('textbox', { name: '方案名称' });
    const ballSuggestionCalls = () => bench.evaluate(() => window.__edgenoteAiTest.calls.filter(call =>
      call.command === 'suggest_ai_description' && call.target === 'ball'));
    const originalCandidateName = await ballName.inputValue();
    const expectBallError = message => ballStudio.getByRole('alert').filter({ hasText: message }).waitFor();
    for (const error of ['模型生成的球面描述不够详细，请重新生成。', '模型返回的球面描述格式不正确，请重试。',
      '模型返回的球面描述被截断，请重试。']) {
      const before = (await ballSuggestionCalls()).length;
      await bench.evaluate(message => window.__edgenoteAiTest.suggestionErrors.push(message, message), error);
      await writeBall.click();
      await expectBallError(error);
      assert.equal((await ballSuggestionCalls()).length, before + 2, '连续同类模型错误只重试一次');
      assert.equal(await ballPrompt.inputValue(), shortBallSeed);
      assert.equal(await ballName.inputValue(), originalCandidateName);
    }
    const beforeServiceFailure = (await ballSuggestionCalls()).length;
    await bench.evaluate(() => { window.__edgenoteAiTest.failNext = true; });
    await writeBall.click();
    await expectBallError('模拟服务暂时不可用。');
    assert.equal((await ballSuggestionCalls()).length, beforeServiceFailure + 1, '服务错误不自动重新请求');
    const truncatedDesign = '模型修正一次后仍无法预览。模型返回的球面方案不完整，输出被截断，请重试或换一个模型。';
    await bench.evaluate(message => { window.__edgenoteAiTest.ballDesignError = message; }, truncatedDesign);
    const beforeDesignFailure = await cloudCallCount();
    await button(ballStudio, '生成预览').click();
    await expectBallError(truncatedDesign);
    assert.equal(await cloudCallCount(), beforeDesignFailure + 1);
    assert.equal(await ballPrompt.inputValue(), shortBallSeed);
    assert.equal(await ballName.inputValue(), originalCandidateName, '生成中断保留原候选');
    assert.equal((await state()).data.settings.activeBallDesign.id, ballPreset.id);
    await bench.evaluate(() => window.__edgenoteAiTest.suggestionErrors.push('模型没有返回球面描述，请重试。'));
    const beforeEmpty = (await ballSuggestionCalls()).length;
    await writeBall.click();
    await ballSuggestionPanel.getByText(ballSuggestions[0]).waitFor();
    const firstRound = await ballSuggestionCalls();
    assert.equal(firstRound.length, beforeEmpty + 2, '空建议仅补一次且能继续采纳');
    pass('球面空短、格式错误或截断最多补一次建议请求，服务错误直接返回，生成截断可读且保留草稿和候选');
    const seedWithPreference = firstRound.at(-1).description;
    assert(seedWithPreference.startsWith(shortBallSeed) && seedWithPreference.includes('偏好：纸质底面'));
    await measureStudio(ballStudio.locator('.ball-preset-editor'), ballSuggestionPanel, 'ball-suggestion');
    await withNativeLayout(() => measureStudio(ballStudio.locator('.ball-preset-editor'), ballSuggestionPanel,
      'ball-detailed-suggestion-dark-narrow'));
    await ballAiResult.waitFor({ state: 'detached' });
    assert.equal((await state()).data.settings.activeBallDesign.id, ballPreset.id);
    await fullPreview.locator('.ball-design-visual ellipse[stroke="#39594A"]').waitFor();
    await ballPrompt.press('Tab');
    assert.equal(await ballPrompt.inputValue(), ballSuggestions[0]);
    await writeBall.click();
    await ballSuggestionPanel.getByText(ballSuggestions[1]).waitFor();
    const secondRound = (await ballSuggestionCalls()).at(-1);
    assert.equal(secondRound.description, seedWithPreference, '采纳后帮写仍使用亲笔方向与偏好');
    assert.equal(secondRound.previous, ballSuggestions[0]);
    assert.deepEqual(secondRound.recent, [ballReplies[0]]);
    await ballPrompt.press('Tab');
    assert.equal(await ballPrompt.inputValue(), ballSuggestions[1]);
    await button(ballStudio, '生成预览').click();
    await ballName.waitFor();
    const previewInput = await bench.evaluate(() => window.__edgenoteAiTest.calls.at(-1).description);
    assert(previewInput.startsWith(ballSuggestions[1]) && previewInput.includes('偏好：纸质底面'));
    pass('球面新建议同步清除 AI 名称和候选，上方预览回到原来正在使用的方案');

    const tail = '末尾要求保留紫金色徽标，并让所有状态在减少动效时保持静止。';
    const longSeed = ballSuggestions.join('').slice(0, 800 - tail.length) + tail;
    await ballPrompt.fill(longSeed);
    await checkEditorScroll(ballPrompt, 'ball-description');
    await button(ballStudio, '生成预览').click();
    await ballName.waitFor();
    const longRequest = await bench.evaluate(() => window.__edgenoteAiTest.calls.at(-1).description);
    assert.equal(await ballPrompt.inputValue(), longSeed);
    assert(longRequest.startsWith(longSeed) && longRequest.slice(800).includes('偏好：纸质底面'));
    assert([...longRequest].length <= 1000, '完整 800 字原文和生成偏好都在发送上限内');
    for (let i = 2; i < ballSuggestions.length; i += 1) {
      await (i === 2 ? writeBall : button(ballStudio, '换一条描述')).click();
      await ballSuggestionPanel.getByText(ballSuggestions[i]).waitFor();
      const request = (await ballSuggestionCalls()).at(-1);
      assert.equal(request.description, longRequest);
      assert.equal(request.previous, ballSuggestions[i - 1]);
      assert.deepEqual(request.recent, ballReplies.slice(Math.max(0, i - 8), i).reverse());
    }
    await ballPrompt.press('Escape');
    await ballSuggestionPanel.waitFor({ state: 'detached' });
    pass('两条详细球面建议均可 Tab 采纳，发送的请求保留手写方向、最近八条建议和 800 字描述的末尾要求');
    const generations = await bench.evaluate(() => window.__edgenoteAiTest.calls.filter(
      call => call.command === 'generate_theme_palette' || call.command === 'generate_ball_design'));
    for (const command of ['generate_theme_palette','generate_ball_design']) {
      const requests = generations.filter(call=>call.command === command);
      assert(requests.length >= 2 && requests.every(call=>call.variation?.length === 36));
      assert.equal(new Set(requests.map(call=>call.variation)).size, requests.length);
    }
    pass('主题和球面每次生成成品均携带新的变化标记');

    await button(ballStudio, 'JSON 编辑').click();
    const editor = ballStudio.getByRole('textbox', { name: '方案 JSON' });
    await editor.fill('');
    await button(ballStudio, '载入示例').click();
    await button(ballStudio, '验证并预览').click();
    await ballStudio.getByText('验证通过。', { exact: true }).waitFor();
    const validExample = JSON.parse(await editor.inputValue());
    await reveal.click();
    const returnFromJson = button(fullPreview, '返回编辑方案');
    await returnFromJson.waitFor();
    const invalidDraft = JSON.stringify({ ...validExample, rawSvg: 'x'.repeat(2500) });
    await editor.fill(invalidDraft);
    await reveal.waitFor({ state: 'detached' });
    await returnFromJson.click();
    await wait(() => editor.evaluate(node => document.activeElement === node), '原预览按钮消失后返回 JSON 编辑框');
    await recordViewport('ball-json-fallback');
    assert(await button(ballStudio, '仅应用').isDisabled());
    assert(await button(ballStudio, '保存并应用').isDisabled());
    await button(ballStudio, '验证并预览').click();
    await ballStudio.getByRole('alert').waitFor();
    await withNativeLayout(() => measureStudio(ballStudio.locator('.ball-preset-editor'), editor, 'ball-long-json-dark-narrow'));
    await checkEditorScroll(editor, 'ball-json');
    assert.equal(await editor.inputValue(), invalidDraft, '长行 JSON 和错误提示可读，草稿完整保留');
    pass('主题和球面编辑页通过宽窗浅色、窄窗深色大字布局检查，覆盖描述、建议、候选、磁盘写入失败与长行 JSON');
    assert.equal((await state()).data.settings.activeBallDesign.id, ballPreset.id, '非法 JSON 保留原运行中的方案');
    await button(ballStudio, '取消预览').click();

    const exported = path.join(run, '球面方案往返.json');
    await chooseFile(ballStudio, '导出 JSON', '导出悬笺球方案', exported, true);
    await ballStudio.getByText('JSON 方案已导出。', { exact: true }).waitFor();
    const fileDesign = JSON.parse(fs.readFileSync(exported, 'utf8'));
    assert.equal(fileDesign.name, ballPreset.design.name);
    assert.deepEqual(fileDesign.layers, ballPreset.design.layers);
    assert.deepEqual(fileDesign.layout.badge, selectedBall.layout.badge, '导出的方案保留徽标底色与布局，使用动态前景');
    const handEdited = structuredClone(fileDesign);
    handEdited.layout.badge.color = '#273549';
    const imported = await invoke(bench, 'validate_ball_design', { json: JSON.stringify(handEdited) });
    assert.deepEqual(imported.layout.badge, handEdited.layout.badge, '手写插件经原生导入校验保留作者颜色');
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
    assert(await button(ballStudio, '保存并应用').isEnabled());
    await shot(bench, 'ball-reset-retained-verified-json');
    await button(ballStudio, '应用方案 松墨细环').click();
    await wait(async () => (await state()).data.settings.activeBallDesign?.id === ballPreset.id, '恢复验收前已应用球面');
    await button(bench, '主题').click();
    await button(bench, '应用配色 松林晨雾').click();
    await wait(async () => (await state()).data.settings.activeNamedPalette === saved.id, '恢复验收前已应用主题');
    pass('全局恢复清除上方试用预览，使恢复前发出的 AI 回包失效，说明和已验证 JSON 草稿可继续编辑');

    const themeTail = '末尾专属条件是临期标签须保留可辨边框。';
    const fullTheme = '色'.repeat(420 - themeTail.length) + themeTail;
    await assertCleanPaletteForm(themeGenerator);
    await prompt.fill(fullTheme);
    await checkEditorScroll(prompt, 'theme-description');
    await themeGenerator.getByRole('combobox', { name: '生成偏好' }).selectOption({ label: '深色纸面' });
    await bench.evaluate(() => { window.__edgenoteAiTest.failNext = true; });
    await button(themeGenerator, 'AI 帮我写描述').click();
    await themeGenerator.getByRole('alert').filter({ hasText: '模拟服务暂时不可用。' }).waitFor();
    const expectedThemeRequest = fullTheme + '。偏好：采用深色纸面和浅色正文';
    assert.equal(await bench.evaluate(() => window.__edgenoteAiTest.calls.at(-1).description), expectedThemeRequest);
    await button(themeGenerator, '生成预览').click();
    const rebootName = '重开恢复的配色';
    await paletteName.fill(rebootName);
    assert.equal(await bench.evaluate(() => window.__edgenoteAiTest.calls.at(-1).description), expectedThemeRequest);
    await button(preview, '仅应用').click();
    await wait(async () => (await state()).data.settings.islandTheme === 'custom' &&
      !(await state()).data.settings.activeNamedPalette, '仅应用候选配色');
    assert.equal(await paletteName.inputValue(), rebootName);
    assert(!(await state()).data.settings.namedPalettes.some(item => item.name === rebootName));
    await button(bench, '应用配色 松林晨雾').click();
    await wait(async () => (await state()).data.settings.activeNamedPalette === saved.id, '还原测试中的正式选中方案');
    await bench.evaluate(() => { window.__edgenoteAiTest.holdNextPalette = true; delete window.__edgenoteAiTest.releasePalette; });
    await button(themeGenerator, '生成预览').click();
    await wait(() => bench.evaluate(() => typeof window.__edgenoteAiTest.releasePalette === 'function'), '旧资料库的生成请求已挂起');
    const alternateDir = path.join(run, 'AI草稿隔离库');
    fs.mkdirSync(alternateDir);
    const alternateFile = path.join(alternateDir, 'edgenote.json');
    const isolatedData = JSON.parse(fs.readFileSync(paletteFile, 'utf8')).data;
    fs.writeFileSync(alternateFile, JSON.stringify({ ...isolatedData, items: [], completionRecords: [], drafts: {} }));
    const alternate = await completeOwnedPicker(invoke(bench, 'preview_library', { rollback: false }), '选择旧库文件', alternateFile);
    assert((await invoke(bench, 'switch_library', { token: alternate.token })).applied);
    await invoke(main, 'open_workbench', { section: 'settings' });
    await visibleTab(bench, '外观').click();
    await button(bench, '主题').click();
    await button(themeGenerator, '生成配色').click();
    assert.equal(await prompt.inputValue(), '');
    await bench.evaluate(async () => {
      window.__edgenoteAiTest.releasePalette();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    assert.equal(await preview.count(), 0);
    assert(!(await state()).workspace.settingsDrafts?.palette);
    const rollback = await invoke(bench, 'preview_library', { rollback: true });
    assert((await invoke(bench, 'switch_library', { token: rollback.token })).applied);
    await invoke(main, 'open_workbench', { section: 'settings' });
    await visibleTab(bench, '外观').click();
    await button(bench, '主题').click();
    assert.equal(await paletteName.inputValue(), rebootName);
    pass('生成中切到另一测试库，回包未进入新库，切回后原候选名称和内容仍在');
    await button(bench, '悬笺球').click();
    const pendingJson = verifiedJson.slice(0, -1) + '未完成的编辑';
    await editor.fill(pendingJson);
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
    const beforeEditors = await freshSettings();
    const recoveredDrafts = (await invoke(fresh, 'load_snapshot')).workspace.settingsDrafts;
    assert.equal(recoveredDrafts.palette.candidate.name, rebootName);
    assert.equal(recoveredDrafts.palette.composer.description, fullTheme);
    assert.equal(Object.keys(recoveredDrafts.palette.candidate.colors).length, 18);
    assert.equal(recoveredDrafts.ball.rawJson, pendingJson);
    assert(!JSON.stringify(recoveredDrafts).includes(testKey));
    await credentialPage.evaluate(() => {
      const nativeFetch = window.fetch.bind(window);
      window.__restoreModelCalls = [];
      window.fetch = (input, options) => {
        const url = new URL(input instanceof Request ? input.url : input, location.href);
        if (url.origin === 'http://ipc.localhost' && /^\/(?:suggest_ai_description|generate_theme_palette|generate_ball_design)$/.test(url.pathname)) {
          window.__restoreModelCalls.push(url.pathname);
          return Promise.resolve(new Response('"恢复草稿不应请求模型"', { headers: { 'Content-Type': 'application/json', 'Tauri-Response': 'error' } }));
        }
        return nativeFetch(input, options);
      };
    });
    await invoke(fresh, 'open_workbench', { section: 'settings' });
    await visibleTab(credentialPage, '外观').click();
    const reopenedPalette = credentialPage.getByRole('region', { name: 'AI 配色' });
    assert.equal(await reopenedPalette.getByRole('textbox', { name: '配色描述' }).inputValue(), fullTheme);
    assert.equal(await reopenedPalette.getByRole('textbox', { name: '方案名称' }).inputValue(), rebootName);
    await button(credentialPage, '悬笺球').click();
    const freshStudio = credentialPage.getByRole('region', { name: '球面方案', exact: true });
    const restoredEditor = freshStudio.getByRole('textbox', { name: '方案 JSON' });
    await restoredEditor.waitFor();
    assert.equal(await restoredEditor.inputValue(), pendingJson);
    assert(await button(freshStudio, '仅应用').isDisabled());
    assert(await button(freshStudio, '保存并应用').isDisabled());
    await button(freshStudio, 'AI 生成').click();
    assert.equal(await freshStudio.getByRole('textbox', { name: '悬笺球方案描述' }).inputValue(), beforeResetPrompt);
    assert.deepEqual(await credentialPage.evaluate(() => window.__restoreModelCalls), []);
    assert.deepEqual(await freshSettings(), beforeEditors);
    pass('原生重启找回十八项配色与球面未验证 JSON，恢复期间模型请求为零，候选未改变当前主题和桌面球');
    await button(freshStudio, '恢复默认圆球').click();
    await freshStudio.getByText('已恢复默认圆球。', { exact: true }).waitFor();
    assert.equal((await freshSettings()).activeBallDesign, undefined);
    await button(freshStudio, 'JSON 编辑').click();
    const draftEditor = freshStudio.getByRole('textbox', { name: '方案 JSON' });
    await button(freshStudio, '载入示例').click();
    await button(freshStudio, '验证并预览').click();
    await freshStudio.getByText('验证通过。', { exact: true }).waitFor();
    const draft = JSON.parse(await draftEditor.inputValue());
    const otherPreview = credentialPage.locator('.island-ball-preview-settings .ball-design-visual')
      .locator(`[data-layer-id="${draft.layers[0].id}"] [stroke="${draft.layers[0].stroke.color}"]`);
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
    const usedAction = button(freshStudio, '应用方案 松墨细环');
    assert.equal(await usedAction.getAttribute('aria-pressed'), 'true');
    assert.match(await usedAction.innerText(), /使用中$/);
    await used.click();
    await freshStudio.getByRole('textbox', { name: '方案名称' }).fill('松墨细环复版');
    const updateLinkedOriginal = async design => {
      const result = await invoke(credentialPage, 'apply_operation', { generation: (await invoke(fresh, 'load_snapshot')).generation,
        operation: { type: 'saveBallDesign', id: ballPreset.id, design } });
      assert(result.applied);
    };
    await updateLinkedOriginal({ ...ballPreset.design, name: '其他窗口已修改原方案' });
    await freshStudio.getByText('原方案已更改或移除，可将当前草稿另存为新方案。').waitFor();
    assert.equal(await freshStudio.getByRole('textbox', { name: '方案名称' }).inputValue(), '松墨细环复版');
    assert.equal(await button(freshStudio, '另存副本').count(), 0, '原方案已变更时当前草稿走新方案');
    assert(await button(freshStudio, '保存并应用').isEnabled());
    await updateLinkedOriginal(ballPreset.design);
    await button(freshStudio, '另存副本').waitFor();
    await button(freshStudio, '保存并应用').click();
    await freshStudio.getByText('方案已保存并应用。', { exact: true }).waitFor();
    assert.equal((await freshSettings()).activeBallDesign.id, ballPreset.id);
    assert.equal((await freshSettings()).activeBallDesign.design.name, '松墨细环复版');
    await button(freshStudio, '重命名方案 松墨细环复版').click();
    await freshStudio.getByRole('textbox', { name: '新的球面方案名称', exact: true }).fill('松墨细环留存版');
    await button(freshStudio, '保存名称').click();
    await wait(async () => (await freshSettings()).activeBallDesign?.design.name === '松墨细环留存版', '重命名同步使用中显示');
    assert.deepEqual((await freshSettings()).ballDesigns[0].design, { ...ballPreset.design, name: '松墨细环留存版' });
    await freshStudio.getByRole('textbox', { name: '方案名称' }).fill('原方案已移除后的独立草稿');
    await button(freshStudio, '移除方案 松墨细环留存版').click();
    const remove = credentialPage.getByRole('dialog', { name: '移除悬笺球方案' });
    await button(remove, '移除方案').click();
    await freshStudio.getByText('方案已移除。', { exact: true }).waitFor();
    const afterRemove = await freshSettings();
    assert.equal(afterRemove.ballDesigns?.length ?? 0, 0);
    assert.deepEqual(afterRemove.activeBallDesign.design, { ...ballPreset.design, name: '松墨细环留存版' });
    assert.equal(afterRemove.activeBallDesign.id, undefined);
    await freshStudio.getByText('原方案已更改或移除，可将当前草稿另存为新方案。').waitFor();
    assert.equal(await freshStudio.getByRole('textbox', { name: '方案名称' }).inputValue(), '原方案已移除后的独立草稿');
    assert(await button(freshStudio, '保存并应用').isEnabled());
    await button(freshStudio, '旧版柔环').click();
    await button(freshStudio, '仅应用').click();
    await wait(async () => (await freshSettings()).activeBallDesign?.design.legacyAppearance?.motion === 'ripple', '旧版效果仍可应用');
    assert.equal((await freshSettings()).ballDesigns?.length ?? 0, 0, '仅应用不会添加到方案库');
    await button(freshStudio, '保存并应用').click();
    await freshStudio.getByText('方案已保存并应用。', { exact: true }).waitFor();
    const afterLegacy = await freshSettings();
    assert.deepEqual(afterLegacy.floatingBallPresets, [legacyPreset]);
    assert.deepEqual(afterLegacy.ballDesigns[0].design.legacyAppearance, legacyPreset.appearance);
    assert.deepEqual(afterLegacy.activeBallDesign, afterLegacy.ballDesigns[0]);
    pass('库内可直接切换内置与插件，更新或另存可同时应用，旧版方案可仅应用，也可入库并应用');

    await button(credentialPage, '主题').click();
    const discardPalette = button(reopenedPalette, '放弃草稿');
    await discardPalette.click();
    const confirmDiscard = credentialPage.getByRole('dialog', { name: '放弃当前配色草稿？' });
    await button(confirmDiscard, '取消').click();
    assert.equal(await reopenedPalette.getByRole('textbox', { name: '方案名称' }).inputValue(), rebootName);
    const beforeFinalSave = (await invoke(fresh, 'load_snapshot')).workspace.settingsDrafts;
    const finalCandidate = beforeFinalSave.palette.candidate;
    // 从旧版能保存的 24 套继续新增，原有顺序、名称和颜色都必须保留。
    const priorPalettes = [...afterLegacy.namedPalettes];
    while (priorPalettes.length < 24) {
      const index = priorPalettes.length + 1;
      priorPalettes.push({ id: 'capacity-' + index, name: '留存配色 ' + index, colors: finalCandidate.colors });
    }
    const seed = await invoke(credentialPage, 'apply_operation', { generation: legacySeed.generation, operation: {
      type: 'setSettings', settings: { ...afterLegacy, namedPalettes: priorPalettes },
    } });
    assert(seed.applied && !seed.snapshot.saveError);
    // 重启用全新 WebView 配置，显式选回存有隔离凭据的模型服务。
    await button(reopenedPalette, '模型设置').click();
    await credentialPage.getByRole('combobox', { name: '模型服务' }).selectOption(provider);
    await button(credentialPage, '返回主题外观').click();
    await credentialPage.evaluate(description => {
      const previous = window.fetch.bind(window);
      window.fetch = (input, options) => {
        const url = new URL(input instanceof Request ? input.url : input, location.href);
        if (url.origin !== 'http://ipc.localhost' || url.pathname !== '/suggest_ai_description') return previous(input, options);
        window.fetch = previous;
        return new Promise(resolve => {
          window.__finishOldSuggestion = () => resolve(new Response(JSON.stringify({ description, directionId: 'old-paper' }),
            { headers: { 'Content-Type': 'application/json', 'Tauri-Response': 'ok' } }));
        });
      };
    }, suggestions[0]);
    await button(reopenedPalette, 'AI 帮我写描述').click();
    await wait(() => credentialPage.evaluate(() => typeof window.__finishOldSuggestion === 'function'), '旧草稿的建议已发出');
    await button(reopenedPalette, '保存并应用').click();
    await waitForDisk(() => !paletteSlot() && diskSettings().activeNamedPalette === finalCandidate.id, '直接保存成功，命名配色与清空的草稿均已落盘');
    await credentialPage.evaluate(async () => {
      window.__finishOldSuggestion();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    await assertCleanPaletteForm(reopenedPalette);
    const retainedSettings = await freshSettings();
    assert.deepEqual(retainedSettings.namedPalettes, [...priorPalettes, finalCandidate]);
    assert.equal(retainedSettings.namedPalettes.length, 25);
    assert.deepEqual((await invoke(fresh, 'load_snapshot')).workspace.settingsDrafts.ball, beforeFinalSave.ball);
    const afterSaving = await restart();
    await invoke(afterSaving, 'open_workbench', { section: 'settings' });
    credentialPage = await getPage('workbench');
    const restored = await invoke(afterSaving, 'load_snapshot');
    assert.equal(restored.workspace.settingsDrafts?.palette, undefined);
    assert.equal(restored.data.settings.activeNamedPalette, finalCandidate.id);
    assert.deepEqual(restored.workspace.settingsDrafts.ball, beforeFinalSave.ball);
    await visibleTab(credentialPage, '外观').click();
    await button(credentialPage, '主题').click();
    const emptyStudio = credentialPage.getByRole('region', { name: 'AI 配色' });
    await assertCleanPaletteForm(emptyStudio);
    pass('已有 24 套配色时保存并应用第 25 套，保留前 24 套、十八项色值和球面草稿，正常重启后新配色仍使用中');

    await emptyStudio.getByRole('textbox', { name: '配色描述' }).fill('这是另一份等待放弃的描述。');
    await button(emptyStudio, '放弃草稿').click();
    await button(credentialPage.getByRole('dialog', { name: '放弃当前配色草稿？' }), '放弃草稿').click();
    await assertCleanPaletteForm(emptyStudio);
    const afterDiscard = await invoke(afterSaving, 'load_snapshot');
    assert.equal(afterDiscard.workspace.settingsDrafts?.palette, undefined);
    assert.deepEqual(afterDiscard.workspace.settingsDrafts.ball, beforeFinalSave.ball);
    assert.deepEqual(afterDiscard.data.settings, retainedSettings);
    pass('放弃草稿先确认，取消可继续编辑，确认后保留另一编辑器草稿和所有已存方案');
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
