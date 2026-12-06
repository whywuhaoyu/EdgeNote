import { useEffect, useRef, useState } from 'react';
import { previewPaperPanelSize } from './api';
import { useIslandWindowDrag } from './island-window-drag';
import { islandPanelHeightRange, islandPanelWidthRange } from './types';
import type { Dock, Workspace } from './types';

type Size = [number, number];
type SavedSize = { size: Size; revision: number };
export type PanelResizeCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
const clamp = (value: number, { min, max }: { min: number; max: number }) => Math.round(Math.min(max, Math.max(min, value)));
const currentSize = (): Size => [window.innerWidth, window.innerHeight];

export function paperPanelResizeGeometry(dock: Dock, workspace?: Workspace): {
  dirX: 1 | -1;
  dirY: 1 | -1;
  corner: PanelResizeCorner;
  diagonal: 'nwse' | 'nesw';
} {
  const pos = workspace?.paperPanelPosition ?? workspace?.floatingIslandPosition;
  const fx = (pos?.x ?? 10000) / 10000;
  const fy = (pos?.y ?? 10000) / 10000;
  const dirX: 1 | -1 = dock === 'right' ? -1 : dock === 'left' || dock === 'top' ? 1 : fx > 0.5 ? -1 : 1;
  const dirY: 1 | -1 = dock === 'float' && fy > 0.5 ? -1 : 1;
  const corner: PanelResizeCorner =
    dirY < 0
      ? (dirX < 0 ? 'top-left' : 'top-right')
      : (dirX < 0 ? 'bottom-left' : 'bottom-right');
  const diagonal: 'nwse' | 'nesw' = (dirX < 0) !== (dirY < 0) ? 'nesw' : 'nwse';
  return { dirX, dirY, corner, diagonal };
}

export function PaperPanelResizeIcon({ dock, workspace, size = 15 }: { dock: Dock; workspace?: Workspace; size?: number }) {
  const { diagonal } = paperPanelResizeGeometry(dock, workspace);
  return <svg className="glyph" width={size} height={size} viewBox="0 0 16 16" fill="none"
    stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <g transform={diagonal === 'nesw' ? 'rotate(90 8 8)' : undefined}>
      <path d="M3.25 7V3.25H7" />
      <path d="M12.75 9v3.75H9" />
      <path d="M3.6 3.6 6.75 6.75M9.25 9.25 12.4 12.4" />
    </g>
  </svg>;
}

export default function PanelResizeGrip({ dock, workspace, generation, preferred, revision, onSave, onActivity, onError }: {
  dock: Dock; workspace: Workspace; generation: number; preferred: Size; revision: number; onSave: (size: Size) => Promise<number>;
  onActivity: (active: boolean) => void; onError: (reason: unknown) => void;
}) {
  const { dirX, dirY, corner, diagonal } = paperPanelResizeGeometry(dock, workspace);
  const start = useRef<Size>([0, 0]);
  const keys = useRef(Promise.resolve());
  const keyCount = useRef(0);
  const observed = useRef<SavedSize>({ size: preferred, revision });
  observed.current = { size: preferred, revision };
  const saved = useRef<SavedSize>();
  const unrenderedSize = () => saved.current && saved.current.revision > observed.current.revision ? saved.current.size : undefined;
  const saveSize = async (size: Size) => { saved.current = { size, revision: await onSave(size) }; };
  const previewing = useRef(false);
  const mounted = useRef(true);
  const activity = useRef(onActivity);
  activity.current = onActivity;
  const [readout, setReadout] = useState<Size>();
  const [draggingAxis, setDraggingAxis] = useState<'both' | 'x' | 'x-alt' | 'y' | null>(null);
  const [showHint, setShowHint] = useState(false);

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
    axis: 'both' | 'x' | 'y',
    signX: 1 | -1 = dirX,
  ) => {
    if (pointer === 'start') return;
    if (pointer === 'cancel') { previewing.current = false; return previewPaperPanelSize(null, dock, generation); }
    const [width, height] = unrenderedSize() ?? observed.current.size;
    // 顶部居中停靠时左右对称扩张（横向位移 ×2 以保持鼠标紧贴拖拽边），其余模式 1:1 像素跟手。
    const horizontalScale = dock === 'top' && axis === 'x' ? 2 : 1;
    const stepX = axis === 'y' ? 0 : dx * signX * horizontalScale;
    const stepY = axis === 'x' ? 0 : dy * dirY;
    const size: Size = [
      stepX ? clamp(start.current[0] + stepX, islandPanelWidthRange) : width,
      stepY ? clamp(start.current[1] + stepY, islandPanelHeightRange) : height,
    ];
    setReadout(size);
    if (!commit) { previewing.current = true; return previewPaperPanelSize(size, dock, generation); }
    try {
      await saveSize(size);
    } finally {
      if (mounted.current) await previewPaperPanelSize(null, dock, generation);
      previewing.current = false;
    }
  };

  const makeDragState = (tag: 'both' | 'x' | 'x-alt' | 'y') => (active: boolean) => {
    if (active) {
      start.current = currentSize();
      setShowHint(false);
      setDraggingAxis(tag);
      setReadout(start.current);
    } else {
      setDraggingAxis(null);
      setReadout(undefined);
    }
    onActivity(active);
  };

  const cornerDrag = useIslandWindowDrag(true, (dx, dy, commit, pointer) => applyDrag(dx, dy, commit, pointer, 'both'), onError, makeDragState('both'));
  const edgeXDrag = useIslandWindowDrag(true, (dx, dy, commit, pointer) => applyDrag(dx, dy, commit, pointer, 'x', dirX), onError, makeDragState('x'));
  const edgeXAltDrag = useIslandWindowDrag(dock === 'top', (dx, dy, commit, pointer) => applyDrag(dx, dy, commit, pointer, 'x', -1), onError, makeDragState('x-alt'));
  const edgeYDrag = useIslandWindowDrag(true, (dx, dy, commit, pointer) => applyDrag(dx, dy, commit, pointer, 'y'), onError, makeDragState('y'));

  const edgeXSide = dirX < 0 ? 'left' : 'right';
  const edgeYSide = dirY < 0 ? 'top' : 'bottom';

  return <>
    <div className={`panel-resize-edge panel-resize-edge-${edgeXSide}`} aria-hidden="true"
      data-active={draggingAxis === 'x' || draggingAxis === 'both' || undefined}
      {...edgeXDrag.handle}
      onPointerDown={event => { if (!keyCount.current) edgeXDrag.handle.onPointerDown(event); }} />
    {dock === 'top' && <div className="panel-resize-edge panel-resize-edge-left" aria-hidden="true"
      data-active={draggingAxis === 'x-alt' || undefined}
      {...edgeXAltDrag.handle}
      onPointerDown={event => { if (!keyCount.current) edgeXAltDrag.handle.onPointerDown(event); }} />}
    <div className={`panel-resize-edge panel-resize-edge-${edgeYSide}`} aria-hidden="true"
      data-active={draggingAxis === 'y' || draggingAxis === 'both' || undefined}
      {...edgeYDrag.handle}
      onPointerDown={event => { if (!keyCount.current) edgeYDrag.handle.onPointerDown(event); }} />
    <div className="panel-resize-rail" data-corner={corner} data-dragging={Boolean(draggingAxis) || undefined}>
      <button type="button" className="panel-resize-grip" aria-label="调整纸笺面板大小"
        title="按住拖动调整面板大小（方向键可微调，Esc 取消）"
        aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown"
        data-corner={corner} data-diagonal={diagonal} data-dragging={draggingAxis === 'both' || undefined}
        {...cornerDrag.handle}
        onPointerEnter={() => { if (!draggingAxis && !keyCount.current) setShowHint(true); }}
        onPointerLeave={() => setShowHint(false)}
        onFocus={() => { if (!draggingAxis && !keyCount.current) setShowHint(true); }}
        onBlur={() => setShowHint(false)}
        onPointerDown={event => {
          setShowHint(false);
          if (!keyCount.current) cornerDrag.handle.onPointerDown(event);
        }}
        onKeyDown={event => {
          if (event.key === 'Escape' && cornerDrag.cancel()) { event.stopPropagation(); event.preventDefault(); return; }
          if (event.key === 'Escape' && showHint) { setShowHint(false); return; }
          const x = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
          const y = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp');
          if ((!x && !y) || cornerDrag.isActive()) return;
          event.preventDefault();
          event.stopPropagation();
          setShowHint(false);
          keyCount.current++;
          onActivity(true);
          keys.current = keys.current.then(async () => {
            if (!mounted.current) return;
            const queuedSize = unrenderedSize();
            const [w, h] = queuedSize ?? currentSize();
            const [width, height] = queuedSize ?? observed.current.size;
            const size: Size = [
              x ? clamp(w + x * dirX * 8, islandPanelWidthRange) : width,
              y ? clamp(h + y * dirY * 8, islandPanelHeightRange) : height,
            ];
            setReadout(size);
            await saveSize(size);
          }).catch(onError).finally(() => {
            keyCount.current--;
            if (keyCount.current === 0 && mounted.current) { setReadout(undefined); onActivity(false); }
          });
        }}><PaperPanelResizeIcon dock={dock} workspace={workspace} size={15} /></button>
      {readout ? <output className="panel-resize-readout" data-corner={corner}>{readout[0]} × {readout[1]}</output>
        : showHint && <span className="panel-resize-hint" data-corner={corner} role="tooltip">拖拽调整大小 · {preferred[0]}×{preferred[1]}</span>}
    </div>
  </>;
}
