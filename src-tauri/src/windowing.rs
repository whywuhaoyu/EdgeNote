use crate::repository::FloatingIslandPosition;
use crate::storage::FloatingIslandShape;
use std::mem::size_of;
use std::ptr::null_mut;
use tauri::{Manager, Monitor, WebviewWindow};
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
use windows_sys::Win32::Graphics::Gdi::{
    CombineRgn, CreateEllipticRgn, CreateRectRgn, CreateRoundRectRgn, DeleteObject, GetMonitorInfoW,
    GetWindowRgn, MonitorFromPoint, MonitorFromWindow, PtInRegion, SetWindowRgn, MONITORINFO,
    MONITOR_DEFAULTTONEAREST, RGN_OR,
};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetFocus, SetFocus};
use windows_sys::Win32::UI::Shell::{
    DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass, SHAppBarMessage, APPBARDATA,
    ABE_TOP, ABM_GETAUTOHIDEBAREX,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetAncestor, GetClassNameW, GetCursorPos, GetForegroundWindow, GetPhysicalCursorPos,
    GetWindowLongW, GetWindowRect, IsChild, IsWindowVisible, IsZoomed, SetForegroundWindow,
    SetWindowLongW, SetWindowPos, ShowWindow, GA_ROOTOWNER, GWL_STYLE, HWND_NOTOPMOST, HWND_TOPMOST,
    SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SW_HIDE,
    SW_SHOWNOACTIVATE, WM_NCACTIVATE, WM_NCDESTROY, WS_CAPTION, WS_SYSMENU,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum IslandMode {
    Compact,
    Peek,
    FloatMenu,
    FloatMenuPicker,
    Capture,
    CaptureSchedule,
    CaptureReferences,
    CaptureReview,
    CaptureDetails,
    CapturePicker,
}

pub fn awake_ticks() -> u64 {
    let mut value = 0;
    // Windows 的无偏中断时间不含睡眠和休眠，单位为 100 纳秒。
    unsafe {
        windows_sys::Win32::System::WindowsProgramming::QueryUnbiasedInterruptTime(&mut value);
    }
    value
}

pub fn configure_app_frame(window: &WebviewWindow) -> Result<(), String> {
    use windows_sys::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMSBT_NONE, DWMWA_BORDER_COLOR, DWMWA_SYSTEMBACKDROP_TYPE,
        DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND,
    };
    let hwnd = window.hwnd().map_err(|error| error.to_string())?.0;
    // Windows 11 识别这些属性。较早的系统仍沿用无装饰窗、透明背景和原生命中轮廓。
    const DWMWA_COLOR_NONE: u32 = 0xFF_FF_FF_FE;
    let attributes = [
        (DWMWA_SYSTEMBACKDROP_TYPE, DWMSBT_NONE as u32),
        (DWMWA_BORDER_COLOR, DWMWA_COLOR_NONE),
        (DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND as u32),
    ];
    for (attribute, value) in attributes {
        unsafe {
            DwmSetWindowAttribute(
                hwnd,
                attribute as u32,
                (&value as *const u32).cast(),
                size_of::<u32>() as u32,
            );
        }
    }
    Ok(())
}

pub fn monitor_id(monitor: &Monitor) -> String {
    monitor
        .name()
        .cloned()
        .unwrap_or_else(|| format!("{}:{}", monitor.position().x, monitor.position().y))
}

unsafe extern "system" fn island_frame_proc(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    subclass_id: usize,
    _reference: usize,
) -> LRESULT {
    if message == WM_NCDESTROY {
        RemoveWindowSubclass(hwnd, Some(island_frame_proc), subclass_id);
    }
    // 继续向 Tao 传递激活状态和焦点，仅禁止 Windows 在透明球面上重画原生标题。
    DefSubclassProc(hwnd, message, wparam, if message == WM_NCACTIVATE { -1 } else { lparam })
}

fn prepare_island_frame(hwnd: HWND) -> Result<i32, String> {
    use windows_sys::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMSBT_NONE, DWMWA_SYSTEMBACKDROP_TYPE,
    };
    let effect = DWMSBT_NONE;
    unsafe {
        // 排布在主窗 UI 线程执行，同一回调与标识重复注册只更新已有子类。
        if SetWindowSubclass(hwnd, Some(island_frame_proc), 0x4544_4E46, 0) == 0 {
            return Err("无法保护纸笺主窗的无边框显示。".into());
        }
        DwmSetWindowAttribute(
            hwnd,
            DWMWA_SYSTEMBACKDROP_TYPE as u32,
            (&effect as *const i32).cast(),
            size_of::<i32>() as u32,
        );
        // 无装饰主窗仍可能保留系统标题栏样式，重绘时会在透明轮廓上露出图标和边框。
        let frame_style = (WS_CAPTION | WS_SYSMENU) as i32;
        let style = GetWindowLongW(hwnd, GWL_STYLE);
        if style & frame_style == 0 {
            return Ok(0);
        }
        if SetWindowLongW(hwnd, GWL_STYLE, style & !frame_style) == 0
            || GetWindowLongW(hwnd, GWL_STYLE) & frame_style != 0
        {
            return Err("无法移除纸笺主窗的系统标题栏。".into());
        }
        Ok(style & frame_style)
    }
}

pub fn connected_monitors(window: &WebviewWindow) -> Result<(Vec<Monitor>, Option<String>), String> {
    let monitors = window.available_monitors().map_err(|error| error.to_string())?
        .into_iter()
        .filter(|monitor| monitor.size().width > 0 && monitor.size().height > 0)
        .collect();
    let primary_id = window.primary_monitor().ok().flatten().as_ref().map(monitor_id);
    Ok((monitors, primary_id))
}

pub fn selected_monitor(window: &WebviewWindow, selected: Option<&str>) -> Result<Monitor, String> {
    let (monitors, primary_id) = connected_monitors(window)?;
    placement_monitor(&monitors, primary_id.as_deref(), &[selected]).cloned()
}

fn placement_monitor<'a>(monitors: &'a [Monitor], primary: Option<&str>, selected: &[Option<&str>]) -> Result<&'a Monitor, String> {
    // 保留暂时断开的显示器标识，运行时选下一块仍连接的显示器。
    selected.iter().flatten().copied().chain(primary)
        .find_map(|id| monitors.iter().find(|monitor| monitor_id(monitor) == id))
        .or_else(|| monitors.first())
        .ok_or_else(|| "没有找到可用显示器".to_string())
}

const FLOATING_ISLAND_MARGIN: f64 = 16.0;

fn monitor_work_area(monitor: &Monitor) -> RECT {
    let area = monitor.work_area();
    RECT {
        left: area.position.x,
        top: area.position.y,
        right: area.position.x + area.size.width as i32,
        bottom: area.position.y + area.size.height as i32,
    }
}

pub fn top_auto_hide_bar(window: &WebviewWindow, selected: Option<&str>) -> bool {
    let Ok(monitor) = selected_monitor(window, selected) else { return false };
    let position = monitor.position();
    let size = monitor.size();
    let mut bar = APPBARDATA {
        cbSize: size_of::<APPBARDATA>() as u32,
        uEdge: ABE_TOP,
        rc: RECT {
            left: position.x,
            top: position.y,
            right: position.x + size.width as i32,
            bottom: position.y + size.height as i32,
        },
        ..Default::default()
    };
    unsafe { SHAppBarMessage(ABM_GETAUTOHIDEBAREX, &mut bar) != 0 }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TopEdgeZone {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

impl TopEdgeZone {
    fn for_work_area(area: RECT, scale: f64, width: u16) -> Self {
        let width = ((f64::from(width.min(360)) * scale).round() as i32)
            .clamp(1, (area.right - area.left).max(1));
        let left = area.left + (area.right - area.left - width) / 2;
        let depth = ((6.0 * scale).round() as i32).clamp(1, (area.bottom - area.top).max(1));
        Self { left, top: area.top, right: left + width, bottom: area.top + depth }
    }

    fn contains(self, (x, y): (i32, i32)) -> bool {
        (self.left..self.right).contains(&x) && (self.top..self.bottom).contains(&y)
    }

    pub fn cursor_inside(self) -> Option<bool> {
        cursor_position().map(|point| self.contains(point))
    }

    pub fn cursor_in_zone(self) -> Option<(i32, i32)> {
        cursor_position().filter(|&point| self.contains(point))
    }
}

pub fn cursor_position() -> Option<(i32, i32)> {
    let mut point = POINT::default();
    (unsafe { GetCursorPos(&mut point) } != 0).then_some((point.x, point.y))
}

pub fn island_region_contains(window: &WebviewWindow, (x, y): (i32, i32)) -> Option<bool> {
    let hwnd = window.hwnd().ok()?.0;
    if unsafe { IsWindowVisible(hwnd) } == 0 {
        return None;
    }
    let rect = window_rect(window).ok()?;
    if !(rect.left..rect.right).contains(&x) || !(rect.top..rect.bottom).contains(&y) {
        return Some(false);
    }
    unsafe {
        let region = CreateRectRgn(0, 0, 0, 0);
        if region.is_null() {
            return None;
        }
        let result = (GetWindowRgn(hwnd, region) != 0)
            .then(|| PtInRegion(region, x - rect.left, y - rect.top) != 0);
        DeleteObject(region);
        result
    }
}

pub fn top_edge_zone(window: &WebviewWindow, selected: Option<&str>, width: u16) -> Result<TopEdgeZone, String> {
    let monitor = selected_monitor(window, selected)?;
    Ok(TopEdgeZone::for_work_area(monitor_work_area(&monitor), monitor.scale_factor(), width))
}

fn floating_side(area: RECT, scale: f64, size: u16) -> i32 {
    ((f64::from(size) * scale).round() as i32)
        .min(area.right - area.left)
        .min(area.bottom - area.top)
        .max(1)
}

fn floating_bounds(area: RECT, scale: f64, width: i32, height: i32) -> RECT {
    let wanted = (FLOATING_ISLAND_MARGIN * scale).round() as i32;
    let margin_x = wanted.min((area.right - area.left - width).max(0) / 2);
    let margin_y = wanted.min((area.bottom - area.top - height).max(0) / 2);
    RECT {
        left: area.left + margin_x,
        top: area.top + margin_y,
        right: area.right - margin_x - width,
        bottom: area.bottom - margin_y - height,
    }
}

fn floating_location(bounds: RECT, saved: Option<FloatingIslandPosition>) -> POINT {
    let at = |start: i32, end: i32, position: u16| {
        start + (f64::from(end - start) * f64::from(position)
            / f64::from(FloatingIslandPosition::SCALE)).round() as i32
    };
    saved.map_or(POINT { x: bounds.right, y: bounds.bottom }, |position| POINT {
        x: at(bounds.left, bounds.right, position.x),
        y: at(bounds.top, bounds.bottom, position.y),
    })
}

fn relative_position(point: POINT, bounds: RECT) -> FloatingIslandPosition {
    let relative = |value: i32, start: i32, end: i32| {
        if start == end { return FloatingIslandPosition::SCALE; }
        (f64::from(value - start) / f64::from(end - start)
            * f64::from(FloatingIslandPosition::SCALE)).round() as u16
    };
    FloatingIslandPosition {
        x: relative(point.x, bounds.left, bounds.right),
        y: relative(point.y, bounds.top, bounds.bottom),
    }
}

fn shift_window_origin(origin: POINT, bounds: RECT, scale: f64, dx: f64, dy: f64) -> POINT {
    let shift = |from: i32, delta: f64, start: i32, end: i32| {
        from.saturating_add((delta * scale).round() as i32).clamp(start, end)
    };
    POINT {
        x: shift(origin.x, dx, bounds.left, bounds.right),
        y: shift(origin.y, dy, bounds.top, bounds.bottom),
    }
}

struct FloatingFrame {
    width: i32,
    height: i32,
    bounds: RECT,
    square_bounds: RECT,
}

impl FloatingFrame {
    fn new(area: RECT, scale: f64, size: u16, shape: FloatingIslandShape) -> Self {
        let height = floating_side(area, scale, size);
        let width = match shape {
            FloatingIslandShape::Capsule => (height * 2).min(area.right - area.left).max(1),
            _ => height,
        };
        Self {
            width,
            height,
            bounds: floating_bounds(area, scale, width, height),
            square_bounds: floating_bounds(area, scale, height, height),
        }
    }

    fn expansion(&self) -> i32 {
        (self.width - self.height) / 2
    }

    fn origin(&self, saved: Option<FloatingIslandPosition>) -> POINT {
        let square = floating_location(self.square_bounds, saved);
        POINT {
            x: (square.x - self.expansion()).clamp(self.bounds.left, self.bounds.right),
            y: square.y,
        }
    }

    fn saved_position(&self, point: POINT) -> FloatingIslandPosition {
        let base_x = if point.x == self.bounds.left { self.square_bounds.left }
            else if point.x == self.bounds.right { self.square_bounds.right }
            else { (point.x + self.expansion()).clamp(self.square_bounds.left, self.square_bounds.right) };
        relative_position(POINT { x: base_x, y: point.y }, self.square_bounds)
    }

    fn drag(&self, saved: Option<FloatingIslandPosition>, scale: f64, dx: f64, dy: f64) -> (POINT, FloatingIslandPosition) {
        let origin = self.origin(saved);
        let square = floating_location(self.square_bounds, saved);
        let next = shift_window_origin(origin, self.bounds, scale, dx, dy);
        let base_x = if next.x == origin.x { square.x }
            else if next.x == self.bounds.left { self.square_bounds.left }
            else if next.x == self.bounds.right { self.square_bounds.right }
            else { (next.x + self.expansion()).clamp(self.square_bounds.left, self.square_bounds.right) };
        (next, relative_position(POINT { x: base_x, y: next.y }, self.square_bounds))
    }
}

fn floating_panel_origin(area: RECT, origin: POINT, frame: &FloatingFrame, width: i32, height: i32) -> (i32, i32) {
    // 展开的面板覆盖球原来的落点，悬停展开时光标不会直接落在窗外。
    let inside = |start: i32, end: i32, anchor: i32, compact_length: i32, length: i32| {
        let edge = if anchor + compact_length / 2 > start + (end - start) / 2 {
            anchor + compact_length - length
        } else {
            anchor
        };
        edge.clamp(start, end - length)
    };
    (inside(area.left, area.right, origin.x, frame.width, width),
        inside(area.top, area.bottom, origin.y, frame.height, height))
}

fn docked_origin(area: RECT, width: i32, height: i32, dock: &str) -> (i32, i32) {
    let x = match dock {
        "left" => area.left,
        "right" => area.right - width,
        _ => area.left + (area.right - area.left - width) / 2,
    };
    let y = if dock == "top" { area.top } else { area.top + (area.bottom - area.top - height) / 2 };
    (x, y)
}

fn panel_bounds(area: RECT, width: i32, height: i32) -> RECT {
    RECT { left: area.left, top: area.top, right: (area.right - width).max(area.left),
        bottom: (area.bottom - height).max(area.top) }
}

fn move_island_window(hwnd: HWND, next: POINT) -> Result<(), String> {
    if unsafe { SetWindowPos(hwnd, null_mut(), next.x, next.y, 0, 0, SWP_NOACTIVATE | SWP_NOSIZE | SWP_NOZORDER) } == 0 {
        return Err("暂时无法移动桌面入口。".into());
    }
    Ok(())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DragPointer { Start, Move, Cancel }

fn physical_drag_cursor() -> Option<(i32, i32)> {
    let mut point = POINT { x: 0, y: 0 };
    (unsafe { GetPhysicalCursorPos(&mut point) } != 0).then_some((point.x, point.y))
}

pub fn drag_cursor_start(window: &WebviewWindow) -> Option<(i32, i32)> {
    let (x, y) = physical_drag_cursor()?;
    let bounds = window_rect(window).ok()?;
    ((bounds.left..bounds.right).contains(&x) && (bounds.top..bounds.bottom).contains(&y)).then_some((x, y))
}

pub struct FloatingDrag<'a> {
    pub mode: IslandMode,
    pub selected: [Option<&'a str>; 3],
    pub cross_monitor: bool,
    pub panel_width: u16,
    pub panel_height: u16,
    pub panel_position: Option<FloatingIslandPosition>,
    pub ball_position: Option<FloatingIslandPosition>,
    pub ball_size: u16,
    pub shape: FloatingIslandShape,
    pub cursor_start: Option<(i32, i32)>,
}

fn fit_panel(area: RECT, scale: f64, width: u16, height: u16) -> (i32, i32) {
    (((f64::from(width) * scale).round() as i32).clamp(1, (area.right - area.left).max(1)),
     ((f64::from(height) * scale).round() as i32).clamp(1, (area.bottom - area.top).max(1)))
}

fn distance_to_screen(x: i32, y: i32, left: i32, top: i32, width: u32, height: u32) -> i128 {
    let dx = i128::from(x) - i128::from(x.clamp(left, left.saturating_add(width as i32).saturating_sub(1).max(left)));
    let dy = i128::from(y) - i128::from(y.clamp(top, top.saturating_add(height as i32).saturating_sub(1).max(top)));
    dx * dx + dy * dy
}

fn scaled_drag_origin(pointer: (i32, i32), anchor: (i32, i32), from: POINT, old_scale: f64, new_scale: f64) -> POINT {
    let scaled_grip = |value: i32, origin: i32| ((f64::from(value) - f64::from(origin)) / old_scale * new_scale).round() as i32;
    POINT { x: pointer.0.saturating_sub(scaled_grip(anchor.0, from.x)),
            y: pointer.1.saturating_sub(scaled_grip(anchor.1, from.y)) }
}

fn clamped_drag_origin(origin: POINT, bounds: RECT) -> POINT {
    POINT { x: origin.x.clamp(bounds.left, bounds.right), y: origin.y.clamp(bounds.top, bounds.bottom) }
}

pub fn drag_floating_surface(window: &WebviewWindow, drag: &FloatingDrag, dx: f64, dy: f64) -> Result<(FloatingIslandPosition, Option<String>), String> {
    let (monitors, primary_id) = connected_monitors(window)?;
    let from = placement_monitor(&monitors, primary_id.as_deref(), &drag.selected)?;
    let area = monitor_work_area(from);
    let scale = from.scale_factor();
    let ball = drag.mode == IslandMode::Compact;
    let frame = FloatingFrame::new(area, scale, drag.ball_size, drag.shape);
    let (width, height) = if ball { (frame.width, frame.height) } else { fit_panel(area, scale, drag.panel_width, drag.panel_height) };
    let origin = if ball {
        frame.origin(drag.ball_position)
    } else if drag.panel_position.is_some() {
        floating_location(panel_bounds(area, width, height), drag.panel_position)
    } else {
        let (x, y) = floating_panel_origin(area, frame.origin(drag.ball_position), &frame, width, height);
        POINT { x, y }
    };
    // 真实鼠标取 Win32 的虚拟桌面物理坐标；键盘和自动化仍可按起点屏的逻辑偏移定位。
    let cursor = drag.cursor_start.zip(physical_drag_cursor()).filter(|(start, point)| start != point);
    let (anchor, pointer) = cursor.unwrap_or_else(|| {
        let anchor = (origin.x + width / 2, origin.y + height / 2);
        (anchor, (anchor.0.saturating_add((dx * scale).round() as i32), anchor.1.saturating_add((dy * scale).round() as i32)))
    });
    let to = if drag.cross_monitor {
        monitors.iter().min_by_key(|monitor| {
            let pos = monitor.position();
            let size = monitor.size();
            distance_to_screen(pointer.0, pointer.1, pos.x, pos.y, size.width, size.height)
        }).unwrap_or(from)
    } else { from };
    let screen = drag.cross_monitor.then(|| monitor_id(to));
    let hwnd = window.hwnd().map_err(|reason| reason.to_string())?.0;
    if !drag.cross_monitor {
        let (offset_x, offset_y) = ((f64::from(pointer.0) - f64::from(anchor.0)) / scale,
                                   (f64::from(pointer.1) - f64::from(anchor.1)) / scale);
        let (next, position) = if ball {
            frame.drag(drag.ball_position, scale, offset_x, offset_y)
        } else {
            let bounds = panel_bounds(area, width, height);
            let next = shift_window_origin(origin, bounds, scale, offset_x, offset_y);
            (next, relative_position(next, bounds))
        };
        move_island_window(hwnd, next)?;
        return Ok((position, screen));
    }

    let target_area = monitor_work_area(to);
    let target_scale = to.scale_factor();
    let requested = scaled_drag_origin(pointer, anchor, origin, scale, target_scale);
    let (next, saved, expected_width, expected_height) = if ball {
        let target = FloatingFrame::new(target_area, target_scale, drag.ball_size, drag.shape);
        let next = clamped_drag_origin(requested, target.bounds);
        (next, target.saved_position(next), target.width, target.height)
    } else {
        let (w, h) = fit_panel(target_area, target_scale, drag.panel_width, drag.panel_height);
        let bounds = panel_bounds(target_area, w, h);
        let next = clamped_drag_origin(requested, bounds);
        (next, relative_position(next, bounds), w, h)
    };
    // 已处于目标工作区且尺寸正确时，只移动 HWND，保留鼠标捕获、原生轮廓与层级。
    let current = hwnd_rect(hwnd)?;
    if current.left >= target_area.left && current.top >= target_area.top
        && current.right <= target_area.right && current.bottom <= target_area.bottom
        && current.right - current.left == expected_width && current.bottom - current.top == expected_height {
        move_island_window(hwnd, next)?;
        return Ok((saved, screen));
    }
    arrange(
        window, drag.mode, false, "float", [screen.as_deref(), None, None], 0, 0,
        drag.panel_width, drag.panel_height, (!ball).then_some(saved), ball.then_some(saved), drag.ball_size, drag.shape,
    )?;
    Ok((saved, screen))
}

pub fn arrange(
    window: &WebviewWindow,
    mode: IslandMode,
    activate: bool,
    dock: &str,
    selected: [Option<&str>; 3],
    island_width: u16,
    island_side_length: u16,
    island_panel_width: u16,
    island_panel_height: u16,
    paper_panel_position: Option<FloatingIslandPosition>,
    floating_position: Option<FloatingIslandPosition>,
    floating_size: u16,
    floating_shape: FloatingIslandShape,
) -> Result<(), String> {
    let (monitors, primary_id) = connected_monitors(window)?;
    let monitor = placement_monitor(&monitors, primary_id.as_deref(), &selected)?.clone();
    let target = window.clone();
    let dock = dock.to_owned();
    let (send, receive) = std::sync::mpsc::sync_channel(1);
    // 定位、原生 DPI 消息和圆角裁剪在同一 UI 线程处理。
    window.run_on_main_thread(move || {
        let _ = send.send(arrange_island_on_ui(
            &target, mode, activate, &dock, &monitor, island_width, island_side_length,
            island_panel_width, island_panel_height, paper_panel_position, floating_position, floating_size, floating_shape,
        ));
    }).map_err(|error| error.to_string())?;
    receive.recv().map_err(|_| "纸笺岛窗口已关闭。".to_string())?
}

fn arrange_island_on_ui(
    window: &WebviewWindow,
    mode: IslandMode,
    activate: bool,
    dock: &str,
    monitor: &Monitor,
    island_width: u16,
    island_side_length: u16,
    island_panel_width: u16,
    island_panel_height: u16,
    paper_panel_position: Option<FloatingIslandPosition>,
    floating_position: Option<FloatingIslandPosition>,
    floating_size: u16,
    floating_shape: FloatingIslandShape,
) -> Result<(), String> {
    let scale = monitor.scale_factor();
    let area = monitor_work_area(monitor);
    let float_compact = mode == IslandMode::Compact && dock == "float";
    let floating_frame = FloatingFrame::new(area, scale, floating_size, floating_shape);
    let (width, height) = match mode {
        IslandMode::Peek => (f64::from(island_panel_width), f64::from(island_panel_height)),
        IslandMode::FloatMenu => (216.0, 120.0),
        IslandMode::FloatMenuPicker => (236.0, 252.0),
        IslandMode::Capture | IslandMode::CaptureSchedule | IslandMode::CaptureReferences
        | IslandMode::CaptureReview | IslandMode::CaptureDetails => (576.0, 320.0),
        IslandMode::CapturePicker => (576.0, 440.0),
        IslandMode::Compact if dock == "top" => (f64::from(island_width), 42.0),
        IslandMode::Compact if float_compact => (f64::from(floating_size), f64::from(floating_size)),
        IslandMode::Compact => (38.0, f64::from(island_side_length)),
    };
    let (w, h) = if float_compact { (floating_frame.width, floating_frame.height) } else {
        (((width * scale).round() as i32).min(area.right - area.left).max(1),
         ((height * scale).round() as i32).min(area.bottom - area.top).max(1))
    };
    let (x, y) = if dock == "float" && mode == IslandMode::Peek && paper_panel_position.is_some() {
        let origin = floating_location(panel_bounds(area, w, h), paper_panel_position);
        (origin.x, origin.y)
    } else if dock == "float" {
        let origin = floating_frame.origin(floating_position);
        if float_compact { (origin.x, origin.y) } else { floating_panel_origin(area, origin, &floating_frame, w, h) }
    } else {
        docked_origin(area, w, h, dock)
    };
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0;
    // DWM 的矩形背景不会遵循 GDI 圆角，窗口透明度只由 WebView 纸面绘制。
    let removed_frame_style = prepare_island_frame(hwnd)?;
    let place = |frame_flags| {
        // 折叠时缩小真实窗口，避免透明区域遮挡桌面上的其他应用。
        if unsafe { SetWindowPos(hwnd, HWND_TOPMOST, x, y, w, h, SWP_NOACTIVATE | frame_flags) } == 0 {
            let error = std::io::Error::last_os_error();
            if frame_flags & SWP_FRAMECHANGED != 0 {
                // 框架刷新失败时还原刚移除的位，让下一次重排继续完成刷新。
                unsafe { SetWindowLongW(hwnd, GWL_STYLE, GetWindowLongW(hwnd, GWL_STYLE) | removed_frame_style); }
            }
            return Err(format!("无法调整窗口：{error}"));
        }
        Ok(())
    };
    let fits = |rect: RECT| (rect.left, rect.top, rect.right, rect.bottom) == (x, y, x + w, y + h);
    place(if removed_frame_style != 0 { SWP_FRAMECHANGED } else { 0 })?;
    // 切到不同缩放的屏幕时，Tao 可能在 WM_DPICHANGED 中覆盖第一次定位。
    // 此时 DPI 已更新，再以目标屏物理像素应用一次，到位后才生成同尺寸的轮廓。
    if !fits(window_rect(window)?) {
        place(0)?;
        if !fits(window_rect(window)?) {
            return Err("纸笺岛未能对齐目标显示器。".into());
        }
    }
    // 裁剪略宽于 CSS 曲线，保留 WebView 的抗锯齿边缘。
    let radius = match (mode, dock) {
        (IslandMode::Compact, "top") => 20.0,
        (IslandMode::Compact, _) => 4.0,
        (IslandMode::Peek, "left" | "right") => 6.0,
        _ => 10.0,
    };
    let diameter = if float_compact {
        match floating_shape {
            FloatingIslandShape::Rounded => (f64::from(h) * 0.56).round() as i32,
            _ => h,
        }
    } else {
        ((radius * 2.0) * scale).round() as i32
    }.clamp(1, w.min(h));
    unsafe {
        // GDI 的圆角矩形会少算右、下各一像素，补齐窗口直边。
        let region = if float_compact && floating_shape == FloatingIslandShape::Circle {
            CreateEllipticRgn(0, 0, w + 1, h + 1)
        } else {
            CreateRoundRectRgn(0, 0, w + 1, h + 1, diameter, diameter)
        };
        if region.is_null() {
            return Err("无法创建小岛窗口轮廓。".into());
        }
        if matches!(dock, "left" | "right") {
            let (edge_left, edge_right) = if dock == "left" {
                (0, w / 2)
            } else {
                (w / 2, w)
            };
            let edge = CreateRectRgn(edge_left, 0, edge_right, h);
            if !edge.is_null() {
                CombineRgn(region, region, edge, RGN_OR);
                DeleteObject(edge);
            }
        }
        if SetWindowRgn(hwnd, region, 1) == 0 {
            DeleteObject(region);
            return Err("无法应用小岛窗口轮廓。".into());
        }
        ShowWindow(hwnd, SW_SHOWNOACTIVATE);
    }
    if activate {
        activate_window(window)?;
    }
    Ok(())
}

fn work_area(point: POINT) -> Result<RECT, String> {
    let mut info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..unsafe { std::mem::zeroed() }
    };
    unsafe {
        if GetMonitorInfoW(MonitorFromPoint(point, MONITOR_DEFAULTTONEAREST), &mut info) == 0 {
            return Err("无法确定显示器工作区。".into());
        }
    }
    Ok(info.rcWork)
}

pub fn window_rect(window: &WebviewWindow) -> Result<RECT, String> {
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0;
    hwnd_rect(hwnd)
}

fn hwnd_rect(hwnd: HWND) -> Result<RECT, String> {
    let mut rect = RECT::default();
    if unsafe { GetWindowRect(hwnd, &mut rect) } == 0 {
        return Err("无法读取窗口位置。".into());
    }
    Ok(rect)
}

pub fn window_visible(window: &WebviewWindow) -> bool {
    window
        .hwnd()
        .is_ok_and(|h| unsafe { IsWindowVisible(h.0) != 0 })
}

pub fn foreground_owner() -> Option<isize> {
    let foreground = unsafe { GetForegroundWindow() };
    if foreground.is_null() {
        return None;
    }
    // 另存为等子对话框仍属于调用者；避免在对话框上方自动弹出提醒。
    let owner = unsafe { GetAncestor(foreground, GA_ROOTOWNER) };
    Some(if owner.is_null() { foreground } else { owner } as isize)
}

// 从屏幕左/右侧中点向上下排布。第一列用满后再向内开列，避开本应用已收起的便签。
fn free_edge_slot(
    area: RECT,
    width: i32,
    height: i32,
    gap: i32,
    occupied: &[RECT],
    left_side: bool,
) -> Option<(i32, i32)> {
    let rows = ((area.bottom - area.top + gap) / (height + gap)).max(1);
    let columns = ((area.right - area.left + gap) / (width + gap)).max(1);
    let center_y = area.top + (area.bottom - area.top - height) / 2;
    let mut slots = vec![center_y];
    for distance in 1..=rows {
        for y in [
            center_y + distance * (height + gap),
            center_y - distance * (height + gap),
        ] {
            slots.push(y.clamp(area.top, area.bottom - height));
        }
    }
    for column in 0..columns {
        let x = if left_side {
            area.left + column * (width + gap)
        } else {
            area.right - width - column * (width + gap)
        };
        for &y in &slots {
            if !occupied
                .iter()
                .any(|r| x < r.right && x + width > r.left && y < r.bottom && y + height > r.top)
            {
                return Some((x, y));
            }
        }
    }
    None
}

#[cfg(test)]
mod edge_tests {
    use super::*;

    #[test]
    fn folded_notes_fit_the_work_area_of_a_left_monitor() {
        let area = RECT {
            left: -1600,
            top: -180,
            right: 0,
            bottom: 680,
        };
        let (width, height, gap) = (48, 268, 8);
        let first = free_edge_slot(area, width, height, gap, &[], false).unwrap();
        assert_eq!(first, (-48, 116));
        let first_left = free_edge_slot(area, width, height, gap, &[], true).unwrap();
        assert_eq!(first_left, (-1600, 116));
        let mut occupied = vec![];
        for _ in 0..10 {
            let (x, y) = free_edge_slot(area, width, height, gap, &occupied, false).unwrap();
            assert!(
                x >= area.left
                    && y >= area.top
                    && x + width <= area.right
                    && y + height <= area.bottom
            );
            assert!(!occupied
                .iter()
                .any(|r| x < r.right && x + width > r.left && y < r.bottom && y + height > r.top));
            occupied.push(RECT {
                left: x,
                top: y,
                right: x + width,
                bottom: y + height,
            });
        }
    }

    #[test]
    fn floating_island_stays_inside_scaled_work_area_and_panel_covers_anchor() {
        let area = RECT { left: -1640, top: -120, right: 0, bottom: 700 };
        let scale = 1.25;
        let size = crate::storage::DEFAULT_FLOATING_ISLAND_SIZE;
        let frame = FloatingFrame::new(area, scale, size, FloatingIslandShape::Circle);
        assert_eq!(frame.height, 70);
        let start = frame.origin(None);
        assert_eq!((start.x, start.y), (-90, 610));

        let (moved, saved) = frame.drag(None, scale, -80.0, -100.0);
        assert_eq!((moved.x, moved.y), (-190, 485));
        let restored = frame.origin(Some(saved));
        assert_eq!((restored.x, restored.y), (moved.x, moved.y));

        let (corner, _) = frame.drag(Some(saved), scale, -8000.0, -8000.0);
        assert_eq!((corner.x, corner.y), (-1620, -100));
        let (width, height) = fit_panel(area, scale, 576, 510);
        assert_eq!((width, height), (720, 638));
        assert_eq!(fit_panel(area, scale, 960, 900), (1200, 820));
        assert_eq!(fit_panel(area, 2.0, 960, 900), (1640, 820));
        for anchor in [start, restored, corner] {
            let (x, y) = floating_panel_origin(area, anchor, &frame, width, height);
            assert!(x >= area.left && x + width <= area.right);
            assert!(y >= area.top && y + height <= area.bottom);
            assert!(x <= anchor.x && anchor.x + frame.width <= x + width);
            assert!(y <= anchor.y && anchor.y + frame.height <= y + height);
        }
    }

    #[test]
    fn capsule_grows_inward_and_round_trips_drag_in_canonical_ball_coordinates() {
        let area = RECT { left: -1640, top: -120, right: 0, bottom: 700 };
        let circle = FloatingFrame::new(area, 1.25, 56, FloatingIslandShape::Circle);
        let rounded = FloatingFrame::new(area, 1.25, 56, FloatingIslandShape::Rounded);
        let capsule = FloatingFrame::new(area, 1.25, 56, FloatingIslandShape::Capsule);
        let right = circle.origin(None);
        let extended = capsule.origin(None);
        assert_eq!(rounded.origin(None).x, right.x);
        assert_eq!(extended.x + capsule.width, right.x + circle.width);
        assert_eq!(extended.y, right.y);

        let (moved, saved) = capsule.drag(None, 1.25, -40.0, -32.0);
        assert_eq!((moved.x, moved.y), (extended.x - 50, extended.y - 40));
        let restored = capsule.origin(Some(saved));
        assert_eq!((restored.x, restored.y), (moved.x, moved.y));
        assert_eq!(circle.origin(Some(saved)).x + circle.width / 2, moved.x + capsule.width / 2);

        let (x, y) = floating_panel_origin(area, extended, &capsule, 270, 150);
        assert!(x <= extended.x && x + 270 >= extended.x + capsule.width);
        assert!(y <= extended.y && y + 150 >= extended.y + capsule.height);
    }

    #[test]
    fn desktop_drag_keeps_physical_grip_when_crossing_negative_mixed_dpi_screen() {
        let origin = POINT { x: 35, y: 205 };
        let first_cursor = (53, 212);
        let left_cursor = (-317, 285);
        let left = scaled_drag_origin(left_cursor, first_cursor, origin, 1.0, 1.5);
        assert_eq!((left.x, left.y), (-344, 274));
        assert_eq!(distance_to_screen(left_cursor.0, left_cursor.1, -1920, -160, 1920, 1080), 0);
        assert!(distance_to_screen(left_cursor.0, left_cursor.1, 0, 0, 1920, 1080) > 0);
        let right = scaled_drag_origin(first_cursor, left_cursor, left, 1.5, 1.0);
        assert_eq!((right.x, right.y), (origin.x, origin.y));
        let target = RECT { left: -1920, top: -160, right: 0, bottom: 880 };
        let bounds = panel_bounds(target, 864, 765);
        let inside = clamped_drag_origin(left, bounds);
        assert_eq!((inside.x, inside.y), (-864, 115));
        let round_trip = floating_location(bounds, Some(relative_position(inside, bounds)));
        assert_eq!((round_trip.x, round_trip.y), (inside.x, inside.y));
    }

    #[test]
    fn top_edge_is_tied_to_work_area_and_scaled_only_on_the_target_display() {
        let zone = TopEdgeZone::for_work_area(
            RECT { left: -1600, top: -160, right: 0, bottom: 680 },
            1.25, 576,
        );
        assert_eq!(zone, TopEdgeZone { left: -1025, top: -160, right: -575, bottom: -152 });
        assert!(zone.contains((-800, -153)));
        assert!(!zone.contains((-800, -161)));
        assert!(!zone.contains((-800, -152)));
        assert!(!zone.contains((0, -159)));
    }
}

pub fn infer_note_dock_side(window: &WebviewWindow) -> Option<crate::repository::NoteDockSide> {
    let rect = window_rect(window).ok()?;
    let center = POINT {
        x: rect.left.saturating_add((rect.right - rect.left) / 2),
        y: rect.top.saturating_add((rect.bottom - rect.top) / 2),
    };
    let area = work_area(center).ok()?;
    let span = (area.right - area.left).max(1);
    if rect.left <= area.left + 32 || rect.left - area.left < span / 4 {
        Some(crate::repository::NoteDockSide::Left)
    } else {
        Some(crate::repository::NoteDockSide::Right)
    }
}

pub fn snapped_note_edge(window: &WebviewWindow) -> Option<(crate::repository::NoteDockSide, i32, i32)> {
    let rect = window_rect(window).ok()?;
    let width = (rect.right - rect.left).max(1);
    let height = (rect.bottom - rect.top).max(1);
    let center = POINT {
        x: rect.left.saturating_add(width / 2),
        y: rect.top.saturating_add(height / 2),
    };
    let area = work_area(center).ok()?;
    if (rect.left - area.left).abs() <= 10 {
        Some((
            crate::repository::NoteDockSide::Left,
            (area.left + 24).min((area.right - width).max(area.left)),
            rect.top.clamp(area.top, (area.bottom - height).max(area.top)),
        ))
    } else if (area.right - rect.right).abs() <= 10 {
        Some((
            crate::repository::NoteDockSide::Right,
            (area.right - width - 24).max(area.left),
            rect.top.clamp(area.top, (area.bottom - height).max(area.top)),
        ))
    } else {
        None
    }
}

pub fn place_note(
    window: &WebviewWindow,
    layout: &crate::repository::NoteWindow,
) -> Result<(), String> {
    place_note_with_peek(window, layout, false)
}

pub fn place_note_with_peek(
    window: &WebviewWindow,
    layout: &crate::repository::NoteWindow,
    peek: bool,
) -> Result<(), String> {
    // Tao 调整最小尺寸时会把当时的窗口尺寸重新应用一次。放在同一 UI 线程完成，
    // 避免工作线程的 SetWindowPos 被排队中的旧尺寸覆盖。
    let target = window.clone();
    let layout = layout.clone();
    let (send, receive) = std::sync::mpsc::sync_channel(1);
    window
        .run_on_main_thread(move || {
            let _ = send.send(place_note_on_ui(&target, &layout, peek));
        })
        .map_err(|error| error.to_string())?;
    receive.recv().map_err(|_| "纸笺窗口已关闭。".to_string())?
}

fn place_note_on_ui(
    window: &WebviewWindow,
    layout: &crate::repository::NoteWindow,
    peek: bool,
) -> Result<(), String> {
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0;
    let was_visible = unsafe { IsWindowVisible(hwnd) != 0 };
    let effective_collapsed = layout.collapsed && !peek;
    let width = layout.width.clamp(1, 16_384) as i32;
    let height = layout.height.clamp(1, 16_384) as i32;
    let area = work_area(POINT {
        x: layout.x.saturating_add(width / 2),
        y: layout.y.saturating_add(height / 2),
    })?;
    let scale = window
        .available_monitors()
        .map_err(|error| error.to_string())?
        .into_iter()
        .find(|monitor| {
            let origin = monitor.position();
            area.left >= origin.x
                && area.top >= origin.y
                && area.right <= origin.x.saturating_add(monitor.size().width as i32)
                && area.bottom <= origin.y.saturating_add(monitor.size().height as i32)
        })
        .map(|monitor| monitor.scale_factor())
        .unwrap_or(1.0);
    let pixels = |logical: f64| (logical * scale).round() as i32;
    let width = (if effective_collapsed {
        pixels(38.0)
    } else {
        width
    })
    .min(area.right - area.left)
    .max(1);
    let height = (if effective_collapsed {
        pixels(214.0)
    } else {
        height
    })
    .min(area.bottom - area.top)
    .max(1);
    let left_side = layout.dock_side == Some(crate::repository::NoteDockSide::Left);
    let (x, y) = if effective_collapsed {
        let occupied: Vec<_> = window
            .app_handle()
            .webview_windows()
            .values()
            .filter(|other| {
                other.label().starts_with("note-")
                    && other.label() != window.label()
                    && window_visible(other)
            })
            .filter_map(|other| window_rect(other).ok())
            .filter(|rect| rect.right - rect.left == width)
            .collect();
        free_edge_slot(area, width, height, pixels(6.0), &occupied, left_side)
            .ok_or("屏幕边缘已放满纸笺，请先展开一张。")?
    } else if layout.collapsed && peek {
        let edge_x = if left_side {
            area.left + pixels(6.0)
        } else {
            area.right - width - pixels(6.0)
        };
        let current_top = window_rect(window).ok().map(|r| r.top).unwrap_or(layout.y);
        (
            edge_x.clamp(area.left, (area.right - width).max(area.left)),
            current_top.clamp(area.top, (area.bottom - height).max(area.top)),
        )
    } else {
        (
            layout.x.clamp(area.left, area.right - width),
            layout.y.clamp(area.top, area.bottom - height),
        )
    };
    window
        .set_min_size(Some(tauri::LogicalSize::new(
            if effective_collapsed { 1.0 } else { 236.0 },
            if effective_collapsed { 1.0 } else { 180.0 },
        )))
        .map_err(|e| e.to_string())?;
    window
        .set_resizable(!effective_collapsed && !(layout.collapsed && peek))
        .map_err(|e| e.to_string())?;
    let flags = SWP_NOACTIVATE
        | SWP_NOZORDER
        | if effective_collapsed {
            // 无边框竖条不采用普通可调整窗口的系统最小跟踪宽度。
            windows_sys::Win32::UI::WindowsAndMessaging::SWP_NOSENDCHANGING
        } else {
            0
        };
    if unsafe { SetWindowPos(hwnd, std::ptr::null_mut(), x, y, width, height, flags) } == 0 {
        return Err("无法恢复纸笺窗口位置。".into());
    }
    unsafe {
        if effective_collapsed {
            let radius = pixels(12.0);
            let region = if left_side {
                CreateRoundRectRgn(-radius, 0, width + 1, height + 1, radius * 2, radius * 2)
            } else {
                CreateRoundRectRgn(0, 0, width + radius, height + 1, radius * 2, radius * 2)
            };
            if region.is_null() || SetWindowRgn(hwnd, region, 1) == 0 {
                if !region.is_null() {
                    DeleteObject(region);
                }
                return Err("无法设置纸笺边缘轮廓。".into());
            }
        } else {
            SetWindowRgn(hwnd, null_mut(), 1);
        }
    }
    if unsafe {
        SetWindowPos(
            hwnd,
            if layout.topmost || layout.collapsed {
                HWND_TOPMOST
            } else {
                HWND_NOTOPMOST
            },
            0,
            0,
            0,
            0,
            // Tao 以创建时的隐藏标志重建可缩放样式时可能清除 WS_VISIBLE。
            // 只恢复调整前已可见的便签，不抢焦点，也不提前展示新窗口。
            SWP_NOACTIVATE
                | SWP_NOSIZE
                | SWP_NOMOVE
                | if was_visible {
                    windows_sys::Win32::UI::WindowsAndMessaging::SWP_SHOWWINDOW
                } else {
                    0
                },
        )
    } == 0
    {
        return Err("无法设置纸笺窗口置顶。".into());
    }
    Ok(())
}

pub fn set_visible(window: &WebviewWindow, visible: bool) -> Result<(), String> {
    let hwnd = window.hwnd().map_err(|e| e.to_string())?;
    // 显隐都使用 Win32，避免原生显示后 Tao 的 VISIBLE 缓存仍为 false，hide 无动作。
    unsafe {
        ShowWindow(hwnd.0, if visible { SW_SHOWNOACTIVATE } else { SW_HIDE });
    }
    Ok(())
}

pub fn activate_window(window: &WebviewWindow) -> Result<(), String> {
    let handle = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
    // 仅用于用户明确点击、快捷键和托盘呼出；悬停路径不调用。
    // SetFocus 必须在拥有窗口消息队列的 UI 线程执行。
    window
        .run_on_main_thread(move || unsafe {
            let hwnd = handle as *mut std::ffi::c_void;
            if IsWindowVisible(hwnd) == 0 {
                return;
            }
            if GetForegroundWindow() != hwnd && SetForegroundWindow(hwnd) == 0 {
                return;
            }
            // 保留已经落在 WebView 子窗口中的输入焦点，避免打断编辑和选择框。
            let focused = GetFocus();
            if focused != hwnd && IsChild(hwnd, focused) == 0 {
                SetFocus(hwnd);
            }
        })
        .map_err(|e| e.to_string())
}

pub fn fullscreen_on_selected(window: &WebviewWindow, selected: Option<&str>) -> bool {
    fullscreen_on_placement(window, &[selected])
}

pub fn fullscreen_on_placement(window: &WebviewWindow, selected: &[Option<&str>]) -> bool {
    let own = match window.hwnd() {
        Ok(hwnd) => hwnd.0,
        Err(_) => return false,
    };
    let Ok((monitors, primary)) = connected_monitors(window) else { return false; };
    let monitor = match placement_monitor(&monitors, primary.as_deref(), selected) {
        Ok(monitor) => monitor,
        Err(_) => return false,
    };
    let center = POINT {
        x: monitor.position().x + monitor.size().width as i32 / 2,
        y: monitor.position().y + monitor.size().height as i32 / 2,
    };
    unsafe {
        let foreground = GetForegroundWindow();
        if foreground == null_mut()
            || foreground == own
            || IsWindowVisible(foreground) == 0
            || IsZoomed(foreground) != 0
        {
            return false;
        }
        let mut class_name = [0u16; 80];
        let len = GetClassNameW(foreground, class_name.as_mut_ptr(), class_name.len() as i32);
        let class_name = String::from_utf16_lossy(&class_name[..len.max(0) as usize]);
        if matches!(class_name.as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd") {
            return false;
        }
        let selected = MonitorFromPoint(center, MONITOR_DEFAULTTONEAREST);
        if MonitorFromWindow(foreground, MONITOR_DEFAULTTONEAREST) != selected {
            return false;
        }
        let mut info: MONITORINFO = std::mem::zeroed();
        info.cbSize = size_of::<MONITORINFO>() as u32;
        let mut rect: RECT = std::mem::zeroed();
        if GetMonitorInfoW(selected, &mut info) == 0 || GetWindowRect(foreground, &mut rect) == 0 {
            return false;
        }
        rect.left <= info.rcMonitor.left
            && rect.top <= info.rcMonitor.top
            && rect.right >= info.rcMonitor.right
            && rect.bottom >= info.rcMonitor.bottom
    }
}

pub fn screen_fingerprint(window: &WebviewWindow) -> String {
    let (monitors, primary) = connected_monitors(window).unwrap_or_default();
    let mut displays = monitors
        .iter()
        .map(|m| {
            format!(
                "{}:{:?}:{:?}:{:?}:{}",
                monitor_id(m),
                m.position(),
                m.size(),
                m.work_area(),
                m.scale_factor()
            )
        })
        .collect::<Vec<_>>();
    displays.sort_unstable();
    format!("{}|{}", primary.as_deref().unwrap_or_default(), displays.join("|"))
}
