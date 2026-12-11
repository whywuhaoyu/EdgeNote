use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::io;
use std::path::{Component, Path, Prefix};
#[cfg(test)]
use std::path::PathBuf;
use std::sync::Arc;
#[cfg(test)]
use std::time::{SystemTime, UNIX_EPOCH};

pub const DEFAULT_ISLAND_WIDTH: u16 = 576;
pub const DEFAULT_ISLAND_SIDE_LENGTH: u16 = 112;
pub const DEFAULT_ISLAND_PANEL_HEIGHT: u16 = 510;
pub const DEFAULT_FLOATING_ISLAND_SIZE: u16 = 56;
pub const FLOATING_ISLAND_SIZE_RANGE: std::ops::RangeInclusive<u16> = 48..=96;
const DEFAULT_ISLAND_OPACITY: u8 = 100;
const DEFAULT_CATEGORY_NAME_LIMIT: u16 = 16;
const ISLAND_WIDTH_RANGE: std::ops::RangeInclusive<u16> = 320..=1000;
const ISLAND_SIDE_LENGTH_RANGE: std::ops::RangeInclusive<u16> = 88..=360;
pub const ISLAND_PANEL_HEIGHT_RANGE: std::ops::RangeInclusive<u16> = 320..=900;
pub const ISLAND_PANEL_WIDTH_RANGE: std::ops::RangeInclusive<u16> = 360..=960;

pub fn default_panel_width(dock: &str) -> u16 {
    if matches!(dock, "left" | "right") { 360 } else { 576 }
}
const ISLAND_OPACITY_RANGE: std::ops::RangeInclusive<u8> = 80..=100;
const DEFAULT_NOTE_CATEGORY_ID: &str = "default-note";
const DEFAULT_TASK_CATEGORY_ID: &str = "default-task";
const TEMPLATE_NAME_LIMIT: usize = 32;
const TEMPLATE_TEXT_LIMIT: usize = 10_000;
const SAVED_VIEW_NAME_LIMIT: usize = 32;
const BACKGROUND_IMAGE_LIMIT: usize = 256 * 1024;
const BACKGROUND_IMAGE_DIMENSION: u16 = 1920;
const BACKGROUND_IMAGE_PREFIX: &str = "data:image/jpeg;base64,";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BodyFormat {
    Markdown,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: String,
    pub kind: String,
    pub text: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub text_styles: Vec<TextStyleSpan>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub body_format: Option<BodyFormat>,
    pub done: bool,
    pub archived: bool,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default)]
    pub category_id: Option<String>,
    #[serde(default)]
    pub schedule: Option<Schedule>,
    #[serde(default)]
    pub completed_dates: Vec<String>,
    #[serde(default)]
    pub revision: u64,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub overrides: BTreeMap<String, OccurrenceOverride>,
    #[serde(default)]
    pub series_from: Option<String>,
    #[serde(default)]
    pub occurrence_revisions: BTreeMap<String, u64>,
    #[serde(default)]
    pub previous_schedules: Vec<SchedulePeriod>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub checklist: Vec<ChecklistItem>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub references: Vec<CaptureReference>,
    #[serde(default)]
    pub trashed: bool,
    #[serde(default)]
    pub priority: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub priority_level: Option<PriorityLevel>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PriorityLevel {
    Normal,
    Important,
    Urgent,
}

pub fn is_valid_hex_color(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 7
        && bytes[0] == b'#'
        && bytes[1..].iter().all(|b| b.is_ascii_hexdigit())
}

pub fn is_valid_text_color(value: &str) -> bool {
    matches!(
        value,
        "red"
            | "coral"
            | "orange"
            | "amber"
            | "green"
            | "teal"
            | "cyan"
            | "blue"
            | "indigo"
            | "violet"
            | "pink"
            | "slate"
    ) || is_valid_hex_color(value)
}

pub fn is_valid_text_background(value: &str) -> bool {
    matches!(
        value,
        "yellow" | "orange" | "pink" | "green" | "blue" | "purple" | "gray"
    ) || is_valid_hex_color(value)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextStyleSpan {
    pub start: usize,
    pub end: usize,
    #[serde(default, skip_serializing_if = "is_false")]
    pub bold: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub italic: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub background: Option<String>,
}

fn is_false(value: &bool) -> bool {
    !value
}

pub fn validate_single_draft(data: &AppData, draft: &Draft) -> Result<(), String> {
    validate_references(&draft.references)?;
    validate_text_styles(&draft.text, &draft.text_styles)?;
    if !matches!(draft.kind.as_str(), "task" | "note") || draft.text.chars().count() > 20_000 {
        return Err("草稿类型或长度无效。".into());
    }
    if let Some(cat_id) = &draft.category_id {
        if !data.categories.iter().any(|c| &c.id == cat_id) {
            return Err("草稿分类不存在。".into());
        }
    }
    if let Some(schedule) = &draft.schedule {
        validate_schedule(schedule)?;
    }
    if let Some(date) = &draft.occurrence_date {
        parse_date(date)?;
    }
    if let Some(id) = &draft.editing_id {
        if !data.items.iter().any(|item| &item.id == id) {
            return Err("编辑草稿引用的纸笺不存在。".into());
        }
    }
    Ok(())
}

pub fn validate_text_styles(text: &str, spans: &[TextStyleSpan]) -> Result<(), String> {
    if spans.is_empty() {
        return Ok(());
    }
    // 编辑器选区使用 UTF-16，下标不可落在代理对中间。
    let mut boundaries = vec![true];
    for value in text.chars() {
        if value.len_utf16() == 2 {
            boundaries.push(false);
        }
        boundaries.push(true);
    }
    let mut previous_end = 0;
    for span in spans {
        if span.start < previous_end
            || span.start >= span.end
            || span.end >= boundaries.len()
            || !boundaries[span.start]
            || !boundaries[span.end]
            || span.color.as_deref().is_some_and(|c| !is_valid_text_color(c))
            || span.background.as_deref().is_some_and(|bg| !is_valid_text_background(bg))
            || !(span.bold || span.italic || span.color.is_some() || span.background.is_some())
        {
            return Err("正文格式的范围无效。".into());
        }
        previous_end = span.end;
    }
    Ok(())
}

impl From<bool> for PriorityLevel {
    fn from(urgent: bool) -> Self {
        if urgent { Self::Urgent } else { Self::Normal }
    }
}

impl Item {
    pub fn priority_level(&self) -> PriorityLevel {
        self.priority_level.unwrap_or_else(|| self.priority.into())
    }

    pub fn set_priority_level(&mut self, level: PriorityLevel) {
        // 沿用原布尔值表达普通与紧急，只用新增字段保存重要级。
        self.priority = level == PriorityLevel::Urgent;
        self.priority_level = (level == PriorityLevel::Important).then_some(level);
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ChecklistItem {
    pub id: String,
    pub text: String,
    pub done: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum CaptureReference {
    Url { target: String },
    File { target: String },
}

impl CaptureReference {
    pub fn target(&self) -> &str {
        match self {
            Self::Url { target } | Self::File { target } => target,
        }
    }
}

pub(crate) fn reference_url(target: &str) -> Result<tauri::Url, String> {
    if target.chars().any(char::is_control) {
        return Err("网页链接含有无效字符。".into());
    }
    let url = tauri::Url::parse(target).map_err(|_| "网页链接格式无效。")?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err("只支持 HTTP 或 HTTPS 网页链接。".into());
    }
    Ok(url)
}

pub(crate) fn reference_path(target: &str) -> Result<&Path, String> {
    let path = Path::new(target);
    let mut components = path.components();
    let normal_prefix = matches!(components.next(), Some(Component::Prefix(prefix))
        if matches!(prefix.kind(), Prefix::Disk(_) | Prefix::UNC(_, _)));
    if !normal_prefix
        || components.next() != Some(Component::RootDir)
        || path.file_name().is_none()
        || target.chars().any(char::is_control)
        || !components.all(|part| match part {
            Component::Normal(name) => !name.to_string_lossy().contains([':', '"', '<', '>', '?', '*', '|']),
            _ => false,
        })
    {
        return Err("文件引用需要有效的绝对文件路径。".into());
    }
    Ok(path)
}

fn validate_references(references: &[CaptureReference]) -> Result<(), String> {
    for reference in references {
        match reference {
            CaptureReference::Url { target } => { reference_url(target)?; }
            CaptureReference::File { target } => { reference_path(target)?; }
        }
    }
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OccurrenceOverride {
    pub date: String,
    pub time: Option<String>,
    pub skipped: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remind: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub original_remind: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SchedulePeriod {
    pub schedule: Schedule,
    pub from: String,
    pub until: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Category {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DefaultCategories {
    pub note: String,
    pub task: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Schedule {
    pub date: String,
    pub time: Option<String>,
    pub repeat: String,
    pub remind: bool,
    #[serde(default = "one", skip_serializing_if = "is_one")]
    pub interval: u32,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub weekdays: Vec<u32>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub shift_holidays: bool,
}

fn one() -> u32 { 1 }
fn is_one(value: &u32) -> bool { *value == 1 }
fn warm_paper() -> String { "warm".into() }

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum IslandTheme {
    #[default]
    Warm,
    Rice,
    Mist,
    Graphite,
    Aurora,
    Ice,
    Amber,
    Berry,
    Blueprint,
    Sandstone,
    RosePaper,
    PineNight,
    SlateNight,
    Custom,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum IslandCategoryPlacement {
    #[default]
    Left,
    Top,
    Right,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum IslandPanelCategoryMode {
    #[default]
    Auto,
    All,
    Selected,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum IslandPanelCategoryDirectory {
    #[default]
    Auto,
    Show,
    Hide,
}

pub(crate) const THEME_COLOR_COUNT: usize = 19;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct IslandPalette {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    paper: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    ink: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    button: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    button_text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    surface: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    muted: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    accent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    border: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    control: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    control_border: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    hover: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    selected: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    focus: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    checked: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    checked_text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    success: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    warning: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    danger: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    spirit_eye: Option<String>,
}

impl IslandPalette {
    fn colors(&self) -> [&Option<String>; THEME_COLOR_COUNT] {
        [
            &self.paper, &self.ink, &self.button, &self.button_text,
            &self.surface, &self.muted, &self.accent, &self.border, &self.control,
            &self.control_border, &self.hover, &self.selected, &self.focus, &self.checked,
            &self.checked_text, &self.success, &self.warning, &self.danger, &self.spirit_eye,
        ]
    }
}

pub(crate) fn valid_theme_color(color: &str) -> bool {
    let bytes = color.as_bytes();
    bytes.len() == 7 && bytes[0] == b'#' && bytes[1..].iter().all(u8::is_ascii_hexdigit)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NamedPalette {
    id: String,
    name: String,
    colors: IslandPalette,
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WindowAppearance {
    island_theme: IslandTheme,
    island_palette: BTreeMap<IslandTheme, IslandPalette>,
}

impl WindowAppearance {
    pub(crate) fn from_settings(settings: &Settings) -> Self {
        let theme = settings.island_theme;
        let named = settings.active_named_palette.as_ref()
            .filter(|_| theme == IslandTheme::Custom)
            .and_then(|id| settings.named_palettes.iter().find(|p| &p.id == id));
        let palette = named.map(|p| &p.colors).or_else(|| settings.island_palette.get(&theme));
        Self {
            island_theme: theme,
            island_palette: palette.map(|p| (theme, p.clone())).into_iter().collect(),
        }
    }

    pub(crate) fn initialization_script(&self) -> Result<String, String> {
        let appearance = serde_json::to_string(self).map_err(|error| error.to_string())?;
        // WebView2 的 document-start 脚本也会进入子框架，只向悬笺自己的顶层页面提供配色。
        let dev_origin = if tauri::is_dev() { " || location.origin==='http://localhost:1420'" } else { "" };
        Ok(format!(
            "if(window===window.top&&(location.origin==='http://tauri.localhost'||location.origin==='https://tauri.localhost'{dev_origin})){{window.__EDGENOTE_WINDOW_APPEARANCE__={appearance};}}"
        ))
    }

    pub(crate) fn paper(&self) -> Result<tauri::window::Color, String> {
        // WebView 创建时还没有前端样式。仅给非透明窗口设置与预设相同的纸面底色。
        let preset = match self.island_theme {
            IslandTheme::Warm | IslandTheme::Custom => "#F8F5EB",
            IslandTheme::Rice => "#F6F5ED",
            IslandTheme::Mist => "#ECF2EF",
            IslandTheme::Graphite => "#242A34",
            IslandTheme::Aurora => "#2D2944",
            IslandTheme::Ice => "#EAF3FC",
            IslandTheme::Amber => "#2C211A",
            IslandTheme::Berry => "#2C1B29",
            IslandTheme::Blueprint => "#162B47",
            IslandTheme::Sandstone => "#F3EBE0",
            IslandTheme::RosePaper => "#FAEEF0",
            IslandTheme::PineNight => "#202D2A",
            IslandTheme::SlateNight => "#292C34",
        };
        self.island_palette.get(&self.island_theme).and_then(|p| p.paper.as_deref())
            .unwrap_or(preset).parse()
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum IslandCompactContent {
    #[default]
    Detail,
    Summary,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum IslandContent {
    #[default]
    Auto,
    Today,
    Tasks,
    Notes,
    Category,
}

fn default_island_width() -> u16 { DEFAULT_ISLAND_WIDTH }
fn default_island_opacity() -> u8 { DEFAULT_ISLAND_OPACITY }
fn default_island_side_length() -> u16 { DEFAULT_ISLAND_SIDE_LENGTH }
fn default_island_panel_height() -> u16 { DEFAULT_ISLAND_PANEL_HEIGHT }
fn default_floating_island_size() -> u16 { DEFAULT_FLOATING_ISLAND_SIZE }
fn default_category_name_limit() -> u16 { DEFAULT_CATEGORY_NAME_LIMIT }
fn default_ui_font_scale() -> u8 { 100 }
fn is_default_ui_font_scale(value: &u8) -> bool { *value == default_ui_font_scale() }

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SurfaceMaterial {
    #[default]
    Paper,
    Frosted,
    Clear,
    Acrylic,
    Gradient,
}

impl SurfaceMaterial {
    fn is_paper(&self) -> bool { *self == Self::Paper }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SurfaceOpacities {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub island: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ball: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quick_panel: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workbench: Option<u8>,
}

impl SurfaceOpacities {
    fn values(&self) -> [Option<u8>; 4] {
        [self.island, self.ball, self.quick_panel, self.workbench]
    }

    fn is_empty(&self) -> bool {
        self.values().into_iter().all(|value| value.is_none())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum IslandMotion {
    System,
    Soft,
    Swift,
    Spring,
    Reveal,
    Cascade,
    Halo,
    Off,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum IslandExpandTrigger {
    #[default]
    Hover,
    Click,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum IslandSpeed {
    Fast,
    #[default]
    Standard,
    Slow,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AppearancePage {
    Theme, Wallpaper, Island, Ball, Spirit, QuickPanel, Workbench, Typography,
}

fn default_true() -> bool { true }
fn default_due_soon_minutes() -> u32 { 15 }
fn default_overdue_interval_minutes() -> u32 { 30 }
fn default_min_gap_minutes() -> u32 { 2 }
fn default_bubble_duration_seconds() -> u32 { 5 }
fn default_quiet_start() -> String { "22:30".into() }
fn default_quiet_end() -> String { "08:00".into() }
fn default_rest_interval_minutes() -> u32 { 60 }
fn default_weather_interval_minutes() -> u32 { 45 }

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SpiritWeatherLocation {
    pub name: String,
    pub latitude: f64,
    pub longitude: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SpiritProactiveConfig {
    #[serde(default = "default_true")]
    pub due_soon: bool,
    #[serde(default = "default_true")]
    pub overdue: bool,
    #[serde(default = "default_true")]
    pub focus: bool,
    #[serde(default = "default_true")]
    pub complete: bool,
    #[serde(default = "default_true")]
    pub greeting: bool,
    #[serde(default = "default_true")]
    pub weather: bool,
    #[serde(default)]
    pub rest: bool,
    #[serde(default)]
    pub hourly_chime: bool,
    #[serde(default = "default_due_soon_minutes")]
    pub due_soon_minutes: u32,
    #[serde(default = "default_overdue_interval_minutes")]
    pub overdue_interval_minutes: u32,
    #[serde(default = "default_min_gap_minutes")]
    pub min_gap_minutes: u32,
    #[serde(default = "default_bubble_duration_seconds")]
    pub bubble_duration_seconds: u32,
    #[serde(default)]
    pub quiet_hours_enabled: bool,
    #[serde(default = "default_quiet_start")]
    pub quiet_start: String,
    #[serde(default = "default_quiet_end")]
    pub quiet_end: String,
    #[serde(default = "default_rest_interval_minutes")]
    pub rest_interval_minutes: u32,
    #[serde(default = "default_weather_interval_minutes")]
    pub weather_interval_minutes: u32,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SpiritStats {
    #[serde(default)]
    pub total_completed: u32,
    #[serde(default)]
    pub total_focus_minutes: u32,
    #[serde(default)]
    pub total_pets: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_active_date: Option<String>,
    /// 已计入成长值的完成事项/重复期键集合（上限 500 条），防止反复取消再勾选刷分。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub credited_completions: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SettingsSection {
    General, Templates, Dock, Appearance, Ai, Runtime, Data,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub appearance_page_order: Vec<AppearancePage>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub settings_section_order: Vec<SettingsSection>,
    pub dock: String,
    pub monitor: Option<String>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub floating_island_cross_monitor: bool,
    pub hide_fullscreen: bool,
    #[serde(default)]
    pub reduced_motion: bool,
    #[serde(default)]
    pub solid_island_fallback: bool,
    #[serde(default = "warm_paper")]
    pub paper_preset: String,
    #[serde(default)]
    pub snap_grid: bool,
    #[serde(default)]
    pub island_theme: IslandTheme,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub island_palette: BTreeMap<IslandTheme, IslandPalette>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub named_palettes: Vec<NamedPalette>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_named_palette: Option<String>,
    #[serde(default)]
    pub island_category_placement: IslandCategoryPlacement,
    #[serde(default)]
    pub island_panel_category_mode: IslandPanelCategoryMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub island_panel_category_limit: Option<u8>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub island_panel_category_ids: Vec<String>,
    #[serde(default)]
    pub island_panel_category_directory: IslandPanelCategoryDirectory,
    #[serde(default)]
    pub island_compact_content: IslandCompactContent,
    #[serde(default)]
    pub island_content: IslandContent,
    #[serde(default = "default_island_width")]
    pub island_width: u16,
    #[serde(default = "default_island_side_length")]
    pub island_side_length: u16,
    #[serde(default = "default_island_panel_height")]
    pub island_panel_height: u16,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub island_panel_width: Option<u16>,
    #[serde(default = "default_island_opacity")]
    pub island_compact_opacity: u8,
    #[serde(default = "default_island_opacity")]
    pub island_panel_opacity: u8,
    #[serde(default, skip_serializing_if = "SurfaceMaterial::is_paper")]
    pub island_surface: SurfaceMaterial,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub floating_island_surface: Option<SurfaceMaterial>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quick_panel_surface: Option<SurfaceMaterial>,
    #[serde(default, skip_serializing_if = "SurfaceMaterial::is_paper")]
    pub workbench_surface: SurfaceMaterial,
    #[serde(default, skip_serializing_if = "SurfaceOpacities::is_empty")]
    pub surface_opacities: SurfaceOpacities,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub background_image: Option<BackgroundImage>,
    #[serde(default = "default_floating_island_size")]
    pub floating_island_size: u16,
    #[serde(default)]
    pub floating_island_style: FloatingIslandStyle,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub floating_ball_appearance: Option<FloatingBallAppearance>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub floating_ball_presets: Vec<FloatingBallPreset>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) ball_designs: Vec<crate::ball_design::BallDesignPreset>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) active_ball_design: Option<crate::ball_design::ActiveBallDesign>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) active_ball_shell: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) ball_shell_plugins: Vec<crate::ball_shell::BallShellPlugin>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(crate) hidden_ball_shells: Vec<String>,
    #[serde(default, skip_serializing_if = "FloatingIslandShape::is_circle")]
    pub floating_island_shape: FloatingIslandShape,
    #[serde(default, skip_serializing_if = "is_false")]
    pub floating_island_auto_shape: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub top_island_auto_hide: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub edge_strip: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub exclude_from_capture: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub floating_ball_spirit: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub spirit_proactive_muted: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spirit_weather_city: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spirit_weather_location: Option<SpiritWeatherLocation>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spirit_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spirit_persona: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spirit_accessory: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spirit_proactive_config: Option<SpiritProactiveConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spirit_stats: Option<SpiritStats>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub focus_duration_minutes: Option<u32>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub island_liquid_edge: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub real_backdrop_blur: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub floating_island_display: Option<FloatingIslandDisplay>,
    #[serde(default, skip_serializing_if = "FloatingBallEmptyMode::is_next")]
    pub floating_ball_empty_mode: FloatingBallEmptyMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chinese_font: Option<ChineseFont>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub english_font: Option<EnglishFont>,
    #[serde(default = "default_ui_font_scale", skip_serializing_if = "is_default_ui_font_scale")]
    pub ui_font_scale: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub island_category_id: Option<String>,
    // 旧数据缺少纸笺岛动效时，继续沿用全局减少动效设置。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub island_motion: Option<IslandMotion>,
    #[serde(default)]
    pub island_expand_trigger: IslandExpandTrigger,
    #[serde(default)]
    pub island_expand_speed: IslandSpeed,
    #[serde(default)]
    pub island_collapse_speed: IslandSpeed,
    #[serde(default = "default_category_name_limit")]
    pub category_name_limit: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BackgroundImage {
    data_url: Arc<str>,
    opacity: u8,
}

impl BackgroundImage {
    fn validate(&self) -> Result<(), String> {
        if self.opacity > 100 {
            return Err("背景图片不透明度应为 0% 至 100%。".into());
        }
        let valid = self.data_url.strip_prefix(BACKGROUND_IMAGE_PREFIX)
            .filter(|payload| payload.len() <= BACKGROUND_IMAGE_LIMIT.div_ceil(3) * 4)
            .and_then(|payload| BASE64.decode(payload).ok())
            .is_some_and(|bytes| bytes.len() <= BACKGROUND_IMAGE_LIMIT && valid_background_jpeg(&bytes));
        if valid {
            Ok(())
        } else {
            Err("背景图片无效。请选择一张图片重新上传。".into())
        }
    }
}

// Inspect the bounded, baseline JPEG exported by the canvas. Never decode its pixels in storage.
fn valid_background_jpeg(bytes: &[u8]) -> bool {
    let Some(mut remaining) = bytes.strip_prefix(&[0xff, 0xd8]).and_then(|bytes| bytes.strip_suffix(&[0xff, 0xd9])) else {
        return false;
    };
    let mut frame_components = None;
    let mut quantization_table = false;
    let mut huffman_table = false;
    while let [0xff, kind, high, low, ..] = remaining {
        let length = usize::from(u16::from_be_bytes([*high, *low]));
        let Some(segment) = remaining.get(4..length + 2) else { return false; };
        remaining = &remaining[length + 2..];
        match *kind {
            0xc0 => {
                let [8, hi, lo, wi, wo, components @ (1 | 3), ..] = segment else { return false; };
                let width = u16::from_be_bytes([*wi, *wo]);
                let height = u16::from_be_bytes([*hi, *lo]);
                if frame_components.is_some() || segment.len() != 6 + usize::from(*components) * 3
                    || !(1..=BACKGROUND_IMAGE_DIMENSION).contains(&width)
                    || !(1..=BACKGROUND_IMAGE_DIMENSION).contains(&height)
                {
                    return false;
                }
                frame_components = Some(*components);
            }
            0xda => {
                let Some(components) = frame_components else { return false; };
                return quantization_table && huffman_table && segment.first() == Some(&components)
                    && segment.len() == 4 + usize::from(components) * 2 && segment.ends_with(&[0, 63, 0])
                    && !remaining.is_empty() && remaining.last() != Some(&0xff)
                    && remaining.windows(2).all(|bytes| bytes[0] != 0xff || matches!(bytes[1], 0 | 0xd0..=0xd7));
            }
            0xc4 => huffman_table |= segment.len() >= 18,
            0xdb => quantization_table |= segment.len() >= 65,
            0xdd | 0xe0..=0xef | 0xfe => {}
            _ => return false,
        }
    }
    false
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FloatingIslandShape {
    #[default]
    Circle,
    Rounded,
    Capsule,
}

impl FloatingIslandShape {
    fn is_circle(&self) -> bool {
        *self == Self::Circle
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FloatingIslandStyle {
    #[default]
    Paper,
    Glow,
    Outline,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum BallStandbyMotion { None, Breathe, Ripple, Orbit, Shimmer }

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum BallOrnament { Plain, DoubleRing, DottedRing, Halo }

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FloatingBallAppearance {
    pub motion: BallStandbyMotion,
    pub ornament: BallOrnament,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub accent: Option<String>,
    pub intensity: u8,
}

impl FloatingBallAppearance {
    pub(crate) fn is_valid(&self) -> bool {
        (20..=80).contains(&self.intensity) && self.accent.as_ref().is_none_or(|color| {
            let bytes = color.as_bytes();
            bytes.len() == 7 && bytes[0] == b'#' && bytes[1..].iter().all(u8::is_ascii_hexdigit)
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FloatingBallPreset {
    pub id: String,
    pub name: String,
    pub style: FloatingIslandStyle,
    pub appearance: FloatingBallAppearance,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FloatingIslandDisplay { Smart, Title, Count }

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FloatingBallEmptyMode {
    #[default]
    Next,
    Idle,
}

impl FloatingBallEmptyMode {
    fn is_next(&self) -> bool { *self == Self::Next }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ChineseFont { NotoSans, Yahei, NotoSerif }

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EnglishFont { Inter, WorkSans, Segoe }

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    pub text: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub text_styles: Vec<TextStyleSpan>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub body_format: Option<BodyFormat>,
    pub kind: String,
    #[serde(default)]
    pub editing_id: Option<String>,
    #[serde(default)]
    pub category_id: Option<String>,
    #[serde(default)]
    pub schedule: Option<Schedule>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub capture_date_cleared: bool,
    #[serde(default)]
    pub base_revision: Option<u64>,
    #[serde(default)]
    pub occurrence_date: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub priority: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub priority_level: Option<PriorityLevel>,
    #[serde(default)]
    pub occurrence_edit: Option<OccurrenceEdit>,
    #[serde(default)]
    pub checklist: Vec<ChecklistItem>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub references: Vec<CaptureReference>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OccurrenceEdit {
    pub scope: String,
    pub date: String,
    pub time: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remind: Option<bool>,
    pub effective_from: String,
    pub base_revision: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateFields {
    pub id: String,
    pub name: String,
    pub favorite: bool,
    pub kind: String,
    pub category_id: Option<String>,
    pub text: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub text_styles: Vec<TextStyleSpan>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub body_format: Option<BodyFormat>,
    pub tags: Vec<String>,
    pub priority_level: PriorityLevel,
    pub checklist: Vec<ChecklistItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EntryTemplate {
    #[serde(flatten)]
    pub fields: TemplateFields,
    pub revision: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedViewFilters {
    pub keyword: String,
    pub category_id: Option<String>,
    pub kind: String,
    pub tags: Vec<String>,
    pub priority: String,
    pub status: String,
    pub deadline: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedViewFields {
    pub id: String,
    pub name: String,
    pub filters: SavedViewFilters,
    pub sort_mode: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SavedView {
    #[serde(flatten)]
    pub fields: SavedViewFields,
    pub revision: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompletionRecord {
    pub entry_id: String,
    // 改期前的期次日期用于识别重复纸笺。当前单次纸笺用 null。
    pub occurrence_date: Option<String>,
    pub completed_on: String,
}

fn default_templates() -> Vec<EntryTemplate> {
    #[derive(Deserialize)]
    struct Preset { id: String, name: String, kind: String, title: String, body: String }
    let presets: Vec<Preset> = serde_json::from_str(include_str!("../../src/template-presets.json"))
        .expect("模板范本应为有效的 JSON");
    presets.into_iter().map(|preset| EntryTemplate {
        revision: 1,
        fields: TemplateFields {
            id: preset.id,
            name: preset.name,
            favorite: false,
            kind: preset.kind,
            category_id: None,
            text: format!("{}\n{}", preset.title, preset.body),
            text_styles: Vec::new(),
            body_format: Some(BodyFormat::Markdown),
            tags: Vec::new(),
            priority_level: PriorityLevel::Normal,
            checklist: Vec::new(),
        },
    })
    .collect()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppData {
    pub version: u32,
    pub items: Vec<Item>,
    // 仅缺字段的旧库补入默认模板，显式空数组表示用户已删除全部模板。
    #[serde(default = "default_templates")]
    pub templates: Vec<EntryTemplate>,
    #[serde(default)]
    pub saved_views: Vec<SavedView>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub completion_tracking_started_on: Option<String>,
    #[serde(default)]
    pub completion_records: Vec<CompletionRecord>,
    pub settings: Settings,
    pub draft: Draft,
    #[serde(default)]
    pub categories: Vec<Category>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_categories: Option<DefaultCategories>,
    #[serde(default)]
    pub drafts: BTreeMap<String, Draft>,
}

impl Default for AppData {
    fn default() -> Self {
        let mut data = Self {
            version: 1,
            items: Vec::new(),
            templates: default_templates(),
            saved_views: Vec::new(),
            completion_tracking_started_on: None,
            completion_records: Vec::new(),
            categories: Vec::new(),
            default_categories: None,
            drafts: BTreeMap::new(),
            settings: Settings {
                appearance_page_order: Vec::new(),
                settings_section_order: Vec::new(),
                dock: "top".into(),
                monitor: None,
                floating_island_cross_monitor: false,
                hide_fullscreen: true,
                reduced_motion: false,
                solid_island_fallback: false,
                paper_preset: warm_paper(),
                snap_grid: false,
                island_theme: IslandTheme::Warm,
                island_palette: BTreeMap::new(),
                named_palettes: Vec::new(),
                active_named_palette: None,
                island_category_placement: IslandCategoryPlacement::Left,
                island_panel_category_mode: IslandPanelCategoryMode::Auto,
                island_panel_category_limit: None,
                island_panel_category_ids: Vec::new(),
                island_panel_category_directory: IslandPanelCategoryDirectory::Auto,
                island_compact_content: IslandCompactContent::Detail,
                island_content: IslandContent::Auto,
                island_width: DEFAULT_ISLAND_WIDTH,
                island_side_length: DEFAULT_ISLAND_SIDE_LENGTH,
                island_panel_height: DEFAULT_ISLAND_PANEL_HEIGHT,
                island_panel_width: None,
                island_compact_opacity: DEFAULT_ISLAND_OPACITY,
                island_panel_opacity: DEFAULT_ISLAND_OPACITY,
                island_surface: SurfaceMaterial::Paper,
                floating_island_surface: None,
                quick_panel_surface: None,
                workbench_surface: SurfaceMaterial::Paper,
                surface_opacities: SurfaceOpacities::default(),
                background_image: None,
                floating_island_size: DEFAULT_FLOATING_ISLAND_SIZE,
                floating_island_style: FloatingIslandStyle::default(),
                floating_ball_appearance: None,
                floating_ball_presets: Vec::new(),
                ball_designs: Vec::new(),
                active_ball_design: None,
                active_ball_shell: None,
                ball_shell_plugins: Vec::new(),
                hidden_ball_shells: Vec::new(),
                floating_island_shape: FloatingIslandShape::Circle,
                floating_island_auto_shape: false,
                top_island_auto_hide: false,
                edge_strip: false,
                exclude_from_capture: false,
                floating_ball_spirit: false,
                spirit_proactive_muted: false,
                spirit_weather_city: None,
                spirit_weather_location: None,
                spirit_name: None,
                spirit_persona: None,
                spirit_accessory: None,
                spirit_proactive_config: None,
                spirit_stats: None,
                focus_duration_minutes: None,
                island_liquid_edge: false,
                real_backdrop_blur: false,
                floating_island_display: None,
                floating_ball_empty_mode: FloatingBallEmptyMode::Next,
                chinese_font: None,
                english_font: None,
                ui_font_scale: default_ui_font_scale(),
                island_category_id: None,
                island_motion: Some(IslandMotion::System),
                island_expand_trigger: IslandExpandTrigger::Hover,
                island_expand_speed: IslandSpeed::Standard,
                island_collapse_speed: IslandSpeed::Standard,
                category_name_limit: DEFAULT_CATEGORY_NAME_LIMIT,
            },
            draft: Draft {
                text: String::new(),
                text_styles: Vec::new(),
                body_format: None,
                kind: "note".into(),
                editing_id: None,
                category_id: None,
                schedule: None,
                capture_date_cleared: false,
                base_revision: None,
                occurrence_date: None,
                tags: Vec::new(),
                priority: false,
                priority_level: None,
                occurrence_edit: None,
                checklist: Vec::new(),
                references: Vec::new(),
            },
        };
        data.ensure_default_categories();
        data
    }
}

impl AppData {
    pub(crate) fn start_completion_tracking(&mut self, date: chrono::NaiveDate) {
        self.completion_tracking_started_on
            .get_or_insert_with(|| date.format("%Y-%m-%d").to_string());
    }

    pub(crate) fn ensure_default_categories(&mut self) {
        if self.default_categories.is_some() {
            return;
        }
        let note = find_or_add_default(&mut self.categories, "便签", DEFAULT_NOTE_CATEGORY_ID);
        let task = find_or_add_default(&mut self.categories, "待办", DEFAULT_TASK_CATEGORY_ID);
        self.categories.sort_by_key(|category| {
            if category.id == note { 0 } else if category.id == task { 1 } else { 2 }
        });
        let default_for_kind = |kind: &str| if kind == "task" { task.clone() } else { note.clone() };
        for item in &mut self.items {
            item.category_id.get_or_insert_with(|| default_for_kind(&item.kind));
        }
        for draft in std::iter::once(&mut self.draft).chain(self.drafts.values_mut()) {
            if draft.category_id.is_some() {
                continue;
            }
            if let Some(entry) = self.items.iter().find(|item| Some(item.id.as_str()) == draft.editing_id.as_deref()) {
                draft.category_id = entry.category_id.clone();
            } else if !draft.text.is_empty() || draft.schedule.is_some()
                || !draft.tags.is_empty() || !draft.checklist.is_empty() || !draft.references.is_empty()
            {
                draft.category_id = Some(default_for_kind(&draft.kind));
            }
        }
        self.default_categories = Some(DefaultCategories { note, task });
    }
}

fn find_or_add_default(categories: &mut Vec<Category>, name: &str, preferred_id: &str) -> String {
    if let Some(category) = categories.iter().find(|category| category.name.trim() == name) {
        return category.id.clone();
    }
    let mut id = preferred_id.to_owned();
    let mut suffix = 2;
    while categories.iter().any(|category| category.id == id) {
        id = format!("{preferred_id}-{suffix}");
        suffix += 1;
    }
    categories.push(Category { id: id.clone(), name: name.into() });
    id
}

pub(crate) fn read_legacy(directory: &Path) -> Result<AppData, String> {
    let bytes = match fs::read(directory.join("edgenote.json")) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            match fs::metadata(directory.join("edgenote.json.bak")) {
                Ok(_) => return Err("主数据文件缺失，但备份仍存在。已停止迁移。".into()),
                Err(error) if error.kind() == io::ErrorKind::NotFound => {
                    return Ok(AppData::default())
                }
                Err(error) => return Err(format!("无法检查旧数据备份：{error}")),
            }
        }
        Err(error) => return Err(format!("旧数据文件无法读取：{error}")),
    };
    let data: AppData =
        serde_json::from_slice(&bytes).map_err(|e| format!("旧数据格式异常，原文件已保留：{e}"))?;
    validate(&data)?;
    Ok(data)
}

pub(crate) fn validate(data: &AppData) -> Result<(), String> {
    let order = &data.settings.appearance_page_order;
    if order.len() > 8 || order.iter().collect::<std::collections::BTreeSet<_>>().len() != order.len() {
        return Err("外观页面顺序无效。".into());
    }
    let order = &data.settings.settings_section_order;
    if order.len() > 7 || order.iter().collect::<std::collections::BTreeSet<_>>().len() != order.len() {
        return Err("偏好设置分类顺序无效。".into());
    }
    if !matches!(data.settings.paper_preset.as_str(), "warm" | "rice") {
        return Err("不支持此纸墨预设。".into());
    }
    if data.version != 1 {
        return Err("数据版本不受支持，已保留原文件。".into());
    }
    if !matches!(data.settings.dock.as_str(), "top" | "left" | "right" | "float") {
        return Err("停靠位置数据无效。".into());
    }
    if !ISLAND_WIDTH_RANGE.contains(&data.settings.island_width) {
        return Err("顶部胶囊宽度应为 320 至 1000 像素。".into());
    }
    if !ISLAND_SIDE_LENGTH_RANGE.contains(&data.settings.island_side_length) {
        return Err("侧边收起条长度应为 88 至 360 像素。".into());
    }
    if data.settings.island_panel_width.is_some_and(|width| !ISLAND_PANEL_WIDTH_RANGE.contains(&width)) {
        return Err("纸笺面板宽度应为 360 至 960 像素。".into());
    }
    if !ISLAND_PANEL_HEIGHT_RANGE.contains(&data.settings.island_panel_height) {
        return Err("纸笺面板高度应为 320 至 900 像素。".into());
    }
    if data.settings.island_panel_category_limit.is_some_and(|limit| !(1..=99).contains(&limit)) {
        return Err("纸笺面板分类数量应为 1 至 99 个。".into());
    }
    if !FLOATING_ISLAND_SIZE_RANGE.contains(&data.settings.floating_island_size) {
        return Err("悬笺球大小应为 48 至 96 像素。".into());
    }
    if data.settings.floating_ball_appearance.as_ref().is_some_and(|value| !value.is_valid()) {
        return Err("悬笺球外观无效，请检查强调色及效果强度。".into());
    }
    let mut preset_ids = HashSet::new();
    let mut preset_names = HashSet::new();
    if data.settings.floating_ball_presets.len() > 24
        || data.settings.floating_ball_presets.iter().any(|preset| {
            preset.id.is_empty() || preset.id.len() > 64
                || !preset.id.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
                || !preset_ids.insert(&preset.id)
                || preset.name.trim() != preset.name || !(1..=32).contains(&preset.name.chars().count())
                || preset.name.chars().any(char::is_control)
                || !preset_names.insert(preset.name.to_lowercase()) || !preset.appearance.is_valid()
        }) {
        return Err("悬笺球方案无效或重复，最多可保留 24 套。".into());
    }
    crate::ball_design::validate_library(&data.settings)?;
    crate::ball_shell::validate_library(&data.settings)?;
    if !ISLAND_OPACITY_RANGE.contains(&data.settings.island_compact_opacity)
        || !ISLAND_OPACITY_RANGE.contains(&data.settings.island_panel_opacity)
    {
        return Err("纸笺岛纸面不透明度应为 80% 至 100%。".into());
    }
    if data.settings.surface_opacities.values().into_iter().flatten().any(|value| !(60..=100).contains(&value)) {
        return Err("界面不透明度应为 60% 至 100%。".into());
    }
    if let Some(background) = &data.settings.background_image {
        background.validate()?;
    }
    if !(1..=32).contains(&data.settings.category_name_limit) {
        return Err("分类名称字数上限应为 1 至 32。".into());
    }
    if !(90..=120).contains(&data.settings.ui_font_scale) || data.settings.ui_font_scale % 5 != 0 {
        return Err("界面字号应为 90% 至 120%，每档相差 5%。".into());
    }
    if let Some(city) = &data.settings.spirit_weather_city {
        let trimmed = city.trim();
        if trimmed.is_empty() || trimmed.chars().count() > 40 || city.chars().any(char::is_control) {
            return Err("天气城市名称应为 1 至 40 字。".into());
        }
    }
    if let Some(loc) = &data.settings.spirit_weather_location {
        let trimmed = loc.name.trim();
        if trimmed.is_empty()
            || trimmed.chars().count() > 60
            || loc.name.chars().any(char::is_control)
            || !loc.latitude.is_finite()
            || !loc.longitude.is_finite()
            || !(-90.0..=90.0).contains(&loc.latitude)
            || !(-180.0..=180.0).contains(&loc.longitude)
        {
            return Err("天气区县定位信息无效。".into());
        }
    }
    if let Some(name) = &data.settings.spirit_name {
        let trimmed = name.trim();
        if trimmed.is_empty() || trimmed.chars().count() > 10 || name.chars().any(char::is_control) {
            return Err("纸灵昵称需为 1 至 10 个有效字符。".into());
        }
    }
    if let Some(persona) = &data.settings.spirit_persona {
        if !matches!(persona.as_str(), "scholar" | "cheerful" | "concise" | "strict") {
            return Err("纸灵性格选项无效。".into());
        }
    }
    if let Some(acc) = &data.settings.spirit_accessory {
        if !matches!(
            acc.as_str(),
            "none" | "sprout" | "catEars" | "headphones" | "glasses" | "crown" | "ribbon" | "halo" | "beret" | "starClip"
        ) {
            return Err("纸灵配饰选项无效。".into());
        }
    }
    if let Some(cfg) = &data.settings.spirit_proactive_config {
        if !(5..=60).contains(&cfg.due_soon_minutes)
            || cfg.overdue_interval_minutes > 240
            || !(1..=60).contains(&cfg.min_gap_minutes)
            || !(2..=15).contains(&cfg.bubble_duration_seconds)
            || cfg.rest_interval_minutes > 240
            || !(15..=240).contains(&cfg.weather_interval_minutes)
            || parse_time(&cfg.quiet_start).is_err()
            || parse_time(&cfg.quiet_end).is_err()
        {
            return Err("纸灵主动提醒参数超出允许范围。".into());
        }
    }
    if let Some(stats) = &data.settings.spirit_stats {
        if let Some(date) = &stats.first_active_date {
            if parse_date(date).is_err() {
                return Err("纸灵陪伴起始日期格式无效。".into());
            }
        }
    }
    if let Some(minutes) = data.settings.focus_duration_minutes {
        if !(5..=120).contains(&minutes) {
            return Err("专注时长应为 5 至 120 分钟。".into());
        }
    }
    let mut palette_ids = HashSet::new();
    let mut palette_names = HashSet::new();
    for palette in &data.settings.named_palettes {
        if palette.id.is_empty() || palette.id.len() > 64 ||
            !palette.id.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_') ||
            !palette_ids.insert(palette.id.as_str()) || palette.name.is_empty() || palette.name.trim() != palette.name ||
            palette.name.chars().count() > 24 || palette.name.chars().any(char::is_control) ||
            !palette_names.insert(palette.name.to_lowercase()) ||
            [&palette.colors.paper, &palette.colors.ink, &palette.colors.button, &palette.colors.button_text]
                .iter().any(|value| value.is_none()) {
            return Err("命名配色的名称、标识或颜色无效。".into());
        }
    }
    if data.settings.active_named_palette.as_ref().is_some_and(|id|
        data.settings.island_theme != IslandTheme::Custom || !palette_ids.contains(id.as_str())) {
        return Err("当前配色方案已失效。".into());
    }
    for palette in data.settings.island_palette.values().chain(data.settings.named_palettes.iter().map(|item| &item.colors)) {
        if palette.colors().into_iter().flatten().any(|color| !valid_theme_color(color)) {
            return Err("主题颜色需要使用六位十六进制色值。".into());
        }
    }
    if data
        .settings
        .monitor
        .as_ref()
        .is_some_and(|id| id.trim().is_empty())
    {
        return Err("显示器标识不能为空字符串。".into());
    }
    if !matches!(data.draft.kind.as_str(), "task" | "note") {
        return Err("草稿类型无效。".into());
    }
    let mut ids = HashSet::new();
    let mut category_ids = HashSet::new();
    for category in &data.categories {
        if category.id.trim().is_empty()
            || category.name.trim().is_empty()
            || !category_ids.insert(category.id.as_str())
        {
            return Err("分类名称或标识为空，或分类标识重复。".into());
        }
    }
    let valid_category = |id: &Option<String>| {
        id.as_ref()
            .is_none_or(|id| category_ids.contains(id.as_str()))
    };
    if data.default_categories.as_ref().is_some_and(|defaults| {
        defaults.note == defaults.task
            || !category_ids.contains(defaults.note.as_str())
            || !category_ids.contains(defaults.task.as_str())
    }) {
        return Err("默认分类的引用无效。".into());
    }
    if !valid_category(&data.settings.island_category_id) {
        return Err("纸笺岛所选的分类不存在。".into());
    }
    let panel_category_ids = &data.settings.island_panel_category_ids;
    if panel_category_ids.iter().collect::<HashSet<_>>().len() != panel_category_ids.len() ||
        panel_category_ids.iter().any(|id| !category_ids.contains(id.as_str())) {
        return Err("纸笺面板所选的分类不存在或重复。".into());
    }
    let mut view_ids = HashSet::new();
    let mut view_names = HashSet::new();
    for view in &data.saved_views {
        let fields = &view.fields;
        let name = fields.name.trim();
        let filters = &fields.filters;
        if fields.id.trim().is_empty() || !view_ids.insert(fields.id.as_str()) || view.revision == 0 {
            return Err("常用视图标识或版本无效。".into());
        }
        if name.is_empty() || name.chars().count() > SAVED_VIEW_NAME_LIMIT {
            return Err(format!("请输入 1 至 {SAVED_VIEW_NAME_LIMIT} 字的视图名称。"));
        }
        if !view_names.insert(name.to_lowercase()) {
            return Err("已有同名视图。".into());
        }
        // 视图保留被删除的分类 ID，避免旧条件意外扩大到全库。
        if filters.category_id.as_ref().is_some_and(|id| id.trim().is_empty())
            || filters.tags.iter().any(|tag| tag.trim().is_empty())
            || !matches!(filters.kind.as_str(), "all" | "note" | "task")
            || !matches!(filters.priority.as_str(), "all" | "normal" | "important" | "urgent")
            || !matches!(filters.status.as_str(), "all" | "open" | "completed")
            || !matches!(filters.deadline.as_str(), "all" | "today" | "next-seven" | "overdue")
            || !matches!(fields.sort_mode.as_str(), "date" | "new" | "title")
        {
            return Err("常用视图的筛选条件或排序方式无效。".into());
        }
    }
    if let Some(started_on) = &data.completion_tracking_started_on {
        parse_date(started_on)?;
    } else if !data.completion_records.is_empty() {
        return Err("缺少完成日期记录的起始日。".into());
    }
    let mut template_ids = HashSet::new();
    for template in &data.templates {
        let fields = &template.fields;
        if fields.id.trim().is_empty() || !template_ids.insert(fields.id.as_str()) || template.revision == 0 {
            return Err("模板标识或版本无效。".into());
        }
        if fields.name.trim().is_empty() || fields.name.chars().count() > TEMPLATE_NAME_LIMIT {
            return Err(format!("请输入 1 至 {TEMPLATE_NAME_LIMIT} 字的模板名称。"));
        }
        if fields.text.trim().is_empty() || fields.text.encode_utf16().count() > TEMPLATE_TEXT_LIMIT {
            return Err(format!("请输入模板正文，最多 {TEMPLATE_TEXT_LIMIT} 字。"));
        }
        if !matches!(fields.kind.as_str(), "task" | "note") {
            return Err("模板纸笺类型无效。".into());
        }
        if !valid_category(&fields.category_id) {
            return Err("模板分类已不存在，请重新选择。".into());
        }
        validate_text_styles(&fields.text, &fields.text_styles)?;
        let mut check_ids = HashSet::new();
        if fields.tags.iter().any(|tag| tag.trim().is_empty()) || fields.checklist.iter().any(|line| {
            line.id.trim().is_empty() || line.text.trim().is_empty() || line.done || !check_ids.insert(line.id.as_str())
        }) {
            return Err("模板的标签或清单条目无效。".into());
        }
    }
    for item in &data.items {
        validate_references(&item.references)?;
        validate_text_styles(&item.text, &item.text_styles)?;
        let mut check_ids = HashSet::new();
        if item.tags.iter().any(|tag| tag.trim().is_empty())
            || item.checklist.iter().any(|entry| entry.id.trim().is_empty() || entry.text.trim().is_empty() || !check_ids.insert(&entry.id)) {
            return Err("纸笺标签或清单条目无效。".into());
        }
        for completed in &item.completed_dates {
            let parsed = chrono::NaiveDate::parse_from_str(completed, "%Y-%m-%d")
                .map_err(|_| "完成日期无效")?;
            if parsed.format("%Y-%m-%d").to_string() != *completed {
                return Err("完成日期格式无效。".into());
            }
        }
        if !valid_category(&item.category_id) {
            return Err("纸笺引用的分类不存在。".into());
        }
        if let Some(schedule) = &item.schedule {
            validate_schedule(schedule)?;
        }
        let current_from = item.series_from.as_deref().map(parse_date).transpose()?;
        let mut previous_until = None;
        for period in &item.previous_schedules {
            validate_schedule(&period.schedule)?;
            let from = parse_date(&period.from)?;
            let until = parse_date(&period.until)?;
            if from >= until
                || previous_until.is_some_and(|end| from < end)
                || current_from.is_some_and(|start| until > start)
            {
                return Err("历史重复计划范围无效。".into());
            }
            previous_until = Some(until);
        }
        for (date, occurrence) in &item.overrides {
            parse_date(date)?;
            parse_date(&occurrence.date)?;
            if let Some(time) = &occurrence.time {
                parse_time(time)?;
            } else if occurrence.remind == Some(true) {
                return Err("设置单期提醒前，请先选择具体时间。".into());
            }
        }
        if item.id.trim().is_empty() || !ids.insert(item.id.as_str()) {
            return Err("纸笺标识为空或重复，已停止写入。".into());
        }
        if !matches!(item.kind.as_str(), "task" | "note")
            || item.text.trim().is_empty()
            || item.created_at.trim().is_empty()
            || item.updated_at.trim().is_empty()
            || item.text.chars().count() > 20_000
            || chrono::DateTime::parse_from_rfc3339(&item.created_at).is_err()
            || chrono::DateTime::parse_from_rfc3339(&item.updated_at).is_err()
        {
            return Err("纸笺类型、内容或时间字段不完整。".into());
        }
    }
    let mut completions = HashSet::new();
    for record in &data.completion_records {
        parse_date(&record.completed_on)?;
        if let Some(date) = &record.occurrence_date {
            parse_date(date)?;
        }
        if !ids.contains(record.entry_id.as_str())
            || !completions.insert((record.entry_id.as_str(), record.occurrence_date.as_deref()))
        {
            return Err("完成日期记录引用无效或重复。".into());
        }
    }
    for draft in std::iter::once(&data.draft).chain(data.drafts.values()) {
        validate_references(&draft.references)?;
        validate_text_styles(&draft.text, &draft.text_styles)?;
        if !matches!(draft.kind.as_str(), "task" | "note") || draft.text.chars().count() > 20_000 {
            return Err("草稿类型或长度无效。".into());
        }
        if !valid_category(&draft.category_id) {
            return Err("草稿分类不存在。".into());
        }
        if let Some(schedule) = &draft.schedule {
            validate_schedule(schedule)?;
        }
        if let Some(date) = &draft.occurrence_date {
            parse_date(date)?;
        }
        if let Some(id) = &draft.editing_id {
            if !ids.contains(id.as_str()) {
                return Err("编辑草稿引用的纸笺不存在。".into());
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn background_image_roundtrips_and_rejects_invalid_data() {
        // 1×1 baseline JPEG, with the same framing as the canvas export.
        const JPEG: &str = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAB//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AP3//2Q==";
        let mut saved = serde_json::to_value(AppData::default()).unwrap();
        let legacy: AppData = serde_json::from_value(saved.clone()).unwrap();
        assert!(legacy.settings.background_image.is_none());
        assert!(saved["settings"].get("backgroundImage").is_none());

        saved["settings"]["backgroundImage"] = serde_json::json!({
            "dataUrl": format!("{BACKGROUND_IMAGE_PREFIX}{JPEG}"), "opacity": 0,
        });
        let mut restored: AppData = serde_json::from_value(saved.clone()).unwrap();
        assert!(validate(&restored).is_ok());
        assert_eq!(serde_json::to_value(&restored).unwrap()["settings"], saved["settings"]);

        let background = restored.settings.background_image.as_mut().unwrap();
        background.opacity = 101;
        assert!(background.validate().is_err());
        background.opacity = 100;
        assert!(background.validate().is_ok());
        for invalid in [format!("data:image/png;base64,{JPEG}"), format!("{BACKGROUND_IMAGE_PREFIX}{JPEG}\n"),
            format!("{BACKGROUND_IMAGE_PREFIX}{}", "A".repeat(BACKGROUND_IMAGE_LIMIT.div_ceil(3) * 4 + 4))]
        {
            background.data_url = invalid.into();
            assert!(background.validate().is_err());
        }
        let mut jpeg = BASE64.decode(JPEG).unwrap();
        let start_of_frame = jpeg.windows(2).position(|bytes| bytes == [0xff, 0xc0]).unwrap();
        jpeg[start_of_frame + 7..start_of_frame + 9].copy_from_slice(&(BACKGROUND_IMAGE_DIMENSION + 1).to_be_bytes());
        background.data_url = format!("{BACKGROUND_IMAGE_PREFIX}{}", BASE64.encode(jpeg)).into();
        assert!(background.validate().is_err());
        assert!(validate(&restored).is_err());
    }
    #[test]
    fn old_data_without_calendar_fields_remains_readable() {
        let old = r#"{"version":1,"items":[],"settings":{"dock":"top","monitor":null,"hideFullscreen":true,"reducedMotion":true},"draft":{"text":"旧草稿","kind":"note"}}"#;
        let data: AppData = serde_json::from_str(old).unwrap();
        assert!(data.categories.is_empty());
        assert!(data.draft.schedule.is_none());
        assert!(data.draft.references.is_empty());
        assert_eq!(data.draft.text, "旧草稿");
        assert!(data.settings.reduced_motion);
        let saved = serde_json::to_value(&data).unwrap();
        assert_eq!(saved["settings"]["islandTheme"], "warm");
        assert_eq!(saved["settings"]["islandCompactContent"], "detail");
        assert_eq!(saved["settings"]["islandContent"], "auto");
        assert_eq!(saved["settings"]["islandPanelCategoryMode"], "auto");
        assert_eq!(saved["settings"]["islandPanelCategoryDirectory"], "auto");
        assert!(saved["settings"].get("islandPanelCategoryLimit").is_none());
        assert!(saved["settings"].get("islandPanelCategoryIds").is_none());
        assert_eq!(saved["settings"]["islandWidth"], DEFAULT_ISLAND_WIDTH);
        assert!(saved["settings"].get("islandCategoryId").is_none());
        assert_eq!(saved["settings"]["islandExpandTrigger"], "hover");
        assert!(saved["settings"].get("islandMotion").is_none());
        assert_eq!(data.settings.floating_island_shape, FloatingIslandShape::Circle);
        assert_eq!(data.settings.floating_ball_empty_mode, FloatingBallEmptyMode::Next);
        assert!(!data.settings.floating_island_auto_shape);
        assert!(!data.settings.top_island_auto_hide);
        assert!(!data.settings.edge_strip);
        assert!(!data.settings.exclude_from_capture);
        assert!(!data.settings.floating_ball_spirit);
        assert!(!data.settings.island_liquid_edge);
        assert!(!data.settings.real_backdrop_blur);
        for key in ["floatingIslandShape", "floatingIslandAutoShape", "topIslandAutoHide",
            "edgeStrip", "excludeFromCapture", "floatingBallSpirit", "islandLiquidEdge", "realBackdropBlur",
            "floatingBallAppearance", "floatingBallPresets", "floatingBallEmptyMode"] {
            assert!(saved["settings"].get(key).is_none(), "{key}");
        }
        assert_eq!(data.settings.island_surface, SurfaceMaterial::Paper);
        assert_eq!(data.settings.workbench_surface, SurfaceMaterial::Paper);
        assert_eq!(data.settings.ui_font_scale, 100);
        for key in ["islandSurface", "floatingIslandSurface", "quickPanelSurface", "workbenchSurface", "surfaceOpacities", "uiFontScale"] {
            assert!(saved["settings"].get(key).is_none(), "{key}");
        }
        assert!(validate(&data).is_ok());
    }

    #[test]
    fn desktop_entry_preferences_round_trip_without_runtime_state() {
        let mut data = AppData::default();
        data.settings.floating_island_shape = FloatingIslandShape::Rounded;
        data.settings.floating_ball_empty_mode = FloatingBallEmptyMode::Idle;
        data.settings.floating_island_auto_shape = true;
        data.settings.top_island_auto_hide = true;
        data.settings.edge_strip = true;
        data.settings.exclude_from_capture = true;
        data.settings.floating_ball_spirit = true;
        data.settings.island_liquid_edge = true;
        data.settings.real_backdrop_blur = true;
        let saved = serde_json::to_value(&data).unwrap();
        assert_eq!(saved["settings"]["floatingIslandShape"], "rounded");
        assert_eq!(saved["settings"]["floatingBallEmptyMode"], "idle");
        assert_eq!(saved["settings"]["floatingIslandAutoShape"], true);
        assert_eq!(saved["settings"]["topIslandAutoHide"], true);
        assert_eq!(saved["settings"]["edgeStrip"], true);
        assert_eq!(saved["settings"]["excludeFromCapture"], true);
        assert_eq!(saved["settings"]["floatingBallSpirit"], true);
        assert_eq!(saved["settings"]["islandLiquidEdge"], true);
        assert_eq!(saved["settings"]["realBackdropBlur"], true);
        let restored: AppData = serde_json::from_value(saved).unwrap();
        assert_eq!(restored.settings.floating_island_shape, FloatingIslandShape::Rounded);
        assert_eq!(restored.settings.floating_ball_empty_mode, FloatingBallEmptyMode::Idle);
        assert!(restored.settings.floating_island_auto_shape);
        assert!(restored.settings.top_island_auto_hide);
        assert!(restored.settings.edge_strip);
        assert!(restored.settings.exclude_from_capture);
        assert!(restored.settings.floating_ball_spirit);
        assert!(restored.settings.island_liquid_edge);
        assert!(restored.settings.real_backdrop_blur);
    }

    #[test]
    fn ball_effect_presets_keep_readable_legacy_format_and_reject_invalid_values() {
        let mut data = AppData::default();
        let preset = serde_json::from_value::<FloatingBallPreset>(serde_json::json!({
            "id": "test-orbit",
            "name": "雪夜环流",
            "style": "outline",
            "appearance": { "motion": "orbit", "ornament": "dotted-ring", "accent": "#739487", "intensity": 60 }
        })).unwrap();
        data.settings.floating_ball_appearance = Some(preset.appearance.clone());
        data.settings.floating_ball_presets.push(preset);
        assert!(validate(&data).is_ok());
        let saved = serde_json::to_value(&data).unwrap();
        assert_eq!(saved["settings"]["floatingBallAppearance"]["motion"], "orbit");
        assert_eq!(saved["settings"]["floatingBallPresets"][0]["appearance"]["ornament"], "dotted-ring");
        let mut restored: AppData = serde_json::from_value(saved).unwrap();
        assert!(validate(&restored).is_ok());
        restored.settings.floating_ball_presets[0].appearance.intensity = 99;
        assert!(validate(&restored).is_err());
        restored.settings.floating_ball_appearance.as_mut().unwrap().accent = Some("url(no)".into());
        assert!(validate(&restored).is_err());
        assert!(serde_json::from_value::<FloatingBallAppearance>(serde_json::json!({
            "motion": "breathe", "ornament": "halo", "intensity": 25, "script": "unexpected"
        })).is_err());
    }

    #[test]
    fn surface_materials_and_font_scale_round_trip_independently() {
        let mut data = AppData::default();
        data.settings.island_surface = SurfaceMaterial::Gradient;
        data.settings.floating_island_surface = Some(SurfaceMaterial::Clear);
        data.settings.quick_panel_surface = Some(SurfaceMaterial::Paper);
        data.settings.workbench_surface = SurfaceMaterial::Frosted;
        data.settings.surface_opacities = SurfaceOpacities { island: Some(60), ball: Some(75), quick_panel: Some(90), workbench: Some(100) };
        data.settings.ui_font_scale = 115;
        assert!(validate(&data).is_ok());
        let persisted = serde_json::to_value(&data).unwrap();
        assert_eq!(persisted["settings"]["islandSurface"], "gradient");
        assert_eq!(persisted["settings"]["floatingIslandSurface"], "clear");
        assert_eq!(persisted["settings"]["quickPanelSurface"], "paper");
        assert_eq!(persisted["settings"]["workbenchSurface"], "frosted");
        assert_eq!(persisted["settings"]["surfaceOpacities"], serde_json::json!({
            "island": 60, "ball": 75, "quickPanel": 90, "workbench": 100
        }));
        assert_eq!(persisted["settings"]["uiFontScale"], 115);
        let mut restored: AppData = serde_json::from_value(persisted).unwrap();
        assert_eq!(restored.settings.island_surface, SurfaceMaterial::Gradient);
        assert_eq!(restored.settings.floating_island_surface, Some(SurfaceMaterial::Clear));
        assert_eq!(restored.settings.quick_panel_surface, Some(SurfaceMaterial::Paper));
        assert_eq!(restored.settings.workbench_surface, SurfaceMaterial::Frosted);
        assert_eq!(restored.settings.surface_opacities.values(), [Some(60), Some(75), Some(90), Some(100)]);
        assert_eq!(restored.settings.ui_font_scale, 115);
        for bad_opacity in [59, 101] {
            restored.settings.surface_opacities.quick_panel = Some(bad_opacity);
            assert!(validate(&restored).is_err());
        }
        restored.settings.surface_opacities.quick_panel = Some(90);
        for bad_scale in [85, 93, 125] {
            restored.settings.ui_font_scale = bad_scale;
            assert!(validate(&restored).is_err());
        }
    }

    #[test]
    fn island_settings_survive_app_data_roundtrip() {
        let mut data = AppData::default();
        let defaults = serde_json::to_value(&data).unwrap();
        assert_eq!(defaults["settings"]["islandTheme"], "warm");
        assert_eq!(defaults["settings"]["islandMotion"], "system");

        data.settings.island_compact_content = IslandCompactContent::Summary;
        data.settings.island_expand_trigger = IslandExpandTrigger::Click;
        data.settings.solid_island_fallback = true;
        data.settings.island_category_placement = IslandCategoryPlacement::Right;
        data.settings.island_palette.insert(IslandTheme::Custom, IslandPalette {
            paper: Some("#2C1B29".into()),
            button: Some("#E59CBD".into()),
            ..Default::default()
        });

        for (theme, motion, content, theme_id, motion_id, content_id) in [
            (IslandTheme::Mist, IslandMotion::Off, IslandContent::Auto, "mist", "off", "auto"),
            (IslandTheme::Graphite, IslandMotion::Swift, IslandContent::Today, "graphite", "swift", "today"),
            (IslandTheme::Aurora, IslandMotion::Spring, IslandContent::Tasks, "aurora", "spring", "tasks"),
            (IslandTheme::Ice, IslandMotion::System, IslandContent::Notes, "ice", "system", "notes"),
            (IslandTheme::Amber, IslandMotion::Reveal, IslandContent::Auto, "amber", "reveal", "auto"),
            (IslandTheme::Berry, IslandMotion::Cascade, IslandContent::Auto, "berry", "cascade", "auto"),
            (IslandTheme::Blueprint, IslandMotion::System, IslandContent::Auto, "blueprint", "system", "auto"),
            (IslandTheme::Custom, IslandMotion::Soft, IslandContent::Auto, "custom", "soft", "auto"),
        ] {
            data.settings.island_theme = theme;
            data.settings.island_motion = Some(motion);
            data.settings.island_content = content;
            let saved = serde_json::to_value(&data).unwrap();
            assert_eq!(saved["settings"]["islandTheme"], theme_id);
            assert_eq!(saved["settings"]["islandCompactContent"], "summary");
            assert_eq!(saved["settings"]["islandContent"], content_id);
            assert_eq!(saved["settings"]["islandMotion"], motion_id);
            assert_eq!(saved["settings"]["islandExpandTrigger"], "click");
            assert_eq!(saved["settings"]["solidIslandFallback"], true);
            assert_eq!(saved["settings"]["islandCategoryPlacement"], "right");
            assert_eq!(saved["settings"]["islandPalette"]["custom"]["button"], "#E59CBD");

            let restored: AppData = serde_json::from_value(saved.clone()).unwrap();
            assert!(validate(&restored).is_ok());
            assert_eq!(serde_json::to_value(&restored).unwrap(), saved);
        }
        data.settings.island_palette.get_mut(&IslandTheme::Custom).unwrap().ink = Some("rgb(0, 0, 0)".into());
        assert!(validate(&data).is_err());
    }

    #[test]
    fn named_theme_palettes_roundtrip_with_optional_control_colors() {
        let mut saved = serde_json::to_value(AppData::default()).unwrap();
        let legacy = serde_json::json!({
            "id": "legacy-paper", "name": "旧纸面",
            "colors": {"paper": "#F8F5EB", "ink": "#252A25", "button": "#765424", "buttonText": "#FFFFFF"}
        });
        let full = serde_json::json!({
            "id": "rain-harbor", "name": "雨港青瓷",
            "colors": {
                "paper": "#EDF2F4", "ink": "#173344", "button": "#255B72", "buttonText": "#FFFFFF",
                "surface": "#E0E9ED", "muted": "#426176", "accent": "#2C5670", "border": "#AABCD0",
                "control": "#F8FAFC", "controlBorder": "#63798E", "hover": "#D4E4EC",
                "selected": "#CADEE8", "focus": "#285F80", "checked": "#326C65", "checkedText": "#F6FCFA",
                "success": "#235D45", "warning": "#805117", "danger": "#923B4A", "spiritEye": "#1B495E"
            }
        });
        saved["settings"]["islandTheme"] = serde_json::json!("custom");
        saved["settings"]["activeNamedPalette"] = serde_json::json!("rain-harbor");
        saved["settings"]["namedPalettes"] = serde_json::json!([legacy, full]);
        saved["settings"]["islandPalette"]["custom"] = serde_json::json!({"focus": "#285F80"});

        let restored: AppData = serde_json::from_value(saved.clone()).unwrap();
        validate(&restored).unwrap();
        assert_eq!(serde_json::to_value(&restored).unwrap()["settings"], saved["settings"]);
        let appearance = WindowAppearance::from_settings(&restored.settings);
        assert_eq!(serde_json::to_value(&appearance).unwrap(), serde_json::json!({
            "islandTheme": "custom", "islandPalette": {"custom": saved["settings"]["namedPalettes"][1]["colors"]}
        }));
        assert_eq!(appearance.paper().unwrap(), tauri::window::Color(237, 242, 244, 255));

        saved["settings"]["namedPalettes"][1]["colors"]["controlBorder"] = serde_json::json!("red");
        let invalid: AppData = serde_json::from_value(saved).unwrap();
        assert!(validate(&invalid).unwrap_err().contains("十六进制"));
    }

    #[test]
    fn island_category_and_width_round_trip_without_changing_defaults() {
        let mut data = AppData::default();
        let note_id = data.default_categories.as_ref().unwrap().note.clone();
        assert_eq!(data.categories[0].name, "便签");
        assert_eq!(data.categories[1].name, "待办");
        data.settings.island_content = IslandContent::Category;
        data.settings.island_category_id = Some(note_id.clone());
        data.settings.island_width = 760;
        let saved = serde_json::to_value(&data).unwrap();
        assert_eq!(saved["settings"]["islandContent"], "category");
        assert_eq!(saved["settings"]["islandCategoryId"], note_id);
        assert_eq!(saved["settings"]["islandWidth"], 760);
        let mut restored: AppData = serde_json::from_value(saved).unwrap();
        assert!(validate(&restored).is_ok());
        restored.settings.island_width = 1001;
        assert!(validate(&restored).is_err());
        restored.settings.island_width = 320;
        assert!(validate(&restored).is_ok());
        restored.settings.island_category_id = Some("missing".into());
        assert!(validate(&restored).is_err());
    }

    #[test]
    fn capture_references_validate_and_roundtrip_without_copying_files() {
        let mut data = AppData::default();
        data.draft.references = vec![
            CaptureReference::Url { target: "https://example.com/weekly?x=1#agenda".into() },
            CaptureReference::File { target: r"C:\项目资料\周五 评审.docx".into() },
        ];
        validate(&data).unwrap();
        let saved = serde_json::to_value(&data).unwrap();
        assert_eq!(saved["draft"]["references"][0]["kind"], "url");
        assert_eq!(saved["draft"]["references"][1]["kind"], "file");
        let restored: AppData = serde_json::from_value(saved).unwrap();
        assert_eq!(restored.draft.references, data.draft.references);

        for target in ["file:///C:/outline.docx", "javascript:alert(1)", "https://\nexample.com"] {
            assert!(reference_url(target).is_err(), "{target:?}");
        }
        for target in [
            r"周报.pdf", r"C:周报.pdf", r"C:\", r"C:\项目\..\周报.pdf",
            r"C:\项目\周报.pdf:流", r"\\.\C:\周报.pdf",
        ] {
            assert!(reference_path(target).is_err(), "{target:?}");
        }
    }

    #[test]
    fn invalid_calendar_date_and_missing_category_are_rejected() {
        let mut data = AppData::default();
        data.draft.category_id = Some("missing".into());
        assert!(validate(&data).is_err());
        data.draft.category_id = None;
        data.draft.schedule = Some(Schedule {
            date: "2026-02-29".into(),
            time: Some("09:00".into()),
            repeat: "none".into(),
            remind: true,
            interval: 1,
            weekdays: vec![],
            shift_holidays: false,
        });
        assert!(validate(&data).is_err());
        data.draft.schedule.as_mut().unwrap().date = "2024-02-29".into();
        assert!(validate(&data).is_ok());
    }
    #[test]
    fn corrupt_legacy_file_is_rejected_and_retained() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let directory = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join(format!("../work/rust-tests/legacy-{unique}"));
        fs::create_dir_all(&directory).unwrap();
        let path = directory.join("edgenote.json");
        fs::write(&path, b"invalid-json").unwrap();
        assert!(read_legacy(&directory).is_err());
        assert_eq!(fs::read(path).unwrap(), b"invalid-json");
    }
}

pub(crate) fn validate_schedule(schedule: &Schedule) -> Result<(), String> {
    parse_date(&schedule.date)?;
    if let Some(time) = &schedule.time {
        parse_time(time)?;
    }
    if !matches!(
        schedule.repeat.as_str(),
        "none" | "daily" | "weekly" | "monthly" | "yearly" | "workday"
    ) {
        return Err("不支持此重复方式。".into());
    }
    if schedule.remind && schedule.time.is_none() {
        return Err("开启提醒时，请选择提醒时间。".into());
    }
    if !(1..=365).contains(&schedule.interval)
        || (matches!(schedule.repeat.as_str(), "none" | "workday") && schedule.interval != 1)
        || (!schedule.weekdays.is_empty() && schedule.repeat != "weekly")
        || schedule.weekdays.iter().any(|day| !(1..=7).contains(day))
        || schedule.weekdays.iter().collect::<HashSet<_>>().len() != schedule.weekdays.len() {
        return Err("请检查周期间隔和重复星期。".into());
    }
    Ok(())
}

pub(crate) fn parse_date(value: &str) -> Result<chrono::NaiveDate, String> {
    let date =
        chrono::NaiveDate::parse_from_str(value, "%Y-%m-%d").map_err(|_| "请选择有效日期。")?;
    if value.len() != 10 || date.format("%Y-%m-%d").to_string() != value {
        return Err("日期格式应为 YYYY-MM-DD。".into());
    }
    Ok(date)
}

pub(crate) fn parse_time(value: &str) -> Result<chrono::NaiveTime, String> {
    let time = chrono::NaiveTime::parse_from_str(value, "%H:%M").map_err(|_| "请选择有效时间。")?;
    if time.format("%H:%M").to_string() != value {
        return Err("时间格式应为 HH:mm。".into());
    }
    Ok(time)
}

#[cfg(windows)]
pub(crate) fn replace_atomically(
    temporary: &Path,
    destination: &Path,
    backup: &Path,
) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{
        MoveFileExW, ReplaceFileW, MOVEFILE_WRITE_THROUGH,
    };
    let wide = |path: &Path| {
        path.as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<u16>>()
    };
    let temporary_wide = wide(temporary);
    let destination_wide = wide(destination);
    let backup_wide = wide(backup);
    let existing = match fs::metadata(destination) {
        Ok(_) => true,
        Err(error) if error.kind() == io::ErrorKind::NotFound => false,
        Err(error) => return Err(error),
    };
    let succeeded = unsafe {
        if existing {
            // ReplaceFile 的 WRITE_THROUGH 标志未受 Windows 支持，先由 sync_all 落盘。
            ReplaceFileW(
                destination_wide.as_ptr(),
                temporary_wide.as_ptr(),
                backup_wide.as_ptr(),
                0,
                std::ptr::null(),
                std::ptr::null(),
            )
        } else {
            // 不使用 REPLACE_EXISTING：并发新建时宁可失败，也不覆盖另一份数据。
            MoveFileExW(
                temporary_wide.as_ptr(),
                destination_wide.as_ptr(),
                MOVEFILE_WRITE_THROUGH,
            )
        }
    };
    if succeeded == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}

#[cfg(not(windows))]
pub(crate) fn replace_atomically(
    temporary: &Path,
    destination: &Path,
    backup: &Path,
) -> io::Result<()> {
    match fs::metadata(destination) {
        Ok(_) => {
            fs::copy(destination, backup)?;
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => return Err(error),
    }
    fs::rename(temporary, destination)
}
