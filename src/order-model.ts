export function moveInOrder(
  ids: readonly string[], id: string, targetId: string, after: boolean
): string[] | undefined {
  const from = ids.indexOf(id);
  const target = ids.indexOf(targetId);
  if (from < 0 || target < 0 || from === target) return;
  const to = target + Number(after) - Number(from < target);
  if (from === to) return;
  const result = [...ids];
  result.splice(from, 1);
  result.splice(to, 0, id);
  return result;
}

export function prioritizeOrder<T>(defaultRows: T[], ids: readonly string[], getId: (row: T) => string): T[] {
  if (!ids.length) return defaultRows;
  const rank = new Map(ids.map((id, index) => [id, index]));
  return [...defaultRows].sort((a, b) =>
    (rank.get(getId(a)) ?? rank.size) - (rank.get(getId(b)) ?? rank.size));
}

// 只替换当前可见事项的位置，分类筛选期间保留其他分类的位置。
export function fillOrderSlots(order: readonly string[], visibleOrder: readonly string[]): string[] {
  const visible = new Set(visibleOrder);
  let next = 0;
  return [...order.map(id => visible.has(id) ? visibleOrder[next++] : id), ...visibleOrder.slice(next)];
}
