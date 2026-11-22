import { useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { aiError, suggestAiDescription } from './ai-client';
import type { AiRequest, AiTarget } from './ai-client';
import { useAiServices } from './AiServiceSettings';
import PaperSelect from './PaperSelect';

const descriptionLimit = 240;
const targetNames = { palette: '配色', ball: '悬笺球方案' };
const directions: Record<AiTarget, [string, string][]> = {
  palette: [['浅色纸面', '采用浅色纸面和深色正文'], ['深色纸面', '采用深色纸面和浅色正文']],
  ball: [['轻柔动效', '优先克制的待机动效，强度不超过 40'], ['静态球面', '只设计静态球面，待机动效设为 none']],
};

export function AiComposer<T>({ target, placeholder, generate, onGenerated, onOpenServices }: {
  target: AiTarget;
  placeholder: string;
  generate: (request: AiRequest) => Promise<T>;
  onGenerated: (result: T) => void;
  onOpenServices: () => void;
}) {
  const { current, connection, loading } = useAiServices();
  const [description, setDescription] = useState('');
  const [suggestion, setSuggestion] = useState('');
  const [direction, setDirection] = useState('');
  const [busy, setBusy] = useState<'suggest' | 'generate'>();
  const [error, setError] = useState('');
  const recent = useRef<string[]>([]);
  const input = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const available = !loading && Boolean(connection && current?.credentialSaved);
  const descriptionLabel = targetNames[target] + '描述';
  const preference = direction ? '。偏好：' + direction : '';
  const requestDescription = [...description.trim()].slice(0, descriptionLimit - [...preference].length).join('')
    + preference;

  function applySuggestion() {
    if (!suggestion) return;
    setDescription(suggestion);
    setSuggestion('');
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
    if (!connection || !available || busy) return;
    setBusy('suggest');
    setError('');
    try {
      const hasSeen = (text: string) => !text || text === description.trim() || recent.current.includes(text);
      let previous = recent.current.at(-1);
      let received = '';
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const response = await suggestAiDescription({ ...connection, description: requestDescription, target,
            variation: crypto.randomUUID(), previous });
          received = response.description.trim();
        } catch (cause) {
          if (attempt === 0 && typeof cause === 'string' && cause.startsWith('模型重复了上一条描述')) continue;
          throw cause;
        }
        if (!hasSeen(received)) break;
        previous = received;
      }
      if (hasSeen(received)) throw '模型给出了相同的建议，请换个方向再试。';
      recent.current = [...recent.current.slice(-7), received];
      setSuggestion(received);
      if (document.activeElement === trigger) input.current?.focus({ preventScroll: true });
    } catch (cause) {
      setError(aiError(cause, '没有生成描述，请重试。'));
    } finally {
      setBusy(undefined);
    }
  }

  async function generatePreview() {
    if (!connection || !available || !description.trim() || busy) return;
    setBusy('generate');
    setError('');
    setSuggestion('');
    try {
      onGenerated(await generate({ ...connection, description: requestDescription }));
    } catch (cause) {
      setError(aiError(cause, '生成未完成，请稍后再试。'));
    } finally {
      setBusy(undefined);
    }
  }

  return <div className="ai-composer">
    <div className="ai-composer-heading">
      <span>{available ? [current?.label, current?.models.find(item => item.id === connection?.model)?.label ?? connection?.model].join(' · ')
        : loading ? '正在读取服务…' : '配置模型服务后可生成'}</span>
      <button className="plain-button" type="button" disabled={Boolean(busy)} onClick={onOpenServices}>模型设置</button>
    </div>
    <label className="ai-direction">生成偏好
      <PaperSelect value={direction} disabled={Boolean(busy)}
        onChange={event => { setDirection(event.target.value); setSuggestion(''); }}>
        <option value="">自由发挥</option>
        {directions[target].map(([label, value]) => <option value={value} key={value}>{label}</option>)}
      </PaperSelect>
    </label>
    <label>{descriptionLabel}
      <textarea rows={3} ref={input} value={description} maxLength={descriptionLimit} aria-describedby={id}
        placeholder={placeholder} readOnly={Boolean(busy)} onKeyDown={handleDescriptionKey} onChange={event => {
          setDescription(event.target.value);
          setSuggestion('');
        }} />
    </label>
    {suggestion && <div className="ai-description-suggestion" role="group" aria-label="AI 建议描述">
      <p role="status">{suggestion}</p>
      <button type="button" className="plain-button" onClick={applySuggestion}>用这条描述 <kbd>Tab</kbd></button>
    </div>}
    <div className="palette-generator-actions">
      <p id={id} className="island-setting-hint">可填颜色、风格或方向。在描述框按 Tab 采纳当前建议。</p>
      <button type="button" className="plain-button" aria-disabled={!available || Boolean(busy)}
        onClick={event => { void suggest(event.currentTarget); }}>{busy === 'suggest' ? '正在想描述…' : suggestion ? '换一条描述' : 'AI 帮我写描述'}</button>
      <button type="button" className="primary-button" disabled={!available || !description.trim() || Boolean(busy)}
        onClick={() => { void generatePreview(); }}>{busy === 'generate' ? '正在生成…' : '生成预览'}</button>
    </div>
    {error && <p className="palette-generator-error" role="alert">{error}</p>}
  </div>;
}
