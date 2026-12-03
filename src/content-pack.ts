import { importedBallSurface, validateBallDesign, type BallDesign } from './ball-design';
import { validTextStyles } from './text-styles';
import { priorityLevels, templateNameLimit, templateTextLimit, type EntryTemplate } from './types';
import catalog from './sales-pack/catalog.json';

type Template = Omit<EntryTemplate, 'revision'>;
export type ContentItem = { id: string; kind: 'ball'; design: BallDesign; convertedMotion?: true } |
  { id: string; kind: 'template'; template: Template; example?: string };

const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
const nonblank = (value: unknown): value is string => typeof value === 'string' && Boolean(value.trim());
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const launchPacks = new Set(['launch-desktop', 'launch-office', 'launch-efficiency']);

async function installedId(packId: string, id: string, kind: unknown): Promise<string> {
  // 首发单包与合包发放的是同一批条目，沿用样例已用的标识。
  if (launchPacks.has(packId) && catalog.items.some(item => item.id === id && item.kind === kind)) return id;
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(packId + '\0' + id));
  const hex = Array.from(new Uint8Array(bytes).subarray(0, 20), value => value.toString(16).padStart(2, '0')).join('');
  return 'pack-' + hex;
}

function validTemplate(value: unknown, id: string): value is Template {
  if (!record(value) || value.id !== id || !nonblank(value.name) || [...value.name].length > templateNameLimit ||
      (value.kind !== 'note' && value.kind !== 'task') || !nonblank(value.text) || value.text.length > templateTextLimit ||
      typeof value.favorite !== 'boolean' || (value.categoryId !== null && !nonblank(value.categoryId)) ||
      (value.bodyFormat !== undefined && value.bodyFormat !== 'markdown') ||
      !priorityLevels.some(level => level === value.priorityLevel) || !validTextStyles(value.text, value.textStyles) ||
      !Array.isArray(value.tags) || !value.tags.every(nonblank) || !Array.isArray(value.checklist)) return false;
  const ids = new Set<string>();
  for (const row of value.checklist) {
    if (!record(row) || !nonblank(row.id) || ids.has(row.id) || !nonblank(row.text) || row.done !== false) return false;
    ids.add(row.id);
  }
  return true;
}

export async function readContentPack(file: File, checkBall = validateBallDesign): Promise<ContentItem[]> {
  if (!file.size || file.size > 1024 * 1024) throw new Error('内容包须为 1 MiB 以内的 JSON 文件。');
  let pack: unknown;
  try { pack = JSON.parse(await file.text()); }
  catch { throw new Error('无法读取内容包，请检查文件是否完整。'); }
  if (!record(pack) || pack.format !== 'edgenote.content-pack' || pack.version !== 1 || !validId(pack.id) ||
      !Array.isArray(pack.items) || !pack.items.length || pack.items.length > 64) {
    throw new Error('不支持的内容包。请选择第 1 版悬笺内容包，每包可含 1 至 64 项。');
  }
  const ids = new Set<string>();
  const contents: ContentItem[] = [];
  for (const [index, item] of pack.items.entries()) {
    const location = '内容包第 ' + (index + 1) + ' 项';
    if (!record(item) || !validId(item.id) || ids.has(item.id)) throw new Error(location + '的标识无效或重复。');
    ids.add(item.id);
    const destination = await installedId(pack.id, item.id, item.kind);
    if (item.kind === 'ball') {
      if (!record(item.design)) throw new Error(location + '缺少球面方案。');
      try {
        const original = await checkBall(JSON.stringify(item.design));
        const design = await importedBallSurface(original);
        contents.push({ id: destination, kind: 'ball', design, ...(original === design ? {} : { convertedMotion: true }) });
      }
      catch (reason) { throw new Error(location + '的球面无法打开。' + (reason instanceof Error ? reason.message : String(reason))); }
    } else if (item.kind === 'template' && validTemplate(item.template, item.id) &&
        (item.example === undefined || (typeof item.example === 'string' && item.example.length <= templateTextLimit))) {
      contents.push({ id: destination, kind: 'template', template: { ...item.template, id: destination }, example: item.example });
    } else {
      throw new Error(location + '的类型、模板或填写示例无效。');
    }
  }
  return contents;
}

export function availableContentName(names: string[], name: string) {
  const used = new Set(names.map(value => value.trim().toLowerCase()));
  if (!used.has(name.trim().toLowerCase())) return name;
  for (let copy = 1; ; copy++) {
    const suffix = ' · 套装' + (copy > 1 ? copy : '');
    const candidate = [...name].slice(0, templateNameLimit - suffix.length).join('').trimEnd() + suffix;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}
