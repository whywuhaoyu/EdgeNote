use crate::ball_shell::BallShellMotion;
use serde_json::Value;
use std::collections::{BTreeMap, VecDeque};
use std::sync::{LazyLock, Mutex};

const LIMIT: usize = 8;
pub(super) const REPEAT: &str = "这次动效与近期作品的主要动作太像。描述和草稿已保留，可以换一个动作再试。";
pub(super) static RECENT: LazyLock<Mutex<RecentWorks>> = LazyLock::new(Default::default);

// Capture the motion a reader sees. No work name, prompt, paint colour, model or credential
// goes into the comparison or into the summaries sent with subsequent requests.
#[derive(Clone, PartialEq, Eq)]
struct Scene {
    parts: Vec<String>,
    staggered: bool,
    placement: Vec<&'static str>,
    holds: bool,
}

#[derive(Clone)]
struct Work {
    scenes: BTreeMap<String, Scene>,
}

fn movement(frames: &[Value], fields: &[(&str, &str, f64, f64)]) -> (Vec<String>, f64) {
    let mut axes = Vec::new();
    let mut onset = 1.0_f64;
    for &(field, label, neutral, noise) in fields {
        let mut signs = Vec::new();
        for pair in frames.windows(2) {
            if pair.iter().all(|f|f["opacity"].as_f64().unwrap_or(1.) < 0.06 ||
                f["reveal"].as_f64().unwrap_or(1.) < 0.04) { continue }
            let delta = pair[1][field].as_f64().unwrap_or(neutral) - pair[0][field].as_f64().unwrap_or(neutral);
            if delta.abs() < noise { continue }
            onset = onset.min(pair[0]["at"].as_f64().unwrap_or_default());
            let rising = delta > 0.0;
            if signs.last() != Some(&rising) { signs.push(rising); }
        }
        if !signs.is_empty() {
            axes.push(format!("{label}{}", match signs.len() { 1 => "", 2 => "往返", _ => "多拍" }));
        }
    }
    (axes, onset)
}

impl Scene {
    fn read(scene: &Value) -> Self {
        let mut parts = Vec::new();
        let mut onsets = Vec::new();
        let mut placement = Vec::new();
        let mut holds = false;
        let mut add = |role: &str, frames: &Value, fields: &[(&str, &str, f64, f64)]| {
            let Some(frames) = frames.as_array() else { return };
            let (axes, onset) = movement(frames, fields);
            if !axes.is_empty() {
                parts.push(format!("{role}{}", axes.join("＋")));
                onsets.push(onset);
                holds |= frames.windows(2).any(|pair| {
                    pair[1]["at"].as_f64().unwrap_or_default() - pair[0]["at"].as_f64().unwrap_or_default() >= 0.28 &&
                    fields.iter().all(|&(key,_,base,noise)| (pair[1][key].as_f64().unwrap_or(base) -
                        pair[0][key].as_f64().unwrap_or(base)).abs() < noise)
                });
            }
        };
        add("整球", &scene["frames"], &[("shift","横移",0.,0.3),("lift","升降",0.,0.3),("turn","倾转",0.,0.6),
            ("scale","缩放",1.,0.009),("scaleX","宽度",1.,0.009),("scaleY","高度",1.,0.009)]);
        if let Some(axis) = scene["split"]["axis"].as_str() {
            let role = match axis {"diagonal"=>"斜向分片","vertical"=>"竖向分片",_=>"横向分片"};
            add(role, &scene["split"]["frames"], &[("gap","张合",0.,0.3),("slide","错位",0.,0.3),("fold","翻折",0.,1.)]);
        }
        for actor in scene["ornaments"].as_array().into_iter().flatten() {
            add("边饰", &actor["frames"], &[("angle","绕行",0.,5.),("opacity","明暗",1.,0.08),("turn","自转",0.,5.)]);
        }
        for layer in scene["layers"].as_array().into_iter().flatten() {
            if let Some(points) = layer["points"].as_array().filter(|p|!p.is_empty()) {
                let center = |axis: usize| points.iter().filter_map(|p|p[axis].as_f64()).sum::<f64>() / points.len() as f64;
                placement.push(if center(1)<33. {"上缘"} else if center(1)>67. {"下缘"}
                    else if (center(0)-50.).abs()>20. {"侧缘"} else {"中部"});
            }
            let role = match layer["kind"].as_str() {
                Some("contour" | "ribbon") => "线形", Some("wash") => "柔边色面", _ => "切面",
            };
            add(role, &layer["frames"], &[("x","横移",0.,1.),("y","升降",0.,1.),("scaleX","横展",1.,0.03),
                ("scaleY","纵展",1.,0.03),("turn","转动",0.,3.),("reveal","绘出",1.,0.04),("opacity","明暗",1.,0.05)]);
        }
        parts.sort();
        parts.dedup();
        let staggered = onsets.iter().any(|a| onsets.iter().any(|b| (a-b).abs() >= 0.16));
        placement.sort_unstable();
        placement.dedup();
        Self { parts, staggered, placement, holds }
    }
    fn similar(&self, other: &Self) -> bool {
        self.parts == other.parts
            && self.staggered == other.staggered
            && self.placement == other.placement
            && self.holds == other.holds
    }
}

impl Work {
    fn read(motion: &BallShellMotion) -> Self {
        let value = serde_json::to_value(motion).expect("validated shell motion");
        let scenes = value["states"].as_object().into_iter().flatten().map(|(name, scene)|
            (name.clone(), Scene::read(scene))).collect();
        Self { scenes }
    }
    fn similar(&self, other: &Self) -> bool {
        match (self.scenes.get("idle"), other.scenes.get("idle")) {
            (Some(a), Some(b)) => a.similar(b),
            _ => self.scenes.len() == other.scenes.len() && self.scenes.iter().all(|(name, scene)|
                other.scenes.get(name).is_some_and(|other|scene.similar(other))),
        }
    }
    fn summary(&self) -> String {
        self.scenes.iter().map(|(state, scene)|
            format!("{state} {}{}{}{}", scene.placement.join("和"), scene.parts.join("、"),
                if scene.staggered {"错拍"} else {""}, if scene.holds {"后停顿"} else {""})
        ).collect::<Vec<_>>().join(" / ")
    }
}

#[derive(Default)]
pub(super) struct RecentWorks {
    newest: VecDeque<Work>,
    last_library: Vec<Work>,
}
impl RecentWorks {
    fn remember(&mut self, work: Work) {
        self.newest.retain(|old| !old.similar(&work));
        self.newest.push_front(work);
        self.newest.truncate(LIMIT);
    }
    pub(super) fn sync(&mut self, saved: &[BallShellMotion]) -> Result<(), String> {
        if saved.len() > LIMIT { return Err("近期球体作品最多可提供 8 个。".into()) }
        let mut library = Vec::new();
        for motion in saved {
            motion.validate()?;
            if !motion.is_static() { library.push(Work::read(motion)); }
        }
        for work in library.iter().rev() {
            if !self.last_library.iter().any(|old| old.similar(work)) { self.remember(work.clone()); }
        }
        self.last_library = library;
        Ok(())
    }
    pub(super) fn prompt(&self) -> String {
        let hints: Vec<_> = self.newest.iter().map(Work::summary).collect();
        if hints.is_empty() { String::new() } else {
            format!("\n以下为近期实际作品的可见构成，只用于避开重复：{}。", hints.join("；"))
        }
    }
    pub(super) fn accept(&mut self, motion: &BallShellMotion, replicate: bool) -> Result<(), String> {
        let work = Work::read(motion);
        if work.scenes.values().all(|scene|scene.parts.is_empty()) {
            return Err("这次预览的变化太小，在桌面球上看不清楚。已保留描述，可以调整幅度后再试。".into());
        }
        if !replicate && self.newest.iter().any(|old| old.similar(&work)) { return Err(REPEAT.into()) }
        self.remember(work);
        Ok(())
    }
}
