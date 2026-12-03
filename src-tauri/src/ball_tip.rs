use crate::{windowing::IslandMode, Runtime};
use std::{cell::RefCell, mem::size_of, ptr::null_mut};
use tauri::{State, WebviewWindow};
use windows_sys::Win32::{
    Foundation::{HWND, RECT},
    Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST},
    UI::{
        Controls::{
            InitCommonControlsEx, ICC_BAR_CLASSES, INITCOMMONCONTROLSEX, TOOLTIPS_CLASSW,
            TTF_ABSOLUTE, TTF_TRACK, TTF_TRANSPARENT, TTM_ADDTOOLW,
            TTM_SETMAXTIPWIDTH, TTM_TRACKACTIVATE, TTM_TRACKPOSITION, TTS_ALWAYSTIP, TTS_NOPREFIX,
            TTTOOLINFOW,
        },
        WindowsAndMessaging::{
            CreateWindowExW, DestroyWindow, GetWindowRect, SendMessageW, WS_EX_NOACTIVATE,
            WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
        },
    },
};

// The native ball has a shaped HWND. An owned, non-activating tooltip can extend past that region.
thread_local! { static TIP: RefCell<Option<BallTip>> = const { RefCell::new(None) }; }

struct BallTip {
    window: HWND,
    text: Vec<u16>,
}

impl Drop for BallTip {
    fn drop(&mut self) {
        unsafe {
            DestroyWindow(self.window);
        }
    }
}

impl BallTip {
    unsafe fn show(owner: HWND, text: String, scale: f64) -> Option<Self> {
        let mut ball = RECT::default();
        let mut monitor = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if GetWindowRect(owner, &mut ball) == 0
            || GetMonitorInfoW(
                MonitorFromWindow(owner, MONITOR_DEFAULTTONEAREST),
                &mut monitor,
            ) == 0
        {
            return None;
        }
        let controls = INITCOMMONCONTROLSEX {
            dwSize: size_of::<INITCOMMONCONTROLSEX>() as u32,
            dwICC: ICC_BAR_CLASSES,
        };
        if InitCommonControlsEx(&controls) == 0 {
            return None;
        }
        let window = CreateWindowExW(
            WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TRANSPARENT,
            TOOLTIPS_CLASSW,
            null_mut(),
            WS_POPUP | TTS_ALWAYSTIP | TTS_NOPREFIX,
            0,
            0,
            0,
            0,
            owner,
            null_mut(),
            null_mut(),
            null_mut(),
        );
        if window.is_null() {
            return None;
        }
        let mut tip = Self {
            window,
            text: text.encode_utf16().chain([0]).collect(),
        };
        let info = TTTOOLINFOW {
            cbSize: size_of::<TTTOOLINFOW>() as u32,
            uFlags: TTF_TRACK | TTF_ABSOLUTE | TTF_TRANSPARENT,
            hwnd: owner,
            uId: 1,
            lpszText: tip.text.as_mut_ptr(),
            ..Default::default()
        };
        let param = &info as *const TTTOOLINFOW as isize;
        let work = monitor.rcWork;
        let gap = (6. * scale).ceil() as i32;
        let width = (320. * scale).ceil() as i32;
        SendMessageW(
            window,
            TTM_SETMAXTIPWIDTH,
            0,
            width.min(work.right - work.left - gap * 2).max(1) as isize,
        );
        if SendMessageW(window, TTM_ADDTOOLW, 0, param) == 0 {
            return None;
        }
        // Comctl32 only calculates the wrapped tooltip's actual native extent after activation.
        let initial = ((ball.top as u32) << 16 | ball.left as u32 & 0xffff) as isize;
        SendMessageW(window, TTM_TRACKPOSITION, 0, initial);
        SendMessageW(window, TTM_TRACKACTIVATE, 1, param);
        let mut bounds = RECT::default();
        if GetWindowRect(window, &mut bounds) == 0 { return None; }
        let w = bounds.right - bounds.left;
        let h = bounds.bottom - bounds.top;
        let x = ball.left.clamp(work.left, (work.right - w).max(work.left));
        let y = if ball.bottom + gap + h <= work.bottom {
            ball.bottom + gap
        } else {
            (ball.top - gap - h).max(work.top)
        };
        // TRACKPOSITION uses signed halves for virtual-screen coordinates.
        let position = ((y as u32) << 16 | x as u32 & 0xffff) as isize;
        SendMessageW(window, TTM_TRACKPOSITION, 0, position);
        Some(tip)
    }
}

#[tauri::command]
pub(crate) fn set_ball_title_tip(
    source: WebviewWindow,
    runtime: State<'_, Runtime>,
    text: Option<String>,
) -> Result<(), String> {
    if source.label() != "main" {
        return Err("只有悬笺球可以显示标题。".into());
    }
    let text = text.filter(|s| !s.trim().is_empty() && !s.contains('\0') && s.chars().count() <= 20_100);
    // 关闭提示必须随按下立即生效。窗口正在切换时跳过这一次悬停提示，避免阻塞消息循环。
    let text = text.filter(|_| runtime.window.try_lock().is_ok_and(|state| {
        state.mode == IslandMode::Compact && state.dock == "float" && !state.suppressed
    }));
    let tip = if let Some(text) = text {
        let owner = source.hwnd().map_err(|e| e.to_string())?.0 as usize;
        let scale = source.scale_factor().map_err(|e| e.to_string())?;
        Some((owner, text, scale))
    } else {
        None
    };
    source
        .run_on_main_thread(move || {
            TIP.with(|slot| {
                let mut slot = slot.borrow_mut();
                slot.take();
                if let Some((owner, text, scale)) = tip {
                    *slot = unsafe { BallTip::show(owner as HWND, text, scale) };
                }
            })
        })
        .map_err(|e| e.to_string())
}
