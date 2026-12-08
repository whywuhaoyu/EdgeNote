use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use png::{BitDepth, ColorType, Compression, Encoder};
use serde::Serialize;
use std::mem::size_of;
use std::ptr::null_mut;
use std::sync::{Condvar, Mutex};
use std::time::Duration;
use tauri::{Emitter, Manager};
use windows_sys::Win32::Foundation::{HWND, RECT};
use windows_sys::Win32::Graphics::Gdi::{
    CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, GetWindowDC, ReleaseDC,
    SelectObject, SetBrushOrgEx, SetStretchBltMode, StretchBlt, BITMAPINFO, BITMAPINFOHEADER,
    BI_RGB, DIB_RGB_COLORS, HALFTONE, HDC, SRCCOPY,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetWindow, GetWindowRect, GetWindowThreadProcessId, IsWindowVisible, GW_HWNDNEXT,
};

#[link(name = "user32")]
extern "system" {
    fn PrintWindow(hwnd: HWND, hdc_blt: HDC, flags: u32) -> i32;
}

const MAX_SAMPLE_WIDTH: u32 = 48;
const MAX_SAMPLE_HEIGHT: u32 = 36;
const MIN_SAMPLE_WIDTH: u32 = 8;
const MIN_SAMPLE_HEIGHT: u32 = 6;
const BLUR_PASSES: usize = 2;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackdropFrame {
    pub data_url: String,
    pub luminance: u8,
    pub width: u32,
    pub height: u32,
}

#[derive(Clone, Copy, Debug, Default)]
struct BackdropConfig {
    active: bool,
    shutdown: bool,
    revision: u64,
}

#[derive(Default)]
pub struct BackdropController {
    config: Mutex<BackdropConfig>,
    changed: Condvar,
    latest: Mutex<Option<BackdropFrame>>,
}

impl BackdropController {
    pub fn set_active(&self, active: bool, force_refresh: bool) {
        if let Ok(mut cfg) = self.config.lock() {
            let flipped = cfg.active != active;
            cfg.active = active;
            if active && (flipped || force_refresh) {
                cfg.revision = cfg.revision.wrapping_add(1);
            }
            if !active {
                if let Ok(mut latest) = self.latest.lock() {
                    *latest = None;
                }
            }
            if flipped || force_refresh {
                self.changed.notify_one();
            }
        }
    }

    pub fn notify_geometry_changed(&self) {
        if let Ok(mut cfg) = self.config.lock() {
            if cfg.active {
                cfg.revision = cfg.revision.wrapping_add(1);
                self.changed.notify_one();
            }
        }
    }

    pub fn shutdown(&self) {
        if let Ok(mut cfg) = self.config.lock() {
            cfg.active = false;
            cfg.shutdown = true;
            self.changed.notify_one();
        }
    }

    pub fn latest_frame(&self) -> Option<BackdropFrame> {
        self.latest.lock().ok().and_then(|guard| guard.clone())
    }
}

pub fn sample_dimensions(window_w: i32, window_h: i32) -> Option<(u32, u32)> {
    if window_w <= 0 || window_h <= 0 {
        return None;
    }
    let w = window_w as f64;
    let h = window_h as f64;
    let scale = (f64::from(MAX_SAMPLE_WIDTH) / w)
        .min(f64::from(MAX_SAMPLE_HEIGHT) / h)
        .min(1.0);
    let sw = ((w * scale).round() as u32).clamp(MIN_SAMPLE_WIDTH.min(window_w as u32).max(1), MAX_SAMPLE_WIDTH);
    let sh = ((h * scale).round() as u32).clamp(MIN_SAMPLE_HEIGHT.min(window_h as u32).max(1), MAX_SAMPLE_HEIGHT);
    Some((sw, sh))
}

pub fn bgra_to_rgb(bgra: &[u8]) -> Vec<u8> {
    let pixels = bgra.len() / 4;
    let mut rgb = Vec::with_capacity(pixels * 3);
    for chunk in bgra.chunks_exact(4) {
        rgb.push(chunk[2]);
        rgb.push(chunk[1]);
        rgb.push(chunk[0]);
    }
    rgb
}

/// 轻量 3×3 可分离整数盒式模糊（多趟近似高斯模糊），用于极小下采样帧，单帧耗时 < 0.1ms。
pub fn box_blur_rgb(rgb: &[u8], w: usize, h: usize, passes: usize) -> Vec<u8> {
    if w == 0 || h == 0 || rgb.len() != w * h * 3 || passes == 0 {
        return rgb.to_vec();
    }
    let mut src = rgb.to_vec();
    let mut tmp = vec![0u8; src.len()];
    let mut dst = vec![0u8; src.len()];

    for _ in 0..passes {
        // 水平 3-tap
        for y in 0..h {
            let row = y * w;
            for x in 0..w {
                let x0 = x.saturating_sub(1);
                let x2 = (x + 1).min(w - 1);
                let i0 = (row + x0) * 3;
                let i1 = (row + x) * 3;
                let i2 = (row + x2) * 3;
                for c in 0..3 {
                    let sum = u16::from(src[i0 + c]) + u16::from(src[i1 + c]) * 2 + u16::from(src[i2 + c]);
                    tmp[i1 + c] = ((sum + 2) >> 2) as u8;
                }
            }
        }
        // 垂直 3-tap
        for y in 0..h {
            let y0 = y.saturating_sub(1);
            let y2 = (y + 1).min(h - 1);
            for x in 0..w {
                let i0 = (y0 * w + x) * 3;
                let i1 = (y * w + x) * 3;
                let i2 = (y2 * w + x) * 3;
                for c in 0..3 {
                    let sum = u16::from(tmp[i0 + c]) + u16::from(tmp[i1 + c]) * 2 + u16::from(tmp[i2 + c]);
                    dst[i1 + c] = ((sum + 2) >> 2) as u8;
                }
            }
        }
        std::mem::swap(&mut src, &mut dst);
    }
    src
}

pub fn average_luminance_rgb(rgb: &[u8]) -> u8 {
    let pixels = rgb.len() / 3;
    if pixels == 0 {
        return 128;
    }
    let mut total: u64 = 0;
    for chunk in rgb.chunks_exact(3) {
        let lum = (54u32 * u32::from(chunk[0]) + 183u32 * u32::from(chunk[1]) + 19u32 * u32::from(chunk[2])) >> 8;
        total += u64::from(lum);
    }
    (total / pixels as u64).min(255) as u8
}

/// 将通道量化到 6-bit 后做 FNV-1a 哈希，避免微小抖动噪声引起重复 IPC。
pub fn frame_fingerprint(rgb: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for &byte in rgb {
        hash ^= u64::from(byte >> 2);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    hash
}

pub fn encode_rgb_png_data_url(rgb: &[u8], w: u32, h: u32) -> Result<String, String> {
    if w == 0 || h == 0 || rgb.len() != (w as usize) * (h as usize) * 3 {
        return Err("无效的毛玻璃采样帧尺寸。".into());
    }
    let mut png_bytes = Vec::with_capacity(2048);
    {
        let mut encoder = Encoder::new(&mut png_bytes, w, h);
        encoder.set_color(ColorType::Rgb);
        encoder.set_depth(BitDepth::Eight);
        encoder.set_compression(Compression::Fast);
        let mut writer = encoder.write_header().map_err(|e| e.to_string())?;
        writer.write_image_data(rgb).map_err(|e| e.to_string())?;
    }
    let mut url = String::with_capacity(22 + (png_bytes.len() * 4) / 3 + 4);
    url.push_str("data:image/png;base64,");
    BASE64.encode_string(&png_bytes, &mut url);
    Ok(url)
}

/// 采集指定 HWND 背后的屏幕区域并下采样到极小 RGB 缓冲。
/// 调用方应确保主窗启用了 WS_EX_LAYERED 或 WDA_EXCLUDEFROMCAPTURE，此处刻意不使用 CAPTUREBLT 避免自身重影与闪烁。
fn capture_behind_hwnd(hwnd: HWND) -> Option<(Vec<u8>, u32, u32)> {
    unsafe {
        if IsWindowVisible(hwnd) == 0 {
            return None;
        }
        let mut rect = RECT::default();
        if GetWindowRect(hwnd, &mut rect) == 0 {
            return None;
        }
        let width = rect.right - rect.left;
        let height = rect.bottom - rect.top;
        let (sw, sh) = sample_dimensions(width, height)?;

        let screen_dc = GetDC(null_mut());
        if screen_dc.is_null() {
            return None;
        }
        let mem_dc = CreateCompatibleDC(screen_dc);
        if mem_dc.is_null() {
            ReleaseDC(null_mut(), screen_dc);
            return None;
        }

        let mut bmi: BITMAPINFO = std::mem::zeroed();
        bmi.bmiHeader.biSize = size_of::<BITMAPINFOHEADER>() as u32;
        bmi.bmiHeader.biWidth = sw as i32;
        bmi.bmiHeader.biHeight = -(sh as i32); // top-down DIB
        bmi.bmiHeader.biPlanes = 1;
        bmi.bmiHeader.biBitCount = 32;
        bmi.bmiHeader.biCompression = BI_RGB;

        let mut bits: *mut core::ffi::c_void = null_mut();
        let dib = CreateDIBSection(mem_dc, &bmi, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
        if dib.is_null() || bits.is_null() {
            DeleteDC(mem_dc);
            ReleaseDC(null_mut(), screen_dc);
            return None;
        }

        let previous = SelectObject(mem_dc, dib);
        SetStretchBltMode(mem_dc, HALFTONE as i32);
        SetBrushOrgEx(mem_dc, 0, 0, null_mut());
        let mut ok = StretchBlt(
            mem_dc,
            0,
            0,
            sw as i32,
            sh as i32,
            screen_dc,
            rect.left,
            rect.top,
            width,
            height,
            SRCCOPY,
        ) != 0;

        if !ok {
            // 非活跃桌面或受限屏幕 DC 下回退至抓取主窗正下方外部可见窗口内容。
            ok = capture_behind_via_zorder(hwnd, rect, mem_dc, sw as i32, sh as i32);
        }

        let result = if ok {
            let byte_len = (sw as usize) * (sh as usize) * 4;
            let slice = std::slice::from_raw_parts(bits.cast::<u8>(), byte_len);
            Some((bgra_to_rgb(slice), sw, sh))
        } else {
            None
        };

        SelectObject(mem_dc, previous);
        DeleteObject(dib);
        DeleteDC(mem_dc);
        ReleaseDC(null_mut(), screen_dc);
        result
    }
}

unsafe fn capture_behind_via_zorder(
    hwnd: HWND,
    target: RECT,
    mem_dc: HDC,
    sw: i32,
    sh: i32,
) -> bool {
    const PW_RENDERFULLCONTENT: u32 = 2;
    let mut own_pid: u32 = 0;
    GetWindowThreadProcessId(hwnd, &mut own_pid);
    let target_w = (target.right - target.left).max(1);
    let target_h = (target.bottom - target.top).max(1);
    let mut cursor = GetWindow(hwnd, GW_HWNDNEXT);
    let mut visited = 0;
    let mut visible_tried = 0;
    while !cursor.is_null() && visited < 512 && visible_tried < 16 {
        visited += 1;
        if IsWindowVisible(cursor) != 0 {
            let mut cursor_pid: u32 = 0;
            GetWindowThreadProcessId(cursor, &mut cursor_pid);
            if cursor_pid == own_pid {
                cursor = GetWindow(cursor, GW_HWNDNEXT);
                continue;
            }
            let mut wr = RECT::default();
            if GetWindowRect(cursor, &mut wr) != 0 {
                let il = target.left.max(wr.left);
                let it = target.top.max(wr.top);
                let ir = target.right.min(wr.right);
                let ib = target.bottom.min(wr.bottom);
                let bw = wr.right - wr.left;
                let bh = wr.bottom - wr.top;
                if ir > il && ib > it && bw > 0 && bh > 0 && bw <= 8192 && bh <= 8192 {
                    visible_tried += 1;
                    let win_dc = GetWindowDC(cursor);
                    if !win_dc.is_null() {
                        let tmp_dc = CreateCompatibleDC(win_dc);
                        if !tmp_dc.is_null() {
                            let mut bmi: BITMAPINFO = std::mem::zeroed();
                            bmi.bmiHeader.biSize = size_of::<BITMAPINFOHEADER>() as u32;
                            bmi.bmiHeader.biWidth = bw;
                            bmi.bmiHeader.biHeight = -bh;
                            bmi.bmiHeader.biPlanes = 1;
                            bmi.bmiHeader.biBitCount = 32;
                            bmi.bmiHeader.biCompression = BI_RGB;
                            let mut bits: *mut core::ffi::c_void = null_mut();
                            let tmp_bmp = CreateDIBSection(tmp_dc, &bmi, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
                            if !tmp_bmp.is_null() {
                                let old = SelectObject(tmp_dc, tmp_bmp);
                                let printed = PrintWindow(cursor, tmp_dc, PW_RENDERFULLCONTENT) != 0
                                    || PrintWindow(cursor, tmp_dc, 0) != 0;
                                let mut copied = false;
                                if printed {
                                    let dst_x = ((il - target.left) * sw) / target_w;
                                    let dst_y = ((it - target.top) * sh) / target_h;
                                    let dst_w = (((ir - il) * sw) / target_w).max(1);
                                    let dst_h = (((ib - it) * sh) / target_h).max(1);
                                    copied = StretchBlt(
                                        mem_dc,
                                        dst_x,
                                        dst_y,
                                        dst_w,
                                        dst_h,
                                        tmp_dc,
                                        il - wr.left,
                                        it - wr.top,
                                        ir - il,
                                        ib - it,
                                        SRCCOPY,
                                    ) != 0;
                                }
                                SelectObject(tmp_dc, old);
                                DeleteObject(tmp_bmp);
                                DeleteDC(tmp_dc);
                                ReleaseDC(cursor, win_dc);
                                if copied {
                                    return true;
                                }
                            } else {
                                DeleteDC(tmp_dc);
                                ReleaseDC(cursor, win_dc);
                            }
                        } else {
                            ReleaseDC(cursor, win_dc);
                        }
                    }
                }
            }
        }
        cursor = GetWindow(cursor, GW_HWNDNEXT);
    }
    false
}

pub fn start_worker(app: tauri::AppHandle) {
    let _ = std::thread::Builder::new()
        .name("edgenote-backdrop".into())
        .spawn(move || {
            let runtime = app.state::<crate::Runtime>();
            let mut last_hash: Option<u64> = None;
            let mut last_revision: u64 = 0;
            let mut unchanged_streak: u32 = 0;

            loop {
                let (active, revision) = {
                    let Ok(mut guard) = runtime.backdrop.config.lock() else {
                        break;
                    };
                    while !guard.active && !guard.shutdown {
                        last_hash = None;
                        unchanged_streak = 0;
                        let Ok(next) = runtime.backdrop.changed.wait(guard) else {
                            return;
                        };
                        guard = next;
                    }
                    if guard.shutdown {
                        break;
                    }
                    (guard.active, guard.revision)
                };

                if !active {
                    continue;
                }

                let Some(main_window) = app.get_webview_window("main") else {
                    break;
                };

                let mut changed_frame = false;
                if let Ok(hwnd) = main_window.hwnd() {
                    if let Some((raw_rgb, sw, sh)) = capture_behind_hwnd(hwnd.0) {
                        let blurred = box_blur_rgb(&raw_rgb, sw as usize, sh as usize, BLUR_PASSES);
                        let hash = frame_fingerprint(&blurred);
                        if last_hash != Some(hash) || last_revision != revision {
                            if let Ok(data_url) = encode_rgb_png_data_url(&blurred, sw, sh) {
                                let frame = BackdropFrame {
                                    data_url,
                                    luminance: average_luminance_rgb(&blurred),
                                    width: sw,
                                    height: sh,
                                };
                                if let Ok(mut latest) = runtime.backdrop.latest.lock() {
                                    *latest = Some(frame.clone());
                                }
                                let _ = app.emit_to("main", "backdrop-frame", frame);
                                last_hash = Some(hash);
                                last_revision = revision;
                                changed_frame = true;
                            }
                        }
                    }
                }

                if changed_frame {
                    unchanged_streak = 0;
                } else {
                    unchanged_streak = unchanged_streak.saturating_add(1);
                }

                let wait_ms = if unchanged_streak >= 12 {
                    800
                } else if unchanged_streak >= 3 {
                    450
                } else {
                    160
                };

                let Ok(guard) = runtime.backdrop.config.lock() else {
                    break;
                };
                if guard.shutdown {
                    break;
                }
                if !guard.active || guard.revision != revision {
                    continue;
                }
                let _ = runtime.backdrop.changed.wait_timeout(guard, Duration::from_millis(wait_ms));
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sample_dimensions_preserve_aspect_within_bounds() {
        assert_eq!(sample_dimensions(0, 42), None);
        assert_eq!(sample_dimensions(600, 42), Some((48, 6)));
        assert_eq!(sample_dimensions(56, 56), Some((36, 36)));
        assert_eq!(sample_dimensions(480, 360), Some((48, 36)));
        assert_eq!(sample_dimensions(6, 112), Some((6, 36)));
    }

    #[test]
    fn box_blur_smooths_impulse_and_preserves_constant_color() {
        let constant = vec![120u8; 8 * 6 * 3];
        let blurred_const = box_blur_rgb(&constant, 8, 6, 2);
        assert_eq!(blurred_const, constant);

        let mut impulse = vec![0u8; 9 * 9 * 3];
        let center = (4 * 9 + 4) * 3;
        impulse[center] = 255;
        let blurred = box_blur_rgb(&impulse, 9, 9, 2);
        assert!(blurred[center] < 255 && blurred[center] > 0);
        let neighbor = (4 * 9 + 5) * 3;
        assert!(blurred[neighbor] > 0);
    }

    #[test]
    fn luminance_fingerprint_and_png_encoding_are_stable() {
        let white = vec![255u8; 8 * 6 * 3];
        let black = vec![0u8; 8 * 6 * 3];
        assert!(average_luminance_rgb(&white) >= 250);
        assert_eq!(average_luminance_rgb(&black), 0);

        let slightly_noisy: Vec<u8> = white.iter().map(|&v| v.saturating_sub(1)).collect();
        // 6-bit 量化下 255 与 254 归于同桶，指纹稳定
        assert_eq!(frame_fingerprint(&white), frame_fingerprint(&slightly_noisy));
        assert_ne!(frame_fingerprint(&white), frame_fingerprint(&black));

        let data_url = encode_rgb_png_data_url(&white, 8, 6).expect("PNG encoding should succeed");
        assert!(data_url.starts_with("data:image/png;base64,"));
        let decoded = BASE64
            .decode(data_url.strip_prefix("data:image/png;base64,").unwrap())
            .expect("valid base64");
        assert_eq!(&decoded[..8], &[137, 80, 78, 71, 13, 10, 26, 10]);
    }
}
