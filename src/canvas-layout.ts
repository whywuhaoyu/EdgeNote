import type { CanvasNode } from './types';

export type CanvasArrangeMode = 'grid' | 'category' | 'status';
type CanvasItem = { id: string; categoryId?: string | null };

export function arrangeCanvas(items: readonly CanvasItem[], nodes: Record<string, CanvasNode>,
  mode: CanvasArrangeMode, completed: ReadonlySet<string>, availableWidth: number, snapGrid: boolean) {
  const units = new Map<string, { ids: string[]; category: string; done: boolean }>();
  for (const item of items) {
    const group = nodes[item.id].groupId;
    const key = group ? 'group:' + group : 'item:' + item.id;
    if (!units.has(key)) units.set(key, { ids: [], category: item.categoryId ?? '', done: completed.has(item.id) });
    units.get(key)!.ids.push(item.id);
    units.get(key)!.done &&= completed.has(item.id);
  }
  for (const unit of units.values()) {
    const group = nodes[unit.ids[0]].groupId;
    if (group) {
      unit.ids = Object.keys(nodes).filter(id => nodes[id].groupId === group);
    }
  }
  const sorted = [...units.values()];
  if (mode === 'category') sorted.sort((a, b) => a.category.localeCompare(b.category));
  if (mode === 'status') sorted.sort((a, b) => Number(a.done) - Number(b.done));
  const result: Record<string, CanvasNode> = {};
  let x = 24, y = 24, rowHeight = 0, previousSection = '';
  for (const unit of sorted) {
    const members = unit.ids.map(id => nodes[id]);
    const left = Math.min(...members.map(node => node.x));
    const top = Math.min(...members.map(node => node.y));
    const grouped = Boolean(members[0].groupId);
    const insetX = grouped ? 14 : 0;
    const insetY = grouped ? 53 : 0;
    const width = Math.max(...members.map(node => node.x + node.width)) - left + insetX * 2;
    const height = Math.max(...members.map(node => node.y + node.height)) - top + insetY + (grouped ? 14 : 0);
    const section = mode === 'category' ? unit.category : mode === 'status' ? String(unit.done) : '';
    if (x > 24 && (x + width > Math.max(320, availableWidth) || section !== previousSection)) {
      x = 24;
      y += rowHeight + 56;
      rowHeight = 0;
    }
    const dx = (snapGrid ? Math.round((x + insetX) / 24) * 24 : x + insetX) - left;
    const dy = (snapGrid ? Math.round((y + insetY) / 24) * 24 : y + insetY) - top;
    for (const id of unit.ids) result[id] = { ...nodes[id], x: nodes[id].x + dx, y: nodes[id].y + dy };
    x += width + 48;
    rowHeight = Math.max(rowHeight, height);
    previousSection = section;
  }
  return result;
}

export function canvasLinkPath(source: CanvasNode, target: CanvasNode) {
  const a = { x: source.x + source.width / 2, y: source.y + source.height / 2 };
  const b = { x: target.x + target.width / 2, y: target.y + target.height / 2 };
  const horizontal = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
  if (horizontal) {
    const direction = b.x >= a.x ? 1 : -1;
    a.x += direction * source.width / 2;
    b.x -= direction * target.width / 2;
    const bend = Math.max(48, Math.abs(b.x - a.x) / 2) * direction;
    return { path: `M ${a.x} ${a.y} C ${a.x + bend} ${a.y}, ${b.x - bend} ${b.y}, ${b.x} ${b.y}`,
      x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }
  const direction = b.y >= a.y ? 1 : -1;
  a.y += direction * source.height / 2;
  b.y -= direction * target.height / 2;
  const bend = Math.max(48, Math.abs(b.y - a.y) / 2) * direction;
  return { path: `M ${a.x} ${a.y} C ${a.x} ${a.y + bend}, ${b.x} ${b.y - bend}, ${b.x} ${b.y}`,
    x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}
