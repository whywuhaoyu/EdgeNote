use crate::storage::{
    FloatingBallAppearance, FloatingIslandDisplay, FloatingIslandShape, FloatingIslandStyle,
    SurfaceMaterial, FLOATING_ISLAND_SIZE_RANGE,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs::File,
    io::{Read, Write},
};
use tauri::WebviewWindow;

pub(crate) const FORMAT: &str = "edgenote.ball-design";
pub(crate) const FILE_LIMIT: usize = 64 * 1024;
pub(crate) const LIBRARY_LIMIT: usize = 24;
const LAYER_LIMIT: usize = 16;
const PATH_LIMIT: usize = 64;
const TRACK_LIMIT: usize = 16;
const FORMAT_ERROR: &str = "球面方案格式无效，请检查字段或参考示例。";
const FILE_SIZE_ERROR: &str = "球面方案最大为 64 KiB。";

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

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct States {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    idle: Option<Scene>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    hover: Option<Scene>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pressed: Option<Scene>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    focus: Option<Scene>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    deadline: Option<Scene>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Scene {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    layer_ids: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    tracks: Vec<Track>,
}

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
}

impl Layer {
    fn is_valid(&self) -> bool {
        id_is_valid(&self.id)
            && self.geometry.is_valid()
            && (self.paint.is_some() || self.stroke.is_some())
            && self.paint.as_ref().is_none_or(Paint::is_valid)
            && self
                .stroke
                .as_ref()
                .is_none_or(|s| color_is_valid(&s.color) && between(s.width, 0.1, 8.0))
            && self
                .glow
                .as_ref()
                .is_none_or(|g| color_is_valid(&g.color) && between(g.blur, 0.0, 10.0))
            && self.opacity.is_none_or(|value| between(value, 0.0, 1.0))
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
    fn is_valid(&self, layers: &[Layer]) -> bool {
        let Some(layer) = layers.iter().find(|layer| layer.id == self.layer_id) else {
            return false;
        };
        (300..=20_000).contains(&self.duration_ms)
            && (2..=12).contains(&self.keyframes.len())
            && (self.property != AnimatedProperty::Color
                || matches!(layer.paint, Some(Paint::Solid { .. })))
            && self
                .keyframes
                .first()
                .is_some_and(|frame| frame.offset == 0.0)
            && self
                .keyframes
                .last()
                .is_some_and(|frame| frame.offset == 1.0)
            && self
                .keyframes
                .windows(2)
                .all(|pair| pair[0].offset < pair[1].offset)
            && self
                .keyframes
                .iter()
                .all(|frame| self.property.value_is_valid(&frame.value))
    }
}

impl Scene {
    fn is_valid(&self, layers: &[Layer]) -> bool {
        let layer_ids: HashSet<&str> = layers.iter().map(|layer| layer.id.as_str()).collect();
        let mut seen_layers = HashSet::new();
        let mut seen_tracks = HashSet::new();
        self.layer_ids.as_ref().is_none_or(|ids| {
            ids.len() <= LAYER_LIMIT
                && ids
                    .iter()
                    .all(|id| layer_ids.contains(id.as_str()) && seen_layers.insert(id))
        }) && self.tracks.len() <= TRACK_LIMIT
            && self.tracks.iter().all(|track| {
                self.layer_ids
                    .as_ref()
                    .is_none_or(|ids| ids.contains(&track.layer_id))
                    && seen_tracks.insert((track.layer_id.as_str(), track.property))
                    && track.is_valid(layers)
            })
    }
}

impl BallDesign {
    pub(crate) fn validate(&self) -> Result<(), String> {
        if self.format != FORMAT || self.version != 1 {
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
        if self.layers.len() > LAYER_LIMIT
            || self
                .layers
                .iter()
                .any(|layer| !layer.is_valid() || !layer_ids.insert(&layer.id))
        {
            return Err("球面图层无效或重复。每套最多 16 层，图层颜色仅支持 #RRGGBB。".into());
        }
        if let Some(states) = &self.states {
            if [
                &states.idle,
                &states.hover,
                &states.pressed,
                &states.focus,
                &states.deadline,
            ]
            .into_iter()
            .flatten()
            .any(|state| !state.is_valid(&self.layers))
            {
                return Err("球面状态引用或动画参数无效。每轨限 2 至 12 个有序关键帧。".into());
            }
        }
        if serde_json::to_vec(self).map_err(|_| FORMAT_ERROR)?.len() > FILE_LIMIT {
            return Err(FILE_SIZE_ERROR.into());
        }
        Ok(())
    }
}

pub(crate) fn parse(bytes: &[u8]) -> Result<BallDesign, String> {
    if bytes.len() > FILE_LIMIT {
        return Err(FILE_SIZE_ERROR.into());
    }
    let design: BallDesign =
        serde_json::from_slice(bytes).map_err(|error| format!("{FORMAT_ERROR} {error}"))?;
    design.validate()?;
    Ok(design)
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
        if let Some(auto_shape) = base.auto_shape {
            settings.floating_island_auto_shape = auto_shape;
        }
    }
    settings.active_ball_design = Some(ActiveBallDesign { id, design });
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

fn owner(window: &WebviewWindow) -> Result<windows_sys::Win32::Foundation::HWND, String> {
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
    parse(json.as_bytes())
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
        file.take((FILE_LIMIT + 1) as u64)
            .read_to_end(&mut bytes)
            .map_err(|_| "无法读取所选球面方案。")?;
        parse(&bytes).map(Some)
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
        let bytes = if formatted.len() <= FILE_LIMIT {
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
        newer["version"] = json!(2);
        assert!(reject(&newer).contains("版本"));
        let mut unknown_layer = jade.clone();
        unknown_layer["states"]["idle"]["tracks"][0]["layerId"] = json!("missing");
        assert!(reject(&unknown_layer).contains("状态引用"));
        let mut hidden_layer = jade.clone();
        hidden_layer["states"]["idle"]["layerIds"] = json!(["jade", "spark"]);
        assert!(reject(&hidden_layer).contains("状态引用"));
        let mut excess_frames = jade.clone();
        excess_frames["states"]["idle"]["tracks"][0]["keyframes"] = json!((0..13)
            .map(|index| json!({ "offset": index as f64 / 12.0, "value": 0.5 }))
            .collect::<Vec<_>>());
        assert!(reject(&excess_frames).contains("关键帧"));
        let mut bad_gradient = jade;
        bad_gradient["layers"][0]["paint"]["stops"][1]["offset"] = json!(0);
        assert!(reject(&bad_gradient).contains("图层"));
        assert_eq!(
            parse(&vec![b' '; FILE_LIMIT + 1]).unwrap_err(),
            FILE_SIZE_ERROR
        );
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
