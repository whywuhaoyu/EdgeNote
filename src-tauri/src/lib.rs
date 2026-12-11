mod attachments;
mod aux_windows;
mod backdrop;
mod ball_tip;
mod ai_palette;
mod ball_design;
mod ball_shell;
mod auxiliary;
mod calendar_window;
mod edit_claims;
mod markdown_export;
mod native_io;
mod quick_find;
mod reminders;
mod repository;
mod sales_license;
mod search_index;
mod storage;
mod trial_package;
mod weather;
mod windowing;

use calendar_window::{CalendarPreferences, WeekStart};
use reminders::DueReminder;
use repository::{BackupPreview, FloatingIslandPosition, HistoryRecord, LibraryInfo, LibraryPreview, Mutation, Operation, Repository, Snapshot};
use serde::Serialize;
use storage::{
    FloatingIslandShape, Settings, SurfaceMaterial, DEFAULT_FLOATING_ISLAND_SIZE,
    DEFAULT_ISLAND_PANEL_HEIGHT, DEFAULT_ISLAND_SIDE_LENGTH, DEFAULT_ISLAND_WIDTH,
};
use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, State};
use windowing::{DragPointer, IslandMode};

#[derive(Clone)]
struct WindowState {
    mode: IslandMode,
    generation: Option<u64>,
    dock: String,
    monitor: Option<String>,
    floating_cross_monitor: bool,
    floating_monitor: Option<String>,
    paper_panel_monitor: Option<String>,
    drag_cursor_start: Option<(i32, i32)>,
    island_width: u16,
    island_side_length: u16,
    island_panel_height: u16,
    island_panel_width: Option<u16>,
    paper_panel_position: Option<FloatingIslandPosition>,
    paper_panel_detached: bool,
    floating_position: Option<FloatingIslandPosition>,
    floating_size: u16,
    floating_shape: FloatingIslandShape,
    floating_auto_shape: bool,
    floating_shape_override: Option<FloatingIslandShape>,
    spirit_outer_accessory: windowing::SpiritOuterAccessory,
    spirit_readout_mode: windowing::SpiritReadoutMode,
    top_auto_hide: bool,
    edge_strip: bool,
    liquid_edge: bool,
    exclude_from_capture: bool,
    backdrop_island: bool,
    backdrop_ball: bool,
    backdrop_panel: bool,
    click_through: bool,
    hover_paused: bool,
    top_auto_hide_blocked: bool,
    top_edge_listener_ready: bool,
    top_edge_revealed: bool,
    top_edge_epoch: u32,
    top_pointer_origin: Option<(i32, i32)>,
    hide_fullscreen: bool,
    suppressed: bool,
    manual_until: Instant,
}

impl WindowState {
    fn active_floating_shape(&self) -> FloatingIslandShape {
        self.floating_shape_override.unwrap_or(self.floating_shape)
    }

    fn waiting_for_top_edge(&self) -> bool {
        self.mode == IslandMode::Compact && self.dock == "top" && self.top_auto_hide
            && !self.edge_strip && !self.top_auto_hide_blocked && !self.top_edge_revealed
    }

    fn watching_top_edge(&self) -> bool {
        self.top_edge_listener_ready && self.waiting_for_top_edge() && !self.suppressed
    }

    fn reset_top_edge(&mut self) {
        self.top_edge_revealed = false;
        self.top_edge_epoch = self.top_edge_epoch.wrapping_add(1);
        self.top_pointer_origin = None;
    }

    fn pending_top_pointer(&self, epoch: u32) -> Option<(i32, i32)> {
        (self.top_edge_epoch == epoch).then_some(self.top_pointer_origin).flatten()
    }

    fn finish_top_pointer(&mut self, epoch: u32) -> bool {
        if self.pending_top_pointer(epoch).is_none() {
            return false;
        }
        self.top_pointer_origin = None;
        true
    }

    fn placement_monitors(&self) -> [Option<&str>; 3] {
        if self.dock == "float" && self.floating_cross_monitor {
            let panel_monitor = if self.mode == IslandMode::Peek && self.paper_panel_detached {
                self.paper_panel_monitor.as_deref()
            } else { None };
            [panel_monitor, self.floating_monitor.as_deref(), self.monitor.as_deref()]
        } else { [self.monitor.as_deref(), None, None] }
    }

    fn sync_backdrop_flags(&mut self, settings: &Settings) {
        let enabled = settings.real_backdrop_blur && !settings.solid_island_fallback;
        let island_opacity = settings.surface_opacities.island.unwrap_or(settings.island_compact_opacity);
        let ball_surface = settings.floating_island_surface.unwrap_or(settings.island_surface);
        let ball_opacity = settings.surface_opacities.ball.unwrap_or(settings.island_compact_opacity);
        let panel_surface = settings.quick_panel_surface.unwrap_or(settings.island_surface);
        let panel_opacity = settings.surface_opacities.quick_panel.unwrap_or(settings.island_panel_opacity);
        self.backdrop_island = enabled && (settings.island_surface != SurfaceMaterial::Paper || island_opacity < 100);
        self.backdrop_ball = enabled && (ball_surface != SurfaceMaterial::Paper || ball_opacity < 100);
        self.backdrop_panel = enabled && (panel_surface != SurfaceMaterial::Paper || panel_opacity < 100);
    }

    fn backdrop_active(&self) -> bool {
        if self.suppressed || self.waiting_for_top_edge() {
            return false;
        }
        match self.mode {
            IslandMode::Compact if self.dock == "float" => self.backdrop_ball,
            IslandMode::Compact => self.backdrop_island,
            IslandMode::FloatMenu | IslandMode::FloatMenuPicker => false,
            _ => self.backdrop_panel,
        }
    }

    fn arrange(&self, window: &tauri::WebviewWindow, activate: bool) -> Result<(), String> {
        if self.suppressed || self.waiting_for_top_edge() {
            let _ = windowing::sync_window_ex_style(window, false, false);
            return windowing::set_visible(window, false);
        }
        windowing::arrange(
            window,
            self.mode,
            activate,
            &self.dock,
            self.placement_monitors(),
            self.island_width,
            self.island_side_length,
            self.island_panel_width.unwrap_or_else(|| storage::default_panel_width(&self.dock)),
            self.island_panel_height,
            self.paper_panel_position.filter(|_| self.paper_panel_detached),
            self.floating_position,
            self.floating_size,
            self.active_floating_shape(),
            self.spirit_outer_accessory,
            self.spirit_readout_mode,
            self.edge_strip,
            self.liquid_edge,
        )?;
        let ignore_cursor = self.click_through && self.mode == IslandMode::Compact;
        let _ = windowing::sync_window_ex_style(window, ignore_cursor, self.backdrop_active());
        Ok(())
    }
}

struct TrayChecks {
    click_through: CheckMenuItem<tauri::Wry>,
    hover_paused: CheckMenuItem<tauri::Wry>,
    exclude_from_capture: CheckMenuItem<tauri::Wry>,
}

struct Runtime {
    store: Repository,
    search_index: search_index::SearchIndex,
    sales_license: sales_license::SalesLicense,
    directory: PathBuf,
    window: Mutex<WindowState>,
    window_changed: Condvar,
    backdrop: backdrop::BackdropController,
    status: Mutex<RuntimeStatus>,
    tray_checks: Mutex<Option<TrayChecks>>,
    window_creation: Mutex<()>,
    workbench_request: Mutex<Option<aux_windows::WorkbenchRequest>>,
    capture_requested: AtomicBool,
    quick_find_session: Mutex<Option<quick_find::Session>>,
    note_geometry: Mutex<BTreeMap<String, Instant>>,
    hidden_aux_since: Mutex<BTreeMap<String, Instant>>,
    calendar_change: Mutex<()>,
    entry_edit_claims: Mutex<edit_claims::EntryEditClaims>,
    draft_editors: Mutex<BTreeSet<String>>,
    flush: Mutex<Option<FlushRequest>>,
    flush_received: Condvar,
    lifecycle: Mutex<()>,
    restoring: Mutex<Option<u64>>,
}

struct FlushRequest {
    ticket: u64,
    wait_for: BTreeSet<String>,
    failed: bool,
}

static FLUSH_TICKET: AtomicU64 = AtomicU64::new(1);

struct RestoreGuard<'a> {
    app: &'a tauri::AppHandle,
    ticket: u64,
}

impl Drop for RestoreGuard<'_> {
    fn drop(&mut self) {
        let runtime = self.app.state::<Runtime>();
        if let Ok(mut restoring) = runtime.restoring.lock() {
            *restoring = None;
            let _ = self.app.emit(
                "restore-finished",
                serde_json::json!({"ticket":self.ticket}),
            );
        };
    }
}

fn ensure_not_restoring(runtime: &Runtime) -> Result<(), String> {
    if runtime
        .restoring
        .lock()
        .map_err(|_| "数据恢复状态暂不可用")?
        .is_some()
    {
        Err("正在恢复数据，请稍后。".into())
    } else {
        Ok(())
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RuntimeStatus {
    shortcut_registered: bool,
    quick_find_shortcut_registered: bool,
    toggle_island_shortcut_registered: bool,
    click_through_shortcut_registered: bool,
    reminder_error: Option<String>,
    top_island_auto_hide_blocked: bool,
    click_through: bool,
    hover_paused: bool,
    exclude_from_capture_supported: bool,
}

impl Default for RuntimeStatus {
    fn default() -> Self {
        Self {
            shortcut_registered: false,
            quick_find_shortcut_registered: false,
            toggle_island_shortcut_registered: false,
            click_through_shortcut_registered: false,
            reminder_error: None,
            top_island_auto_hide_blocked: false,
            click_through: false,
            hover_paused: false,
            exclude_from_capture_supported: true,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MonitorChoice {
    id: String,
    name: String,
    primary: bool,
    width: u32,
    height: u32,
    scale_factor: f64,
}

#[tauri::command]
async fn load_snapshot(runtime: State<'_, Runtime>) -> Result<Snapshot, String> {
    let mut snapshot = runtime.store.load_snapshot()?;
    snapshot.clear_entry_history();
    Ok(snapshot)
}

#[tauri::command]
async fn retry_load_snapshot(source: tauri::WebviewWindow, app: tauri::AppHandle) -> Result<Snapshot, String> {
    if source.label() != "workbench" && source.label() != "main" && aux_windows::note_for_label(source.label()).is_none() {
        return Err("请从纸笺窗口重试读取资料。".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = app.state::<Runtime>();
        let _lifecycle = runtime.lifecycle.try_lock().map_err(|_| "正在退出或恢复数据，请稍后。")?;
        ensure_not_restoring(&runtime)?;
        let (mut snapshot, recovered) = runtime.store.retry_load_snapshot()?;
        if recovered {
            runtime.search_index.close();
            refresh_window_settings(&app, &snapshot, true);
            if let Err(message) = aux_windows::restore_notes(&app, true) {
                emit_native_error(&app, message);
            }
            notify_changes(&app);
        }
        snapshot.clear_entry_history();
        Ok(snapshot)
    }).await.map_err(|_| "无法重新读取资料，请稍后再试。".to_owned())?
}

#[tauri::command]
fn entry_history(
    entry_id: String,
    generation: u64,
    runtime: State<'_, Runtime>,
) -> Result<Vec<HistoryRecord>, String> {
    runtime.store.entry_history(generation, &entry_id)
}

#[tauri::command]
async fn apply_operation(
    generation: u64,
    operation: Operation,
    source: tauri::WebviewWindow,
    runtime: State<'_, Runtime>,
    app: tauri::AppHandle,
) -> Result<Mutation, String> {
    // Reading and recovery must remain available, including draft flushes at expiry.
    if !matches!(&operation, Operation::SaveDraft { .. } | Operation::SetSettingsDraft { .. }
        | Operation::RetrySave | Operation::SetViewport { .. } | Operation::SetCurrent { .. }
        | Operation::FinishFirstRun { .. } | Operation::RestoreFirstRunDock
        | Operation::SetFloatingIslandPosition { .. } | Operation::SetPaperPanelPosition { .. }) {
        runtime.sales_license.require_write()?;
    }
    let switch_ball = source.label() == "main" && matches!(
        &operation, Operation::ApplyBallDesign { id: Some(_), design: None, motion_only: false }
            | Operation::ApplyBuiltinBallDesign { .. } | Operation::RestoreDefaultBallDesign
    );
    if source.label() != "workbench" && !switch_ball && matches!(
        &operation, Operation::SaveBallDesign { .. } | Operation::RenameBallDesign { .. }
            | Operation::ApplyBallShell { .. } | Operation::DeleteBallShell { .. }
            | Operation::ApplyBallDesign { .. } | Operation::DeleteBallDesign { .. }
            | Operation::ApplyBuiltinBallDesign { .. } | Operation::RestoreDefaultBallDesign | Operation::ResetAppearance { .. }
    ) {
        return Err("请从纸笺中心设置管理球面方案。".into());
    }
    let apply_note_visibility = matches!(
        &operation,
        Operation::SetArchived { .. }
            | Operation::SetTrashed { .. }
            | Operation::DeleteEntry { .. }
            | Operation::EmptyTrash
            | Operation::SetNoteWindow { .. }
    );
    let apply_window_settings = matches!(
        &operation,
        Operation::SetSettings { .. } | Operation::ResetAppearance { .. } | Operation::SetFloatingIslandPosition { .. } | Operation::SetPaperPanelPosition { .. }
            | Operation::ResizeFloatingIsland { .. } | Operation::ResizePaperPanel { .. } | Operation::ApplyBallDesign { .. }
            | Operation::SaveBallDesign { activate: true, .. }
            | Operation::ApplyBuiltinBallDesign { .. } | Operation::RestoreDefaultBallDesign
            | Operation::FinishFirstRun { .. } | Operation::RestoreFirstRunDock
    );
    let draft_only = matches!(
        &operation,
        Operation::SaveDraft { .. } | Operation::SetSettingsDraft { .. }
    );
    let fts_single_id: Option<String> = match &operation {
        Operation::SaveEntry { id, .. }
        | Operation::SetDone { id, .. }
        | Operation::SetArchived { id, .. }
        | Operation::SetTrashed { id, .. }
        | Operation::DeleteEntry { id }
        | Operation::SetPriority { id, .. }
        | Operation::SetChecklist { id, .. }
        | Operation::RestoreEntryHistory { id, .. }
        | Operation::SetPinned { id, .. } => Some(id.clone()),
        _ => None,
    };
    let fts_sync_all = matches!(
        &operation,
        Operation::SaveCategory { .. } | Operation::DeleteCategory { .. } | Operation::EmptyTrash
    );
    let mut mutation = edit_claims::apply_entry_operation(&runtime, source.label(), generation, operation)?;
    mutation.snapshot.clear_entry_history();
    if mutation.applied && (fts_single_id.is_some() || fts_sync_all) {
        let app_fts = app.clone();
        let snap_fts = mutation.snapshot.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let runtime = app_fts.state::<Runtime>();
            if let Ok(active_dir) = runtime.store.active_directory() {
                if let Some(id) = fts_single_id.as_deref() {
                    let _ = runtime.search_index.upsert_single_entry(&active_dir, &snap_fts, id);
                } else if fts_sync_all {
                    let _ = runtime.search_index.sync_snapshot(&active_dir, &snap_fts);
                }
            }
        });
    }
    if mutation.applied && apply_note_visibility {
        // 归档或恢复后，独立窗根据当前状态显示，窗口布局仍保留。
        let app = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            if let Err(message) = aux_windows::restore_notes(&app, false) {
                emit_native_error(&app, message);
            }
        });
    }
    if mutation.applied && apply_window_settings {
        refresh_window_settings(&app, &mutation.snapshot, false);
    }
    if draft_only {
        if mutation.applied && source.label() != "workbench" {
            let _ = app.emit_to("workbench", "data-changed", ());
        }
    } else {
        notify_changes(&app);
    }
    Ok(mutation)
}

#[tauri::command]
fn sales_entitlement(runtime: State<'_, Runtime>) -> Result<sales_license::Status, String> {
    runtime.sales_license.status()
}

#[tauri::command]
fn import_sales_license(document: String, source: tauri::WebviewWindow, app: tauri::AppHandle)
    -> Result<sales_license::Status, String> {
    if source.label() != "workbench" { return Err("请从纸笺中心的设置导入许可。".into()); }
    let status = app.state::<Runtime>().sales_license.install(&document)?;
    let _ = app.emit("sales-entitlement-changed", ());
    Ok(status)
}

#[tauri::command]
fn set_sales_reminders_muted(muted: bool, source: tauri::WebviewWindow, app: tauri::AppHandle)
    -> Result<(), String> {
    if source.label() != "workbench" { return Err("请在纸笺中心设置中调整提醒。".into()); }
    app.state::<Runtime>().sales_license.set_reminders_muted(muted)?;
    if muted {
        if let Some(window) = app.get_webview_window("reminders") {
            window.hide().map_err(|error| error.to_string())?;
        }
    }
    let _ = app.emit("sales-entitlement-changed", ());
    Ok(())
}

fn refresh_window_settings(app: &tauri::AppHandle, snapshot: &Snapshot, reposition: bool) {
    let runtime = app.state::<Runtime>();
    let settings = &snapshot.data.settings;
    let main = app.get_webview_window("main");
    let blocked = settings.dock == "top" && settings.top_island_auto_hide && !settings.edge_strip && main.as_ref()
        .is_some_and(|main| windowing::top_auto_hide_bar(main, settings.monitor.as_deref()));
    let Ok(mut window) = runtime.window.lock() else {
        return;
    };
    let size_changed = match window.mode {
        IslandMode::Compact if settings.dock == "top" => window.island_width != settings.island_width || window.edge_strip != settings.edge_strip || window.liquid_edge != settings.island_liquid_edge,
        IslandMode::Compact if settings.dock != "float" => window.island_side_length != settings.island_side_length || window.edge_strip != settings.edge_strip || window.liquid_edge != settings.island_liquid_edge,
        IslandMode::Peek => window.island_panel_height != settings.island_panel_height || window.island_panel_width != settings.island_panel_width,
        _ => false,
    };
    let edge_changed = window.dock != settings.dock || window.monitor != settings.monitor
        || window.island_width != settings.island_width
        || window.top_auto_hide != settings.top_island_auto_hide
        || window.edge_strip != settings.edge_strip
        || window.liquid_edge != settings.island_liquid_edge
        || window.top_auto_hide_blocked != blocked || reposition;
    let exclude_changed = window.exclude_from_capture != settings.exclude_from_capture;
    let previous_backdrop = window.backdrop_active();
    let next_outer_accessory = windowing::SpiritOuterAccessory::from_settings(
        settings.floating_ball_spirit,
        settings.spirit_accessory.as_deref(),
    );
    let shape_changed = window.floating_shape != settings.floating_island_shape
        || window.floating_auto_shape != settings.floating_island_auto_shape
        || window.spirit_outer_accessory != next_outer_accessory
        || window.dock != settings.dock;
    let changed = window.dock != settings.dock
        || window.monitor != settings.monitor
        || (settings.dock == "float" && window.floating_cross_monitor != settings.floating_island_cross_monitor)
        || (settings.dock == "float" && settings.floating_island_cross_monitor
            && (window.floating_monitor != snapshot.workspace.floating_island_monitor
                || (window.mode == IslandMode::Peek && window.paper_panel_monitor != snapshot.workspace.paper_panel_monitor)))
        || (settings.dock == "top" && window.mode == IslandMode::Compact && edge_changed)
        || (settings.dock == "float" && (window.floating_position != snapshot.workspace.floating_island_position
            || window.floating_size != settings.floating_island_size || shape_changed))
        || size_changed;
    if window.dock != settings.dock || window.generation != Some(snapshot.generation) {
        window.paper_panel_detached = false;
    }
    if window.generation != Some(snapshot.generation) || window.dock != settings.dock
        || window.monitor != settings.monitor || window.floating_cross_monitor != settings.floating_island_cross_monitor {
        window.drag_cursor_start = None;
    }
    window.paper_panel_position = snapshot.workspace.paper_panel_position;
    window.paper_panel_monitor = snapshot.workspace.paper_panel_monitor.clone();
    window.floating_monitor = snapshot.workspace.floating_island_monitor.clone();
    window.floating_cross_monitor = settings.floating_island_cross_monitor;
    if edge_changed {
        window.reset_top_edge();
    }
    if shape_changed || settings.dock != "float" {
        window.floating_shape_override = None;
    }
    window.dock = settings.dock.clone();
    window.monitor = settings.monitor.clone();
    window.island_width = settings.island_width;
    window.island_side_length = settings.island_side_length;
    window.island_panel_height = settings.island_panel_height;
    window.island_panel_width = settings.island_panel_width;
    window.generation = Some(snapshot.generation);
    window.floating_position = snapshot.workspace.floating_island_position;
    window.floating_size = settings.floating_island_size;
    window.floating_shape = settings.floating_island_shape;
    window.floating_auto_shape = settings.floating_island_auto_shape;
    window.spirit_outer_accessory = next_outer_accessory;
    window.top_auto_hide = settings.top_island_auto_hide;
    window.edge_strip = settings.edge_strip;
    window.liquid_edge = settings.island_liquid_edge;
    window.exclude_from_capture = settings.exclude_from_capture;
    window.sync_backdrop_flags(settings);
    let backdrop_changed = previous_backdrop != window.backdrop_active();
    window.top_auto_hide_blocked = blocked;
    window.hide_fullscreen = settings.hide_fullscreen;
    let current = window.clone();
    drop(window);
    update_top_edge_status(app, blocked);
    if exclude_changed || reposition {
        sync_capture_exclusion(app, settings.exclude_from_capture);
    }
    runtime.window_changed.notify_one();
    if let Some(window) = main.as_ref() {
        if current.dock != "float" || current.suppressed || current.mode != IslandMode::Compact {
            ball_tip::dismiss_for_window(window);
        }
    }
    if (changed || reposition) && !current.suppressed {
        if let Some(window) = main {
            if let Err(message) = current.arrange(&window, false) {
                emit_native_error(app, message);
            }
        }
    } else if backdrop_changed {
        if let Some(window) = main {
            let ignore_cursor = current.click_through && current.mode == IslandMode::Compact;
            let _ = windowing::sync_window_ex_style(&window, ignore_cursor, current.backdrop_active());
        }
    }
    runtime.backdrop.set_active(current.backdrop_active(), changed || reposition || backdrop_changed);
}

pub(crate) fn apply_window_capture_exclusion(app: &tauri::AppHandle, window: &tauri::WebviewWindow) {
    let runtime = app.state::<Runtime>();
    let enabled = runtime.window.lock().is_ok_and(|state| state.exclude_from_capture);
    if !enabled {
        return;
    }
    if matches!(windowing::set_exclude_from_capture(window, true), Ok(false)) {
        let changed = runtime.status.lock().is_ok_and(|mut status| {
            let previous = status.exclude_from_capture_supported;
            status.exclude_from_capture_supported = false;
            previous
        });
        if changed {
            let _ = app.emit("runtime-status-changed", ());
        }
    }
}

fn sync_capture_exclusion(app: &tauri::AppHandle, enabled: bool) {
    let runtime = app.state::<Runtime>();
    let mut supported = true;
    for window in app.webview_windows().values() {
        if matches!(windowing::set_exclude_from_capture(window, enabled), Ok(false)) && enabled {
            supported = false;
        }
    }
    if let Ok(checks) = runtime.tray_checks.lock() {
        if let Some(items) = checks.as_ref() {
            let _ = items.exclude_from_capture.set_checked(enabled);
        }
    }
    let changed = runtime.status.lock().is_ok_and(|mut status| {
        let previous = status.exclude_from_capture_supported;
        status.exclude_from_capture_supported = supported;
        previous != supported
    });
    if changed {
        let _ = app.emit("runtime-status-changed", ());
    }
}

fn apply_click_through(app: &tauri::AppHandle, enabled: bool) -> Result<bool, String> {
    let runtime = app.state::<Runtime>();
    let (mode, backdrop_active) = {
        let mut state = runtime.window.lock().map_err(|_| "窗口状态暂不可用")?;
        state.click_through = enabled;
        (state.mode, state.backdrop_active())
    };
    if let Some(main) = app.get_webview_window("main") {
        windowing::sync_window_ex_style(&main, enabled && mode == IslandMode::Compact, backdrop_active)?;
    }
    if let Ok(checks) = runtime.tray_checks.lock() {
        if let Some(items) = checks.as_ref() {
            let _ = items.click_through.set_checked(enabled);
        }
    }
    let changed = runtime.status.lock().is_ok_and(|mut status| {
        let previous = status.click_through;
        status.click_through = enabled;
        previous != enabled
    });
    if changed {
        let _ = app.emit("runtime-status-changed", ());
    }
    Ok(enabled)
}

fn apply_hover_paused(app: &tauri::AppHandle, paused: bool) -> Result<bool, String> {
    let runtime = app.state::<Runtime>();
    {
        let mut state = runtime.window.lock().map_err(|_| "窗口状态暂不可用")?;
        state.hover_paused = paused;
    }
    if let Ok(checks) = runtime.tray_checks.lock() {
        if let Some(items) = checks.as_ref() {
            let _ = items.hover_paused.set_checked(paused);
        }
    }
    let changed = runtime.status.lock().is_ok_and(|mut status| {
        let previous = status.hover_paused;
        status.hover_paused = paused;
        previous != paused
    });
    if changed {
        let _ = app.emit("runtime-status-changed", ());
    }
    Ok(paused)
}

#[tauri::command]
fn set_click_through(enabled: bool, app: tauri::AppHandle) -> Result<bool, String> {
    apply_click_through(&app, enabled)
}

#[tauri::command]
fn set_hover_paused(paused: bool, app: tauri::AppHandle) -> Result<bool, String> {
    apply_hover_paused(&app, paused)
}

#[tauri::command]
fn get_backdrop_frame(runtime: State<'_, Runtime>) -> Option<backdrop::BackdropFrame> {
    runtime.backdrop.latest_frame()
}

fn toggle_exclude_from_capture_setting(app: &tauri::AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let runtime = app.state::<Runtime>();
        let Ok(snapshot) = runtime.store.load_snapshot() else { return };
        let mut settings = snapshot.data.settings;
        settings.exclude_from_capture = !settings.exclude_from_capture;
        match runtime.store.apply(snapshot.generation, Operation::SetSettings { settings }) {
            Ok(mutation) if mutation.applied => {
                refresh_window_settings(&app, &mutation.snapshot, false);
                notify_changes(&app);
            }
            Ok(mutation) => {
                if let Some(message) = mutation.error {
                    emit_native_error(&app, message);
                }
            }
            Err(message) => emit_native_error(&app, message),
        }
    });
}

fn update_top_edge_status(app: &tauri::AppHandle, blocked: bool) {
    let runtime = app.state::<Runtime>();
    let changed = runtime.status.lock().is_ok_and(|mut status| {
        let previous = status.top_island_auto_hide_blocked;
        status.top_island_auto_hide_blocked = blocked;
        previous != blocked
    });
    if changed {
        let _ = app.emit("runtime-status-changed", ());
    }
}

fn notify_changes(app: &tauri::AppHandle) {
    let _ = app.emit("data-changed", ());
    let _ = app.emit("reminders-changed", ());
}

pub(crate) fn editor_is_foreground(app: &tauri::AppHandle, mode: IslandMode) -> bool {
    let Some(owner) = windowing::foreground_owner() else {
        return false;
    };
    app.webview_windows().iter().any(|(label, window)| {
        (label == "workbench"
            || label.starts_with("note-")
            || (label == "main" && matches!(mode, IslandMode::Capture | IslandMode::CaptureSchedule
                | IslandMode::CaptureReferences | IslandMode::CaptureReview | IslandMode::CaptureDetails | IslandMode::CapturePicker)))
            && window.hwnd().is_ok_and(|handle| handle.0 as isize == owner)
    })
}

/// 系统到期提醒仅在主面板快记录入时暂缓，避免用户开着纸笺中心工作台查看列表/月历时被永久吞掉到期提醒。
fn popup_reminder_deferred(app: &tauri::AppHandle, mode: IslandMode) -> bool {
    let Some(owner) = windowing::foreground_owner() else {
        return false;
    };
    app.webview_windows().iter().any(|(label, window)| {
        label == "main"
            && matches!(
                mode,
                IslandMode::Capture
                    | IslandMode::CaptureSchedule
                    | IslandMode::CaptureReferences
                    | IslandMode::CaptureReview
                    | IslandMode::CaptureDetails
                    | IslandMode::CapturePicker
            )
            && window.hwnd().is_ok_and(|handle| handle.0 as isize == owner)
    })
}

fn publish_mutation(
    app: &tauri::AppHandle,
    result: Result<Mutation, String>,
) -> Result<(), String> {
    let mutation = result?;
    notify_changes(app);
    mutation.error.map_or(Ok(()), Err)
}

fn emit_native_error(app: &tauri::AppHandle, message: String) {
    let _ = app.emit("native-error", serde_json::json!({"message": message}));
}

#[tauri::command]
async fn load_state(runtime: State<'_, Runtime>) -> Result<storage::AppData, String> {
    Ok(runtime.store.load_snapshot()?.data)
}

#[tauri::command]
fn get_system_idle_ms() -> u64 {
    windowing::system_idle_ms()
}

#[tauri::command]
fn get_runtime_status(runtime: State<'_, Runtime>) -> Result<RuntimeStatus, String> {
    Ok(runtime.status.lock().map_err(|_| "状态暂不可用")?.clone())
}

#[tauri::command]
fn get_calendar_preferences(runtime: State<'_, Runtime>) -> Result<CalendarPreferences, String> {
    Ok(runtime.store.load_snapshot()?.calendar_preferences)
}

#[tauri::command]
async fn calendar_preferences(
    show_lunar: Option<bool>,
    week_start: Option<WeekStart>,
    gan_zhi: Option<bool>,
    generation: Option<u64>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = app.state::<Runtime>();
        let _calendar = runtime
            .calendar_change
            .lock()
            .map_err(|_| "日历设置暂不可用")?;
        let snapshot = runtime.store.load_snapshot()?;
        if generation.is_some_and(|value| value != snapshot.generation) {
            return Err("数据已恢复，请重新打开日历设置。".into());
        }
        let saved = snapshot.calendar_preferences;
        let preferences = CalendarPreferences {
            show_lunar: show_lunar.unwrap_or(saved.show_lunar),
            week_start: week_start.unwrap_or(saved.week_start),
            gan_zhi: gan_zhi.unwrap_or(saved.gan_zhi),
            ..saved
        };
        calendar_window::validate(&preferences)?;
        publish_mutation(
            &app,
            runtime.store.apply(
                snapshot.generation,
                Operation::SetCalendarPreferences { preferences },
            ),
        )
    })
    .await
    .map_err(|error| format!("日历设置暂时无法更新：{error}"))?
}

#[tauri::command]
async fn migrate_legacy_lunar(
    show_lunar: bool,
    app: tauri::AppHandle,
    runtime: State<'_, Runtime>,
) -> Result<(), String> {
    let snapshot = runtime.store.load_snapshot()?;
    publish_mutation(
        &app,
        runtime.store.apply(
            snapshot.generation,
            Operation::ImportCalendarLunar { show_lunar },
        ),
    )
}

#[tauri::command]
fn get_due_reminders(runtime: State<'_, Runtime>) -> Result<Vec<DueReminder>, String> {
    runtime.store.due()
}

#[tauri::command]
async fn hide_reminders(app: tauri::AppHandle, only_if_empty: Option<bool>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = app.state::<Runtime>();
        let _creation = runtime.window_creation.lock().map_err(|_| "窗口暂不可用")?;
        // 与弹出共用串行窗口操作，刚到期的新提醒不随上一条一起收起。
        if only_if_empty.unwrap_or(false) && !runtime.store.due()?.is_empty() {
            return Ok(());
        }
        if let Some(window) = app.get_webview_window("reminders") {
            windowing::set_visible(&window, false)?;
            aux_windows::mark_aux_hidden(&app, "reminders");
        }
        Ok(())
    })
    .await
    .map_err(|error| format!("无法隐藏提醒窗口：{error}"))?
}

fn show_reminders(app: &tauri::AppHandle) -> Result<(), String> {
    let runtime = app.state::<Runtime>();
    let _creation = runtime.window_creation.lock().map_err(|_| "窗口暂不可用")?;
    let window = if let Some(window) = app.get_webview_window("reminders") {
        window
    } else {
        let appearance = runtime.store.window_appearance();
        tauri::WebviewWindowBuilder::new(
            app,
            "reminders",
            tauri::WebviewUrl::App("index.html?view=reminders".into()),
        )
        .title("悬笺 · 提醒")
        .decorations(false)
        .shadow(false)
        .inner_size(420.0, 460.0)
        .min_inner_size(360.0, 260.0)
        .center()
        .always_on_top(true)
        .focused(false)
        .visible(false)
        .background_color(appearance.paper()?)
        .initialization_script(appearance.initialization_script()?)
        .build()
        .map_err(|e| e.to_string())?
    };
    windowing::configure_app_frame(&window)?;
    apply_window_capture_exclusion(app, &window);
    windowing::set_visible(&window, true)?;
    aux_windows::mark_aux_visible(app, "reminders");
    let _ = app.emit("reminders-changed", ());
    Ok(())
}

#[tauri::command]
fn set_spirit_readout_mode(
    mode: windowing::SpiritReadoutMode,
    source: tauri::WebviewWindow,
    app: tauri::AppHandle,
    runtime: State<'_, Runtime>,
) -> Result<(), String> {
    if source.label() != "main" {
        return Ok(());
    }
    let current = {
        let mut state = runtime.window.lock().map_err(|_| "窗口状态暂不可用")?;
        if state.spirit_readout_mode == mode {
            return Ok(());
        }
        state.spirit_readout_mode = mode;
        if state.dock != "float" || state.mode != IslandMode::Compact || state.suppressed {
            return Ok(());
        }
        state.clone()
    };
    if let Some(window) = app.get_webview_window("main") {
        current.arrange(&window, false)?;
    }
    Ok(())
}

#[tauri::command]
fn set_island_mode(
    mode: IslandMode,
    activate: bool,
    dock: String,
    floating_shape_override: Option<FloatingIslandShape>,
    app: tauri::AppHandle,
    runtime: State<'_, Runtime>,
) -> Result<(), String> {
    if !matches!(dock.as_str(), "top" | "left" | "right" | "float") {
        return Err("不支持的停靠位置".to_string());
    }
    if matches!(mode, IslandMode::FloatMenu | IslandMode::FloatMenuPicker) && dock != "float" {
        return Err("只有悬笺球可以打开快捷菜单。".into());
    }
    if floating_shape_override.is_some_and(|shape| shape != FloatingIslandShape::Capsule
        || dock != "float" || mode != IslandMode::Compact)
    {
        return Err("自动形态仅适用于收起的悬笺球。".into());
    }
    let (current, changed) = {
        let mut state = runtime.window.lock().map_err(|_| "窗口状态暂不可用")?;
        let moved = state.mode != mode || state.dock != dock;
        let override_shape = if dock != "float" || !state.floating_auto_shape {
            None
        } else if mode == IslandMode::Compact {
            floating_shape_override
        } else {
            // 展开期间保留入口轮廓作为定位参考，下一次收起重新使用请求的形态。
            state.floating_shape_override
        };
        let changed = moved || state.suppressed || state.top_edge_revealed
            || state.floating_shape_override != override_shape;
        if moved || state.top_edge_revealed {
            state.reset_top_edge();
        }
        if moved {
            state.drag_cursor_start = None;
            state.paper_panel_detached = mode == IslandMode::Peek && dock == "float";
        }
        state.floating_shape_override = override_shape;
        state.mode = mode;
        state.dock = dock;
        if activate {
            state.manual_until = Instant::now() + Duration::from_secs(5);
            state.suppressed = false;
        }
        (state.clone(), changed)
    };
    runtime.window_changed.notify_one();
    if current.suppressed {
        runtime.backdrop.set_active(false, false);
        return Ok(());
    }
    let window = app.get_webview_window("main").ok_or("主窗口不可用")?;
    if current.mode != IslandMode::Compact || current.dock != "float" || current.suppressed {
        ball_tip::dismiss_for_window(&window);
    }
    if !changed {
        runtime.backdrop.set_active(current.backdrop_active(), false);
        if activate && !current.waiting_for_top_edge() && !window.is_focused().map_err(|e| e.to_string())? {
            windowing::activate_window(&window)?;
        }
        return Ok(());
    }
    let result = current.arrange(&window, activate);
    runtime.backdrop.set_active(current.backdrop_active(), true);
    result
}

#[tauri::command]
fn mark_top_edge_listener_ready(
    source: tauri::WebviewWindow,
    runtime: State<'_, Runtime>,
) -> Result<(), String> {
    if source.label() != "main" {
        return Err("只有纸笺岛可以确认顶边监听就绪。".into());
    }
    let mut state = runtime.window.lock().map_err(|_| "窗口状态暂不可用")?;
    state.top_edge_listener_ready = true;
    runtime.window_changed.notify_one();
    Ok(())
}

#[tauri::command]
fn ack_top_island_pointer(
    epoch: u32,
    source: tauri::WebviewWindow,
    runtime: State<'_, Runtime>,
) -> Result<bool, String> {
    if source.label() != "main" {
        return Err("只有纸笺岛可以确认鼠标位置。".into());
    }
    let origin = {
        let state = runtime.window.lock().map_err(|_| "窗口状态暂不可用")?;
        let Some(origin) = state.pending_top_pointer(epoch) else { return Ok(true) };
        origin
    };
    let moved_inside = windowing::cursor_position()
        .filter(|&point| point != origin)
        .is_some_and(|point| windowing::island_region_contains(&source, point) == Some(true));
    let mut state = runtime.window.lock().map_err(|_| "窗口状态暂不可用")?;
    if moved_inside && state.finish_top_pointer(epoch) {
        runtime.window_changed.notify_one();
    }
    Ok(state.pending_top_pointer(epoch).is_none())
}

#[tauri::command]
fn is_top_peek_pointer_outside(
    source: tauri::WebviewWindow,
    runtime: State<'_, Runtime>,
) -> Result<bool, String> {
    if source.label() != "main" {
        return Err("只有纸笺岛可以检查面板的鼠标位置。".into());
    }
    let is_top_peek = {
        let state = runtime.window.lock().map_err(|_| "窗口状态暂不可用")?;
        state.mode == IslandMode::Peek && state.dock == "top" && state.top_auto_hide
    };
    if !is_top_peek {
        return Ok(false);
    }
    Ok(windowing::cursor_position()
        .and_then(|point| windowing::island_region_contains(&source, point))
        == Some(false))
}

#[tauri::command]
async fn drag_floating_island(
    dx: f64,
    dy: f64,
    commit: bool,
    native_pointer: Option<DragPointer>,
    generation: u64,
    source: tauri::WebviewWindow,
    app: tauri::AppHandle,
) -> Result<(), String> {
    drag_desktop_surface(&app, &source, IslandMode::Compact, (dx, dy), commit, native_pointer, generation)
}

#[tauri::command]
async fn preview_paper_panel_size(
    size: Option<[u16; 2]>, dock: String, generation: u64,
    source: tauri::WebviewWindow, runtime: State<'_, Runtime>,
) -> Result<(), String> {
    let mut current = runtime.window.lock().map_err(|_| "窗口状态暂不可用")?.clone();
    if source.label() != "main" || current.mode != IslandMode::Peek || current.dock != dock
        || current.generation != Some(generation) || current.suppressed {
        return Err("纸笺面板已切换，请重新调整尺寸。".into());
    }
    if let Some([width, height]) = size {
        if !storage::ISLAND_PANEL_WIDTH_RANGE.contains(&width) || !storage::ISLAND_PANEL_HEIGHT_RANGE.contains(&height) {
            return Err("纸笺面板尺寸超出范围。".into());
        }
        current.island_panel_width = Some(width);
        current.island_panel_height = height;
    }
    current.arrange(&source, false)
}

#[tauri::command]
async fn drag_paper_panel(
    dx: f64,
    dy: f64,
    commit: bool,
    dock: String,
    native_pointer: Option<DragPointer>,
    generation: u64,
    source: tauri::WebviewWindow,
    app: tauri::AppHandle,
) -> Result<(), String> {
    if dock != "float" { return Err("只有从悬笺球打开的纸笺面板可以移动。".into()); }
    drag_desktop_surface(&app, &source, IslandMode::Peek, (dx, dy), commit, native_pointer, generation)
}

fn drag_desktop_surface(
    app: &tauri::AppHandle,
    source: &tauri::WebviewWindow,
    mode: IslandMode,
    (dx, dy): (f64, f64),
    commit: bool,
    native_pointer: Option<DragPointer>,
    generation: u64,
) -> Result<(), String> {
    if source.label() != "main" || !dx.is_finite() || !dy.is_finite() {
        return Err("无法从此窗口移动桌面入口。".into());
    }
    let runtime = app.state::<Runtime>();
    ensure_not_restoring(&runtime)?;
    // HWND 需要主线程响应。按下鼠标时主线程也可能正在关闭标题提示并等待窗口锁。
    if native_pointer == Some(DragPointer::Start) || mode == IslandMode::Compact {
        ball_tip::dismiss_for_window(source);
    }
    let pointer_start = if native_pointer == Some(DragPointer::Start) {
        windowing::drag_cursor_start(source)
    } else {
        None
    };
    let (current, cursor_start) = {
        let mut window = runtime.window.lock().map_err(|_| "窗口状态暂不可用")?;
        if window.dock != "float" || mode != window.mode {
            return Err(if mode == IslandMode::Peek { "只有从悬笺球打开的纸笺面板可以移动。" }
                else { "只有收起的悬笺球可以移动。" }.into());
        }
        if window.generation != Some(generation) || window.suppressed {
            return Err("桌面入口状态已变化，请重新打开后再拖动。".into());
        }
        if native_pointer == Some(DragPointer::Start) {
            window.drag_cursor_start = pointer_start.filter(|_| window.floating_cross_monitor);
            return Ok(());
        }
        let use_cursor = window.floating_cross_monitor && native_pointer == Some(DragPointer::Move);
        let cursor_start = if use_cursor { window.drag_cursor_start } else { None };
        if commit || native_pointer == Some(DragPointer::Cancel) { window.drag_cursor_start = None; }
        (window.clone(), cursor_start)
    };
    if native_pointer == Some(DragPointer::Cancel) || (commit && dx == 0.0 && dy == 0.0 && cursor_start.is_none()) {
        return current.arrange(source, false);
    }
    let drag = windowing::FloatingDrag {
        mode, selected: current.placement_monitors(), cross_monitor: current.floating_cross_monitor,
        panel_width: current.island_panel_width.unwrap_or_else(|| storage::default_panel_width(&current.dock)),
        panel_height: current.island_panel_height, panel_position: current.paper_panel_position.filter(|_| current.paper_panel_detached),
        ball_position: current.floating_position, ball_size: current.floating_size, shape: current.active_floating_shape(),
        outer_accessory: current.spirit_outer_accessory,
        readout_mode: current.spirit_readout_mode,
        cursor_start,
    };
    let (position, monitor) = windowing::drag_floating_surface(source, &drag, dx, dy)?;
    runtime.backdrop.notify_geometry_changed();
    if commit {
        let operation = if mode == IslandMode::Peek {
            Operation::SetPaperPanelPosition { position, dock: current.dock, monitor }
        } else {
            Operation::SetFloatingIslandPosition { position, monitor }
        };
        let result = runtime.store.apply(generation, operation)?;
        refresh_window_settings(app, &result.snapshot, true);
        if result.applied { notify_changes(app); }
        if let Some(error) = result.error { return Err(error); }
    }
    Ok(())
}

#[tauri::command]
fn get_monitors(app: tauri::AppHandle) -> Result<Vec<MonitorChoice>, String> {
    let window = app.get_webview_window("main").ok_or("主窗口不可用")?;
    let (monitors, primary) = windowing::connected_monitors(&window)?;
    Ok(monitors
        .iter()
        .enumerate()
        .map(|(index, monitor)| {
            let id = windowing::monitor_id(monitor);
            MonitorChoice {
                primary: primary.as_deref() == Some(&id),
                id,
                name: format!("显示器 {}", index + 1),
                width: monitor.size().width,
                height: monitor.size().height,
                scale_factor: monitor.scale_factor(),
            }
        })
        .collect())
}

#[tauri::command]
async fn choose_capture_file(source: tauri::WebviewWindow) -> Result<Option<String>, String> {
    if !matches!(source.label(), "main" | "workbench") {
        return Err("请从纸笺岛快记或纸笺中心选择文件。".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let owner = source.hwnd().map_err(|error| error.to_string())?.0;
        native_io::choose_capture_file(owner)
    })
    .await
    .map_err(|_| "无法选择文件。".to_owned())?
}

#[tauri::command]
async fn open_markdown_link(source: tauri::WebviewWindow, target: String) -> Result<(), String> {
    if !matches!(source.label(), "workbench" | "main") && !source.label().starts_with("note-") {
        return Err("请从纸笺正文打开链接。".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let owner = source.hwnd().map_err(|error| error.to_string())?.0;
        native_io::open_capture_reference(owner, storage::CaptureReference::Url { target })
    })
    .await
    .map_err(|_| "无法打开正文链接。".to_owned())?
}

#[tauri::command]
async fn open_entry_reference(
    source: tauri::WebviewWindow,
    app: tauri::AppHandle,
    entry_id: String,
    index: usize,
    target: String,
    generation: u64,
) -> Result<(), String> {
    if source.label() != "workbench" {
        return Err("请从纸笺中心纸笺打开引用。".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = app.state::<Runtime>();
        ensure_not_restoring(&runtime)?;
        let reference = runtime.store.entry_reference(generation, &entry_id, index, &target)?;
        let owner = source.hwnd().map_err(|error| error.to_string())?.0;
        native_io::open_capture_reference(owner, reference)
    })
    .await
    .map_err(|_| "无法打开引用。".to_owned())?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MissingReference {
    entry_id: String,
    index: usize,
    target: String,
}

#[tauri::command]
async fn find_missing_file_references(generation: u64, source: tauri::WebviewWindow, app: tauri::AppHandle)
    -> Result<Vec<MissingReference>, String> {
    if source.label() != "workbench" { return Err("请在纸笺中心检查外部文件引用。".into()); }
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = app.state::<Runtime>();
        ensure_not_restoring(&runtime)?;
        let snapshot = runtime.store.load_snapshot()?;
        if snapshot.generation != generation { return Err("资料库已切换，请重新检查。".into()); }
        let mut missing = Vec::new();
        for item in snapshot.data.items.iter().filter(|item| !item.trashed) {
            for (index, reference) in item.references.iter().enumerate() {
                let storage::CaptureReference::File { target } = reference else { continue };
                if !std::path::Path::new(target).is_file() {
                    missing.push(MissingReference { entry_id: item.id.clone(), index, target: target.clone() });
                }
            }
        }
        Ok(missing)
    }).await.map_err(|_| "无法检查外部文件引用。".to_owned())?
}

#[tauri::command]
async fn export_backup(
    rescue: Option<bool>,
    source: tauri::WebviewWindow,
    app: tauri::AppHandle,
) -> Result<Option<String>, String> {
    let rescue = rescue.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        let owner = source.hwnd().map_err(|error| error.to_string())?.0;
        let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S-%3f");
        let name = if rescue {
            format!("悬笺救援-{stamp}.json")
        } else {
            format!("悬笺完整备份-{stamp}.zip")
        };
        let Some(path) = native_io::choose_backup(owner, Some(&name))? else {
            return Ok(None);
        };
        let draft_result = flush_editors(&app, None);
        if !rescue {
            draft_result?;
            aux_windows::persist_note_geometry(&app, true)?;
        }
        app.state::<Runtime>()
            .store
            .export_snapshot(&path, rescue)
            .map(Some)
    })
    .await
    .map_err(|error| format!("无法导出备份：{error}"))?
}

#[tauri::command]
async fn export_trial_package(source: tauri::WebviewWindow) -> Result<Option<String>, String> {
    if source.label() != "workbench" {
        return Err("请从纸笺中心的设置导出部署包。".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let owner = source.hwnd().map_err(|_| "无法打开部署包保存窗口。")?.0;
        let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
        let name = format!("悬笺-{}-Windows-x64-部署包-{stamp}.zip", env!("CARGO_PKG_VERSION"));
        let Some(path) = native_io::choose_trial_package(owner, &name)? else {
            return Ok(None);
        };
        trial_package::export(&path)?;
        Ok(Some(path.to_string_lossy().into_owned()))
    })
    .await
    .map_err(|_| "无法生成部署包。".to_owned())?
}

#[tauri::command]
async fn preview_backup(
    source: tauri::WebviewWindow,
    app: tauri::AppHandle,
) -> Result<Option<SelectedBackup>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let owner = source.hwnd().map_err(|error| error.to_string())?.0;
        let Some(path) = native_io::choose_backup(owner, None)? else {
            return Ok(None);
        };
        flush_editors(&app, None)?;
        aux_windows::persist_note_geometry(&app, true)?;
        let preview = app.state::<Runtime>().store.preview_backup(&path)?;
        Ok(Some(SelectedBackup {
            path: path.to_string_lossy().into_owned(),
            preview,
        }))
    })
    .await
    .map_err(|error| format!("无法预览备份：{error}"))?
}

#[derive(Serialize)]
struct SelectedBackup {
    path: String,
    #[serde(flatten)]
    preview: BackupPreview,
}

#[tauri::command]
fn library_info(runtime: State<'_, Runtime>) -> Result<LibraryInfo, String> {
    runtime.store.library_info()
}

#[tauri::command]
async fn open_library_directory(source: tauri::WebviewWindow, app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let info = app.state::<Runtime>().store.library_info()?;
        let owner = source.hwnd().map_err(|error| error.to_string())?.0;
        native_io::open_library_directory(owner, std::path::Path::new(&info.active_path))
    }).await.map_err(|_| "无法打开数据目录。".to_owned())?
}

#[tauri::command]
async fn open_directory_path(
    directory: String,
    source: tauri::WebviewWindow,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = std::path::PathBuf::from(directory.trim());
        if !path.is_dir() {
            return Err("目标目录不存在或无法访问。".into());
        }
        let owner = source.hwnd().map_err(|error| error.to_string())?.0;
        native_io::open_library_directory(owner, &path)
    })
    .await
    .map_err(|_| "无法打开指定目录。".to_owned())?
}

#[tauri::command]
async fn export_markdown_vault(
    target_dir: Option<String>,
    source: tauri::WebviewWindow,
    app: tauri::AppHandle,
) -> Result<Option<markdown_export::MarkdownExportResult>, String> {
    let from_quick_find = source.label() == quick_find::LABEL;
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = app.state::<Runtime>();
        ensure_not_restoring(&runtime)?;
        flush_editors(&app, None)?;
        let destination = match target_dir {
            Some(raw) if !raw.trim().is_empty() => std::path::PathBuf::from(raw.trim()),
            _ => {
                let owner = if from_quick_find {
                    // 置顶的全局命令面板会遮挡系统目录选择器，先同步收起再弹出对话框。
                    quick_find::close_for_dialog(&app);
                    std::ptr::null_mut()
                } else {
                    source.hwnd().map_err(|error| error.to_string())?.0
                };
                let Some(chosen) = native_io::choose_directory(owner, "选择导出 Markdown 文件夹的位置")? else {
                    return Ok(None);
                };
                chosen
            }
        };
        let snapshot = runtime.store.load_snapshot()?;
        let active_dir = runtime.store.active_directory()?;
        let exported = markdown_export::export_snapshot_to_markdown(&snapshot, &active_dir, &destination)?;
        if from_quick_find {
            let _ = native_io::open_library_directory(std::ptr::null_mut(), std::path::Path::new(&exported.directory));
        }
        Ok(Some(exported))
    })
    .await
    .map_err(|_| "导出 Markdown 文件夹失败。".to_owned())?
}

#[tauri::command]
async fn search_entries_fts(
    query: String,
    include_archived: bool,
    limit: Option<usize>,
    app: tauri::AppHandle,
) -> Result<Vec<search_index::FtsSearchHit>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = app.state::<Runtime>();
        let snapshot = runtime.store.load_snapshot()?;
        let active_dir = runtime.store.active_directory()?;
        runtime
            .search_index
            .search(&active_dir, &snapshot, &query, include_archived, limit.unwrap_or(40))
    })
    .await
    .map_err(|_| "全文检索暂时不可用。".to_owned())?
}

#[tauri::command]
async fn preview_library(
    rollback: bool,
    source: tauri::WebviewWindow,
    app: tauri::AppHandle,
) -> Result<Option<LibraryPreview>, String> {
    if source.label() != "workbench" {
        return Err("请在偏好设置中切换数据目录。".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = app.state::<Runtime>();
        ensure_not_restoring(&runtime)?;
        if rollback {
            return runtime.store.preview_library_rollback().map(Some);
        }
        let owner = source.hwnd().map_err(|error| error.to_string())?.0;
        let Some(path) = native_io::choose_library(owner)? else {
            return Ok(None);
        };
        runtime.store.preview_library(&path).map(Some)
    }).await.map_err(|_| "无法预览数据目录。".to_owned())?
}

#[tauri::command]
async fn switch_library(token: u64, source: tauri::WebviewWindow, app: tauri::AppHandle) -> Result<Mutation, String> {
    if source.label() != "workbench" {
        return Err("请在偏好设置中切换数据目录。".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        replace_data(&app, true, |runtime| runtime.store.switch_library(token))
    }).await.map_err(|_| "无法切换数据目录。".to_owned())?
}

#[tauri::command]
async fn restore_backup(
    path: String,
    generation: u64,
    expected_revision: u64,
    app: tauri::AppHandle,
) -> Result<Mutation, String> {
    tauri::async_runtime::spawn_blocking(move || {
        replace_data(&app, false, |runtime| runtime.store.restore_backup(
            std::path::Path::new(&path),
            generation,
            expected_revision,
        ))
    })
    .await
    .map_err(|error| format!("无法恢复备份：{error}"))?
}

fn replace_data(
    app: &tauri::AppHandle,
    save_positions: bool,
    change: impl FnOnce(&Runtime) -> Result<Snapshot, String>,
) -> Result<Mutation, String> {
    let runtime = app.state::<Runtime>();
    let _lifecycle = runtime
        .lifecycle
        .try_lock()
        .map_err(|_| "正在退出或恢复数据，请稍后。")?;
    let ticket = FLUSH_TICKET.fetch_add(1, Ordering::Relaxed);
    *runtime
        .restoring
        .lock()
        .map_err(|_| "数据恢复状态暂不可用")? = Some(ticket);
    let _restoring = RestoreGuard { app, ticket };
    flush_editors(app, Some(ticket))?;
    let _calendar = runtime
        .calendar_change
        .lock()
        .map_err(|_| "日历设置暂不可用")?;
    if save_positions && runtime.store.load_snapshot().is_ok() {
        aux_windows::persist_note_geometry(app, true)?;
    }
    let mut dirty_positions = runtime
        .note_geometry
        .lock()
        .map_err(|_| "窗口位置暂不可用")?;
    let mut workbench_request = runtime
        .workbench_request
        .lock()
        .map_err(|_| "纸笺中心请求暂不可用")?;
    let (mut snapshot, entry_edits) = {
        let mut claims = runtime.entry_edit_claims.lock().map_err(|_| "编辑状态暂不可用")?;
        runtime.search_index.close();
        let snapshot = change(&runtime)?;
        let entry_edits = claims.sync_generation(snapshot.generation).then(|| claims.snapshot());
        (snapshot, entry_edits)
    };
    dirty_positions.clear();
    *workbench_request = None;
    drop(workbench_request);
    drop(dirty_positions);
    if let Some(entry_edits) = entry_edits {
        edit_claims::emit_owners(app, entry_edits);
    }
    if let Ok(mut window) = runtime.window.lock() {
        window.floating_shape_override = None;
    }
    refresh_window_settings(app, &snapshot, true);
    if let Err(message) = aux_windows::restore_notes(app, true) {
        emit_native_error(app, message);
    }
    if let Some(window) = app.get_webview_window("reminders") {
        if let Err(message) = windowing::set_visible(&window, false) {
            emit_native_error(app, message);
        } else {
            aux_windows::mark_aux_hidden(app, "reminders");
        }
    }
    notify_changes(app);
    let _ = app.emit("focus-changed", ());
    snapshot.clear_entry_history();
    Ok(Mutation {
        snapshot,
        error: None,
        applied: true,
    })
}

#[tauri::command]
fn get_autostart(runtime: State<'_, Runtime>) -> Result<native_io::AutostartStatus, String> {
    native_io::autostart_status(&runtime.directory)
}

#[tauri::command]
fn set_autostart(
    enabled: bool,
    source: tauri::WebviewWindow,
    runtime: State<'_, Runtime>,
) -> Result<native_io::AutostartStatus, String> {
    if source.label() != "workbench" {
        return Err("请在纸笺中心设置开机启动。".into());
    }
    native_io::set_autostart(&runtime.directory, enabled)
}

#[tauri::command]
async fn focus_control(
    action: String,
    entry_id: Option<String>,
    duration_seconds: Option<u32>,
    minutes: Option<u32>,
    generation: Option<u64>,
    app: tauri::AppHandle,
    runtime: State<'_, Runtime>,
) -> Result<Mutation, String> {
    if matches!(action.as_str(), "start" | "resume") {
        runtime.sales_license.require_write()?;
    }
    if duration_seconds.is_some_and(|seconds| seconds % 60 != 0) {
        return Err("专注时长按分钟设置。".into());
    }
    let minutes = minutes.or(duration_seconds.map(|seconds| seconds / 60));
    let generation = match generation {
        Some(value) => value,
        None => runtime.store.load_snapshot()?.generation,
    };
    let mut mutation = runtime.store.apply(
        generation,
        Operation::SetFocus {
            action,
            entry_id,
            minutes,
        },
    )?;
    let _ = app.emit("focus-changed", ());
    notify_changes(&app);
    mutation.snapshot.clear_entry_history();
    Ok(mutation)
}

#[tauri::command]
fn get_focus(runtime: State<'_, Runtime>) -> Result<Option<repository::Focus>, String> {
    Ok(runtime.store.load_snapshot()?.focus)
}

#[tauri::command]
fn register_draft_editor(
    source: tauri::WebviewWindow,
    app: tauri::AppHandle,
    runtime: State<'_, Runtime>,
) -> Result<(), String> {
    let label = source.label();
    if matches!(label, "main" | "workbench") || label.starts_with("note-") {
        runtime
            .draft_editors
            .lock()
            .map_err(|_| "草稿窗口暂不可用")?
            .insert(label.into());
        let restoring = runtime
            .restoring
            .lock()
            .map_err(|_| "数据恢复状态暂不可用")?;
        if let Some(ticket) = *restoring {
            app.emit_to(
                label,
                "request-app-flush",
                serde_json::json!({"ticket": ticket, "freeze": true}),
            )
            .map_err(|error| format!("无法同步恢复状态：{error}"))?;
        }
    }
    Ok(())
}

#[tauri::command]
fn ack_app_flush(
    ticket: u64,
    ok: bool,
    source: tauri::WebviewWindow,
    runtime: State<'_, Runtime>,
) -> Result<(), String> {
    let mut flush = runtime.flush.lock().map_err(|_| "草稿保存暂不可用")?;
    if let Some(request) = flush.as_mut() {
        if request.ticket == ticket && request.wait_for.remove(source.label()) {
            request.failed |= !ok;
            runtime.flush_received.notify_all();
        }
    }
    Ok(())
}

fn flush_editors(app: &tauri::AppHandle, freeze_ticket: Option<u64>) -> Result<(), String> {
    let runtime = app.state::<Runtime>();
    let editors = runtime
        .draft_editors
        .lock()
        .map_err(|_| "草稿窗口暂不可用")?
        .iter()
        .filter(|label| app.get_webview_window(label).is_some())
        .cloned()
        .collect::<BTreeSet<_>>();
    let ticket = freeze_ticket.unwrap_or_else(|| FLUSH_TICKET.fetch_add(1, Ordering::Relaxed));
    let mut flush = runtime.flush.lock().map_err(|_| "草稿保存暂不可用")?;
    if flush.is_some() {
        return Err("正在保存其他窗口的草稿，请稍后。".into());
    }
    *flush = Some(FlushRequest {
        ticket,
        wait_for: editors.clone(),
        failed: false,
    });
    drop(flush);
    for label in editors {
        if let Err(error) = app.emit_to(
            label,
            "request-app-flush",
            serde_json::json!({"ticket":ticket, "freeze":freeze_ticket.is_some()}),
        ) {
            *runtime.flush.lock().map_err(|_| "草稿保存暂不可用")? = None;
            return Err(format!("无法通知编辑窗口保存草稿：{error}"));
        }
    }
    let flush = runtime.flush.lock().map_err(|_| "草稿保存暂不可用")?;
    let (mut flush, _) = runtime
        .flush_received
        .wait_timeout_while(flush, Duration::from_secs(4), |state| {
            state
                .as_ref()
                .is_some_and(|request| !request.failed && !request.wait_for.is_empty())
        })
        .map_err(|_| "草稿保存暂不可用")?;
    let request = flush.take().ok_or("草稿保存状态已变化。")?;
    if request.failed || !request.wait_for.is_empty() {
        return Err("有窗口未能保存草稿，请检查后重试。".into());
    }
    Ok(())
}

fn exit_inner(app: &tauri::AppHandle) -> Result<(), String> {
    let runtime = app.state::<Runtime>();
    let _lifecycle = runtime
        .lifecycle
        .try_lock()
        .map_err(|_| "正在退出或恢复数据，请稍后。")?;
    flush_editors(app, None)?;
    if runtime.store.load_snapshot().is_err() {
        // 数据损坏使应用保持只读，此时没有打开的工作快照可被退出覆盖。
        app.exit(0);
        return Ok(());
    }
    aux_windows::persist_note_geometry(app, true)?;
    publish_mutation(app, runtime.store.pause_focus_on_suspend())?;
    let snapshot = runtime.store.load_snapshot()?;
    if snapshot.saved_revision < snapshot.revision || snapshot.save_error.is_some() {
        return Err("仍有内容未保存，请重试保存或使用救援导出。".into());
    }
    runtime.search_index.close();
    runtime.backdrop.shutdown();
    app.exit(0);
    Ok(())
}

#[tauri::command]
async fn exit_app(app: tauri::AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || exit_inner(&app))
        .await
        .map_err(|error| format!("退出未完成：{error}"))?
}

fn request_open(app: &tauri::AppHandle) {
    // 窗口就绪前也保留一次请求，尺寸和焦点由快记完成草稿检查后再更改。
    app.state::<Runtime>().capture_requested.store(true, Ordering::Relaxed);
    let _ = app.emit_to("main", "capture-requested", ());
}

fn request_toggle_island(app: &tauri::AppHandle) {
    let runtime = app.state::<Runtime>();
    if let Ok(mut state) = runtime.window.lock() {
        state.manual_until = Instant::now() + Duration::from_secs(5);
        state.suppressed = false;
    }
    let _ = app.emit_to("main", "toggle-island-requested", ());
}

#[tauri::command]
fn take_capture_request(
    source: tauri::WebviewWindow,
    runtime: State<'_, Runtime>,
) -> Result<bool, String> {
    if source.label() != "main" {
        return Err("只有纸笺岛可以接收快速记录请求。".into());
    }
    Ok(runtime.capture_requested.swap(false, Ordering::Relaxed))
}

#[derive(Default)]
struct TopEdgeDwell {
    armed: bool,
    since: Option<Instant>,
}

impl TopEdgeDwell {
    fn reached(&mut self, inside: Option<bool>, now: Instant) -> bool {
        match inside {
            Some(false) => {
                self.armed = true;
                self.since = None;
                false
            }
            Some(true) if self.armed => {
                let since = *self.since.get_or_insert(now);
                if now.saturating_duration_since(since) < Duration::from_millis(250) {
                    return false;
                }
                *self = Self::default();
                true
            }
            _ => {
                self.since = None;
                false
            }
        }
    }
}

fn reveal_top_edge(window: &tauri::WebviewWindow, epoch: u32, zone: windowing::TopEdgeZone) {
    let main = window.clone();
    if let Err(error) = window.run_on_main_thread(move || {
        let app = main.app_handle();
        let runtime = app.state::<Runtime>();
        if ensure_not_restoring(&runtime).is_err() {
            return;
        }
        let current = {
            let Ok(mut state) = runtime.window.lock() else { return };
            if state.top_edge_epoch != epoch || !state.watching_top_edge()
                || windowing::top_edge_zone(&main, state.monitor.as_deref(), state.island_width).ok() != Some(zone)
                || (state.hide_fullscreen
                    && windowing::fullscreen_on_selected(&main, state.monitor.as_deref()))
                || windowing::top_auto_hide_bar(&main, state.monitor.as_deref())
            {
                return;
            }
            let Some(origin) = zone.cursor_in_zone() else { return };
            state.top_edge_revealed = true;
            state.top_pointer_origin = Some(origin);
            state.clone()
        };
        let _ = main.emit_to("main", "top-island-revealed", epoch);
        if let Err(message) = current.arrange(&main, false) {
            if let Ok(mut state) = runtime.window.lock() {
                if state.top_edge_epoch == epoch && state.top_edge_revealed {
                    state.reset_top_edge();
                }
            }
            emit_native_error(app, message);
        } else {
            runtime.backdrop.set_active(current.backdrop_active(), true);
        }
        runtime.window_changed.notify_one();
    }) {
        emit_native_error(window.app_handle(), error.to_string());
    }
}

fn check_top_pointer_departure(window: &tauri::WebviewWindow, runtime: &Runtime, state: &WindowState) {
    let Some(origin) = state.top_pointer_origin else { return };
    let Some(point) = windowing::cursor_position().filter(|&point| point != origin) else { return };
    if windowing::island_region_contains(window, point) != Some(false) {
        return;
    }
    let send = runtime.window.lock().is_ok_and(|mut current| current.finish_top_pointer(state.top_edge_epoch));
    if send {
        let _ = window.emit_to("main", "top-island-pointer-left", state.top_edge_epoch);
    }
}

fn refresh_island_display(
    app: &tauri::AppHandle,
    window: &tauri::WebviewWindow,
    fingerprint: &mut String,
) {
    let runtime = app.state::<Runtime>();
    let Ok(previous) = runtime.window.lock().map(|state| state.clone()) else { return };
    let fullscreen = previous.hide_fullscreen && Instant::now() > previous.manual_until
        && windowing::fullscreen_on_placement(window, &previous.placement_monitors());
    let blocked = previous.dock == "top" && previous.top_auto_hide && !previous.edge_strip
        && windowing::top_auto_hide_bar(window, previous.monitor.as_deref());
    let new_fingerprint = windowing::screen_fingerprint(window);
    let screens_changed = *fingerprint != new_fingerprint;
    let (current, changed) = {
        let Ok(mut state) = runtime.window.lock() else { return };
        if state.monitor != previous.monitor || state.dock != previous.dock
            || state.placement_monitors() != previous.placement_monitors()
            || state.top_auto_hide != previous.top_auto_hide || state.edge_strip != previous.edge_strip
            || state.hide_fullscreen != previous.hide_fullscreen
        {
            return;
        }
        let suppressed = fullscreen && Instant::now() > state.manual_until;
        let changed = state.suppressed != suppressed || state.top_auto_hide_blocked != blocked;
        state.suppressed = suppressed;
        state.top_auto_hide_blocked = blocked;
        if changed || screens_changed {
            state.reset_top_edge();
        }
        (state.clone(), changed)
    };
    update_top_edge_status(app, blocked);
    if (changed || screens_changed) && (!current.suppressed || changed) {
        if current.suppressed {
            ball_tip::dismiss_for_window(window);
        }
        if let Err(message) = current.arrange(window, false) {
            emit_native_error(app, message);
        }
        runtime.backdrop.set_active(current.backdrop_active(), true);
    }
    if screens_changed {
        *fingerprint = new_fingerprint;
        let _ = app.emit("monitors-changed", ());
        if let Err(message) = aux_windows::restore_notes(app, true) {
            emit_native_error(app, message);
        }
    }
}

fn watch_island_window(app: tauri::AppHandle) {
    let runtime = app.state::<Runtime>();
    let mut fingerprint = String::new();
    let mut next_refresh = Instant::now();
    let mut target = None;
    let mut dwell = TopEdgeDwell::default();
    loop {
        let Some(window) = app.get_webview_window("main") else { break };
        let now = Instant::now();
        if now >= next_refresh {
            refresh_island_display(&app, &window, &mut fingerprint);
            next_refresh = now + Duration::from_millis(800);
        }
        let Ok(current) = runtime.window.lock().map(|state| state.clone()) else { break };
        if current.watching_top_edge() {
            if !target.is_some_and(|(epoch, _)| epoch == current.top_edge_epoch) {
                dwell = TopEdgeDwell::default();
                target = windowing::top_edge_zone(&window, current.monitor.as_deref(), current.island_width)
                    .ok().map(|zone| (current.top_edge_epoch, zone));
            }
            if let Some((epoch, zone)) = target {
                if dwell.reached(zone.cursor_inside(), Instant::now()) {
                    reveal_top_edge(&window, epoch, zone);
                }
            }
        } else {
            target = None;
            check_top_pointer_departure(&window, &runtime, &current);
        }
        let Ok(state) = runtime.window.lock() else { break };
        let mut timeout = next_refresh.saturating_duration_since(Instant::now());
        if state.watching_top_edge() {
            timeout = timeout.min(Duration::from_millis(50));
        } else if state.top_pointer_origin.is_some() {
            // 首次鼠标移动交给 WebView 之前，只检查露出的窗口轮廓。
            timeout = timeout.min(Duration::from_millis(100));
        }
        if runtime.window_changed.wait_timeout(state, timeout).is_err() {
            break;
        }
    }
}

#[cfg(test)]
mod top_edge_tests {
    use super::*;

    #[test]
    fn staying_at_the_edge_while_hiding_does_not_immediately_reveal_again() {
        let now = Instant::now();
        let at = |ms| now + Duration::from_millis(ms);
        let mut dwell = TopEdgeDwell::default();
        assert!(!dwell.reached(Some(true), at(0)));
        assert!(!dwell.reached(Some(true), at(400)));
        assert!(!dwell.reached(Some(false), at(500)));
        assert!(!dwell.reached(Some(true), at(510)));
        assert!(!dwell.reached(Some(false), at(550)));
        assert!(!dwell.reached(Some(true), at(600)));
        assert!(!dwell.reached(Some(true), at(849)));
        assert!(dwell.reached(Some(true), at(850)));
        assert!(!dwell.reached(Some(true), at(1200)));
    }
}

fn data_directory() -> Result<PathBuf, String> {
    let mut args = std::env::args().skip(1);
    let mut directory = None;
    while let Some(arg) = args.next() {
        if arg == "--data-dir" {
            directory = Some(PathBuf::from(
                args.next().ok_or("--data-dir 后需要数据目录")?,
            ));
        } else {
            return Err(format!("不认识启动参数：{arg}"));
        }
    }
    let directory = match directory {
        Some(path) => path,
        None => std::env::current_exe()
            .map_err(|e| e.to_string())?
            .parent()
            .ok_or("无法确定程序目录")?
            .join("data"),
    };
    if directory.is_absolute() {
        Ok(directory)
    } else {
        Ok(std::env::current_dir()
            .map_err(|e| e.to_string())?
            .join(directory))
    }
}

fn start_shortcut_thread(app: tauri::AppHandle) {
    let shortcut_app = app.clone();
    if std::thread::Builder::new().name("edgenote-shortcuts".into()).spawn(move || unsafe {
        let app = shortcut_app;
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
            RegisterHotKey, UnregisterHotKey, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT,
        };
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetMessageW, MSG, WM_HOTKEY};
        const CAPTURE_HOTKEY: usize = 1;
        const QUICK_FIND_HOTKEY: usize = 2;
        const TOGGLE_ISLAND_HOTKEY: usize = 3;
        const CLICK_THROUGH_HOTKEY: usize = 4;
        let modifiers = MOD_ALT | MOD_CONTROL | MOD_NOREPEAT;
        let registered = RegisterHotKey(std::ptr::null_mut(), CAPTURE_HOTKEY as i32, modifiers, 0x4E) != 0;
        let quick_find_registered = RegisterHotKey(std::ptr::null_mut(), QUICK_FIND_HOTKEY as i32, modifiers, 0x46) != 0;
        let toggle_island_registered = RegisterHotKey(std::ptr::null_mut(), TOGGLE_ISLAND_HOTKEY as i32, modifiers, 0x49) != 0;
        let click_through_registered = RegisterHotKey(std::ptr::null_mut(), CLICK_THROUGH_HOTKEY as i32, modifiers, 0x50) != 0;
        if let Ok(mut status) = app.state::<Runtime>().status.lock() {
            status.shortcut_registered = registered;
            status.quick_find_shortcut_registered = quick_find_registered;
            status.toggle_island_shortcut_registered = toggle_island_registered;
            status.click_through_shortcut_registered = click_through_registered;
        }
        let _ = app.emit("runtime-status-changed", ());
        if !registered {
            emit_native_error(&app, "Ctrl+Alt+N 已被其他程序使用，可继续从边缘或托盘打开悬笺。".into());
        }
        if !quick_find_registered {
            emit_native_error(&app, "Ctrl+Alt+F 已被其他程序使用，可从托盘或纸笺中心打开全局快速定位。".into());
        }
        if !registered && !quick_find_registered && !toggle_island_registered && !click_through_registered {
            return;
        }
        let mut message: MSG = std::mem::zeroed();
        while GetMessageW(&mut message, std::ptr::null_mut(), 0, 0) > 0 {
            if message.message == WM_HOTKEY {
                match message.wParam {
                    CAPTURE_HOTKEY if registered => request_open(&app),
                    QUICK_FIND_HOTKEY if quick_find_registered => quick_find::request_open(&app),
                    TOGGLE_ISLAND_HOTKEY if toggle_island_registered => request_toggle_island(&app),
                    CLICK_THROUGH_HOTKEY if click_through_registered => {
                        let next = !app.state::<Runtime>().window.lock().is_ok_and(|s| s.click_through);
                        if let Err(err) = apply_click_through(&app, next) {
                            emit_native_error(&app, err);
                        }
                    }
                    _ => {}
                }
            }
        }
        if registered {
            UnregisterHotKey(std::ptr::null_mut(), CAPTURE_HOTKEY as i32);
        }
        if quick_find_registered {
            UnregisterHotKey(std::ptr::null_mut(), QUICK_FIND_HOTKEY as i32);
        }
        if toggle_island_registered {
            UnregisterHotKey(std::ptr::null_mut(), TOGGLE_ISLAND_HOTKEY as i32);
        }
        if click_through_registered {
            UnregisterHotKey(std::ptr::null_mut(), CLICK_THROUGH_HOTKEY as i32);
        }
    }).is_err() {
        emit_native_error(&app, "无法启动全局快捷键，可从托盘打开快速记录和全局快速定位。".into());
    }
}

pub fn run() {
    let directory = match data_directory() {
        Ok(path) => path,
        Err(error) => {
            eprintln!("{error}");
            return;
        }
    };
    let store = Repository::new(directory.clone());
    let sales_license = sales_license::SalesLicense::load(&directory);
    let deployment_receipt = std::env::var_os("EDGENOTE_INSTALL_READY_FILE").map(PathBuf::from);
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            request_open(app)
        }))
        .manage(Runtime {
            store,
            search_index: search_index::SearchIndex::default(),
            sales_license,
            directory,
            status: Mutex::new(RuntimeStatus::default()),
            tray_checks: Mutex::new(None),
            window_creation: Mutex::new(()),
            workbench_request: Mutex::new(None),
            capture_requested: AtomicBool::new(false),
            quick_find_session: Mutex::new(None),
            note_geometry: Mutex::new(BTreeMap::new()),
            hidden_aux_since: Mutex::new(BTreeMap::new()),
            calendar_change: Mutex::new(()),
            entry_edit_claims: Mutex::default(),
            draft_editors: Mutex::new(BTreeSet::new()),
            flush: Mutex::new(None),
            flush_received: Condvar::new(),
            lifecycle: Mutex::new(()),
            restoring: Mutex::new(None),
            window_changed: Condvar::new(),
            backdrop: backdrop::BackdropController::default(),
            window: Mutex::new(WindowState {
                mode: IslandMode::Compact,
                generation: None,
                dock: "top".into(),
                monitor: None,
                floating_cross_monitor: false,
                floating_monitor: None,
                paper_panel_monitor: None,
                drag_cursor_start: None,
                island_width: DEFAULT_ISLAND_WIDTH,
                island_side_length: DEFAULT_ISLAND_SIDE_LENGTH,
                island_panel_height: DEFAULT_ISLAND_PANEL_HEIGHT,
                island_panel_width: None,
                paper_panel_position: None,
                paper_panel_detached: false,
                floating_position: None,
                floating_size: DEFAULT_FLOATING_ISLAND_SIZE,
                floating_shape: FloatingIslandShape::Circle,
                floating_auto_shape: false,
                floating_shape_override: None,
                spirit_outer_accessory: windowing::SpiritOuterAccessory::None,
                spirit_readout_mode: windowing::SpiritReadoutMode::None,
                top_auto_hide: false,
                edge_strip: false,
                liquid_edge: false,
                exclude_from_capture: false,
                backdrop_island: false,
                backdrop_ball: false,
                backdrop_panel: false,
                click_through: false,
                hover_paused: false,
                top_auto_hide_blocked: false,
                top_edge_listener_ready: false,
                top_edge_revealed: false,
                top_edge_epoch: 0,
                top_pointer_origin: None,
                hide_fullscreen: true,
                suppressed: false,
                manual_until: Instant::now(),
            }),
        })
        .invoke_handler(tauri::generate_handler![
            sales_entitlement,
            import_sales_license,
            set_sales_reminders_muted,
            load_state,
            retry_load_snapshot,
            ai_palette::get_ai_providers,
            ai_palette::save_ai_credential,
            ai_palette::remove_ai_credential,
            ai_palette::test_ai_connection,
            ai_palette::generate_theme_palette,
            ai_palette::generate_paper_draft,
            ai_palette::suggest_ai_description,
            ai_palette::generate_ball_preset,
            ai_palette::generate_ball_design,
            ai_palette::generate_ball_shell,
            ball_shell::import_ball_shell,
            ball_shell::export_ball_shell,
            ai_palette::validate_ball_shell_json,
            ball_design::validate_ball_design,
            ball_tip::set_ball_title_tip,
            ball_design::import_ball_design,
            ball_design::export_ball_design,
            load_snapshot,
            apply_operation,
            edit_claims::claim_entry_edit,
            edit_claims::release_entry_edit,
            edit_claims::get_entry_edit_owners,
            entry_history,
            set_island_mode,
            set_spirit_readout_mode,
            set_click_through,
            set_hover_paused,
            get_backdrop_frame,
            take_capture_request,
            mark_top_edge_listener_ready,
            ack_top_island_pointer,
            is_top_peek_pointer_outside,
            drag_floating_island,
            drag_paper_panel,
            preview_paper_panel_size,
            get_monitors,
            choose_capture_file,
            open_entry_reference,
            find_missing_file_references,
            open_markdown_link,
            attachments::save_markdown_image,
            attachments::read_markdown_image,
            attachments::cleanup_orphan_attachments,
            export_backup,
            export_markdown_vault,
            export_trial_package,
            preview_backup,
            restore_backup,
            library_info,
            open_library_directory,
            open_directory_path,
            search_entries_fts,
            preview_library,
            switch_library,
            exit_app,
            get_calendar_preferences,
            calendar_preferences,
            migrate_legacy_lunar,
            get_due_reminders,
            hide_reminders,
            get_runtime_status,
            get_system_idle_ms,
            weather::search_weather_locations,
            weather::get_spirit_weather,
            get_autostart,
            set_autostart,
            focus_control,
            get_focus,
            register_draft_editor,
            ack_app_flush,
            aux_windows::open_workbench,
            aux_windows::take_workbench_request,
            quick_find::open_quick_find,
            quick_find::get_quick_find_request,
            quick_find::present_quick_find,
            quick_find::close_quick_find,
            quick_find::quick_find_navigate,
            aux_windows::aux_window_control,
            aux_windows::open_note_window,
            aux_windows::close_aux_window,
            aux_windows::set_note_window,
            aux_windows::start_aux_drag
        ])
        .setup(move |app| {
            // 单实例拦截完成后才读取库。损坏时仍可进入设置进行回退或恢复。
            let store = &app.state::<Runtime>().store;
            let mut initial_snapshot = store.load_snapshot();
            if deployment_receipt.is_some() {
                if let Ok(name) = std::env::var("EDGENOTE_UPGRADE_BALL_ORBIT_FOR") {
                    initial_snapshot = initial_snapshot.and_then(|snapshot| {
                        let active = snapshot.data.settings.active_ball_design.as_ref()
                            .filter(|active| active.design.name == name)
                            .ok_or("当前使用的球面与更新时选定的方案不同，请重新核对。")?;
                        let result = store.apply(snapshot.generation, Operation::ApplyBallDesign {
                            id: None, design: Some(active.design.clone().with_install_orbit()?), motion_only: true,
                        })?;
                        if let Some(error) = result.error { return Err(error); }
                        Ok(result.snapshot)
                    });
                } else if std::env::var("EDGENOTE_REFRESH_BUILTIN_BALL_EFFECTS").as_deref() == Ok("0.4.23") {
                    initial_snapshot = initial_snapshot.and_then(|snapshot| {
                        let result = store.apply(snapshot.generation, Operation::RefreshInstalledBallEffects { startup_only: false })?;
                        if let Some(error) = result.error { return Err(error); }
                        Ok(result.snapshot)
                    });
                } else if std::env::var("EDGENOTE_REFRESH_BUILTIN_BALL_EFFECTS").as_deref() == Ok("0.4.22") {
                    initial_snapshot = initial_snapshot.and_then(|snapshot| {
                        let Some(active) = &snapshot.data.settings.active_ball_design else { return Ok(snapshot) };
                        let Some(design) = active.design.clone().refresh_install_effects()? else { return Ok(snapshot) };
                        let result = store.apply(snapshot.generation, Operation::ApplyBallDesign {
                            id: None, design: Some(design), motion_only: true,
                        })?;
                        if let Some(error) = result.error { return Err(error); }
                        Ok(result.snapshot)
                    });
                }
                let snapshot = initial_snapshot.as_ref().map_err(|message| std::io::Error::other(message.clone()))?;
                if let Some(message) = &snapshot.save_error {
                    return Err(std::io::Error::other(message.clone()).into());
                }
                if snapshot.saved_revision < snapshot.revision {
                    return Err(std::io::Error::other("启动数据未保存完成。").into());
                }
            }
            // 普通启动只刷新活动球面中的旧原厂动效，个人库中的副本保留原版。
            if let Ok(snapshot) = &initial_snapshot {
                if ball_design::has_startup_effect_candidate(&snapshot.data.settings) {
                    if let Ok(result) = store.apply(snapshot.generation, Operation::RefreshInstalledBallEffects { startup_only: true }) {
                        initial_snapshot = Ok(result.snapshot);
                    }
                }
            }
            if let Ok(snapshot) = initial_snapshot {
                let runtime = app.state::<Runtime>();
                if let Ok(mut window) = runtime.window.lock() {
                    let settings = snapshot.data.settings;
                    window.sync_backdrop_flags(&settings);
                    window.dock = settings.dock;
                    window.monitor = settings.monitor;
                    window.floating_cross_monitor = settings.floating_island_cross_monitor;
                    window.floating_monitor = snapshot.workspace.floating_island_monitor;
                    window.paper_panel_monitor = snapshot.workspace.paper_panel_monitor;
                    window.island_width = settings.island_width;
                    window.island_side_length = settings.island_side_length;
                    window.island_panel_height = settings.island_panel_height;
                    window.island_panel_width = settings.island_panel_width;
                    window.generation = Some(snapshot.generation);
                    window.paper_panel_position = snapshot.workspace.paper_panel_position;
                    window.floating_position = snapshot.workspace.floating_island_position;
                    window.floating_size = settings.floating_island_size;
                    window.floating_shape = settings.floating_island_shape;
                    window.floating_auto_shape = settings.floating_island_auto_shape;
                    window.spirit_outer_accessory = windowing::SpiritOuterAccessory::from_settings(
                        settings.floating_ball_spirit,
                        settings.spirit_accessory.as_deref(),
                    );
                    window.top_auto_hide = settings.top_island_auto_hide;
                    window.edge_strip = settings.edge_strip;
                    window.liquid_edge = settings.island_liquid_edge;
                    window.exclude_from_capture = settings.exclude_from_capture;
                    window.hide_fullscreen = settings.hide_fullscreen;
                };
            }
            let initial_exclude = app.state::<Runtime>().window.lock().is_ok_and(|w| w.exclude_from_capture);
            let open = MenuItem::with_id(app, "open", "快速记录", true, None::<&str>)?;
            let toggle_panel = MenuItem::with_id(app, "toggle-panel", "展开 / 收起纸笺面板", true, None::<&str>)?;
            let quick_find = MenuItem::with_id(app, "quick-find", "全局快速定位", true, None::<&str>)?;
            let sep1 = PredefinedMenuItem::separator(app)?;
            let workbench = MenuItem::with_id(app, "workbench", "打开纸笺中心", true, None::<&str>)?;
            let calendar = MenuItem::with_id(app, "calendar", "打开月历", true, None::<&str>)?;
            let reminder = MenuItem::with_id(app, "reminders", "待处理提醒", true, None::<&str>)?;
            let sep2 = PredefinedMenuItem::separator(app)?;
            let hover_paused_item = CheckMenuItem::with_id(app, "hover-paused", "暂停悬停展开（长关）", true, false, None::<&str>)?;
            let click_through_item = CheckMenuItem::with_id(app, "click-through", "鼠标穿透（只看不误点）", true, false, None::<&str>)?;
            let exclude_capture_item = CheckMenuItem::with_id(app, "exclude-capture", "录屏 / 投屏时隐身", true, initial_exclude, None::<&str>)?;
            let sep3 = PredefinedMenuItem::separator(app)?;
            let exit = MenuItem::with_id(app, "exit", "退出悬笺（停止提醒）", true, None::<&str>)?;
            if let Ok(mut checks) = app.state::<Runtime>().tray_checks.lock() {
                *checks = Some(TrayChecks {
                    click_through: click_through_item.clone(),
                    hover_paused: hover_paused_item.clone(),
                    exclude_from_capture: exclude_capture_item.clone(),
                });
            }
            let menu = Menu::with_items(
                app,
                &[
                    &open,
                    &toggle_panel,
                    &quick_find,
                    &sep1,
                    &workbench,
                    &calendar,
                    &reminder,
                    &sep2,
                    &hover_paused_item,
                    &click_through_item,
                    &exclude_capture_item,
                    &sep3,
                    &exit,
                ],
            )?;
            let app_icon = app.default_window_icon().cloned().ok_or("悬笺应用图标不可用")?;
            TrayIconBuilder::with_id("edgenote-tray")
                .icon(app_icon)
                .tooltip("悬笺")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => request_open(app),
                    "toggle-panel" => request_toggle_island(app),
                    "quick-find" => quick_find::request_open(app),
                    "workbench" => aux_windows::request_workbench(app, None, None, None),
                    "calendar" => aux_windows::request_calendar_view(app),
                    "reminders" => {
                        let app = app.clone();
                        std::thread::spawn(move || { if let Err(message) = show_reminders(&app) { let _ = app.emit("native-error", serde_json::json!({"message":message})); } });
                    },
                    "hover-paused" => {
                        let next = !app.state::<Runtime>().window.lock().is_ok_and(|s| s.hover_paused);
                        if let Err(message) = apply_hover_paused(app, next) {
                            emit_native_error(app, message);
                        }
                    }
                    "click-through" => {
                        let next = !app.state::<Runtime>().window.lock().is_ok_and(|s| s.click_through);
                        if let Err(message) = apply_click_through(app, next) {
                            emit_native_error(app, message);
                        }
                    }
                    "exclude-capture" => toggle_exclude_from_capture_setting(app),
                    "exit" => {
                        let app = app.clone();
                        std::thread::spawn(move || {
                            if let Err(message) = exit_inner(&app) {
                                request_open(&app);
                                emit_native_error(&app, message);
                            }
                        });
                    }
                    _ => (),
                })
                .on_tray_icon_event(|tray, event| {
                    if matches!(
                        event,
                        TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        }
                    ) {
                        request_open(tray.app_handle());
                    }
                })
                .build(app)?;
            let window = app.get_webview_window("main").ok_or("主窗口不可用")?;
            windowing::configure_app_frame(&window).map_err(std::io::Error::other)?;
            let current = {
                let app_state = app.state::<Runtime>();
                let mut state = app_state.window.lock().map_err(|_| "窗口状态暂不可用")?;
                state.top_auto_hide_blocked = state.dock == "top" && state.top_auto_hide && !state.edge_strip
                    && windowing::top_auto_hide_bar(&window, state.monitor.as_deref());
                state.clone()
            };
            update_top_edge_status(app.handle(), current.top_auto_hide_blocked);
            sync_capture_exclusion(app.handle(), current.exclude_from_capture);
            current.arrange(&window, false).map_err(std::io::Error::other)?;
            backdrop::start_worker(app.handle().clone());
            app.state::<Runtime>().backdrop.set_active(current.backdrop_active(), true);
            if let Some(path) = &deployment_receipt {
                trial_package::announce_ready(path)?;
            }
            start_shortcut_thread(app.handle().clone());
            let reminder_app = app.handle().clone();
            std::thread::spawn(move || {
                let runtime = reminder_app.state::<Runtime>();
                if let Err(message) = aux_windows::restore_notes(&reminder_app, false) {
                    emit_native_error(&reminder_app, message);
                }
                let mut pending_presentation = false;
                let mut presentation_error = None;
                loop {
                    std::thread::sleep(Duration::from_secs(1));
                    let Some(main) = reminder_app.get_webview_window("main") else { break; };
                    if ensure_not_restoring(&runtime).is_err() { continue; }
                    let result = runtime.store.tick(chrono::Local::now());
                    match result {
                        Ok(tick) => {
                            if let Ok(mut status) = runtime.status.lock() { status.reminder_error = None; }
                            if tick.library_changed { notify_changes(&reminder_app); }
                            if tick.focus_changed { let _ = reminder_app.emit("focus-changed", ()); }
                            if tick.focus_finished { let _ = reminder_app.emit("focus-finished", ()); }
                            pending_presentation |= tick.present;
                            let mode = runtime.window.lock().ok()
                                .map(|state| state.mode)
                                .unwrap_or(IslandMode::Compact);
                            if pending_presentation
                                && !runtime.sales_license.reminders_muted().unwrap_or(true)
                                && !popup_reminder_deferred(&reminder_app, mode)
                                && !windowing::fullscreen_on_any_monitor(&main) {
                                let result = runtime.store.due().and_then(|due| {
                                    if due.is_empty() { Ok(()) } else { show_reminders(&reminder_app) }
                                });
                                match result {
                                    Ok(()) => { pending_presentation = false; presentation_error = None; }
                                    Err(message) if presentation_error.as_ref() != Some(&message) => {
                                        emit_native_error(&reminder_app, message.clone());
                                        presentation_error = Some(message);
                                    }
                                    Err(_) => {}
                                }
                            }
                        }
                        Err(message) => {
                            if let Ok(mut status) = runtime.status.lock() {
                                if status.reminder_error.as_deref() != Some(&message) {
                                    status.reminder_error = Some(message.clone());
                                    let _ = reminder_app.emit("native-error", serde_json::json!({"message":format!("提醒暂时停止：{message}")}));
                                }
                            }
                        }
                    }
                    if let Err(message) = aux_windows::persist_note_geometry(&reminder_app, false) {
                        emit_native_error(&reminder_app, message);
                    }
                    aux_windows::reclaim_idle_windows(&reminder_app);
                }
            });
            let app_handle = app.handle().clone();
            std::thread::spawn(move || watch_island_window(app_handle));
            Ok(())
        })
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                let label = window.label();
                if label == "main" {
                    let _ = window.emit("request-collapse", ());
                } else if label == quick_find::LABEL {
                    quick_find::request_close(window.app_handle());
                } else {
                    let registered = window.state::<Runtime>().draft_editors.lock()
                        .is_ok_and(|editors| editors.contains(label));
                    if registered {
                        let _ = window.emit("request-aux-close", ());
                    } else if let Some(webview) = window.app_handle().get_webview_window(label) {
                        let app = window.app_handle().clone();
                        std::thread::spawn(move || {
                            if let Err(message) = aux_windows::hide_aux_window(&webview, &app, None) {
                                emit_native_error(&app, message);
                            }
                        });
                    }
                }
            }
            tauri::WindowEvent::Destroyed => {
                let app = window.app_handle();
                let label = window.label();
                let runtime = app.state::<Runtime>();
                if let Ok(mut hidden) = runtime.hidden_aux_since.lock() {
                    hidden.remove(label);
                }
                if let Ok(mut editors) = runtime.draft_editors.lock() {
                    editors.remove(label);
                }
                if let Some(owners) = edit_claims::release_window_edits(app, label) {
                    edit_claims::emit_owners(app, owners);
                }
            }
            tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) => aux_windows::note_geometry_changed(window),
            _ => {}
        })
        .run(tauri::generate_context!())
        .expect("无法启动悬笺 EdgeNote");
}
