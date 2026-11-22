import { useId, useState } from 'react';
import type { GeneratedPalette } from './ai-client';
import { generateThemePalette } from './ai-client';
import { AiComposer } from './AiComposer';
import { Icon } from './icons';
import { islandThemeStyle, readablePalette } from './island-appearance';
import { namedPaletteLimit, paletteNameLimit } from './types';
import type { NamedPalette } from './types';

export function paletteNameAvailable(name: string, palettes: readonly NamedPalette[], id?: string) {
  const clean = name.trim();
  return Boolean(clean) && [...clean].length <= paletteNameLimit &&
    !/[\x00-\x1f\x7f-\x9f]/.test(clean) && !palettes.some(item => item.id !== id && item.name.toLowerCase() === clean.toLowerCase());
}

export default function PaletteGenerator({ palettes, onApply, onSave, onOpenServices }: {
  palettes: readonly NamedPalette[];
  onApply: (palette: GeneratedPalette) => void;
  onSave: (scheme: NamedPalette) => void;
  onOpenServices: () => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [preview, setPreview] = useState<GeneratedPalette>();
  const atLimit = palettes.length >= namedPaletteLimit;
  const duplicate = Boolean(name.trim() && !paletteNameAvailable(name, palettes));

  return <section className="island-appearance-options palette-generator" aria-labelledby={id}>
    <div className="island-motion-heading">
      <h2 id={id}>AI 配色</h2>
      <button className="plain-button" type="button" aria-expanded={open} aria-controls={id + '-form'} onClick={() => setOpen(!open)}>
        {open ? '收起' : <><Icon name="spark" size={15} />生成配色</>}
      </button>
    </div>
    {open && <div id={id + '-form'} className="ai-palette-workspace">
      <AiComposer target="palette" placeholder="例如：像旧书一样温暖，墨色清晰，按钮用深松绿"
        generate={generateThemePalette} onOpenServices={onOpenServices} onGenerated={palette => {
          setPreview(readablePalette(palette));
          setName('');
        }} />
      {preview && <div className="palette-generator-result" aria-label="配色预览" role="group">
        <div className="palette-generator-sample" style={islandThemeStyle('custom', preview)}>
          <span><strong>纸面与正文</strong><small>预览笔记的阅读效果</small></span><span>主按钮</span>
        </div>
        <div className="ai-palette-save">
          <label>方案名称<input value={name} maxLength={paletteNameLimit * 2} placeholder="例如：雨后的松林"
            aria-invalid={duplicate || undefined} onChange={event => setName(event.target.value)} /></label>
          <button type="button" className="plain-button" onClick={() => onApply(preview)}>仅应用</button>
          <button type="button" className="primary-button" disabled={atLimit || !name.trim() || duplicate}
            onClick={() => {
              onSave({ id: crypto.randomUUID(), name: name.trim(), colors: preview });
              setPreview(undefined);
            }}>保存并应用</button>
          {atLimit && <small>已保存 24 套方案，可在「我的配色」移除旧方案。</small>}
          {duplicate && <small>请使用 24 字以内、未使用过的名称。</small>}
        </div>
      </div>}
    </div>}
  </section>;
}
