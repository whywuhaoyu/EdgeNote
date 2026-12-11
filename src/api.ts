import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { NativeDragPointer } from './island-window-drag';
import type { WindowAppearance } from './island-appearance';
import { AppData, BackupPreview, Dock, emptyData, EntryHistoryRecord, Focus, LibraryInfo, LibraryPreview, Monitor, Mutation, QuickFindTarget, Snapshot, V2Operation, WorkbenchEntryHandoff, WorkbenchRequest, validateData } from './types';

export const isDesktop = '__TAURI_INTERNALS__' in window;
const DEMO_KEY = 'edgenote-browser-preview-v1';

function loadPreviewData(): AppData {
  const text = localStorage.getItem(DEMO_KEY);
  return text ? validateData(JSON.parse(text)) : emptyData();
}

export async function monitors(): Promise<Monitor[]> {
  if (isDesktop) return invoke<Monitor[]>('get_monitors');
  const scaleFactor = window.devicePixelRatio;
  return [{
    id: 'preview', name: '浏览器预览', primary: true, scaleFactor,
    width: Math.round(window.screen.width * scaleFactor),
    height: Math.round(window.screen.height * scaleFactor),
  }];
}

export async function exit(): Promise<void> {
  if (isDesktop) await invoke('exit_app');
}

export async function onNative<T = unknown>(event: string, callback: (payload: T) => void): Promise<() => void> {
  return isDesktop ? listen<T>(event, event => callback(event.payload)) : () => undefined;
}

export interface RuntimeStatus {
  shortcutRegistered: boolean;
  quickFindShortcutRegistered: boolean;
  toggleIslandShortcutRegistered: boolean;
  clickThroughShortcutRegistered: boolean;
  reminderError: string | null;
  topIslandAutoHideBlocked: boolean;
  clickThrough: boolean;
  hoverPaused: boolean;
  excludeFromCaptureSupported: boolean;
}

export async function runtimeStatus(): Promise<RuntimeStatus> {
  return isDesktop ? invoke<RuntimeStatus>('get_runtime_status') : {
    shortcutRegistered: true,
    quickFindShortcutRegistered: true,
    toggleIslandShortcutRegistered: true,
    clickThroughShortcutRegistered: true,
    reminderError: null,
    topIslandAutoHideBlocked: false,
    clickThrough: false,
    hoverPaused: false,
    excludeFromCaptureSupported: true,
  };
}

export async function setClickThrough(enabled: boolean): Promise<boolean> {
  return isDesktop ? invoke<boolean>('set_click_through', { enabled }) : enabled;
}

export async function setHoverPaused(paused: boolean): Promise<boolean> {
  return isDesktop ? invoke<boolean>('set_hover_paused', { paused }) : paused;
}

export interface BackdropFrame {
  dataUrl: string;
  luminance: number;
  width: number;
  height: number;
}

export async function getBackdropFrame(): Promise<BackdropFrame | null> {
  return isDesktop ? invoke<BackdropFrame | null>('get_backdrop_frame') : null;
}

export interface WeatherLocationCandidate {
  name: string;
  displayName: string;
  region: string;
  latitude: number;
  longitude: number;
}

export interface WeatherSnapshot {
  city: string;
  resolvedName: string;
  latitude?: number;
  longitude?: number;
  temperature: number;
  apparentTemperature: number;
  tempMin: number;
  tempMax: number;
  precipitationProbability: number;
  weatherCode: number;
  condition: string;
  kind: 'clear' | 'cloudy' | 'rain' | 'snow' | 'fog' | 'thunder' | string;
  advice?: string | null;
  fetchedAt: number;
}

export async function getSystemIdleMs(): Promise<number> {
  return isDesktop ? invoke<number>('get_system_idle_ms') : 0;
}

export async function searchWeatherLocations(query: string): Promise<WeatherLocationCandidate[]> {
  if (!isDesktop) {
    const clean = query.trim();
    if (!clean) return [];
    return [
      { name: clean, displayName: `北京市 · ${clean}`, region: '北京市', latitude: 39.9204, longitude: 116.4369 },
      { name: clean, displayName: `浙江省杭州市 · ${clean}`, region: '浙江省 杭州市', latitude: 30.2617, longitude: 120.1257 },
    ];
  }
  return invoke<WeatherLocationCandidate[]>('search_weather_locations', { query });
}

export async function getSpiritWeather(
  city: string,
  options: boolean | { force?: boolean; latitude?: number; longitude?: number; cacheTtlMinutes?: number } = false,
): Promise<WeatherSnapshot> {
  const opts = typeof options === 'boolean' ? { force: options } : options;
  if (!isDesktop) {
    return {
      city,
      resolvedName: city,
      latitude: opts.latitude ?? 39.9204,
      longitude: opts.longitude ?? 116.4369,
      temperature: 18,
      apparentTemperature: 17,
      tempMin: 12,
      tempMax: 22,
      precipitationProbability: 10,
      weatherCode: 1,
      condition: '大部晴朗',
      kind: 'clear',
      advice: null,
      fetchedAt: Math.floor(Date.now() / 1000),
    };
  }
  return invoke<WeatherSnapshot>('get_spirit_weather', {
    city,
    force: opts.force ?? false,
    latitude: opts.latitude ?? null,
    longitude: opts.longitude ?? null,
    cacheTtlMinutes: opts.cacheTtlMinutes ?? null,
  });
}

export async function loadSnapshot(): Promise<Snapshot> {
  if (isDesktop) return invoke('load_snapshot');
  return {
    version: 3, generation: 1, revision: 0, savedRevision: 0, saveError: null, data: loadPreviewData(),
    workspace: { currentEntryId: null, groups: {}, nodes: {}, viewport: { x: 0, y: 0, zoom: 1 }, windows: {} },
    calendarPreferences: { opacity: 1, embedded: false, topmost: false, showLunar: true, weekStart: 'sunday' },
    reminders: { receipts: [] }, focus: null,
  };
}

export function applyOperation(generation: number, operation: V2Operation): Promise<Mutation> {
  if (!isDesktop) return Promise.reject(new Error('请在 Windows 应用中保存修改。'));
  return invoke('apply_operation', { generation, operation });
}

export function retryLoadSnapshot(): Promise<Snapshot> {
  return isDesktop ? invoke('retry_load_snapshot') : loadSnapshot();
}

export type IslandMode = 'compact' | 'peek' | 'floatMenu' | 'floatMenuPicker' | 'capture' | 'captureSchedule' | 'captureReferences' | 'captureReview' | 'captureDetails' | 'capturePicker';
export async function setIslandMode(mode: IslandMode, dock: Dock, activate = false, floatingShapeOverride?: 'capsule'): Promise<void> {
  if (isDesktop) await invoke('set_island_mode', { mode, dock, activate, floatingShapeOverride });
}

export async function takeCaptureRequest(): Promise<boolean> {
  return isDesktop ? invoke('take_capture_request') : false;
}

export async function markTopEdgeListenerReady(): Promise<void> {
  if (isDesktop) await invoke('mark_top_edge_listener_ready');
}

export async function ackTopIslandPointer(epoch: number): Promise<boolean> {
  return isDesktop ? invoke('ack_top_island_pointer', { epoch }) : true;
}

export async function isTopPeekPointerOutside(): Promise<boolean> {
  return isDesktop ? invoke('is_top_peek_pointer_outside') : false;
}

export async function dragFloatingIsland(dx: number, dy: number, commit: boolean, generation?: number, nativePointer?: NativeDragPointer): Promise<void> {
  if (isDesktop && generation !== undefined) await invoke('drag_floating_island', { dx, dy, commit, generation, nativePointer });
}

export async function dragPaperPanel(dx: number, dy: number, commit: boolean, dock: Dock, generation?: number, nativePointer?: NativeDragPointer): Promise<void> {
  if (isDesktop && generation !== undefined) await invoke('drag_paper_panel', { dx, dy, commit, dock, generation, nativePointer });
}

export function previewPaperPanelSize(size: [number, number] | null, dock: Dock, generation: number): Promise<void> {
  return invoke('preview_paper_panel_size', { size, dock, generation });
}

export async function openWorkbench(entryId?: string, date?: string, occurrenceDate?: string, entryHandoff?: WorkbenchEntryHandoff): Promise<void> {
  if (isDesktop) await invoke('open_workbench', { entryId, date, occurrenceDate, entryHandoff });
  else window.open(`${location.pathname}?view=workbench`, 'edgenote-workbench');
}

export async function openWorkbenchSection(section: 'all' | 'today' | 'tasks' | 'notes' | 'settings', categoryId?: string): Promise<void> {
  if (isDesktop) await invoke('open_workbench', { section, categoryId });
  else {
    const params = new URLSearchParams({ view: 'workbench', section });
    if (categoryId) params.set('categoryId', categoryId);
    window.open(`${location.pathname}?${params}`, 'edgenote-workbench');
  }
}

export function takeWorkbenchRequest(): Promise<WorkbenchRequest | null> {
  return isDesktop ? invoke('take_workbench_request') : Promise.resolve(null);
}

export function openQuickFind(): Promise<void> { return invoke('open_quick_find'); }
export function closeQuickFind(): Promise<void> { return invoke('close_quick_find'); }
export interface QuickFindRequest { requestId: number; appearance: WindowAppearance }
export function getQuickFindRequest(): Promise<QuickFindRequest | null> { return invoke('get_quick_find_request'); }
export function presentQuickFind(requestId: number): Promise<void> { return invoke('present_quick_find', { requestId }); }
export function navigateQuickFind(target: QuickFindTarget): Promise<void> { return invoke('quick_find_navigate', { target }); }

export function openNoteWindow(id: string, generation?: number): Promise<void> { return invoke('open_note_window', { id, generation }); }
export type EntryEditOwner = 'workbench' | 'note';
export interface EntryEditOwners { generation: number; revision: number; owners: Record<string, EntryEditOwner>; }
export function claimEntryEdit(id: string, generation: number): Promise<void> {
  return isDesktop ? invoke('claim_entry_edit', { id, generation }) : Promise.resolve();
}
export function releaseEntryEdit(id: string, generation: number): Promise<void> {
  return isDesktop ? invoke('release_entry_edit', { id, generation }) : Promise.resolve();
}
export function getEntryEditOwners(): Promise<EntryEditOwners> { return invoke('get_entry_edit_owners'); }
export function closeAuxWindow(generation?: number): Promise<void> { return invoke('close_aux_window', { generation }); }
export function setNoteWindow(topmost?: boolean, collapsed?: boolean, generation?: number, options?: { dockSide?: 'left' | 'right'; pinnedExpanded?: boolean; peek?: boolean }): Promise<void> { return invoke('set_note_window', { topmost, collapsed, generation, ...options }); }
export function startAuxDrag(): Promise<void> { return invoke('start_aux_drag'); }
export function auxWindowControl(action: 'minimize' | 'toggleMaximize' | 'toggleTopmost'): Promise<boolean> {
  return invoke('aux_window_control', { action });
}
export interface AutostartStatus { enabled: boolean; stale: boolean; otherInstallation: boolean }
export function getAutostart(): Promise<AutostartStatus> { return invoke('get_autostart'); }
export function setAutostart(enabled: boolean): Promise<AutostartStatus> { return invoke('set_autostart', { enabled }); }
export async function focusControl(action: 'start' | 'pause' | 'resume' | 'finish', entryId?: string, durationSeconds?: number, generation?: number): Promise<void> {
  const result = await invoke<Mutation>('focus_control', { action: action === 'finish' ? 'end' : action, entryId, durationSeconds, generation });
  if (!result.applied || result.error) throw new Error(result.error || '专注状态未更新。');
}
export function getFocus(): Promise<Focus | null> { return isDesktop ? invoke('get_focus') : Promise.resolve(null); }
export function chooseCaptureFile(): Promise<string | null> {
  return isDesktop ? invoke('choose_capture_file') : Promise.reject(new Error('请在 Windows 应用中选择文件。'));
}
export function openEntryReference(entryId: string, index: number, target: string, generation: number): Promise<void> {
  return isDesktop ? invoke('open_entry_reference', { entryId, index, target, generation })
    : Promise.reject(new Error('请在 Windows 应用中打开引用。'));
}
export function exportBackupFile(rescue = false): Promise<string | null> { return invoke('export_backup', { rescue }); }
export function exportTrialPackage(): Promise<string | null> { return invoke('export_trial_package'); }
export function previewBackup(): Promise<BackupPreview | null> { return invoke('preview_backup'); }
export async function restoreBackup(preview: BackupPreview): Promise<Mutation> {
  const result = await invoke<Mutation>('restore_backup', { path: preview.path, generation: preview.generation, expectedRevision: preview.revision });
  clearMarkdownImageCache();
  return result;
}
export function getLibraryInfo(): Promise<LibraryInfo> { return invoke('library_info'); }
export function openLibraryDirectory(): Promise<void> { return invoke('open_library_directory'); }
export function previewLibrary(rollback: boolean): Promise<LibraryPreview | null> { return invoke('preview_library', { rollback }); }
export async function switchLibrary(token: number): Promise<Mutation> {
  const result = await invoke<Mutation>('switch_library', { token });
  clearMarkdownImageCache();
  return result;
}
export function getEntryHistory(entryId: string, generation: number): Promise<EntryHistoryRecord[]> {
  return invoke('entry_history', { entryId, generation });
}

const MAX_MARKDOWN_IMAGE_CACHE = 120;
const markdownImageCache = new Map<string, Promise<string>>();
const markdownImageResolved = new Map<string, string>();

export function clearMarkdownImageCache(): void {
  markdownImageCache.clear();
  markdownImageResolved.clear();
}

export function peekMarkdownImage(asset: string): string | undefined {
  if (!asset.startsWith('edgenote-asset://')) return asset;
  return markdownImageResolved.get(asset);
}

export interface AttachmentCleanupResult {
  removedCount: number;
  reclaimedBytes: number;
  keptCount: number;
}

export function cleanupOrphanAttachments(): Promise<AttachmentCleanupResult> {
  if (!isDesktop) return Promise.resolve({ removedCount: 0, reclaimedBytes: 0, keptCount: 0 });
  return invoke<AttachmentCleanupResult>('cleanup_orphan_attachments');
}

export function saveMarkdownImage(dataBase64: string): Promise<string> {
  if (!isDesktop) return Promise.resolve(dataBase64);
  return invoke<string>('save_markdown_image', { dataBase64 }).then(asset => {
    if (asset.startsWith('edgenote-asset://')) {
      markdownImageResolved.set(asset, dataBase64);
      markdownImageCache.set(asset, Promise.resolve(dataBase64));
    }
    return asset;
  });
}

export function readMarkdownImage(asset: string): Promise<string> {
  if (!asset.startsWith('edgenote-asset://')) return Promise.resolve(asset);
  const cached = markdownImageCache.get(asset);
  if (cached) {
    // 轻量 LRU：命中移至末尾，避免长期运行内存无上限膨胀。
    markdownImageCache.delete(asset);
    markdownImageCache.set(asset, cached);
    return cached;
  }
  const req = isDesktop
    ? invoke<string>('read_markdown_image', { asset })
        .then(dataUrl => {
          markdownImageResolved.set(asset, dataUrl);
          if (markdownImageResolved.size > MAX_MARKDOWN_IMAGE_CACHE) {
            const oldest = markdownImageResolved.keys().next().value;
            if (oldest) markdownImageResolved.delete(oldest);
          }
          return dataUrl;
        })
        .catch(err => {
          markdownImageCache.delete(asset);
          throw err;
        })
    : Promise.reject(new Error('仅桌面端支持本地附件'));
  markdownImageCache.set(asset, req);
  if (markdownImageCache.size > MAX_MARKDOWN_IMAGE_CACHE) {
    const oldest = markdownImageCache.keys().next().value;
    if (oldest) markdownImageCache.delete(oldest);
  }
  return req;
}

export interface MarkdownExportResult {
  directory: string;
  exportedNotes: number;
  copiedAttachments: number;
  categories: number;
}

export function exportMarkdownVault(targetDir?: string): Promise<MarkdownExportResult | null> {
  if (!isDesktop) return Promise.reject(new Error('请在 Windows 应用中导出 Markdown 目录。'));
  return invoke<MarkdownExportResult | null>('export_markdown_vault', { targetDir: targetDir ?? null });
}

export function openDirectoryPath(directory: string): Promise<void> {
  if (!isDesktop) return Promise.reject(new Error('请在 Windows 应用中打开目录。'));
  return invoke('open_directory_path', { directory });
}

export interface FtsSearchHit {
  id: string;
  title: string;
  snippet: string;
  category: string;
  kind: 'task' | 'note';
  archived: boolean;
  updatedAt: number;
  score: number;
}

export function searchEntriesFts(query: string, includeArchived: boolean, limit = 40): Promise<FtsSearchHit[]> {
  if (!isDesktop) return Promise.resolve([]);
  return invoke<FtsSearchHit[]>('search_entries_fts', { query, includeArchived, limit });
}
