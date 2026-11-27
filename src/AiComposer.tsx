import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { aiError, suggestAiDescription } from './ai-client';
import type { AiRequest, AiSuggestion, AiTarget } from './ai-client';
import { useAiServices } from './AiServiceSettings';
import { Icon } from './icons';
import PaperSelect from './PaperSelect';

const descriptionLimits = { palette: 420, ball: 800 };
const targetNames = { palette: '配色', ball: '悬笺球方案' };
function canRetrySuggestion(target: AiTarget, cause: unknown): boolean {
  if (typeof cause !== 'string') return false;
  const subject = target === 'palette' ? '主题' : '球面';
  return [
    '模型重复了上一条描述',
    `模型生成的${subject}描述不够详细，请重新生成。`,
    `模型没有返回${subject}描述，请重试。`,
    `模型返回的${subject}描述被截断，请重试。`,
    `模型返回的${subject}描述格式不正确`,
  ].some(prefix => cause.startsWith(prefix));
}

const directions: Record<AiTarget, [string, string][]> = {
  palette: [['浅色纸面', '采用浅色纸面和深色正文'], ['深色纸面', '采用深色纸面和浅色正文']],
  ball: [['轻柔动效', '优先克制的待机动效，强度不超过 40'], ['静态球面', '只设计静态球面，待机动效设为 none']],
};

export function AiComposer<T>({
  target, placeholder, generate, onGenerated, onPromptInvalidated, onOpenServices, disabled = false, requestEpoch,
}: {
  target: AiTarget;
  placeholder: string;
  generate: (request: AiRequest) => Promise<T>;
  onGenerated: (result: T) => void;
  onPromptInvalidated: () => void;
  onOpenServices: () => void;
  disabled?: boolean;
  requestEpoch?: number;
}) {
  const { current, connection, loading } = useAiServices();
  const [description, setDescription] = useState('');
  const [suggestion, setSuggestion] = useState('');
  const [direction, setDirection] = useState('');
  const [busy, setBusy] = useState<'suggest' | 'generate'>();
  const [error, setError] = useState('');
  const activeRequest = useRef<symbol>();
  const recent = useRef<AiSuggestion[]>([]);
  // 再次帮写时保留用户手写的方向，采纳的建议只用于生成预览。
  const authoredDirection = useRef('');
  const input = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const available = !loading && Boolean(connection && current?.credentialSaved);
  const descriptionLabel = targetNames[target] + '描述';
  const descriptionLimit = descriptionLimits[target];
  const preference = direction ? '。偏好：' + direction : '';
  const withPreference = (text: string) => {
    const value = text.trim();
    if (target === 'ball') return value + preference;
    return [...value].slice(0, descriptionLimit - [...preference].length).join('') + preference;
  };
  const requestDescription = withPreference(description);

  useLayoutEffect(() => {
    setBusy(undefined);
    return () => { activeRequest.current = undefined; };
  }, [disabled, requestEpoch]);

  function invalidatePrompt() {
    activeRequest.current = undefined;
    setBusy(undefined);
    setError('');
    setSuggestion('');
    onPromptInvalidated();
  }

  function beginRequest(kind: 'suggest' | 'generate') {
    const request = Symbol();
    activeRequest.current = request;
    setBusy(kind);
    setError('');
    setSuggestion('');
    return request;
  }

  function finishRequest(request: symbol) {
    if (request !== activeRequest.current) return;
    activeRequest.current = undefined;
    setBusy(undefined);
  }

  function applySuggestion() {
    if (disabled || !suggestion) return;
    invalidatePrompt();
    setDescription(suggestion);
    input.current?.focus({ preventScroll: true });
  }

  function handleDescriptionKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!suggestion || event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.stopPropagation();
      setSuggestion('');
    } else if (event.key === 'Tab' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      applySuggestion();
    }
  }

  async function suggest(trigger: HTMLButtonElement) {
    if (!connection || !available || disabled || activeRequest.current) return;
    const request = beginRequest('suggest');
    try {
      const hasSeen = (text: string) => !text || text === description.trim() || recent.current.some(item => item.description === text);
      const history = [...recent.current].reverse();
      const direction = withPreference(authoredDirection.current);
      let previous = recent.current.at(-1)?.description;
      let received: AiSuggestion = { description: '' };
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const response = await suggestAiDescription({ ...connection, description: direction, target,
            variation: crypto.randomUUID(), previous, recent: history });
          if (request !== activeRequest.current) return;
          received = { ...response, description: response.description.trim() };
        } catch (cause) {
          if (request !== activeRequest.current) return;
          if (attempt === 0 && canRetrySuggestion(target, cause)) continue;
          throw cause;
        }
        if (!hasSeen(received.description)) break;
        previous = received.description;
      }
      if (hasSeen(received.description)) throw '模型给出了相同的建议，请换个方向再试。';
      recent.current = [...recent.current.slice(-7), received];
      onPromptInvalidated();
      setSuggestion(received.description);
      if (document.activeElement === trigger) input.current?.focus({ preventScroll: true });
    } catch (cause) {
      if (request === activeRequest.current) setError(aiError(cause, '没有生成描述，请重试。'));
    } finally {
      finishRequest(request);
    }
  }

  async function generatePreview() {
    if (!connection || !available || disabled || !description.trim() || activeRequest.current) return;
    const request = beginRequest('generate');
    try {
      const result = await generate({ ...connection, description: requestDescription });
      if (request === activeRequest.current) onGenerated(result);
    } catch (cause) {
      if (request === activeRequest.current) setError(aiError(cause, '生成未完成，请稍后再试。'));
    } finally {
      finishRequest(request);
    }
  }

  return <div className="ai-composer">
    <div className="ai-composer-toolbar">
      <div className="ai-composer-heading">
        <span>模型</span>
        <span className="ai-model-name">{available ? [current?.label, current?.models.find(item => item.id === connection?.model)?.label ?? connection?.model].join(' · ')
          : loading ? '正在读取服务…' : '配置模型服务后可生成'}</span>
        <button className="plain-button" type="button" disabled={disabled || Boolean(busy)} onClick={onOpenServices}>模型设置</button>
      </div>
      <label className="ai-direction">生成偏好
        <PaperSelect value={direction} disabled={disabled}
          onChange={event => { invalidatePrompt(); setDirection(event.target.value); }}>
          <option value="">自由发挥</option>
          {directions[target].map(([label, value]) => <option value={value} key={value}>{label}</option>)}
        </PaperSelect>
      </label>
    </div>
    <div className="ai-composer-editor">
      <div className="ai-prompt-field">
        <div className="ai-prompt-heading">
          <label htmlFor={id}>{descriptionLabel}</label>
          <button type="button" className="plain-button" aria-disabled={disabled || !available || Boolean(busy)}
            onClick={event => { void suggest(event.currentTarget); }}>
            {busy === 'suggest' ? '正在想描述…' : suggestion ? '换一条描述' : 'AI 帮我写描述'}
          </button>
        </div>
        <textarea id={id} rows={4} ref={input} value={description} maxLength={descriptionLimit}
          aria-describedby={suggestion ? id + '-suggestion-hint' : undefined}
          placeholder={placeholder} readOnly={disabled} onKeyDown={handleDescriptionKey} onChange={event => {
            invalidatePrompt();
            authoredDirection.current = event.target.value;
            setDescription(event.target.value);
          }} />
      </div>
      {suggestion && <div className="ai-description-suggestion" role="group" aria-label="AI 建议描述">
        <p role="status">{suggestion}</p>
        <span id={id + '-suggestion-hint'} className="sr-only">在描述框按 Tab 采纳建议，按 Esc 收起。</span>
        <button type="button" className="plain-button" disabled={disabled} onClick={applySuggestion}>用这条描述 <kbd>Tab</kbd></button>
      </div>}
      <div className="palette-generator-actions">
        <button type="button" className="primary-button" disabled={disabled || !available || !description.trim() || Boolean(busy)}
          onClick={() => { void generatePreview(); }}><Icon name="spark" size={14} />{busy === 'generate' ? '正在生成…' : '生成预览'}</button>
      </div>
      {error && <p className="palette-generator-error" role="alert">{error}</p>}
    </div>
  </div>;
}
