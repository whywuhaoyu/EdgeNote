import type { Category } from './types';

export function validateCategoryName(name: string, limit: number, categories: readonly Category[], excludedId?: string): string {
  const cleaned = name.trim();
  if (!cleaned) return '';
  if ([...cleaned].length > limit) return `名称最多 ${limit} 字。`;
  if (cleaned === '归档') return '「归档」是系统分类。';
  const key = cleaned.toLowerCase();
  return categories.some(category => category.id !== excludedId && category.name.trim().toLowerCase() === key)
    ? '已有同名分类。' : '';
}
