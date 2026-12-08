import { useEffect, useRef, useState } from 'react';
import { previewPaperPanelSize } from './api';
import { useIslandWindowDrag } from './island-window-drag';
import { islandPanelHeightRange, islandPanelWidthRange } from './types';
import type { Dock, Workspace } from './types';

type Size = [number, number];
type SavedSize = { size: Size; revision: number };
const clamp = (value: number, { min, max }: { min: number; max: number }) => Math.round(Math.min(max, Math.max(min, value)));
const currentSize = (): Size => [window.innerWidth, window.innerHeight];

export function paperPanelResizeEdges(dock: Dock, workspace?: Workspace): Size {
  // 按原生窗口的定位规则计算可移动边沿的锚点比例。
  const pos = workspace?.paperPanelPosition ?? workspace?.floatingIslandPosition;
  const fraction = (axis: 'x' | 'y') => {
    const value = (pos?.[axis] ?? 10000) / 10000;
    return workspace?.paperPanelPosition ? value : Number(value > 0.5);
  };
  const x = dock === 'float' ? fraction('x') : dock === 'top' ? 0.5 : Number(dock === 'right');
  const y = dock === 'float' ? fraction('y') : dock === 'top' ? 0 : 0.5;
  return [x > 0.5 ? -x : 1 - x, y > 0.5 ? -y : 1 - y];
}

type ResizeProps = {
  dock: Dock;
  workspace: Workspace;
  generation: number;
  preferred: Size;
  revision: number;
  onSave: (size: Size) => Promise<number>;
  onActivity: (active: boolean) => void;
  onError: (reason: unknown) => void;
};

export function PanelResizeEdges({ dock, workspace, generation, preferred, revision, onSave, onActivity, onError }: ResizeProps) {
  const [resizeX, resizeY] = paperPanelResizeEdges(dock, workspace);
  const start = useRef<Size>([0, 0]);
  const observed = useRef<SavedSize>({ size: preferred, revision });
  observed.current = { size: preferred, revision };
  const saved = useRef<SavedSize>();
  // 当前手势的保存可能先于 React 更新，同一期间的另一轴沿用最新已保存尺寸。
  const unrenderedSize = () => saved.current && saved.current.revision > observed.current.revision ? saved.current.size : undefined;
  const saveSize = async (size: Size) => { saved.current = { size, revision: await onSave(size) }; };
  const previewing = useRef(false);
  const mounted = useRef(true);
  const activity = useRef(onActivity);
  activity.current = onActivity;
  const [readout, setReadout] = useState<Size>();
  const [draggingEdge, setDraggingEdge] = useState<'x' | 'x-alt' | 'y' | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      activity.current(false);
      if (previewing.current) void previewPaperPanelSize(null, dock, generation).catch(() => {});
    };
  }, [dock, generation]);

  const applyDrag = async (
    dx: number,
    dy: number,
    commit: boolean,
    pointer: 'start' | 'move' | 'end' | 'cancel' | undefined,
    axis: 'x' | 'y',
    ratioX = resizeX,
  ) => {
    if (pointer === 'start') return;
    if (pointer === 'cancel') { previewing.current = false; return previewPaperPanelSize(null, dock, generation); }
    const [width, height] = unrenderedSize() ?? observed.current.size;
    const size: Size = [
      axis === 'x' && dx ? clamp(start.current[0] + dx / ratioX, islandPanelWidthRange) : width,
      axis === 'y' && dy ? clamp(start.current[1] + dy / resizeY, islandPanelHeightRange) : height,
    ];
    setReadout(size);
    if (!commit) { previewing.current = true; return previewPaperPanelSize(size, dock, generation); }
    try {
      await saveSize(size);
    } finally {
      // 即使返回起点、达到边界或写盘失败，也结束最后一次临时窗口预览。
      if (mounted.current) await previewPaperPanelSize(null, dock, generation);
      previewing.current = false;
    }
  };

  const makeEdgeState = (tag: 'x' | 'x-alt' | 'y') => (active: boolean) => {
    if (active) {
      start.current = currentSize();
      setDraggingEdge(tag);
      setReadout(start.current);
    } else {
      setDraggingEdge(null);
      setReadout(undefined);
    }
    onActivity(active);
  };

  const edgeXDrag = useIslandWindowDrag(true, (dx, dy, commit, pointer) => applyDrag(dx, dy, commit, pointer, 'x', resizeX), onError, makeEdgeState('x'));
  const edgeXAltDrag = useIslandWindowDrag(dock === 'top', (dx, dy, commit, pointer) => applyDrag(dx, dy, commit, pointer, 'x', -0.5), onError, makeEdgeState('x-alt'));
  const edgeYDrag = useIslandWindowDrag(true, (dx, dy, commit, pointer) => applyDrag(dx, dy, commit, pointer, 'y'), onError, makeEdgeState('y'));

  useEffect(() => {
    if (!draggingEdge) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const cancelled = edgeXDrag.cancel() || edgeXAltDrag.cancel() || edgeYDrag.cancel();
      if (cancelled) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [draggingEdge, edgeXDrag, edgeXAltDrag, edgeYDrag]);

  const edgeXSide = resizeX < 0 ? 'left' : 'right';
  const edgeYSide = resizeY < 0 ? 'top' : 'bottom';

  return <>
    <div className={`panel-resize-edge panel-resize-edge-${edgeXSide}`} aria-hidden="true"
      data-active={draggingEdge === 'x' || undefined}
      {...edgeXDrag.handle} />
    {dock === 'top' && <div className="panel-resize-edge panel-resize-edge-left" aria-hidden="true"
      data-active={draggingEdge === 'x-alt' || undefined}
      {...edgeXAltDrag.handle} />}
    <div className={`panel-resize-edge panel-resize-edge-${edgeYSide}`} aria-hidden="true"
      data-active={draggingEdge === 'y' || undefined}
      {...edgeYDrag.handle} />
    {readout && <output className="panel-resize-readout panel-resize-edge-readout">{readout[0]} × {readout[1]}</output>}
  </>;
}
