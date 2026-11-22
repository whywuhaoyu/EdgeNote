use crate::repository::{NoteWindow, NoteWindowPatch, Snapshot};
use crate::{edit_claims, windowing, Runtime};
use serde::Serialize;
use std::time::Instant;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetWindowLongW, IsIconic, IsZoomed, SetWindowPos, ShowWindow, GWL_EXSTYLE, HWND_NOTOPMOST,
    HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SW_MAXIMIZE, SW_MINIMIZE, SW_RESTORE,
    WS_EX_TOPMOST,
};

#[derive(Clone, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum WorkbenchSection {
    Today,
    All,
    Tasks,
    Notes,
    Archive,
    Settings,
    Calendar,
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkbenchRequest {
    entry_id: Option<String>,
    date: Option<String>,
    occurrence_date: Option<String>,
    section: Option<WorkbenchSection>,
    category_id: Option<String>,
    entry_handoff: Option<WorkbenchEntryHandoff>,
    reveal: Option<RevealRequest>,
    saved_view: Option<SavedViewRequest>,
    from_quick_find: bool,
    can_return_to_list: bool,
}

#[derive(Clone, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum WorkbenchEntryIntent {
    Edit,
    Schedule,
}

#[derive(Clone, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkbenchEntryHandoff {
    generation: u64,
    intent: WorkbenchEntryIntent,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RevealRequest {
    pub id: String,
    pub generation: u64,
    pub include_archived: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedViewRequest {
    pub id: String,
    pub generation: u64,
}

impl WorkbenchRequest {
    pub fn quick_find(
        section: WorkbenchSection,
        reveal: Option<RevealRequest>,
        from_workbench: bool,
    ) -> Self {
        Self {
            section: Some(section),
            can_return_to_list: from_workbench && reveal.is_some(),
            reveal,
            from_quick_find: true,
            ..Self::default()
        }
    }

    pub fn quick_find_saved_view(id: String, generation: u64) -> Self {
        Self {
            saved_view: Some(SavedViewRequest { id, generation }),
            from_quick_find: true,
            ..Self::default()
        }
    }
}

#[tauri::command]
pub async fn open_workbench(
    app: AppHandle,
    entry_id: Option<String>,
    date: Option<String>,
    occurrence_date: Option<String>,
    section: Option<WorkbenchSection>,
    category_id: Option<String>,
    entry_handoff: Option<WorkbenchEntryHandoff>,
) -> Result<(), String> {
    let request = WorkbenchRequest {
        entry_id,
        date,
        occurrence_date,
        section,
        category_id,
        entry_handoff,
        ..WorkbenchRequest::default()
    };
    tauri::async_runtime::spawn_blocking(move || open_workbench_inner(&app, request))
        .await
        .map_err(|error| format!("无法打开纸笺中心：{error}"))?
}

pub fn open_workbench_inner(app: &AppHandle, request: WorkbenchRequest) -> Result<(), String> {
    let runtime = app.state::<Runtime>();
    let _creation = runtime.window_creation.lock().map_err(|_| "窗口暂不可用")?;
    crate::ensure_not_restoring(&runtime)?;
    let window = match app.get_webview_window("workbench") {
        Some(window) => window,
        None => {
            let window = WebviewWindowBuilder::new(
                app,
                "workbench",
                WebviewUrl::App("index.html?view=workbench".into()),
            )
            .title("悬笺 · 纸笺中心")
            .inner_size(1060.0, 760.0)
            .min_inner_size(700.0, 520.0)
            .decorations(false)
            .resizable(true)
            // Tao 在无装饰且无系统阴影时保留完整的边缘与对角缩放命中。
            .shadow(false)
            .transparent(true)
            .center()
            .visible(false)
            .build()
            .map_err(|error| error.to_string())?;
            windowing::configure_app_frame(&window)?;
            windowing::apply_workbench_backdrop(&window, runtime.store.load_snapshot()?.data.settings.workbench_surface);
            window
        }
    };
    let hwnd = window.hwnd().map_err(|error| error.to_string())?.0;
    if unsafe { IsIconic(hwnd) } != 0 {
        unsafe { ShowWindow(hwnd, SW_RESTORE) };
    } else {
        windowing::set_visible(&window, true)?;
    }
    windowing::activate_window(&window)?;
    if request.entry_id.is_some() || request.date.is_some() || request.section.is_some()
        || request.category_id.is_some() || request.saved_view.is_some()
    {
        *runtime
            .workbench_request
            .lock()
            .map_err(|_| "纸笺中心请求暂不可用")? = Some(request);
    }
    window
        .emit("workbench-request", ())
        .map_err(|error| error.to_string())
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AuxWindowAction {
    Minimize,
    ToggleMaximize,
    ToggleTopmost,
}

#[tauri::command]
pub fn aux_window_control(source: WebviewWindow, action: AuxWindowAction) -> Result<bool, String> {
    let runtime = source.state::<Runtime>();
    let _calendar_change = match source.label() {
        "workbench" => None,
        // 后台修改月历窗口可能正等待原生 UI 线程，按钮只试取此锁。
        "calendar" => Some(
            runtime
                .calendar_change
                .try_lock()
                .map_err(|_| "请等待月历设置更新。")?,
        ),
        _ => return Err("请从纸笺中心或月历标题栏操作窗口。".into()),
    };
    let hwnd = source.hwnd().map_err(|error| error.to_string())?.0;
    if source.label() == "calendar" && unsafe { crate::calendar_window::has_embedded_parent(hwnd) }
    {
        return Err("请先退出桌面嵌入，再调整窗口。".into());
    }
    let command = match action {
        AuxWindowAction::ToggleTopmost => {
            if source.label() != "workbench" {
                return Err("请在纸笺中心中操作置顶。".into());
            }
            let enable = unsafe { GetWindowLongW(hwnd, GWL_EXSTYLE) } as u32 & WS_EX_TOPMOST == 0;
            let order = if enable { HWND_TOPMOST } else { HWND_NOTOPMOST };
            if unsafe {
                SetWindowPos(
                    hwnd,
                    order,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                )
            } == 0
            {
                return Err(format!("调整置顶失败：{}", std::io::Error::last_os_error()));
            }
            return Ok(enable);
        }
        AuxWindowAction::Minimize => SW_MINIMIZE,
        AuxWindowAction::ToggleMaximize if unsafe { IsZoomed(hwnd) } != 0 => SW_RESTORE,
        AuxWindowAction::ToggleMaximize => SW_MAXIMIZE,
    };
    unsafe { ShowWindow(hwnd, command) };
    Ok(unsafe { IsZoomed(hwnd) } != 0)
}

#[tauri::command]
pub fn take_workbench_request(
    source: WebviewWindow,
    app: AppHandle,
) -> Result<Option<WorkbenchRequest>, String> {
    if source.label() != "workbench" {
        return Err("请在纸笺中心打开纸笺。".into());
    }
    let runtime = app.state::<Runtime>();
    let mut request = runtime
        .workbench_request
        .lock()
        .map_err(|_| "纸笺中心请求暂不可用")?;
    Ok(request.take())
}

pub fn request_workbench(
    app: &AppHandle,
    entry_id: Option<String>,
    date: Option<String>,
    occurrence_date: Option<String>,
) {
    let request = WorkbenchRequest {
        entry_id,
        date,
        occurrence_date,
        ..WorkbenchRequest::default()
    };
    dispatch_workbench_request(app, request);
}

pub fn request_calendar_view(app: &AppHandle) {
    dispatch_workbench_request(app, WorkbenchRequest {
        section: Some(WorkbenchSection::Calendar),
        ..WorkbenchRequest::default()
    });
}

fn dispatch_workbench_request(app: &AppHandle, request: WorkbenchRequest) {
    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(message) = open_workbench_inner(&app, request) {
            crate::emit_native_error(&app, message);
        }
    });
}

fn label_for_note(id: &str) -> String {
    const HEX: &[u8] = b"0123456789abcdef";
    let mut label = String::from("note-");
    for byte in id.bytes() {
        label.push(HEX[(byte >> 4) as usize] as char);
        label.push(HEX[(byte & 15) as usize] as char);
    }
    label
}

pub(crate) fn note_for_label(label: &str) -> Option<String> {
    let text = label.strip_prefix("note-")?.as_bytes();
    if text.len() % 2 != 0 {
        return None;
    }
    let mut bytes = Vec::with_capacity(text.len() / 2);
    for pair in text.chunks_exact(2) {
        bytes.push(((pair[0] as char).to_digit(16)? * 16 + (pair[1] as char).to_digit(16)?) as u8);
    }
    String::from_utf8(bytes).ok()
}

fn active_note(snapshot: &Snapshot, id: &str) -> bool {
    snapshot
        .data
        .items
        .iter()
        .any(|item| item.id == id && !item.archived && !item.trashed)
}

fn note_window(
    app: &AppHandle,
    id: &str,
    layout: Option<&NoteWindow>,
) -> Result<WebviewWindow, String> {
    let label = label_for_note(id);
    let url_id = tauri::Url::parse("http://local/")
        .map_err(|error| error.to_string())?
        .query_pairs_mut()
        .append_pair("id", id)
        .finish()
        .query()
        .unwrap_or("")
        .to_owned();
    let existing = app.get_webview_window(&label);
    let window = match existing {
        Some(window) => window,
        None => WebviewWindowBuilder::new(
            app,
            &label,
            WebviewUrl::App(format!("index.html?view=note&{url_id}").into()),
        )
        .title("悬笺 · 正文编辑")
        .inner_size(420.0, 530.0)
        .min_inner_size(236.0, 180.0)
        .decorations(false)
        .shadow(false)
        .skip_taskbar(true)
        .visible(false)
        .center()
        .build()
        .map_err(|error| error.to_string())?,
    };
    if let Some(layout) = layout {
        windowing::place_note(&window, layout)?;
    }
    windowing::set_visible(&window, true)?;
    Ok(window)
}

#[tauri::command]
pub async fn open_note_window(
    id: String,
    generation: Option<u64>,
    app: AppHandle,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = app.state::<Runtime>();
        let creation = runtime.window_creation.lock().map_err(|_| "窗口暂不可用")?;
        let label = label_for_note(&id);
        let (snapshot, claimed) = {
            let mut claims = runtime
                .entry_edit_claims
                .lock()
                .map_err(|_| "编辑状态暂不可用")?;
            crate::ensure_not_restoring(&runtime)?;
            let snapshot = runtime.store.load_snapshot()?;
            if generation.is_some_and(|value| value != snapshot.generation) {
                return Err("数据已恢复，请重新打开纸笺。".into());
            }
            if !active_note(&snapshot, &id) {
                return Err("这张纸笺已归档或不存在。".into());
            }
            // 在原生窗口创建、显示或聚焦前取得同一事项的独占编辑权。
            let claimed = claims
                .claim(snapshot.generation, &id, &label)
                .map_err(|_| "这张纸笺正在纸笺中心编辑。请先保存或取消。")?;
            (snapshot, claimed)
        };
        let result = show_note_editor(&app, &runtime, &id, &label, &snapshot);
        let owners = if result.is_err() && claimed.is_some() {
            edit_claims::release_window_edits(&app, &label)
        } else {
            claimed
        };
        drop(creation);
        if let Some(owners) = owners {
            edit_claims::emit_owners(&app, owners);
        }
        result
    })
    .await
    .map_err(|error| format!("无法打开正文编辑：{error}"))?
}

fn show_note_editor(
    app: &AppHandle,
    runtime: &Runtime,
    id: &str,
    label: &str,
    snapshot: &Snapshot,
) -> Result<(), String> {
    let previous = snapshot.workspace.windows.get(id);
    let folded = previous.is_some_and(|layout| layout.collapsed);
    let visible_window = app
        .get_webview_window(label)
        .filter(windowing::window_visible);
    if let Some(window) = visible_window.as_ref().filter(|_| !folded) {
        return windowing::activate_window(window);
    }

    let layout = previous.cloned().map(|mut layout| {
        layout.collapsed = false;
        layout
    });
    let window = note_window(app, id, layout.as_ref())?;
    let result = (|| {
        let mut patch = geometry(&window, &layout.unwrap_or_default())?;
        patch.visible = Some(true);
        patch.collapsed = folded.then_some(false);
        crate::publish_mutation(
            app,
            runtime.store.patch_note_window(snapshot.generation, id, patch),
        )
    })();
    if result.is_err() {
        if let Some(previous) = previous.filter(|_| visible_window.is_some()) {
            let _ = windowing::place_note(&window, previous);
        } else {
            let _ = windowing::set_visible(&window, false);
        }
        return result;
    }
    windowing::activate_window(&window)
}

fn geometry(window: &WebviewWindow, old: &NoteWindow) -> Result<NoteWindowPatch, String> {
    // 竖条的位置和宽高属于屏幕停靠态。退出、后台移动通知和下次打开都保留展开态的矩形。
    if old.collapsed {
        return Ok(NoteWindowPatch::default());
    }
    let rect = windowing::window_rect(window)?;
    let width = (rect.right - rect.left).max(1) as u32;
    let height = (rect.bottom - rect.top).max(1) as u32;
    Ok(NoteWindowPatch {
        x: (rect.left != old.x).then_some(rect.left),
        y: (rect.top != old.y).then_some(rect.top),
        width: (width != old.width).then_some(width),
        height: (height != old.height).then_some(height),
        ..Default::default()
    })
}

#[tauri::command]
pub async fn set_note_window(
    source: WebviewWindow,
    app: AppHandle,
    topmost: Option<bool>,
    collapsed: Option<bool>,
    generation: Option<u64>,
) -> Result<(), String> {
    let id = note_for_label(source.label()).ok_or("请在正文编辑窗口中调整窗口。")?;
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = app.state::<Runtime>();
        let _creation = runtime.window_creation.lock().map_err(|_| "窗口暂不可用")?;
        crate::ensure_not_restoring(&runtime)?;
        let snapshot = runtime.store.load_snapshot()?;
        if generation.is_some_and(|value| value != snapshot.generation) {
            return Err("数据已恢复，请重新打开纸笺。".into());
        }
        if !active_note(&snapshot, &id) {
            return Err("这张纸笺已归档。".into());
        }
        let mut layout = snapshot
            .workspace
            .windows
            .get(&id)
            .cloned()
            .unwrap_or_default();
        let mut patch = geometry(&source, &layout)?;
        if let Some(x) = patch.x {
            layout.x = x;
        }
        if let Some(y) = patch.y {
            layout.y = y;
        }
        if let Some(width) = patch.width {
            layout.width = width;
        }
        if let Some(height) = patch.height {
            layout.height = height;
        }
        let previous = layout.clone();
        if let Some(topmost) = topmost {
            layout.topmost = topmost;
        }
        if let Some(collapsed) = collapsed {
            layout.collapsed = collapsed;
        }
        patch.topmost = topmost;
        patch.collapsed = collapsed;
        if let Err(message) = windowing::place_note(&source, &layout) {
            let _ = windowing::place_note(&source, &previous);
            return Err(message);
        }
        let mutation = runtime
            .store
            .patch_note_window(snapshot.generation, &id, patch);
        if !mutation
            .as_ref()
            .is_ok_and(|result| result.applied || result.error.is_none())
        {
            windowing::place_note(&source, &previous)?;
        }
        crate::publish_mutation(&app, mutation)
    })
    .await
    .map_err(|error| format!("无法调整正文编辑窗口：{error}"))?
}

pub fn hide_aux_window(
    source: &WebviewWindow,
    app: &AppHandle,
    generation: Option<u64>,
) -> Result<(), String> {
    let label = source.label();
    let Some(id) = note_for_label(label) else {
        if label == "workbench" {
            let runtime = app.state::<Runtime>();
            let owners = {
                let _creation = runtime.window_creation.lock().map_err(|_| "窗口暂不可用")?;
                if let Some(generation) = generation {
                    if runtime.store.load_snapshot()?.generation != generation {
                        return Err("数据已恢复，请重新确认纸笺中心状态。".into());
                    }
                }
                windowing::set_visible(source, false)?;
                edit_claims::release_window_edits(app, label)
            };
            if let Some(owners) = owners {
                edit_claims::emit_owners(app, owners);
            }
            return Ok(());
        }
        if matches!(label, "calendar" | "reminders") {
            return windowing::set_visible(source, false);
        }
        return Err("此窗口只能收起。".into());
    };
    let runtime = app.state::<Runtime>();
    let _creation = runtime.window_creation.lock().map_err(|_| "窗口暂不可用")?;
    crate::ensure_not_restoring(&runtime)?;
    let snapshot = runtime.store.load_snapshot()?;
    if generation.is_some_and(|value| value != snapshot.generation) {
        return Err("数据已恢复，请重新确认纸笺状态。".into());
    }
    let mut patch = geometry(
        source,
        &snapshot
            .workspace
            .windows
            .get(&id)
            .cloned()
            .unwrap_or_default(),
    )?;
    patch.visible = Some(false);
    windowing::set_visible(source, false)?;
    let owners = edit_claims::release_window_edits(app, label);
    let mutation = runtime
        .store
        .patch_note_window(snapshot.generation, &id, patch);
    drop(_creation);
    if let Some(owners) = owners {
        edit_claims::emit_owners(app, owners);
    }
    crate::publish_mutation(app, mutation)
}

#[tauri::command]
pub async fn close_aux_window(
    source: WebviewWindow,
    app: AppHandle,
    generation: Option<u64>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || hide_aux_window(&source, &app, generation))
        .await
        .map_err(|error| format!("无法隐藏窗口：{error}"))?
}

#[tauri::command]
pub fn start_aux_drag(source: WebviewWindow) -> Result<(), String> {
    if source.label() != "workbench" && note_for_label(source.label()).is_none() {
        return Err("此窗口不支持拖动。".into());
    }
    source.start_dragging().map_err(|error| error.to_string())
}

pub fn restore_notes(app: &AppHandle, reposition: bool) -> Result<(), String> {
    let runtime = app.state::<Runtime>();
    let mut owners = None;
    let result = (|| {
        let _creation = runtime.window_creation.lock().map_err(|_| "窗口暂不可用")?;
        let snapshot = runtime.store.load_snapshot()?;
        for window in app.webview_windows().values() {
            if let Some(id) = note_for_label(window.label()) {
                let wanted = active_note(&snapshot, &id)
                    && snapshot
                        .workspace
                        .windows
                        .get(&id)
                        .is_some_and(|layout| layout.visible);
                if !wanted && windowing::window_visible(window) {
                    windowing::set_visible(window, false)?;
                    if let Some(next) = edit_claims::release_window_edits(app, window.label()) {
                        owners = Some(next);
                    }
                }
            }
        }
        for (id, layout) in &snapshot.workspace.windows {
            if layout.visible
                && active_note(&snapshot, id)
                && (reposition
                    || app
                        .get_webview_window(&label_for_note(id))
                        .is_none_or(|window| !windowing::window_visible(&window)))
            {
                note_window(app, id, Some(layout))?;
            }
        }
        Ok(())
    })();
    if let Some(owners) = owners {
        edit_claims::emit_owners(app, owners);
    }
    result
}

pub fn note_geometry_changed(window: &tauri::Window) {
    let Some(id) = note_for_label(window.label()) else {
        return;
    };
    let runtime = window.state::<Runtime>();
    let Ok(mut dirty) = runtime.note_geometry.lock() else {
        return;
    };
    dirty.insert(id, Instant::now());
}

pub fn persist_note_geometry(app: &AppHandle, force: bool) -> Result<(), String> {
    let runtime = app.state::<Runtime>();
    let _creation = runtime.window_creation.lock().map_err(|_| "窗口暂不可用")?;
    let ready = {
        let mut dirty = runtime
            .note_geometry
            .lock()
            .map_err(|_| "窗口位置暂不可用")?;
        let mut ready = Vec::new();
        dirty.retain(|id, touched| {
            if force || touched.elapsed().as_millis() >= 250 {
                ready.push(id.clone());
                false
            } else {
                true
            }
        });
        ready
    };
    if ready.is_empty() {
        return Ok(());
    }
    let snapshot = runtime.store.load_snapshot()?;
    for id in ready {
        let Some(layout) = snapshot.workspace.windows.get(&id) else {
            continue;
        };
        if !layout.visible || !active_note(&snapshot, &id) {
            continue;
        }
        if let Some(window) = app.get_webview_window(&label_for_note(&id)) {
            let patch = geometry(&window, layout)?;
            if patch.x.is_some()
                || patch.y.is_some()
                || patch.width.is_some()
                || patch.height.is_some()
            {
                let mutation = runtime
                    .store
                    .patch_note_window(snapshot.generation, &id, patch);
                crate::publish_mutation(app, mutation)?;
            }
        }
    }
    Ok(())
}
