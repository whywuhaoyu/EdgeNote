import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './image-lightbox.css';

export interface LightboxImageItem {
  src: string;
  alt?: string;
}

const MIN_SCALE = 0.5;
const MAX_SCALE = 5;

/**
 * 全局 Top-Layer 高清图片查看灯箱：
 * - 通过原生 `<dialog>.showModal()` + Portal 挂到 `document.body`，免疫画布 `transform` 裁切及外层 `<dialog>` 遮挡；
 * - 独立拦截 `Escape` 键，关闭灯箱绝不穿透关闭外层编辑/阅读弹窗；
 * - 支持滚轮缩放、+ / - / 适应窗口 / 1:1 原图、放大后鼠标拖拽平移。
 */
export function ImageLightbox({ image, onClose }: {
  image: LightboxImageItem | null;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  useEffect(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
    setNaturalSize(null);
  }, [image?.src]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (image && !dialog.open) {
      dialog.showModal();
    } else if (!image && dialog.open) {
      dialog.close();
    }
    return () => {
      if (dialog.open) dialog.close();
    };
  }, [image]);

  useEffect(() => {
    if (!image) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        setScale(s => Math.min(MAX_SCALE, +(s + 0.25).toFixed(2)));
      } else if (event.key === '-') {
        event.preventDefault();
        setScale(s => {
          const next = Math.max(MIN_SCALE, +(s - 0.25).toFixed(2));
          if (next <= 1) setOffset({ x: 0, y: 0 });
          return next;
        });
      } else if (event.key === '0') {
        event.preventDefault();
        setScale(1);
        setOffset({ x: 0, y: 0 });
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [image, onClose]);

  if (!image) return null;

  const zoomBy = (delta: number) => {
    setScale(prev => {
      const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, +(prev + delta).toFixed(2)));
      if (next <= 1) setOffset({ x: 0, y: 0 });
      return next;
    });
  };

  const resetFit = () => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  };

  const zoomActual = () => {
    setScale(prev => (prev > 1.05 ? 1 : 2));
    setOffset({ x: 0, y: 0 });
  };

  const label = image.alt?.trim() || '纸笺图片';

  return createPortal(
    <dialog
      ref={dialogRef}
      className="edgenote-lightbox-dialog"
      aria-label={`查看大图：${label}`}
      onCancel={event => {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
      onClick={event => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="edgenote-lightbox-bar" onClick={e => e.stopPropagation()}>
        <span className="edgenote-lightbox-title" title={label}>
          {label}
          {naturalSize && <small>{naturalSize.w} × {naturalSize.h}</small>}
        </span>
        <div className="edgenote-lightbox-tools">
          <button type="button" onClick={() => zoomBy(-0.25)} aria-label="缩小" title="缩小 (-)">−</button>
          <span className="edgenote-lightbox-scale">{Math.round(scale * 100)}%</span>
          <button type="button" onClick={() => zoomBy(0.25)} aria-label="放大" title="放大 (+)">+</button>
          <button type="button" onClick={zoomActual} title="切换放大/适应">
            {scale > 1.05 ? '适应' : '200%'}
          </button>
          <button type="button" onClick={resetFit} title="重置视图 (0)">重置</button>
          <button type="button" className="edgenote-lightbox-close" onClick={onClose} aria-label="关闭大图" title="关闭 (Esc)">×</button>
        </div>
      </div>
      <div
        className="edgenote-lightbox-stage"
        data-draggable={scale > 1 || undefined}
        onClick={event => {
          if (event.target === event.currentTarget) onClose();
        }}
        onWheel={event => {
          event.preventDefault();
          zoomBy(event.deltaY < 0 ? 0.2 : -0.2);
        }}
        onPointerDown={event => {
          if (scale <= 1 || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          dragRef.current = { startX: event.clientX, startY: event.clientY, origX: offset.x, origY: offset.y };
        }}
        onPointerMove={event => {
          if (!dragRef.current) return;
          setOffset({
            x: dragRef.current.origX + (event.clientX - dragRef.current.startX),
            y: dragRef.current.origY + (event.clientY - dragRef.current.startY),
          });
        }}
        onPointerUp={event => {
          if (!dragRef.current) return;
          dragRef.current = null;
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
        }}
      >
        <img
          src={image.src}
          alt={label}
          draggable={false}
          onLoad={event => {
            const el = event.currentTarget;
            if (el.naturalWidth && el.naturalHeight) {
              setNaturalSize({ w: el.naturalWidth, h: el.naturalHeight });
            }
          }}
          onDoubleClick={zoomActual}
          style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }}
        />
      </div>
    </dialog>,
    document.body,
  );
}
