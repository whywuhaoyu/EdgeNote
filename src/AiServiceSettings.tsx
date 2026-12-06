import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { aiError, getAiProviders, removeAiCredential, saveAiCredential, testAiConnection } from './ai-client';
import type { AiConnection, AiProvider } from './ai-client';
import { isDesktop } from './api';
import { useAppConfirmation } from './AppConfirmation';
import PaperSelect from './PaperSelect';
import './ai-studio.css';

const preferenceKey = 'edgenote-ai-connection';
type Preference = { provider: string; models: Record<string, string> };

const validModel = (model: string) => /^[a-zA-Z0-9._:/-]{1,120}$/.test(model) && !model.includes('://');

function readPreference(): Preference {
  try {
    const value = JSON.parse(localStorage.getItem(preferenceKey) ?? 'null');
    if (value && typeof value.provider === 'string' && value.models && typeof value.models === 'object') {
      const models = Object.fromEntries(Object.entries(value.models).filter(([, model]) => typeof model === 'string'));
      return { provider: value.provider, models } as Preference;
    }
  } catch { /* The current session can still use the service. */ }
  return { provider: '', models: {} };
}

type Services = {
  providers: AiProvider[];
  current?: AiProvider;
  connection?: AiConnection;
  loading: boolean;
  error: string;
  refresh: () => Promise<void>;
  chooseProvider: (id: string) => void;
  chooseModel: (model: string) => void;
  setCredentialStatus: (id: string, saved: boolean) => void;
};
const AiServicesContext = createContext<Services | null>(null);

export function AiServicesProvider({ children }: { children: ReactNode }) {
  const [preference, setPreference] = useState(readPreference);
  const [providers, setProviders] = useState<AiProvider[]>([]);
  const [loading, setLoading] = useState(isDesktop);
  const [error, setError] = useState('');
  const requestId = useRef(0);
  async function refresh() {
    if (!isDesktop) return;
    const ticket = ++requestId.current;
    setLoading(true);
    setError('');
    try {
      const response = await getAiProviders();
      if (requestId.current === ticket) setProviders(response);
    } catch (cause) {
      if (requestId.current === ticket) setError(aiError(cause, '暂时无法读取模型服务。'));
    } finally {
      if (requestId.current === ticket) setLoading(false);
    }
  }
  useEffect(() => {
    void refresh();
    return () => { requestId.current += 1; };
  }, []);
  useEffect(() => {
    try { localStorage.setItem(preferenceKey, JSON.stringify(preference)); }
    catch { /* Device storage may be unavailable; keep the current selection. */ }
  }, [preference]);

  const current = providers.find(item => item.id === preference.provider) ?? providers[0];
  const model = current && (preference.models[current.id] ?? current.models[0]?.id);
  const connection = current && model && validModel(model)
    ? { provider: current.id, model } : undefined;
  return <AiServicesContext.Provider value={{
    providers, current, connection, loading, error, refresh,
    chooseProvider: provider => setPreference(value => ({ ...value, provider })),
    chooseModel: next => {
      if (current) setPreference(value => ({ ...value, provider: current.id, models: { ...value.models, [current.id]: next } }));
    },
    setCredentialStatus: (id, credentialSaved) => setProviders(items => items.map(item =>
      item.id === id ? { ...item, credentialSaved } : item)),
  }}>{children}</AiServicesContext.Provider>;
}

export function useAiServices() {
  const services = useContext(AiServicesContext);
  if (!services) throw new Error('AI 服务尚未初始化。');
  return services;
}

export default function AiServiceSettings({ returnLabel, onReturn }: { returnLabel?: string; onReturn: () => void }) {
  const { providers, current, connection, loading, error, refresh, chooseProvider, chooseModel, setCredentialStatus } = useAiServices();
  const { confirm } = useAppConfirmation();
  const [key, setKey] = useState('');
  const [custom, setCustom] = useState(false);
  const [customModel, setCustomModel] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setKey('');
    setFeedback('');
    const model = connection?.model ?? '';
    setCustom(Boolean(model && !current?.models.some(item => item.id === model)));
    setCustomModel(model);
  }, [current?.id]);

  async function changeCredential(remove = false) {
    if (!current || busy || (!remove && !key.trim())) return;
    setBusy(true);
    setFeedback('');
    setFailed(false);
    try {
      if (remove && !await confirm({ title: '移除本机密钥？', message: '下次使用这个服务前，需要重新保存密钥。', action: '移除密钥' })) return;
      if (!remove && custom && validModel(customModel.trim())) chooseModel(customModel.trim());
      const saved = remove ? await removeAiCredential(current.id) : await saveAiCredential(current.id, key.trim());
      setCredentialStatus(current.id, saved);
      setKey('');
      setFeedback(saved ? '密钥已保存在本机。' : '本机密钥已移除。');
    } catch (cause) {
      setFailed(true);
      setFeedback(aiError(cause, '暂时无法更新本机密钥。'));
    } finally {
      setBusy(false);
    }
  }

  async function verifyConnection() {
    const targetModel = custom ? customModel.trim() : connection?.model ?? '';
    if (!current || busy || !validModel(targetModel) || (!key.trim() && !current.credentialSaved)) return;
    setBusy(true);
    setFeedback('正在测试模型连通性…');
    setFailed(false);
    try {
      if (custom) chooseModel(targetModel);
      const message = await testAiConnection({ provider: current.id, model: targetModel, apiKey: key.trim() || undefined });
      setFeedback(message);
    } catch (cause) {
      setFailed(true);
      setFeedback(aiError(cause, '连接测试失败，请检查模型名称与密钥。'));
    } finally {
      setBusy(false);
    }
  }

  return <div className="settings-section ai-service-page" aria-label="AI 设置">
    {returnLabel && <div><button type="button" className="plain-button" onClick={onReturn}>{returnLabel}</button></div>}
    <section className="island-appearance-options ai-service-card" aria-labelledby="ai-service-title">
      <header className="island-motion-heading"><h2 id="ai-service-title">模型服务</h2>
        {current && <span className="ai-key-status" data-saved={current.credentialSaved}>
          {current.credentialSaved ? '已保存密钥' : '待配置密钥'}
        </span>}
      </header>
      {!isDesktop && <p className="island-setting-hint">模型服务需要在 Windows 应用中配置。</p>}
      {loading && <p role="status">正在读取模型服务…</p>}
      {error && <div className="ai-studio-feedback"><p role="alert">{error}</p>
        <button type="button" className="plain-button" onClick={() => { void refresh(); }}>重试</button></div>}
      {current && <form className="ai-service-form" onSubmit={event => { event.preventDefault(); void changeCredential(); }}>
        <fieldset disabled={busy || loading}>
          <div className="ai-connection-fields">
            <label>模型服务<PaperSelect value={current.id} onChange={event => chooseProvider(event.target.value)}>
              {providers.map(provider => <option key={provider.id} value={provider.id}>{provider.label}</option>)}
            </PaperSelect></label>
            <label>模型<PaperSelect value={custom ? ':custom' : connection?.model ?? ''} onChange={event => {
              const value = event.target.value;
              setCustom(value === ':custom');
              if (value !== ':custom') chooseModel(value);
              else setCustomModel(connection?.model ?? '');
            }}>
              {current.models.map(model => <option key={model.id} value={model.id}>{model.label}</option>)}
              <option value=":custom">手动填写模型名称</option>
            </PaperSelect></label>
          </div>
          {custom && <div className="ai-credential-row">
            <label>自定义模型名称<input value={customModel} maxLength={120} autoComplete="off"
              spellCheck={false} onChange={event => setCustomModel(event.target.value)} /></label>
            <button type="button" className="plain-button" disabled={!validModel(customModel.trim())}
              onClick={() => { chooseModel(customModel.trim()); setFeedback('模型已选定。'); setFailed(false); }}>使用此模型</button>
          </div>}
          <div className="ai-credential-row">
            <label>接口密钥<input type="password" value={key} maxLength={2048} autoComplete="off" spellCheck={false}
              placeholder={current.credentialSaved ? '填写新密钥以替换' : '输入服务商提供的密钥'}
              onChange={event => setKey(event.target.value)} /></label>
            <button type="submit" className="primary-button" disabled={!key.trim() || (custom && !validModel(customModel.trim()))}>{current.credentialSaved ? '更新密钥' : '保存密钥'}</button>
            <button type="button" className="plain-button"
              disabled={(!key.trim() && !current.credentialSaved) || (custom && !validModel(customModel.trim()))}
              onClick={() => { void verifyConnection(); }}>测试连接</button>
            {current.credentialSaved && <button type="button" className="plain-button" onClick={() => { void changeCredential(true); }}>移除密钥</button>}
          </div>
        </fieldset>
        {feedback && <p className={failed ? 'palette-generator-error' : 'island-setting-hint'} role={failed ? 'alert' : 'status'}>{feedback}</p>}
        <p className="island-setting-hint">AI 使用你自己的服务商和密钥。生成时会向所选服务发送你填写的描述，生成灵感时还会发送最近最多 8 条方案描述。格式校验失败时可能再请求一次，服务商按其规则计费。Windows 保管密钥，换电脑需重新配置。</p>
      </form>}
    </section>
  </div>;
}
