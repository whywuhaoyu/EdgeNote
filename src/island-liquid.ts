export type LiquidEdgeDock = 'top' | 'left' | 'right';

export interface LiquidEdgeMetrics {
  width: number;
  height: number;
  fillet: number;
  radius: number;
}

const KAPPA = 0.55228475;

function fmt(value: number): string {
  return Number(value.toFixed(5)).toString();
}

export function liquidEdgeMetrics(
  dock: LiquidEdgeDock,
  edgeStrip: boolean,
  islandWidth: number,
  islandSideLength: number,
): LiquidEdgeMetrics {
  if (dock === 'top') {
    if (edgeStrip) {
      return { width: Math.min(islandWidth, 240) + 6, height: 6, fillet: 3, radius: 3 };
    }
    return { width: islandWidth + 24, height: 42, fillet: 12, radius: 20 };
  }
  if (edgeStrip) {
    return { width: 6, height: islandSideLength + 6, fillet: 3, radius: 3 };
  }
  return { width: 38, height: islandSideLength + 24, fillet: 12, radius: 10 };
}

function clampLiquidRadii(dock: LiquidEdgeDock, width: number, height: number, fillet: number, radius: number) {
  const w = Math.max(2, width);
  const h = Math.max(2, height);
  if (dock === 'top') {
    const r = Math.min(radius, h / 2, w / 4);
    const f = Math.min(fillet, Math.max(0.5, h - r), Math.max(0.5, (w - 2 * r) / 2));
    return { w, h, f, r };
  }
  const r = Math.min(radius, w / 2, h / 4);
  const f = Math.min(fillet, Math.max(0.5, w - r), Math.max(0.5, (h - 2 * r) / 2));
  return { w, h, f, r };
}

/**
 * 生成与 Win32 GDI PathToRegion 一致的贴边液态内凹耳翼轮廓路径。
 * normalized=true 时输出 [0..1] 归一化坐标，供 SVG clipPathUnits="objectBoundingBox" 使用。
 */
export function buildLiquidEdgePath(
  dock: LiquidEdgeDock,
  width: number,
  height: number,
  fillet: number,
  radius: number,
  options: { normalized?: boolean; openFlushEdge?: boolean } = {},
): string {
  const { w, h, f, r } = clampLiquidRadii(dock, width, height, fillet, radius);
  const sx = options.normalized ? 1 / w : 1;
  const sy = options.normalized ? 1 / h : 1;
  const px = (x: number) => fmt(x * sx);
  const py = (y: number) => fmt(y * sy);
  const fk = f * KAPPA;
  const rk = r * KAPPA;
  const openFlush = Boolean(options.openFlushEdge);

  if (dock === 'top') {
    if (openFlush) {
      return [
        `M ${px(w)} ${py(0)}`,
        `C ${px(w - fk)} ${py(0)} ${px(w - f)} ${py(f - fk)} ${px(w - f)} ${py(f)}`,
        `L ${px(w - f)} ${py(h - r)}`,
        `C ${px(w - f)} ${py(h - r + rk)} ${px(w - f - r + rk)} ${py(h)} ${px(w - f - r)} ${py(h)}`,
        `L ${px(f + r)} ${py(h)}`,
        `C ${px(f + r - rk)} ${py(h)} ${px(f)} ${py(h - r + rk)} ${px(f)} ${py(h - r)}`,
        `L ${px(f)} ${py(f)}`,
        `C ${px(f)} ${py(f - fk)} ${px(fk)} ${py(0)} ${px(0)} ${py(0)}`,
      ].join(' ');
    }
    return [
      `M ${px(0)} ${py(0)}`,
      `L ${px(w)} ${py(0)}`,
      `C ${px(w - fk)} ${py(0)} ${px(w - f)} ${py(f - fk)} ${px(w - f)} ${py(f)}`,
      `L ${px(w - f)} ${py(h - r)}`,
      `C ${px(w - f)} ${py(h - r + rk)} ${px(w - f - r + rk)} ${py(h)} ${px(w - f - r)} ${py(h)}`,
      `L ${px(f + r)} ${py(h)}`,
      `C ${px(f + r - rk)} ${py(h)} ${px(f)} ${py(h - r + rk)} ${px(f)} ${py(h - r)}`,
      `L ${px(f)} ${py(f)}`,
      `C ${px(f)} ${py(f - fk)} ${px(fk)} ${py(0)} ${px(0)} ${py(0)}`,
      'Z',
    ].join(' ');
  }

  if (dock === 'left') {
    const body = [
      `M ${px(0)} ${py(0)}`,
      `C ${px(0)} ${py(fk)} ${px(f - fk)} ${py(f)} ${px(f)} ${py(f)}`,
      `L ${px(w - r)} ${py(f)}`,
      `C ${px(w - r + rk)} ${py(f)} ${px(w)} ${py(f + r - rk)} ${px(w)} ${py(f + r)}`,
      `L ${px(w)} ${py(h - f - r)}`,
      `C ${px(w)} ${py(h - f - r + rk)} ${px(w - r + rk)} ${py(h - f)} ${px(w - r)} ${py(h - f)}`,
      `L ${px(f)} ${py(h - f)}`,
      `C ${px(f - fk)} ${py(h - f)} ${px(0)} ${py(h - fk)} ${px(0)} ${py(h)}`,
    ];
    if (!openFlush) body.push(`L ${px(0)} ${py(0)}`, 'Z');
    return body.join(' ');
  }

  // right: mirror of left along x = w
  const body = [
    `M ${px(w)} ${py(0)}`,
    `C ${px(w)} ${py(fk)} ${px(w - f + fk)} ${py(f)} ${px(w - f)} ${py(f)}`,
    `L ${px(r)} ${py(f)}`,
    `C ${px(r - rk)} ${py(f)} ${px(0)} ${py(f + r - rk)} ${px(0)} ${py(f + r)}`,
    `L ${px(0)} ${py(h - f - r)}`,
    `C ${px(0)} ${py(h - f - r + rk)} ${px(r - rk)} ${py(h - f)} ${px(r)} ${py(h - f)}`,
    `L ${px(w - f)} ${py(h - f)}`,
    `C ${px(w - f + fk)} ${py(h - f)} ${px(w)} ${py(h - fk)} ${px(w)} ${py(h)}`,
  ];
  if (!openFlush) body.push(`L ${px(w)} ${py(0)}`, 'Z');
  return body.join(' ');
}
