import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { aiError, suggestAiDescription } from './ai-client';
import type { AiRequest, AiSuggestion, AiTarget } from './ai-client';
import { useAiServices } from './AiServiceSettings';
import { Icon } from './icons';
import PaperSelect from './PaperSelect';
import { useSettingsDrafts } from './settings-drafts';
import type { AiComposerDraft } from './types';
import type { BallShellMotion } from './ball-shell';
import { useAppConfirmation } from './AppConfirmation';

const descriptionLimits = { palette: 420, ball: 800, shell: 800 };
const targetNames = { palette: '配色', ball: '悬笺球方案', shell: '球体动效' };
function canRetrySuggestion(target: AiTarget, cause: unknown): boolean {
  if (typeof cause !== 'string') return false;
  const subject = {palette: '主题', ball: '球面', shell: '球体动效'}[target];
  if (target === 'shell' && cause === '模型生成的球体动效描述超出可播放范围，请重新生成。') return true;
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
  shell: [
    ['按压回弹', '按下时整颗球带着重量下沉压扁，松开后回弹站稳，保持清楚的受力反馈'],
    ['曲面高光', '让玻璃或金属的高光贴着球面曲率经过，亮部渐细收梢，中心读数保持清楚'],
    ['分片重组', '让真实球面分片错位，片缘展开后重新合拢成完整球体，中心读数保持单层、连贯可读'],
    ['整球环行', '让球心沿闭合路线移动，写清转弯、加速和回到起点的时刻'],
    ['球面变化', '在球面上用连续图形表达一个有起伏的动作，让读数保持清楚'],
    ['层次联动', '让球面上的两处形状在不同拍子上相互回应，读数周围留白'],
    ['柔和呼吸', '用小幅收缩与舒缓回位表现呼吸'],
    ['利落回弹', '按下短促收紧，悬停时轻抬，快速回稳'],
  ],
  ball: [['纸感留白', '纸质底面，留白清晰，外围细线收边'], ['科技仪表', '静态仪表刻度，冷色金属轮廓，数字清晰']],
};

export function AiComposer<T>({
  target, placeholder, generate, onGenerated, onPromptInvalidated, onOpenServices, onDiscard, disabled = false, requestEpoch, recentShells,
}: {
  target: AiTarget;
  placeholder: string;
  generate: (request: AiRequest) => Promise<T>;
  onGenerated: (result: T) => void;
  onPromptInvalidated: () => void;
  onOpenServices: () => void;
  onDiscard?: () => void;
  disabled?: boolean;
  requestEpoch?: number | string;
  recentShells?: BallShellMotion[];
}) {
  const { current, connection, loading } = useAiServices();
  const { drafts, setDraft, recentSuggestions } = useSettingsDrafts();
  const { confirm } = useAppConfirmation();
  const draft = drafts[target];
  const composer = draft?.composer;
  const { description = '', suggestion = '', authoredDirection = '' } = composer ?? {};
  const direction = composer?.direction ?? '';
  const [busy, setBusy] = useState<'suggest' | 'generate'>();
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState('');
  const activeRequest = useRef<symbol>();
  const service = JSON.stringify([connection?.provider, connection?.model]);
  const visibleSuggestion = !busy && suggestion;
  const input = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const available = !loading && Boolean(connection && current?.credentialSaved);
  const descriptionLabel = targetNames[target] + '描述';
  const descriptionLimit = descriptionLimits[target];
  const preference = direction ? '。偏好：' + direction : '';
  const withPreference = (text: string) => text + preference;
  const previewSuggestion = target === 'shell' && !description.trim() && Boolean(suggestion.trim());
  const previewDescription = previewSuggestion ? suggestion : description;
  function editComposer(patch: Partial<AiComposerDraft>, requireExisting = false) {
    setDraft(target, current => !current && requireExisting ? undefined
      : { ...current, composer: { ...current?.composer, ...patch } });
  }

  useLayoutEffect(() => {
    setBusy(undefined);
    return () => { activeRequest.current = undefined; };
  }, [disabled, requestEpoch, service]);

  const hasDraft = Boolean(draft);
  useLayoutEffect(() => {
    if (hasDraft) return;
    activeRequest.current = undefined;
    setBusy(undefined);
    setError('');
  }, [hasDraft]);

  useEffect(() => {
    setError('');
  }, [description]);

  function invalidatePrompt() {
    activeRequest.current = undefined;
    setBusy(undefined);
    setError('');
    onPromptInvalidated();
  }

  useEffect(() => {
    if (!busy) {
      setElapsed(0);
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [busy]);

  function beginRequest(kind: 'suggest' | 'generate') {
    const request = Symbol();
    activeRequest.current = request;
    setBusy(kind);
    setError('');
    return request;
  }

  function cancelActiveRequest() {
    activeRequest.current = undefined;
    setBusy(undefined);
  }

  function finishRequest(request: symbol) {
    if (request !== activeRequest.current) return;
    activeRequest.current = undefined;
    setBusy(undefined);
  }

  function applySuggestion() {
    if (disabled || !visibleSuggestion) return;
    invalidatePrompt();
    editComposer({ description: suggestion, suggestion: undefined });
    input.current?.focus({ preventScroll: true });
  }

  function handleDescriptionKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!visibleSuggestion || event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.stopPropagation();
      editComposer({ suggestion: undefined });
    } else if (event.key === 'Tab' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      applySuggestion();
    }
  }

  async function suggest(trigger: HTMLButtonElement) {
    if (!connection || !available || disabled || activeRequest.current) return;
    const request = beginRequest('suggest');
    try {
      const stored = recentSuggestions[target];
      // 新开窗口只从当前草稿恢复待采纳和已采纳的建议；亲笔原文仍作为本轮的明确要求。
      const restored = !stored ? [...new Set([suggestion, description !== authoredDirection ? description : ''])]
        .filter(Boolean).map(description => ({ description })) : [];
      const history = stored?.service === service ? stored.items : restored;
      const hasSeen = (text: string) => !text || text === description.trim() || text === suggestion || history.some(item => item.description === text);
      const direction = withPreference(authoredDirection);
      let previous: string | undefined = history[0]?.description;
      let received: AiSuggestion = { description: '' };
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const response = await suggestAiDescription({ ...connection, description: direction, target,
            variation: crypto.randomUUID(), previous, recent: history, recentShells });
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
      recentSuggestions[target] = { service, items: [received, ...history].slice(0, 8) };
      onPromptInvalidated();
      // 从空白表单也能请求建议；已有草稿在等待时被清理后，旧响应不能把它写回来。
      editComposer({ suggestion: received.description }, Boolean(draft));
      if (document.activeElement === trigger) input.current?.focus({ preventScroll: true });
    } catch (cause) {
      if (request === activeRequest.current) setError(aiError(cause, '没有生成描述，请重试。'));
    } finally {
      finishRequest(request);
    }
  }

  async function generatePreview() {
    if (!connection || !available || disabled || !previewDescription.trim() || activeRequest.current) return;
    const request = beginRequest('generate');
    try {
      const result = await generate({ ...connection, description: withPreference(previewDescription), recentShells });
      if (request === activeRequest.current) {
        if (suggestion) {
          editComposer({ description: target === 'shell' ? previewDescription : description, suggestion: undefined });
        }
        onGenerated(result);
      }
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
          onChange={event => { invalidatePrompt(); editComposer({ direction: event.target.value, suggestion: undefined }); }}>
          <option value="">自由发挥</option>
          {direction && !directions[target].some(([, value]) => value === direction) &&
            <option value={direction}>草稿中的偏好</option>}
          {directions[target].map(([label, value]) => <option value={value} key={value}>{label}</option>)}
        </PaperSelect>
      </label>
    </div>
    <div className="ai-composer-editor">
      <div className="ai-prompt-field">
        <div className="ai-prompt-heading">
          <label htmlFor={id}>{descriptionLabel}</label>
          <button type="button" className="plain-button" aria-disabled={disabled || loading || Boolean(busy)}
            onClick={event => {
              if (!available) {
                if (!disabled && !loading && !busy) onOpenServices();
                return;
              }
              void suggest(event.currentTarget);
            }}>
            {busy === 'suggest' ? (elapsed >= 2 ? `正在想描述 ${elapsed}s…` : '正在想描述…') : suggestion ? '换一条描述' : 'AI 帮我写描述'}
          </button>
        </div>
        <textarea id={id} rows={5} ref={input} value={description} maxLength={descriptionLimit}
          aria-describedby={visibleSuggestion ? id + '-suggestion-hint' : undefined}
          placeholder={placeholder} readOnly={disabled} onKeyDown={handleDescriptionKey} onChange={event => {
            invalidatePrompt();
            editComposer({ description: event.target.value, authoredDirection: event.target.value, suggestion: undefined });
          }} />
      </div>
      {visibleSuggestion && <div className="ai-description-suggestion" role="group" aria-label="AI 建议描述">
        <p role="status">{suggestion}</p>
        <span id={id + '-suggestion-hint'} className="sr-only">在描述框按 Tab 采纳建议，按 Esc 收起。</span>
        <button type="button" className="plain-button" disabled={disabled} onClick={applySuggestion}>用这条描述 <kbd>Tab</kbd></button>
      </div>}
      <div className="palette-generator-actions">
        {busy && <button type="button" className="plain-button" onClick={cancelActiveRequest}>取消等待</button>}
        {drafts[target] && <button type="button" className="plain-button" disabled={disabled || Boolean(busy)}
          onClick={async () => {
            if (!await confirm({ title: '放弃当前' + targetNames[target] + '草稿？',
              message: '将清除本页的描述、建议和未保存的预览。已保存的方案仍在库中。', action: '放弃草稿' })) return;
            setError('');
            (onDiscard ?? onPromptInvalidated)();
            setDraft(target, undefined);
          }}>放弃草稿</button>}
        <button type="button" className="primary-button" disabled={disabled || !available || !previewDescription.trim() || Boolean(busy)}
          onClick={() => { void generatePreview(); }}><Icon name="spark" size={14} />{busy === 'generate' ? (elapsed >= 2 ? `正在生成 ${elapsed}s…` : '正在生成…') : previewSuggestion ? '用建议生成预览' : '生成预览'}</button>
      </div>
      {error && <p className="palette-generator-error" role="alert">{error}</p>}
    </div>
  </div>;
}
