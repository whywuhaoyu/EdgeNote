import { chineseFonts, englishFonts, uiFontScaleRange } from './types';
import type { Settings } from './types';
import PaperSelect from './PaperSelect';
import './typography-settings.css';

export default function TypographySettings({ settings, update }: {
  settings: Settings;
  update: (change: Partial<Settings> | ((current: Settings) => Partial<Settings>)) => void;
}) {
  const chineseFont = settings.chineseFont ?? 'notoSans';
  const englishFont = settings.englishFont ?? 'inter';
  const { min, max, step, default: defaultSize } = uiFontScaleRange;
  const fontScale = settings.uiFontScale ?? defaultSize;
  const sizes = Array.from({ length: (max - min) / step + 1 }, (_, index) => min + step * index);
  return <section className="typography-settings" aria-label="全局字体">
    <div className="typography-options">
      <header>
        <h2>全局字体</h2>
        <button type="button" className="plain-button" disabled={chineseFont === 'notoSans' && englishFont === 'inter'}
          onClick={() => update({ chineseFont: undefined, englishFont: undefined })}>恢复默认字体</button>
      </header>
      <label className="typography-option">
        <span>中文字体</span>
        <PaperSelect value={chineseFont} onChange={event => update({ chineseFont: event.target.value as Settings['chineseFont'] })}>
          {chineseFonts.map(([font, label]) => <option key={font} value={font}>{label}{font === 'notoSans' ? '（默认）' : ''}</option>)}
        </PaperSelect>
      </label>
      <label className="typography-option">
        <span>英文字体</span>
        <PaperSelect value={englishFont} onChange={event => update({ englishFont: event.target.value as Settings['englishFont'] })}>
          {englishFonts.map(([font, label]) => <option key={font} value={font}>{label}{font === 'inter' ? '（默认）' : ''}</option>)}
        </PaperSelect>
      </label>
      <div className="typography-size">
        <label className="typography-option">
          <span>界面字号</span>
          <PaperSelect value={fontScale} onChange={event => update({ uiFontScale: Number(event.target.value) })}>
            {sizes.map(size => <option key={size} value={size}>{size}%{size === defaultSize ? '（默认）' : ''}</option>)}
          </PaperSelect>
        </label>
        <button type="button" className="plain-button" disabled={fontScale === defaultSize}
          onClick={() => update({ uiFontScale: defaultSize })}>恢复默认字号</button>
      </div>
    </div>
    <div className="typography-preview" aria-label="字体预览">
      <h2>排版预览</h2>
      <strong>周五的工作清单</strong>
      <p>整理会议要点，确认下周计划。</p>
      <p><span lang="en">EdgeNote</span><kbd>Ctrl + Alt + N</kbd></p>
    </div>
  </section>;
}
