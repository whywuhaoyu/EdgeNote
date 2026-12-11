use crate::{
    storage::FloatingIslandShape,
    windowing::{FloatingFrame, IslandMode, SpiritOuterAccessory},
    Runtime,
};
use serde::Deserialize;
use std::{cell::RefCell, mem::size_of, ptr::null_mut, sync::OnceLock};
use tauri::{Manager, State, WebviewWindow};
use windows_sys::Win32::{
    Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM},
    Graphics::Gdi::{
        CreateCompatibleDC, CreateDIBSection, CreateFontW, DeleteDC, DeleteObject, DrawTextW,
        GdiFlush, GetDC, GetMonitorInfoW, MonitorFromWindow, ReleaseDC, SelectObject, SetBkMode,
        SetTextColor, AC_SRC_ALPHA, AC_SRC_OVER, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
        BLENDFUNCTION, CLEARTYPE_QUALITY, CLIP_DEFAULT_PRECIS, DEFAULT_CHARSET, DEFAULT_PITCH,
        DIB_RGB_COLORS, DT_CALCRECT, DT_END_ELLIPSIS, DT_LEFT, DT_NOPREFIX, DT_SINGLELINE,
        DT_VCENTER, DT_WORDBREAK, FF_DONTCARE, FW_NORMAL, FW_SEMIBOLD, MONITORINFO,
        MONITOR_DEFAULTTONEAREST, OUT_DEFAULT_PRECIS, TRANSPARENT,
    },
    UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DestroyWindow, GetWindowRect, RegisterClassExW,
        SetWindowDisplayAffinity, ShowWindow, UpdateLayeredWindow, SW_SHOWNOACTIVATE, ULW_ALPHA,
        WDA_EXCLUDEFROMCAPTURE, WDA_NONE, WNDCLASSEXW, WS_EX_LAYERED, WS_EX_NOACTIVATE,
        WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
    },
};

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BallTipCard {
    pub title: String,
    #[serde(default)]
    pub meta: Option<String>,
    #[serde(default)]
    pub count_text: Option<String>,
    #[serde(default)]
    pub paper: String,
    #[serde(default)]
    pub ink: String,
    #[serde(default)]
    pub muted: String,
    #[serde(default)]
    pub border: String,
    #[serde(default)]
    pub accent: String,
    #[serde(default)]
    pub pill_bg: String,
    #[serde(default)]
    pub dot_color: Option<String>,
    /// 启用纸灵主动对话气泡模式（在朝向球体一侧绘制抗锯齿气泡尾标）。
    #[serde(default)]
    pub speech: bool,
    /// 纸灵身份眉栏（例如「小墨 · 记挂着」），存在时启用拟人三层对话气泡版式。
    #[serde(default)]
    pub speaker: Option<String>,
    /// 思考泡模式（空闲/犯困时绘制两颗递减小圆点，而非对话尖角）。
    #[serde(default)]
    pub thought: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Rgb {
    r: u8,
    g: u8,
    b: u8,
}

impl Rgb {
    fn from_hex(hex: &str, fallback: Rgb) -> Self {
        let bytes = hex.trim().as_bytes();
        if bytes.len() == 7 && bytes[0] == b'#' {
            if let (Ok(r), Ok(g), Ok(b)) = (
                u8::from_str_radix(&hex.trim()[1..3], 16),
                u8::from_str_radix(&hex.trim()[3..5], 16),
                u8::from_str_radix(&hex.trim()[5..7], 16),
            ) {
                return Self { r, g, b };
            }
        }
        fallback
    }

    fn is_dark(self) -> bool {
        (self.r as f32 * 0.299 + self.g as f32 * 0.587 + self.b as f32 * 0.114) < 132.0
    }

    fn mix(self, other: Self, t: f32) -> Self {
        let t = t.clamp(0.0, 1.0);
        Self {
            r: (self.r as f32 + (other.r as f32 - self.r as f32) * t).round() as u8,
            g: (self.g as f32 + (other.g as f32 - self.g as f32) * t).round() as u8,
            b: (self.b as f32 + (other.b as f32 - self.b as f32) * t).round() as u8,
        }
    }

    fn colorref(self) -> COLORREF {
        (self.r as u32) | ((self.g as u32) << 8) | ((self.b as u32) << 16)
    }
}

const DEFAULT_PAPER: Rgb = Rgb { r: 248, g: 245, b: 235 };
const DEFAULT_INK: Rgb = Rgb { r: 37, g: 42, b: 37 };
const DEFAULT_MUTED: Rgb = Rgb { r: 102, g: 100, b: 88 };
const DEFAULT_ACCENT: Rgb = Rgb { r: 118, g: 84, b: 36 };

fn sd_rounded_box(px: f32, py: f32, hw: f32, hh: f32, radius: f32) -> f32 {
    let r = radius.min(hw).min(hh).max(0.0);
    let qx = px.abs() - (hw - r);
    let qy = py.abs() - (hh - r);
    let out_x = qx.max(0.0);
    let out_y = qy.max(0.0);
    let outside = (out_x * out_x + out_y * out_y).sqrt();
    let inside = qx.max(qy).min(0.0);
    outside + inside - r
}

fn clamp_u8(v: f32) -> u8 {
    v.clamp(0.0, 255.0).round() as u8
}

/// 混合源像素 (sr, sg, sb, sa 0..1) 到目标预乘 BGRA 像素上（Porter-Duff src-over）。
fn blend_over_premul(dst: &mut [u8], sr: f32, sg: f32, sb: f32, sa: f32) {
    let sa = sa.clamp(0.0, 1.0);
    if sa <= 0.0005 {
        return;
    }
    let inv = 1.0 - sa;
    let db = dst[0] as f32;
    let dg = dst[1] as f32;
    let dr = dst[2] as f32;
    let da = dst[3] as f32 / 255.0;
    let out_a = sa + da * inv;
    dst[0] = clamp_u8(sb * sa + db * inv);
    dst[1] = clamp_u8(sg * sa + dg * inv);
    dst[2] = clamp_u8(sr * sa + dr * inv);
    dst[3] = clamp_u8(out_a * 255.0);
}

#[derive(Clone, Copy)]
enum BubbleTail {
    Pointer {
        tip_x: f32,
        tip_y: f32,
        base_y: f32,
        half_w: f32,
        tip_r: f32,
        curve_dx: f32,
        blend_k: f32,
    },
    Thought {
        cx: f32,
        near_y: f32,
        far_y: f32,
        r_near: f32,
        r_far: f32,
    },
}

fn smin_poly(a: f32, b: f32, k: f32) -> f32 {
    if k <= 0.001 {
        return a.min(b);
    }
    let h = (k - (a - b).abs()).max(0.0) / k;
    a.min(b) - h * h * k * 0.25
}

/// 线段变径胶囊 SDF（从 A(r_a) 平滑过渡到 B(r_b)），用于拼接真正的弯曲漫画对话尾尖。
fn sd_tapered_segment(px: f32, py: f32, ax: f32, ay: f32, bx: f32, by: f32, r_a: f32, r_b: f32) -> f32 {
    let pax = px - ax;
    let pay = py - ay;
    let bax = bx - ax;
    let bay = by - ay;
    let denom = (bax * bax + bay * bay).max(1e-5);
    let h = ((pax * bax + pay * bay) / denom).clamp(0.0, 1.0);
    let dx = pax - bax * h;
    let dy = pay - bay * h;
    let r = r_a + (r_b - r_a) * h;
    (dx * dx + dy * dy).sqrt() - r
}

/// 真正的弯曲漫画气泡尾尖 SDF：沿二次贝塞尔脊线从气泡底缘宽基平滑收窄并微弯指向纸灵。
fn sd_curved_comic_tail(
    px: f32,
    py: f32,
    tip_x: f32,
    tip_y: f32,
    base_y: f32,
    half_w: f32,
    tip_r: f32,
    curve_dx: f32,
) -> f32 {
    const STEPS: usize = 6;
    let mut best = f32::MAX;
    let mut prev_x = tip_x + curve_dx;
    let mut prev_y = tip_y;
    let mut prev_r = tip_r.max(0.9);
    for i in 1..=STEPS {
        let t = i as f32 / STEPS as f32;
        let inv = 1.0 - t;
        // 二次曲线脊线：在基部 t=1 处垂直切入气泡底边，越靠近尖端 t=0 越自然微弯。
        let nx = tip_x + curve_dx * inv * inv;
        let ny = tip_y + (base_y - tip_y) * t;
        let nr = tip_r.max(0.9) + (half_w - tip_r.max(0.9)).max(0.5) * (t * t * 0.78 + t * 0.22);
        let d = sd_tapered_segment(px, py, prev_x, prev_y, nx, ny, prev_r, nr);
        if d < best {
            best = d;
        }
        prev_x = nx;
        prev_y = ny;
        prev_r = nr;
    }
    best
}

fn sd_speech_bubble(
    px: f32,
    py: f32,
    card_cx: f32,
    card_cy: f32,
    card_hw: f32,
    card_hh: f32,
    card_r: f32,
    tail: Option<BubbleTail>,
) -> f32 {
    let d_box = sd_rounded_box(px - card_cx, py - card_cy, card_hw, card_hh, card_r);
    match tail {
        None => d_box,
        Some(BubbleTail::Pointer {
            tip_x,
            tip_y,
            base_y,
            half_w,
            tip_r,
            curve_dx,
            blend_k,
        }) => {
            let d_tail = sd_curved_comic_tail(px, py, tip_x, tip_y, base_y, half_w, tip_r, curve_dx);
            smin_poly(d_box, d_tail, blend_k)
        }
        Some(BubbleTail::Thought {
            cx,
            near_y,
            far_y,
            r_near,
            r_far,
        }) => {
            let d_near = ((px - cx).powi(2) + (py - near_y).powi(2)).sqrt() - r_near;
            let d_far = ((px - (cx + r_far * 0.55)).powi(2) + (py - far_y).powi(2)).sqrt() - r_far;
            d_box.min(d_near).min(d_far)
        }
    }
}

fn offset_tail(tail: Option<BubbleTail>, dy: f32, shrink: f32) -> Option<BubbleTail> {
    tail.map(|t| match t {
        BubbleTail::Pointer { tip_x, tip_y, base_y, half_w, tip_r, curve_dx, blend_k } => BubbleTail::Pointer {
            tip_x,
            tip_y: tip_y + dy,
            base_y: base_y + dy,
            half_w: (half_w - shrink).max(2.0),
            tip_r: (tip_r - shrink * 0.2).max(0.8),
            curve_dx,
            blend_k,
        },
        BubbleTail::Thought { cx, near_y, far_y, r_near, r_far } => BubbleTail::Thought {
            cx,
            near_y: near_y + dy,
            far_y: far_y + dy,
            r_near: (r_near - shrink * 0.4).max(1.2),
            r_far: (r_far - shrink * 0.3).max(1.0),
        },
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct CardPlacement {
    window_x: i32,
    window_y: i32,
    placed_below: bool,
    card_screen_x: i32,
}

fn place_card_window(
    ball: RECT,
    work: RECT,
    card_w: i32,
    card_h: i32,
    shadow_pad: i32,
    gap: i32,
    margin: i32,
) -> CardPlacement {
    let ball_cx = (ball.left + ball.right) / 2;
    let min_x = work.left + margin;
    let max_x = (work.right - margin - card_w).max(min_x);
    let card_x = (ball_cx - card_w / 2).clamp(min_x, max_x);

    let below_y = ball.bottom + gap;
    let above_y = ball.top - gap - card_h;
    let (card_y, placed_below) = if below_y + card_h <= work.bottom - margin {
        (below_y, true)
    } else if above_y >= work.top + margin {
        (above_y, false)
    } else {
        (
            below_y.clamp(work.top + margin, (work.bottom - margin - card_h).max(work.top + margin)),
            true,
        )
    };

    CardPlacement {
        window_x: card_x - shadow_pad,
        window_y: card_y - shadow_pad,
        placed_below,
        card_screen_x: card_x,
    }
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}

fn tip_class_name() -> &'static [u16] {
    static CLASS: OnceLock<Vec<u16>> = OnceLock::new();
    CLASS.get_or_init(|| wide("EdgeNoteBallTipCard"))
}

unsafe extern "system" fn tip_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

fn ensure_tip_class_registered() {
    static REGISTERED: OnceLock<()> = OnceLock::new();
    REGISTERED.get_or_init(|| unsafe {
        let wc = WNDCLASSEXW {
            cbSize: size_of::<WNDCLASSEXW>() as u32,
            lpfnWndProc: Some(tip_wnd_proc),
            lpszClassName: tip_class_name().as_ptr(),
            ..Default::default()
        };
        let _ = RegisterClassExW(&wc);
    });
}

// The native ball has a shaped HWND. An owned layered popup renders crisp anti-aliased
// theme-matched cards outside that region with zero WebView2 overhead.
thread_local! { static TIP: RefCell<Option<BallTip>> = const { RefCell::new(None) }; }

struct BallTip {
    window: HWND,
}

impl Drop for BallTip {
    fn drop(&mut self) {
        unsafe {
            DestroyWindow(self.window);
        }
    }
}

unsafe fn create_ui_font(height_px: i32, weight: i32) -> *mut core::ffi::c_void {
    let face = wide("Microsoft YaHei UI");
    let mut face_buf = [0u16; 32];
    let copy_len = face.len().min(32);
    face_buf[..copy_len].copy_from_slice(&face[..copy_len]);
    CreateFontW(
        -height_px.max(9),
        0,
        0,
        0,
        weight,
        0,
        0,
        0,
        DEFAULT_CHARSET as u32,
        OUT_DEFAULT_PRECIS as u32,
        CLIP_DEFAULT_PRECIS as u32,
        CLEARTYPE_QUALITY as u32,
        (DEFAULT_PITCH | FF_DONTCARE) as u32,
        face_buf.as_ptr(),
    )
}

unsafe fn measure_text_rect(
    dc: *mut core::ffi::c_void,
    font: *mut core::ffi::c_void,
    text: &str,
    max_width: i32,
    multiline: bool,
) -> (i32, i32) {
    let mut utf16: Vec<u16> = text.encode_utf16().collect();
    if utf16.is_empty() {
        return (0, 0);
    }
    let old = SelectObject(dc, font);
    let mut rect = RECT {
        left: 0,
        top: 0,
        right: max_width.max(1),
        bottom: 0,
    };
    let flags = if multiline {
        DT_CALCRECT | DT_WORDBREAK | DT_NOPREFIX | DT_LEFT
    } else {
        DT_CALCRECT | DT_SINGLELINE | DT_NOPREFIX | DT_LEFT
    };
    DrawTextW(dc, utf16.as_mut_ptr(), utf16.len() as i32, &mut rect, flags);
    SelectObject(dc, old);
    ((rect.right - rect.left).max(0), (rect.bottom - rect.top).max(0))
}

impl BallTip {
    unsafe fn show(
        owner: HWND,
        card: &BallTipCard,
        scale: f64,
        exclude_from_capture: bool,
        ball_size: u16,
        ball_shape: FloatingIslandShape,
        outer_accessory: SpiritOuterAccessory,
    ) -> Option<Self> {
        let mut raw_ball = RECT::default();
        let mut monitor = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if GetWindowRect(owner, &mut raw_ball) == 0
            || GetMonitorInfoW(
                MonitorFromWindow(owner, MONITOR_DEFAULTTONEAREST),
                &mut monitor,
            ) == 0
        {
            return None;
        }
        // 剔除纸灵透明外延域，使气泡在球体上方与下方呈现对称、贴合的视觉间距。
        let content = FloatingFrame::content_rect_from_window_rect(raw_ball, scale, ball_size, ball_shape, outer_accessory);
        let ball = RECT {
            left: content.left,
            right: content.right,
            // 上方预留部分头饰高度，防止气泡压住耳机/嫩芽/光环。
            top: raw_ball.top + (content.top - raw_ball.top) / 3,
            bottom: content.bottom,
        };

        let s = (scale as f32).clamp(1.0, 3.0);
        let paper = Rgb::from_hex(&card.paper, DEFAULT_PAPER);
        let dark = paper.is_dark();
        let ink = Rgb::from_hex(
            &card.ink,
            if dark { Rgb { r: 242, g: 245, b: 250 } } else { DEFAULT_INK },
        );
        let muted = Rgb::from_hex(&card.muted, DEFAULT_MUTED);
        let accent = Rgb::from_hex(&card.accent, DEFAULT_ACCENT);
        let border = Rgb::from_hex(&card.border, paper.mix(ink, if dark { 0.22 } else { 0.16 }));
        let pill_bg = Rgb::from_hex(&card.pill_bg, paper.mix(ink, if dark { 0.12 } else { 0.065 }));
        let dot_rgb = card
            .dot_color
            .as_deref()
            .map(|hex| Rgb::from_hex(hex, accent));

        let screen_dc = GetDC(null_mut());
        if screen_dc.is_null() {
            return None;
        }
        let mem_dc = CreateCompatibleDC(screen_dc);
        if mem_dc.is_null() {
            ReleaseDC(null_mut(), screen_dc);
            return None;
        }

        let title_font_h = (13.5 * s).round() as i32;
        let meta_font_h = (11.2 * s).round() as i32;
        let speaker_font_h = (11.6 * s).round() as i32;
        let title_font = create_ui_font(title_font_h, FW_SEMIBOLD as i32);
        let meta_font = create_ui_font(meta_font_h, FW_NORMAL as i32);
        let speaker_font = create_ui_font(speaker_font_h, FW_SEMIBOLD as i32);
        if title_font.is_null() || meta_font.is_null() || speaker_font.is_null() {
            if !title_font.is_null() { DeleteObject(title_font); }
            if !meta_font.is_null() { DeleteObject(meta_font); }
            if !speaker_font.is_null() { DeleteObject(speaker_font); }
            DeleteDC(mem_dc);
            ReleaseDC(null_mut(), screen_dc);
            return None;
        }

        let speaker_text = card.speaker.as_deref().map(str::trim).filter(|v| !v.is_empty());
        let meta_text = card.meta.as_deref().map(str::trim).filter(|v| !v.is_empty());
        let count_text = card.count_text.as_deref().map(str::trim).filter(|v| !v.is_empty());
        let humanized = speaker_text.is_some();

        let shadow_pad = (if card.speech && card.thought {
            21.0
        } else if card.speech {
            18.0
        } else {
            14.0
        } * s)
            .round() as i32;
        let pad_x = (if humanized { 15.0 } else { 13.0 } * s).round() as i32;
        let pad_y = (if humanized { 11.5 } else { 10.0 } * s).round() as i32;
        let max_content_w = (if humanized { 278.0 } else { 264.0 } * s).round() as i32;
        let dot_d = (if humanized { 7.2 } else { 6.5 } * s).round() as i32;
        let dot_gap = if humanized || dot_rgb.is_some() { dot_d + (7.0 * s).round() as i32 } else { 0 };
        let max_title_w = if humanized { max_content_w } else { (max_content_w - dot_gap).max(80) };

        let (_, single_title_h) = measure_text_rect(mem_dc, title_font, "测", max_title_w, false);
        let (title_w_raw, title_h_raw) =
            measure_text_rect(mem_dc, title_font, &card.title, max_title_w, true);
        let title_w = title_w_raw.min(max_title_w);
        let max_lines = if humanized { 3 } else { 2 };
        let max_title_h = (single_title_h * max_lines + (3.0 * s).round() as i32).max(single_title_h);
        let title_h = title_h_raw.min(max_title_h).max(single_title_h);

        let pill_pad_x = (if humanized { 8.0 } else { 7.0 } * s).round() as i32;
        let pill_pad_y = (2.5 * s).round() as i32;
        let meta_gap = (10.0 * s).round() as i32;

        let (speaker_tw, speaker_th) = speaker_text
            .map(|t| measure_text_rect(mem_dc, speaker_font, t, max_content_w, false))
            .unwrap_or((0, 0));
        let (meta_tw, meta_th) = meta_text
            .map(|t| measure_text_rect(mem_dc, meta_font, t, max_content_w, false))
            .unwrap_or((0, 0));
        let (count_tw, count_th) = count_text
            .map(|t| measure_text_rect(mem_dc, meta_font, t, max_content_w, false))
            .unwrap_or((0, 0));

        let pill_w = if meta_text.is_some() {
            (meta_tw + pill_pad_x * 2).min(if humanized { (max_content_w * 3 / 5).max(80) } else { max_content_w })
        } else {
            0
        };
        let pill_h = if meta_text.is_some() {
            meta_th + pill_pad_y * 2
        } else {
            0
        };

        let header_h = if humanized { speaker_th.max(pill_h).max(dot_d) } else { 0 };
        let header_gap = if humanized { (7.0 * s).round() as i32 } else { 0 };
        let header_w = if humanized {
            let left_w = dot_gap + speaker_tw;
            if meta_text.is_some() { left_w + meta_gap + pill_w } else { left_w }
        } else {
            0
        };

        let has_row2 = if humanized {
            count_text.is_some()
        } else {
            meta_text.is_some() || count_text.is_some()
        };
        let row2_w = if humanized {
            count_tw
        } else if meta_text.is_some() && count_text.is_some() {
            pill_w + meta_gap + count_tw
        } else {
            pill_w.max(count_tw)
        };
        let row2_h = if humanized { count_th } else { pill_h.max(count_th) };
        let row_gap = if has_row2 { (if humanized { 6.0 } else { 7.0 } * s).round() as i32 } else { 0 };

        let content_w = (if humanized { title_w.max(header_w) } else { title_w + dot_gap })
            .max(row2_w)
            .clamp((132.0 * s).round() as i32, max_content_w);
        let card_w = content_w + pad_x * 2;
        let card_h = pad_y * 2 + header_h + header_gap + title_h + row_gap + row2_h;
        let canvas_w = card_w + shadow_pad * 2;
        let canvas_h = card_h + shadow_pad * 2;

        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: canvas_w,
                biHeight: -canvas_h,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits: *mut core::ffi::c_void = null_mut();
        let dib = CreateDIBSection(mem_dc, &bmi, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
        if dib.is_null() || bits.is_null() {
            DeleteObject(title_font);
            DeleteObject(meta_font);
            DeleteObject(speaker_font);
            DeleteDC(mem_dc);
            ReleaseDC(null_mut(), screen_dc);
            return None;
        }
        let old_bmp = SelectObject(mem_dc, dib);

        let pixel_count = (canvas_w * canvas_h) as usize;
        let pixels = std::slice::from_raw_parts_mut(bits as *mut u8, pixel_count * 4);
        pixels.fill(0);

        let card_x = shadow_pad;
        let card_y = shadow_pad;
        let card_cx = card_x as f32 + card_w as f32 * 0.5;
        let card_cy = card_y as f32 + card_h as f32 * 0.5;
        let card_hw = card_w as f32 * 0.5;
        let card_hh = card_h as f32 * 0.5;
        let card_r = (if card.speech { 15.5 } else { 10.5 } * s).min(card_hh);

        let placement = place_card_window(
            ball,
            monitor.rcWork,
            card_w,
            card_h,
            shadow_pad,
            (if card.speech { 13.0 } else { 8.0 } * s).round() as i32,
            (6.0 * s).round() as i32,
        );
        let tail_geom = if card.speech {
            let ball_cx = (ball.left + ball.right) as f32 * 0.5;
            let tail_x = (ball_cx - placement.card_screen_x as f32 + card_x as f32)
                .clamp(card_x as f32 + card_r + 9.0 * s, (card_x + card_w) as f32 - card_r - 9.0 * s);
            if card.thought {
                let (near_y, far_y) = if placement.placed_below {
                    (card_y as f32 - 5.2 * s, card_y as f32 - 11.4 * s)
                } else {
                    ((card_y + card_h) as f32 + 5.2 * s, (card_y + card_h) as f32 + 11.4 * s)
                };
                Some(BubbleTail::Thought {
                    cx: tail_x,
                    near_y,
                    far_y,
                    r_near: 3.8 * s,
                    r_far: 2.2 * s,
                })
            } else {
                let (tip_y, base_y) = if placement.placed_below {
                    (card_y as f32 - 8.6 * s, card_y as f32 + 2.4 * s)
                } else {
                    ((card_y + card_h) as f32 + 8.6 * s, (card_y + card_h) as f32 - 2.4 * s)
                };
                // 尾尖随气泡相对球体偏位方向自然微弯（靠近右缘向左弯，靠近左缘向右弯）。
                let rel_bias = ((tail_x - card_cx) / card_hw.max(1.0)).clamp(-1.0, 1.0);
                let curve_dx = if rel_bias >= 0.0 { 3.4 * s } else { -3.4 * s };
                Some(BubbleTail::Pointer {
                    tip_x: tail_x,
                    tip_y,
                    base_y,
                    half_w: 6.8 * s,
                    tip_r: 1.45 * s,
                    curve_dx,
                    blend_k: 3.4 * s,
                })
            }
        } else {
            None
        };

        let header_y = card_y + pad_y;
        let title_y = header_y + header_h + header_gap;
        let row2_y = title_y + title_h + row_gap;

        let effective_dot = if humanized { Some(dot_rgb.unwrap_or(accent)) } else { dot_rgb };
        let dot_cx = (card_x + pad_x) as f32 + dot_d as f32 * 0.5;
        let dot_cy = if humanized {
            header_y as f32 + header_h as f32 * 0.5
        } else {
            title_y as f32 + single_title_h as f32 * 0.52
        };
        let dot_r = dot_d as f32 * (if humanized { 0.40 } else { 0.5 });

        let (pill_x, pill_y) = if humanized {
            (card_x + card_w - pad_x - pill_w, header_y + (header_h - pill_h) / 2)
        } else {
            (card_x + pad_x, row2_y + (row2_h - pill_h) / 2)
        };
        let pill_cx = pill_x as f32 + pill_w as f32 * 0.5;
        let pill_cy = pill_y as f32 + pill_h as f32 * 0.5;
        let pill_hw = pill_w as f32 * 0.5;
        let pill_hh = pill_h as f32 * 0.5;
        let pill_r = if humanized { pill_hh } else { (5.5 * s).min(pill_hh) };
        let soft_pill_bg = if humanized {
            paper.mix(dot_rgb.unwrap_or(accent), if dark { 0.22 } else { 0.095 })
        } else {
            pill_bg
        };

        let shadow_ambient_sigma = (if card.speech { 8.0 } else { 6.8 }) * s;
        let shadow_ambient_alpha = if dark { 0.36 } else { 0.14 };
        let shadow_contact_sigma = 2.4 * s;
        let shadow_contact_alpha = if dark { 0.20 } else { 0.08 };
        let border_w = (1.1 * s).clamp(1.0, 1.8);
        let warm_bottom = paper.mix(accent, if dark { 0.04 } else { 0.03 });

        // Pass 1: SDF anti-aliased drop shadow + smooth curved speech tail + warm paper interior + pill + emblem dot
        for py in 0..canvas_h {
            let fy = py as f32 + 0.5;
            let grad_t = ((fy - card_y as f32) / (card_h.max(1) as f32)).clamp(0.0, 1.0);
            for px in 0..canvas_w {
                let fx = px as f32 + 0.5;
                let idx = ((py * canvas_w + px) * 4) as usize;
                let dst = &mut pixels[idx..idx + 4];

                let d = sd_speech_bubble(fx, fy, card_cx, card_cy, card_hw, card_hh, card_r, tail_geom);

                // Soft layered shadow outside card
                if d > -0.8 {
                    let tail_amb = offset_tail(tail_geom, 3.6 * s, 0.6 * s);
                    let tail_con = offset_tail(tail_geom, 1.3 * s, 0.0);
                    let d_amb = sd_speech_bubble(
                        fx,
                        fy,
                        card_cx,
                        card_cy + 3.6 * s,
                        card_hw - 0.5 * s,
                        card_hh - 0.5 * s,
                        card_r,
                        tail_amb,
                    )
                    .max(0.0);
                    let d_con = sd_speech_bubble(
                        fx,
                        fy,
                        card_cx,
                        card_cy + 1.3 * s,
                        card_hw,
                        card_hh,
                        card_r,
                        tail_con,
                    )
                    .max(0.0);
                    let a_amb =
                        shadow_ambient_alpha * (-(d_amb / shadow_ambient_sigma).powf(1.65)).exp();
                    let a_con =
                        shadow_contact_alpha * (-(d_con / shadow_contact_sigma).powf(1.5)).exp();
                    let sa = (a_amb + a_con).min(0.65);
                    if sa > 0.002 {
                        blend_over_premul(dst, 0.0, 0.0, 0.0, sa);
                    }
                }

                // Card surface + border with 1px smooth anti-aliasing
                let card_cov = (0.5 - d).clamp(0.0, 1.0);
                if card_cov > 0.002 {
                    let inner_cov = (-(d + border_w) + 0.5).clamp(0.0, 1.0);
                    let fill_r = paper.r as f32 + (warm_bottom.r as f32 - paper.r as f32) * grad_t;
                    let fill_g = paper.g as f32 + (warm_bottom.g as f32 - paper.g as f32) * grad_t;
                    let fill_b = paper.b as f32 + (warm_bottom.b as f32 - paper.b as f32) * grad_t;
                    let mut sr = border.r as f32 * (1.0 - inner_cov) + fill_r * inner_cov;
                    let mut sg = border.g as f32 * (1.0 - inner_cov) + fill_g * inner_cov;
                    let mut sb = border.b as f32 * (1.0 - inner_cov) + fill_b * inner_cov;

                    // Subtle top specular highlight strictly inside top edge
                    if inner_cov > 0.5 && fy >= card_y as f32 + border_w && fy < card_y as f32 + border_w + 1.2 * s {
                        let sheen = if dark { 0.08 } else { 0.42 };
                        sr = sr + (255.0 - sr) * sheen;
                        sg = sg + (255.0 - sg) * sheen;
                        sb = sb + (255.0 - sb) * sheen;
                    }

                    // Meta pill fill inside interior
                    if meta_text.is_some() && inner_cov > 0.99 {
                        let dp = sd_rounded_box(fx - pill_cx, fy - pill_cy, pill_hw, pill_hh, pill_r);
                        let p_cov = (0.5 - dp).clamp(0.0, 1.0);
                        if p_cov > 0.002 {
                            sr = sr * (1.0 - p_cov) + soft_pill_bg.r as f32 * p_cov;
                            sg = sg * (1.0 - p_cov) + soft_pill_bg.g as f32 * p_cov;
                            sb = sb * (1.0 - p_cov) + soft_pill_bg.b as f32 * p_cov;
                        }
                    }

                    // Mood emblem (soft halo ring + crisp inner gem) or classic priority dot
                    if let Some(dot) = effective_dot {
                        if inner_cov > 0.99 {
                            let dist_dot = ((fx - dot_cx).powi(2) + (fy - dot_cy).powi(2)).sqrt();
                            if humanized {
                                let halo_cov = (0.5 - (dist_dot - dot_r * 1.75)).clamp(0.0, 1.0) * 0.24;
                                if halo_cov > 0.002 {
                                    sr = sr * (1.0 - halo_cov) + dot.r as f32 * halo_cov;
                                    sg = sg * (1.0 - halo_cov) + dot.g as f32 * halo_cov;
                                    sb = sb * (1.0 - halo_cov) + dot.b as f32 * halo_cov;
                                }
                            }
                            let d_cov = (0.5 - (dist_dot - dot_r)).clamp(0.0, 1.0);
                            if d_cov > 0.002 {
                                sr = sr * (1.0 - d_cov) + dot.r as f32 * d_cov;
                                sg = sg * (1.0 - d_cov) + dot.g as f32 * d_cov;
                                sb = sb * (1.0 - d_cov) + dot.b as f32 * d_cov;
                            }
                        }
                    }

                    blend_over_premul(dst, sr, sg, sb, card_cov);
                }
            }
        }

        // Pass 2: Draw ClearType text onto the fully opaque card interior (alpha = 255)
        SetBkMode(mem_dc, TRANSPARENT as i32);
        let old_font = SelectObject(mem_dc, title_font);

        if let Some(speaker) = speaker_text {
            SelectObject(mem_dc, speaker_font);
            let speaker_color = dot_rgb.unwrap_or(accent);
            SetTextColor(mem_dc, speaker_color.colorref());
            let mut sp_utf16: Vec<u16> = speaker.encode_utf16().collect();
            let sp_right = if meta_text.is_some() {
                (pill_x - (6.0 * s).round() as i32).max(card_x + pad_x + dot_gap + 16)
            } else {
                card_x + card_w - pad_x
            };
            let mut sp_rc = RECT {
                left: card_x + pad_x + dot_gap,
                top: header_y,
                right: sp_right,
                bottom: header_y + header_h,
            };
            DrawTextW(
                mem_dc,
                sp_utf16.as_mut_ptr(),
                sp_utf16.len() as i32,
                &mut sp_rc,
                DT_SINGLELINE | DT_VCENTER | DT_NOPREFIX | DT_END_ELLIPSIS | DT_LEFT,
            );
        }

        SelectObject(mem_dc, title_font);
        SetTextColor(mem_dc, ink.colorref());
        let mut title_utf16: Vec<u16> = card.title.encode_utf16().collect();
        let mut title_rc = RECT {
            left: card_x + pad_x + if humanized { 0 } else { dot_gap },
            top: title_y,
            right: card_x + card_w - pad_x,
            bottom: title_y + title_h,
        };
        DrawTextW(
            mem_dc,
            title_utf16.as_mut_ptr(),
            title_utf16.len() as i32,
            &mut title_rc,
            DT_WORDBREAK | DT_NOPREFIX | DT_END_ELLIPSIS | DT_LEFT,
        );

        SelectObject(mem_dc, meta_font);
        if let Some(meta) = meta_text {
            let meta_color = dot_rgb.unwrap_or(accent);
            SetTextColor(mem_dc, meta_color.colorref());
            let mut meta_utf16: Vec<u16> = meta.encode_utf16().collect();
            let mut meta_rc = RECT {
                left: pill_x + pill_pad_x,
                top: pill_y,
                right: (pill_x + pill_w - pill_pad_x).max(pill_x + pill_pad_x + 1),
                bottom: pill_y + pill_h,
            };
            DrawTextW(
                mem_dc,
                meta_utf16.as_mut_ptr(),
                meta_utf16.len() as i32,
                &mut meta_rc,
                DT_SINGLELINE | DT_VCENTER | DT_NOPREFIX | DT_END_ELLIPSIS | DT_LEFT,
            );
        }

        if let Some(count) = count_text {
            let count_left = if !humanized && meta_text.is_some() {
                (pill_x + pill_w + meta_gap).max(card_x + card_w - pad_x - count_tw)
            } else {
                card_x + pad_x
            };
            let count_right = card_x + card_w - pad_x;
            if count_right > count_left + 8 {
                SetTextColor(mem_dc, muted.colorref());
                let mut count_utf16: Vec<u16> = count.encode_utf16().collect();
                let mut count_rc = RECT {
                    left: count_left,
                    top: row2_y,
                    right: count_right,
                    bottom: row2_y + row2_h,
                };
                DrawTextW(
                    mem_dc,
                    count_utf16.as_mut_ptr(),
                    count_utf16.len() as i32,
                    &mut count_rc,
                    DT_SINGLELINE | DT_VCENTER | DT_NOPREFIX | DT_END_ELLIPSIS | DT_LEFT,
                );
            }
        }

        SelectObject(mem_dc, old_font);
        GdiFlush();

        // Pass 3: GDI DrawTextW zeroes alpha on touched pixels; restore alpha=255 strictly
        // inside the card interior while preserving smooth anti-aliased corners and shadow.
        let safe_top = (card_y + 2).max(0);
        let safe_bottom = (card_y + card_h - 2).min(canvas_h);
        let safe_left = (card_x + 2).max(0);
        let safe_right = (card_x + card_w - 2).min(canvas_w);
        for py in safe_top..safe_bottom {
            let fy = py as f32 + 0.5;
            for px in safe_left..safe_right {
                let fx = px as f32 + 0.5;
                let d = sd_rounded_box(fx - card_cx, fy - card_cy, card_hw, card_hh, card_r);
                if d <= -(border_w + 0.5) {
                    let idx = ((py * canvas_w + px) * 4) as usize;
                    pixels[idx + 3] = 255;
                }
            }
        }

        ensure_tip_class_registered();

        let window = CreateWindowExW(
            WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW,
            tip_class_name().as_ptr(),
            null_mut(),
            WS_POPUP,
            placement.window_x,
            placement.window_y,
            canvas_w,
            canvas_h,
            owner,
            null_mut(),
            null_mut(),
            null_mut(),
        );

        let mut ok = false;
        if !window.is_null() {
            let affinity = if exclude_from_capture {
                WDA_EXCLUDEFROMCAPTURE
            } else {
                WDA_NONE
            };
            let _ = SetWindowDisplayAffinity(window, affinity);
            let dst_pt = POINT {
                x: placement.window_x,
                y: placement.window_y,
            };
            let size = SIZE {
                cx: canvas_w,
                cy: canvas_h,
            };
            let src_pt = POINT { x: 0, y: 0 };
            let blend = BLENDFUNCTION {
                BlendOp: AC_SRC_OVER as u8,
                BlendFlags: 0,
                SourceConstantAlpha: 255,
                AlphaFormat: AC_SRC_ALPHA as u8,
            };
            if UpdateLayeredWindow(
                window,
                screen_dc,
                &dst_pt,
                &size,
                mem_dc,
                &src_pt,
                0,
                &blend,
                ULW_ALPHA,
            ) != 0
            {
                ShowWindow(window, SW_SHOWNOACTIVATE);
                ok = true;
            } else {
                DestroyWindow(window);
            }
        }

        SelectObject(mem_dc, old_bmp);
        DeleteObject(dib);
        DeleteObject(title_font);
        DeleteObject(meta_font);
        DeleteObject(speaker_font);
        DeleteDC(mem_dc);
        ReleaseDC(null_mut(), screen_dc);

        ok.then_some(Self { window })
    }
}

fn sanitize_line(input: Option<String>, limit: usize) -> Option<String> {
    input
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && !s.contains('\0') && s.chars().count() <= limit)
}

#[tauri::command]
pub(crate) fn set_ball_title_tip(
    source: WebviewWindow,
    runtime: State<'_, Runtime>,
    text: Option<String>,
    card: Option<BallTipCard>,
    proactive: Option<bool>,
) -> Result<(), String> {
    if source.label() != "main" {
        return Err("只有悬笺球可以显示标题。".into());
    }
    let resolved_card = match card {
        Some(mut payload) => {
            let Some(title) = sanitize_line(Some(payload.title), 20_100) else {
                return dismiss_tip(source);
            };
            payload.title = title;
            payload.speaker = sanitize_line(payload.speaker, 48);
            payload.meta = sanitize_line(payload.meta, 240);
            payload.count_text = sanitize_line(payload.count_text, 64);
            Some(payload)
        }
        None => sanitize_line(text, 20_100).map(|title| BallTipCard {
            title,
            meta: None,
            count_text: None,
            paper: "#F8F5EB".into(),
            ink: "#252A25".into(),
            muted: "#666458".into(),
            border: "#D8D1C2".into(),
            accent: "#765424".into(),
            pill_bg: "#EFE9DB".into(),
            dot_color: None,
            speech: false,
            speaker: None,
            thought: false,
        }),
    };

    // 关闭提示必须随按下立即生效。窗口正在切换时跳过这一次悬停提示，避免阻塞消息循环。
    let (active_float, exclude_from_capture, mode, monitor, ball_size, ball_shape, outer_accessory) = runtime
        .window
        .try_lock()
        .map(|state| {
            (
                state.mode == IslandMode::Compact && state.dock == "float" && !state.suppressed,
                state.exclude_from_capture,
                state.mode,
                state.monitor.clone(),
                state.floating_size,
                state.active_floating_shape(),
                state.spirit_outer_accessory,
            )
        })
        .unwrap_or((false, false, IslandMode::Compact, None, 56, FloatingIslandShape::Circle, SpiritOuterAccessory::None));

    // 纸灵主动播报气泡遵守免打扰边界：全屏视频/游戏或正在编辑纸笺时不弹出；用户主动悬停查看则即时显示。
    let is_proactive = proactive.unwrap_or(false);
    let speech_blocked = is_proactive
        && resolved_card.as_ref().is_some_and(|card| card.speech)
        && (crate::editor_is_foreground(source.app_handle(), mode)
            || crate::windowing::fullscreen_on_selected(&source, monitor.as_deref()));

    let payload = if active_float && !speech_blocked {
        if let Some(card) = resolved_card {
            let owner = source.hwnd().map_err(|e| e.to_string())?.0 as usize;
            let scale = source.scale_factor().map_err(|e| e.to_string())?;
            Some((owner, card, scale, exclude_from_capture, ball_size, ball_shape, outer_accessory))
        } else {
            None
        }
    } else {
        None
    };

    source
        .run_on_main_thread(move || {
            TIP.with(|slot| {
                let mut slot = slot.borrow_mut();
                slot.take();
                if let Some((owner, card, scale, exclude, size, shape, outer)) = payload {
                    *slot = unsafe { BallTip::show(owner as HWND, &card, scale, exclude, size, shape, outer) };
                }
            })
        })
        .map_err(|e| e.to_string())
}

fn dismiss_tip(source: WebviewWindow) -> Result<(), String> {
    source
        .run_on_main_thread(move || {
            TIP.with(|slot| {
                slot.borrow_mut().take();
            })
        })
        .map_err(|e| e.to_string())
}

/// 供窗口模式切换、拖动开始、切停靠或全屏隐身时从原生层即时关闭残留浮卡，避免孤儿浮窗滞留屏幕。
pub(crate) fn dismiss_for_window(window: &WebviewWindow) {
    let _ = window.run_on_main_thread(|| {
        TIP.with(|slot| {
            slot.borrow_mut().take();
        });
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_hex_and_detects_dark_surface() {
        assert_eq!(Rgb::from_hex("#242A34", DEFAULT_PAPER), Rgb { r: 36, g: 42, b: 52 });
        assert!(Rgb::from_hex("#242A34", DEFAULT_PAPER).is_dark());
        assert!(!Rgb::from_hex("#F8F5EB", DEFAULT_PAPER).is_dark());
        assert_eq!(Rgb::from_hex("invalid", DEFAULT_PAPER), DEFAULT_PAPER);
    }

    #[test]
    fn sdf_rounded_box_is_negative_inside_and_positive_at_outer_corner() {
        let center = sd_rounded_box(0.0, 0.0, 100.0, 30.0, 10.0);
        let corner = sd_rounded_box(100.0, 30.0, 100.0, 30.0, 10.0);
        assert!(center < -20.0);
        assert!(corner > 2.5);
    }

    #[test]
    fn placement_flips_above_when_near_bottom_and_clamps_horizontally() {
        let work = RECT { left: 0, top: 0, right: 1920, bottom: 1040 };
        let bottom_right_ball = RECT { left: 1850, top: 970, right: 1906, bottom: 1026 };
        let placed = place_card_window(bottom_right_ball, work, 240, 64, 14, 8, 6);
        // Card visible rect should clamp to right edge (1920 - 6 - 240 = 1674) -> window_x = 1660
        assert_eq!(placed.window_x, 1660);
        // Card visible rect should flip above ball (970 - 8 - 64 = 898) -> window_y = 884
        assert_eq!(placed.window_y, 884);
        assert!(!placed.placed_below);
        assert_eq!(placed.card_screen_x, 1674);
    }

    #[test]
    fn speech_bubble_sdf_extends_tail_outside_box_edge() {
        let box_only = sd_speech_bubble(100.0, 20.0, 100.0, 50.0, 80.0, 26.0, 10.0, None);
        let with_tail = sd_speech_bubble(
            100.0,
            20.0,
            100.0,
            50.0,
            80.0,
            26.0,
            10.0,
            Some(BubbleTail::Pointer {
                tip_x: 100.0,
                tip_y: 16.0,
                base_y: 26.0,
                half_w: 6.8,
                tip_r: 1.45,
                curve_dx: 3.4,
                blend_k: 3.4,
            }),
        );
        assert!(box_only > 0.0, "point outside box top edge should be positive without tail");
        assert!(with_tail < 0.0, "curved speech tail should enclose the point facing the ball");
        // 验证弯尾在尖端处确实向 curve_dx (+3.4) 一侧偏弯，而非对称直三角。
        let right_of_tip = sd_curved_comic_tail(103.4, 16.0, 100.0, 16.0, 26.0, 6.8, 1.45, 3.4);
        let left_of_tip = sd_curved_comic_tail(96.6, 16.0, 100.0, 16.0, 26.0, 6.8, 1.45, 3.4);
        assert!(right_of_tip < 0.0 && left_of_tip > 0.0, "tail tip should genuinely curve toward curve_dx");
    }

    #[test]
    fn thought_bubble_sdf_encloses_floating_dots_outside_box() {
        let box_only = sd_speech_bubble(100.0, 18.8, 100.0, 50.0, 80.0, 26.0, 10.0, None);
        let with_thought = sd_speech_bubble(
            100.0,
            18.8,
            100.0,
            50.0,
            80.0,
            26.0,
            10.0,
            Some(BubbleTail::Thought {
                cx: 100.0,
                near_y: 18.8,
                far_y: 12.6,
                r_near: 3.8,
                r_far: 2.2,
            }),
        );
        assert!(box_only > 0.0, "point above card should lie outside plain box");
        assert!(with_thought < -3.0, "thought bubble should enclose its floating dots");
    }
}
