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

export async function runtimeStatus(): Promise<{ shortcutRegistered: boolean; quickFindShortcutRegistered: boolean; reminderError: string | null; topIslandAutoHideBlocked: boolean }> {
  return isDesktop ? invoke('get_runtime_status') : { shortcutRegistered: true, quickFindShortcutRegistered: true, reminderError: null, topIslandAutoHideBlocked: false };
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
export function restoreBackup(preview: BackupPreview): Promise<Mutation> {
  return invoke('restore_backup', { path: preview.path, generation: preview.generation, expectedRevision: preview.revision });
}
export function getLibraryInfo(): Promise<LibraryInfo> { return invoke('library_info'); }
export function openLibraryDirectory(): Promise<void> { return invoke('open_library_directory'); }
export function previewLibrary(rollback: boolean): Promise<LibraryPreview | null> { return invoke('preview_library', { rollback }); }
export function switchLibrary(token: number): Promise<Mutation> { return invoke('switch_library', { token }); }
export function getEntryHistory(entryId: string, generation: number): Promise<EntryHistoryRecord[]> {
  return invoke('entry_history', { entryId, generation });
}
