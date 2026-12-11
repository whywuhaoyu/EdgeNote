import { useEffect, useState } from 'react';
import * as api from './api';
import { ImageLightbox, type LightboxImageItem } from './ImageLightbox';
import type { MarkdownImageRef } from './markdown-preview';

function EntryThumb({ image, onPreview }: {
  image: MarkdownImageRef;
  onPreview: (item: LightboxImageItem) => void;
}) {
  const [resolved, setResolved] = useState<string | null>(() => {
    if (image.src.startsWith('data:image/')) return image.src;
    return api.peekMarkdownImage(image.src) ?? null;
  });
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (image.src.startsWith('data:image/')) {
      setResolved(image.src);
      setFailed(false);
      return;
    }
    const hit = api.peekMarkdownImage(image.src);
    if (hit) {
      setResolved(hit);
      setFailed(false);
      return;
    }
    let alive = true;
    setFailed(false);
    void api.readMarkdownImage(image.src).then(url => {
      if (alive) setResolved(url);
    }).catch(() => {
      if (alive) setFailed(true);
    });
    return () => { alive = false; };
  }, [image.src]);

  const label = image.alt || '纸笺图片';
  if (failed) {
    return <span className="entry-image-thumb is-fallback" title="图片附件不可用">图片缺失</span>;
  }
  if (!resolved) {
    return <span className="entry-image-thumb is-loading" aria-hidden="true" />;
  }
  return <button
    type="button"
    className="entry-image-thumb"
    title={`点击查看大图：${label}`}
    aria-label={`查看大图：${label}`}
    onPointerDown={e => e.stopPropagation()}
    onClick={e => {
      e.stopPropagation();
      onPreview({ src: resolved, alt: label });
    }}
  >
    <img src={resolved} alt={label} loading="lazy" onError={() => setFailed(true)} />
  </button>;
}

export function EntryImageStrip({ images, totalCount }: {
  images: readonly MarkdownImageRef[];
  totalCount: number;
}) {
  const [lightbox, setLightbox] = useState<LightboxImageItem | null>(null);
  if (!images.length) return null;
  const shown = images.slice(0, 3);
  const rest = Math.max(0, totalCount - shown.length);
  return <>
    <div className="entry-image-strip" role="group" aria-label={`包含 ${totalCount} 张图片`}>
      {shown.map(img => <EntryThumb key={img.src} image={img} onPreview={setLightbox} />)}
      {rest > 0 && <span className="entry-image-more" aria-label={`另有 ${rest} 张图片`}>+{rest}</span>}
    </div>
    <ImageLightbox image={lightbox} onClose={() => setLightbox(null)} />
  </>;
}
