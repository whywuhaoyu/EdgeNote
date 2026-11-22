import { StitchIcon as Icon } from './icons';
import { StyledText } from './TextFormatting';
import type { Entry } from './types';
import './draft-conflict.css';

export default function DraftConflict({ saved, disabled, onKeep, onDiscard }: {
  saved: Entry;
  disabled?: boolean;
  onKeep: () => void;
  onDiscard?: () => void;
}) {
  return <section className="draft-conflict" aria-label="编辑冲突">
    <div className="draft-conflict-heading">
      <span className="draft-conflict-icon"><Icon name="alert" size={16} /></span>
      <div role="alert"><strong>纸笺在另一窗口更新</strong><p>当前草稿已保留。可先核对已保存的版本。</p></div>
    </div>
    <details className="draft-conflict-preview">
      <summary className="paper-disclosure">查看已保存内容</summary>
      <p tabIndex={0}><StyledText text={saved.text} textStyles={saved.textStyles} /></p>
    </details>
    <div className="draft-conflict-actions">
      {onDiscard && <button type="button" className="plain-button" disabled={disabled} onClick={onDiscard}>放弃此稿</button>}
      <button type="button" className="plain-button" disabled={disabled} onClick={onKeep}>保留此稿</button>
    </div>
  </section>;
}
