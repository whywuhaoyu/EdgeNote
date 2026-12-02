import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { isDesktop } from './api';

export type SalesEntitlement = {
  access: 'development' | 'unlicensed' | 'trial' | 'expired' | 'personal' | 'suite';
  order: string | null;
  startsAt: number | null;
  expiresAt: number | null;
  remindersMuted: boolean;
  error: string | null;
};

export function useSalesEntitlement() {
  const [status, setStatus] = useState<SalesEntitlement>();
  useEffect(() => {
    if (!isDesktop) return;
    let alive = true;
    let timer: number | undefined;
    let request = 0;
    const reload = () => {
      const current = ++request;
      void invoke<SalesEntitlement>('sales_entitlement').then(value => {
        if (!alive || current !== request) return;
        setStatus(value);
        window.clearTimeout(timer);
        if (value.expiresAt && value.access === 'trial') {
          const until = value.expiresAt * 1000 - Date.now();
          timer = window.setTimeout(reload, Math.max(1000, Math.min(until, 60_000)));
        }
      }).catch(() => { if (alive && current === request) setStatus(undefined); });
    };
    const subscription = listen('sales-entitlement-changed', reload);
    void subscription.then(reload).catch(reload);
    window.addEventListener('focus', reload);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      window.removeEventListener('focus', reload);
      void subscription.then(stop => stop()).catch(() => {});
    };
  }, []);
  return status;
}

export function SalesEntitlementSettings({ entitlement }: { entitlement?: SalesEntitlement }) {
  const picker = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean }>();
  if (!entitlement || entitlement.access === 'development') return null;
  const label = {
    unlicensed: '等待导入许可', trial: '14 天邀请试用', expired: '试用已到期',
    personal: '个人完整版', suite: '桌面效率套装',
  }[entitlement.access];
  const date = (seconds: number) => new Intl.DateTimeFormat('zh-CN', {
    dateStyle: 'medium', timeStyle: 'short',
  }).format(seconds * 1000);
  async function run(action: () => Promise<string>) {
    if (pending.current) return;
    pending.current = true;
    setWorking(true);
    setMessage(undefined);
    try { setMessage({ text: await action() }); }
    catch (reason) { setMessage({ text: reason instanceof Error ? reason.message : String(reason), error: true }); }
    finally { pending.current = false; setWorking(false); }
  }
  return <section className="library-section" aria-labelledby="sales-license-heading">
    <h2 id="sales-license-heading">购买与授权</h2>
    <div className="library-row">
      <span>{label}
        {entitlement.order && <small>订单或邀请标识：{entitlement.order}</small>}
        {entitlement.startsAt && entitlement.expiresAt && <small>{date(entitlement.startsAt)} 至 {date(entitlement.expiresAt)}</small>}
        {entitlement.access === 'expired' || entitlement.access === 'unlicensed'
          ? <small>可以查阅、搜索、复制和导出已有资料。导入有效许可即可继续编辑。</small>
          : <small>{entitlement.access === 'trial' ? '到期后可带走全部已有资料。已设置的提醒会继续运行，可在下方关闭。'
            : '当前商用版及 1.x 可离线使用。凭原订单可补发许可或办理售后。'}</small>}
      </span>
      <button type="button" className="plain-button" disabled={working} onClick={() => picker.current?.click()}>导入许可文件…</button>
      <input ref={picker} type="file" hidden accept=".edgenote-license,.json,application/json" onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (!file) return;
        void run(async () => {
          if (file.size > 8192) throw new Error('许可文件过大，请选择订单发放的文件。');
          await invoke('import_sales_license', { document: await file.text() });
          return '许可已导入。';
        });
      }} />
    </div>
    <div className="library-row">
      <span>已有提醒<small>电脑运行且悬笺留在托盘时到点提醒。完全退出后停止弹窗。</small></span>
      <button type="button" className="plain-button" disabled={working} onClick={() => void run(async () => {
        await invoke('set_sales_reminders_muted', { muted: !entitlement.remindersMuted });
        return entitlement.remindersMuted ? '已恢复提醒弹窗。' : '已关闭提醒弹窗。';
      })}>{entitlement.remindersMuted ? '恢复提醒弹窗' : '关闭提醒弹窗'}</button>
    </div>
    {(message?.text || entitlement.error) && <p className="library-feedback" role={message?.error || entitlement.error ? 'alert' : 'status'}>
      {message?.text ?? entitlement.error}</p>}
  </section>;
}
