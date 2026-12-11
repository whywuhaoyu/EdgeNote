import { useEffect, useMemo, useRef, useState } from 'react';
import type { FocusEvent, KeyboardEvent, PointerEvent, ReactNode } from 'react';
import { Icon as OutlineIcon, StitchIcon as Icon } from './icons';
import { matchesPaperQuery, paperMatchExcerpt, parsePaperQuery } from './quick-find-search';
import { markdownToPlainSummary } from './markdown-preview';
import { PaperChecklist, type PaperRows } from './PaperChecklist';
import { canvasBlocks, CanvasNoteBody } from './CanvasNoteBody';
import { StyledText } from './TextFormatting';
import type { CanvasGroup, CanvasLink, CanvasNode, CanvasViewport, Category, Entry, Workspace } from './types';
import PaperSelect from './PaperSelect';
import { arrangeCanvas, type CanvasArrangeMode } from './canvas-layout';
import { CanvasLinkLayer, CanvasRelationEditor } from './CanvasRelations';
import { computeWikiCanvasEdges } from './wiki-links';

type Point = { x: number; y: number };
const gridSize = 24;
const minimumZoom = .25;
const maximumZoom = 2;
type Gesture = {
  mode: 'move' | 'pan' | 'select' | 'resize';
  pointerId: number;
  start: Point;
  keys: string[];
  selection: string[];
  camera: CanvasViewport;
  nodes: Record<string, CanvasNode>;
};

type Props = {
  items: Entry[];
  visible: Entry[];
  workspace: Workspace;
  generation: number;
  snapGrid: boolean;
  categories: Category[];
  completedIds: string[];
  toolbarActions: ReactNode;
  editingId?: string | null;
  onSnapGrid: (enabled: boolean) => void;
  onChecklist: (item: Entry, rows: PaperRows) => void;
  checklistLocked: (id: string) => boolean;
  emptyState: ReactNode;
  onEdit: (item: Entry) => void;
  onOpenDesktop: (item: Entry) => void;
  onNodes: (nodes: Record<string, CanvasNode>) => Promise<void>;
  onSaveLink: (link: CanvasLink, expected?: CanvasLink) => Promise<void>;
  onDeleteLink: (link: CanvasLink) => Promise<void>;
  onGroups: (groups: Record<string, CanvasGroup>, nodes: Record<string, CanvasNode>) => void;
  onViewport: (viewport: CanvasViewport) => void;
};

function CanvasNavigator({ entries, categories, completed, onLocate, onClose }: {
  entries: Entry[]; categories: Map<string, string>; completed: Set<string>; onLocate: (item: Entry) => void; onClose: () => void;
}) {
  const [search, setSearch] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const query = parsePaperQuery(search);
  const matches = search.trim() ? entries.filter(item => matchesPaperQuery(item, query)) : entries;
  const titleCounts = new Map<string, number>();
  const rows = matches.map(item => {
    const title = item.text.split('\n', 1)[0];
    titleCounts.set(title, (titleCounts.get(title) ?? 0) + 1);
    return { item, title };
  });
  return <section className="canvas-navigator" id="canvas-navigator" aria-label="定位纸笺列表" onKeyDown={event => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); return; }
    if (event.key === 'Enter' && event.target === field.current && matches.length) {
      event.preventDefault(); onLocate(matches[0]); return;
    }
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('.canvas-location-list button')];
    const index = buttons.indexOf(event.target as HTMLButtonElement);
    if (!buttons.length || (index < 0 && event.target !== field.current)) return;
    event.preventDefault();
    if (event.key === 'ArrowUp' && index <= 0) field.current?.focus();
    else buttons[Math.min(buttons.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1))].focus();
  }}>
    <header><h2>定位纸笺 <small>{matches.length} 项</small></h2>
      <button type="button" className="icon-button small" aria-label="关闭纸笺定位" onClick={onClose}><Icon name="close" size={15} /></button></header>
    <label className="canvas-location-search"><OutlineIcon name="search" size={14} />
      <input ref={field} autoFocus type="text" aria-label="搜索要定位的纸笺" placeholder="搜标题、正文或 #标签"
        value={search} onChange={event => setSearch(event.target.value)} /></label>
    <div className="canvas-location-list">
      {rows.map(({ item, title }) => {
        const excerpt = paperMatchExcerpt(item, title, query);
        const detail = !excerpt && titleCounts.get(title)! > 1
          ? markdownToPlainSummary(item.text.slice(title.length)) || item.tags?.map(tag => '#' + tag).join(' ')
          : undefined;
        return <button key={item.id} type="button" onClick={() => onLocate(item)}>
          <OutlineIcon name={completed.has(item.id) ? 'check' : 'note'} size={14} />
          <span className="canvas-location-copy"><span>{title}</span>
            {excerpt ? <small>{excerpt.before.split('\n').at(-1)}<mark>{excerpt.hit}</mark>{excerpt.after}</small>
              : detail && <small>{detail}</small>}
          </span>
          <small>{categories.get(item.categoryId ?? '') ?? '未分类'}</small>
        </button>;
      })}
      {!matches.length && <p role="status">当前范围没有匹配的纸笺</p>}
    </div>
  </section>;
}

export default function Canvas({ items, visible, workspace, generation, snapGrid, categories, completedIds, toolbarActions,
  editingId, onSnapGrid, checklistLocked, onChecklist, emptyState, onEdit, onOpenDesktop, onNodes,
  onSaveLink, onDeleteLink, onGroups, onViewport }: Props) {
  const [selected, setSelected] = useState<string[]>([]);
  const [groupName, setGroupName] = useState('');
  const [moving, setMoving] = useState<Record<string, CanvasNode>>({});
  const [box, setBox] = useState<{ start: Point; end: Point } | null>(null);
  const [panMode, setPanMode] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [arrangeMode, setArrangeMode] = useState<CanvasArrangeMode>('grid');
  const [arranging, setArranging] = useState(false);
  const [arrangeError, setArrangeError] = useState('');
  const [relation, setRelation] = useState<{ key: string; editing?: CanvasLink; prefill?: [string, string] }>();
  const [navigatorOpen, setNavigatorOpen] = useState(false);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [camera, setCamera] = useState(workspace.viewport);
  const stage = useRef<HTMLDivElement>(null);
  const tools = useRef<HTMLDivElement>(null);
  const selectionTools = useRef<HTMLDivElement>(null);
  const helpButton = useRef<HTMLButtonElement>(null);
  const navigatorButton = useRef<HTMLButtonElement>(null);
  const closeHelpButton = useRef<HTMLButtonElement>(null);
  const lastLocated = useRef<string>();
  const gesture = useRef<Gesture>();
  const latestMoving = useRef(moving);
  const latestCamera = useRef(camera);
  const viewportTimer = useRef<ReturnType<typeof setTimeout>>();
  const viewportSave = useRef(onViewport);
  viewportSave.current = onViewport;
  const openRelation = (editing?: CanvasLink, prefill?: [string, string]) => {
    setRelation({ key: crypto.randomUUID(), editing, prefill }); setNavigatorOpen(false); setHelpOpen(false);
  };
  const saveNodes = (nodes: Record<string, CanvasNode>) => {
    void onNodes(nodes).catch(reason => setArrangeError(reason instanceof Error ? reason.message : String(reason)));
  };

  useEffect(() => {
    setCamera(workspace.viewport); latestCamera.current = workspace.viewport;
    latestMoving.current = {};
    lastLocated.current = undefined;
    setSelected([]); setMoving({}); setBox(null); gesture.current = undefined;
    setRelation(undefined); setNavigatorOpen(false); setArrangeError('');
    return () => clearTimeout(viewportTimer.current);
  }, [generation]);

  useEffect(() => {
    const viewport = stage.current;
    if (!viewport) return;
    const observer = new ResizeObserver(() => setStageSize({ width: viewport.clientWidth, height: viewport.clientHeight }));
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (helpOpen) closeHelpButton.current?.focus({ preventScroll: true });
  }, [helpOpen]);

  const closeHelp = () => {
    setHelpOpen(false);
    helpButton.current?.focus({ preventScroll: true });
  };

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
  const links = (workspace.links ?? []).filter(link => shown.has(link.sourceId) && shown.has(link.targetId));
  const wikiLinks = useMemo(() => computeWikiCanvasEdges(visible, links), [visible, links]);
  const completed = new Set(completedIds);
  const categoryNames = new Map(categories.map(category => [category.id, category.name]));
  const locatingAvailable = !box && gesture.current?.mode !== 'pan' && !Object.keys(moving).length;
  const offscreen = locatingAvailable && stageSize.width > 0 && stageSize.height > 0 ? visible.filter(({ id }) => {
    const node = drawn[id];
    const left = node.x * camera.zoom + camera.x;
    const top = node.y * camera.zoom + camera.y;
    const width = node.width * camera.zoom;
    const height = node.height * camera.zoom;
    return left >= stageSize.width - Math.min(36, width / 2) || left + width <= Math.min(36, width / 2) ||
      top >= stageSize.height - Math.min(24, height / 2) || top + height <= Math.min(24, height / 2);
  }) : [];
  const activeSelection = selected.filter(id => shown.has(id));
  const desktopSelection = activeSelection.length === 1
    ? visible.find(item => item.id === activeSelection[0] && !item.archived && !item.trashed) : undefined;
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
    const nextZoom = Math.min(maximumZoom, Math.max(minimumZoom, Math.round(view.zoom * amount * 100) / 100));
    if (nextZoom === view.zoom) return;
    const ratio = nextZoom / view.zoom;
    changedCamera({ x: center.x - (center.x - view.x) * ratio, y: center.y - (center.y - view.y) * ratio, zoom: nextZoom });
    clearTimeout(viewportTimer.current);
    const save = viewportSave.current;
    viewportTimer.current = setTimeout(() => save(latestCamera.current), 150);
  };
  const wheel = useRef<(event: WheelEvent) => void>();
  wheel.current = event => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    if (!gesture.current && event.deltaY !== 0) zoom(event.deltaY > 0 ? 1 / 1.12 : 1.12, getPoint(event));
  };
  useEffect(() => {
    const viewport = stage.current;
    if (!viewport) return;
    const onWheel = (event: WheelEvent) => wheel.current?.(event);
    viewport.addEventListener('wheel', onWheel, { passive: false });
    return () => viewport.removeEventListener('wheel', onWheel);
  }, []);

  const fit = (item?: Entry, positions = drawn) => {
    const viewport = stage.current;
    if (!viewport || !visible.length || !viewport.clientWidth || !viewport.clientHeight) return;
    if (helpOpen) setHelpOpen(false);
    const frames = (item ? [item] : visible).map(entry => {
      const { x, y, width, height } = positions[entry.id];
      return { left: x, top: y, width, height };
    });
    if (!item) for (const { id } of groupFrames) {
      const members = visible.filter(entry => positions[entry.id].groupId === id).map(entry => positions[entry.id]);
      const left = Math.min(...members.map(node => node.x)) - 14;
      const top = Math.min(...members.map(node => node.y)) - 53;
      frames.push({ left, top, width: Math.max(...members.map(node => node.x + node.width)) - left + 14,
        height: Math.max(...members.map(node => node.y + node.height)) - top + 14 });
    }
    const left = Math.min(...frames.map(frame => frame.left));
    const top = Math.min(...frames.map(frame => frame.top));
    const width = Math.max(...frames.map(frame => frame.left + frame.width)) - left;
    const height = Math.max(...frames.map(frame => frame.top + frame.height)) - top;
    const viewportTop = viewport.getBoundingClientRect().top;
    const toolbarBottom = (selectionTools.current ?? tools.current)?.getBoundingClientRect().bottom ?? viewportTop;
    const topInset = Math.min(viewport.clientHeight * .45, Math.max(68, toolbarBottom - viewportTop + 16));
    const sideInset = Math.min(24, viewport.clientWidth * .1);
    const availableHeight = viewport.clientHeight - topInset - Math.min(24, viewport.clientHeight * .1);
    const requiredZoom = Math.min(item ? latestCamera.current.zoom : 1,
      (viewport.clientWidth - sideInset * 2) / width, availableHeight / height);
    if (requiredZoom < minimumZoom && !item) {
      fit(visible[0], positions);
      return;
    }
    const scale = Math.max(minimumZoom, requiredZoom);
    changedCamera({ x: Math.max(sideInset, (viewport.clientWidth - width * scale) / 2) - left * scale,
      y: topInset + (item ? Math.max(0, (availableHeight - height * scale) / 2) : 0) - top * scale, zoom: scale }, true);
  };
  const locateItem = (item: Entry) => {
    lastLocated.current = item.id;
    setSelected([item.id]);
    setNavigatorOpen(false);
    stage.current?.focus({ preventScroll: true });
    requestAnimationFrame(() => fit(item));
  };
  const locate = () => {
    const previous = visible.findIndex(item => item.id === lastLocated.current);
    const hiddenIds = new Set(offscreen.map(item => item.id));
    const next = visible.slice(previous + 1).find(item => hiddenIds.has(item.id)) ?? offscreen[0];
    if (next) locateItem(next);
  };
  const revealKeyboardFocus = (event: FocusEvent<HTMLElement>) => {
    const area = stage.current?.getBoundingClientRect();
    if (!area || gesture.current || !event.target.matches(':focus-visible')) return;

    const target = event.target.getBoundingClientRect();
    const card = event.currentTarget.getBoundingClientRect();
    const toolbarBottom = (selectionTools.current ?? tools.current)?.getBoundingClientRect().bottom ?? area.top;
    const top = area.top + Math.min(area.height * .45, Math.max(12, toolbarBottom - area.top + 8));
    const bottom = area.bottom - 12;
    const left = area.left + 12;
    const right = area.right - 12;
    if (target.left >= left && target.right <= right && target.top >= top && target.bottom <= bottom) return;

    // 键盘浏览画布时只移动相机位置，让工具栏读数和定位入口使用同一视口。
    const horizontal = card.width <= right - left ? card : target;
    const vertical = card.height <= bottom - top ? card : target;
    const offsetX = horizontal.left < left ? left - horizontal.left : Math.min(0, right - horizontal.right);
    const offsetY = vertical.top < top ? top - vertical.top : Math.min(0, bottom - vertical.bottom);
    const camera = latestCamera.current;
    changedCamera({ ...camera, x: camera.x + offsetX, y: camera.y + offsetY }, true);
  };
  const begin = (event: PointerEvent, mode: Gesture['mode'], keys: string[] = []) => {
    if (gesture.current || (event.button !== 0 && event.button !== 1)) return;
    event.preventDefault();
    event.stopPropagation();
    stage.current?.focus();
    stage.current?.setPointerCapture(event.pointerId);
    const start = getPoint(event);
    gesture.current = { mode, pointerId: event.pointerId, start, keys, selection: activeSelection, camera: latestCamera.current, nodes: allNodes };
    if (mode === 'select') { setSelected([]); setBox({ start, end: start }); }
  };
  const move = (event: PointerEvent) => {
    const interaction = gesture.current;
    if (!interaction || event.pointerId !== interaction.pointerId) return;
    const point = getPoint(event), dx = point.x - interaction.start.x, dy = point.y - interaction.start.y;
    if (interaction.mode === 'pan') { changedCamera({ ...interaction.camera, x: interaction.camera.x + dx, y: interaction.camera.y + dy }); return; }
    if (interaction.mode === 'select') { setBox({ start: interaction.start, end: point }); return; }
    if (interaction.mode === 'resize') {
      const key = interaction.keys[0], base = interaction.nodes[key];
      latestMoving.current = { [key]: resizeNode(base, dx / interaction.camera.zoom, dy / interaction.camera.zoom) };
    } else {
      if (Math.abs(dx) + Math.abs(dy) < 3 && !Object.keys(latestMoving.current).length) return;
      latestMoving.current = moveNodes(interaction.keys, dx / interaction.camera.zoom, dy / interaction.camera.zoom, interaction.nodes);
    }
    setMoving(latestMoving.current);
  };
  const end = (event?: PointerEvent, cancelled = false) => {
    const interaction = gesture.current;
    if (!interaction || (event && event.pointerId !== interaction.pointerId)) return;
    gesture.current = undefined;
    const viewport = stage.current;
    if (viewport?.hasPointerCapture(interaction.pointerId)) viewport.releasePointerCapture(interaction.pointerId);
    if (interaction.mode === 'select' && !cancelled && event) {
      const point = getPoint(event);
      const { x, y, zoom } = interaction.camera;
      const left = (Math.min(point.x, interaction.start.x) - x) / zoom;
      const right = (Math.max(point.x, interaction.start.x) - x) / zoom;
      const top = (Math.min(point.y, interaction.start.y) - y) / zoom;
      const bottom = (Math.max(point.y, interaction.start.y) - y) / zoom;
      setSelected(visible.filter(item => {
        const node = allNodes[item.id];
        return left < node.x + node.width && right > node.x && top < node.y + node.height && bottom > node.y;
      }).map(item => item.id));
    }
    if (interaction.mode === 'pan') changedCamera(cancelled ? interaction.camera : latestCamera.current, !cancelled);
    if (cancelled) setSelected(interaction.selection);
    if (!cancelled && Object.keys(latestMoving.current).length) saveNodes(latestMoving.current);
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
    saveNodes(Object.fromEntries(activeSelection.map(id => [id, { ...drawn[id], x }])));
  };
  const arrange = async () => {
    if (!visible.length || arranging || gesture.current) return;
    const next = arrangeCanvas(visible, drawn, arrangeMode, completed, stageSize.width / Math.min(camera.zoom, 1) - 48, snapGrid);
    setArranging(true); setArrangeError('');
    try { await onNodes(next); fit(undefined, { ...drawn, ...next }); }
    catch (reason) { setArrangeError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setArranging(false); }
  };
  const desktopShortcut = (event: KeyboardEvent, item?: Entry) => {
    if (!item || item.archived || item.trashed || event.key !== 'F4' || event.repeat || event.altKey || event.ctrlKey ||
      event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    onOpenDesktop(item);
  };
  const keyboard = (event: KeyboardEvent) => {
    if (event.target !== stage.current) return;
    if (event.key === 'Escape') {
      if (gesture.current) { event.stopPropagation(); end(undefined, true); }
      else if (!helpOpen) setSelected([]);
      return;
    }
    if (gesture.current || event.nativeEvent.isComposing) return;
    if (event.key === 'F4') { desktopShortcut(event, desktopSelection); return; }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') { event.preventDefault(); setSelected([...shown]); return; }
    if (!event.ctrlKey && !event.metaKey && !event.altKey) {
      if (event.key === '+' || event.key === '=') { event.preventDefault(); zoom(1.2); return; }
      if (event.key === '-') { event.preventDefault(); zoom(1 / 1.2); return; }
    }
    const key = event.key.slice(5);
    if (!event.key.startsWith('Arrow') || !groupMembers.length) return;
    event.preventDefault();
    const step = snapGrid ? (event.shiftKey ? gridSize * 5 : gridSize) : event.shiftKey ? 20 : 4;
    saveNodes(moveNodes(groupMembers, key === 'Right' ? step : key === 'Left' ? -step : 0, key === 'Down' ? step : key === 'Up' ? -step : 0));
  };

  return <section className="canvas" aria-label="自由画布" onKeyDown={event => {
    if (event.key === 'Escape' && relation) { event.stopPropagation(); setRelation(undefined); return; }
    if (event.key === 'Escape' && helpOpen) {
      event.stopPropagation();
      closeHelp();
    }
  }}>
    <span className="canvas-coordinates">
      <span>视口位置：横 {Math.round(-camera.x / camera.zoom)}，纵 {Math.round(-camera.y / camera.zoom)}</span>
      <span className="canvas-grid-detail">{snapGrid ? `${gridSize}px 网格吸附` : '自由排列'}</span>
    </span>
    <div className="canvas-toolbar-wrap">
      <div className="canvas-tools" ref={tools} role="group" aria-label="画布工具">
        <div className="canvas-modes" role="group" aria-label="画布模式">
          <button className="plain-button" aria-label="网格吸附" aria-pressed={snapGrid} onClick={() => onSnapGrid(!snapGrid)}><Icon name="grid" size={14} /><span className="canvas-tool-label">吸附网格</span></button>
          <button className="plain-button" aria-label="拖动画布" title={panMode ? '关闭平移，恢复框选和拖动卡片' : '开启平移，拖动浏览画布'} aria-pressed={panMode}
            onClick={() => setPanMode(!panMode)}><Icon name="pan" size={14} /><span className="canvas-tool-label">平移画布</span></button>
        </div>
        <div className="canvas-zoom-tools" role="group" aria-label="缩放工具">
          <button className="plain-button" aria-label="缩小画布" disabled={camera.zoom <= minimumZoom} onClick={() => zoom(1 / 1.2)}>−</button>
          <output aria-label="画布缩放">{Math.round(camera.zoom * 100)}%</output>
          <button className="plain-button" aria-label="放大画布" disabled={camera.zoom >= maximumZoom} onClick={() => zoom(1.2)}>＋</button>
          <button className="plain-button" aria-label="适应全部" title="适应全部" disabled={!visible.length} onClick={() => fit()}><Icon name="fit" size={15} /><span className="canvas-tool-label">适应全部</span></button>
        </div>
        <div className="canvas-organize-tools" role="group" aria-label="整理画布">
          <PaperSelect aria-label="画布整理方式" value={arrangeMode} onChange={event => setArrangeMode(event.target.value as CanvasArrangeMode)}>
            <option value="grid">网格排列</option><option value="category">按分类整理</option><option value="status">按完成状态整理</option>
          </PaperSelect>
          <button type="button" className="plain-button" disabled={!visible.length || arranging} onClick={() => { void arrange(); }}>
            {arranging ? '整理中…' : '整理'}
          </button>
        </div>
        <button type="button" className="plain-button" aria-label="定位纸笺" aria-expanded={navigatorOpen}
          ref={navigatorButton} aria-controls={navigatorOpen ? 'canvas-navigator' : undefined}
          disabled={!visible.length || Boolean(relation)} onClick={() => { setNavigatorOpen(!navigatorOpen); setHelpOpen(false); }}>
          <OutlineIcon name="search" size={14} /><span className="canvas-tool-label">定位</span>
        </button>
        <button type="button" className="plain-button" aria-label="纸笺关系" aria-expanded={Boolean(relation)} disabled={visible.length < 2}
          onClick={() => { if (relation) setRelation(undefined); else openRelation(); }}>
          <OutlineIcon name="link" size={14} /><span className="canvas-tool-label">关系</span>
        </button>
        <div className="canvas-navigation-tools">
        <button type="button" className="plain-button canvas-help-button" ref={helpButton} aria-expanded={helpOpen} aria-label="画布用法" title="画布用法"
          disabled={Boolean(relation)} aria-controls={helpOpen ? 'canvas-guide' : undefined} onClick={() => { setHelpOpen(!helpOpen); setNavigatorOpen(false); }}>
          <Icon name="info" size={16} />
        </button>
        {toolbarActions}
        </div>
      </div>
      {arrangeError && <p role="alert" className="canvas-operation-error">{arrangeError}</p>}
      <div className="canvas-flyouts">
      {relation && <CanvasRelationEditor key={relation.key} editing={relation.editing}
        entries={visible} links={links} selected={relation.prefill ?? activeSelection} onSave={onSaveLink} onDelete={onDeleteLink}
        onEdit={openRelation} onClose={() => setRelation(current => current === relation ? undefined : current)} />}
      {navigatorOpen && <CanvasNavigator entries={visible} completed={completed} categories={categoryNames}
        onClose={() => { setNavigatorOpen(false); navigatorButton.current?.focus({ preventScroll: true }); }}
        onLocate={locateItem} />}
      {activeSelection.length > 0 && !relation && !navigatorOpen && <div className="canvas-selection-tools" ref={selectionTools} role="group" aria-label="选中纸笺操作">
        <small>{activeSelection.length} 张已选{hiddenMembers > 0 && ` · 组内另有 ${hiddenMembers} 张隐藏`}</small>
        {desktopSelection && <button type="button" className="plain-button entry-desktop" onClick={() => onOpenDesktop(desktopSelection)}>
          <OutlineIcon name="pencil" size={14} />编辑正文
        </button>}
        {groupable && <><input value={groupName} aria-label="分组名称" placeholder="分组名称" maxLength={24} onChange={event => setGroupName(event.target.value)} />
          <button className="plain-button" onClick={createGroup}>分组</button></>}
        {activeSelection.length >= 2 && !groupIds.size && <button className="plain-button" onClick={align}>左对齐</button>}
        {activeSelection.length === 2 && <button type="button" className="plain-button" onClick={() => openRelation()}>
          <OutlineIcon name="link" size={13} />建立关系</button>}
        {groupIds.size > 0 && <button className="plain-button" onClick={ungroup}>取消分组</button>}
      </div>}
      {helpOpen && <section id="canvas-guide" aria-label="画布用法" className="canvas-guide">
        <header><h2>画布用法</h2>
          <button type="button" className="icon-button small" ref={closeHelpButton} aria-label="关闭画布用法" onClick={closeHelp}><Icon name="close" size={16} /></button>
        </header>
        <dl>
          <div><dt>摆放与编辑</dt><dd>拖卡片移动。选中后，拖右下角调大小，或点右上角的笔形按钮编辑。</dd></div>
          <div><dt>多选与整理</dt><dd>拖空白框选，按住 <kbd>Shift</kbd> 点选增减卡片。选中后可分组或左对齐。</dd></div>
          <div><dt>分类与关系</dt><dd>用筛选缩小当前范围，再按分类或完成状态整理。选中两张纸笺后可建立带说明的连线，点击连线可编辑或移除。</dd></div>
          <div><dt>移动与找回</dt><dd>打开「平移画布」，也可按住 <kbd>Alt</kbd> 或鼠标中键拖动。<kbd>Ctrl</kbd> 加滚轮缩放，「适应全部」查看当前范围。</dd></div>
          <div><dt>键盘操作</dt><dd>画布聚焦时用 <kbd>Ctrl</kbd> + <kbd>A</kbd> 全选，方向键移动选中项，<kbd>+</kbd> / <kbd>−</kbd> 缩放。选中一张后按 <kbd>F4</kbd> 编辑正文，<kbd>Esc</kbd> 取消拖动或清除选择。</dd></div>
        </dl>
      </section>}
      </div>
    </div>
    <div className={`canvas-stage ${panMode ? 'panning' : ''}`} ref={stage} tabIndex={0} aria-label="画布，可用方向键移动选中的纸笺"
      style={{ backgroundSize: `${gridSize * camera.zoom}px ${gridSize * camera.zoom}px`, backgroundPosition: `${camera.x - gridSize * camera.zoom / 2}px ${camera.y - gridSize * camera.zoom / 2}px` }}
      onPointerDown={event => begin(event, panMode || event.button === 1 || event.altKey ? 'pan' : 'select')}
      onPointerMove={move} onPointerUp={event => end(event)} onPointerCancel={event => end(event, true)}
      onLostPointerCapture={event => end(event, true)} onKeyDown={keyboard}>
      {!visible.length && <div className="canvas-empty" onPointerDown={event => event.stopPropagation()}>
        {emptyState}
      </div>}
      {offscreen.length > 0 && <div className="canvas-offscreen" onPointerDown={event => event.stopPropagation()}>
        <span>{offscreen.length} 项在视野外</span>
        {offscreen.length === visible.length
          ? <button type="button" className="plain-button" onClick={() => { fit(); stage.current?.focus({ preventScroll: true }); }}>查看当前纸笺</button>
          : <button type="button" className="plain-button" onClick={locate}>定位视野外纸笺</button>}
      </div>}
      <div className="canvas-layer" style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})` }}>
        {groupFrames.map(({ id, group, frame }) => <div key={id} className="canvas-group" style={frame}>
          <div className="canvas-group-heading">
            <span className="canvas-group-mark" aria-hidden="true"><Icon name="board" size={14} /></span>
            <strong title={group.name}>{group.name}</strong><span className="canvas-group-count">{groupTotals.get(id)} 张纸笺</span>
          </div>
        </div>)}
        <CanvasLinkLayer links={links} wikiLinks={wikiLinks} nodes={drawn} onEdit={openRelation}
          onPromoteWikiLink={edge => openRelation(undefined, [edge.sourceId, edge.targetId])} />
        {visible.map(item => {
          const node = drawn[item.id];
          const [title, ...lines] = item.text.split('\n');
          const blocks = canvasBlocks(lines, title.length + 1);
          const featuredBlock = blocks.find(block => block.kind !== 'text');
          const style = item.checklist?.length ? 'checklist' : featuredBlock?.kind ?? 'text';
          const headerCode = style === 'code' ? featuredBlock : undefined;
          const desktopPinned = workspace.windows[item.id]?.visible && workspace.windows[item.id]?.topmost;
          const beingEdited = editingId === item.id;
          const selectedCard = activeSelection.includes(item.id);
          return <article key={item.id} data-paper-type={style} data-editing={beingEdited || undefined}
            className={`canvas-note ${item.schedule ? 'task-paper' : 'paper'} ${selectedCard ? 'selected' : ''}`}
            style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
            onFocus={revealKeyboardFocus}
            onPointerDown={event => {
              if (gesture.current) return;
              if (panMode || event.button === 1 || event.altKey) { begin(event, 'pan'); return; }
              if (event.button !== 0) return;
              if (event.shiftKey && activeSelection.includes(item.id)) { event.stopPropagation(); setSelected(activeSelection.filter(id => id !== item.id)); return; }
              const ids = (event.shiftKey || activeSelection.includes(item.id)) ? [...new Set([...activeSelection, item.id])] : [item.id];
              setSelected(ids); begin(event, 'move', withGroup(ids));
            }}>
            {desktopPinned && <span className="canvas-note-pin"><Icon name="pin" size={13} />已钉固桌面</span>}
            <header><button className="canvas-title" title="选中纸笺" aria-pressed={selectedCard}
              aria-keyshortcuts={!item.archived && !item.trashed ? 'F4' : undefined} onKeyDown={event => desktopShortcut(event, item)}
              onClick={event => {
                if (event.detail !== 0) return;
                setSelected([item.id]); stage.current?.focus();
              }}>
              {style === 'code' || style === 'quote' ? <Icon name={style === 'code' ? 'code' : 'book'} size={15} /> : style !== 'checklist' && <i aria-hidden="true" />}
              <strong><StyledText text={item.text} textStyles={item.textStyles} end={title.length} /></strong></button>
              {headerCode?.language && <small className="canvas-code-label" title={headerCode.language}>{headerCode.language}</small>}
              <button className="icon-button small canvas-edit" tabIndex={selectedCard || beingEdited ? 0 : -1}
                aria-label={`${beingEdited ? '正在编辑' : '编辑'}：${title}`} aria-current={beingEdited || undefined}
                title={beingEdited ? '正在编辑' : '编辑'} onPointerDown={event => event.stopPropagation()} onClick={() => onEdit(item)}>
                <Icon name="edit" size={15} />
              </button></header>
            <CanvasNoteBody blocks={blocks} headerCode={headerCode} text={item.text} textStyles={item.textStyles} bodyFormat={item.bodyFormat} />
            <PaperChecklist rows={item.checklist ?? []} disabled={checklistLocked(item.id)} onChange={rows => onChecklist(item, rows)} />
            <div className="canvas-note-meta">
              <span>{categoryNames.get(item.categoryId ?? '')}</span>
              {completed.has(item.id) && <span><OutlineIcon name="check" size={12} />已完成</span>}
              {item.schedule && <time dateTime={item.schedule.date}>{item.schedule.date.slice(5)} {item.schedule.time}</time>}
            </div>
            {Boolean(item.tags?.length) && <div className="canvas-tags">{item.tags?.map(tag => <span key={tag}>#{tag}</span>)}</div>}
            <button className="canvas-resize" type="button" tabIndex={selectedCard ? 0 : -1}
              aria-label="调整纸笺大小，方向键调整宽高" onPointerDown={event => begin(event, 'resize', [item.id])} onKeyDown={event => {
              const step = snapGrid ? (event.shiftKey ? gridSize * 5 : gridSize) : event.shiftKey ? 20 : 4;
              const key = event.key;
              if (!key.startsWith('Arrow')) return;
              event.preventDefault();
              saveNodes({ [item.id]: resizeNode(node, key === 'ArrowRight' ? step : key === 'ArrowLeft' ? -step : 0,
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
