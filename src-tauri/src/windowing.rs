use crate::repository::FloatingIslandPosition;
use std::mem::size_of;
use std::ptr::null_mut;
use tauri::{Manager, Monitor, WebviewWindow};
use windows_sys::Win32::Foundation::{HWND, POINT, RECT};
use windows_sys::Win32::Graphics::Gdi::{
    CombineRgn, CreateEllipticRgn, CreateRectRgn, CreateRoundRectRgn, DeleteObject, GetMonitorInfoW,
    MonitorFromPoint, MonitorFromWindow, SetWindowRgn, MONITORINFO, MONITOR_DEFAULTTONEAREST, RGN_OR,
};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetFocus, SetFocus};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetAncestor, GetClassNameW, GetForegroundWindow, GetWindowRect, IsChild, IsWindowVisible,
    IsZoomed, SetForegroundWindow, SetWindowPos, ShowWindow, GA_ROOTOWNER, HWND_NOTOPMOST,
    HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SW_HIDE, SW_SHOWNOACTIVATE,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum IslandMode {
    Compact,
    Peek,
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

fn material_allowed() -> bool {
    use windows_sys::Win32::Graphics::Dwm::DwmIsCompositionEnabled;
    use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};
    use windows_sys::Win32::UI::Accessibility::{HCF_HIGHCONTRASTON, HIGHCONTRASTW};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        SystemParametersInfoW, SPI_GETDISABLEOVERLAPPEDCONTENT, SPI_GETHIGHCONTRAST,
    };
    unsafe {
        let mut transparent = 0_u32;
        let mut size = size_of::<u32>() as u32;
        let mut composition = 0;
        let mut reduced_effects = 0_i32;
        let read_transparency = RegGetValueW(
            HKEY_CURRENT_USER,
            windows_sys::core::w!(
                "Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize"
            ),
            windows_sys::core::w!("EnableTransparency"),
            RRF_RT_REG_DWORD,
            null_mut(),
            (&mut transparent as *mut u32).cast(),
            &mut size,
        );
        let read_effects = SystemParametersInfoW(
            SPI_GETDISABLEOVERLAPPEDCONTENT,
            0,
            (&mut reduced_effects as *mut i32).cast(),
            0,
        );
        let mut contrast: HIGHCONTRASTW = std::mem::zeroed();
        contrast.cbSize = size_of::<HIGHCONTRASTW>() as u32;
        let read_contrast = SystemParametersInfoW(
            SPI_GETHIGHCONTRAST,
            contrast.cbSize,
            (&mut contrast as *mut HIGHCONTRASTW).cast(),
            0,
        );
        read_transparency == 0
            && read_effects != 0
            && read_contrast != 0
            && contrast.dwFlags & HCF_HIGHCONTRASTON == 0
            && transparent != 0
            && reduced_effects == 0
            && DwmIsCompositionEnabled(&mut composition) >= 0
            && composition != 0
    }
}

fn set_backdrop(hwnd: HWND, enabled: bool) -> bool {
    use windows_sys::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMSBT_NONE, DWMSBT_TRANSIENTWINDOW, DWMWA_SYSTEMBACKDROP_TYPE,
    };
    let effect = if enabled {
        DWMSBT_TRANSIENTWINDOW
    } else {
        DWMSBT_NONE
    };
    let applied = unsafe {
        DwmSetWindowAttribute(
            hwnd,
            DWMWA_SYSTEMBACKDROP_TYPE as u32,
            (&effect as *const i32).cast(),
            size_of::<i32>() as u32,
        )
    };
    applied >= 0
}

type MaterialGeometry = (isize, i32, i32, i32, i32);

#[derive(Default, Clone)]
pub struct CheckedMaterial(std::collections::BTreeMap<MaterialGeometry, &'static str>);

impl CheckedMaterial {
    pub fn apply(&mut self, hwnd: HWND, enabled: bool) -> &'static str {
        use windows_sys::Win32::Graphics::Dwm::DwmFlush;
        if !enabled || !material_allowed() {
            set_backdrop(hwnd, false);
            return if enabled {
                "system-limited"
            } else {
                "solid-requested"
            };
        }
        let Some(geometry) = visible_capsule(hwnd) else {
            set_backdrop(hwnd, false);
            return "unobservable";
        };
        if let Some(&result) = self.0.get(&geometry) {
            if result == "verified" && !set_backdrop(hwnd, true) {
                set_backdrop(hwnd, false);
                return "system-limited";
            }
            if result != "verified" {
                set_backdrop(hwnd, false);
            }
            return result;
        }
        // GetWindowRgn 能证明命中区域正确，但不能证明 DWM 的背景也按圆角裁切。
        set_backdrop(hwnd, false);
        let read = || {
            if unsafe { DwmFlush() } < 0 || visible_capsule(hwnd) != Some(geometry) {
                return None;
            }
            sample_corners(hwnd, geometry)
        };
        let Some(before) = read() else {
            return "unobservable";
        };
        if !set_backdrop(hwnd, true) {
            return "system-limited";
        }
        // 在后台线程等待桌面材质的首次转场，整个判断只接触四角和四个相邻参照像素。
        std::thread::sleep(std::time::Duration::from_millis(140));
        let result = match read() {
            Some(after) => compare_corners(before, after),
            None => "unobservable",
        };
        if result != "verified" {
            set_backdrop(hwnd, false);
        }
        // 动态背景、工作区切换等短暂情况只影响本次展开周期。只复用已经证实的判断，
        // 下次回到常驻状态或显示配置改变时才允许重测，不做后台循环探测。
        if result != "unobservable" {
            self.0.insert(geometry, result);
        }
        result
    }
}

fn visible_capsule(hwnd: HWND) -> Option<MaterialGeometry> {
    use windows_sys::Win32::System::StationsAndDesktops::{
        GetThreadDesktop, GetUserObjectInformationW, UOI_IO,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowThreadProcessId, WindowFromPoint, GA_ROOT,
    };
    unsafe {
        let desktop = GetThreadDesktop(GetWindowThreadProcessId(hwnd, null_mut()));
        let mut input_desktop = 0_i32;
        if desktop.is_null()
            || GetUserObjectInformationW(
                desktop,
                UOI_IO,
                (&mut input_desktop as *mut i32).cast(),
                size_of::<i32>() as u32,
                null_mut(),
            ) == 0
            || input_desktop == 0
            || IsWindowVisible(hwnd) == 0
        {
            return None;
        }
        let mut rect: RECT = std::mem::zeroed();
        if GetWindowRect(hwnd, &mut rect) == 0 {
            return None;
        }
        let center = POINT {
            x: rect.left + (rect.right - rect.left) / 2,
            y: rect.top + (rect.bottom - rect.top) / 2,
        };
        if GetAncestor(WindowFromPoint(center), GA_ROOT) != hwnd {
            return None;
        }
        let monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        Some((
            monitor as isize,
            rect.left,
            rect.top,
            rect.right,
            rect.bottom,
        ))
    }
}

fn sample_corners(hwnd: HWND, geometry: MaterialGeometry) -> Option<[u32; 8]> {
    use windows_sys::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, GetDC, GetPixel,
        GetWindowRgn, PtInRegion, ReleaseDC, SelectObject, CAPTUREBLT, SRCCOPY,
    };
    let (_, left, top, right, bottom) = geometry;
    let xs = [
        left + 1,
        right - 2,
        left + 1,
        right - 2,
        left - 2,
        right + 1,
        left - 2,
        right + 1,
    ];
    let ys = [
        top + 1,
        top + 1,
        bottom - 2,
        bottom - 2,
        top + 1,
        top + 1,
        bottom - 2,
        bottom - 2,
    ];
    unsafe {
        let region = CreateRectRgn(0, 0, 0, 0);
        if region.is_null() {
            return None;
        }
        let outside = GetWindowRgn(hwnd, region) > 1
            && (0..4).all(|i| PtInRegion(region, xs[i] - left, ys[i] - top) == 0);
        DeleteObject(region);
        if !outside {
            return None;
        }
        let screen = GetDC(null_mut());
        if screen.is_null() {
            return None;
        }
        // CAPTUREBLT 包含分层窗口的最终合成结果。位图始终只有一个像素，不保留任何桌面图像。
        let dc = CreateCompatibleDC(screen);
        let pixel = CreateCompatibleBitmap(screen, 1, 1);
        let previous = if !dc.is_null() && !pixel.is_null() {
            SelectObject(dc, pixel)
        } else {
            null_mut()
        };
        let mut colors = [u32::MAX; 8];
        if !previous.is_null() {
            for (i, color) in colors.iter_mut().enumerate() {
                if BitBlt(dc, 0, 0, 1, 1, screen, xs[i], ys[i], SRCCOPY | CAPTUREBLT) != 0 {
                    *color = GetPixel(dc, 0, 0);
                }
            }
            SelectObject(dc, previous);
        }
        if !pixel.is_null() {
            DeleteObject(pixel);
        }
        if !dc.is_null() {
            DeleteDC(dc);
        }
        ReleaseDC(null_mut(), screen);
        (!colors.contains(&u32::MAX)).then_some(colors)
    }
}

fn compare_corners(before: [u32; 8], after: [u32; 8]) -> &'static str {
    let close = |a: u32, b: u32| {
        [0, 8, 16]
            .iter()
            .all(|shift| ((a >> shift) & 255_u32).abs_diff((b >> shift) & 255_u32) <= 1)
    };
    // 参照点发生变化说明背景正在动，不把它归因为材质虚边。
    if (4..8).any(|i| !close(before[i], after[i])) {
        return "unobservable";
    }
    let changed = (0..4).filter(|&i| !close(before[i], after[i])).count();
    if changed >= 2 {
        return "edge-detected";
    }
    if changed == 1 || before[..4].iter().all(|&value| close(value, 0x00d3d3d3)) {
        return "unobservable";
    }
    "verified"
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
    let connected = |id: &str| monitors.iter().find(|monitor| monitor_id(monitor) == id);
    // 临时断开的目标仅用于回退。保留已选的标识，重连后自动回到该屏幕。
    selected.and_then(connected)
        .or_else(|| primary_id.as_deref().and_then(connected))
        .or_else(|| monitors.first())
        .cloned()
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

fn floating_side(area: RECT, scale: f64, size: u16) -> i32 {
    ((f64::from(size) * scale).round() as i32)
        .min(area.right - area.left)
        .min(area.bottom - area.top)
        .max(1)
}

fn floating_bounds(area: RECT, scale: f64, side: i32) -> RECT {
    let wanted = (FLOATING_ISLAND_MARGIN * scale).round() as i32;
    let margin_x = wanted.min((area.right - area.left - side).max(0) / 2);
    let margin_y = wanted.min((area.bottom - area.top - side).max(0) / 2);
    RECT {
        left: area.left + margin_x,
        top: area.top + margin_y,
        right: area.right - margin_x - side,
        bottom: area.bottom - margin_y - side,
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

fn floating_drag_location(bounds: RECT, origin: POINT, scale: f64, dx: f64, dy: f64) -> (POINT, FloatingIslandPosition) {
    let coordinate = |start: i32, end: i32, original: i32, delta: f64| {
        let next = original.saturating_add((delta * scale).round() as i32).clamp(start, end);
        let relative = if start == end { FloatingIslandPosition::SCALE } else {
            (f64::from(next - start) / f64::from(end - start)
                * f64::from(FloatingIslandPosition::SCALE)).round() as u16
        };
        (next, relative)
    };
    let (x, relative_x) = coordinate(bounds.left, bounds.right, origin.x, dx);
    let (y, relative_y) = coordinate(bounds.top, bounds.bottom, origin.y, dy);
    (POINT { x, y }, FloatingIslandPosition { x: relative_x, y: relative_y })
}

fn floating_panel_origin(area: RECT, origin: POINT, side: i32, width: i32, height: i32) -> (i32, i32) {
    // 展开的面板覆盖球原来的落点，悬停展开时光标不会直接落在窗外。
    let inside = |start: i32, end: i32, anchor: i32, length: i32| {
        let edge = if anchor + side / 2 > start + (end - start) / 2 {
            anchor + side - length
        } else {
            anchor
        };
        edge.clamp(start, end - length)
    };
    (inside(area.left, area.right, origin.x, width), inside(area.top, area.bottom, origin.y, height))
}

pub fn drag_floating_island(
    window: &WebviewWindow,
    selected: Option<&str>,
    saved: Option<FloatingIslandPosition>,
    floating_size: u16,
    dx: f64,
    dy: f64,
) -> Result<FloatingIslandPosition, String> {
    let monitor = selected_monitor(window, selected)?;
    let scale = monitor.scale_factor();
    let area = monitor_work_area(&monitor);
    let bounds = floating_bounds(area, scale, floating_side(area, scale, floating_size));
    let (next, position) = floating_drag_location(bounds, floating_location(bounds, saved), scale, dx, dy);
    let hwnd = window.hwnd().map_err(|error| error.to_string())?.0;
    if unsafe { SetWindowPos(hwnd, null_mut(), next.x, next.y, 0, 0, SWP_NOACTIVATE | SWP_NOSIZE | SWP_NOZORDER) } == 0 {
        return Err("暂时无法移动悬浮球。".into());
    }
    Ok(position)
}

pub fn arrange(
    window: &WebviewWindow,
    mode: IslandMode,
    activate: bool,
    dock: &str,
    selected: Option<&str>,
    island_width: u16,
    island_side_length: u16,
    island_panel_height: u16,
    floating_position: Option<FloatingIslandPosition>,
    floating_size: u16,
) -> Result<(), String> {
    let monitor = selected_monitor(window, selected)?;
    let target = window.clone();
    let dock = dock.to_owned();
    let (send, receive) = std::sync::mpsc::sync_channel(1);
    // 定位、原生 DPI 消息和圆角裁剪在同一 UI 线程处理。
    window.run_on_main_thread(move || {
        let _ = send.send(arrange_island_on_ui(
            &target, mode, activate, &dock, &monitor, island_width, island_side_length,
            island_panel_height, floating_position, floating_size,
        ));
    }).map_err(|error| error.to_string())?;
    receive.recv().map_err(|_| "事务岛窗口已关闭。".to_string())?
}

fn arrange_island_on_ui(
    window: &WebviewWindow,
    mode: IslandMode,
    activate: bool,
    dock: &str,
    monitor: &Monitor,
    island_width: u16,
    island_side_length: u16,
    island_panel_height: u16,
    floating_position: Option<FloatingIslandPosition>,
    floating_size: u16,
) -> Result<(), String> {
    let scale = monitor.scale_factor();
    let area = monitor_work_area(monitor);
    let float_compact = mode == IslandMode::Compact && dock == "float";
    let side = floating_side(area, scale, floating_size);
    let (width, height) = match mode {
        IslandMode::Peek if matches!(dock, "top" | "float") => (576.0, f64::from(island_panel_height)),
        IslandMode::Peek => (360.0, f64::from(island_panel_height)),
        IslandMode::Capture => (576.0, 104.0),
        IslandMode::CaptureSchedule => (576.0, 146.0),
        IslandMode::CaptureReferences => (576.0, 150.0),
        IslandMode::CaptureReview => (576.0, 188.0),
        IslandMode::CaptureDetails => (576.0, 230.0),
        IslandMode::CapturePicker => (576.0, 440.0),
        IslandMode::Compact if dock == "top" => (f64::from(island_width), 42.0),
        IslandMode::Compact if float_compact => (f64::from(floating_size), f64::from(floating_size)),
        IslandMode::Compact => (38.0, f64::from(island_side_length)),
    };
    let (w, h) = if float_compact { (side, side) } else {
        (((width * scale).round() as i32).min(area.right - area.left).max(1),
         ((height * scale).round() as i32).min(area.bottom - area.top).max(1))
    };
    let (x, y) = if dock == "float" {
        let origin = floating_location(floating_bounds(area, scale, side), floating_position);
        if float_compact { (origin.x, origin.y) } else { floating_panel_origin(area, origin, side, w, h) }
    } else {
        let x = match dock {
            "left" => area.left,
            "right" => area.right - w,
            _ => area.left + (area.right - area.left - w) / 2,
        };
        let y = if dock == "top" { area.top } else { area.top + (area.bottom - area.top - h) / 2 };
        (x, y)
    };
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0;
    if mode != IslandMode::Compact || dock != "top" {
        set_backdrop(hwnd, false);
    }
    let place = || {
        // 折叠时缩小真实窗口，避免透明区域遮挡桌面上的其他应用。
        if unsafe { SetWindowPos(hwnd, HWND_TOPMOST, x, y, w, h, SWP_NOACTIVATE) } == 0 {
            return Err(format!("无法调整窗口：{}", std::io::Error::last_os_error()));
        }
        Ok(())
    };
    let fits = |rect: RECT| (rect.left, rect.top, rect.right, rect.bottom) == (x, y, x + w, y + h);
    place()?;
    // 切到不同缩放的屏幕时，Tao 可能在 WM_DPICHANGED 中覆盖第一次定位。
    // 此时 DPI 已更新，再以目标屏物理像素应用一次，到位后才生成同尺寸的轮廓。
    if !fits(window_rect(window)?) {
        place()?;
        if !fits(window_rect(window)?) {
            return Err("事务岛未能对齐目标显示器。".into());
        }
    }
    // 裁剪略宽于 CSS 曲线，保留 WebView 的抗锯齿边缘。
    let radius = match (mode, dock) {
        (IslandMode::Compact, "top") => 20.0,
        (IslandMode::Compact, _) => 4.0,
        (IslandMode::Peek, "left" | "right") => 6.0,
        _ => 10.0,
    };
    let diameter = (((radius * 2.0) * scale).round() as i32).clamp(1, w.min(h));
    unsafe {
        // GDI 的圆角矩形会少算右、下各一像素，补齐窗口直边。
        let region = if float_compact {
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
    let mut rect: RECT = unsafe { std::mem::zeroed() };
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0;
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

// 从屏幕右侧中点向上下排布。第一列用满后再向左开列，避开本应用已收起的便签。
fn free_edge_slot(
    area: RECT,
    width: i32,
    height: i32,
    gap: i32,
    occupied: &[RECT],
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
        let x = area.right - width - column * (width + gap);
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
    fn distinguish_visible_acrylic_fringe_from_a_moving_desktop() {
        let before = [
            0xEEECEA, 0xF0ECEB, 0xFFFFFF, 0xFFFFFF, 0xFFFFFF, 0xFFFFFF, 0xFFFFFF, 0xFFFFFF,
        ];
        assert_eq!(compare_corners(before, before), "verified");
        let mut after = before;
        after[..4].fill(0xD3D3D3);
        assert_eq!(compare_corners(before, after), "edge-detected");
        after[7] = 0xDDDDDD;
        assert_eq!(compare_corners(before, after), "unobservable");
        assert_eq!(
            compare_corners([0xD3D3D3; 8], [0xD3D3D3; 8]),
            "unobservable"
        );
    }

    #[test]
    fn folded_notes_fit_the_work_area_of_a_left_monitor() {
        let area = RECT {
            left: -1600,
            top: -180,
            right: 0,
            bottom: 680,
        };
        let (width, height, gap) = (48, 268, 8);
        let first = free_edge_slot(area, width, height, gap, &[]).unwrap();
        assert_eq!(first, (-48, 116));
        let mut occupied = vec![];
        for _ in 0..10 {
            let (x, y) = free_edge_slot(area, width, height, gap, &occupied).unwrap();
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
        let side = floating_side(area, scale, crate::storage::DEFAULT_FLOATING_ISLAND_SIZE);
        assert_eq!(side, 70);
        let bounds = floating_bounds(area, scale, side);
        let start = floating_location(bounds, None);
        assert_eq!((start.x, start.y), (-90, 610));

        let (moved, saved) = floating_drag_location(bounds, start, scale, -80.0, -100.0);
        assert_eq!((moved.x, moved.y), (-190, 485));
        let restored = floating_location(bounds, Some(saved));
        assert_eq!((restored.x, restored.y), (moved.x, moved.y));

        let (corner, _) = floating_drag_location(bounds, moved, scale, -8000.0, -8000.0);
        assert_eq!((corner.x, corner.y), (-1620, -100));
        let (width, height) = (720, 638);
        for anchor in [start, restored, corner] {
            let (x, y) = floating_panel_origin(area, anchor, side, width, height);
            assert!(x >= area.left && x + width <= area.right);
            assert!(y >= area.top && y + height <= area.bottom);
            assert!(x <= anchor.x && anchor.x + side <= x + width);
            assert!(y <= anchor.y && anchor.y + side <= y + height);
        }
    }
}

pub fn place_note(
    window: &WebviewWindow,
    layout: &crate::repository::NoteWindow,
) -> Result<(), String> {
    // Tao 调整最小尺寸时会把当时的窗口尺寸重新应用一次。放在同一 UI 线程完成，
    // 避免工作线程的 SetWindowPos 被排队中的旧尺寸覆盖。
    let target = window.clone();
    let layout = layout.clone();
    let (send, receive) = std::sync::mpsc::sync_channel(1);
    window
        .run_on_main_thread(move || {
            let _ = send.send(place_note_on_ui(&target, &layout));
        })
        .map_err(|error| error.to_string())?;
    receive.recv().map_err(|_| "便签窗口已关闭。".to_string())?
}

fn place_note_on_ui(
    window: &WebviewWindow,
    layout: &crate::repository::NoteWindow,
) -> Result<(), String> {
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0;
    let was_visible = unsafe { IsWindowVisible(hwnd) != 0 };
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
    let width = (if layout.collapsed {
        pixels(38.0)
    } else {
        width
    })
    .min(area.right - area.left)
    .max(1);
    let height = (if layout.collapsed {
        pixels(214.0)
    } else {
        height
    })
    .min(area.bottom - area.top)
    .max(1);
    let (x, y) = if layout.collapsed {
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
        free_edge_slot(area, width, height, pixels(6.0), &occupied)
            .ok_or("屏幕边缘已放满便签，请先展开一张。")?
    } else {
        (
            layout.x.clamp(area.left, area.right - width),
            layout.y.clamp(area.top, area.bottom - height),
        )
    };
    window
        .set_min_size(Some(tauri::LogicalSize::new(
            if layout.collapsed { 1.0 } else { 236.0 },
            if layout.collapsed { 1.0 } else { 180.0 },
        )))
        .map_err(|e| e.to_string())?;
    window
        .set_resizable(!layout.collapsed)
        .map_err(|e| e.to_string())?;
    let flags = SWP_NOACTIVATE
        | SWP_NOZORDER
        | if layout.collapsed {
            // 无边框竖条不采用普通可调整窗口的系统最小跟踪宽度。
            windows_sys::Win32::UI::WindowsAndMessaging::SWP_NOSENDCHANGING
        } else {
            0
        };
    if unsafe { SetWindowPos(hwnd, std::ptr::null_mut(), x, y, width, height, flags) } == 0 {
        return Err("无法恢复便签窗口位置。".into());
    }
    unsafe {
        if layout.collapsed {
            let radius = pixels(12.0);
            let region = CreateRoundRectRgn(0, 0, width + radius, height + 1, radius * 2, radius * 2);
            if region.is_null() || SetWindowRgn(hwnd, region, 1) == 0 {
                if !region.is_null() {
                    DeleteObject(region);
                }
                return Err("无法设置便签边缘轮廓。".into());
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
        return Err("无法设置便签窗口置顶。".into());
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
    let own = match window.hwnd() {
        Ok(hwnd) => hwnd.0,
        Err(_) => return false,
    };
    let monitor = match selected_monitor(window, selected) {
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
