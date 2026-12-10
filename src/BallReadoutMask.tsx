import { useLayoutEffect, useRef, type RefObject } from 'react';

// The overlay and readout share a surface but can use different SVG view boxes.
// Reserve the visible text lines, including a little space for antialiasing.
export default function BallReadoutMask({ svg, id, feather = false }: { svg: RefObject<SVGSVGElement>; id: string; feather?: boolean }) {
  const holes = useRef<SVGGElement>(null);
  useLayoutEffect(() => {
    const picture = svg.current ?? holes.current?.ownerSVGElement;
    const surface = picture?.closest('.island-ball-surface');
    const face = surface?.querySelector('.island-ball-face');
    const group = holes.current;
    if (!picture || !surface || !face || !group) return;
    let signature = '';
    let rafId = 0;
    let disposed = false;
    function update() {
      rafId = 0;
      if (disposed || !picture || !surface || !face || !group) return;
      if (surface.getAttribute('data-spirit') === 'true') {
        const box = picture.getBoundingClientRect();
        if (!box.width || !box.height) return;
        const matrix = picture.getScreenCTM();
        if (!matrix) return;
        const local = matrix.inverse();
        const spiritLayer = surface.querySelector<HTMLElement>('.ball-spirit-layer');
        const isCapsule = spiritLayer?.getAttribute('data-shape') === 'capsule';
        const hasReadout = spiritLayer?.hasAttribute('data-has-readout') ?? false;
        const surfaceRect = surface.getBoundingClientRect();
        const mapRect = (left: number, right: number, top: number, bottom: number) => {
          const corners = [
            new DOMPoint(left, top), new DOMPoint(right, top),
            new DOMPoint(left, bottom), new DOMPoint(right, bottom),
          ].map(point => point.matrixTransform(local));
          const x = Math.min(...corners.map(point => point.x));
          const y = Math.min(...corners.map(point => point.y));
          return { x, y, width: Math.max(...corners.map(point => point.x)) - x, height: Math.max(...corners.map(point => point.y)) - y };
        };
        // 按纸灵眼部与嘴部的安全包络生成柔和椭圆避让区，防止花瓣、波纹、墨团穿脸。
        const faceCx = isCapsule ? (hasReadout ? 0.29 : 0.5) : 0.5;
        const faceCy = isCapsule ? 0.47 : hasReadout ? 0.41 : 0.47;
        const faceRx = isCapsule ? 0.22 : 0.34;
        const faceRy = isCapsule ? 0.32 : 0.26;
        const faceBox = mapRect(
          surfaceRect.left + (faceCx - faceRx) * surfaceRect.width,
          surfaceRect.left + (faceCx + faceRx) * surfaceRect.width,
          surfaceRect.top + (faceCy - faceRy) * surfaceRect.height,
          surfaceRect.top + (faceCy + faceRy) * surfaceRect.height,
        );
        const readoutEl = spiritLayer?.querySelector<HTMLElement>('.ball-spirit-readout');
        const readoutRect = readoutEl?.getBoundingClientRect();
        const readoutBox = readoutRect && readoutRect.width > 0 && readoutRect.height > 0
          ? mapRect(readoutRect.left - 2, readoutRect.right + 2, readoutRect.top - 2, readoutRect.bottom + 2)
          : null;
        const spiritSig = `spirit:${faceBox.x.toFixed(1)},${faceBox.y.toFixed(1)},${faceBox.width.toFixed(1)},${faceBox.height.toFixed(1)}:${readoutBox ? `${readoutBox.x.toFixed(1)},${readoutBox.y.toFixed(1)},${readoutBox.width.toFixed(1)},${readoutBox.height.toFixed(1)}` : ''}`;
        if (spiritSig === signature) return;
        signature = spiritSig;
        const nodes: SVGElement[] = [];
        const ellipse = document.createElementNS('http://www.w3.org/2000/svg', 'ellipse');
        ellipse.setAttribute('cx', String(faceBox.x + faceBox.width / 2));
        ellipse.setAttribute('cy', String(faceBox.y + faceBox.height / 2));
        ellipse.setAttribute('rx', String(faceBox.width / 2));
        ellipse.setAttribute('ry', String(faceBox.height / 2));
        nodes.push(ellipse);
        if (readoutBox) {
          const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
          rect.setAttribute('x', String(readoutBox.x));
          rect.setAttribute('y', String(readoutBox.y));
          rect.setAttribute('width', String(readoutBox.width));
          rect.setAttribute('height', String(readoutBox.height));
          rect.setAttribute('rx', String(readoutBox.height / 2));
          nodes.push(rect);
        }
        group.replaceChildren(...nodes);
        return;
      }
      const box = picture.getBoundingClientRect();
      if (!box.width || !box.height) return;
      const matrix = picture.getScreenCTM();
      if (!matrix) return;
      const local = matrix.inverse();
      const radius = Math.hypot(local.a, local.b);
      const boxes: number[][] = [];
      const reserve = (left: number, right: number, top: number, bottom: number) => {
        if (right <= left || bottom <= top) return;
        // 球体可倾转，将带 1px 留白的屏幕矩形四角还原到 SVG 坐标。
        const corners = [
          new DOMPoint(left - 1, top - 1), new DOMPoint(right + 1, top - 1),
          new DOMPoint(left - 1, bottom + 1), new DOMPoint(right + 1, bottom + 1),
        ].map(point => point.matrixTransform(local));
        const x = Math.min(...corners.map(point => point.x));
        const y = Math.min(...corners.map(point => point.y));
        boxes.push([x, y, Math.max(...corners.map(point => point.x)) - x, Math.max(...corners.map(point => point.y)) - y]);
      };
      const icon = face.querySelector(':scope > .glyph')?.getBoundingClientRect();
      if (icon) reserve(icon.left, icon.right, icon.top, icon.bottom);
      const text = document.createTreeWalker(face, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let node = text.nextNode(); node; node = text.nextNode()) {
        if (!node.textContent?.trim() || !node.parentElement) continue;
        const clip = node.parentElement.getBoundingClientRect();
        let x1 = Math.max(clip.left, box.left), x2 = Math.min(clip.right, box.right);
        let y1 = Math.max(clip.top, box.top), y2 = Math.min(clip.bottom, box.bottom);
        for (let parent = node.parentElement.parentElement; parent && parent !== face; parent = parent.parentElement) {
          const style = getComputedStyle(parent);
          if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
          const bounds = parent.getBoundingClientRect();
          if (style.overflowX !== 'visible') { x1 = Math.max(x1, bounds.left); x2 = Math.min(x2, bounds.right); }
          if (style.overflowY !== 'visible') { y1 = Math.max(y1, bounds.top); y2 = Math.min(y2, bounds.bottom); }
        }
        const label = node.parentElement;
        const css = getComputedStyle(label);
        // WebView paints the ellipsis itself and omits it from DOM text ranges.
        // A clamped label reserves its actual on-screen box, including that glyph.
        if (parseInt(css.webkitLineClamp, 10) > 0 ||
            (css.textOverflow === 'ellipsis' && label.scrollWidth > label.clientWidth)) {
          reserve(x1, x2, y1, y2);
          continue;
        }
        range.selectNodeContents(node);
        for (const line of range.getClientRects()) {
          const left = Math.max(line.left, x1), right = Math.min(line.right, x2);
          const top = Math.max(line.top, y1), bottom = Math.min(line.bottom, y2);
          reserve(left, right, top, bottom);
        }
      }
      const next = JSON.stringify(boxes);
      if (next === signature) return;
      signature = next;
      group.replaceChildren(...boxes.map(([x, y, width, height]) => {
        const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        for (const [key, value] of Object.entries({ x, y, width, height, rx: radius })) rect.setAttribute(key, String(value));
        return rect;
      }));
    }
    const scheduleUpdate = () => {
      if (disposed || rafId) return;
      rafId = requestAnimationFrame(update);
    };
    update();
    const resize = new ResizeObserver(scheduleUpdate);
    resize.observe(face);
    resize.observe(picture);
    const changes = new MutationObserver(scheduleUpdate);
    changes.observe(face, { subtree: true, attributes: true, characterData: true, childList: true });
    changes.observe(surface, { attributes: true, attributeFilter: ['data-spirit', 'data-shape'] });
    changes.observe(surface, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-has-readout', 'data-shape'] });
    changes.observe(picture, { attributes: true, attributeFilter: ['viewBox'] });
    changes.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-font-en', 'data-font-zh'] });
    document.fonts.addEventListener('loadingdone', scheduleUpdate);
    return () => {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      resize.disconnect();
      changes.disconnect();
      document.fonts.removeEventListener('loadingdone', scheduleUpdate);
    };
  }, [svg]);
  return <mask id={id} maskUnits="userSpaceOnUse" x="-100" y="-100" width="400" height="400">
    <rect x="-100" y="-100" width="400" height="400" fill="white" />
    {feather && <defs><filter id={id + '-feather'} filterUnits="userSpaceOnUse" x="-12" y="-12" width="124" height="124">
      <feMorphology operator="dilate" radius="1.75" />
      <feGaussianBlur stdDeviation="2.3" />
    </filter></defs>}
    <g ref={holes} fill="black" filter={feather ? `url(#${id}-feather)` : undefined} />
  </mask>;
}
