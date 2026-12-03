import { useId, useState } from 'react';
import { aiError, generatePaperDraft, type AiPaperDraftResult } from './ai-client';
import { useAiServices } from './AiServiceSettings';
import { Icon } from './icons';
import { MarkdownContent } from './PaperMarkdown';

export function PaperDraftAssistant({ target, disabled, onApply }: {
  target: 'template' | 'entry';
  disabled?: boolean;
  onApply: (draft: AiPaperDraftResult) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [description, setDescription] = useState('');
  const [suggestion, setSuggestion] = useState<AiPaperDraftResult>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { connection, current, loading } = useAiServices();
  const available = !loading && Boolean(connection && current?.credentialSaved);
  const generate = async () => {
    if (!connection || !available || !description.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      setSuggestion(await generatePaperDraft({ ...connection, paperKind: target === 'template' ? 'template' : 'note', description:
        (target === 'template' ? '用途：生成可重复填写的模板。\n' : '用途：起草新纸笺。\n') + description.trim() }));
    } catch (reason) {
      setError(aiError(reason, '暂时无法生成草稿，请重试。'));
    } finally { setBusy(false); }
  };
  return <div className="paper-draft-assistant">
    <button type="button" className="plain-button" disabled={disabled || busy}
      aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
      <Icon name="spark" size={15} />AI 辅助起草
    </button>
    {open && <section className="paper-draft-assistant-panel" id={id} aria-label="AI 起草">
      {available ? <>
        <label>用几句话说明用途
          <textarea value={description} maxLength={360} rows={2} disabled={disabled || busy}
            placeholder={target === 'template' ? '例如：给项目团队做周报，需要进展、风险和下周计划'
              : '例如：整理一次项目交接，列出交接对象、待办和复查时间'}
            onChange={event => { setDescription(event.target.value); setSuggestion(undefined); }} />
        </label>
        <button type="button" className="plain-button" disabled={disabled || busy || !description.trim()}
          onClick={() => { void generate(); }}>{busy ? '正在生成…' : '生成草稿'}</button>
        {suggestion && <div className="paper-draft-suggestion" role="group" aria-label="AI 草稿建议">
          <strong>{suggestion.title}</strong>
          <MarkdownContent value={suggestion.body} />
          <button type="button" className="primary-button" disabled={disabled || busy} onClick={() => {
            try {
              onApply(suggestion);
              setError(''); setSuggestion(undefined); setOpen(false);
            } catch (reason) { setError(reason instanceof Error ? reason.message : '无法插入草稿。'); }
          }}>使用草稿</button>
        </div>}
      </> : <p role="status">{loading ? '正在读取模型服务…' : '请先在「设置 → AI」配置模型及密钥。'}</p>}
      {error && <p role="alert">{error}</p>}
    </section>}
  </div>;
}
