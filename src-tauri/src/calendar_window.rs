use serde::{Deserialize, Serialize};
use std::ptr::{null, null_mut};
use std::sync::Mutex;
use tauri::WebviewWindow;
use windows_sys::Win32::Foundation::{GetLastError, SetLastError, POINT, RECT};
use windows_sys::Win32::Graphics::Gdi::ScreenToClient;
use windows_sys::Win32::UI::WindowsAndMessaging::*;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum WeekStart {
    #[default]
    Sunday,
    Monday,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarPreferences {
    pub opacity: f64,
    pub embedded: bool,
    pub topmost: bool,
    #[serde(default = "default_lunar")]
    pub show_lunar: bool,
    #[serde(default)]
    pub week_start: WeekStart,
    #[serde(default)]
    pub gan_zhi: bool,
}

fn default_lunar() -> bool {
    true
}
impl Default for CalendarPreferences {
    fn default() -> Self {
        Self {
            opacity: 1.0,
            embedded: false,
            topmost: false,
            show_lunar: true,
            week_start: WeekStart::default(),
            gan_zhi: false,
        }
    }
}

struct OriginalStyle {
    style: isize,
    ex_style: isize,
}

pub struct CalendarState {
    transition: Mutex<Option<OriginalStyle>>,
    preferences: Mutex<Option<CalendarPreferences>>,
}

impl CalendarState {
    pub fn new() -> Self {
        Self {
            transition: Mutex::new(None),
            preferences: Mutex::new(None),
        }
    }

    pub fn get(&self) -> Result<Option<CalendarPreferences>, String> {
        Ok(self
            .preferences
            .lock()
            .map_err(|_| "日历设置暂不可用")?
            .clone())
    }

    pub fn apply(
        &self,
        window: &WebviewWindow,
        value: CalendarPreferences,
    ) -> Result<CalendarPreferences, String> {
        validate(&value)?;
        let mut original = self.transition.lock().map_err(|_| "日历窗口暂不可用")?;
        let previous = self.get()?.unwrap_or_default();
        let hwnd = window.hwnd().map_err(|e| e.to_string())?.0;
        unsafe {
            if value.embedded && original.is_none() {
                let host = desktop_host()?;
                let style = GetWindowLongPtrW(hwnd, GWL_STYLE);
                let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
                let mut rect: RECT = std::mem::zeroed();
                if GetWindowRect(hwnd, &mut rect) == 0 {
                    return Err("无法读取日历位置，尚未嵌入桌面。".into());
                }
                SetWindowPos(
                    hwnd,
                    HWND_NOTOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                );
                SetWindowLongPtrW(
                    hwnd,
                    GWL_STYLE,
                    (style & !(WS_POPUP as isize)) | WS_CHILD as isize,
                );
                SetLastError(0);
                SetParent(hwnd, host);
                let error = GetLastError();
                if GetParent(hwnd) != host {
                    SetParent(hwnd, null_mut());
                    SetWindowLongPtrW(hwnd, GWL_STYLE, style);
                    SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex_style);
                    SetWindowPos(
                        hwnd,
                        if previous.topmost {
                            HWND_TOPMOST
                        } else {
                            HWND_NOTOPMOST
                        },
                        rect.left,
                        rect.top,
                        rect.right - rect.left,
                        rect.bottom - rect.top,
                        SWP_FRAMECHANGED | SWP_NOACTIVATE,
                    );
                    *self.preferences.lock().map_err(|_| "日历设置暂不可用")? =
                        Some(observed_preferences(hwnd, &previous));
                    return Err(format!(
                        "此桌面环境暂不支持嵌入，已保留普通窗口（{error}）。"
                    ));
                }
                let mut point = POINT {
                    x: rect.left,
                    y: rect.top,
                };
                ScreenToClient(host, &mut point);
                SetWindowPos(
                    hwnd,
                    HWND_TOP,
                    point.x,
                    point.y,
                    rect.right - rect.left,
                    rect.bottom - rect.top,
                    SWP_FRAMECHANGED | SWP_NOACTIVATE,
                );
                *original = Some(OriginalStyle { style, ex_style });
            } else if !value.embedded {
                if let Some(saved) = original.as_ref() {
                    let mut rect: RECT = std::mem::zeroed();
                    if GetWindowRect(hwnd, &mut rect) == 0 {
                        return Err("无法读取日历位置，尚未恢复普通窗口。".into());
                    }
                    SetLastError(0);
                    let previous_parent = SetParent(hwnd, null_mut());
                    let error = GetLastError();
                    if previous_parent.is_null() && error != 0 {
                        *self.preferences.lock().map_err(|_| "日历设置暂不可用")? =
                            Some(observed_preferences(hwnd, &previous));
                        return Err(format!("暂时无法恢复普通窗口，请重试（{error}）。"));
                    }
                    // SetParent(NULL) 以 Desktop 为父窗口，但不清除 WS_CHILD。
                    // 必须先恢复原样式，再判断是否已回到普通顶层窗口。
                    SetWindowLongPtrW(hwnd, GWL_STYLE, saved.style);
                    SetWindowLongPtrW(hwnd, GWL_EXSTYLE, saved.ex_style);
                    SetWindowPos(
                        hwnd,
                        HWND_NOTOPMOST,
                        rect.left,
                        rect.top,
                        rect.right - rect.left,
                        rect.bottom - rect.top,
                        SWP_FRAMECHANGED | SWP_NOACTIVATE,
                    );
                    if has_embedded_parent(hwnd)
                        || GetWindowLongPtrW(hwnd, GWL_STYLE) & WS_CHILD as isize != 0
                    {
                        *self.preferences.lock().map_err(|_| "日历设置暂不可用")? =
                            Some(observed_preferences(hwnd, &previous));
                        return Err("普通窗口样式尚未完全恢复，请重试。".into());
                    }
                    *original = None;
                }
            }
            // Tao 窗口类使用 CS_OWNDC，Windows 不允许再设置 WS_EX_LAYERED。
            // 月历使用原生透明背景，不透明度由 WebView 对整张月历内容合成。
            if !value.embedded {
                SetWindowPos(
                    hwnd,
                    if value.topmost {
                        HWND_TOPMOST
                    } else {
                        HWND_NOTOPMOST
                    },
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                );
            }
        }
        let actual = unsafe { observed_preferences(hwnd, &value) };
        *self.preferences.lock().map_err(|_| "日历设置暂不可用")? = Some(actual.clone());
        if actual.embedded != value.embedded || actual.topmost != value.topmost {
            return Err("部分设置未能生效，已显示当前窗口状态。".into());
        }
        Ok(actual)
    }
}

unsafe fn observed_preferences(
    hwnd: *mut std::ffi::c_void,
    fallback: &CalendarPreferences,
) -> CalendarPreferences {
    let extended = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
    CalendarPreferences {
        embedded: has_embedded_parent(hwnd),
        topmost: extended & WS_EX_TOPMOST as isize != 0,
        ..fallback.clone()
    }
}

pub(crate) unsafe fn has_embedded_parent(hwnd: *mut std::ffi::c_void) -> bool {
    // GA_PARENT 只取父窗口，不将普通弹出窗口的 owner 误当作桌面宿主。
    let parent = GetAncestor(hwnd, GA_PARENT);
    !parent.is_null() && parent != GetDesktopWindow()
}

pub(crate) fn validate(preferences: &CalendarPreferences) -> Result<(), String> {
    if !preferences.opacity.is_finite() || !(0.35..=1.0).contains(&preferences.opacity) {
        return Err("透明度需在 35% 到 100% 之间。".into());
    }
    if preferences.embedded && preferences.topmost {
        return Err("嵌入桌面时，请先关闭置顶。".into());
    }
    Ok(())
}

unsafe fn desktop_host() -> Result<*mut std::ffi::c_void, String> {
    let wide = |text: &str| text.encode_utf16().chain(Some(0)).collect::<Vec<_>>();
    let progman = FindWindowW(wide("Progman").as_ptr(), null());
    if progman.is_null() {
        return Err("未找到 Windows 桌面，已保留普通日历窗口。".into());
    }
    // 只使用 Explorer 已存在的桌面 WorkerW，不发送创建桌面的私有消息。
    let child = FindWindowExW(progman, null_mut(), wide("WorkerW").as_ptr(), null());
    if !child.is_null() {
        return Ok(child);
    }
    let mut result: *mut std::ffi::c_void = null_mut();
    EnumWindows(Some(find_worker), &mut result as *mut _ as isize);
    if result.is_null() {
        Err("当前桌面没有可用的嵌入区域，已保留普通日历窗口。".into())
    } else {
        Ok(result)
    }
}

unsafe extern "system" fn find_worker(hwnd: *mut std::ffi::c_void, parameter: isize) -> i32 {
    let def_view: Vec<u16> = "SHELLDLL_DefView".encode_utf16().chain(Some(0)).collect();
    if !FindWindowExW(hwnd, null_mut(), def_view.as_ptr(), null()).is_null() {
        let worker: Vec<u16> = "WorkerW".encode_utf16().chain(Some(0)).collect();
        let next = FindWindowExW(null_mut(), hwnd, worker.as_ptr(), null());
        if !next.is_null() {
            let mut original_pid = 0;
            let mut next_pid = 0;
            GetWindowThreadProcessId(hwnd, &mut original_pid);
            GetWindowThreadProcessId(next, &mut next_pid);
            if original_pid == next_pid {
                *(parameter as *mut *mut std::ffi::c_void) = next;
                return 0;
            }
        }
    }
    1
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn minimum_opacity_round_trips_without_quantization() {
        let preferences = CalendarPreferences {
            opacity: 0.35,
            ..CalendarPreferences::default()
        };
        let encoded = serde_json::to_vec(&preferences).unwrap();
        let reopened: CalendarPreferences = serde_json::from_slice(&encoded).unwrap();
        assert_eq!(reopened.opacity, 0.35);
        validate(&reopened).unwrap();
    }

    #[test]
    fn week_start_defaults_for_existing_data_and_round_trips_monday() {
        let mut preferences: CalendarPreferences = serde_json::from_str(
            r#"{"opacity":0.8,"embedded":false,"topmost":true,"showLunar":false}"#,
        )
        .unwrap();
        assert_eq!(preferences.week_start, WeekStart::Sunday);
        assert!(!preferences.show_lunar);
        preferences.week_start = WeekStart::Monday;
        let encoded = serde_json::to_value(&preferences).unwrap();
        assert_eq!(encoded["weekStart"], "monday");
        let reopened: CalendarPreferences = serde_json::from_value(encoded).unwrap();
        assert_eq!(reopened.week_start, WeekStart::Monday);
    }
}
