use crate::{ball_design::id_is_valid, storage::Settings};
use serde::{Deserialize, Serialize};
use std::{collections::{BTreeMap, HashSet}, fs::File, io::{Read, Write}, sync::LazyLock};
use tauri::WebviewWindow;

const FORMAT: &str = "edgenote.ball-shell-motion";
const FILE_LIMIT: usize = 16 * 1024;
const FORMAT_ERROR: &str = "请选择球体动效插件 JSON（edgenote.ball-shell-motion，版本 1）。";
const SCENES: &[&str] = &["idle", "empty", "upcoming", "hover", "pressed", "focus", "deadline", "due"];

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Frame {
    at: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    scale: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    lift: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    turn: Option<f64>,
}

impl Frame {
    fn transform(&self) -> (f64, f64, f64) {
        (self.scale.unwrap_or(1.0), self.lift.unwrap_or(0.0), self.turn.unwrap_or(0.0))
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Scene {
    duration_ms: u32,
    frames: Vec<Frame>,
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
        if self.format != FORMAT || self.version != 1 { return Err(FORMAT_ERROR.into()); }
        if self.name.trim().is_empty() || self.name.chars().count() > 32 || self.name.chars().any(char::is_control) {
            return Err("球体动效名称须为 1 至 32 个可见字符。".into());
        }
        for (name, scene) in &self.states {
            if !SCENES.contains(&name.as_str()) { return Err("球体动效包含未知状态。".into()); }
            let max_ms = if name == "due" { 6000 } else { 8000 };
            if !(120..=max_ms).contains(&scene.duration_ms) { return Err(format!("{name} 的时长须为 120 至 {max_ms} 毫秒。")); }
            let frames = &scene.frames;
            if !(2..=12).contains(&frames.len()) || frames[0].at != 0.0 || frames.last().unwrap().at != 1.0
                || frames.windows(2).any(|pair| pair[0].at >= pair[1].at) {
                return Err(format!("{name} 须有 2 至 12 个时刻，从 0 递增到 1。"));
            }
            for frame in frames {
                let (scale, lift, turn) = frame.transform();
                if !(0.86..=1.0).contains(&scale) || !(-4.0..=4.0).contains(&lift) || !(-8.0..=8.0).contains(&turn) {
                    return Err(format!("{name} 的 scale 须在 0.86 至 1，lift 在 -4 至 4，turn 在 -8 至 8。"));
                }
            }
            // 循环和到期提示首尾复位；按下或悬停可保持末帧，放开时由播放器恢复。
            let neutral = (1.0, 0.0, 0.0);
            if frames[0].transform() != neutral || (!matches!(name.as_str(), "hover" | "pressed") && frames.last().unwrap().transform() != neutral) {
                return Err(format!("{name} 的首帧须为原位；除悬停和按下外，末帧也须回到原位。"));
            }
            if frames.iter().all(|frame| frame.transform() == neutral) { return Err(format!("{name} 缺少可播放的形变。")); }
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

fn personal_id(id: &str) -> bool { id.starts_with("user-") && id_is_valid(id) }

pub(crate) fn validate_library(settings: &Settings) -> Result<(), String> {
    let mut ids = HashSet::new();
    for plugin in &settings.ball_shell_plugins {
        if !personal_id(&plugin.id) || !ids.insert(&plugin.id) { return Err("球体插件标识无效或重复。".into()); }
        plugin.motion.validate()?;
    }
    if let Some(id) = &settings.active_ball_shell {
        if !ids.contains(id) && !BUILTINS.iter().any(|p| p.id == *id) { return Err("找不到当前球体动效。".into()); }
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
        } else {
            if settings.ball_shell_plugins.iter().any(|entry| entry.id == id) { return Err("插件标识已被占用，请重新应用。".into()); }
            settings.ball_shell_plugins.push(BallShellPlugin { id: id.to_owned(), motion });
        }
    } else if let Some(id) = &selected {
        if !BUILTINS.iter().chain(settings.ball_shell_plugins.iter()).any(|entry| entry.id == *id) {
            return Err("找不到选定的球体动效，请重新选择。".into());
        }
    }
    let changed = settings.active_ball_shell != selected;
    settings.active_ball_shell = selected;
    Ok(changed)
}

pub(crate) fn remove(settings: &mut Settings, id: &str) -> Result<bool, String> {
    let Some(index) = settings.ball_shell_plugins.iter().position(|entry| entry.id == id) else { return Err("找不到个人球体插件。".into()) };
    settings.ball_shell_plugins.remove(index);
    if settings.active_ball_shell.as_deref() == Some(id) { settings.active_ball_shell = None; }
    Ok(true)
}

pub(crate) fn parse(bytes: &[u8]) -> Result<BallShellMotion, String> {
    let motion = decode(bytes)?;
    motion.validate()?;
    Ok(motion)
}

fn decode(bytes: &[u8]) -> Result<BallShellMotion, String> {
    if bytes.len() > FILE_LIMIT { return Err("球体动效插件最大为 16 KiB。".into()); }
    serde_json::from_slice(bytes).map_err(|_| FORMAT_ERROR.into())
}

pub(crate) fn parse_generated(bytes: &[u8]) -> Result<BallShellMotion, String> {
    let mut motion = decode(bytes)?;
    if motion.validate().is_ok() { return Ok(motion); }
    for (name, scene) in &mut motion.states {
        let frames = &mut scene.frames;
        if !(2..=12).contains(&frames.len()) || frames[0].at != 0.0 || frames.last().unwrap().at != 1.0
            || frames.windows(2).any(|pair|pair[0].at >= pair[1].at) { continue; }

        // Fit a slightly oversized generated curve as one unit. Scaling every
        // keyframe on that axis preserves direction, extrema and their timing.
        let max_lift = frames.iter().filter_map(|f|f.lift).map(f64::abs).fold(0.0,f64::max);
        let max_turn = frames.iter().filter_map(|f|f.turn).map(f64::abs).fold(0.0,f64::max);
        let max_shrink = frames.iter().filter_map(|f|f.scale).map(|s|1.0-s).fold(0.0,f64::max);
        for frame in &mut *frames {
            if max_lift>4.0 && max_lift<=8.0 {
                frame.lift = frame.lift.map(|v|(v/max_lift*4.0).clamp(-4.0,4.0));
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
        if !matches!(name.as_str(),"hover"|"pressed") && frames.len()<12
            && frames.last().unwrap().transform()!=(1.0,0.0,0.0) {
            let settle=(180.0 / f64::from(scene.duration_ms.max(1))).clamp(0.15,0.30);
            for frame in &mut *frames { frame.at*=1.0-settle; }
            frames.push(Frame {at:1.0,scale:None,lift:None,turn:None});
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
    fn ball_shell_catalog_round_trips_and_rejects_content_or_unplayable_frames() {
        for entry in BUILTINS.iter() {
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
