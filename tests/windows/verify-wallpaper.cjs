const assert = require('node:assert/strict');

module.exports = async function verifyWallpaper({ main, invoke, state, change, wait, shot, pass, restart, getPage }) {
  let bench;
  const button = (page, name) => page.getByRole('button', { name, exact: true });
  const app = () => main.getByTestId('app');
  const center = () => bench.locator('.workbench');
  const centerWallpaper = () => center().locator('.workbench-body').getByTestId('window-wallpaper');
  const panelWallpaper = () => main.getByTestId('island-feed').getByTestId('window-wallpaper');
  const settings = async () => (await state()).data.settings;
  const imageSetting = async () => (await settings()).backgroundImage;
  const saveSettings = async patch => change(main, { type: 'setSettings', settings: { ...await settings(), ...patch } });
  const appearance = ({ islandCompactOpacity, islandPanelOpacity, surfaceOpacities }) =>
    ({ islandCompactOpacity, islandPanelOpacity, surfaceOpacities });
  const waitSaved = (test, message) => wait(async () => {
    const snapshot = await state();
    return snapshot.savedRevision === snapshot.revision && !snapshot.saveError && test(snapshot.data.settings);
  }, message);
  const wallpaperSettings = () => bench.getByRole('region', { name: '共享背景图片', exact: true });
  const fileInput = () => wallpaperSettings().locator('input[type=file][aria-label="背景图片文件"]');

  async function openSettings() {
    await invoke(main, 'open_workbench', { section: 'settings' });
    bench = await getPage('workbench');
    await bench.getByRole('tab', { name: '外观', exact: true }).click();
    await button(bench.getByRole('group', { name: '外观对象', exact: true }), '背景图片').click();
    await wallpaperSettings().waitFor();
  }

  async function openCenter() {
    await invoke(main, 'open_workbench', { section: 'all' });
    bench = await getPage('workbench');
    await center().locator('.workbench-heading h1').waitFor();
  }

  async function fixture(name, width, height, colors) {
    const png = await bench.evaluate(({ width, height, colors }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      const wash = context.createLinearGradient(0, 0, width, height);
      wash.addColorStop(0, colors[0]);
      wash.addColorStop(1, colors[1]);
      context.fillStyle = wash;
      context.fillRect(0, 0, width, height);
      context.globalAlpha = .45;
      context.fillStyle = colors[2];
      context.beginPath();
      context.arc(width * .28, height * .46, Math.min(width, height) * .32, 0, 2 * Math.PI);
      context.fill();
      return canvas.toDataURL('image/png').split(',')[1];
    }, { width, height, colors });
    return { name, mimeType: 'image/png', buffer: Buffer.from(png, 'base64') };
  }

  async function saveOpacity(value) {
    const input = wallpaperSettings().getByRole('spinbutton', { name: '图片不透明度数值', exact: true });
    await input.fill(String(value));
    await input.press('Enter');
    await waitSaved(current => current.backgroundImage?.opacity === value, '保存背景图片不透明度 ' + value);
  }

  const visualLayerMatches = (layer, { dataUrl, opacity }, width, height) => layer.evaluateAll((nodes, expected) => {
    if (nodes.length !== 1) return false;
    const node = nodes[0];
    const { opacity, pointerEvents } = getComputedStyle(node);
    const image = node.querySelector('img');
    const area = node.getBoundingClientRect();
    return image?.complete && image.getAttribute('src') === expected.dataUrl &&
      image.naturalWidth === expected.width && image.naturalHeight === expected.height &&
      image.alt === '' && node.getAttribute('aria-hidden') === 'true' && area.width > 0 && area.height > 0 &&
      Number(opacity) === expected.opacity / 100 && pointerEvents === 'none' && getComputedStyle(image).objectFit === 'cover';
  }, { dataUrl, opacity, width, height });

  const mode = value => wait(async () => await app().getAttribute('data-mode') === value, '窗口状态 ' + value);
  async function expand(dock) {
    if (await app().getAttribute('data-mode') !== 'peek') {
      await mode('compact');
      await main.getByTestId(dock === 'float' ? 'floating-island-ball' : 'capsule').dispatchEvent('click');
      await mode('peek');
    }
    const pin = button(main, '固定展开');
    if (await pin.isVisible()) await pin.dispatchEvent('click');
  }
  async function fold() {
    if (await app().getAttribute('data-mode') === 'peek') {
      await button(main, '收起纸笺面板').dispatchEvent('click');
      await mode('compact');
    }
    assert.equal(await main.getByTestId('window-wallpaper').count(), 0, '收起后没有背景图片层');
  }

  assert.equal(await imageSetting(), undefined, '原资料沿用无背景图片的默认行为');
  await saveSettings({ dock: 'top', topIslandAutoHide: false, islandExpandTrigger: 'click', islandMotion: 'off',
    islandCompactOpacity: 95, islandPanelOpacity: 93, surfaceOpacities: { island: 83, ball: 74, quickPanel: 77, workbench: 97 } });
  const originalAppearance = appearance(await settings());
  await openSettings();
  assert(await button(wallpaperSettings(), '选择图片').isVisible());
  const largePng = await fixture('隔离测试-横图.png', 2400, 1200, ['#086597', '#e69542', '#2038ba']);
  await fileInput().setInputFiles(largePng);
  await waitSaved(current => current.backgroundImage?.opacity === 30, '上传 PNG 并以默认 30% 不透明度写盘');
  const initial = await imageSetting();
  assert.match(initial.dataUrl, /^data:image\/jpeg;base64,/);
  const decoded = Buffer.from(initial.dataUrl.split(',')[1], 'base64');
  assert(decoded.length > 0 && decoded.length <= 256 * 1024, 'PNG 转为有体积上限的 JPEG');
  for (const preview of await wallpaperSettings().locator('.wallpaper-preview-sheet').all()) {
    await wait(() => visualLayerMatches(preview.getByTestId('window-wallpaper'), initial, 1920, 960), '双预览显示压缩后图片');
  }
  await shot(bench, 'wallpaper-shared-previews');

  await fileInput().setInputFiles({ name: '不是图片.png', mimeType: 'image/png', buffer: Buffer.from('invalid image fixture') });
  await wallpaperSettings().getByRole('alert').filter({ hasText: /^请选择有效的 JPG、PNG 或 WebP 图片。$/ }).waitFor();
  assert.deepEqual(await imageSetting(), initial, '伪装图片未替换既有设置');
  const rejected = await invoke(bench, 'apply_operation', {
    generation: (await state()).generation,
    operation: { type: 'setSettings', settings: { ...await settings(), backgroundImage: { opacity: 23, dataUrl: 'https://example.invalid/photo.jpg' } } },
  });
  assert.equal(rejected.applied, false, '原生资料库拒绝远程图片字符串');
  assert.deepEqual(await imageSetting(), initial, '原生拒绝无效值后保留旧图片');

  await saveOpacity(62);
  assert(await button(wallpaperSettings(), '替换图片').isVisible());
  await fileInput().setInputFiles(await fixture('隔离测试-竖图.png', 480, 680, ['#195b87', '#ed903e', '#468581']));
  await waitSaved(current => current.backgroundImage?.opacity === 62 && current.backgroundImage.dataUrl !== initial.dataUrl,
    '替换图片时保留已设置的不透明度');
  const selected = await imageSetting();
  assert.deepEqual(appearance(await settings()), originalAppearance);
  pass('共享背景图片可上传压缩与替换，伪装或远程地址被拒绝，旧图与窗口不透明度在失败后保留');

  await openCenter();
  await fold();
  assert(await main.getByTestId('capsule').isVisible(), '桌面收起为纸笺岛');
  await wait(() => visualLayerMatches(centerWallpaper(), selected, 480, 680), '实际纸笺中心加载共享背景图片');
  await expand('top');
  await wait(() => visualLayerMatches(panelWallpaper(), selected, 480, 680), '实际展开面板加载同一 JPEG');
  assert.equal(await app().evaluate(node => getComputedStyle(node).getPropertyValue('--material-alpha').trim()), '77%');
  assert.equal(await center().evaluate(node => getComputedStyle(node).getPropertyValue('--material-alpha').trim()), '97%');
  await shot(bench, 'wallpaper-center-visible');
  await shot(main, 'wallpaper-panel-visible');
  await fold();
  await saveSettings({ dock: 'float' });
  await main.getByTestId('floating-island-ball').waitFor();
  assert.equal(await main.getByTestId('window-wallpaper').count(), 0, '悬笺球收起状态没有图片层');
  await expand('float');
  await wait(() => visualLayerMatches(panelWallpaper(), selected, 480, 680), '悬笺球展开后的纸笺面板使用同一背景');
  await fold();
  pass('纸笺中心和展开面板绘制同一张背景，收起的纸笺岛和悬笺球继续显示各自原有表面');

  await openSettings();
  await saveOpacity(0);
  assert.deepEqual(await imageSetting(), { ...selected, opacity: 0 }, '将图片调至 0% 不移除文件');
  await openCenter();
  await centerWallpaper().waitFor({ state: 'detached' });
  await expand('float');
  assert.equal(await panelWallpaper().count(), 0, '0% 时展开面板也没有背景图片层');
  await shot(bench, 'wallpaper-center-hidden');
  await shot(main, 'wallpaper-panel-hidden');
  assert.deepEqual(appearance(await settings()), originalAppearance);
  await fold();
  await openSettings();
  await saveOpacity(62);
  pass('背景图片不透明度独立于窗口效果，0% 能关闭两个窗口的显示并可直接调回');

  main = await restart();
  await openCenter();
  assert.deepEqual(await imageSetting(), selected, '重启后回读 JPEG 数据与图片不透明度');
  await wait(() => visualLayerMatches(centerWallpaper(), selected, 480, 680), '重启后中心仍实际绘制图片');
  await expand('float');
  await wait(() => visualLayerMatches(panelWallpaper(), selected, 480, 680), '重启后展开仍实际绘制图片');
  await fold();
  await openSettings();
  await button(wallpaperSettings(), '移除图片').click();
  await waitSaved(current => current.backgroundImage === undefined, '移除背景图片已写盘');
  assert(await button(wallpaperSettings(), '选择图片').isVisible());
  main = await restart();
  await openCenter();
  assert.equal(await imageSetting(), undefined);
  await centerWallpaper().waitFor({ state: 'detached' });
  assert.deepEqual(appearance(await settings()), originalAppearance);
  await expand('float');
  assert.equal(await panelWallpaper().count(), 0);
  await fold();
  pass('重启可恢复已保存背景与不透明度，移除后再次启动时两个窗口都移除图片，窗口设置不变');
};
