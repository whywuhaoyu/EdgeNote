import type { BackgroundImage } from './types';
import './window-background.css';

const jpegPrefix = 'data:image/jpeg;base64,';
const maxInputBytes = 16 * 1024 * 1024;
const maxJpegBytes = 256 * 1024;
export const backgroundImageOpacity = { min: 0, max: 100, default: 30 } as const;

function supportedImage(bytes: Uint8Array): boolean {
  const matches = (offset: number, signature: number[]) => signature.every((byte, index) => bytes[offset + index] === byte);
  return matches(0, [0xff, 0xd8, 0xff]) || matches(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) ||
    (matches(0, [0x52, 0x49, 0x46, 0x46]) && matches(8, [0x57, 0x45, 0x42, 0x50]));
}

function jpegFits(dataUrl: string): boolean {
  if (!dataUrl.startsWith(jpegPrefix)) return false;
  const padding = dataUrl.endsWith('==') ? 2 : dataUrl.endsWith('=') ? 1 : 0;
  return (dataUrl.length - jpegPrefix.length) * 3 / 4 - padding <= maxJpegBytes;
}

export async function prepareBackgroundImage(file: File): Promise<string> {
  if (file.size > maxInputBytes) throw new Error('请选择 16 MB 以内的图片。');
  if (!supportedImage(new Uint8Array(await file.slice(0, 12).arrayBuffer()))) {
    throw new Error('请选择有效的 JPG、PNG 或 WebP 图片。');
  }

  let image: ImageBitmap;
  try {
    image = await createImageBitmap(file);
  } catch {
    throw new Error('无法读取这张图片，请换一张试试。');
  }
  try {
    if (!image.width || !image.height || image.width * image.height > 64_000_000) {
      throw new Error('图片尺寸过大，请缩小后再选择。');
    }
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('无法处理这张图片，请稍后重试。');

    for (const longestSide of [1920, 1440, 1080, 768, 512]) {
      const scale = Math.min(1, longestSide / Math.max(image.width, image.height));
      const width = Math.max(1, Math.round(image.width * scale));
      const height = Math.max(1, Math.round(image.height * scale));
      canvas.width = width;
      canvas.height = height;
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, width, height);
      context.drawImage(image, 0, 0, width, height);
      for (const quality of [.84, .68, .5]) {
        const jpeg = canvas.toDataURL('image/jpeg', quality);
        if (jpegFits(jpeg)) return jpeg;
      }
    }
    throw new Error('这张图片无法压缩到保存上限，请换一张。');
  } finally {
    image.close();
  }
}

export function WindowBackground({ image }: { image?: BackgroundImage }) {
  if (!image || image.opacity === 0) return null;
  return <span className="window-wallpaper" data-testid="window-wallpaper" aria-hidden="true" style={{ opacity: image.opacity / 100 }}>
    <img src={image.dataUrl} alt="" draggable={false} />
  </span>;
}
