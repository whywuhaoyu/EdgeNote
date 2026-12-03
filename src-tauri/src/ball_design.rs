mod builtin_revisions;
mod texture;
pub(crate) use builtin_revisions::{has_startup_effect_candidate, refresh_active};

use crate::storage::{
    BallStandbyMotion, FloatingBallAppearance, FloatingBallEmptyMode, FloatingIslandDisplay, FloatingIslandShape, FloatingIslandStyle,
    SurfaceMaterial, FLOATING_ISLAND_SIZE_RANGE,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashSet},
    fs::File,
    io::{Read, Write},
};
use tauri::WebviewWindow;

pub(crate) const FORMAT: &str = "edgenote.ball-design";
pub(crate) const FILE_LIMIT: usize = 64 * 1024;
const TEXTURE_FILE_LIMIT: usize = 256 * 1024;
pub(crate) const MIX_FILE_LIMIT: usize = 1024 * 1024;
pub(crate) const LIBRARY_LIMIT: usize = 24;
const LAYER_LIMIT: usize = 16;
const PATH_LIMIT: usize = 64;
const TRACK_LIMIT: usize = 16;
const KEYFRAME_LIMIT: usize = 12;
const NORMAL_TEXT_CONTRAST: f64 = 4.5;
const FORMAT_ERROR: &str = "球面方案格式无效，请检查字段或参考示例。";
const FILE_SIZE_ERROR: &str = "球面方案最大为 64 KiB。";
const TEXTURE_FILE_SIZE_ERROR: &str = "v2 球面方案最大为 256 KiB。";
const MIX_SIZE_ERROR: &str = "混搭球面方案最大为 1 MiB。";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BallDesign {
    pub(crate) format: String,
    pub(crate) version: u32,
    pub(crate) name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) base: Option<BallDesignBase>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    layout: Option<Layout>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    legacy_appearance: Option<FloatingBallAppearance>,
    layers: Vec<Layer>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    states: Option<States>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    motion_mix: Option<MotionMix>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MotionMix {
    effects: Vec<EmbeddedEffect>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    default_effect: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    states: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    tuning: BTreeMap<String, EffectTuning>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct EffectTuning {
    count: u8,
    size: u8,
    speed: u8,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct EmbeddedEffect {
    id: String,
    design: BallDesign,
}

impl MotionMix {
    fn validate(&self) -> Result<(), String> {
        // Nine states plus an independently selectable default. Exports carry each effect only once.
        if self.effects.is_empty() || self.effects.len() > 10 {
            return Err("混搭方案须包含 1 至 10 款动效。".into());
        }
        // 换款时保留同一搭配里调过的其它内置动效，切回后可以继续使用。
        for (id, value) in &self.tuning {
            if !matches!(id.as_str(), "falling-petals" | "optical-prism" | "phosphor-scope" | "eink-matrix"
                | "paper-crane" | "lantern-firefly" | "celadon-koi" | "ginkgo-breeze")
                || !(1..=12).contains(&value.count) || !(50..=180).contains(&value.size) || !(50..=200).contains(&value.speed) {
                return Err("动效调节仅适用于内置作品，数量须为 1–12，大小 50%–180%，速度 50%–200%。".into());
            }
        }
        let mut ids = HashSet::new();
        for effect in &self.effects {
            if !id_is_valid(&effect.id) || !ids.insert(&effect.id) || effect.design.motion_mix.is_some() {
                return Err("混搭动效标识无效、重复，或动效中又嵌套了混搭方案。".into());
            }
            effect.design.validate()?;
        }
        let template = States::default();
        if self.states.keys().any(|key| !template.scenes().iter().any(|(state, _, _)| *state == key)) {
            return Err("混搭方案含未知的球面状态。".into());
        }
        let referenced: HashSet<_> = self.states.values().chain(&self.default_effect).collect();
        if referenced != ids {
            return Err("混搭方案引用的动效必须恰好对应文件中包含的动效。".into());
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct BallDesignBase {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) shape: Option<FloatingIslandShape>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) size: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) material: Option<SurfaceMaterial>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) opacity: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) display: Option<FloatingIslandDisplay>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) empty_mode: Option<FloatingBallEmptyMode>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) style: Option<FloatingIslandStyle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) auto_shape: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    show_surface: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct BallDesignPreset {
    pub(crate) id: String,
    pub(crate) design: BallDesign,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ActiveBallDesign {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) id: Option<String>,
    pub(crate) design: BallDesign,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Layout {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    readout: Option<Placement>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    progress: Option<Progress>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    badge: Option<Badge>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    icon: Option<Icon>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Placement {
    x: f64,
    y: f64,
    scale: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    color: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Badge {
    x: f64,
    y: f64,
    scale: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    background: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Icon {
    x: f64,
    y: f64,
    scale: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    visible: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Progress {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    width: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Layer {
    id: String,
    geometry: Geometry,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    paint: Option<Paint>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    stroke: Option<Stroke>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    opacity: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    glow: Option<Glow>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
enum Geometry {
    Image {
        x: f64,
        y: f64,
        width: f64,
        height: f64,
        png: texture::Texture,
    },
    Ellipse {
        cx: f64,
        cy: f64,
        rx: f64,
        ry: f64,
    },
    Rect {
        x: f64,
        y: f64,
        width: f64,
        height: f64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        radius: Option<f64>,
    },
    Path {
        commands: Vec<PathCommand>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", deny_unknown_fields)]
enum PathCommand {
    M {
        x: f64,
        y: f64,
    },
    L {
        x: f64,
        y: f64,
    },
    Q {
        x1: f64,
        y1: f64,
        x: f64,
        y: f64,
    },
    C {
        x1: f64,
        y1: f64,
        x2: f64,
        y2: f64,
        x: f64,
        y: f64,
    },
    Z {},
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
enum Paint {
    Solid { color: String },
    LinearGradient { angle: f64, stops: Vec<Stop> },
    RadialGradient { stops: Vec<Stop> },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Stop {
    offset: f64,
    color: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Stroke {
    color: String,
    width: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Glow {
    color: String,
    blur: f64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct States {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    idle: Option<Scene>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    empty: Option<Scene>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    upcoming: Option<Scene>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    hover: Option<Scene>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pressed: Option<Scene>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    focus: Option<Scene>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    deadline: Option<Scene>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    due: Option<Scene>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    overdue: Option<Scene>,
}

impl States {
    fn scenes(&self) -> [(&'static str, &'static str, Option<&Scene>); 9] {
        [
            ("idle", "待机", self.idle.as_ref()),
            ("empty", "空闲", self.empty.as_ref()),
            ("upcoming", "下一件", self.upcoming.as_ref()),
            ("hover", "悬停", self.hover.as_ref()),
            ("pressed", "按下", self.pressed.as_ref()),
            ("focus", "专注", self.focus.as_ref()),
            ("deadline", "临近截止", self.deadline.as_ref()),
            ("due", "到期", self.due.as_ref()),
            ("overdue", "逾期", self.overdue.as_ref()),
        ]
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Scene {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    layer_ids: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    tracks: Vec<Track>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    content: Option<SceneContent>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    icon: Option<SceneIcon>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum SceneContent { Auto, Icon, Count, Title, Timer, Status }

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum SceneIcon { Auto, None, Note, Clock, Hourglass, Alarm, Calendar, Check, Spark, Alert, Bell }

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Track {
    layer_id: String,
    property: AnimatedProperty,
    duration_ms: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    repeat: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    easing: Option<Easing>,
    keyframes: Vec<Keyframe>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum AnimatedProperty {
    Opacity,
    Scale,
    Rotate,
    TranslateX,
    TranslateY,
    Color,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Easing {
    Linear,
    EaseIn,
    EaseOut,
    EaseInOut,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Keyframe {
    offset: f64,
    value: KeyframeValue,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
enum KeyframeValue {
    Number(f64),
    Color(String),
}

fn between(value: f64, min: f64, max: f64) -> bool {
    (min..=max).contains(&value)
}

fn color_is_valid(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 7 && bytes[0] == b'#' && bytes[1..].iter().all(u8::is_ascii_hexdigit)
}

fn optional_color_is_valid(value: &Option<String>) -> bool {
    value.as_deref().is_none_or(color_is_valid)
}

fn coordinates(values: &[f64]) -> bool {
    values.iter().all(|value| between(*value, 0.0, 100.0))
}

fn placement_is_valid(x: f64, y: f64, scale: f64, color: &Option<String>) -> bool {
    coordinates(&[x, y]) && between(scale, 0.5, 1.5) && optional_color_is_valid(color)
}

impl Layout {
    fn is_valid(&self) -> bool {
        self.readout
            .as_ref()
            .is_none_or(|p| placement_is_valid(p.x, p.y, p.scale, &p.color))
            && self
                .icon
                .as_ref()
                .is_none_or(|p| placement_is_valid(p.x, p.y, p.scale, &p.color))
            && self.badge.as_ref().is_none_or(|p| {
                placement_is_valid(p.x, p.y, p.scale, &p.color)
                    && optional_color_is_valid(&p.background)
            })
            && self.progress.as_ref().is_none_or(|p| {
                optional_color_is_valid(&p.color)
                    && p.width.is_none_or(|value| between(value, 0.1, 8.0))
            })
    }
}

pub(crate) fn id_is_valid(value: &str) -> bool {
    (1..=64).contains(&value.len())
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

fn validate_path(commands: &[PathCommand]) -> bool {
    if !(2..=PATH_LIMIT).contains(&commands.len()) || !matches!(commands[0], PathCommand::M { .. })
    {
        return false;
    }
    let mut has_segment = false;
    let mut open = false;
    for command in commands {
        let valid = match *command {
            PathCommand::M { x, y } => {
                open = true;
                coordinates(&[x, y])
            }
            PathCommand::L { x, y } => open && coordinates(&[x, y]),
            PathCommand::Q { x1, y1, x, y } => open && coordinates(&[x1, y1, x, y]),
            PathCommand::C {
                x1,
                y1,
                x2,
                y2,
                x,
                y,
            } => open && coordinates(&[x1, y1, x2, y2, x, y]),
            PathCommand::Z {} => std::mem::replace(&mut open, false),
        };
        if !valid {
            return false;
        }
        has_segment |= matches!(
            command,
            PathCommand::L { .. } | PathCommand::Q { .. } | PathCommand::C { .. }
        );
    }
    has_segment
}

impl Geometry {
    fn is_valid(&self) -> bool {
        match self {
            Self::Image { x, y, width, height, .. } => {
                coordinates(&[*x, *y]) && between(*width, 0.1, 100.0) && between(*height, 0.1, 100.0)
            }
            Self::Ellipse { cx, cy, rx, ry } => {
                coordinates(&[*cx, *cy]) && between(*rx, 0.1, 50.0) && between(*ry, 0.1, 50.0)
            }
            Self::Rect {
                x,
                y,
                width,
                height,
                radius,
            } => {
                coordinates(&[*x, *y])
                    && between(*width, 0.1, 100.0)
                    && between(*height, 0.1, 100.0)
                    && radius.is_none_or(|value| between(value, 0.0, 50.0))
            }
            Self::Path { commands } => validate_path(commands),
        }
    }

    fn bounds(&self) -> (f64, f64, f64, f64) {
        match self {
            Self::Ellipse { cx, cy, rx, ry } => (cx - rx, cy - ry, cx + rx, cy + ry),
            Self::Image { x, y, width, height, .. } | Self::Rect {
                x,
                y,
                width,
                height,
                ..
            } => (*x, *y, x + width, y + height),
            Self::Path { commands } => {
                let (mut left, mut top, mut right, mut bottom) =
                    (100.0_f64, 100.0_f64, 0.0_f64, 0.0_f64);
                let mut include = |x: f64, y: f64| {
                    left = left.min(x);
                    top = top.min(y);
                    right = right.max(x);
                    bottom = bottom.max(y);
                };
                // Bézier control points bound the curve. Only flag clearly undersized paths.
                for command in commands {
                    match *command {
                        PathCommand::M { x, y } | PathCommand::L { x, y } => include(x, y),
                        PathCommand::Q { x1, y1, x, y } => {
                            include(x1, y1);
                            include(x, y);
                        }
                        PathCommand::C {
                            x1,
                            y1,
                            x2,
                            y2,
                            x,
                            y,
                        } => {
                            include(x1, y1);
                            include(x2, y2);
                            include(x, y);
                        }
                        PathCommand::Z {} => {}
                    }
                }
                (left, top, right, bottom)
            }
        }
    }

    fn has_main_surface_span(&self, scale: f64) -> bool {
        let (left, top, right, bottom) = self.bounds();
        (right.min(100.0) - left.max(0.0)) * scale >= 70.0 &&
            (bottom.min(100.0) - top.max(0.0)) * scale >= 70.0
    }

    fn fits_breathing_surface(&self, scale: f64, stroke_width: f64) -> bool {
        // SVG 的 transform-box:fill-box 以本层几何的中心缩放，描边随几何一起缩放。
        let (left, top, right, bottom) = self.bounds();
        let axis_fits = |start: f64, end: f64| {
            let center = (start + end) / 2.0;
            let half = (end - start + stroke_width) * scale.max(1.0) / 2.0;
            center - half >= 0.0 && center + half <= 100.0
        };
        self.has_main_surface_span(scale) && axis_fits(left, right) && axis_fits(top, bottom)
    }

    fn contains_inner_point(&self, x: f64, y: f64) -> bool {
        match self {
            Self::Ellipse { cx, cy, rx, ry } => ((x - cx) / rx).hypot((y - cy) / ry) <= 0.8,
            Self::Rect { radius, .. } => {
                let (left, top, right, bottom) = self.bounds();
                let corner = radius
                    .unwrap_or(0.0)
                    .min((right - left) / 2.0)
                    .min((bottom - top) / 2.0);
                let closest_x = x.max(left + corner).min(right - corner);
                let closest_y = y.max(top + corner).min(bottom - corner);
                x > left + 4.0
                    && x < right - 4.0
                    && y > top + 4.0
                    && y < bottom - 4.0
                    && (x - closest_x).hypot(y - closest_y) <= corner
            }
            Self::Path { .. } | Self::Image { .. } => false,
        }
    }
}

fn validate_stops(stops: &[Stop]) -> bool {
    (2..=8).contains(&stops.len())
        && stops
            .iter()
            .all(|stop| between(stop.offset, 0.0, 1.0) && color_is_valid(&stop.color))
        && stops.windows(2).all(|pair| pair[0].offset < pair[1].offset)
}

impl Paint {
    fn is_valid(&self) -> bool {
        match self {
            Self::Solid { color } => color_is_valid(color),
            Self::LinearGradient { angle, stops } => {
                between(*angle, 0.0, 360.0) && validate_stops(stops)
            }
            Self::RadialGradient { stops } => validate_stops(stops),
        }
    }

    fn color_at(&self, x: f64, y: f64) -> [f64; 3] {
        let (offset, stops) = match self {
            Self::Solid { color } => return rgb(color),
            Self::RadialGradient { stops } => (2.0 * (x - 0.5).hypot(y - 0.5), stops),
            Self::LinearGradient { angle, stops } => {
                let (sin, cos) = angle.to_radians().sin_cos();
                (0.5 + (x - 0.5) * sin - (y - 0.5) * cos, stops)
            }
        };
        if offset <= stops[0].offset {
            return rgb(&stops[0].color);
        }
        for pair in stops.windows(2) {
            let [left, right] = [&pair[0], &pair[1]];
            if offset <= right.offset {
                let amount = (offset - left.offset) / (right.offset - left.offset);
                let start = rgb(&left.color);
                let end = rgb(&right.color);
                return std::array::from_fn(|index| {
                    start[index] + (end[index] - start[index]) * amount
                });
            }
        }
        rgb(&stops[stops.len() - 1].color)
    }
}

fn rgb(color: &str) -> [f64; 3] {
    [1, 3, 5].map(|start| {
        f64::from(u8::from_str_radix(&color[start..start + 2], 16).expect("validated color"))
            / 255.0
    })
}

fn contrast(a: [f64; 3], b: [f64; 3]) -> f64 {
    let luminance = |rgb: [f64; 3]| {
        let [r, g, b] = rgb.map(|channel| {
            if channel <= 0.04045 {
                channel / 12.92
            } else {
                ((channel + 0.055) / 1.055).powf(2.4)
            }
        });
        0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05
    };
    let (a, b) = (luminance(a), luminance(b));
    a.max(b) / a.min(b)
}

impl Layer {
    fn validate(&self, version: u32) -> Result<(), &'static str> {
        if !id_is_valid(&self.id) {
            return Err("id 须为 1–64 个 ASCII 字母、数字、_ 或 -。");
        }
        if !self.geometry.is_valid() {
            return Err("geometry 无效。坐标须在 0–100；椭圆半径取 0.1–50；矩形宽高取 0.1–100、圆角取 0–50；路径须以 M 开始、包含 L/Q/C 且共有 2–64 个命令。");
        }
        if matches!(self.geometry, Geometry::Image { .. }) {
            if version < 2 { return Err("PNG 贴图需要 v2 球面格式。"); }
            if self.paint.is_some() || self.stroke.is_some() { return Err("PNG 贴图自带颜色，请移除 paint 和 stroke。"); }
        } else if self.paint.is_none() && self.stroke.is_none() {
            return Err("paint 或 stroke 至少提供一个，glow 不能单独组成图层。");
        }
        if self.paint.as_ref().is_some_and(|paint| !paint.is_valid()) {
            return Err("paint 无效。颜色须为 #RRGGBB；渐变角度取 0–360，stops 为 2–8 个，offset 在 0–1 严格递增。");
        }
        if self.stroke.as_ref().is_some_and(|stroke| !color_is_valid(&stroke.color) || !between(stroke.width, 0.1, 8.0)) {
            return Err("stroke.color 须为 #RRGGBB，stroke.width 须为 0.1–8。");
        }
        if self.glow.as_ref().is_some_and(|glow| !color_is_valid(&glow.color) || !between(glow.blur, 0.0, 10.0)) {
            return Err("glow.color 须为 #RRGGBB，glow.blur 须为 0–10。");
        }
        if self.opacity.is_some_and(|opacity| !between(opacity, 0.0, 1.0)) {
            return Err("opacity 须为 0–1。");
        }
        Ok(())
    }
}

impl AnimatedProperty {
    fn value_is_valid(self, value: &KeyframeValue) -> bool {
        match (self, value) {
            (Self::Opacity, KeyframeValue::Number(n)) => between(*n, 0.0, 1.0),
            (Self::Scale, KeyframeValue::Number(n)) => between(*n, 0.5, 1.5),
            (Self::Rotate, KeyframeValue::Number(n)) => between(*n, -360.0, 360.0),
            (Self::TranslateX | Self::TranslateY, KeyframeValue::Number(n)) => {
                between(*n, -25.0, 25.0)
            }
            (Self::Color, KeyframeValue::Color(value)) => color_is_valid(value),
            _ => false,
        }
    }
}

impl Track {
    fn number_range(&self) -> Option<(f64, f64)> {
        let mut values = self.keyframes.iter().filter_map(|frame| match frame.value {
            KeyframeValue::Number(value) => Some(value), _ => None,
        });
        let first = values.next()?;
        Some(values.fold((first, first), |(lo, hi), value| (lo.min(value), hi.max(value))))
    }

    fn check_surface_motion(&self, layer: &Layer, pressed: bool) -> Result<(), &'static str> {
        match self.property {
            AnimatedProperty::Color => Ok(()),
            AnimatedProperty::Opacity => {
                self.keyframes.iter().all(|frame| matches!(frame.value, KeyframeValue::Number(v) if v >= 0.25))
                    .then_some(()).ok_or("opacity 的每一帧须至少为 0.25。")
            }
            AnimatedProperty::Scale => {
                let short_press = pressed && self.duration_ms <= 600 && self.repeat != Some(true)
                    && self.keyframes.iter().all(|frame| matches!(frame.value, KeyframeValue::Number(v)
                        if (0.94..=1.0).contains(&v) && layer.geometry.has_main_surface_span(v)));
                let stroke = layer.stroke.as_ref().map_or(0.0, |s| s.width);
                let gentle = self.keyframes.iter().all(|frame| matches!(frame.value, KeyframeValue::Number(v)
                    if (0.98..=1.02).contains(&v) && layer.geometry.fits_breathing_surface(v, stroke)));
                (short_press || gentle).then_some(()).ok_or(
                    "主体 scale 取 0.98–1.02，缩放后横纵覆盖各至少 70%，主体与描边须留在画布内。更强缩放可移到装饰层。")
            }
            AnimatedProperty::Rotate => Err("请将 rotate 轨道移到装饰层，让填色主体保持稳定。"),
            AnimatedProperty::TranslateX | AnimatedProperty::TranslateY => Err("请将平移轨道移到装饰层，保留填色主体的位置。"),
        }
    }

    fn validate(&self, layer: &Layer) -> Result<(), &'static str> {
        if !(300..=20_000).contains(&self.duration_ms) {
            return Err("durationMs 须为 300 至 20000 毫秒。");
        }
        if self.property == AnimatedProperty::Color
            && !matches!(layer.paint, Some(Paint::Solid { .. }))
        {
            return Err("color 轨道只能作用于纯色填充图层。");
        }
        if !(2..=KEYFRAME_LIMIT).contains(&self.keyframes.len()) {
            return Err("每轨须有 2 至 12 个关键帧。");
        }
        if self.keyframes[0].offset != 0.0
            || self.keyframes[self.keyframes.len() - 1].offset != 1.0
            || !self
                .keyframes
                .windows(2)
                .all(|pair| pair[0].offset < pair[1].offset)
        {
            return Err("关键帧偏移须从 0 到 1 严格递增。");
        }
        if !self
            .keyframes
            .iter()
            .all(|frame| self.property.value_is_valid(&frame.value))
        {
            return Err("关键帧的值与动画属性不匹配或超出允许范围。");
        }
        Ok(())
    }

    fn normalize_generated_keyframes(&mut self) {
        // Models often use a 150–250 ms hover/press transition. Preserve that transition
        // at the v1 minimum duration rather than rejecting the entire generated design.
        // Zero and out-of-range long durations still need an explicit correction.
        if (1..300).contains(&self.duration_ms) {
            self.duration_ms = 300;
        }
        // Keep authored values and relative timing. Sorting and holding an endpoint need no guess.
        if !(2..=KEYFRAME_LIMIT).contains(&self.keyframes.len())
            || !self
                .keyframes
                .iter()
                .all(|frame| between(frame.offset, 0.0, 1.0))
        {
            return;
        }
        self.keyframes.sort_by(|a, b| a.offset.total_cmp(&b.offset));
        self.keyframes.dedup();
        if let [first, .., last] = self.keyframes.as_slice() {
            let start = (first.offset > 0.0).then(|| Keyframe {
                offset: 0.0,
                value: first.value.clone(),
            });
            let end = (last.offset < 1.0).then(|| Keyframe {
                offset: 1.0,
                value: last.value.clone(),
            });
            if self.keyframes.len() + usize::from(start.is_some()) + usize::from(end.is_some())
                <= KEYFRAME_LIMIT
            {
                if let Some(start) = start {
                    self.keyframes.insert(0, start);
                }
                self.keyframes.extend(end);
            }
        }
    }
}

impl Scene {
    fn validate(&self, layers: &[Layer]) -> Result<(), String> {
        let layer_ids: HashSet<&str> = layers.iter().map(|layer| layer.id.as_str()).collect();
        let mut seen_layers = HashSet::new();
        let mut seen_tracks = HashSet::new();
        if self.layer_ids.as_ref().is_some_and(|ids| {
            ids.len() > LAYER_LIMIT
                || !ids
                    .iter()
                    .all(|id| layer_ids.contains(id.as_str()) && seen_layers.insert(id))
        }) {
            return Err("layerIds 含未定义、重复或过多的图层。".into());
        }
        if self.tracks.len() > TRACK_LIMIT {
            return Err("每个状态最多 16 条动画轨道。".into());
        }
        for (index, track) in self.tracks.iter().enumerate() {
            let layer = layers.iter().find(|layer| layer.id == track.layer_id).filter(|layer| {
                self.layer_ids.as_ref().is_none_or(|ids| ids.contains(&layer.id))
            });
            let result = match layer {
                None => Err("layerId 须引用当前状态可见的已有图层。"),
                Some(layer) if seen_tracks.insert((track.layer_id.as_str(), track.property)) => {
                    track.validate(layer)
                }
                Some(_) => Err("同一图层的同一属性只能有一条轨道。"),
            };
            result.map_err(|reason| format!("第 {} 条轨道，{reason}", index + 1))?;
        }
        Ok(())
    }
}

// Model output gets composition limits. Files and previously saved designs keep the v1 bounds.
impl BallDesign {
    fn builtin(legacy_appearance: Option<FloatingBallAppearance>) -> Self {
        Self {
            format: FORMAT.into(), version: 1, name: "当前球面".into(),
            base: None, layout: None, layers: Vec::new(), states: None,
            legacy_appearance, motion_mix: None,
        }
    }

    pub(crate) fn motion_on_builtin_face(&self) -> Option<ActiveBallDesign> {
        let mix = self.motion_mix.as_ref()?;
        let mut design = Self::builtin(None);
        design.version = mix.effects.iter().map(|effect| effect.design.version).max().unwrap_or(1);
        design.motion_mix = Some(mix.clone());
        Some(ActiveBallDesign { id: None, design })
    }

    fn prepare_generated(mut self) -> Result<Self, String> {
        self.check_generated_surface()?;
        let Some(mut layout) = self.layout.take() else {
            return Ok(self);
        };
        // 真实读数由应用排版。只整理 AI 返回的可选布局，文件导入继续保留 v1 原值。
        if let Some(readout) = &mut layout.readout {
            readout.x = readout.x.clamp(44.0, 56.0);
            readout.y = readout.y.clamp(44.0, 56.0);
            readout.scale = readout.scale.clamp(0.88, 1.12);
            if self.unreadable_generated_ink(readout.color.as_deref(), readout.x, readout.y) {
                readout.color = None;
            }
        }
        if let Some(icon) = layout
            .icon
            .as_mut()
            .filter(|icon| icon.visible != Some(false))
        {
            icon.x = icon.x.clamp(44.0, 56.0);
            icon.y = icon.y.clamp(44.0, 56.0);
            icon.scale = icon.scale.clamp(0.8, 1.2);
            if self.unreadable_generated_ink(icon.color.as_deref(), icon.x, icon.y) {
                icon.color = None;
            }
        }
        if let Some(badge) = &mut layout.badge {
            badge.x = badge.x.clamp(64.0, 77.0);
            badge.y = badge.y.clamp(22.0, 34.0);
            badge.scale = badge.scale.clamp(0.8, 1.15);
            if let (Some(ink), Some(paper)) = (&badge.color, &badge.background) {
                if contrast(rgb(ink), rgb(paper)) < NORMAL_TEXT_CONTRAST {
                    // 保留模型选的徽标底色，数字交给渲染器按实际底色计算，导出后同样有效。
                    badge.color = None;
                }
            }
        }
        self.layout = Some(layout);
        Ok(self)
    }

    fn unreadable_generated_ink(&self, ink: Option<&str>, x: f64, y: f64) -> bool {
        let Some(ink) = ink.map(rgb) else {
            return false;
        };
        let empty = States::default();
        let unreadable = self.states.as_ref().unwrap_or(&empty).scenes().into_iter().any(|(_, _, scene)| {
            self.known_backdrop_at(scene, x, y).is_some_and(|paper| contrast(ink, paper) < NORMAL_TEXT_CONTRAST)
        });
        unreadable
    }

    pub(crate) fn prepare_generated_static_surface(mut self) -> Result<Self, String> {
        if let Some(states) = &mut self.states {
            for scene in [&mut states.idle, &mut states.empty, &mut states.upcoming, &mut states.hover,
                &mut states.pressed, &mut states.focus, &mut states.deadline, &mut states.due, &mut states.overdue]
                .into_iter().flatten() {
                scene.tracks.clear();
            }
        }
        if let Some(appearance) = &mut self.legacy_appearance { appearance.motion = BallStandbyMotion::None; }
        self.prepare_generated_motion(true, false)
    }

    pub(crate) fn prepare_generated_motion(self, static_only: bool, after_correction: bool) -> Result<Self, String> {
        match self.validate_generated_motion(static_only) {
            Ok(()) => Ok(self),
            Err(error) if !static_only && after_correction => self.complete_generated_motion().ok_or(error),
            Err(error) => Err(error),
        }
    }

    fn complete_generated_motion(mut self) -> Option<Self> {
        let mut states = self.states.take().unwrap_or_default();
        let missing_idle = !self.has_scene_motion(states.idle.as_ref(), looping_track);
        let missing_empty = states.empty.is_some() && !self.has_scene_motion(states.empty.as_ref(), looping_track);
        let missing_upcoming = states.upcoming.is_some() && !self.has_scene_motion(states.upcoming.as_ref(), looping_track);
        let missing_deadline = !self.has_scene_motion(states.deadline.as_ref(), |_| true);
        let missing_due = !self.has_scene_motion(states.due.as_ref(), single_arrival_track);
        let idle_layers = states.idle.as_ref().and_then(|scene| scene.layer_ids.clone());

        if missing_idle || missing_empty || missing_upcoming || missing_deadline || missing_due {
            if self.layers.len() >= LAYER_LIMIT { return None; }
            let id = (1..=LAYER_LIMIT).map(|index| format!("edgenote-light-{index}"))
                .find(|id| self.layers.iter().all(|layer| layer.id != *id))?;
            // 一个局部反光沿上缘往返，按需在对应状态显示，保留中心读数和现有绘图。
            self.layers.push(Layer {
                id: id.clone(),
                geometry: Geometry::Ellipse { cx: 50.0, cy: 20.0, rx: 3.6, ry: 2.1 },
                paint: Some(Paint::Solid { color: "#FFE4AC".into() }),
                stroke: Some(Stroke { color: "#83573D".into(), width: 1.5 }),
                opacity: Some(0.0),
                glow: None,
            });
            for (missing, slot, duration_ms, repeat, status) in [
                (missing_idle, &mut states.idle, 6800, true, None),
                (missing_empty, &mut states.empty, 6800, true, None),
                (missing_upcoming, &mut states.upcoming, 6800, true, None),
                (missing_deadline, &mut states.deadline, 3200, true, Some((SceneContent::Timer, SceneIcon::Clock))),
                (missing_due, &mut states.due, 1400, false, Some((SceneContent::Status, SceneIcon::Alarm))),
            ] {
                if !missing { continue; }
                // 到期时原先会回退到待机的图层选择。
                let scene = slot.get_or_insert_with(|| Scene {
                    layer_ids: if repeat { None } else { idle_layers.clone() }, ..Scene::default()
                });
                if let Some(ids) = &mut scene.layer_ids { ids.push(id.clone()); }
                if let Some((content, icon)) = status {
                    scene.content.get_or_insert(content);
                    scene.icon.get_or_insert(icon);
                }
                let track = |property, values: &[(f64, f64)]| Track {
                    layer_id: id.clone(), property, duration_ms, repeat: Some(repeat),
                    easing: Some(if repeat { Easing::Linear } else { Easing::EaseInOut }),
                    keyframes: values.iter().map(|&(offset, value)| Keyframe { offset, value: KeyframeValue::Number(value) }).collect(),
                };
                if repeat {
                    if scene.tracks.len() + 2 <= TRACK_LIMIT {
                        scene.tracks.push(track(AnimatedProperty::TranslateX, &[
                            (0.0, -17.0), (0.1, -14.0), (0.25, 0.0), (0.4, 14.0), (0.5, 17.0),
                            (0.6, 14.0), (0.75, 0.0), (0.9, -14.0), (1.0, -17.0),
                        ]));
                    }
                    scene.tracks.push(track(AnimatedProperty::Opacity, &[(0.0, 0.54), (0.25, 0.95), (0.5, 0.54), (0.75, 0.95), (1.0, 0.54)]));
                } else {
                    scene.tracks.push(track(AnimatedProperty::Opacity, &[(0.0, 0.0), (0.34, 0.96), (1.0, 0.0)]));
                }
            }
        }
        if !states.overdue.as_ref().is_some_and(has_overdue_feedback) {
            let overdue = states.overdue.get_or_insert_with(|| Scene { layer_ids: idle_layers, ..Scene::default() });
            overdue.content = Some(SceneContent::Status);
            overdue.icon = Some(SceneIcon::Alert);
        }
        self.states = Some(states);
        self.validate().ok()?;
        self.check_generated_surface().ok()?;
        self.validate_generated_motion(false).ok()?;
        Some(self)
    }

    fn has_scene_motion(&self, scene: Option<&Scene>, uses_track: impl Fn(&Track) -> bool) -> bool {
        scene.is_some_and(|scene| scene.tracks.iter().any(|track| uses_track(track) && self.has_visible_motion(scene, track)))
    }

    pub(crate) fn validate_generated_motion(&self, static_only: bool) -> Result<(), String> {
        let states = self.states.as_ref();
        if static_only {
            if states.is_some_and(|states| states.scenes().into_iter().filter_map(|(_, _, scene)| scene)
                .any(|scene| !scene.tracks.is_empty()))
                || self.legacy_appearance.as_ref().is_some_and(|appearance| appearance.motion != BallStandbyMotion::None) {
                return Err("生成方案的静态偏好不使用动画轨道。请删除 tracks 并保留各状态的图标、读数与静态图层。".into());
            }
            return Ok(());
        }
        let idle = states.and_then(|states| states.idle.as_ref());
        for (name, scene) in [
            ("idle", idle),
            ("empty", states.and_then(|states| states.empty.as_ref()).or(idle)),
            ("upcoming", states.and_then(|states| states.upcoming.as_ref()).or(idle)),
        ] {
            if !self.has_scene_motion(scene, looping_track) {
                return Err(format!("生成方案的 {name} 需要关键帧实际变化的可见循环轨道。请用有填色的光点平移或不对称的外圈扫过，避免透明图层、正圆原地自转及细线轻微变暗。"));
            }
        }
        if !self.has_scene_motion(states.and_then(|states| states.deadline.as_ref()), |_| true) {
            return Err("生成方案的 deadline 需要至少一条可见的临近截止动效轨道。".into());
        }
        if !self.has_scene_motion(states.and_then(|states| states.due.as_ref()), single_arrival_track) {
            return Err("生成方案的 due 需要至少一条 6 秒内完成、关键帧实际变化的单次到期动效轨道。".into());
        }
        if !states.and_then(|states| states.overdue.as_ref()).is_some_and(has_overdue_feedback) {
            return Err("生成方案的 overdue 需要声明逾期时的状态读数、图标或强调图层。".into());
        }
        Ok(())
    }

    fn has_visible_motion(&self, scene: &Scene, track: &Track) -> bool {
        let Some(layer) = self.layers.iter().find(|layer| layer.id == track.layer_id) else { return false; };
        let alpha = scene.tracks.iter()
            .find(|other| other.layer_id == track.layer_id && other.property == AnimatedProperty::Opacity)
            .and_then(Track::number_range).map_or(layer.opacity.unwrap_or(1.0), |(_, high)| high);
        if alpha < 0.18 { return false; }

        let (left, top, right, bottom) = layer.geometry.bounds();
        let span = (right - left).max(bottom - top);
        if span + layer.stroke.as_ref().map_or(0.0, |stroke| stroke.width) < 3.0 { return false; }
        if track.property == AnimatedProperty::Color {
            let colors: Vec<_> = track.keyframes.iter().filter_map(|frame| match &frame.value {
                KeyframeValue::Color(color) => Some(rgb(color)), _ => None,
            }).collect();
            return colors.iter().enumerate().any(|(i, first)| colors[i + 1..].iter().any(|second|
                (0..3).any(|c| (first[c] - second[c]).abs() * alpha >= 0.14)));
        }
        let Some((lo, hi)) = track.number_range() else { return false; };
        let delta = hi - lo;
        match track.property {
            AnimatedProperty::Opacity => {
                let thin_outline = layer.paint.is_none() && layer.stroke.as_ref().is_some_and(|stroke| stroke.width < 2.0);
                delta >= if thin_outline { 0.48 } else { 0.20 }
            }
            AnimatedProperty::Scale => span * delta >= 3.0,
            AnimatedProperty::TranslateX | AnimatedProperty::TranslateY => delta >= 3.0,
            AnimatedProperty::Rotate => {
                // SVG rotates about this layer's own centre, even when its centre is off the ball axis.
                let round = match layer.geometry {
                    Geometry::Ellipse { rx, ry, .. } => (rx - ry).abs() < 0.75,
                    Geometry::Rect { width, height, radius: Some(radius), .. } =>
                        (width - height).abs() < 1.5 && radius >= width.max(height) / 2.0 - 0.75,
                    _ => false,
                };
                let directional = matches!(&layer.paint, Some(Paint::LinearGradient { stops, .. })
                    if stops.windows(2).any(|pair| {
                        let a = rgb(&pair[0].color);
                        let b = rgb(&pair[1].color);
                        (0..3).any(|c| (a[c] - b[c]).abs() * alpha >= 0.14)
                    }));
                (!round || directional) && span * delta.to_radians() >= 6.0
            }
            AnimatedProperty::Color => false,
        }
    }

    fn known_backdrop_at(&self, scene: Option<&Scene>, x: f64, y: f64) -> Option<[f64; 3]> {
        let visible = scene.and_then(|s| s.layer_ids.as_ref());
        for layer in self
            .layers
            .iter()
            .rev()
            .filter(|layer| visible.is_none_or(|ids| ids.contains(&layer.id)))
        {
            let tracks = scene
                .into_iter()
                .flat_map(|s| &s.tracks)
                .filter(|track| track.layer_id == layer.id);
            if tracks.clone().any(|track| {
                matches!(
                    track.property,
                    AnimatedProperty::Scale
                        | AnimatedProperty::Rotate
                        | AnimatedProperty::TranslateX
                        | AnimatedProperty::TranslateY
                )
            }) {
                return None;
            }
            let (left, top, right, bottom) = layer.geometry.bounds();
            let outset = layer
                .stroke
                .as_ref()
                .map_or(0.0, |stroke| stroke.width / 2.0)
                + layer.glow.as_ref().map_or(0.0, |glow| glow.blur * 3.0);
            if x < left - outset || x > right + outset || y < top - outset || y > bottom + outset {
                continue;
            }
            let animated = tracks.count() > 0;
            if layer.opacity == Some(0.0) && !animated {
                continue;
            }
            // Arbitrary paths, overlays and animated pigments need the live renderer's color correction.
            if animated
                || layer.opacity.unwrap_or(1.0) < 1.0
                || !layer.geometry.contains_inner_point(x, y)
            {
                return None;
            }
            return layer.paint.as_ref().map(|paint| {
                paint.color_at((x - left) / (right - left), (y - top) / (bottom - top))
            });
        }
        None
    }

    fn check_generated_surface(&self) -> Result<(), String> {
        if self.base.as_ref().and_then(|base| base.show_surface) != Some(false) {
            return Ok(());
        }
        let empty = States::default();
        let states = self.states.as_ref().unwrap_or(&empty);
        let subjects: Vec<_> = self.layers.iter().filter(|layer|
            layer.paint.is_some() && layer.geometry.has_main_surface_span(1.0)).collect();
        if subjects.is_empty() {
            return Err("自绘球面的主体太小或没有填色。请在 layers 中保留一个横纵覆盖各至少 70% 的填色主体。".into());
        }
        for (state, label, scene) in states.scenes() {
            let scene = scene.or_else(|| matches!(state, "empty" | "upcoming" | "due" | "overdue")
                .then_some(states.idle.as_ref()).flatten());
            let visible = scene.and_then(|scene| scene.layer_ids.as_ref());
            let mut issue = format!("states.{state}.layerIds 应包含填色主体，或省略此字段以显示全部图层。");
            let has_surface = subjects.iter().filter(|layer| visible.is_none_or(|ids| ids.contains(&layer.id))).any(|layer| {
                if layer.opacity.unwrap_or(1.0) < 0.25 {
                    issue = "主体层的 opacity 至少为 0.25。".into();
                    return false;
                }
                for (index, track) in scene.into_iter().flat_map(|s| &s.tracks).enumerate()
                    .filter(|(_, track)| track.layer_id == layer.id)
                {
                    if let Err(reason) = track.check_surface_motion(layer, state == "pressed") {
                        issue = format!("states.{state}.tracks[{index}]：{reason}");
                        return false;
                    }
                }
                true
            });
            if !has_surface {
                return Err(format!("自绘球面在{label}时不可见或不稳定。{issue}"));
            }
        }
        Ok(())
    }

    pub(crate) fn validate(&self) -> Result<(), String> {
        if self.format != FORMAT || !matches!(self.version, 1 | 2) {
            return Err("不支持此球面方案格式或版本。".into());
        }
        if self.name.trim() != self.name
            || !(1..=32).contains(&self.name.chars().count())
            || self.name.chars().any(char::is_control)
        {
            return Err("球面方案名称须为 1 至 32 个字符。".into());
        }
        if self.base.as_ref().is_some_and(|base| {
            base.size
                .is_some_and(|size| !FLOATING_ISLAND_SIZE_RANGE.contains(&size))
                || base
                    .opacity
                    .is_some_and(|opacity| !(60..=100).contains(&opacity))
        }) {
            return Err("球面尺寸应为 48 至 96，不透明度应为 60 至 100。".into());
        }
        if self
            .layout
            .as_ref()
            .is_some_and(|layout| !layout.is_valid())
            || self
                .legacy_appearance
                .as_ref()
                .is_some_and(|legacy| !legacy.is_valid())
        {
            return Err("球面方案的读数布局或兼容装饰参数无效。".into());
        }
        let mut layer_ids = HashSet::new();
        if self.layers.len() > LAYER_LIMIT {
            return Err("球面图层无效或重复。每套最多 16 层，图层颜色仅支持 #RRGGBB。".into());
        }
        for (index, layer) in self.layers.iter().enumerate() {
            layer.validate(self.version).map_err(|reason| format!("球面图层 layers[{index}].{reason}"))?;
            if !layer_ids.insert(&layer.id) {
                return Err(format!("球面图层 layers[{index}].id 重复，每个图层须使用唯一 id。"));
            }
        }
        if let Some(states) = &self.states {
            for (name, _, scene) in states.scenes() {
                if let Some(scene) = scene {
                    scene.validate(&self.layers)
                        .map_err(|reason| format!("球面状态 {name} 无效。{reason}"))?;
                }
            }
        }
        if let Some(mix) = &self.motion_mix {
            if mix.effects.iter().any(|entry| entry.design.version > self.version) {
                return Err("混搭中包含 v2 动效，请将外层方案版本设为 2。".into());
            }
            mix.validate()?;
        }
        let (limit, error) = self.file_limit();
        if serde_json::to_vec(self).map_err(|_| FORMAT_ERROR)?.len() > limit {
            return Err(error.into());
        }
        Ok(())
    }

    fn file_limit(&self) -> (usize, &'static str) {
        if self.motion_mix.is_some() { (MIX_FILE_LIMIT, MIX_SIZE_ERROR) }
        else if self.version == 2 { (TEXTURE_FILE_LIMIT, TEXTURE_FILE_SIZE_ERROR) }
        else { (FILE_LIMIT, FILE_SIZE_ERROR) }
    }

    pub(super) fn refresh_install_effects(mut self) -> Result<Option<Self>, String> {
        let Some(mix) = &mut self.motion_mix else { return Ok(None) };
        let mut changed = false;
        for entry in &mut mix.effects {
            let (old, current): (&[u8], &[u8]) = match entry.id.as_str() {
                "falling-petals" => (
                    include_bytes!("ball_effects_0_4_22/falling-petals.json"),
                    include_bytes!("../../src/ball-effects/falling-petals.json"),
                ),
                "cinnabar-orbit" => (
                    include_bytes!("ball_effects_0_4_22/cinnabar-orbit.json"),
                    include_bytes!("../../src/ball-effects/cinnabar-orbit.json"),
                ),
                _ => continue,
            };
            // 导入的方案可与内置动效同名。仅替换仍与发布时完整内容相符的快照。
            if entry.design == parse(old)? {
                let next = parse(current)?;
                if entry.design != next {
                    self.version = self.version.max(next.version);
                    entry.design = next;
                    changed = true;
                }
            }
        }
        if !changed { return Ok(None) }
        self.validate()?;
        Ok(Some(self))
    }

    pub(super) fn with_install_orbit(mut self) -> Result<Self, String> {
        let id = "cinnabar-orbit".to_owned();
        let effect = parse(include_bytes!("../../src/ball-effects/cinnabar-orbit.json"))?;
        let next = MotionMix {
            effects: vec![EmbeddedEffect { id: id.clone(), design: effect }],
            default_effect: Some(id),
            states: BTreeMap::new(),
            tuning: BTreeMap::new(),
        };
        if self.motion_mix.as_ref().is_some_and(|existing| existing != &next) {
            return Err("当前球面已经使用其他混搭，请在设置中选择动效。".into());
        }
        self.motion_mix = Some(next);
        self.validate()?;
        Ok(self)
    }
}

fn looping_track(track: &Track) -> bool { track.repeat == Some(true) }

fn single_arrival_track(track: &Track) -> bool { !looping_track(track) && track.duration_ms <= 6_000 }

fn has_overdue_feedback(scene: &Scene) -> bool {
    scene.content.is_some() || scene.icon.is_some() || scene.layer_ids.is_some() || !scene.tracks.is_empty()
}

fn decode(bytes: &[u8]) -> Result<BallDesign, String> {
    if bytes.len() > MIX_FILE_LIMIT {
        return Err(MIX_SIZE_ERROR.into());
    }
    let value: BallDesign = serde_json::from_slice(bytes).map_err(|error| format!("{FORMAT_ERROR} {error}"))?;
    let (limit, error) = value.file_limit();
    if bytes.len() > limit {
        return Err(error.into());
    }
    Ok(value)
}

pub(crate) fn parse(bytes: &[u8]) -> Result<BallDesign, String> {
    let design = decode(bytes)?;
    design.validate()?;
    Ok(design)
}

pub(crate) fn parse_generated(bytes: &[u8]) -> Result<BallDesign, String> {
    if bytes.len() > FILE_LIMIT { return Err(FILE_SIZE_ERROR.into()); }
    let mut design = decode(bytes)?;
    if design.version != 1 {
        return Err("生成方案的版本请使用 1，PNG 贴图可通过文件导入。".into());
    }
    if design.motion_mix.is_some() {
        return Err("生成方案的图层与状态请直接写入 layers、states；混搭在设置中组合。".into());
    }
    if let Some(states) = &mut design.states {
        for scene in [
            &mut states.idle,
            &mut states.empty,
            &mut states.upcoming,
            &mut states.hover,
            &mut states.pressed,
            &mut states.focus,
            &mut states.deadline,
            &mut states.due,
            &mut states.overdue,
        ]
        .into_iter()
        .flatten()
        {
            for track in &mut scene.tracks {
                track.normalize_generated_keyframes();
            }
        }
    }
    design.validate()?;
    design.prepare_generated()
}

pub(crate) fn validate_library(settings: &crate::storage::Settings) -> Result<(), String> {
    let mut ids = HashSet::new();
    let mut names = HashSet::new();
    if settings.ball_designs.len() > LIBRARY_LIMIT {
        return Err("最多可保存 24 套自定义球面方案。".into());
    }
    for preset in &settings.ball_designs {
        preset.design.validate()?;
        if !id_is_valid(&preset.id)
            || !ids.insert(&preset.id)
            || !names.insert(preset.design.name.to_lowercase())
        {
            return Err("球面方案标识无效，或与其他方案同名。".into());
        }
    }
    if let Some(active) = &settings.active_ball_design {
        active.design.validate()?;
        if active.id.as_ref().is_some_and(|id| !ids.contains(id)) {
            return Err("当前球面方案的来源已经不存在。".into());
        }
    }
    Ok(())
}

pub(crate) fn save_to_library(
    settings: &mut crate::storage::Settings,
    id: String,
    design: BallDesign,
) -> Result<bool, String> {
    if !id_is_valid(&id) {
        return Err("球面方案标识无效。".into());
    }
    if let Some(preset) = settings
        .ball_designs
        .iter_mut()
        .find(|preset| preset.id == id)
    {
        if preset.design == design {
            return Ok(false);
        }
        preset.design = design;
    } else {
        settings.ball_designs.push(BallDesignPreset { id, design });
    }
    Ok(true)
}

pub(crate) fn rename_in_library(
    settings: &mut crate::storage::Settings,
    id: &str,
    name: String,
) -> Result<bool, String> {
    let preset = settings.ball_designs.iter_mut().find(|preset| preset.id == id)
        .ok_or("这套球面方案已不存在。")?;
    if preset.design.name == name {
        return Ok(false);
    }
    preset.design.name = name.clone();
    if let Some(active) = &mut settings.active_ball_design {
        if active.id.as_deref() == Some(id) {
            active.design.name = name;
        }
    }
    Ok(true)
}

fn preserve_ball_opacity(settings: &mut crate::storage::Settings, next: SurfaceMaterial) {
    let current = settings
        .floating_island_surface
        .unwrap_or(settings.island_surface);
    if current == next || settings.surface_opacities.ball.is_some() {
        return;
    }
    let legacy = settings.island_compact_opacity;
    // 旧版球面用材质乘算不透明度。切换前存入当前有效值，以后两者独立。
    let opacity = match current {
        SurfaceMaterial::Paper => legacy,
        SurfaceMaterial::Frosted => 84 - (100 - legacy + 2) / 5,
        SurfaceMaterial::Clear => 76 - (100 - legacy + 2) / 5,
        SurfaceMaterial::Acrylic => 90 - (100 - legacy + 2) / 5,
        SurfaceMaterial::Gradient => 86 - (100 - legacy + 2) / 5,
    };
    settings.surface_opacities.ball = Some(opacity);
}

pub(crate) fn apply_to_settings(
    settings: &mut crate::storage::Settings,
    id: Option<String>,
    design: Option<BallDesign>,
) -> Result<bool, String> {
    let design = match (&id, design) {
        (Some(id), None) => settings
            .ball_designs
            .iter()
            .find(|preset| &preset.id == id)
            .map(|preset| preset.design.clone())
            .ok_or("这套球面方案已不存在。")?,
        (None, Some(design)) => design,
        (None, None) => return Ok(settings.active_ball_design.take().is_some()),
        (Some(_), Some(_)) => return Err("请只选择库中的方案或提交一个预览草稿。".into()),
    };
    design.validate()?;
    if let Some(base) = &design.base {
        if let Some(material) = base.material {
            if base.opacity.is_none() {
                preserve_ball_opacity(settings, material);
            }
            settings.floating_island_surface = Some(material);
        }
        if let Some(opacity) = base.opacity {
            settings.surface_opacities.ball = Some(opacity);
        }
        if let Some(size) = base.size {
            settings.floating_island_size = size;
        }
        if let Some(shape) = base.shape {
            settings.floating_island_shape = shape;
        }
        if let Some(style) = base.style {
            settings.floating_island_style = style;
        }
        if let Some(display) = base.display {
            settings.floating_island_display = Some(display);
        }
        if let Some(empty_mode) = base.empty_mode {
            settings.floating_ball_empty_mode = empty_mode;
        }
        if let Some(auto_shape) = base.auto_shape {
            settings.floating_island_auto_shape = auto_shape;
        }
    }
    settings.active_ball_design = Some(ActiveBallDesign { id, design });
    Ok(true)
}

pub(crate) fn apply_motion_only(
    settings: &mut crate::storage::Settings,
    id: Option<String>,
    design: Option<BallDesign>,
) -> Result<bool, String> {
    let mut design = design.filter(|_| id.is_none()).ok_or("只用动效时请提交当前球面的完整方案。")?;
    design.validate()?;
    let mix = design.motion_mix.take();
    let builtin = BallDesign::builtin(settings.floating_ball_appearance.clone());
    let mut baseline = settings.active_ball_design.as_ref().map_or_else(|| builtin.clone(), |active| active.design.clone());
    baseline.motion_mix = None;
    // v1 底面混入 v2 动效时，只提升外层版本；仍须核对其余每个底面字段。
    baseline.version = design.version;
    if baseline != design {
        return Err("当前球面已经更换，请重新预览动效。".into());
    }
    design.motion_mix = mix;
    let source_id = |design: &BallDesign| settings.ball_designs.iter().find(|preset| &preset.design == design).map(|preset| preset.id.clone());
    let mut linked = source_id(&design);
    if linked.is_none() && design.version == 2 && design.motion_mix.is_none() {
        // 移除最后一个 v2 动效后，可以重新关联与底面完全相同的旧版方案。
        design.version = 1;
        linked = source_id(&design);
        if linked.is_none() && design != builtin { design.version = 2; }
    }
    let next = (linked.is_some() || design != builtin).then_some(ActiveBallDesign { id: linked, design });
    if settings.active_ball_design == next { return Ok(false); }
    settings.active_ball_design = next;
    Ok(true)
}

pub(crate) fn delete_from_library(
    settings: &mut crate::storage::Settings,
    id: &str,
) -> Result<bool, String> {
    let Some(index) = settings
        .ball_designs
        .iter()
        .position(|preset| preset.id == id)
    else {
        return Err("这套球面方案已不存在。".into());
    };
    settings.ball_designs.remove(index);
    if let Some(active) = &mut settings.active_ball_design {
        if active.id.as_deref() == Some(id) {
            active.id = None;
        }
    }
    Ok(true)
}

pub(crate) fn owner(window: &WebviewWindow) -> Result<windows_sys::Win32::Foundation::HWND, String> {
    if window.label() != "workbench" {
        return Err("请从纸笺中心设置管理球面方案。".into());
    }
    Ok(window.hwnd().map_err(|_| "球面方案窗口暂不可用。")?.0)
}

#[tauri::command]
pub(crate) fn validate_ball_design(
    window: WebviewWindow,
    json: String,
) -> Result<BallDesign, String> {
    if window.label() != "workbench" {
        return Err("请从纸笺中心设置管理球面方案。".into());
    }
    builtin_revisions::parse_import(json.as_bytes())
}

#[tauri::command]
pub(crate) async fn import_ball_design(
    window: WebviewWindow,
) -> Result<Option<BallDesign>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(path) = crate::native_io::choose_ball_design(owner(&window)?, None)? else {
            return Ok(None);
        };
        let file = File::open(path).map_err(|_| "无法打开所选球面方案。")?;
        if !file.metadata().map_err(|_| "无法检查球面方案。")?.is_file() {
            return Err("请选择球面方案文件。".into());
        }
        let mut bytes = Vec::new();
        file.take((MIX_FILE_LIMIT + 1) as u64)
            .read_to_end(&mut bytes)
            .map_err(|_| "无法读取所选球面方案。")?;
        builtin_revisions::parse_import(&bytes).map(Some)
    })
    .await
    .map_err(|_| "无法读取球面方案。".to_owned())?
}

#[tauri::command]
pub(crate) async fn export_ball_design(
    window: WebviewWindow,
    design: BallDesign,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let owner = owner(&window)?;
        design.validate()?;
        let formatted = serde_json::to_vec_pretty(&design).map_err(|_| FORMAT_ERROR)?;
        let bytes = if formatted.len() <= design.file_limit().0 {
            formatted
        } else {
            serde_json::to_vec(&design).map_err(|_| FORMAT_ERROR)?
        };
        let Some(path) = crate::native_io::choose_ball_design(owner, Some("悬笺球方案.json"))?
        else {
            return Ok(None);
        };
        let directory = path.parent().ok_or("无法确定方案文件目录。")?;
        let mut file = tempfile::NamedTempFile::new_in(directory)
            .map_err(|_| "无法新建方案文件。请检查文件目录。")?;
        file.write_all(&bytes)
            .and_then(|_| file.as_file().sync_all())
            .map_err(|_| "未能完整写入方案文件。")?;
        file.persist_noclobber(&path)
            .map_err(|_| "无法保存方案文件。请换一个文件名或目录。")?;
        Ok(Some(path.to_string_lossy().into_owned()))
    })
    .await
    .map_err(|_| "无法导出球面方案。".to_owned())?
}

#[cfg(test)]
mod tests {

    use super::*;
    use serde_json::{json, Value};

    const JADE: &[u8] = include_bytes!("../../docs/ball-design/examples/quiet-jade.json");
    const DUSK: &[u8] = include_bytes!("../../docs/ball-design/examples/dusk-orbit.json");

    #[test]
    fn launch_content_pack_designs_round_trip_and_cover_reminders() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../sales/桌面效率套装.edgenote-pack.json");
        let (items, count) = match std::fs::read_to_string(path) {
            Ok(pack) => (serde_json::from_str::<Value>(&pack).unwrap()["items"].clone(), 6),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => (
                serde_json::from_str(include_str!("../../src/sales-pack/samples.json")).unwrap(), 1),
            Err(error) => panic!("无法读取成品套装: {error}"),
        };
        let designs: Vec<_> = items.as_array().unwrap().iter()
            .filter(|item| item["kind"] == "ball").collect();
        assert_eq!(designs.len(), count);
        for item in designs {
            let name = item["design"]["name"].as_str().unwrap();
            let document = parse(&serde_json::to_vec(&item["design"]).unwrap()).unwrap_or_else(|error| panic!("{name}: {error}"));
            document.validate_generated_motion(false).unwrap_or_else(|error| panic!("{name}: {error}"));
            assert_eq!(parse(&serde_json::to_vec(&document).unwrap()).unwrap(), document);
        }
    }

    #[test]
    fn ball_design_examples_and_converted_legacy_shape_round_trip() {
        for (bytes, name) in [(JADE, "静玉流光"), (DUSK, "暮色环线")] {
            let document = parse(bytes).unwrap();
            assert_eq!(document.name, name);
            assert_eq!(
                parse(&serde_json::to_vec_pretty(&document).unwrap()).unwrap(),
                document
            );
        }
        let legacy = json!({
            "format": FORMAT, "version": 1, "name": "原有样式", "layers": [],
            "base": { "style": "glow" },
            "legacyAppearance": { "motion": "orbit", "ornament": "double-ring", "intensity": 50 },
        });
        let document = parse(&serde_json::to_vec(&legacy).unwrap()).unwrap();
        assert!(document.legacy_appearance.is_some());
    }

    #[test]
    fn ball_design_rejects_unexpected_fields_and_invalid_references() {
        let jade: Value = serde_json::from_slice(JADE).unwrap();
        let reject = |document: &Value| parse(&serde_json::to_vec(document).unwrap()).unwrap_err();
        for (field, value) in [
            ("script", json!("alert(1)")),
            ("url", json!("https://example.invalid/")),
        ] {
            let mut document = jade.clone();
            document["layers"][0][field] = value;
            let error = reject(&document);
            assert!(error.contains(field) && error.contains("line"));
        }
        let mut newer = jade.clone();
        newer["version"] = json!(3);
        assert!(reject(&newer).contains("版本"));
        let mut unknown_layer = jade.clone();
        unknown_layer["states"]["idle"]["tracks"][0]["layerId"] = json!("missing");
        assert!(reject(&unknown_layer).contains("layerId 须引用当前状态可见的已有图层"));
        let mut hidden_layer = jade.clone();
        hidden_layer["states"]["idle"]["layerIds"] = json!(["jade", "spark"]);
        assert!(reject(&hidden_layer).contains("layerId 须引用当前状态可见的已有图层"));
        let mut excess_frames = jade.clone();
        excess_frames["states"]["idle"]["tracks"][0]["keyframes"] = json!((0..13)
            .map(|index| json!({ "offset": index as f64 / 12.0, "value": 0.5 }))
            .collect::<Vec<_>>());
        assert!(reject(&excess_frames).contains("关键帧"));
        let mut bad_gradient = jade;
        bad_gradient["layers"][0]["paint"]["stops"][1]["offset"] = json!(0);
        assert!(reject(&bad_gradient).contains("图层"));
        let mut oversized = JADE.to_vec();
        oversized.resize(FILE_LIMIT + 1, b' ');
        assert_eq!(parse(&oversized).unwrap_err(), FILE_SIZE_ERROR);
        assert_eq!(parse(&vec![b' '; MIX_FILE_LIMIT + 1]).unwrap_err(), MIX_SIZE_ERROR);
    }

    #[test]
    fn builtin_tuning_round_trips_with_inactive_preferences_and_rejects_invalid_values() {
        let reject = |document: &Value| parse(&serde_json::to_vec(document).unwrap()).unwrap_err();
        let mut file = serde_json::to_value(parse(JADE).unwrap().with_install_orbit().unwrap()).unwrap();
        file["motionMix"]["tuning"] = json!({
            "falling-petals":{"count":1,"size":50,"speed":50},
            "celadon-koi":{"count":12,"size":180,"speed":200}
        });
        let parsed = parse(&serde_json::to_vec(&file).unwrap()).unwrap();
        assert_eq!(serde_json::to_value(parsed).unwrap()["motionMix"]["tuning"], file["motionMix"]["tuning"]);
        for (key, value) in [("count",0),("count",13),("size",49),("size",181),("speed",49),("speed",201)] {
            let mut invalid = file.clone();
            invalid["motionMix"]["tuning"]["celadon-koi"][key] = json!(value);
            assert!(reject(&invalid).contains("动效调节"));
        }
        file["motionMix"]["tuning"]["personal-effect"] = json!({"count":2,"size":100,"speed":100});
        assert!(reject(&file).contains("动效调节"));
    }

    #[test]
    fn mixed_design_round_trips_and_checks_embedded_state_references() {
        let original = parse(JADE).unwrap();
        let mixed = original.clone().with_install_orbit().unwrap();
        let bytes = serde_json::to_vec_pretty(&mixed).unwrap();
        assert_eq!(parse(&bytes).unwrap(), mixed);
        let mut large = bytes;
        large.resize(FILE_LIMIT + 1, b' ');
        assert_eq!(parse(&large).unwrap(), mixed);
        let mut document = serde_json::to_value(&mixed).unwrap();
        document["motionMix"]["states"] = json!({"deadline":"cinnabar-orbit"});
        assert!(parse(&serde_json::to_vec(&document).unwrap()).is_ok());
        for (key, value) in [("unknown", "cinnabar-orbit"), ("due", "missing")] {
            let mut invalid = document.clone();
            invalid["motionMix"]["states"] = json!({key: value});
            assert!(parse(&serde_json::to_vec(&invalid).unwrap()).is_err());
        }
        document["motionMix"]["effects"][0]["design"] = serde_json::to_value(&mixed).unwrap();
        assert!(parse(&serde_json::to_vec(&document).unwrap()).unwrap_err().contains("嵌套"));
        assert!(parse_generated(&serde_json::to_vec(&mixed).unwrap()).is_err());
    }

    #[test]
    fn all_shipped_effect_files_are_valid_standalone_plugins() {
        let directory = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/ball-effects");
        let mut names = HashSet::new();
        for entry in std::fs::read_dir(directory).unwrap().flatten() {
            if entry.path().extension().and_then(|ext| ext.to_str()) != Some("json") { continue; }
            let design = parse(&std::fs::read(entry.path()).unwrap())
                .unwrap_or_else(|error| panic!("{}: {error}", entry.path().display()));
            assert!(design.motion_mix.is_none() && names.insert(design.name));
        }
        assert_eq!(names.len(), 37);
    }

    #[test]
    fn ball_design_material_and_opacity_remain_independent() {
        let mut settings = crate::storage::AppData::default().settings;
        settings.island_compact_opacity = 93;
        settings.floating_island_surface = Some(SurfaceMaterial::Frosted);
        let design = parse(br#"{"format":"edgenote.ball-design","version":1,"name":"test","base":{"material":"clear"},"layers":[]}"#).unwrap();
        assert!(apply_to_settings(&mut settings, None, Some(design)).unwrap());
        assert_eq!(
            settings.floating_island_surface,
            Some(SurfaceMaterial::Clear)
        );
        assert_eq!(settings.surface_opacities.ball, Some(83));
    }
}
