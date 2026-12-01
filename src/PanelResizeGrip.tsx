import { useEffect, useRef, useState } from 'react';
import { previewPaperPanelSize } from './api';
import { Icon } from './icons';
import { useIslandWindowDrag } from './island-window-drag';
import { islandPanelHeightRange, islandPanelWidthRange } from './types';
import type { Dock, Workspace } from './types';

type Size = [number, number];
const clamp = (value: number, { min, max }: { min: number; max: number }) => Math.round(Math.min(max, Math.max(min, value)));
const currentSize = (): Size => [window.innerWidth, window.innerHeight];

function paperPanelResizeAnchor(dock: Dock, workspace: Workspace): Size {
  // 按原生窗口的定位规则计算可移动边沿，和把手在顶栏的位置无关。
  const pos = workspace.paperPanelPosition ?? workspace.floatingIslandPosition;
  const fraction = (axis: 'x' | 'y') => {
    const value = (pos?.[axis] ?? 10000) / 10000;
    return workspace.paperPanelPosition ? value : Number(value > 0.5);
  };
  return [dock === 'float' ? fraction('x') : dock === 'top' ? 0.5 : Number(dock === 'right'),
    dock === 'float' ? fraction('y') : dock === 'top' ? 0 : 0.5];
}

export default function PanelResizeGrip({ dock, workspace, generation, preferred, onSave, onActivity, onError }: {
  dock: Dock; workspace: Workspace; generation: number; preferred: Size; onSave: (size: Size) => Promise<void>;
  onActivity: (active: boolean) => void; onError: (reason: unknown) => void;
}) {
  const [anchorX, anchorY] = paperPanelResizeAnchor(dock, workspace);
  const left = anchorX > 0.5;
  const top = anchorY > 0.5;
  const start = useRef<Size>([0, 0]);
  const keys = useRef(Promise.resolve());
  const keyCount = useRef(0);
  const keySize = useRef<Size>();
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
    const size: Size = [dx ? clamp(start.current[0] + dx / (left ? -anchorX : 1 - anchorX), islandPanelWidthRange) : preferred[0],
      dy ? clamp(start.current[1] + dy / (top ? -anchorY : 1 - anchorY), islandPanelHeightRange) : preferred[1]];
    setReadout(size);
    if (!commit) { previewing.current = true; return previewPaperPanelSize(size, dock, generation); }
    try {
      await onSave(size);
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
          const queuedSize = keySize.current;
          const [w, h] = queuedSize ?? currentSize();
          const size: Size = [x ? clamp(w + x * 8, islandPanelWidthRange) : (queuedSize ?? preferred)[0],
            y ? clamp(h + y * 8, islandPanelHeightRange) : (queuedSize ?? preferred)[1]];
          setReadout(size);
          await onSave(size);
          keySize.current = size;
        }).catch(onError).finally(() => {
          keyCount.current--;
          if (keyCount.current === 0 && mounted.current) { keySize.current = undefined; setReadout(undefined); onActivity(false); }
        });
      }}><Icon name="resize" size={14} /></button>
    {readout && <output className="panel-resize-readout">{readout[0]} × {readout[1]}</output>}
  </div>;
}
