import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { aiError, suggestAiDescription } from './ai-client';
import type { AiRequest, AiSuggestion, AiTarget } from './ai-client';
import { useAiServices } from './AiServiceSettings';
import PaperSelect from './PaperSelect';

const descriptionLimits = { palette: 420, ball: 240 };
const targetNames = { palette: '配色', ball: '悬笺球方案' };
const recoverablePaletteSuggestions = new Set([
  '模型生成的主题描述不够详细，请重新生成。',
  '模型没有返回主题描述，请重试。',
  '模型返回的主题描述被截断，请重试。',
]);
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
  // An accepted AI suggestion is the next generation prompt, not a new preference for rewriting it.
  const authoredPaletteDirection = useRef('');
  const input = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const available = !loading && Boolean(connection && current?.credentialSaved);
  const descriptionLabel = targetNames[target] + '描述';
  const descriptionLimit = descriptionLimits[target];
  const preference = direction ? '。偏好：' + direction : '';
  const withPreference = (text: string) => [...text.trim()].slice(0, descriptionLimit - [...preference].length).join('') + preference;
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
      const history = target === 'palette' ? [...recent.current].reverse() : undefined;
      const direction = target === 'palette' ? withPreference(authoredPaletteDirection.current) : requestDescription;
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
          if (attempt === 0 && typeof cause === 'string' && (cause.startsWith('模型重复了上一条描述') ||
            (target === 'palette' && (recoverablePaletteSuggestions.has(cause) ||
              cause.startsWith('模型返回的主题描述格式不正确'))))) continue;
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
    <div className="ai-composer-heading">
      <span>{available ? [current?.label, current?.models.find(item => item.id === connection?.model)?.label ?? connection?.model].join(' · ')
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
    <label>{descriptionLabel}
      <textarea rows={4} ref={input} value={description} maxLength={descriptionLimit} aria-describedby={id}
        placeholder={placeholder} readOnly={disabled} onKeyDown={handleDescriptionKey} onChange={event => {
          invalidatePrompt();
          if (target === 'palette') authoredPaletteDirection.current = event.target.value;
          setDescription(event.target.value);
        }} />
    </label>
    {suggestion && <div className="ai-description-suggestion" role="group" aria-label="AI 建议描述">
      <p role="status">{suggestion}</p>
      <button type="button" className="plain-button" disabled={disabled} onClick={applySuggestion}>用这条描述 <kbd>Tab</kbd></button>
    </div>}
    <div className="palette-generator-actions">
      <p id={id} className="island-setting-hint">{target === 'palette' ? '可描述主题灵感和控件配色。在描述框按 Tab 采纳当前建议。'
        : '可填颜色、风格或方向。在描述框按 Tab 采纳当前建议。'}</p>
      <button type="button" className="plain-button" aria-disabled={disabled || !available || Boolean(busy)}
        onClick={event => { void suggest(event.currentTarget); }}>{busy === 'suggest' ? '正在想描述…' : suggestion ? '换一条描述' : 'AI 帮我写描述'}</button>
      <button type="button" className="primary-button" disabled={disabled || !available || !description.trim() || Boolean(busy)}
        onClick={() => { void generatePreview(); }}>{busy === 'generate' ? '正在生成…' : '生成预览'}</button>
    </div>
    {error && <p className="palette-generator-error" role="alert">{error}</p>}
  </div>;
}
