import { useLayoutEffect, useRef, useState } from 'react';
import type { NamedPalette } from './types';
import { useAppConfirmation } from './AppConfirmation';
import { islandThemeStyle } from './island-appearance';
import { paletteNameAvailable } from './PaletteGenerator';
import { paletteNameLimit } from './types';
import { Icon } from './icons';
import './named-palette-library.css';

const palettesPerPage = 5;

export default function NamedPaletteLibrary({ palettes, selected, revealId, onRevealed, onApply, onRename, onRemove }: {
  palettes: readonly NamedPalette[];
  selected?: string;
  revealId?: string;
  onRevealed: () => void;
  onApply: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onRemove: (id: string) => void;
}) {
  const { confirm } = useAppConfirmation();
  const [renaming, setRenaming] = useState<string>();
  const [name, setName] = useState('');
  const selectedIndex = palettes.findIndex(palette => palette.id === selected);
  const selectedPage = Math.floor(selectedIndex / palettesPerPage);
  const [page, setPage] = useState(() => Math.max(0, selectedPage));
  const lastSelection = useRef(selected);
  const focusEditor = useRef<string>();
  const focusRename = useRef<string>();
  const pageCount = Math.max(1, Math.ceil(palettes.length / palettesPerPage));
  const visiblePage = Math.min(page, pageCount - 1);
  const pageButtons = Math.min(pageCount, 5);
  const firstPageButton = Math.max(0, Math.min(visiblePage - Math.floor(pageButtons / 2), pageCount - pageButtons));
  const firstItem = visiblePage * palettesPerPage;
  const visiblePalettes = palettes.slice(firstItem, firstItem + palettesPerPage);
  const savedRow = useRef<HTMLLIElement>(null);

  useLayoutEffect(() => {
    const selectionChanged = lastSelection.current !== selected;
    lastSelection.current = selected;
    if (selectionChanged && selectedPage >= 0) setPage(selectedPage);
    else if (page !== visiblePage) setPage(visiblePage);
  }, [page, selected, selectedPage, visiblePage]);

  useLayoutEffect(() => {
    if (!revealId) return;
    const index = palettes.findIndex(item => item.id === revealId);
    const targetPage = Math.floor(index / palettesPerPage);
    if (index >= 0 && targetPage !== visiblePage) setPage(targetPage);
    else {
      savedRow.current?.focus();
      onRevealed();
    }
  }, [palettes, revealId, visiblePage, onRevealed]);

  function finishRenaming(id: string) {
    focusRename.current = id;
    setRenaming(undefined);
  }

  return <section className="island-appearance-options named-palette-library" aria-labelledby="named-palette-title">
    <div className="island-motion-heading"><h2 id="named-palette-title">我的配色</h2>
      {palettes.length > 0 && <small>{palettes.length} 套</small>}</div>
    {!palettes.length && <p className="island-setting-hint">保存后的主题会显示在这里，可随时切换。</p>}
    {palettes.length > 0 && <ul id="named-palette-list" className="named-palette-list">
      {visiblePalettes.map(palette => <li key={palette.id} tabIndex={-1} ref={revealId === palette.id ? savedRow : undefined}
        data-active={selected === palette.id || undefined}>
        <div className="named-palette-colors" aria-hidden="true" style={islandThemeStyle('custom', palette.colors)}>
          <i /><i /><i />
        </div>
        {renaming === palette.id
          ? <form className="appearance-library-rename" onSubmit={event => {
            event.preventDefault();
            if (paletteNameAvailable(name, palettes, palette.id)) { onRename(palette.id, name.trim()); finishRenaming(palette.id); }
          }}>
            <input aria-label="新的配色名称" maxLength={paletteNameLimit * 2} value={name} onChange={event => setName(event.target.value)}
              ref={input => {
                if (input && focusEditor.current === palette.id) {
                  focusEditor.current = undefined;
                  input.focus({ preventScroll: true });
                  input.select();
                }
              }} onKeyDown={event => {
                if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.stopPropagation();
                  finishRenaming(palette.id);
                }
              }} />
            <button type="submit" className="primary-button" disabled={!paletteNameAvailable(name, palettes, palette.id)}>保存名称</button>
            <button type="button" className="plain-button" data-library-action="edit" onClick={() => finishRenaming(palette.id)}>取消</button>
          </form>
          : <>
            <span className="named-palette-name" title={palette.name}>{palette.name}</span>
            <div className="appearance-library-actions">
              <button type="button" className={selected === palette.id ? 'plain-button' : 'primary-button'} data-library-action="apply"
                aria-label={'应用配色 ' + palette.name} aria-pressed={selected === palette.id} disabled={selected === palette.id}
                onClick={() => onApply(palette.id)}>{selected === palette.id ? <><Icon name="check" size={14} />使用中</> : '应用'}</button>
              <button type="button" className="plain-button" data-library-action="edit" aria-label={'重命名配色 ' + palette.name}
                ref={button => {
                  if (button && focusRename.current === palette.id) {
                    focusRename.current = undefined;
                    button.focus({ preventScroll: true });
                  }
                }} onClick={() => { focusEditor.current = palette.id; setName(palette.name); setRenaming(palette.id); }}>重命名</button>
              <button type="button" className="plain-button" data-library-action="remove" aria-label={'移除配色 ' + palette.name} onClick={async () => {
                if (await confirm({ title: '移除配色「' + palette.name + '」？', message: '这套配色会从「我的配色」移除。', action: '移除配色' })) onRemove(palette.id);
              }}>移除</button>
            </div>
          </>}
      </li>)}
    </ul>}
    {pageCount > 1 && <nav className="named-palette-pagination" aria-label="配色分页">
      <span className="sr-only" role="status">第 {visiblePage + 1} 页，共 {pageCount} 页</span>
      <button type="button" className="plain-button" aria-controls="named-palette-list" disabled={visiblePage === 0}
        onClick={() => setPage(visiblePage - 1)}>上一页</button>
      {Array.from({ length: pageButtons }, (_, offset) => firstPageButton + offset).map(index => <button type="button" key={index} className="plain-button"
        aria-controls="named-palette-list" aria-label={`第 ${index + 1} 页`} aria-current={index === visiblePage ? 'page' : undefined}
        onClick={() => setPage(index)}>{index + 1}</button>)}
      <button type="button" className="plain-button" aria-controls="named-palette-list" disabled={visiblePage === pageCount - 1}
        onClick={() => setPage(visiblePage + 1)}>下一页</button>
    </nav>}
  </section>;
}
