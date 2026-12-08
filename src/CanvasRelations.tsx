import { useId, useState } from 'react';
import type { CanvasLink, CanvasNode, Entry } from './types';
import { Icon } from './icons';
import PaperSelect from './PaperSelect';
import { canvasLinkPath } from './canvas-layout';
import type { WikiCanvasEdge } from './wiki-links';

export function CanvasLinkLayer({ links, wikiLinks = [], nodes, onEdit, onPromoteWikiLink }: {
  links: CanvasLink[];
  wikiLinks?: readonly WikiCanvasEdge[];
  nodes: Record<string, CanvasNode>;
  onEdit: (link: CanvasLink) => void;
  onPromoteWikiLink?: (edge: WikiCanvasEdge) => void;
}) {
  const marker = useId().replaceAll(':', '');
  const wikiMarker = `${marker}-wiki`;
  return <svg className="canvas-links" aria-label="纸笺关系连线">
    <defs>
      <marker id={marker} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
        <path d="M 0 0 L 8 4 L 0 8" fill="none" stroke="currentColor" strokeWidth="1.5" />
      </marker>
      <marker id={wikiMarker} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
        <path d="M 0 0 L 8 4 L 0 8" fill="none" stroke="currentColor" strokeWidth="1.4" opacity="0.72" />
      </marker>
    </defs>
    {wikiLinks.map(edge => {
      const curve = canvasLinkPath(nodes[edge.sourceId], nodes[edge.targetId]);
      return <g key={edge.id} className="canvas-link canvas-link-wiki" role="button" tabIndex={0}
        aria-label="双链自动关联，点击可转为命名关系" data-wiki-link-id={edge.id}
        onPointerDown={event => event.stopPropagation()}
        onClick={() => onPromoteWikiLink?.(edge)}
        onKeyDown={event => {
          if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onPromoteWikiLink?.(edge); }
        }}>
        <path className="canvas-link-hit" d={curve.path} />
        <path className="canvas-link-line canvas-link-wiki-line" d={curve.path} markerEnd={`url(#${wikiMarker})`} />
        <text x={curve.x} y={curve.y - 10} textAnchor="middle">{edge.label}</text>
      </g>;
    })}
    {links.map(link => {
      const curve = canvasLinkPath(nodes[link.sourceId], nodes[link.targetId]);
      const label = [...link.label];
      return <g key={link.id} className="canvas-link" role="button" tabIndex={0}
        aria-label={`编辑关系：${link.label || '未命名关系'}`} data-link-id={link.id}
        onPointerDown={event => event.stopPropagation()} onClick={() => onEdit(link)}
        onKeyDown={event => {
          if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onEdit(link); }
        }}>
        <path className="canvas-link-hit" d={curve.path} />
        <path className="canvas-link-line" d={curve.path} markerEnd={`url(#${marker})`} />
        {link.label && <text x={curve.x} y={curve.y - 10} textAnchor="middle">
          {label.length > 24 ? label.slice(0, 24).join('') + '…' : link.label}
        </text>}
      </g>;
    })}
  </svg>;
}

export function CanvasRelationEditor({ entries, links, selected, editing, onSave, onDelete, onEdit, onClose }: {
  entries: Entry[]; links: CanvasLink[]; selected: string[]; editing?: CanvasLink;
  onSave: (link: CanvasLink, expected?: CanvasLink) => Promise<void>;
  onEdit: (link: CanvasLink) => void;
  onDelete: (link: CanvasLink) => Promise<void>; onClose: () => void;
}) {
  const [source, setSource] = useState(editing?.sourceId ?? selected[0] ?? entries[0]?.id ?? '');
  const [target, setTarget] = useState(editing?.targetId ?? selected[1] ?? '');
  const [label, setLabel] = useState(editing?.label ?? '');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const titles = new Map(entries.map(entry => [entry.id, entry.text.split('\n')[0]]));
  const duplicate = links.some(link => link.id !== editing?.id && link.sourceId === source && link.targetId === target);
  const title = (id: string) => titles.get(id) ?? '纸笺';
  return <section className="canvas-relation-editor" aria-label="纸笺关系">
    <header><h2>{editing ? '编辑关系' : '建立关系'}</h2>
      <button type="button" className="icon-button small" aria-label="关闭纸笺关系" disabled={pending} onClick={onClose}><Icon name="close" size={15} /></button>
    </header>
    <form onSubmit={async event => {
      event.preventDefault();
      if (!source || !target || source === target || duplicate || pending) return;
      setPending(true); setError('');
      try {
        await onSave({ id: editing?.id ?? crypto.randomUUID(), sourceId: source, targetId: target, label: label.trim() }, editing);
        onClose();
      } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
      finally { setPending(false); }
    }}>
      <label>起点<PaperSelect aria-label="关系起点" value={source} disabled={pending} onChange={event => setSource(event.target.value)}>
        <option value="">选择纸笺</option>{entries.map(entry => <option key={entry.id} value={entry.id}>{title(entry.id)}</option>)}
      </PaperSelect></label>
      <label>终点<PaperSelect aria-label="关系终点" value={target} disabled={pending} onChange={event => setTarget(event.target.value)}>
        <option value="">选择纸笺</option>{entries.filter(entry => entry.id !== source).map(entry => <option key={entry.id} value={entry.id}>{title(entry.id)}</option>)}
      </PaperSelect></label>
      <label>关系说明<input aria-label="关系说明" value={label} maxLength={80} disabled={pending}
        placeholder="例如：依赖、参考、下一步" onChange={event => setLabel(event.target.value)} /></label>
      {(error || duplicate) && <p role="alert">{error || '这两张纸笺之间已有同向关系。'}</p>}
      <div className="canvas-relation-actions">
        {editing && <button type="button" className="plain-button" disabled={pending} onClick={async () => {
          setPending(true); setError('');
          try { await onDelete(editing); onClose(); }
          catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
          finally { setPending(false); }
        }}>移除关系</button>}
        <button type="submit" className="primary-button" disabled={pending || !source || !target || source === target || duplicate}>
          {pending ? '正在保存…' : editing ? '保存关系' : '建立连线'}
        </button>
      </div>
    </form>
    {links.length > 0 && <ul className="canvas-relation-list" aria-label="当前范围的关系">
      {links.map(link => <li key={link.id}><button type="button" disabled={pending} onClick={() => onEdit(link)}
        title={`${title(link.sourceId)} → ${title(link.targetId)}`}>{title(link.sourceId)} → {title(link.targetId)}</button><small>{link.label}</small></li>)}
    </ul>}
  </section>;
}
