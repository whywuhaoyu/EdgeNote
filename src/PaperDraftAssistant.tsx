import { useId, useState } from 'react';
import { aiError, generatePaperDraft, type AiPaperDraftResult } from './ai-client';
import { useAiServices } from './AiServiceSettings';
import { Icon } from './icons';
import { MarkdownContent } from './PaperMarkdown';

export function PaperDraftAssistant({ target, disabled, sourceText, onOpenServices, onApply }: {
  target: 'template' | 'entry';
  disabled?: boolean;
  sourceText?: string;
  onOpenServices?: () => void;
  onApply: (draft: AiPaperDraftResult, mode?: 'append' | 'replace') => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [description, setDescription] = useState('');
  const [suggestion, setSuggestion] = useState<AiPaperDraftResult>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { connection, current, loading } = useAiServices();
  const available = !loading && Boolean(connection && current?.credentialSaved);
  const trimmedSource = sourceText?.trim() ?? '';
  const hasSourceText = target === 'entry' && Boolean(trimmedSource);
  const sourceTruncated = target === 'entry' && [...trimmedSource].length > 8000;
  const hasExistingBody = target === 'entry' && Boolean(sourceText && sourceText.includes('\n') && sourceText.slice(sourceText.indexOf('\n') + 1).trim());
  const generate = async (organizeSource = false) => {
    const sourceSlice = [...trimmedSource].slice(0, 8000).join('');
    const brief = organizeSource
      ? [description.trim() ? `补充要求：${description.trim()}` : '', `待整理内容：\n${sourceSlice}`].filter(Boolean).join('\n')
      : description.trim();
    if (!connection || !available || !brief || busy) return;
    setBusy(true);
    setError('');
    try {
      const prefix = target === 'template' ? '用途：生成可重复填写的模板。\n'
        : organizeSource ? '用途：整理现有纸笺内容，提炼标题与要点清单。\n' : '用途：起草新纸笺。\n';
      setSuggestion(await generatePaperDraft({ ...connection, paperKind: target === 'template' ? 'template' : 'note', description: prefix + brief }));
    } catch (reason) {
      setError(aiError(reason, '暂时无法生成草稿，请重试。'));
    } finally { setBusy(false); }
  };
  const applyDraft = (mode: 'append' | 'replace') => {
    if (!suggestion) return;
    try {
      onApply(suggestion, mode);
      setError(''); setSuggestion(undefined); setOpen(false);
    } catch (reason) { setError(reason instanceof Error ? reason.message : '无法插入草稿。'); }
  };
  return <div className="paper-draft-assistant">
    <button type="button" className="plain-button" disabled={disabled || busy}
      aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
      <Icon name="spark" size={15} />{hasSourceText ? 'AI 整理 / 起草' : 'AI 辅助起草'}
    </button>
    {open && <section className="paper-draft-assistant-panel" id={id} aria-label="AI 起草">
      {available ? <>
        <label>用几句话说明用途
          <textarea value={description} maxLength={360} rows={2} disabled={disabled || busy}
            placeholder={target === 'template' ? '例如：给项目团队做周报，需要进展、风险和下周计划'
              : hasSourceText ? '可直接点击下方「整理当前内容」，或补充想重点提炼的方向'
              : '例如：整理一次项目交接，列出交接对象、待办和复查时间'}
            onChange={event => { setDescription(event.target.value); setSuggestion(undefined); }} />
        </label>
        <div className="paper-draft-actions">
          <button type="button" className="plain-button" disabled={disabled || busy || !description.trim()}
            onClick={() => { void generate(false); }}>{busy ? '正在生成…' : '生成草稿'}</button>
          {hasSourceText && <button type="button" className="plain-button" disabled={disabled || busy}
            onClick={() => { void generate(true); }}>{busy ? '正在整理…' : '整理当前内容'}</button>}
        </div>
        {suggestion && <div className="paper-draft-suggestion" role="group" aria-label="AI 草稿建议">
          <strong>{suggestion.title}</strong>
          <MarkdownContent value={suggestion.body} />
          {sourceTruncated && <p role="status">当前正文超过 8000 字，仅整理了前 8000 字，建议使用「追加到末尾」避免覆盖后文。</p>}
          <div className="paper-draft-actions">
            <button type="button" className="primary-button" disabled={disabled || busy}
              onClick={() => applyDraft('append')}>{hasExistingBody ? '追加到末尾' : '使用草稿'}</button>
            {hasExistingBody && <button type="button" className="plain-button" disabled={disabled || busy}
              onClick={() => applyDraft('replace')}>替换当前正文</button>}
          </div>
        </div>}
      </> : <div className="paper-draft-unconfigured">
        <p role="status">{loading ? '正在读取模型服务…' : '请先在「设置 → AI」配置模型及密钥。'}</p>
        {!loading && onOpenServices && <button type="button" className="plain-button" disabled={disabled}
          onClick={onOpenServices}>去配置模型服务</button>}
      </div>}
      {error && <p role="alert">{error}</p>}
    </section>}
  </div>;
}
