import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { Monitor } from './types';

const monitorName = (monitor: Monitor) => `${monitor.name}${monitor.primary ? '（主屏）' : ''}`;
const monitorSize = (monitor: Monitor) => `${monitor.width} × ${monitor.height} · ${Math.round(monitor.scaleFactor * 100)}%`;

export default function MonitorPicker({ available, preferredId, disabled, onChange }: {
  available?: Monitor[]; preferredId: string; disabled: boolean; onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const primary = available?.find(monitor => monitor.primary) ?? available?.[0];
  const preferred = available?.find(monitor => monitor.id === preferredId);
  const fallback = Boolean(available && preferredId && !preferred);
  const current = preferred ?? primary;
  const currentName = preferred ? monitorName(preferred)
    : fallback ? '原选显示器断开' : preferredId ? '正在识别显示器' : '跟随主显示器';
  const status = !available ? '正在识别显示器…' : !current ? '暂未检测到可用显示器'
    : fallback ? `当前使用 ${monitorName(current)}，原选重连后返回。` : undefined;
  const options = [
    { id: '', label: '跟随主显示器', monitor: primary },
    ...(fallback ? [{ id: preferredId, label: '原选显示器断开', monitor: undefined }] : []),
    ...(available ?? []).map(monitor => ({ id: monitor.id, label: monitorName(monitor), monitor })),
  ];
  const detail = options.find(option => option.id === (hovered ?? focused))?.monitor;

  useLayoutEffect(() => {
    if (!open || !list.current) return;
    const selected = list.current.querySelector<HTMLButtonElement>('[aria-selected=true]:not(:disabled)');
    (selected ?? list.current.querySelector<HTMLButtonElement>('button:not(:disabled)'))?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  const toggle = (value: boolean) => {
    setHovered(null);
    setFocused(null);
    setOpen(value);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled || !available?.length) return;
    if (!open) {
      if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
        event.preventDefault();
        toggle(true);
      }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      toggle(false);
      trigger.current?.focus();
      return;
    }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const choices = Array.from(list.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
    const currentIndex = choices.indexOf(document.activeElement as HTMLButtonElement);
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1
      : Math.min(choices.length - 1, Math.max(0, currentIndex + (event.key === 'ArrowDown' ? 1 : -1)));
    setHovered(null);
    choices[index]?.focus();
  };

  const expanded = open && !disabled && Boolean(available?.length);
  return <div className="settings-row settings-monitor-row">
    <span><span id="target-monitor-label">目标显示器</span>{status && <small id="target-monitor-status" aria-live="polite">{status}</small>}</span>
    <div className="settings-monitor-picker" ref={root} onKeyDown={onKeyDown}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) toggle(false); }}>
      <button type="button" ref={trigger} className="settings-monitor-trigger paper-disclosure"
        aria-labelledby="target-monitor-label" aria-haspopup="listbox" aria-expanded={expanded}
        aria-controls={expanded ? 'target-monitor-list' : undefined}
        aria-describedby={[current ? 'target-monitor-current-size' : '', status ? 'target-monitor-status' : ''].filter(Boolean).join(' ') || undefined}
        disabled={disabled || !available?.length} onClick={() => toggle(!expanded)}>
        <span>{currentName}</span>
      </button>
      {current && <><span className="sr-only" id="target-monitor-current-size">{currentName}，{monitorSize(current)}</span>
        {!expanded && <span className="settings-monitor-tip" aria-hidden="true">{monitorSize(current)}</span>}</>}
      {expanded && <div className="settings-monitor-popup">
        <div className="settings-monitor-list" id="target-monitor-list" role="listbox" aria-labelledby="target-monitor-label" ref={list}>
          {options.map(({ id, label, monitor }, index) => <button type="button" key={id} role="option" tabIndex={-1} aria-label={label}
            aria-selected={id === preferredId} aria-describedby={monitor ? `target-monitor-size-${index}` : undefined}
            disabled={id !== '' && !monitor}
            onPointerEnter={() => setHovered(id)} onPointerLeave={() => setHovered(null)}
            onFocus={event => { if (event.currentTarget.matches(':focus-visible')) setFocused(id); }}
            onBlur={() => setFocused(null)}
            onClick={() => { onChange(id); toggle(false); trigger.current?.focus(); }}>
            <span>{label}</span>{monitor && <span className="sr-only" id={`target-monitor-size-${index}`}>{monitorSize(monitor)}</span>}
          </button>)}
        </div>
        {detail && <span className="settings-monitor-popup-detail" aria-hidden="true">{monitorSize(detail)}</span>}
      </div>}
    </div>
  </div>;
}
