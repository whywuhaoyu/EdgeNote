import { useEffect, useRef, useState } from 'react';
import { previewPaperPanelSize } from './api';
import { useIslandWindowDrag } from './island-window-drag';
import { islandPanelHeightRange, islandPanelWidthRange } from './types';
import type { Dock, Workspace } from './types';

type Size = [number, number];
type SavedSize = { size: Size; revision: number };
const clamp = (value: number, { min, max }: { min: number; max: number }) => Math.round(Math.min(max, Math.max(min, value)));
const currentSize = (): Size => [window.innerWidth, window.innerHeight];

function paperPanelResizeEdges(dock: Dock, workspace?: Workspace): Size {
  // 按原生窗口的定位规则计算可移动边沿，和把手在顶栏的位置无关。
  const pos = workspace?.paperPanelPosition ?? workspace?.floatingIslandPosition;
  const fraction = (axis: 'x' | 'y') => {
    const value = (pos?.[axis] ?? 10000) / 10000;
    return workspace?.paperPanelPosition ? value : Number(value > 0.5);
  };
  const x = dock === 'float' ? fraction('x') : dock === 'top' ? 0.5 : Number(dock === 'right');
  const y = dock === 'float' ? fraction('y') : dock === 'top' ? 0 : 0.5;
  return [x > 0.5 ? -x : 1 - x, y > 0.5 ? -y : 1 - y];
}

export function PaperPanelResizeIcon({ dock, workspace, size = 14 }: { dock: Dock; workspace?: Workspace; size?: number }) {
  const [x, y] = paperPanelResizeEdges(dock, workspace);
  const opposite = (x < 0) !== (y < 0);
  return <svg className="glyph" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 10V5h5m9 9v5h-5M5 5l14 14" transform={opposite ? 'rotate(90 12 12)' : undefined} />
  </svg>;
}

export default function PanelResizeGrip({ dock, workspace, generation, preferred, revision, onSave, onActivity, onError }: {
  dock: Dock; workspace: Workspace; generation: number; preferred: Size; revision: number; onSave: (size: Size) => Promise<number>;
  onActivity: (active: boolean) => void; onError: (reason: unknown) => void;
}) {
  const [resizeX, resizeY] = paperPanelResizeEdges(dock, workspace);
  const start = useRef<Size>([0, 0]);
  const keys = useRef(Promise.resolve());
  const keyCount = useRef(0);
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
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      activity.current(false);
      if (previewing.current) void previewPaperPanelSize(null, dock, generation).catch(() => {});
    };
  }, [dock, generation]);

  const drag = useIslandWindowDrag(true, async (dx, dy, commit, pointer) => {
    if (pointer === 'start') return;
    if (pointer === 'cancel') { previewing.current = false; return previewPaperPanelSize(null, dock, generation); }
    const [width, height] = unrenderedSize() ?? observed.current.size;
    const size: Size = [dx ? clamp(start.current[0] + dx / resizeX, islandPanelWidthRange) : width,
      dy ? clamp(start.current[1] + dy / resizeY, islandPanelHeightRange) : height];
    setReadout(size);
    if (!commit) { previewing.current = true; return previewPaperPanelSize(size, dock, generation); }
    try {
      await saveSize(size);
    } finally {
      // 即使返回起点、达到边界或写盘失败，也结束最后一次临时窗口预览。
      if (mounted.current) await previewPaperPanelSize(null, dock, generation);
      previewing.current = false;
    }
  }, onError, active => {
    if (active) start.current = currentSize(); else setReadout(undefined);
    onActivity(active);
  });

  return <div className="panel-resize-rail">
    <button type="button" className="panel-resize-grip" aria-label="调整纸笺面板大小" aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown"
      data-diagonal={(resizeX < 0) !== (resizeY < 0) ? 'nesw' : 'nwse'}
      {...drag.handle}
      onPointerDown={event => { if (!keyCount.current) drag.handle.onPointerDown(event); }}
      onKeyDown={event => {
        if (event.key === 'Escape' && drag.cancel()) { event.stopPropagation(); event.preventDefault(); return; }
        const x = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
        const y = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp');
        if ((!x && !y) || drag.isActive()) return;
        event.preventDefault();
        event.stopPropagation();
        keyCount.current++;
        onActivity(true);
        keys.current = keys.current.then(async () => {
          if (!mounted.current) return;
          const queuedSize = unrenderedSize();
          const [w, h] = queuedSize ?? currentSize();
          const [width, height] = queuedSize ?? observed.current.size;
          const size: Size = [x ? clamp(w + x * Math.sign(resizeX) * 8, islandPanelWidthRange) : width,
            y ? clamp(h + y * Math.sign(resizeY) * 8, islandPanelHeightRange) : height];
          setReadout(size);
          await saveSize(size);
        }).catch(onError).finally(() => {
          keyCount.current--;
          if (keyCount.current === 0 && mounted.current) { setReadout(undefined); onActivity(false); }
        });
      }}><PaperPanelResizeIcon dock={dock} workspace={workspace} /></button>
    {readout && <output className="panel-resize-readout">{readout[0]} × {readout[1]}</output>}
  </div>;
}
