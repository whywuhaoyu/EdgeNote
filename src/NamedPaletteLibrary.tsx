import { useState } from 'react';
import type { NamedPalette } from './types';
import { useAppConfirmation } from './AppConfirmation';
import { islandThemeStyle } from './island-appearance';
import { paletteNameAvailable } from './PaletteGenerator';

export default function NamedPaletteLibrary({ palettes, selected, onApply, onRename, onRemove }: {
  palettes: readonly NamedPalette[];
  selected?: string;
  onApply: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onRemove: (id: string) => void;
}) {
  const { confirm } = useAppConfirmation();
  const [renaming, setRenaming] = useState<string>();
  const [name, setName] = useState('');
  return <section className="island-appearance-options named-palette-library" aria-labelledby="named-palette-title">
    <div className="island-motion-heading"><h2 id="named-palette-title">我的配色</h2>
      {palettes.length > 0 && <small>{palettes.length} 套</small>}</div>
    {!palettes.length && <p className="island-setting-hint">生成后为喜欢的配色命名，就能在这里切换。</p>}
    {palettes.length > 0 && <ul className="named-palette-list">
      {palettes.map(palette => <li key={palette.id} data-active={selected === palette.id || undefined}>
        <div className="named-palette-colors" aria-hidden="true" style={islandThemeStyle('custom', palette.colors)}>
          <i /><i /><i />
        </div>
        {renaming === palette.id
          ? <form className="named-palette-rename" onSubmit={event => {
            event.preventDefault();
            if (paletteNameAvailable(name, palettes, palette.id)) { onRename(palette.id, name.trim()); setRenaming(undefined); }
          }}>
            <input aria-label="新的配色名称" autoFocus maxLength={48} value={name} onChange={event => setName(event.target.value)} />
            <button type="submit" className="primary-button" disabled={!paletteNameAvailable(name, palettes, palette.id)}>保存名称</button>
            <button type="button" className="plain-button" onClick={() => setRenaming(undefined)}>取消</button>
          </form>
          : <>
            <span className="named-palette-name" title={palette.name}>{palette.name}</span>
            <div className="named-palette-actions">
              <button type="button" className="plain-button" aria-label={'应用配色 ' + palette.name}
                aria-pressed={selected === palette.id} onClick={() => onApply(palette.id)}>{selected === palette.id ? '使用中' : '应用'}</button>
              <button type="button" className="plain-button" aria-label={'重命名配色 ' + palette.name}
                onClick={() => { setName(palette.name); setRenaming(palette.id); }}>重命名</button>
              <button type="button" className="plain-button" aria-label={'移除配色 ' + palette.name} onClick={async () => {
                if (await confirm({ title: '移除配色「' + palette.name + '」？', message: '这套配色会从「我的配色」移除。', action: '移除配色' })) onRemove(palette.id);
              }}>移除</button>
            </div>
          </>}
      </li>)}
    </ul>}
  </section>;
}
