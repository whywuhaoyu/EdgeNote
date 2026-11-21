use crate::aux_windows::{self, RevealRequest, WorkbenchRequest, WorkbenchSection};
use crate::{ensure_not_restoring, windowing, Runtime};
use serde::Deserialize;
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
use windows_sys::Win32::Foundation::{HWND, RECT};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetForegroundWindow, GetWindowRect, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
    SetForegroundWindow, ShowWindow, SW_HIDE,
};

pub const LABEL: &str = "quick-find";
const WIDTH: f64 = 576.0;
const HEIGHT: f64 = 340.0;

#[derive(Clone, Copy)]
struct ForegroundWindow {
    handle: isize,
    process: u32,
}

impl ForegroundWindow {
    fn capture() -> Option<Self> {
        let handle = unsafe { GetForegroundWindow() };
        let mut process = 0;
        if handle.is_null() || unsafe { GetWindowThreadProcessId(handle, &mut process) } == 0 {
            return None;
        }
        Some(Self {
            handle: handle as isize,
            process,
        })
    }

    fn restore(self) {
        let handle = self.handle as HWND;
        let mut process = 0;
        unsafe {
            if GetWindowThreadProcessId(handle, &mut process) != 0
                && process == self.process
                && IsWindowVisible(handle) != 0
                && IsIconic(handle) == 0
            {
                SetForegroundWindow(handle);
            }
        }
    }
}

pub struct Session {
    origin: Option<ForegroundWindow>,
    from_workbench: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum QuickFindSection {
    Today,
    All,
    Calendar,
}

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Target {
    Section {
        section: QuickFindSection,
    },
    Entry {
        id: String,
        generation: u64,
        #[serde(default)]
        include_archived: bool,
    },
    SavedView {
        id: String,
        generation: u64,
    },
}

fn workbench_request(
    runtime: &Runtime,
    target: Target,
    from_workbench: bool,
) -> Result<WorkbenchRequest, String> {
    ensure_not_restoring(runtime)?;
    let (section, reveal) = match target {
        Target::SavedView { id, generation } => {
            let snapshot = runtime.store.load_snapshot()?;
            if snapshot.generation != generation {
                return Err("资料库已切换，请重新搜索。".into());
            }
            if !snapshot.data.saved_views.iter().any(|view| view.fields.id == id) {
                return Err("这个常用视图已删除，请重新搜索。".into());
            }
            return Ok(WorkbenchRequest::quick_find_saved_view(id, generation));
        }
        Target::Section { section } => (
            match section {
                QuickFindSection::Today => WorkbenchSection::Today,
                QuickFindSection::All => WorkbenchSection::All,
                QuickFindSection::Calendar => WorkbenchSection::Calendar,
            },
            None,
        ),
        Target::Entry {
            id,
            generation,
            include_archived,
        } => {
            let snapshot = runtime.store.load_snapshot()?;
            if snapshot.generation != generation {
                return Err("资料库已切换，请重新搜索。".into());
            }
            let item = snapshot
                .data
                .items
                .iter()
                .find(|item| item.id == id && !item.trashed)
                .ok_or("这张纸笺已不存在或已移入废纸篓。")?;
            if item.archived && !include_archived {
                return Err("这张纸笺已归档，勾选「含归档」后即可定位。".into());
            }
            let section = if item.archived {
                WorkbenchSection::Archive
            } else {
                WorkbenchSection::All
            };
            (
                section,
                Some(RevealRequest {
                    id,
                    generation,
                    include_archived,
                }),
            )
        }
    };
    Ok(WorkbenchRequest::quick_find(section, reveal, from_workbench))
}

fn place(window: &WebviewWindow, origin: Option<ForegroundWindow>) -> Result<(), String> {
    let active_monitor = origin.and_then(|origin| {
        let mut frame = RECT::default();
        if unsafe { GetWindowRect(origin.handle as HWND, &mut frame) } == 0 {
            return None;
        }
        let x = (f64::from(frame.left) + f64::from(frame.right)) / 2.0;
        let y = (f64::from(frame.top) + f64::from(frame.bottom)) / 2.0;
        window.monitor_from_point(x, y).ok().flatten()
    });
    let Some(monitor) = active_monitor.or_else(|| window.primary_monitor().ok().flatten()) else {
        return window.center().map_err(|error| error.to_string());
    };
    let work = monitor.work_area();
    let scale = monitor.scale_factor();
    let fit = |size: f64, available: u32| {
        ((size * scale).round() as u32).min(available.saturating_sub(24).max(1))
    };
    let width = fit(WIDTH, work.size.width);
    let height = fit(HEIGHT, work.size.height);
    let x = work.position.x + work.size.width.saturating_sub(width) as i32 / 2;
    let y = work.position.y + work.size.height.saturating_sub(height) as i32 / 3;
    window
        .set_position(PhysicalPosition::new(x, y))
        .map_err(|error| error.to_string())?;
    window
        .set_size(PhysicalSize::new(width, height))
        .map_err(|error| error.to_string())
}

fn open(app: &AppHandle, from_toolbar: bool) -> Result<(), String> {
    let runtime = app.state::<Runtime>();
    let mut session = runtime
        .quick_find_session
        .lock()
        .map_err(|_| "全局定位窗口暂不可用。")?;
    let origin = ForegroundWindow::capture();
    let from_workbench = from_toolbar || origin.is_some_and(|origin| {
        app.get_webview_window("workbench")
            .and_then(|window| window.hwnd().ok())
            .is_some_and(|handle| handle.0 as isize == origin.handle)
    });
    let window = match app.get_webview_window(LABEL) {
        Some(window) if session.is_some() => return windowing::activate_window(&window),
        Some(window) => window,
        None => {
            let window = WebviewWindowBuilder::new(
                app,
                LABEL,
                WebviewUrl::App("index.html?view=quick-find".into()),
            )
            .title("悬笺 · 全局快速定位")
            .inner_size(WIDTH, HEIGHT)
            .decorations(false)
            .resizable(false)
            .shadow(false)
            .transparent(true)
            .skip_taskbar(true)
            .always_on_top(true)
            .focused(false)
            .visible(false)
            .build()
            .map_err(|error| error.to_string())?;
            windowing::configure_app_frame(&window)?;
            window
        }
    };
    place(&window, origin)?;
    windowing::set_visible(&window, true)?;
    *session = Some(Session { origin, from_workbench });
    let _ = window.emit("quick-find-shown", ());
    windowing::activate_window(&window)
}

fn hide(window: &WebviewWindow, restore: Option<ForegroundWindow>) -> Result<(), String> {
    let handle = window.hwnd().map_err(|error| error.to_string())?.0 as isize;
    let (done, finished) = std::sync::mpsc::channel();
    window
        .run_on_main_thread(move || unsafe {
            let hwnd = handle as HWND;
            if let Some(origin) =
                restore.filter(|origin| origin.handle != handle && GetForegroundWindow() == hwnd)
            {
                origin.restore();
            }
            ShowWindow(hwnd, SW_HIDE);
            let _ = done.send(());
        })
        .map_err(|error| error.to_string())?;
    finished.recv().map_err(|_| "无法收起全局定位。")?;
    let _ = window.emit("quick-find-hidden", ());
    Ok(())
}

fn close(app: &AppHandle) -> Result<(), String> {
    let runtime = app.state::<Runtime>();
    let mut session = runtime
        .quick_find_session
        .lock()
        .map_err(|_| "全局定位窗口暂不可用。")?;
    if let (Some(current), Some(window)) = (session.as_ref(), app.get_webview_window(LABEL)) {
        hide(&window, current.origin)?;
    }
    *session = None;
    Ok(())
}

pub fn request_open(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(message) = open(&app, false) {
            crate::emit_native_error(&app, message);
        }
    });
}

pub fn request_close(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(message) = close(&app) {
            crate::emit_native_error(&app, message);
        }
    });
}

#[tauri::command]
pub async fn open_quick_find(source: WebviewWindow, app: AppHandle) -> Result<(), String> {
    let from_toolbar = source.label() == "workbench";
    tauri::async_runtime::spawn_blocking(move || open(&app, from_toolbar))
        .await
        .map_err(|error| format!("无法打开全局快速定位：{error}"))?
}

#[tauri::command]
pub async fn close_quick_find(source: WebviewWindow, app: AppHandle) -> Result<(), String> {
    if source.label() != LABEL {
        return Err("请在全局定位窗口中关闭。".into());
    }
    tauri::async_runtime::spawn_blocking(move || close(&app))
        .await
        .map_err(|error| format!("无法关闭全局快速定位：{error}"))?
}

#[tauri::command]
pub async fn quick_find_navigate(
    source: WebviewWindow,
    app: AppHandle,
    target: Target,
) -> Result<(), String> {
    if source.label() != LABEL {
        return Err("请在全局定位窗口中选择目标。".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let runtime = app.state::<Runtime>();
        let mut session = runtime
            .quick_find_session
            .lock()
            .map_err(|_| "全局定位窗口暂不可用。")?;
        let current = session.as_ref().ok_or("请重新打开全局快速定位。")?;
        let request = workbench_request(&runtime, target, current.from_workbench)?;
        aux_windows::open_workbench_inner(&app, request)?;
        hide(&source, None)?;
        *session = None;
        Ok(())
    })
    .await
    .map_err(|error| format!("无法定位到纸笺中心：{error}"))?
}
