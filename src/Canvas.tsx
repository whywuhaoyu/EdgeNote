import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { StitchIcon as Icon } from './icons';
import { PaperChecklist, type PaperRows } from './PaperChecklist';
import { canvasBlocks, CanvasNoteBody } from './CanvasNoteBody';
import { StyledText } from './TextFormatting';
import type { CanvasGroup, CanvasNode, CanvasViewport, Entry, Workspace } from './types';

type Point = { x: number; y: number };
const gridSize = 24;
type Gesture = { mode: 'move' | 'pan' | 'select' | 'resize'; start: Point; keys: string[]; camera: CanvasViewport; nodes: Record<string, CanvasNode> };

type Props = {
  items: Entry[];
  visible: Entry[];
  workspace: Workspace;
  generation: number;
  snapGrid: boolean;
  editingId?: string | null;
  onSnapGrid: (enabled: boolean) => void;
  onChecklist: (item: Entry, rows: PaperRows) => void;
  onEdit: (item: Entry) => void;
  onNodes: (nodes: Record<string, CanvasNode>) => void;
  onGroups: (groups: Record<string, CanvasGroup>, nodes: Record<string, CanvasNode>) => void;
  onViewport: (viewport: CanvasViewport) => void;
};

export default function Canvas({ items, visible, workspace, generation, snapGrid, editingId, onSnapGrid, onChecklist, onEdit, onNodes, onGroups, onViewport }: Props) {
  const [selected, setSelected] = useState<string[]>([]);
  const [groupName, setGroupName] = useState('');
  const [moving, setMoving] = useState<Record<string, CanvasNode>>({});
  const [box, setBox] = useState<{ start: Point; end: Point } | null>(null);
  const [panMode, setPanMode] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [camera, setCamera] = useState(workspace.viewport);
  const stage = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture>();
  const latestMoving = useRef(moving);
  const latestCamera = useRef(camera);
  const viewportTimer = useRef<ReturnType<typeof setTimeout>>();
  const viewportSave = useRef(onViewport);
  viewportSave.current = onViewport;

  useEffect(() => {
    setCamera(workspace.viewport); latestCamera.current = workspace.viewport;
    setSelected([]); setMoving({}); setBox(null); gesture.current = undefined;
    return () => clearTimeout(viewportTimer.current);
  }, [generation]);

  useEffect(() => {
    const viewport = stage.current;
    if (!viewport) return;
    const observer = new ResizeObserver(() => setStageSize({ width: viewport.clientWidth, height: viewport.clientHeight }));
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  const allNodes = useMemo(() => {
    const nodes: Record<string, CanvasNode> = { ...workspace.nodes };
    const sorted = items.slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    sorted.forEach((item, index) => {
      const longNote = item.text.length > 120;
      nodes[item.id] ??= { x: 26 + (index % 4) * 276, y: 102 + Math.floor(index / 4) * 214,
        width: longNote ? 252 : 226, height: longNote ? 183 : 148, groupId: null };
    });
    return nodes;
  }, [items, workspace.nodes]);
  const drawn = { ...allNodes, ...moving };
  const groupTotals = new Map<string, number>();
  for (const node of Object.values(drawn)) {
    if (node.groupId) groupTotals.set(node.groupId, (groupTotals.get(node.groupId) ?? 0) + 1);
  }
  const groupFrames = Object.entries(workspace.groups).flatMap(([id, group]) => {
    const members = visible.filter(item => drawn[item.id]?.groupId === id).map(item => drawn[item.id]);
    if (!members.length) return [];
    const left = Math.min(...members.map(node => node.x)) - 14;
    const top = Math.min(...members.map(node => node.y)) - 53;
    return [{ id, group, frame: {
      left, top, width: Math.max(...members.map(node => node.x + node.width)) - left + 14,
      height: Math.max(...members.map(node => node.y + node.height)) - top + 14,
    } }];
  });
  const shown = new Set(visible.map(item => item.id));
  const outsideViewport = stageSize.width > 0 && visible.length > 0 && !visible.some(({ id }) => {
    const node = drawn[id];
    const left = node.x * camera.zoom + camera.x;
    const top = node.y * camera.zoom + camera.y;
    const width = node.width * camera.zoom;
    const height = node.height * camera.zoom;
    return left < stageSize.width - Math.min(36, width / 2) && left + width > Math.min(36, width / 2) &&
      top < stageSize.height - Math.min(24, height / 2) && top + height > Math.min(24, height / 2);
  });
  const activeSelection = selected.filter(id => shown.has(id));
  const withGroup = (ids: string[]) => {
    const activeGroups = new Set(ids.map(id => allNodes[id]?.groupId).filter(Boolean));
    return [...new Set([...ids, ...Object.entries(allNodes).filter(([, node]) => activeGroups.has(node.groupId)).map(([id]) => id)])];
  };
  const changedCamera = (next: CanvasViewport, save = false) => {
    latestCamera.current = next;
    setCamera(next);
    if (save) {
      clearTimeout(viewportTimer.current);
      viewportSave.current(next);
    }
  };
  const moveNodes = (ids: string[], dx: number, dy: number, initial: Record<string, CanvasNode> = allNodes) => {
    const changed: Record<string, CanvasNode> = {};
    const anchor = initial[ids[0]];
    if (snapGrid && anchor) {
      if (dx) dx = Math.round((anchor.x + dx) / gridSize) * gridSize - anchor.x;
      if (dy) dy = Math.round((anchor.y + dy) / gridSize) * gridSize - anchor.y;
    }
    for (const id of ids) {
      const node = initial[id];
      if (node) changed[id] = { ...node, x: Math.round(node.x + dx), y: Math.round(node.y + dy) };
    }
    return changed;
  };
  const resizeNode = (base: CanvasNode, dx: number, dy: number): CanvasNode => {
    const size = (origin: number, length: number, delta: number, min: number) => {
      if (!delta) return length;
      if (!snapGrid) return Math.max(min, Math.round(length + delta));
      const end = Math.max(Math.ceil((origin + min) / gridSize), Math.round((origin + length + delta) / gridSize));
      return end * gridSize - origin;
    };
    return { ...base, width: size(base.x, base.width, dx, 140), height: size(base.y, base.height, dy, 88) };
  };
  const getPoint = (event: { clientX: number; clientY: number }) => {
    const rect = stage.current?.getBoundingClientRect();
    return { x: event.clientX - (rect?.left ?? 0), y: event.clientY - (rect?.top ?? 0) };
  };
  const zoom = (amount: number, anchor?: Point) => {
    const view = latestCamera.current;
    const center = anchor ?? { x: (stage.current?.clientWidth ?? 0) / 2, y: (stage.current?.clientHeight ?? 0) / 2 };
    const nextZoom = Math.min(2, Math.max(.35, Math.round(view.zoom * amount * 100) / 100));
    const ratio = nextZoom / view.zoom;
    changedCamera({ x: center.x - (center.x - view.x) * ratio, y: center.y - (center.y - view.y) * ratio, zoom: nextZoom });
    clearTimeout(viewportTimer.current);
    const save = viewportSave.current;
    viewportTimer.current = setTimeout(() => save(latestCamera.current), 150);
  };
  const fit = () => {
    const viewport = stage.current;
    const nodes = visible.map(item => drawn[item.id]);
    if (!nodes.length || !viewport) { changedCamera({ x: 0, y: 0, zoom: 1 }, true); return; }
    const left = Math.min(...nodes.map(node => node.x), ...groupFrames.map(({ frame }) => frame.left));
    const top = Math.min(...nodes.map(node => node.y), ...groupFrames.map(({ frame }) => frame.top));
    const right = Math.max(...nodes.map(node => node.x + node.width), ...groupFrames.map(({ frame }) => frame.left + frame.width));
    const bottom = Math.max(...nodes.map(node => node.y + node.height), ...groupFrames.map(({ frame }) => frame.top + frame.height));
    const topInset = 96;
    const scale = Math.max(.35, Math.min(1, (viewport.clientWidth - 48) / (right - left), (viewport.clientHeight - topInset - 24) / (bottom - top)));
    changedCamera({ x: 24 - left * scale, y: topInset - top * scale, zoom: scale }, true);
  };
  const begin = (event: PointerEvent, mode: Gesture['mode'], keys: string[] = []) => {
    if (event.button !== 0 && event.button !== 1) return;
    event.preventDefault();
    event.stopPropagation();
    stage.current?.focus();
    stage.current?.setPointerCapture(event.pointerId);
    const start = getPoint(event);
    gesture.current = { mode, start, keys, camera: latestCamera.current, nodes: allNodes };
    if (mode === 'select') { setSelected([]); setBox({ start, end: start }); }
  };
  const move = (event: PointerEvent) => {
    const interaction = gesture.current;
    if (!interaction) return;
    const point = getPoint(event), dx = point.x - interaction.start.x, dy = point.y - interaction.start.y;
    if (interaction.mode === 'pan') { changedCamera({ ...interaction.camera, x: interaction.camera.x + dx, y: interaction.camera.y + dy }); return; }
    if (interaction.mode === 'select') { setBox({ start: interaction.start, end: point }); return; }
    if (interaction.mode === 'resize') {
      const key = interaction.keys[0], base = interaction.nodes[key];
      latestMoving.current = { [key]: resizeNode(base, dx / camera.zoom, dy / camera.zoom) };
    } else {
      if (Math.abs(dx) + Math.abs(dy) < 3 && !Object.keys(latestMoving.current).length) return;
      latestMoving.current = moveNodes(interaction.keys, dx / camera.zoom, dy / camera.zoom, interaction.nodes);
    }
    setMoving(latestMoving.current);
  };
  const end = (event: PointerEvent, cancelled = false) => {
    const interaction = gesture.current;
    if (!interaction) return;
    if (interaction.mode === 'select' && !cancelled) {
      const point = getPoint(event);
      const left = (Math.min(point.x, interaction.start.x) - camera.x) / camera.zoom;
      const right = (Math.max(point.x, interaction.start.x) - camera.x) / camera.zoom;
      const top = (Math.min(point.y, interaction.start.y) - camera.y) / camera.zoom;
      const bottom = (Math.max(point.y, interaction.start.y) - camera.y) / camera.zoom;
      setSelected(visible.filter(item => {
        const node = allNodes[item.id];
        return left < node.x + node.width && right > node.x && top < node.y + node.height && bottom > node.y;
      }).map(item => item.id));
    }
    if (interaction.mode === 'pan') changedCamera(cancelled ? interaction.camera : latestCamera.current, !cancelled);
    if (!cancelled && Object.keys(latestMoving.current).length) onNodes(latestMoving.current);
    gesture.current = undefined;
    latestMoving.current = {};
    setMoving({});
    setBox(null);
  };
  const groupIds = new Set(activeSelection.map(id => drawn[id]?.groupId).filter((id): id is string => Boolean(id)));
  const groupMembers = withGroup(activeSelection);
  const hiddenMembers = groupMembers.filter(id => !shown.has(id)).length;
  const groupable = activeSelection.length >= 2 && !groupIds.size;
  const createGroup = () => {
    if (!groupable) return;
    const id = crypto.randomUUID();
    onGroups({ ...workspace.groups, [id]: { name: groupName.trim() || `分组 ${Object.keys(workspace.groups).length + 1}` } },
      Object.fromEntries(activeSelection.map(key => [key, { ...drawn[key], groupId: id }])));
    setGroupName('');
  };
  const ungroup = () => {
    const groups = Object.fromEntries(Object.entries(workspace.groups).filter(([id]) => !groupIds.has(id)));
    const nodes = Object.fromEntries(Object.entries(drawn).filter(([, node]) => node.groupId && groupIds.has(node.groupId)).map(([id, node]) => [id, { ...node, groupId: null }]));
    onGroups(groups, nodes);
  };
  const align = () => {
    if (activeSelection.length < 2 || groupIds.size) return;
    const x = Math.min(...activeSelection.map(id => drawn[id].x));
    onNodes(Object.fromEntries(activeSelection.map(id => [id, { ...drawn[id], x }])));
  };
  const keyboard = (event: KeyboardEvent) => {
    if (event.target !== stage.current) return;
    if (event.key === 'Escape') { setSelected([]); return; }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') { event.preventDefault(); setSelected([...shown]); return; }
    if (event.key === '+' || event.key === '=') { zoom(1.2); return; }
    if (event.key === '-') { zoom(1 / 1.2); return; }
    const key = event.key.slice(5);
    if (!event.key.startsWith('Arrow') || !groupMembers.length) return;
    event.preventDefault();
    const step = snapGrid ? (event.shiftKey ? gridSize * 5 : gridSize) : event.shiftKey ? 20 : 4;
    onNodes(moveNodes(groupMembers, key === 'Right' ? step : key === 'Left' ? -step : 0, key === 'Down' ? step : key === 'Up' ? -step : 0));
  };

  return <section className="canvas" aria-label="自由画布" onKeyDown={event => {
    if (event.key === 'Escape' && helpOpen) setHelpOpen(false);
  }}>
    <span className="canvas-coordinates">
      <span>视口位置：横 {Math.round(-camera.x / camera.zoom)}，纵 {Math.round(-camera.y / camera.zoom)}</span>
      <span className="canvas-grid-detail">{snapGrid ? `${gridSize}px 网格吸附` : '自由排列'}</span>
    </span>
    <div className="canvas-toolbar-wrap">
      <div className="canvas-tools" role="group" aria-label="画布工具">
        <div className="canvas-modes" role="group" aria-label="画布模式">
          <button className="plain-button" aria-label="网格吸附" aria-pressed={snapGrid} onClick={() => onSnapGrid(!snapGrid)}><Icon name="grid" size={14} />吸附网格</button>
          <button className="plain-button" aria-label="拖动画布" title="切换平移或框选" aria-pressed={panMode} onClick={() => setPanMode(!panMode)}><Icon name="pan" size={14} />平移画布</button>
        </div>
        <div className="canvas-zoom-tools" role="group" aria-label="缩放工具">
          <button className="plain-button" aria-label="缩小画布" onClick={() => zoom(1 / 1.2)}>−</button>
          <output aria-label="画布缩放">{Math.round(camera.zoom * 100)}%</output>
          <button className="plain-button" aria-label="放大画布" onClick={() => zoom(1.2)}>＋</button>
          <button className="plain-button" onClick={fit}><Icon name="fit" size={15} />适应全部</button>
        </div>
        <button type="button" className="plain-button canvas-help-button" aria-expanded={helpOpen}
          aria-controls="canvas-guide" onClick={() => setHelpOpen(!helpOpen)}>画布用法</button>
      </div>
      {helpOpen && <section id="canvas-guide" aria-label="画布用法" className="canvas-guide">
        <ul>
          <li>拖动卡片摆放，拖右下角调整大小，点卡片右上角编辑。</li>
          <li>拖空白框选多张卡片，再分组或左对齐。按住 Shift 可追加选择。</li>
          <li>打开「平移画布」后拖动空白，或按住 Alt 拖动。Ctrl + 滚轮缩放，点「适应全部」找回卡片。</li>
        </ul>
      </section>}
      {activeSelection.length > 0 && <div className="canvas-selection-tools" role="group" aria-label="选中便签操作">
        {groupable && <><input value={groupName} aria-label="分组名称" placeholder="分组名称" maxLength={24} onChange={event => setGroupName(event.target.value)} />
          <button className="plain-button" onClick={createGroup}>分组</button></>}
        <button className="plain-button" disabled={activeSelection.length < 2 || groupIds.size > 0} onClick={align}>左对齐</button>
        {groupIds.size > 0 && <button className="plain-button" onClick={ungroup}>取消分组</button>}
        <small>{activeSelection.length} 张已选{hiddenMembers > 0 && ` · 组内另有 ${hiddenMembers} 张隐藏`}</small>
      </div>}
    </div>
    <div className={`canvas-stage ${panMode ? 'panning' : ''}`} ref={stage} tabIndex={0} aria-label="画布，可用方向键移动选中的便签"
      style={{ backgroundSize: `${gridSize * camera.zoom}px ${gridSize * camera.zoom}px`, backgroundPosition: `${camera.x - gridSize * camera.zoom / 2}px ${camera.y - gridSize * camera.zoom / 2}px` }}
      onPointerDown={event => begin(event, panMode || event.button === 1 || event.altKey ? 'pan' : 'select')}
      onPointerMove={move} onPointerUp={event => end(event)} onPointerCancel={event => end(event, true)} onKeyDown={keyboard}
      onWheel={event => { if (event.ctrlKey || event.metaKey) zoom(event.deltaY > 0 ? 1 / 1.12 : 1.12, getPoint(event)); }}>
      {!visible.length && <p className="canvas-empty">当前范围没有事项</p>}
      {outsideViewport && <div className="canvas-empty canvas-offscreen" onPointerDown={event => event.stopPropagation()}>
        <span>当前范围有 {visible.length} 项，位于视口外。</span>
        <button type="button" className="plain-button" onClick={fit}>查看当前事项</button>
      </div>}
      <div className="canvas-layer" style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})` }}>
        {groupFrames.map(({ id, group, frame }) => <div key={id} className="canvas-group" style={frame}>
          <div className="canvas-group-heading">
            <span className="canvas-group-mark" aria-hidden="true"><Icon name="board" size={14} /></span>
            <strong title={group.name}>{group.name}</strong><span className="canvas-group-count">{groupTotals.get(id)} 张纸笺</span>
          </div>
        </div>)}
        {visible.map(item => {
          const node = drawn[item.id];
          const [title, ...lines] = item.text.split('\n');
          const blocks = canvasBlocks(lines, title.length + 1);
          const featuredBlock = blocks.find(block => block.kind !== 'text');
          const style = item.checklist?.length ? 'checklist' : featuredBlock?.kind ?? 'text';
          const headerCode = style === 'code' ? featuredBlock : undefined;
          const desktopPinned = workspace.windows[item.id]?.visible && workspace.windows[item.id]?.topmost;
          const beingEdited = editingId === item.id;
          return <article key={item.id} data-paper-type={style} data-editing={beingEdited || undefined}
            className={`canvas-note ${item.schedule ? 'task-paper' : 'paper'} ${activeSelection.includes(item.id) ? 'selected' : ''}`}
            style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
            onPointerDown={event => {
              if (event.button === 1 || event.altKey) { begin(event, 'pan'); return; }
              if (event.button !== 0) return;
              if (event.shiftKey && activeSelection.includes(item.id)) { event.stopPropagation(); setSelected(activeSelection.filter(id => id !== item.id)); return; }
              const ids = (event.shiftKey || activeSelection.includes(item.id)) ? [...new Set([...activeSelection, item.id])] : [item.id];
              setSelected(ids); begin(event, 'move', withGroup(ids));
            }}>
            {desktopPinned && <span className="canvas-note-pin"><Icon name="pin" size={13} />已钉固桌面</span>}
            <header><button className="canvas-title" title="选中便签" aria-pressed={activeSelection.includes(item.id)}
              onClick={event => {
                if (event.detail !== 0) return;
                setSelected([item.id]); stage.current?.focus();
              }}>
              {style === 'code' || style === 'quote' ? <Icon name={style === 'code' ? 'code' : 'book'} size={15} /> : style !== 'checklist' && <i aria-hidden="true" />}
              <strong><StyledText text={item.text} textStyles={item.textStyles} end={title.length} /></strong></button>
              {headerCode?.language && <small className="canvas-code-label" title={headerCode.language}>{headerCode.language}</small>}
              <button className="icon-button small canvas-edit" aria-label={`${beingEdited ? '正在编辑' : '编辑'}：${title}`} aria-current={beingEdited || undefined}
                title={beingEdited ? '正在编辑' : '编辑'} onPointerDown={event => event.stopPropagation()} onClick={() => onEdit(item)}>
                <Icon name={beingEdited ? 'edit' : 'launch'} size={15} />
              </button></header>
            <CanvasNoteBody blocks={blocks} headerCode={headerCode} text={item.text} textStyles={item.textStyles} />
            <PaperChecklist rows={item.checklist ?? []} onChange={rows => onChecklist(item, rows)} />
            {Boolean(item.tags?.length) && <div className="canvas-tags">{item.tags?.map(tag => <span key={tag}>#{tag}</span>)}</div>}
            <button className="canvas-resize" type="button" aria-label="调整便签大小，方向键调整宽高" onPointerDown={event => begin(event, 'resize', [item.id])} onKeyDown={event => {
              const step = snapGrid ? (event.shiftKey ? gridSize * 5 : gridSize) : event.shiftKey ? 20 : 4;
              const key = event.key;
              if (!key.startsWith('Arrow')) return;
              event.preventDefault();
              onNodes({ [item.id]: resizeNode(node, key === 'ArrowRight' ? step : key === 'ArrowLeft' ? -step : 0,
                key === 'ArrowDown' ? step : key === 'ArrowUp' ? -step : 0) });
            }} />
          </article>;
        })}
      </div>
      {box && <div className="canvas-box" style={{ left: Math.min(box.start.x, box.end.x), top: Math.min(box.start.y, box.end.y),
        width: Math.abs(box.end.x - box.start.x), height: Math.abs(box.end.y - box.start.y) }} />}
    </div>
  </section>;
}
