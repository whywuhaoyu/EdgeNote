use crate::{ball_design::id_is_valid, storage::Settings};
use serde::{Deserialize, Serialize};
use std::{collections::{BTreeMap, HashSet}, fs::File, io::{Read, Write}, sync::LazyLock};
use tauri::WebviewWindow;
mod layer;
mod split;
use layer::SurfaceLayer;
use split::Split;

const FORMAT: &str = "edgenote.ball-shell-motion";
const V1_FILE_LIMIT: usize = 16 * 1024;
const FILE_LIMIT: usize = 64 * 1024;
const FORMAT_ERROR: &str = "请选择球体动效插件 JSON（edgenote.ball-shell-motion，版本 1、2 或 3）。";
const SCENES: &[&str] = &["idle", "empty", "upcoming", "hover", "pressed", "focus", "deadline", "due"];

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "kebab-case")]
enum Easing { Linear, EaseIn, EaseOut, EaseInOut, Spring, Snappy }

#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Frame {
    at: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    scale: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    lift: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    turn: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    shift: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    scale_x: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    scale_y: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    easing: Option<Easing>,
}

impl Frame {
    fn at_rest(&self) -> bool {
        self.scale.unwrap_or(1.0) == 1.0 && self.lift.unwrap_or(0.0) == 0.0 && self.turn.unwrap_or(0.0) == 0.0
            && self.shift.unwrap_or(0.0) == 0.0 && self.scale_x.unwrap_or(1.0) == 1.0 && self.scale_y.unwrap_or(1.0) == 1.0
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum OrnamentKind { Comet, Plane, Envelope, Firefly, Lantern, Key, Gear, Spark, Cutout }

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct CutoutPart {
    points: Vec<[f64; 2]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    color: Option<String>,
}

fn hex_color(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)
}

impl CutoutPart {
    fn valid(&self) -> bool {
        let points = &self.points;
        if !(3..=12).contains(&points.len()) || points.iter().flatten().any(|v| !(0.0..=16.0).contains(v))
            || self.color.as_deref().is_some_and(|s| !hex_color(s)) { return false; }
        // Closed polygon area also rejects coincident or collinear vertices.
        let area: f64 = points.iter().zip(points.iter().cycle().skip(1))
            .map(|(a,b)| a[0]*b[1] - a[1]*b[0]).sum();
        area.abs() > 0.001
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct OrnamentFrame {
    at: f64,
    angle: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    opacity: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    turn: Option<f64>,
}

fn connected_angle(a: f64, b: f64) -> bool {
    let difference = (a - b) / 360.0;
    (difference - difference.round()).abs() < 1e-8
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Ornament {
    kind: OrnamentKind,
    color: String,
    size: f64,
    frames: Vec<OrnamentFrame>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    parts: Vec<CutoutPart>,
}

fn valid_times(times: impl ExactSizeIterator<Item = f64>) -> bool {
    if !(2..=12).contains(&times.len()) { return false; }
    let mut previous = None;
    for at in times {
        if previous.map_or(at != 0.0, |last| at <= last) { return false; }
        previous = Some(at);
    }
    previous == Some(1.0)
}

impl Ornament {
    // A model may describe only the middle of a prop's timeline. Hold its supplied
    // first and last poses for the uncovered time. Imported files remain strict.
    fn fill_generated_holds(&mut self) {
        if self.frames.is_empty() || self.frames.len() > 12 { return; }
        for frame in &mut self.frames {
            if let Some(opacity) = &mut frame.opacity {
                if (-0.08..=1.08).contains(opacity) { *opacity = opacity.clamp(0.0, 1.0); }
            }
        }
        if self.frames.iter().any(|frame| !(0.0..=1.0).contains(&frame.at))
            || self.frames.windows(2).any(|frames| frames[0].at > frames[1].at) { return; }
        let mut first = self.frames[0].clone();
        let mut last = self.frames.last().unwrap().clone();
        let prepend = first.at > 0.0;
        let append = last.at < 1.0;
        if self.frames.len() + usize::from(prepend) + usize::from(append) > 12 { return; }
        if prepend { first.at = 0.0; self.frames.insert(0, first); }
        if append { last.at = 1.0; self.frames.push(last); }
    }

    fn closed(&self) -> bool {
        let (Some(first),Some(last))=(self.frames.first(),self.frames.last()) else { return false; };
        first.opacity.unwrap_or(1.0) == last.opacity.unwrap_or(1.0) &&
            (first.opacity.unwrap_or(1.0) == 0.0 || connected_angle(first.angle,last.angle)
                && connected_angle(first.turn.unwrap_or(0.0),last.turn.unwrap_or(0.0)))
    }

    fn validate(&self, state: &str, closes: bool) -> Result<bool,String> {
        if !hex_color(&self.color) || !(6.0..=16.0).contains(&self.size) {
            return Err(format!("{state} 外物的颜色须为 #RRGGBB，大小须为球径的 6% 至 16%。"));
        }
        if self.kind == OrnamentKind::Cutout {
            if !(1..=4).contains(&self.parts.len()) || !self.parts.iter().all(CutoutPart::valid) {
                return Err(format!("{state} 的原创剪影须有 1–4 个色块，每块用 3–12 个顶点围出轮廓，坐标限 0 至 16。"));
            }
        } else if !self.parts.is_empty() { return Err(format!("{state} 只有 cutout 原创剪影支持自绘色块。")); }
        if !valid_times(self.frames.iter().map(|f| f.at)) || self.frames.iter().any(|f|
            !(-720.0..=720.0).contains(&f.angle) || !(-720.0..=720.0).contains(&f.turn.unwrap_or(0.0))
            || !(0.0..=1.0).contains(&f.opacity.unwrap_or(1.0))) {
            return Err(format!("{state} 外物须有从 0 递增到 1 的 2 至 12 帧，角度在 ±720° 以内，透明度在 0 至 1。"));
        }
        if closes && !self.closed() {
            return Err(format!("{state} 外物在首尾要回到同一位置、朝向和透明度，允许绕行整圈或在隐去时复位。"));
        }
        Ok(self.frames.windows(2).any(|pair| {
            let (a,b) = (&pair[0],&pair[1]);
            let (a_alpha,b_alpha) = (a.opacity.unwrap_or(1.0),b.opacity.unwrap_or(1.0));
            a_alpha != b_alpha || (a_alpha > 0.0 || b_alpha > 0.0)
                && (a.angle != b.angle || a.turn.unwrap_or(0.0) != b.turn.unwrap_or(0.0))
        }))
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Scene {
    duration_ms: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    release_ms: Option<u32>,
    frames: Vec<Frame>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    ornaments: Vec<Ornament>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    layers: Vec<SurfaceLayer>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    split: Option<Split>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct BallShellMotion {
    format: String,
    version: u8,
    name: String,
    states: BTreeMap<String, Scene>,
}

impl BallShellMotion {
    pub(crate) fn is_static(&self) -> bool { self.states.is_empty() }

    pub(crate) fn validate(&self) -> Result<(), String> {
        if self.format != FORMAT || !matches!(self.version, 1..=3) { return Err(FORMAT_ERROR.into()); }
        if self.name.trim().is_empty() || self.name.chars().count() > 32 || self.name.chars().any(char::is_control) {
            return Err("球体动效名称须为 1 至 32 个可见字符。".into());
        }
        for (name, scene) in &self.states {
            if !SCENES.contains(&name.as_str()) { return Err("球体动效包含未知状态。".into()); }
            if scene.release_ms.is_some_and(|ms| self.version != 3 || name != "pressed" || !(1..=100).contains(&ms)) {
                return Err("松开回弹仅支持 v3 的 pressed 状态，时长为 1–100 毫秒。".into());
            }
            let max_ms = if name == "due" { 6000 } else { 8000 };
            if !(120..=max_ms).contains(&scene.duration_ms) { return Err(format!("{name} 的时长须为 120 至 {max_ms} 毫秒。")); }
            let frames = &scene.frames;
            if !valid_times(frames.iter().map(|frame| frame.at)) {
                return Err(format!("{name} 须有 2 至 12 个时刻，从 0 递增到 1。"));
            }
            for frame in frames {
                let (scale, lift, turn) = (frame.scale.unwrap_or(1.0), frame.lift.unwrap_or(0.0), frame.turn.unwrap_or(0.0));
                let max_lift = if self.version == 3 { 12. } else { 4. };
                if !(0.86..=1.0).contains(&scale) || lift.abs() > max_lift || !(-8.0..=8.0).contains(&turn) {
                    return Err(format!("{name} 的 scale 须在 0.86 至 1，lift 在 ±{max_lift}，turn 在 ±8。"));
                }
                if self.version == 1 && (frame.shift.is_some() || frame.scale_x.is_some() || frame.scale_y.is_some() || frame.easing.is_some() || !scene.ornaments.is_empty()) {
                    return Err("横移、横纵拉伸、分段缓动及球外物件需要球体动效版本 2。".into());
                }
                let (min_y,max_y) = if self.version == 3 { (0.72,1.15) } else { (0.88,1.08) };
                if !(-4.0..=4.0).contains(&frame.shift.unwrap_or(0.0)) ||
                    !(0.88..=1.08).contains(&frame.scale_x.unwrap_or(1.)) || !(min_y..=max_y).contains(&frame.scale_y.unwrap_or(1.)) {
                    return Err(format!("{name} 的 shift 须在 ±4，scaleX 在 0.88 至 1.08，scaleY 在 {min_y} 至 {max_y}。"));
                }
            }
            // 循环和到期提示首尾复位；按下或悬停可保持末帧，放开时由播放器恢复。
            let closes = !matches!(name.as_str(), "hover" | "pressed");
            if !frames[0].at_rest() || (closes && !frames.last().unwrap().at_rest()) {
                return Err(format!("{name} 的首帧须为原位；除悬停和按下外，末帧也须回到原位。"));
            }
            if self.version != 3 && !scene.layers.is_empty() { return Err("球面图层需要动效版本 3。".into()); }
            if self.version != 3 && scene.split.is_some() { return Err("整球分片需要动效版本 3。".into()); }
            if self.version == 3 && !scene.ornaments.is_empty() { return Err("版本 3 支持整球形变和球面图层。".into()); }
            if scene.layers.len() > 6 { return Err(format!("{name} 最多支持 6 个球面图层。")); }
            if scene.ornaments.len() > 3 { return Err(format!("{name} 最多支持 3 个球外物件。")); }
            let mut moves = frames.iter().any(|frame| !frame.at_rest());
            for ornament in &scene.ornaments { moves |= ornament.validate(name, closes)?; }
            for layer in &scene.layers { moves |= layer.validate(name, closes)?; }
            if let Some(split) = &scene.split { moves |= split.validate(name, closes)?; }
            if !moves { return Err(format!("{name} 缺少可播放的形变。")); }
        }
        if self.version >= 2 && serde_json::to_vec(self).map_err(|_|FORMAT_ERROR)?.len() > FILE_LIMIT {
            return Err("球体动效插件最大为 64 KiB。".into());
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct BallShellPlugin {
    id: String,
    motion: BallShellMotion,
}

static BUILTINS: LazyLock<Vec<BallShellPlugin>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../src/ball-shell-presets.json")).expect("valid built-in shell catalog")
});
static RETIRED: LazyLock<Vec<BallShellPlugin>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../src/ball-shell-retired.json")).expect("valid retired shell catalog")
});

fn personal_id(id: &str) -> bool { id.starts_with("user-") && id_is_valid(id) }

pub(crate) fn validate_library(settings: &Settings) -> Result<(), String> {
    let mut ids = HashSet::new();
    for plugin in &settings.ball_shell_plugins {
        if !personal_id(&plugin.id) || !ids.insert(&plugin.id) { return Err("球体插件标识无效或重复。".into()); }
        plugin.motion.validate()?;
    }
    let mut hidden = HashSet::new();
    for id in &settings.hidden_ball_shells {
        if !hidden.insert(id) || !BUILTINS.iter().chain(RETIRED.iter()).any(|entry| entry.id == *id) {
            return Err("已移除的内置球体动效标识无效或重复。".into());
        }
    }
    if let Some(id) = &settings.active_ball_shell {
        if hidden.contains(id) || (!ids.contains(id) && !BUILTINS.iter().chain(RETIRED.iter()).any(|p| p.id == *id)) {
            return Err("找不到当前球体动效。".into());
        }
    }
    Ok(())
}

pub(crate) fn apply(settings: &mut Settings, id: Option<String>, motion: Option<BallShellMotion>) -> Result<bool, String> {
    // 保存与应用在同一笔仓库变更中完成，重复导入同一作品时复用原条目。
    let mut selected = id;
    if let Some(motion) = motion {
        motion.validate()?;
        let id = selected.as_deref().filter(|id| personal_id(id)).ok_or("缺少有效的个人插件标识。")?;
        if let Some(existing) = BUILTINS.iter().chain(settings.ball_shell_plugins.iter()).find(|entry| entry.motion == motion) {
            selected = Some(existing.id.clone());
            // 重新导入并应用被移除的内置作品，只恢复该作品。
            settings.hidden_ball_shells.retain(|id| id != &existing.id);
        } else {
            if settings.ball_shell_plugins.iter().any(|entry| entry.id == id) { return Err("插件标识已被占用，请重新应用。".into()); }
            settings.ball_shell_plugins.push(BallShellPlugin { id: id.to_owned(), motion });
        }
    } else if let Some(id) = &selected {
        if settings.hidden_ball_shells.contains(id) || (settings.active_ball_shell.as_ref() != Some(id)
            && !BUILTINS.iter().chain(settings.ball_shell_plugins.iter()).any(|entry| entry.id == *id)) {
            return Err("找不到选定的球体动效，请重新选择。".into());
        }
    }
    let changed = settings.active_ball_shell != selected;
    settings.active_ball_shell = selected;
    Ok(changed)
}

pub(crate) fn remove(settings: &mut Settings, id: &str) -> Result<bool, String> {
    if let Some(index) = settings.ball_shell_plugins.iter().position(|entry| entry.id == id) {
        settings.ball_shell_plugins.remove(index);
    } else if BUILTINS.iter().any(|entry| entry.id == id) {
        if settings.hidden_ball_shells.iter().any(|hidden| hidden == id) { return Ok(false); }
        settings.hidden_ball_shells.push(id.to_owned());
    } else if !(settings.active_ball_shell.as_deref() == Some(id) && RETIRED.iter().any(|entry| entry.id == id)) {
        return Err("找不到要移除的球体动效。".into());
    }
    if settings.active_ball_shell.as_deref() == Some(id) { settings.active_ball_shell = None; }
    Ok(true)
}

pub(crate) fn parse(bytes: &[u8]) -> Result<BallShellMotion, String> {
    let motion = decode(bytes)?;
    motion.validate()?;
    Ok(motion)
}

fn decode(bytes: &[u8]) -> Result<BallShellMotion, String> {
    if bytes.len() > FILE_LIMIT { return Err("球体动效插件最大为 64 KiB。".into()); }
    let motion: BallShellMotion = serde_json::from_slice(bytes).map_err(|_| FORMAT_ERROR)?;
    if motion.version == 1 && bytes.len() > V1_FILE_LIMIT { return Err("v1 球体动效插件最大为 16 KiB。".into()); }
    Ok(motion)
}

// Generated scripts occasionally put a new pose at the exact end of a hold.
// Keep the authored order and give those poses time inside the neighboring interval.
fn spaced_times(times: impl Iterator<Item=f64>) -> Option<Vec<f64>> {
    let mut times: Vec<_> = times.collect();
    if !(2..=12).contains(&times.len()) || times[0]!=0.0 || times.last()!=Some(&1.0)
        || times.windows(2).any(|w|w[0]>w[1]) || !times.windows(2).any(|w|w[0]==w[1]) { return None; }
    let mut start=0;
    while start<times.len() {
        let at=times[start];
        let count=times[start..].iter().take_while(|v|**v==at).count();
        let end=start+count;
        if count>1 {
            let next=if end<times.len(){times[end]}else{at};
            let previous=if start>0{times[start-1]}else{at};
            let width=if end<times.len(){next-at}else{at-previous};
            let step=(width / count as f64).min(0.04);
            for (k,t) in times[start..end].iter_mut().enumerate() {
                *t=if at==1.0 { at-(count-1-k) as f64*step } else { at+k as f64*step };
            }
        }
        start=end;
    }
    Some(times)
}

// Convert a whole track only when its last sample is exactly the declared
// duration in seconds or milliseconds. Mixed units and descending times stay invalid.
fn generated_time_unit(times: impl Iterator<Item=f64>, duration_ms: u32) -> Option<f64> {
    let mut values = times.peekable();
    if values.peek() != Some(&0.0) { return None; }
    let mut end = 0.0;
    for at in values {
        if at < end { return None; }
        end = at;
    }
    let millis = f64::from(duration_ms);
    (end > 1.0 && (end == millis || (end - millis / 1000.0).abs() < 1e-8)).then_some(end)
}

pub(crate) fn parse_generated(bytes: &[u8]) -> Result<BallShellMotion, String> {
    let mut motion = decode(bytes)?;
    if motion.validate().is_ok() { return Ok(motion); }
    for (name, scene) in &mut motion.states {
        let closes = !matches!(name.as_str(),"hover"|"pressed");
        // All v3 layer and shell timelines share one clock. Preserve authored cues.
        if motion.version == 3 {
            if let Some(unit) = generated_time_unit(scene.frames.iter().map(|f| f.at), scene.duration_ms) {
                for frame in &mut scene.frames { frame.at /= unit; }
            }
            for layer in &mut scene.layers { layer.normalize_generated(scene.duration_ms); }
            if let Some(split) = &mut scene.split { split.normalize_generated(scene.duration_ms); }
        }
        if motion.version == 2 {
            if let Some(unit) = generated_time_unit(scene.frames.iter().map(|f| f.at), scene.duration_ms) {
                for frame in &mut scene.frames { frame.at /= unit; }
            }
            // Providers sometimes use a fraction for size, then return normal percent for the next actor.
            for actor in &mut scene.ornaments {
                if (0.06..=0.16).contains(&actor.size) { actor.size *= 100.0; }
                if (3.0..=40.0).contains(&actor.size) { actor.size = actor.size.clamp(6.0,16.0); }
                if let Some(unit) = generated_time_unit(actor.frames.iter().map(|f| f.at), scene.duration_ms) {
                    for frame in &mut actor.frames { frame.at /= unit; }
                }
                actor.fill_generated_holds();
                if let Some(times)=spaced_times(actor.frames.iter().map(|f|f.at)) {
                    for (frame,at) in actor.frames.iter_mut().zip(times) { frame.at=at; }
                }
            }
            // An idle scene has a shared clock. Preserve the relative beats when a
            // generated loop slightly exceeds the supported playback duration.
            if name == "idle" && (8001..=16000).contains(&scene.duration_ms)
                && valid_times(scene.frames.iter().map(|f|f.at))
                && scene.ornaments.iter().all(|o|valid_times(o.frames.iter().map(|f|f.at))) {
                scene.duration_ms = 8000;
            }
        }
        let frames = &mut scene.frames;
        if let Some(times)=spaced_times(frames.iter().map(|f|f.at)) {
            for (frame,at) in frames.iter_mut().zip(times) { frame.at=at; }
        }
        if !valid_times(frames.iter().map(|frame| frame.at)) { continue; }

        // Fit a slightly oversized generated curve as one unit. Scaling every
        // keyframe on that axis preserves direction, extrema and their timing.
        let max_lift = frames.iter().filter_map(|f|f.lift).map(f64::abs).fold(0.0,f64::max);
        let max_shift = frames.iter().filter_map(|f|f.shift).map(f64::abs).fold(0.0,f64::max);
        let max_turn = frames.iter().filter_map(|f|f.turn).map(f64::abs).fold(0.0,f64::max);
        let max_shrink = frames.iter().filter_map(|f|f.scale).map(|s|1.0-s).fold(0.0,f64::max);
        for frame in &mut *frames {
            if matches!(motion.version, 2 | 3) {
                if max_shift > 4.0 && max_shift <= 12.0 {
                    frame.shift = frame.shift.map(|v| (v / max_shift * 4.0).clamp(-4.0, 4.0));
                }
                let sy_bounds = if motion.version == 3 { 72.0..=115.0 } else { 88.0..=108.0 };
                if let Some(sx) = &mut frame.scale_x {
                    if (88.0..=108.0).contains(sx) { *sx /= 100.0; }
                }
                if let Some(sy) = &mut frame.scale_y {
                    if sy_bounds.contains(sy) { *sy /= 100.0; }
                }
            }
            let lift_limit = if motion.version == 3 { 12.0 } else { 4.0 };
            if max_lift>lift_limit && max_lift<=lift_limit*2.0 {
                frame.lift = frame.lift.map(|v|(v/max_lift*lift_limit).clamp(-lift_limit,lift_limit));
            }
            if max_turn>8.0 && max_turn<=16.0 {
                frame.turn = frame.turn.map(|v|(v/max_turn*8.0).clamp(-8.0,8.0));
            }
            if max_shrink>0.14 && max_shrink<=0.28 {
                frame.scale = frame.scale.map(|v| if v<1.0 {(1.0-(1.0-v)/max_shrink*0.14).max(0.86)} else {v});
            }
        }

        // Interaction can hold its final pose. A loop or one-shot alarm needs
        // time to travel home, so keep the old final pose and add a return leg.
        let enter = motion.version != 3 && !frames[0].at_rest();
        let leave = motion.version != 3 && closes && (!frames.last().unwrap().at_rest() || scene.ornaments.iter().any(|actor|!actor.closed()));
        if (enter || leave) && frames.len() + usize::from(enter) + usize::from(leave) <= 12 {
            let settle=(180.0 / f64::from(scene.duration_ms.max(1))).clamp(0.15,0.30);
            let start = if enter { settle } else { 0.0 };
            let end = if leave { 1.0-settle } else { 1.0 };
            for frame in &mut *frames { frame.at=start + frame.at*(end-start); }
            if enter { frames.insert(0, Frame::default()); }
            if leave { frames.push(Frame {at:1.0,..Frame::default()}); }
            else { frames.last_mut().unwrap().at = 1.0; }
            // Keep cues on the shared clock. A newly added closing leg takes the shortest
            // way to the starting bearing, with the original color and ending opacity.
            for actor in &mut scene.ornaments {
                if !valid_times(actor.frames.iter().map(|f|f.at)) { continue; }
                let mut home=actor.frames[0].clone();
                let last=actor.frames.last().unwrap();
                let nearest=|initial:f64,from:f64| {
                    let turns=((from-initial)/360.0).round();
                    initial+360.0*turns.clamp(((-720.0-initial)/360.0).ceil(),((720.0-initial)/360.0).floor())
                };
                if !(-720.0..=720.0).contains(&home.angle) || !(-720.0..=720.0).contains(&home.turn.unwrap_or(0.0)) { continue; }
                home.at=1.0;
                home.angle=nearest(home.angle,last.angle);
                if home.turn.is_some() || last.turn.is_some() {
                    home.turn=Some(nearest(home.turn.unwrap_or(0.0),last.turn.unwrap_or(0.0)));
                }
                if leave && !actor.closed() && actor.frames.len()==12 { continue; }
                for f in &mut actor.frames { f.at=start + f.at*(end-start); }
                actor.frames[0].at=0.0;
                if leave && actor.frames.len()<12 { actor.frames.push(home); }
                else { actor.frames.last_mut().unwrap().at=1.0; }
            }
        }
    }
    motion.validate()?;
    Ok(motion)
}

#[tauri::command]
pub(crate) async fn import_ball_shell(window: WebviewWindow) -> Result<Option<BallShellMotion>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(path) = crate::native_io::choose_ball_shell(crate::ball_design::owner(&window)?, None)? else { return Ok(None) };
        let file = File::open(path).map_err(|_| "无法打开球体插件文件。")?;
        if !file.metadata().map_err(|_| "无法检查球体插件文件。")?.is_file() { return Err("请选择球体动效 JSON 文件。".into()); }
        let mut bytes = Vec::new();
        file.take((FILE_LIMIT + 1) as u64).read_to_end(&mut bytes).map_err(|_| "读取球体动效失败。")?;
        parse(&bytes).map(Some)
    }).await.map_err(|_| "无法导入球体动效。".to_string())?
}

#[tauri::command]
pub(crate) async fn export_ball_shell(window: WebviewWindow, motion: BallShellMotion) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let owner = crate::ball_design::owner(&window)?;
        motion.validate()?;
        let Some(path) = crate::native_io::choose_ball_shell(owner, Some("球体动效.json"))? else { return Ok(None) };
        let directory = path.parent().ok_or("无法确定导出目录。")?;
        let mut file = tempfile::NamedTempFile::new_in(directory).map_err(|_| "无法新建插件文件。")?;
        let bytes = serde_json::to_vec(&motion).map_err(|_| FORMAT_ERROR)?;
        file.write_all(&bytes).and_then(|_| file.as_file().sync_all()).map_err(|_| "未能完整写入球体插件。")?;
        file.persist_noclobber(&path).map_err(|_| "无法保存球体插件，请换一个文件名或目录。")?;
        Ok(Some(path.to_string_lossy().into_owned()))
    }).await.map_err(|_| "无法导出球体动效。".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    #[test]
    fn v3_preserves_layer_artwork_and_accepts_whole_shell_motion() {
        for id in ["raking-light", "soft-landing", "ink-diffusion", "split-register"] {
            let plugin = BUILTINS.iter().find(|p| p.id == id).unwrap();
            let bytes = serde_json::to_vec(&plugin.motion).unwrap();
            assert_eq!(parse(&bytes).unwrap(), plugin.motion);
            assert_eq!(parse_generated(&bytes).unwrap(), plugin.motion);
        }
        let landing = &BUILTINS.iter().find(|p| p.id == "soft-landing").unwrap().motion;
        let mut downgraded = landing.clone();
        downgraded.version = 2;
        assert!(downgraded.validate().is_err());
        let mut oversized = landing.clone();
        oversized.states.get_mut("idle").unwrap().frames[1].lift = Some(12.1);
        assert!(oversized.validate().is_err());
        let value = json!({"name":"刻线","format":FORMAT,"version":3,"states":{"idle":{"durationMs":2400,
            "frames":[{"at":0},{"at":1}],"layers":[{"kind":"contour","color":"#448877","width":4,
            "points":[[10,70],[25,18],[72,52]],"frames":[{"at":0,"reveal":0},{"at":0.4,"reveal":1},{"at":1,"reveal":0}]}]}}});
        let bytes = |v: &Value| serde_json::to_vec(v).unwrap();
        assert!(parse(&bytes(&value)).is_ok());
        for (path, invalid) in [
            ("/version",json!(2)), ("/states/idle/layers/0/kind",json!("external")),
            ("/states/idle/layers/0/points",json!([[1,2],[1,2],[1,2]])),
            ("/states/idle/layers/0/points/1/0",json!(110)),
            ("/states/idle/layers/0/width",json!(28)),
            ("/states/idle/layers/0/color",json!("url(abc)")),
            ("/states/idle/layers/0/frames/1/at",json!(1.1)),
            ("/states/idle/layers/0/frames/1/reveal",json!(2)),
            ("/states/idle/layers/0/frames/2/reveal",json!(1)),
        ] {
            let mut bad = value.clone();
            *bad.pointer_mut(path).unwrap() = invalid;
            assert!(parse(&bytes(&bad)).is_err(), "{path}");
        }
        let mut generated = value.clone();
        generated["states"]["idle"]["layers"][0]["frames"][1]["at"] = json!(960);
        generated["states"]["idle"]["layers"][0]["frames"][2]["at"] = json!(2400);
        assert_eq!(parse_generated(&bytes(&generated)).unwrap(), parse(&bytes(&value)).unwrap());
        let mut excess = value.clone();
        excess["states"]["idle"]["layers"] = json!(vec![&value["states"]["idle"]["layers"][0]; 7]);
        assert!(parse(&bytes(&excess)).is_err());
        let mut static_hidden = value.clone();
        static_hidden["states"]["idle"]["layers"][0]["frames"] = json!([{"at":0,"opacity":0},{"at":1,"opacity":0,"x":80}]);
        assert!(parse(&bytes(&static_hidden)).is_err());
    }

    #[test]
    fn generated_v3_repairs_main_track_with_v3_bounds() {
        let value = json!({"format":FORMAT,"name":"轻微越界","version":3,"states":{"idle":{
            "durationMs":2400,"frames":[{"at":0},{"at":0.5,"lift":12.5,"turn":9,"scale":0.8},{"at":1}]}}});
        let bytes = serde_json::to_vec(&value).unwrap();
        assert!(parse(&bytes).is_err());
        let fixed = parse_generated(&bytes).unwrap();
        let frame = &fixed.states["idle"].frames[1];
        assert_eq!((frame.lift, frame.turn, frame.scale), (Some(12.0), Some(8.0), Some(0.86)));
        assert!(parse(&serde_json::to_vec(&fixed).unwrap()).is_ok());

        let mut excessive = value;
        excessive["states"]["idle"]["frames"][1]["lift"] = json!(24.1);
        assert!(parse_generated(&serde_json::to_vec(&excessive).unwrap()).is_err());
    }

    #[test]
    fn split_artwork_respects_version_bounds_and_return_pose() {
        let item = BUILTINS.iter().find(|p| p.id == "split-register").unwrap();
        let source = serde_json::to_value(&item.motion).unwrap();
        for (pointer, value) in [
            ("/version",json!(2)),
            ("/states/idle/split/axis",json!("curve")),
            ("/states/idle/split/frames/0",json!({"at":0,"gap":2})),
            ("/states/idle/split/frames/9",json!({"at":1,"slide":2})),
            ("/states/hover/split/frames/2",json!({"at":0.8,"gap":15})),
            ("/states/hover/split/frames/2",json!({"at":0.8,"slide":11})),
            ("/states/hover/split/frames/2",json!({"at":0.8,"fold":50})),
        ] {
            let mut invalid = source.clone();
            *invalid.pointer_mut(pointer).unwrap() = value;
            assert!(parse(&serde_json::to_vec(&invalid).unwrap()).is_err(), "{pointer}");
        }
        let mut timed = source.clone();
        timed["states"]["hover"]["split"]["frames"] = json!([{"at":0},{"at":480,"gap":8}]);
        let bytes = serde_json::to_vec(&timed).unwrap();
        assert!(parse(&bytes).is_err());
        assert!(parse_generated(&bytes).is_ok());
    }

    #[test]
    fn release_is_a_short_opt_in_for_pressed_only() {
        let mut value = json!({"format":FORMAT,"name":"回稳","version":3,"states":{"pressed":{
            "durationMs":130, "frames":[{"at":0},{"at":1,"scale":0.95}], "releaseMs":95}}});
        let accepts = |v:&Value| parse(&serde_json::to_vec(v).unwrap()).is_ok();
        assert!(accepts(&value));
        for invalid in [0,101] {
            value["states"]["pressed"]["releaseMs"] = json!(invalid);
            assert!(!accepts(&value));
        }
        value["states"]["pressed"]["releaseMs"] = json!(95);
        value["version"] = json!(2);
        assert!(!accepts(&value));
        value["version"] = json!(3);
        value["states"] = json!({"hover":value["states"]["pressed"]});
        assert!(!accepts(&value));
    }

    #[test]
    fn generated_fill_accepts_only_redundant_reveal_and_import_remains_strict() {
        for kind in ["wash","facet"] {
            let layer = json!({"kind":kind,"color":"#716E74","points":[[14,48],[46,22],[63,74]],
                "frames":[{"at":0,"opacity":0},{"at":0.4,"opacity":0.55,"x":7},{"at":1,"opacity":0}]});
            let source = json!({"format":FORMAT,"version":3,"name":"薄雾","states":{"idle":{
                "durationMs":1400,"frames":[{"at":0},{"at":1}],"layers":[layer]}}});
            let mut redundant = source.clone();
            for (i,reveal) in [0,1,0].into_iter().enumerate() {
                redundant["states"]["idle"]["layers"][0]["frames"][i]["reveal"] = json!(reveal);
            }
            let bytes = |v: &Value|serde_json::to_vec(v).unwrap();
            assert!(parse(&bytes(&redundant)).is_err());
            assert_eq!(parse_generated(&bytes(&redundant)).unwrap(),parse(&bytes(&source)).unwrap());
            for invalid in [0.,0.45,1.4] {
                redundant["states"]["idle"]["layers"][0]["frames"][1]["reveal"]=json!(invalid);
                assert!(parse_generated(&bytes(&redundant)).is_err());
            }
        }
    }

    #[test]
    fn v2_scene_keeps_the_actors_and_outgoing_easing_on_round_trip() {
        let theater = RETIRED.iter().find(|entry| entry.id == "clockwork-theatre").unwrap();
        let bytes = serde_json::to_vec(&theater.motion).unwrap();
        assert_eq!(parse(&bytes).unwrap(), theater.motion);
        let raw: Value = serde_json::from_slice(&bytes).unwrap();
        for (pointer, bad) in [
            ("/version", json!(1)), ("/states/idle/frames/1/shift", json!(4.1)),
            ("/states/idle/frames/2/scaleX", json!(1.09)), ("/states/idle/frames/1/easing", json!("bounce")),
            ("/states/idle/ornaments/0/kind", json!("script")), ("/states/idle/ornaments/0/color", json!("url(x)")),
            ("/states/idle/ornaments/0/size", json!(40)), ("/states/idle/ornaments/0/frames/0/at", json!(0.1)),
            ("/states/idle/ornaments/0/frames/0/angle", json!(800)), ("/states/idle/ornaments/0/frames/0/opacity", json!(-1)),
            ("/states/idle/ornaments/0/frames/0/turn", json!(41)),
        ] {
            let mut invalid = raw.clone();
            let (parent, key) = pointer.rsplit_once('/').unwrap();
            invalid.pointer_mut(parent).unwrap()[key] = bad;
            assert!(parse(&serde_json::to_vec(&invalid).unwrap()).is_err(), "{pointer}");
        }
        let mut neutral = raw;
        let scene = &mut neutral["states"]["idle"];
        scene["frames"] = json!([{"at":0},{"at":1}]);
        scene["ornaments"] = json!([{"kind":"lantern","color":"#D4AB33","size":15,
            "frames":[{"at":0,"angle":32},{"at":1,"angle":32}]}]);
        assert!(parse(&serde_json::to_vec(&neutral).unwrap()).is_err());
        neutral["states"]["idle"]["ornaments"][0]["frames"][1]["angle"] = json!(392);
        assert!(parse(&serde_json::to_vec(&neutral).unwrap()).is_ok());
    }

    #[test]
    fn generated_non_neutral_start_and_finish_keep_the_choreography() {
        let example = json!({"name":"夜航","format":FORMAT,"version":2,"states":{"idle":{"durationMs":1800,
            "frames":[{"at":0,"lift":-2},{"at":0.5,"shift":3,"scaleY":0.96},{"at":1,"lift":-2,"turn":4}]}}});
        let bytes = serde_json::to_vec(&example).unwrap();
        assert!(parse(&bytes).is_err());
        let fixed = parse_generated(&bytes).unwrap();
        let frames = &fixed.states["idle"].frames;
        assert_eq!(frames.len(), 5);
        assert!(frames[0].at_rest() && frames[4].at_rest());
        assert_eq!((frames[1].lift, frames[2].shift, frames[3].turn), (Some(-2.0),Some(3.0),Some(4.0)));
        assert!(parse(&serde_json::to_vec(&fixed).unwrap()).is_ok());
    }

    #[test]
    fn personal_cutout_supports_a_new_silhouette_without_external_assets() {
        let owl = json!({"kind":"cutout","size":16,"color":"#BC6A67","parts":[
            {"points":[[1,1],[7,4],[14,1],[13,11],[8,15],[2,11]]},
            {"points":[[5,7],[10,7],[8,10]],"color":"#EBC85B"}],
            "frames":[{"at":0,"angle":40},{"at":1,"angle":400}]});
        let mut doc = json!({"name":"夜枭","format":FORMAT,"version":2,"states":{"idle":{"durationMs":4000,
            "frames":[{"at":0},{"at":1}],"ornaments":[owl]}}});
        let bytes=serde_json::to_vec(&doc).unwrap();
        let parsed = parse(&bytes).unwrap();
        let expected: Vec<CutoutPart> = serde_json::from_value(owl["parts"].clone()).unwrap();
        assert_eq!(parsed.states["idle"].ornaments[0].parts, expected);
        assert_eq!(parse(&serde_json::to_vec(&parsed).unwrap()).unwrap(), parsed);
        let actor=&mut doc["states"]["idle"]["ornaments"][0];
        for bad in [json!([]), json!([{"points":[[1,2],[1,4],[1,6]]}]),json!([{"points":[[99,0],[2,0],[0,2]]}]),
            json!([{"points":[[0,0],[2,0],[0,2]],"color":"url(abc)"}])] {
            actor["parts"]=bad;
            let shape: Ornament=serde_json::from_value(actor.clone()).unwrap();
            assert!(shape.validate("idle",true).is_err());
        }
    }

    #[test]
    fn generated_ornament_units_and_sideways_path_stay_in_the_same_proportions() {
        let mut value = serde_json::to_value(&RETIRED.iter().find(|p| p.id == "paper-airmail").unwrap().motion).unwrap();
        let scene=&mut value["states"]["idle"];
        scene["ornaments"][0]["size"]=json!(3.5);
        scene["ornaments"][1]["size"]=json!(0.14);
        scene["ornaments"][2]["size"]=json!(30.0);
        scene["frames"][2]["shift"]=json!(12);
        scene["frames"][3]["shift"]=json!(6);
        scene["frames"][3]["scaleX"]=json!(104);
        let raw=serde_json::to_vec(&value).unwrap();
        assert!(parse(&raw).is_err());
        let fixed=parse_generated(&raw).unwrap();
        let scene=&fixed.states["idle"];
        assert_eq!(scene.ornaments.iter().map(|p|p.size.round()).collect::<Vec<_>>(),vec![6.0,14.0,16.0]);
        assert_eq!(scene.frames[2].shift,Some(4.0));
        assert_eq!(scene.frames[3].shift,Some(2.0));
        assert_eq!(scene.frames[3].scale_x,Some(1.04));
    }

    #[test]
    fn generated_timelines_can_use_elapsed_time_when_the_whole_track_matches_duration() {
        let value = json!({"format":FORMAT,"version":2,"name":"轨道","states":{"idle":{"durationMs":6000,
            "frames":[{"at":0},{"at":3,"shift":2},{"at":6}],
            "ornaments":[{"kind":"comet","size":14,"color":"#116699",
              "frames":[{"at":0,"angle":0},{"at":1500,"angle":90},{"at":6000,"angle":360}]}]}}});
        let bytes = serde_json::to_vec(&value).unwrap();
        assert!(parse(&bytes).is_err());
        let scene = &parse_generated(&bytes).unwrap().states["idle"];
        assert_eq!(scene.frames[1].at, 0.5);
        assert_eq!(scene.ornaments[0].frames[1].at, 0.25);
        assert_eq!(generated_time_unit([0.0, 2.0, 1.0, 6.0].into_iter(),6000), None);
        assert_eq!(generated_time_unit([0.0, 1.2].into_iter(),6000), None);

        let mut long = value;
        let idle = &mut long["states"]["idle"];
        idle["durationMs"] = json!(12000);
        idle["frames"] = json!([{"at":0},{"at":0.5,"shift":2},{"at":1}]);
        idle["ornaments"][0]["frames"] = json!([{"at":0,"angle":0},{"at":0.25,"angle":90},{"at":1,"angle":360}]);
        let bytes = serde_json::to_vec(&long).unwrap();
        assert!(parse(&bytes).is_err());
        let scene = &parse_generated(&bytes).unwrap().states["idle"];
        assert_eq!(scene.duration_ms, 8000);
        assert_eq!(scene.ornaments[0].frames[1].at, 0.25);
    }

    #[test]
    fn generated_recipient_holds_its_pose_until_the_loop_edge() {
        let mut doc = serde_json::to_value(&RETIRED.iter().find(|p| p.id == "paper-airmail").unwrap().motion).unwrap();
        doc["states"]["idle"]["ornaments"][1]["frames"] = json!([{"at":0.4,"angle":62,"opacity":1.04}]);
        let bytes = serde_json::to_vec(&doc).unwrap();
        assert!(parse(&bytes).is_err());
        let motion = parse_generated(&bytes).unwrap();
        let frames = &motion.states["idle"].ornaments[1].frames;
        assert_eq!(frames.iter().map(|f|f.at).collect::<Vec<_>>(), vec![0.0,0.4,1.0]);
        assert!(frames.iter().all(|f|f.angle==62.0 && f.opacity==Some(1.0)));
        assert_eq!(parse(&serde_json::to_vec(&motion).unwrap()).unwrap(), motion);
    }

    #[test]
    fn generated_loop_rejoins_its_first_pose_and_keeps_shared_cues() {
        let input=json!({"format":FORMAT,"version":2,"name":"投递","states":{"idle":{"durationMs":2400,
            "frames":[{"at":0},{"at":0.5,"shift":2},{"at":0.5,"shift":1},{"at":1}],
            "ornaments":[{"kind":"plane","size":15,"color":"#447E96",
              "frames":[{"at":0,"angle":0},{"at":0.5,"angle":35},{"at":1,"angle":75}]},
              {"kind":"envelope","size":12,"color":"#B68652",
              "frames":[{"at":0,"angle":300},{"at":0.5,"angle":315},{"at":1,"angle":335}]}]}}});
        let bytes=serde_json::to_vec(&input).unwrap();
        assert!(parse(&bytes).is_err());
        let motion=parse_generated(&bytes).unwrap();
        let scene=&motion.states["idle"];
        assert!(scene.frames[1].at<scene.frames[2].at);
        for actor in &scene.ornaments {
            assert!(actor.closed());
            assert_eq!(actor.frames[1].at,scene.frames[1].at);
        }
        assert_eq!(parse(&serde_json::to_vec(&motion).unwrap()).unwrap(),motion);
    }

    #[test]
    fn ball_shell_catalog_round_trips_and_rejects_content_or_unplayable_frames() {
        for entry in BUILTINS.iter().chain(RETIRED.iter()) {
            let bytes = serde_json::to_vec(&entry.motion).unwrap();
            assert_eq!(parse(&bytes).unwrap(), entry.motion);
        }
        let valid = serde_json::to_value(&BUILTINS.iter().find(|p| p.id == "paper-breath").unwrap().motion).unwrap();
        for (pointer, bad) in [
            ("/format", json!("edgenote.ball-design")), ("/states/idle/durationMs", json!(60)),
            ("/states/idle/frames/0/at", json!(0.1)), ("/states/idle/frames/1/scale", json!(1.4)),
            ("/states/idle/frames/2", json!({"at":1,"lift":2})),
        ] {
            let mut value = valid.clone();
            *value.pointer_mut(pointer).unwrap() = bad;
            assert!(parse(&serde_json::to_vec(&value).unwrap()).is_err(), "{pointer}");
        }
        for (key, bad) in [("layers", json!([])), ("motionMix", json!({})), ("script", json!("invalid"))] {
            let mut value = valid.clone();
            value[key] = bad;
            assert!(parse(&serde_json::to_vec(&value).unwrap()).is_err(), "{key}");
        }
        let mut value: Value = valid;
        value["states"]["overdue"] = value["states"]["idle"].clone();
        assert!(parse(&serde_json::to_vec(&value).unwrap()).is_err());
        assert!(parse(&vec![b' '; FILE_LIMIT + 1]).is_err());
    }
}
