import { useState } from 'react';
import { generateThemePalette, isDesktop, type GeneratedPalette, type PaletteProvider } from './api';
import { Icon } from './icons';
import { islandThemeStyle, readablePalette } from './island-appearance';
import PaperSelect from './PaperSelect';

const providers = {
  deepseek: { label: 'DeepSeek', model: 'deepseek-flash' },
  glm: { label: '智谱 GLM', model: 'glm-4.7-flash' },
} satisfies Record<PaletteProvider, { label: string; model: string }>;

export default function PaletteGenerator({ onApply }: { onApply: (palette: GeneratedPalette) => void }) {
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState<PaletteProvider>('deepseek');
  const [model, setModel] = useState(providers.deepseek.model);
  const [key, setKey] = useState('');
  const [description, setDescription] = useState('');
  const [preview, setPreview] = useState<GeneratedPalette>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const generate = async () => {
    if (busy || !isDesktop || !key.trim() || !model.trim() || !description.trim()) return;
    setBusy(true);
    setPreview(undefined);
    setError('');
    try {
      setPreview(readablePalette(await generateThemePalette({ provider, model, apiKey: key, description })));
    } catch (cause) {
      setError(typeof cause === 'string' ? cause : '生成未完成，请稍后再试。');
    } finally {
      setBusy(false);
    }
  };

  const toggle = () => {
    if (open) {
      setKey('');
      setPreview(undefined);
      setError('');
    }
    setOpen(!open);
  };

  return <section className="island-appearance-options palette-generator" aria-labelledby="palette-generator-heading">
    <div className="island-motion-heading">
      <h2 id="palette-generator-heading">生成配色</h2>
      <button className="plain-button" type="button" aria-expanded={open} aria-controls="palette-generator-form" disabled={busy} onClick={toggle}>
        {open ? '收起' : <><Icon name="spark" size={15} />用 AI 生成</>}
      </button>
    </div>
    {open && <form id="palette-generator-form" onSubmit={event => { event.preventDefault(); void generate(); }}>
      <fieldset disabled={busy} aria-describedby="palette-generator-privacy">
        <div className="palette-connection">
          <label>模型服务
            <PaperSelect value={provider} onChange={event => {
              const next = event.target.value as PaletteProvider;
              setProvider(next);
              setModel(providers[next].model);
              setKey('');
              setPreview(undefined);
              setError('');
            }}>
              {Object.entries(providers).map(([id, item]) => <option key={id} value={id}>{item.label}</option>)}
            </PaperSelect>
          </label>
          <label>模型名称<input value={model} maxLength={80} onChange={event => setModel(event.target.value)} required /></label>
          <label>接口密钥<input type="password" value={key} maxLength={512} autoComplete="off" spellCheck={false}
            onChange={event => setKey(event.target.value)} required /></label>
        </div>
        <label>配色描述
          <textarea rows={2} value={description} maxLength={240} placeholder="例如：像旧书一样温暖，墨色清晰，按钮用深松绿"
            onChange={event => setDescription(event.target.value)} required />
        </label>
      </fieldset>
      <div className="palette-generator-actions">
        <p className="island-setting-hint" id="palette-generator-privacy">配色描述会发给 {providers[provider].label}。密钥只在本页临时使用，调用可能产生费用。</p>
        <button type="submit" className="primary-button" disabled={busy || !isDesktop || !key.trim() || !model.trim() || !description.trim()}>
          {busy ? '正在生成…' : '生成预览'}
        </button>
      </div>
      {!isDesktop && <p className="island-setting-hint">请在 Windows 应用中生成配色。</p>}
      {busy && <p className="sr-only" role="status">正在等待模型生成配色</p>}
      {error && <p className="palette-generator-error" role="alert">{error}</p>}
      {preview && <div className="palette-generator-result">
        <div className="palette-generator-sample" style={islandThemeStyle('custom', preview)}>
          <span>纸面和正文预览</span><span>主按钮示例</span>
        </div>
        <button type="button" className="plain-button" onClick={() => onApply(preview)}>应用到自定义主题</button>
      </div>}
    </form>}
  </section>;
}
