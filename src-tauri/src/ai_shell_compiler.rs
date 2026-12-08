use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::f64::consts::PI;

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BallSurfaceContext {
    pub(crate) tone: Option<String>,
    pub(crate) paper_color: Option<String>,
    pub(crate) accent_color: Option<String>,
    pub(crate) shape: Option<String>,
}

impl BallSurfaceContext {
    pub(crate) fn prompt_hint(&self) -> String {
        let mut parts = Vec::new();
        if let Some(tone) = self.tone.as_deref() {
            match tone {
                "dark" => parts.push("深色球面".to_string()),
                "light" => parts.push("浅色球面".to_string()),
                _ => {}
            }
        }
        if let Some(paper) = self.paper_color.as_deref().filter(|c| is_hex_color(c)) {
            parts.push(format!("底色 {paper}"));
        }
        if let Some(accent) = self.accent_color.as_deref().filter(|c| is_hex_color(c)) {
            parts.push(format!("主题强调色 {accent}"));
        }
        if let Some(shape) = self.shape.as_deref() {
            let label = match shape {
                "rounded" => "圆角纸签",
                "capsule" => "短胶囊",
                _ => "圆球",
            };
            parts.push(format!("形状为{label}"));
        }
        if parts.is_empty() {
            return String::new();
        }
        let guidance = if self.tone.as_deref() == Some("dark") {
            "深色球面优先选用明亮通透的高光色与中高明度色带，避免过暗线条糊成一片。"
        } else {
            "浅色球面优先选用中低明度墨色或饱和主题色搭配柔和亮边，避免纯白线条看不见。"
        };
        format!("\n当前桌面球面环境：{}。{}", parts.join("、"), guidance)
    }
}

fn normalize_hex_color(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    let hex = trimmed.strip_prefix('#')?;
    if !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    match hex.len() {
        6 => Some(format!("#{}", hex.to_ascii_uppercase())),
        3 => {
            let b = hex.as_bytes();
            Some(format!(
                "#{}{}{}{}{}{}",
                b[0] as char, b[0] as char, b[1] as char, b[1] as char, b[2] as char, b[2] as char
            ).to_ascii_uppercase())
        }
        8 => Some(format!("#{}", &hex[..6].to_ascii_uppercase())),
        _ => None,
    }
}

fn sanitize_frame_times(frames: &mut Vec<Value>, duration_ms: f64) -> bool {
    if frames.is_empty() {
        return false;
    }
    let mut changed = false;
    frames.retain(|f| f.is_object() && f["at"].as_f64().is_some_and(f64::is_finite));
    if frames.is_empty() {
        return true;
    }
    let max_at = frames.iter().filter_map(|f| f["at"].as_f64()).fold(0.0_f64, f64::max);
    if max_at > 1.0 {
        let sec = duration_ms / 1000.0;
        let unit = if (max_at - duration_ms).abs() <= 1.0 {
            duration_ms.max(1.0)
        } else if duration_ms >= 1200.0 && (max_at - sec).abs() <= 0.15 {
            sec.max(1.0)
        } else if max_at <= 100.0 {
            100.0
        } else {
            max_at
        };
        for f in frames.iter_mut() {
            if let Some(at) = f["at"].as_f64() {
                f["at"] = json!(round2((at / unit).clamp(0.0, 1.0)));
                changed = true;
            }
        }
    } else {
        for f in frames.iter_mut() {
            if let Some(at) = f["at"].as_f64() {
                let clamped = at.clamp(0.0, 1.0);
                if (clamped - at).abs() > 1e-9 {
                    f["at"] = json!(round2(clamped));
                    changed = true;
                }
            }
        }
    }
    frames.sort_by(|a, b| {
        a["at"].as_f64().unwrap_or(0.0).total_cmp(&b["at"].as_f64().unwrap_or(0.0))
    });
    // 去重相同或过于接近的时间戳，保证严格递增
    let mut deduped: Vec<Value> = Vec::with_capacity(frames.len());
    for frame in frames.drain(..) {
        let at = frame["at"].as_f64().unwrap_or(0.0);
        if let Some(prev) = deduped.last_mut() {
            if (at - prev["at"].as_f64().unwrap_or(0.0)).abs() < 1e-4 {
                *prev = frame;
                changed = true;
                continue;
            }
        }
        deduped.push(frame);
    }
    if deduped.len() > 12 {
        let last = deduped.pop().unwrap();
        deduped.truncate(11);
        deduped.push(last);
        changed = true;
    }
    if let Some(first) = deduped.first() {
        if first["at"].as_f64().unwrap_or(0.0) > 0.0 {
            let mut start = first.clone();
            start["at"] = json!(0.0);
            if deduped.len() < 12 {
                deduped.insert(0, start);
            } else {
                deduped[0]["at"] = json!(0.0);
            }
            changed = true;
        }
    }
    if let Some(last) = deduped.last() {
        if last["at"].as_f64().unwrap_or(1.0) < 1.0 {
            let mut end = last.clone();
            end["at"] = json!(1.0);
            if deduped.len() < 12 {
                deduped.push(end);
            } else {
                let idx = deduped.len() - 1;
                deduped[idx]["at"] = json!(1.0);
            }
            changed = true;
        }
    }
    if deduped.len() == 1 {
        let mut end = deduped[0].clone();
        deduped[0]["at"] = json!(0.0);
        end["at"] = json!(1.0);
        deduped.push(end);
        changed = true;
    }
    *frames = deduped;
    changed
}

fn normalize_easing_str(raw: &str) -> Option<&'static str> {
    match raw.trim() {
        "linear" => Some("linear"),
        "ease-in" | "easeIn" | "in" => Some("ease-in"),
        "ease-out" | "easeOut" | "out" => Some("ease-out"),
        "ease-in-out" | "easeInOut" | "inOut" | "ease" => Some("ease-in-out"),
        "spring" | "elastic" | "bounce" => Some("spring"),
        "snappy" | "swift" => Some("snappy"),
        s if s.starts_with("cubic-bezier") => Some("snappy"),
        _ => None,
    }
}

fn rename_alias(obj: &mut serde_json::Map<String, Value>, from: &str, to: &str) -> bool {
    if let Some(val) = obj.remove(from) {
        if !obj.contains_key(to) {
            obj.insert(to.into(), val);
        }
        return true;
    }
    false
}

fn retain_keys(obj: &mut serde_json::Map<String, Value>, allowed: &[&str]) -> bool {
    let before = obj.len();
    obj.retain(|k, _| allowed.contains(&k.as_str()));
    obj.len() != before
}

/// 对 AI 生成的原始 JSON 做安全容错归一化（同义字段转译、未知字段剔除、补齐缺省 frames、展开简写色值、钳位轻微越界、补齐首尾帧），
/// 彻底解决 #[serde(deny_unknown_fields)] 因模型多写字段或省写静止 frames 而报格式错误的问题。
/// 仅用于 v3 AI 生成链路，不影响严格文件导入和 v1/v2 校验。
pub(crate) fn sanitize_generated_shell(value: &mut Value) -> bool {
    let Some(root) = value.as_object_mut() else {
        return false;
    };
    if root.get("format").and_then(Value::as_str) == Some("edgenote.ball-design") {
        return false;
    }
    let mut changed = false;

    // 兼容 version 写成字符串 "3"，或写了 v3 特征字段（layers/split/recipes）但漏写 version
    if root.get("version").and_then(Value::as_str) == Some("3") {
        root.insert("version".into(), json!(3));
        changed = true;
    }
    let scene_has_v3 = |sc: &Value| {
        sc.get("layers").is_some() || sc.get("split").is_some() || sc.get("recipes").is_some()
    };
    let has_v3_features = root
        .get("states")
        .and_then(Value::as_object)
        .is_some_and(|s| s.values().any(scene_has_v3))
        || ["idle", "empty", "upcoming", "focus", "deadline", "hover", "pressed", "due"]
            .iter()
            .any(|k| root.get(*k).is_some_and(scene_has_v3));
    if root.get("version").is_none() && has_v3_features {
        root.insert("version".into(), json!(3));
        changed = true;
    }
    let version = root.get("version").and_then(Value::as_u64).unwrap_or(0);
    if version != 3 {
        return changed;
    }

    if root.get("format").and_then(Value::as_str) != Some("edgenote.ball-shell-motion") {
        root.insert("format".into(), json!("edgenote.ball-shell-motion"));
        changed = true;
    }
    let valid_name = root
        .get("name")
        .and_then(Value::as_str)
        .map(|s| s.trim().chars().filter(|c| !c.is_control()).take(32).collect::<String>())
        .filter(|s| !s.is_empty());
    match valid_name {
        Some(clean) if root.get("name").and_then(Value::as_str) != Some(clean.as_str()) => {
            root.insert("name".into(), json!(clean));
            changed = true;
        }
        None => {
            root.insert("name".into(), json!("灵动球体"));
            changed = true;
        }
        _ => {}
    }

    // 若模型把场景直接平铺在根对象上，先归入 states
    const KNOWN_SCENES: &[&str] = &["idle", "empty", "upcoming", "focus", "deadline", "hover", "pressed", "due"];
    let mut misplaced = Vec::new();
    for &sc in KNOWN_SCENES {
        if let Some(v) = root.remove(sc) {
            if v.is_object() {
                misplaced.push((sc.to_string(), v));
                changed = true;
            }
        }
    }
    if !misplaced.is_empty() {
        let states_entry = root.entry("states").or_insert_with(|| json!({}));
        if let Some(map) = states_entry.as_object_mut() {
            for (k, v) in misplaced {
                map.entry(k).or_insert(v);
            }
        }
    }
    if retain_keys(root, &["format", "version", "name", "states"]) {
        changed = true;
    }

    let Some(states) = root.get_mut("states").and_then(Value::as_object_mut) else {
        return changed;
    };
    let before_states = states.len();
    states.retain(|k, v| KNOWN_SCENES.contains(&k.as_str()) && v.is_object());
    if states.len() != before_states {
        changed = true;
    }

    let (lift_max, sy_min, sy_max) = (12.0, 0.72, 1.15);
    let clamp_field = |obj: &mut serde_json::Map<String, Value>, key: &str, min: f64, max: f64, changed: &mut bool| {
        if let Some(v) = obj.get(key).and_then(Value::as_f64) {
            let c = v.clamp(min, max);
            if (c - v).abs() > 1e-9 {
                obj.insert(key.into(), json!(round2(c)));
                *changed = true;
            }
        }
    };

    for (state, scene) in states.iter_mut() {
        let Some(scene_obj) = scene.as_object_mut() else {
            continue;
        };
        let closes = !matches!(state.as_str(), "hover" | "pressed");
        rename_alias(scene_obj, "duration", "durationMs");
        if retain_keys(scene_obj, &["durationMs", "releaseMs", "frames", "layers", "split"]) {
            changed = true;
        }
        let max_dur = if state == "due" { 6000.0 } else { 8000.0 };
        match scene_obj.get("durationMs").and_then(Value::as_f64) {
            Some(dur) => {
                let c = dur.round().clamp(120.0, max_dur);
                if (c - dur).abs() > 1e-6 || !scene_obj["durationMs"].is_u64() {
                    scene_obj.insert("durationMs".into(), json!(c as u32));
                    changed = true;
                }
            }
            None => {
                scene_obj.insert("durationMs".into(), json!(2400));
                changed = true;
            }
        }
        if let Some(rel) = scene_obj.get("releaseMs").and_then(Value::as_f64) {
            if state == "pressed" {
                let c = rel.round().clamp(1.0, 100.0);
                scene_obj.insert("releaseMs".into(), json!(c as u32));
                changed = true;
            } else {
                scene_obj.remove("releaseMs");
                changed = true;
            }
        } else if scene_obj.contains_key("releaseMs") {
            scene_obj.remove("releaseMs");
            changed = true;
        }

        // 模型手写 split 或 layers 时常省掉整球静止 frames，自动补齐
        let scene_dur = scene_obj.get("durationMs").and_then(Value::as_f64).unwrap_or(2400.0);
        if !scene_obj.get("frames").is_some_and(Value::is_array) {
            scene_obj.insert("frames".into(), json!([{"at": 0.0}, {"at": 1.0}]));
            changed = true;
        }
        if let Some(frames) = scene_obj.get_mut("frames").and_then(Value::as_array_mut) {
            for frame in frames.iter_mut().filter_map(Value::as_object_mut) {
                if rename_alias(frame, "offset", "at") | rename_alias(frame, "time", "at")
                    | rename_alias(frame, "x", "shift") | rename_alias(frame, "y", "lift")
                    | rename_alias(frame, "rotate", "turn") | rename_alias(frame, "angle", "turn") {
                    changed = true;
                }
                if let Some(raw_e) = frame.get("easing").and_then(Value::as_str).map(str::to_string) {
                    match normalize_easing_str(&raw_e) {
                        Some(norm) if norm != raw_e => { frame.insert("easing".into(), json!(norm)); changed = true; }
                        None => { frame.remove("easing"); changed = true; }
                        _ => {}
                    }
                } else if frame.contains_key("easing") {
                    frame.remove("easing");
                    changed = true;
                }
                if retain_keys(frame, &["at", "scale", "lift", "turn", "shift", "scaleX", "scaleY", "easing"]) {
                    changed = true;
                }
                for pct_scale in ["scaleX", "scaleY", "scale"] {
                    if let Some(v) = frame.get(pct_scale).and_then(Value::as_f64).filter(|v| (70.0..=125.0).contains(v)) {
                        frame.insert(pct_scale.into(), json!(round2(v / 100.0)));
                        changed = true;
                    }
                }
                clamp_field(frame, "shift", -4.0, 4.0, &mut changed);
                clamp_field(frame, "lift", -lift_max, lift_max, &mut changed);
                clamp_field(frame, "turn", -8.0, 8.0, &mut changed);
                clamp_field(frame, "scale", 0.86, 1.0, &mut changed);
                clamp_field(frame, "scaleX", 0.88, 1.08, &mut changed);
                clamp_field(frame, "scaleY", sy_min, sy_max, &mut changed);
            }
            if sanitize_frame_times(frames, scene_dur) {
                changed = true;
            }
            // 确保首帧为原位，闭合态末帧回到原位
            if !frames.is_empty() {
                let is_rest = |f: &Value| {
                    f["scale"].as_f64().unwrap_or(1.0) == 1.0
                        && f["lift"].as_f64().unwrap_or(0.0) == 0.0
                        && f["turn"].as_f64().unwrap_or(0.0) == 0.0
                        && f["shift"].as_f64().unwrap_or(0.0) == 0.0
                        && f["scaleX"].as_f64().unwrap_or(1.0) == 1.0
                        && f["scaleY"].as_f64().unwrap_or(1.0) == 1.0
                };
                if !is_rest(&frames[0]) {
                    frames[0] = json!({"at": 0.0});
                    changed = true;
                }
                if closes && frames.len() >= 2 && !is_rest(frames.last().unwrap()) {
                    let last_idx = frames.len() - 1;
                    if frames.len() < 12 {
                        let prev = frames[last_idx - 1]["at"].as_f64().unwrap_or(0.0);
                        frames[last_idx]["at"] = json!(round2(((prev + 1.0) * 0.5).min(0.95)));
                        frames.push(json!({"at": 1.0}));
                    } else {
                        frames[last_idx] = json!({"at": 1.0});
                    }
                    changed = true;
                }
            }
        }

        if let Some(split) = scene_obj.get_mut("split").and_then(Value::as_object_mut) {
            rename_alias(split, "direction", "axis");
            let norm_axis = match split.get("axis").and_then(Value::as_str) {
                Some("horizontal" | "h" | "x" | "row") => "horizontal",
                Some("vertical" | "v" | "y" | "col" | "column") => "vertical",
                _ => "diagonal",
            };
            if split.get("axis").and_then(Value::as_str) != Some(norm_axis) {
                split.insert("axis".into(), json!(norm_axis));
                changed = true;
            }
            if retain_keys(split, &["axis", "frames"]) {
                changed = true;
            }
            if let Some(frames) = split.get_mut("frames").and_then(Value::as_array_mut) {
                for frame in frames.iter_mut().filter_map(Value::as_object_mut) {
                    if rename_alias(frame, "offset", "at") | rename_alias(frame, "time", "at")
                        | rename_alias(frame, "open", "gap") | rename_alias(frame, "distance", "gap")
                        | rename_alias(frame, "y", "gap") | rename_alias(frame, "dy", "gap")
                        | rename_alias(frame, "shift", "slide") | rename_alias(frame, "x", "slide")
                        | rename_alias(frame, "dx", "slide") | rename_alias(frame, "offsetX", "slide")
                        | rename_alias(frame, "angle", "fold") | rename_alias(frame, "turn", "fold") {
                        changed = true;
                    }
                    if retain_keys(frame, &["at", "gap", "slide", "fold"]) {
                        changed = true;
                    }
                    for non_neg in ["gap", "fold"] {
                        if let Some(v) = frame.get(non_neg).and_then(Value::as_f64).filter(|v| *v < 0.0) {
                            frame.insert(non_neg.into(), json!(round2(v.abs())));
                            changed = true;
                        }
                    }
                    clamp_field(frame, "gap", 0.0, 12.0, &mut changed);
                    clamp_field(frame, "slide", -10.0, 10.0, &mut changed);
                    clamp_field(frame, "fold", 0.0, 45.0, &mut changed);
                }
                if sanitize_frame_times(frames, scene_dur) {
                    changed = true;
                }
                if !frames.is_empty() {
                    let is_neutral = |f: &Value| {
                        f["gap"].as_f64().unwrap_or(0.0) == 0.0
                            && f["slide"].as_f64().unwrap_or(0.0) == 0.0
                            && f["fold"].as_f64().unwrap_or(0.0) == 0.0
                    };
                    if !is_neutral(&frames[0]) {
                        frames[0] = json!({"at": 0.0});
                        changed = true;
                    }
                    if closes && frames.len() >= 2 && !is_neutral(frames.last().unwrap()) {
                        let last_idx = frames.len() - 1;
                        if frames.len() < 12 {
                            let prev = frames[last_idx - 1]["at"].as_f64().unwrap_or(0.0);
                            frames[last_idx]["at"] = json!(round2(((prev + 1.0) * 0.5).min(0.95)));
                            frames.push(json!({"at": 1.0}));
                        } else {
                            frames[last_idx] = json!({"at": 1.0});
                        }
                        changed = true;
                    }
                }
            }
            let valid_split = split
                .get("frames")
                .and_then(Value::as_array)
                .is_some_and(|f| f.len() >= 2);
            if !valid_split {
                scene_obj.remove("split");
                changed = true;
            }
        } else if scene_obj.contains_key("split") {
            scene_obj.remove("split");
            changed = true;
        }

        if let Some(layers) = scene_obj.get_mut("layers").and_then(Value::as_array_mut) {
            if layers.len() > 6 {
                layers.truncate(6);
                changed = true;
            }
            for layer in layers.iter_mut().filter_map(Value::as_object_mut) {
                rename_alias(layer, "type", "kind");
                rename_alias(layer, "strokeWidth", "width");
                rename_alias(layer, "fill", "color");
                rename_alias(layer, "stroke", "color");
                let top_opacity = layer.remove("opacity").and_then(|v| v.as_f64()).map(|o| o.clamp(0.0, 1.0));
                if top_opacity.is_some() {
                    changed = true;
                }
                let raw_kind = layer.get("kind").and_then(Value::as_str).unwrap_or("ribbon");
                let norm_kind = match raw_kind {
                    "ribbon" | "band" | "curve" | "wave" => "ribbon",
                    "contour" | "line" | "stroke" | "arc" | "path" | "ring" => "contour",
                    "facet" | "polygon" | "shape" | "plane" | "slice" | "shard" => "facet",
                    "wash" | "glow" | "blur" | "mist" | "ink" | "halo" => "wash",
                    _ => "ribbon",
                };
                if layer.get("kind").and_then(Value::as_str) != Some(norm_kind) {
                    layer.insert("kind".into(), json!(norm_kind));
                    changed = true;
                }
                let stroke = matches!(norm_kind, "ribbon" | "contour");
                for key in ["color", "highlight"] {
                    if let Some(raw) = layer.get(key).and_then(Value::as_str).map(str::to_string) {
                        if !is_hex_color(&raw) {
                            if let Some(norm) = normalize_hex_color(&raw) {
                                layer.insert(key.into(), json!(norm));
                            } else if key == "color" {
                                layer.insert(key.into(), json!("#537E78"));
                            } else {
                                layer.remove(key);
                            }
                            changed = true;
                        }
                    } else if layer.contains_key(key) {
                        if key == "color" {
                            layer.insert(key.into(), json!("#537E78"));
                        } else {
                            layer.remove(key);
                        }
                        changed = true;
                    }
                }
                if !layer.contains_key("color") {
                    layer.insert("color".into(), json!("#537E78"));
                    changed = true;
                }
                if let Some(b) = layer.get("blend").and_then(Value::as_str) {
                    if !matches!(b, "normal" | "screen" | "overlay") {
                        layer.remove("blend");
                        changed = true;
                    }
                } else if layer.contains_key("blend") {
                    layer.remove("blend");
                    changed = true;
                }
                if retain_keys(layer, &["kind", "points", "color", "highlight", "width", "blend", "frames"]) {
                    changed = true;
                }
                if stroke {
                    clamp_field(layer, "width", 1.0, 18.0, &mut changed);
                } else if layer.remove("width").is_some() {
                    changed = true;
                }
                if let Some(pts) = layer.get_mut("points").and_then(Value::as_array_mut) {
                    for pt in pts.iter_mut() {
                        if let Some(obj) = pt.as_object() {
                            if let (Some(x), Some(y)) = (obj.get("x").and_then(Value::as_f64), obj.get("y").and_then(Value::as_f64)) {
                                *pt = json!([round2(x.clamp(0.0, 100.0)), round2(y.clamp(0.0, 100.0))]);
                                changed = true;
                            }
                        } else if let Some(arr) = pt.as_array_mut() {
                            if arr.len() > 2 {
                                arr.truncate(2);
                                changed = true;
                            }
                            for coord in arr.iter_mut().take(2) {
                                if let Some(v) = coord.as_f64() {
                                    let c = v.clamp(0.0, 100.0);
                                    if (c - v).abs() > 1e-9 {
                                        *coord = json!(round2(c));
                                        changed = true;
                                    }
                                }
                            }
                        }
                    }
                    pts.retain(|p| p.as_array().is_some_and(|a| a.len() == 2 && a.iter().all(|v| v.as_f64().is_some())));
                    // 若模型用 2 个端点画中缝微光或直线，自动补入中点使其满足 3..=12 点约束
                    if pts.len() == 2 {
                        let (x0, y0) = (pts[0][0].as_f64().unwrap_or(20.0), pts[0][1].as_f64().unwrap_or(50.0));
                        let (x1, y1) = (pts[1][0].as_f64().unwrap_or(80.0), pts[1][1].as_f64().unwrap_or(50.0));
                        if (x1 - x0).hypot(y1 - y0) > 0.5 {
                            let mid = json!([round2((x0 + x1) * 0.5), round2((y0 + y1) * 0.5)]);
                            pts.insert(1, mid);
                            changed = true;
                        }
                    }
                    // 若面片（facet / wash）三点共线导致面积为 0，给中点增加微小法向厚度
                    if !stroke && pts.len() >= 3 {
                        let (x0, y0) = (pts[0][0].as_f64().unwrap_or(0.0), pts[0][1].as_f64().unwrap_or(0.0));
                        if let Some((x1, y1)) = pts.iter().skip(1).find_map(|p| {
                            let (px, py) = (p[0].as_f64()?, p[1].as_f64()?);
                            ((px - x0).hypot(py - y0) > 0.5).then_some((px, py))
                        }) {
                            let has_area = pts.iter().any(|p| {
                                let (px, py) = (p[0].as_f64().unwrap_or(0.0), p[1].as_f64().unwrap_or(0.0));
                                ((x1 - x0) * (py - y0) - (y1 - y0) * (px - x0)).abs() > 0.05
                            });
                            if !has_area {
                                let len = (x1 - x0).hypot(y1 - y0).max(1.0);
                                let nx = -(y1 - y0) / len * 2.5;
                                let ny = (x1 - x0) / len * 2.5;
                                let mx = round2((pts[1][0].as_f64().unwrap_or(50.0) + nx).clamp(0.0, 100.0));
                                let my = round2((pts[1][1].as_f64().unwrap_or(50.0) + ny).clamp(0.0, 100.0));
                                pts[1] = json!([mx, my]);
                                changed = true;
                            }
                        }
                    }
                    if pts.len() > 12 {
                        pts.truncate(12);
                        changed = true;
                    }
                }
                if !layer.get("frames").is_some_and(|v| v.as_array().is_some_and(|a| !a.is_empty())) {
                    let peak = round2(top_opacity.unwrap_or(0.75).clamp(0.15, 1.0));
                    let synth = if closes {
                        json!([{"at": 0.0, "opacity": 0.0}, {"at": 0.45, "opacity": peak}, {"at": 1.0, "opacity": 0.0}])
                    } else {
                        json!([{"at": 0.0, "opacity": 0.0}, {"at": 1.0, "opacity": peak}])
                    };
                    layer.insert("frames".into(), synth);
                    changed = true;
                }
                if let Some(frames) = layer.get_mut("frames").and_then(Value::as_array_mut) {
                    let ended_early = frames.last().and_then(|f| {
                        f.get("at").or_else(|| f.get("offset")).or_else(|| f.get("time")).and_then(Value::as_f64)
                    }).is_some_and(|at| {
                        let norm = if at > 1.0 && at <= 100.0 { at / 100.0 } else { at };
                        norm < 0.999
                    });
                    for frame in frames.iter_mut().filter_map(Value::as_object_mut) {
                        if rename_alias(frame, "offset", "at") | rename_alias(frame, "time", "at")
                            | rename_alias(frame, "shift", "x") | rename_alias(frame, "translateX", "x")
                            | rename_alias(frame, "lift", "y") | rename_alias(frame, "translateY", "y")
                            | rename_alias(frame, "rotate", "turn") | rename_alias(frame, "angle", "turn") {
                            changed = true;
                        }
                        if let Some(s) = frame.remove("scale").and_then(|v| v.as_f64()) {
                            frame.entry("scaleX").or_insert_with(|| json!(s));
                            frame.entry("scaleY").or_insert_with(|| json!(s));
                            changed = true;
                        }
                        if let Some(mult) = top_opacity {
                            let cur = frame.get("opacity").and_then(Value::as_f64).unwrap_or(1.0);
                            frame.insert("opacity".into(), json!(round2((cur * mult).clamp(0.0, 1.0))));
                        }
                        if let Some(raw_e) = frame.get("easing").and_then(Value::as_str).map(str::to_string) {
                            match normalize_easing_str(&raw_e) {
                                Some(norm) if norm != raw_e => { frame.insert("easing".into(), json!(norm)); changed = true; }
                                None => { frame.remove("easing"); changed = true; }
                                _ => {}
                            }
                        } else if frame.contains_key("easing") {
                            frame.remove("easing");
                            changed = true;
                        }
                        if retain_keys(frame, &["at", "x", "y", "scaleX", "scaleY", "turn", "opacity", "reveal", "easing"]) {
                            changed = true;
                        }
                        clamp_field(frame, "x", -100.0, 100.0, &mut changed);
                        clamp_field(frame, "y", -100.0, 100.0, &mut changed);
                        clamp_field(frame, "scaleX", 0.1, 3.0, &mut changed);
                        clamp_field(frame, "scaleY", 0.1, 3.0, &mut changed);
                        clamp_field(frame, "turn", -360.0, 360.0, &mut changed);
                        clamp_field(frame, "opacity", 0.0, 1.0, &mut changed);
                        if stroke {
                            clamp_field(frame, "reveal", 0.0, 1.0, &mut changed);
                        } else if frame.remove("reveal").is_some() {
                            changed = true;
                        }
                    }
                    if sanitize_frame_times(frames, scene_dur) {
                        changed = true;
                    }
                    if closes && frames.len() >= 2 {
                        let first = frames[0].clone();
                        let last_idx = frames.len() - 1;
                        let is_visible = |f: &Value| {
                            f["opacity"].as_f64().unwrap_or(1.0) > 0.0
                                && (!stroke || f["reveal"].as_f64().unwrap_or(1.0) > 0.0)
                        };
                        let both_hidden = !is_visible(&first) && !is_visible(&frames[last_idx]);
                        let same_pose = both_hidden || ["x", "y", "scaleX", "scaleY", "turn", "opacity", "reveal"].iter().all(|k| {
                            let def = if matches!(*k, "scaleX" | "scaleY" | "opacity" | "reveal") { 1.0 } else { 0.0 };
                            let a = first[*k].as_f64().unwrap_or(def);
                            let b = frames[last_idx][*k].as_f64().unwrap_or(def);
                            if *k == "turn" {
                                let turns = (a - b) / 360.0;
                                (turns - turns.round()).abs() < 1e-6
                            } else {
                                (a - b).abs() < 1e-4
                            }
                        });
                        if !same_pose {
                            let mut closing = first;
                            closing["at"] = json!(1.0);
                            if ended_early {
                                frames[last_idx] = closing;
                            } else if frames.len() < 12 {
                                let prev_at = frames[last_idx - 1]["at"].as_f64().unwrap_or(0.0);
                                frames[last_idx]["at"] = json!(round2(((prev_at + 1.0) * 0.5).min(0.95)));
                                frames.push(closing);
                            } else {
                                frames[last_idx] = closing;
                            }
                            changed = true;
                        }
                    }
                }
            }
            let before_layers = layers.len();
            layers.retain(|l| {
                l.get("points").and_then(Value::as_array).is_some_and(|p| p.len() >= 3)
                    && l.get("frames").and_then(Value::as_array).is_some_and(|f| f.len() >= 2)
            });
            if layers.len() != before_layers {
                changed = true;
            }
        }
    }
    changed
}

fn is_hex_color(color: &str) -> bool {
    color.len() == 7 && color.starts_with('#') && color.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)
}

fn parse_rgb(hex: &str) -> Option<[f64; 3]> {
    if !is_hex_color(hex) {
        return None;
    }
    let r = u8::from_str_radix(&hex[1..3], 16).ok()? as f64 / 255.0;
    let g = u8::from_str_radix(&hex[3..5], 16).ok()? as f64 / 255.0;
    let b = u8::from_str_radix(&hex[5..7], 16).ok()? as f64 / 255.0;
    Some([r, g, b])
}

fn relative_luminance(rgb: [f64; 3]) -> f64 {
    let channel = |c: f64| {
        if c <= 0.04045 {
            c / 12.92
        } else {
            ((c + 0.055) / 1.055).powf(2.4)
        }
    };
    0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2])
}

fn contrast_ratio(hex_a: &str, hex_b: &str) -> Option<f64> {
    let la = relative_luminance(parse_rgb(hex_a)?);
    let lb = relative_luminance(parse_rgb(hex_b)?);
    let (hi, lo) = if la >= lb { (la, lb) } else { (lb, la) };
    Some((hi + 0.05) / (lo + 0.05))
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn sample_arc_points(center_x: f64, center_y: f64, radius: f64, start_deg: f64, sweep_deg: f64, count: usize) -> Vec<[f64; 2]> {
    let n = count.clamp(3, 10);
    (0..n)
        .map(|i| {
            let t = i as f64 / (n - 1) as f64;
            let rad = (start_deg + sweep_deg * t) * PI / 180.0;
            let x = (center_x + radius * rad.cos()).clamp(1.0, 99.0);
            let y = (center_y + radius * rad.sin()).clamp(1.0, 99.0);
            [round2(x), round2(y)]
        })
        .collect()
}

fn is_dark_context(context: Option<&BallSurfaceContext>) -> bool {
    context.and_then(|c| c.tone.as_deref()) == Some("dark")
}

fn glow_blend(context: Option<&BallSurfaceContext>) -> &'static str {
    if is_dark_context(context) { "screen" } else { "normal" }
}

/// 计算以球心 (50, 50) 为公转中心的精确刚体轨道变换 (dx, dy, turn)，
/// 与前端按图层包围盒中心设置 transformOrigin 的渲染逻辑严丝合缝。
fn orbit_pose_for_points(points: &[[f64; 2]], delta_deg: f64) -> (f64, f64, f64) {
    if points.is_empty() {
        return (0.0, 0.0, round2(delta_deg.clamp(-360.0, 360.0)));
    }
    let (mut min_x, mut max_x) = (f64::INFINITY, f64::NEG_INFINITY);
    let (mut min_y, mut max_y) = (f64::INFINITY, f64::NEG_INFINITY);
    for &[x, y] in points {
        min_x = min_x.min(x);
        max_x = max_x.max(x);
        min_y = min_y.min(y);
        max_y = max_y.max(y);
    }
    let bx = (min_x + max_x) * 0.5;
    let by = (min_y + max_y) * 0.5;
    let vx = bx - 50.0;
    let vy = by - 50.0;
    let rad = delta_deg * PI / 180.0;
    let cos = rad.cos();
    let sin = rad.sin();
    let new_bx = 50.0 + vx * cos - vy * sin;
    let new_by = 50.0 + vx * sin + vy * cos;
    (
        round2((new_bx - bx).clamp(-99.0, 99.0)),
        round2((new_by - by).clamp(-99.0, 99.0)),
        round2(delta_deg.clamp(-360.0, 360.0)),
    )
}

fn default_colors(context: Option<&BallSurfaceContext>) -> (String, String) {
    let dark = is_dark_context(context);
    if let Some(accent) = context.and_then(|c| c.accent_color.as_deref()).filter(|c| is_hex_color(c)) {
        let highlight = if dark { "#E8FAF5" } else { "#D6EDE6" };
        return (accent.to_string(), highlight.to_string());
    }
    if dark {
        ("#5BC0B2".to_string(), "#E6FBF6".to_string())
    } else {
        ("#2F7D6F".to_string(), "#8FD3C5".to_string())
    }
}

fn pick_hex(raw: Option<&str>, fallback: &str) -> String {
    raw.filter(|c| is_hex_color(c)).unwrap_or(fallback).to_string()
}

fn compile_arc_glint(recipe: &Value, closes: bool, context: Option<&BallSurfaceContext>) -> Vec<Value> {
    let (def_color, def_hl) = default_colors(context);
    let color = pick_hex(recipe["color"].as_str(), &def_color);
    let highlight = pick_hex(recipe["highlight"].as_str(), &def_hl);
    let radius = recipe["radius"].as_f64().unwrap_or(41.0).clamp(32.0, 46.0);
    let width = recipe["width"].as_f64().unwrap_or(9.0).clamp(2.0, 16.0);
    let start_deg = recipe["startAngle"].as_f64().unwrap_or(-142.0).clamp(-360.0, 360.0);
    let span_deg = recipe["span"].as_f64().unwrap_or(68.0).clamp(30.0, 110.0);
    let sweep_deg = recipe["sweep"].as_f64().unwrap_or(115.0).clamp(-180.0, 180.0);
    let pause = recipe["pause"].as_f64().unwrap_or(0.28).clamp(0.08, 0.45);
    let active = 1.0 - pause;
    let hold_end = !closes && recipe["holdEnd"].as_bool().unwrap_or(false);

    // 沿球面曲率精确采样的主光带弧线，并用精确刚体轨道运动学贴合球缘滑动
    let ribbon_points = sample_arc_points(50.0, 50.0, radius, start_deg, span_deg, 6);
    let build_frames = |pts: &[[f64; 2]]| -> Value {
        let step_pose = |frac: f64| orbit_pose_for_points(pts, (frac - 0.5) * sweep_deg);
        let (x0, y0, t0) = step_pose(0.0);
        let (x1, y1, t1) = step_pose(0.25);
        let (x2, y2, t2) = step_pose(0.55);
        let (x3, y3, t3) = step_pose(0.85);
        let (x4, y4, t4) = step_pose(1.0);
        if hold_end {
            json!([
                {"at": 0.0, "x": x0, "y": y0, "turn": t0, "opacity": 0.0, "easing": "ease-in"},
                {"at": 0.35, "x": x1, "y": y1, "turn": t1, "opacity": 0.85, "easing": "ease-out"},
                {"at": 0.75, "x": x2, "y": y2, "turn": t2, "opacity": 0.96, "easing": "ease-out"},
                {"at": 1.0, "x": x2, "y": y2, "turn": t2, "opacity": 0.92}
            ])
        } else {
            json!([
                {"at": 0.0, "x": x0, "y": y0, "turn": t0, "opacity": 0.0},
                {"at": round2(active * 0.12), "x": x0, "y": y0, "turn": t0, "opacity": 0.0, "easing": "ease-in"},
                {"at": round2(active * 0.32), "x": x1, "y": y1, "turn": t1, "opacity": 0.82, "easing": "ease-in-out"},
                {"at": round2(active * 0.58), "x": x2, "y": y2, "turn": t2, "opacity": 0.98, "easing": "ease-out"},
                {"at": round2(active * 0.82), "x": x3, "y": y3, "turn": t3, "opacity": 0.76, "easing": "ease-out"},
                {"at": round2(active), "x": x4, "y": y4, "turn": t4, "opacity": 0.0},
                {"at": 1.0, "x": x4, "y": y4, "turn": t4, "opacity": 0.0}
            ])
        }
    };

    // 内侧收尖月牙高光切面，增强玻璃/陶瓷曲率反射
    let outer = sample_arc_points(50.0, 50.0, (radius + 2.5).min(48.0), start_deg + 4.0, span_deg - 8.0, 5);
    let mut inner = sample_arc_points(50.0, 50.0, (radius - 2.2).max(30.0), start_deg + 8.0, span_deg - 16.0, 4);
    inner.reverse();
    let mut facet_points = outer;
    facet_points.extend(inner);

    let main_ribbon = json!({
        "kind": "ribbon",
        "points": ribbon_points,
        "color": color,
        "highlight": highlight,
        "width": round2(width),
        "frames": build_frames(&ribbon_points)
    });
    let sharp_glint = json!({
        "kind": "facet",
        "points": facet_points,
        "color": if is_dark_context(context) { highlight.clone() } else { color },
        "highlight": if is_dark_context(context) { Value::Null } else { json!(highlight) },
        "blend": glow_blend(context),
        "frames": build_frames(&facet_points)
    });
    let mut sharp_clean = sharp_glint;
    if sharp_clean["highlight"].is_null() {
        sharp_clean.as_object_mut().unwrap().remove("highlight");
    }
    vec![main_ribbon, sharp_clean]
}

fn compile_rim_sweep(recipe: &Value, closes: bool, context: Option<&BallSurfaceContext>) -> Value {
    let (def_color, def_hl) = default_colors(context);
    let color = pick_hex(recipe["color"].as_str(), &def_color);
    let highlight = pick_hex(recipe["highlight"].as_str(), &def_hl);
    let radius = recipe["radius"].as_f64().unwrap_or(44.5).clamp(34.0, 47.5);
    let width = recipe["width"].as_f64().unwrap_or(3.2).clamp(1.2, 8.0);
    let start_deg = recipe["startAngle"].as_f64().unwrap_or(-125.0).clamp(-360.0, 360.0);
    let sweep_deg = recipe["sweep"].as_f64().unwrap_or(150.0).clamp(-300.0, 300.0);
    let points = sample_arc_points(50.0, 50.0, radius, start_deg, sweep_deg, 8);
    let hold_end = !closes && recipe["holdEnd"].as_bool().unwrap_or(false);

    let frames = if hold_end {
        json!([
            {"at": 0.0, "reveal": 0.0, "opacity": 0.0, "easing": "ease-out"},
            {"at": 0.35, "reveal": 0.68, "opacity": 0.92, "easing": "ease-out"},
            {"at": 1.0, "reveal": 1.0, "opacity": 0.95}
        ])
    } else {
        json!([
            {"at": 0.0, "reveal": 0.0, "opacity": 0.0, "easing": "ease-in-out"},
            {"at": 0.36, "reveal": 1.0, "opacity": 0.95, "easing": "ease-out"},
            {"at": 0.62, "reveal": 1.0, "opacity": 0.85, "easing": "ease-in"},
            {"at": 0.84, "reveal": 0.0, "opacity": 0.0},
            {"at": 1.0, "reveal": 0.0, "opacity": 0.0}
        ])
    };
    json!({
        "kind": "contour",
        "points": points,
        "color": color,
        "highlight": highlight,
        "width": round2(width),
        "frames": frames
    })
}

fn compile_edge_wash(recipe: &Value, closes: bool, context: Option<&BallSurfaceContext>) -> Value {
    let (def_color, def_hl) = default_colors(context);
    let color = pick_hex(recipe["color"].as_str(), &def_color);
    let highlight = pick_hex(recipe["highlight"].as_str(), &def_hl);
    let side = recipe["side"].as_str().unwrap_or("bottom");
    let peak = recipe["peakOpacity"].as_f64().unwrap_or(0.68).clamp(0.25, 0.92);
    let hold_end = !closes && recipe["holdEnd"].as_bool().unwrap_or(false);

    let center_angle = match side {
        "top" => -90.0,
        "left" => 180.0,
        "right" => 0.0,
        "top-left" => -135.0,
        "top-right" => -45.0,
        "bottom-left" => 135.0,
        "bottom-right" => 45.0,
        _ => 90.0,
    };
    let outer = sample_arc_points(50.0, 50.0, 48.0, center_angle - 48.0, 96.0, 5);
    let mut inner = sample_arc_points(50.0, 50.0, 34.0, center_angle - 36.0, 72.0, 4);
    inner.reverse();
    let mut points = outer;
    points.extend(inner);

    let frames = if hold_end {
        json!([
            {"at": 0.0, "scaleX": 0.82, "scaleY": 0.82, "opacity": 0.0, "easing": "ease-out"},
            {"at": 0.65, "scaleX": 1.04, "scaleY": 1.04, "opacity": round2(peak), "easing": "ease-out"},
            {"at": 1.0, "scaleX": 1.0, "scaleY": 1.0, "opacity": round2(peak * 0.92)}
        ])
    } else {
        json!([
            {"at": 0.0, "scaleX": 0.84, "scaleY": 0.84, "opacity": 0.0, "easing": "ease-in-out"},
            {"at": 0.35, "scaleX": 1.05, "scaleY": 1.05, "opacity": round2(peak), "easing": "ease-in-out"},
            {"at": 0.68, "scaleX": 0.98, "scaleY": 0.98, "opacity": round2(peak * 0.62), "easing": "ease-out"},
            {"at": 0.88, "scaleX": 0.84, "scaleY": 0.84, "opacity": 0.0},
            {"at": 1.0, "scaleX": 0.84, "scaleY": 0.84, "opacity": 0.0}
        ])
    };
    json!({
        "kind": "wash",
        "points": points,
        "color": color,
        "highlight": highlight,
        "frames": frames
    })
}

fn compile_elastic_body(recipe: &Value, state: &str, closes: bool) -> (Value, Option<u32>) {
    let mode = recipe["mode"].as_str().unwrap_or(match state {
        "pressed" => "press",
        "hover" => "hover-lift",
        "due" => "bounce",
        _ => "breathe",
    });
    let k = recipe["intensity"].as_f64().unwrap_or(1.0).clamp(0.4, 1.35);
    match mode {
        "press" => {
            let lift = round2((5.5 * k).clamp(2.0, 11.0));
            let sy = round2((1.0 - 0.16 * k).clamp(0.74, 0.94));
            let sx = round2((1.0 + 0.055 * k).clamp(1.01, 1.08));
            let release_ms = Some((68.0 + 18.0 * k).round().clamp(45.0, 95.0) as u32);
            let frames = if closes {
                json!([
                    {"at": 0.0, "easing": "snappy"},
                    {"at": 0.34, "lift": lift, "scaleX": sx, "scaleY": sy, "easing": "spring"},
                    {"at": 0.68, "lift": round2(-lift * 0.25), "scaleX": round2(1.0 - (sx - 1.0) * 0.4), "scaleY": round2(1.0 + (1.0 - sy) * 0.35), "easing": "ease-in-out"},
                    {"at": 1.0}
                ])
            } else {
                json!([
                    {"at": 0.0, "easing": "snappy"},
                    {"at": 0.55, "lift": lift, "scaleX": sx, "scaleY": sy, "easing": "spring"},
                    {"at": 1.0, "lift": round2(lift * 0.9), "scaleX": sx, "scaleY": round2((sy + 0.02).min(0.95))}
                ])
            };
            (frames, release_ms)
        }
        "hover-lift" => {
            let lift = round2((-4.2 * k).clamp(-9.0, -1.8));
            let turn = round2(recipe["turn"].as_f64().unwrap_or(0.0).clamp(-7.0, 7.0));
            let frames = if closes {
                json!([
                    {"at": 0.0, "easing": "spring"},
                    {"at": 0.4, "lift": lift, "turn": turn, "scaleX": 0.98, "scaleY": 1.03, "easing": "ease-in-out"},
                    {"at": 1.0}
                ])
            } else {
                json!([
                    {"at": 0.0, "easing": "spring"},
                    {"at": 0.62, "lift": round2(lift * 1.12), "turn": turn, "scaleX": 0.98, "scaleY": 1.03, "easing": "snappy"},
                    {"at": 1.0, "lift": lift, "turn": turn, "scaleX": 1.0, "scaleY": 1.0}
                ])
            };
            (frames, None)
        }
        "bounce" => {
            let drop = round2((5.2 * k).clamp(2.0, 10.5));
            let up = round2((-4.6 * k).clamp(-9.5, -1.8));
            let sy_squash = round2((1.0 - 0.14 * k).clamp(0.76, 0.93));
            let sx_squash = round2((1.0 + 0.05 * k).clamp(1.01, 1.08));
            let sy_stretch = round2((1.0 + 0.07 * k).clamp(1.02, 1.12));
            let frames = json!([
                {"at": 0.0, "easing": "ease-in"},
                {"at": 0.24, "lift": drop, "scaleX": sx_squash, "scaleY": sy_squash, "easing": "spring"},
                {"at": 0.52, "lift": up, "scaleX": 0.96, "scaleY": sy_stretch, "easing": "ease-in-out"},
                {"at": 0.76, "lift": round2(drop * 0.35), "scaleX": 1.02, "scaleY": 0.96, "easing": "snappy"},
                {"at": 1.0}
            ]);
            (frames, None)
        }
        "double-press" => {
            let lift1 = round2((6.0 * k).clamp(2.5, 11.5));
            let sy1 = round2((1.0 - 0.16 * k).clamp(0.74, 0.93));
            let sx1 = round2((1.0 + 0.055 * k).clamp(1.01, 1.08));
            let lift2 = round2((lift1 * 0.55).clamp(1.5, 6.5));
            let sy2 = round2((1.0 - 0.09 * k).clamp(0.84, 0.95));
            let sx2 = round2((1.0 + 0.03 * k).clamp(1.01, 1.05));
            let frames = json!([
                {"at": 0.0, "easing": "snappy"},
                {"at": 0.22, "lift": lift1, "scaleX": sx1, "scaleY": sy1, "easing": "spring"},
                {"at": 0.44, "lift": round2(-lift1 * 0.18), "scaleX": 0.98, "scaleY": 1.03, "easing": "ease-in-out"},
                {"at": 0.62, "lift": lift2, "scaleX": sx2, "scaleY": sy2, "easing": "spring"},
                {"at": 0.80, "lift": 0.0, "scaleX": 1.0, "scaleY": 1.0, "easing": "ease-out"},
                {"at": 1.0}
            ]);
            (frames, Some(72))
        }
        _ => {
            let shrink = round2((1.0 - 0.055 * k).clamp(0.89, 0.97));
            let lift = round2((-1.8 * k).clamp(-4.0, -0.6));
            let frames = json!([
                {"at": 0.0, "easing": "ease-in-out"},
                {"at": 0.45, "scale": shrink, "lift": lift, "easing": "ease-in-out"},
                {"at": 1.0}
            ]);
            (frames, None)
        }
    }
}

fn compile_split_choreo(recipe: &Value, closes: bool) -> Value {
    let axis = match recipe["axis"].as_str() {
        Some("horizontal") => "horizontal",
        Some("vertical") => "vertical",
        _ => "diagonal",
    };
    let gap = round2(recipe["gap"].as_f64().unwrap_or(5.5).clamp(1.5, 11.5));
    let slide = round2(recipe["slide"].as_f64().unwrap_or(4.5).clamp(-9.5, 9.5));
    let fold = round2(recipe["fold"].as_f64().unwrap_or(0.0).clamp(0.0, 40.0));
    let hold_end = !closes && recipe["holdEnd"].as_bool().unwrap_or(false);

    let frames = if hold_end {
        json!([
            {"at": 0.0},
            {"at": 0.48, "gap": gap, "slide": slide, "fold": fold},
            {"at": 1.0, "gap": round2(gap * 0.88), "slide": round2(slide * 0.9), "fold": fold}
        ])
    } else {
        json!([
            {"at": 0.0},
            {"at": 0.28, "gap": gap, "slide": slide, "fold": fold},
            {"at": 0.58, "gap": round2(gap * 0.92), "slide": round2(slide * 0.95), "fold": fold},
            {"at": 0.82, "gap": 0.0, "slide": 0.0, "fold": 0.0},
            {"at": 1.0}
        ])
    };
    json!({ "axis": axis, "frames": frames })
}

fn compile_dual_arcs(recipe: &Value, closes: bool, context: Option<&BallSurfaceContext>) -> Vec<Value> {
    let (def_color, def_hl) = default_colors(context);
    let color = pick_hex(recipe["color"].as_str(), &def_color);
    let highlight = pick_hex(recipe["highlight"].as_str(), &def_hl);
    let radius = recipe["radius"].as_f64().unwrap_or(43.0).clamp(34.0, 47.0);
    let width = recipe["width"].as_f64().unwrap_or(4.2).clamp(1.5, 10.0);
    let start_deg = recipe["startAngle"].as_f64().unwrap_or(-135.0).clamp(-360.0, 360.0);
    let span_deg = recipe["span"].as_f64().unwrap_or(82.0).clamp(35.0, 130.0);
    let hold_end = !closes && recipe["holdEnd"].as_bool().unwrap_or(false);

    let arc_a = sample_arc_points(50.0, 50.0, radius, start_deg, span_deg, 7);
    let arc_b = sample_arc_points(50.0, 50.0, radius, start_deg + 180.0, span_deg, 7);

    let frames_a = if hold_end {
        json!([
            {"at": 0.0, "reveal": 0.0, "opacity": 0.0, "easing": "snappy"},
            {"at": 0.45, "reveal": 1.0, "opacity": 0.92, "easing": "ease-out"},
            {"at": 1.0, "reveal": 1.0, "opacity": 0.88}
        ])
    } else {
        json!([
            {"at": 0.0, "reveal": 0.0, "opacity": 0.0, "easing": "ease-in-out"},
            {"at": 0.34, "reveal": 1.0, "opacity": 0.92, "easing": "ease-out"},
            {"at": 0.62, "reveal": 1.0, "opacity": 0.72, "easing": "ease-in"},
            {"at": 0.80, "reveal": 0.0, "opacity": 0.0},
            {"at": 1.0, "reveal": 0.0, "opacity": 0.0}
        ])
    };
    let frames_b = if hold_end {
        json!([
            {"at": 0.0, "reveal": 0.0, "opacity": 0.0},
            {"at": 0.20, "reveal": 0.0, "opacity": 0.0, "easing": "snappy"},
            {"at": 0.70, "reveal": 1.0, "opacity": 0.86, "easing": "ease-out"},
            {"at": 1.0, "reveal": 1.0, "opacity": 0.82}
        ])
    } else {
        json!([
            {"at": 0.0, "reveal": 0.0, "opacity": 0.0},
            {"at": 0.18, "reveal": 0.0, "opacity": 0.0, "easing": "ease-in-out"},
            {"at": 0.52, "reveal": 1.0, "opacity": 0.88, "easing": "ease-out"},
            {"at": 0.78, "reveal": 1.0, "opacity": 0.68, "easing": "ease-in"},
            {"at": 0.94, "reveal": 0.0, "opacity": 0.0},
            {"at": 1.0, "reveal": 0.0, "opacity": 0.0}
        ])
    };
    vec![
        json!({ "kind": "ribbon", "points": arc_a, "color": color, "highlight": highlight, "width": round2(width), "frames": frames_a }),
        json!({ "kind": "ribbon", "points": arc_b, "color": color, "highlight": highlight, "width": round2((width * 0.82).max(1.5)), "frames": frames_b }),
    ]
}

fn compile_pulse_ring(recipe: &Value, closes: bool, context: Option<&BallSurfaceContext>) -> Value {
    let (def_color, def_hl) = default_colors(context);
    let color = pick_hex(recipe["color"].as_str(), &def_color);
    let highlight = pick_hex(recipe["highlight"].as_str(), &def_hl);
    let radius = recipe["radius"].as_f64().unwrap_or(43.5).clamp(35.0, 47.0);
    let width = recipe["width"].as_f64().unwrap_or(2.6).clamp(1.2, 6.0);
    let points = sample_arc_points(50.0, 50.0, radius, -90.0, 360.0, 12);
    let hold_end = !closes && recipe["holdEnd"].as_bool().unwrap_or(false);

    let frames = if hold_end {
        json!([
            {"at": 0.0, "scaleX": 0.90, "scaleY": 0.90, "opacity": 0.0, "easing": "spring"},
            {"at": 0.60, "scaleX": 1.02, "scaleY": 1.02, "opacity": 0.88, "easing": "ease-out"},
            {"at": 1.0, "scaleX": 1.0, "scaleY": 1.0, "opacity": 0.82}
        ])
    } else {
        json!([
            {"at": 0.0, "scaleX": 0.88, "scaleY": 0.88, "opacity": 0.0, "easing": "ease-out"},
            {"at": 0.38, "scaleX": 1.03, "scaleY": 1.03, "opacity": 0.85, "easing": "ease-in-out"},
            {"at": 0.72, "scaleX": 1.07, "scaleY": 1.07, "opacity": 0.0},
            {"at": 1.0, "scaleX": 0.88, "scaleY": 0.88, "opacity": 0.0}
        ])
    };
    json!({
        "kind": "ribbon",
        "points": points,
        "color": color,
        "highlight": highlight,
        "width": round2(width),
        "blend": glow_blend(context),
        "frames": frames
    })
}

fn compile_pendulum_sway(recipe: &Value, closes: bool) -> Value {
    let angle = round2(recipe["angle"].as_f64().unwrap_or(5.5).clamp(2.0, 8.0));
    let shift = round2(recipe["shift"].as_f64().unwrap_or(2.2).clamp(0.0, 4.0));
    if closes {
        json!([
            {"at": 0.0, "easing": "ease-in-out"},
            {"at": 0.24, "turn": angle, "shift": shift, "easing": "ease-in-out"},
            {"at": 0.56, "turn": round2(-angle * 0.85), "shift": round2(-shift * 0.85), "easing": "ease-in-out"},
            {"at": 0.80, "turn": round2(angle * 0.3), "shift": round2(shift * 0.3), "easing": "ease-out"},
            {"at": 1.0}
        ])
    } else {
        json!([
            {"at": 0.0, "easing": "spring"},
            {"at": 0.55, "turn": angle, "shift": shift, "easing": "snappy"},
            {"at": 1.0, "turn": round2(angle * 0.82), "shift": round2(shift * 0.8)}
        ])
    }
}

/// 星轨彗星绕球：三层精确刚体轨道（外柔光尾 + 锐利主光弧 + 菱形星核）沿球缘流畅巡航。
fn compile_comet_orbit(recipe: &Value, closes: bool, context: Option<&BallSurfaceContext>) -> Vec<Value> {
    let (def_color, def_hl) = default_colors(context);
    let color = pick_hex(recipe["color"].as_str(), &def_color);
    let highlight = pick_hex(recipe["highlight"].as_str(), &def_hl);
    let radius = recipe["radius"].as_f64().unwrap_or(44.5).clamp(36.0, 47.0);
    let start_deg = recipe["startAngle"].as_f64().unwrap_or(-120.0).clamp(-360.0, 360.0);
    let tail_deg = recipe["span"].as_f64().unwrap_or(54.0).clamp(24.0, 96.0);
    let width = recipe["width"].as_f64().unwrap_or(6.5).clamp(2.0, 10.0);
    let ccw = recipe["direction"].as_str() == Some("ccw") || recipe["direction"].as_f64().is_some_and(|d| d < 0.0);
    let sweep = if closes {
        if ccw { -360.0 } else { 360.0 }
    } else {
        let s = recipe["sweep"].as_f64().unwrap_or(140.0).clamp(-300.0, 300.0);
        if ccw && s > 0.0 { -s } else { s }
    };
    let tail_span = if sweep < 0.0 { tail_deg } else { -tail_deg };
    let tail_points = sample_arc_points(50.0, 50.0, radius, start_deg + tail_span, -tail_span, 7);
    let core_points = sample_arc_points(50.0, 50.0, radius, start_deg + tail_span * 0.45, -tail_span * 0.45, 5);
    let head_rad = start_deg * PI / 180.0;
    let hx = 50.0 + radius * head_rad.cos();
    let hy = 50.0 + radius * head_rad.sin();
    let nx = head_rad.cos();
    let ny = head_rad.sin();
    let tx = -ny;
    let ty = nx;
    let head_points = vec![
        [round2((hx + tx * 3.8).clamp(1.0, 99.0)), round2((hy + ty * 3.8).clamp(1.0, 99.0))],
        [round2((hx + nx * 2.2).clamp(1.0, 99.0)), round2((hy + ny * 2.2).clamp(1.0, 99.0))],
        [round2((hx - tx * 3.2).clamp(1.0, 99.0)), round2((hy - ty * 3.2).clamp(1.0, 99.0))],
        [round2((hx - nx * 2.2).clamp(1.0, 99.0)), round2((hy - ny * 2.2).clamp(1.0, 99.0))],
    ];

    let build_orbit = |pts: &[[f64; 2]], peak_opacity: f64| -> Value {
        let steps = if closes { 10usize } else { 5usize };
        let mut frames = Vec::with_capacity(steps + 1);
        for i in 0..=steps {
            let at = round2(i as f64 / steps as f64);
            let deg = sweep * (i as f64 / steps as f64);
            let (x, y, turn) = orbit_pose_for_points(pts, deg);
            let opacity = if closes {
                peak_opacity
            } else if i == 0 {
                0.0
            } else {
                peak_opacity
            };
            frames.push(json!({
                "at": at,
                "x": x,
                "y": y,
                "turn": turn,
                "opacity": round2(opacity),
                "easing": if closes { "linear" } else { "ease-out" }
            }));
        }
        Value::Array(frames)
    };

    vec![
        json!({
            "kind": "ribbon",
            "points": tail_points,
            "color": color,
            "highlight": highlight,
            "width": round2(width),
            "blend": glow_blend(context),
            "frames": build_orbit(&tail_points, 0.56)
        }),
        json!({
            "kind": "contour",
            "points": core_points,
            "color": color,
            "highlight": highlight,
            "width": round2((width * 0.37).clamp(1.6, 3.6)),
            "frames": build_orbit(&core_points, 0.96)
        }),
        json!({
            "kind": "facet",
            "points": head_points,
            "color": if is_dark_context(context) { highlight.clone() } else { color },
            "highlight": highlight,
            "frames": build_orbit(&head_points, 0.98)
        }),
    ]
}

/// 极光流光双带：球缘两侧错拍流淌的双层渐变光带，既有明暗呼吸又有曲率推进。
fn compile_aurora_ribbon(recipe: &Value, closes: bool, context: Option<&BallSurfaceContext>) -> Vec<Value> {
    let (def_color, def_hl) = default_colors(context);
    let color = pick_hex(recipe["color"].as_str(), &def_color);
    let highlight = pick_hex(recipe["highlight"].as_str(), &def_hl);
    let secondary = pick_hex(recipe["secondaryColor"].as_str(), if is_dark_context(context) { "#8EA8FF" } else { "#5A7EA6" });
    let radius = recipe["radius"].as_f64().unwrap_or(43.5).clamp(36.0, 47.0);
    let width = recipe["width"].as_f64().unwrap_or(7.2).clamp(3.0, 12.0);
    let start_deg = recipe["startAngle"].as_f64().unwrap_or(-145.0).clamp(-360.0, 360.0);
    let span = recipe["span"].as_f64().unwrap_or(112.0).clamp(60.0, 160.0);
    let sweep = recipe["sweep"].as_f64().unwrap_or(95.0).clamp(-180.0, 180.0);

    let pts_a = sample_arc_points(50.0, 50.0, radius, start_deg, span, 7);
    let pts_b = sample_arc_points(50.0, 50.0, (radius - 2.6).max(34.0), start_deg + 170.0, span * 0.85, 7);
    let build_flow = |pts: &[[f64; 2]], dir: f64, delay: f64| -> Value {
        let p0 = orbit_pose_for_points(pts, -dir * sweep * 0.35);
        let p1 = orbit_pose_for_points(pts, 0.0);
        let p2 = orbit_pose_for_points(pts, dir * sweep * 0.45);
        let p3 = orbit_pose_for_points(pts, dir * sweep * 0.72);
        if !closes {
            return json!([
                {"at": 0.0, "x": p0.0, "y": p0.1, "turn": p0.2, "opacity": 0.0, "reveal": 0.2, "easing": "ease-out"},
                {"at": 0.55, "x": p1.0, "y": p1.1, "turn": p1.2, "opacity": 0.92, "reveal": 1.0, "easing": "ease-out"},
                {"at": 1.0, "x": p2.0, "y": p2.1, "turn": p2.2, "opacity": 0.88, "reveal": 1.0}
            ]);
        }
        let a1 = round2((0.18 + delay).min(0.45));
        let a2 = round2((0.48 + delay).min(0.72));
        let a3 = round2((0.76 + delay).min(0.92));
        json!([
            {"at": 0.0, "x": p0.0, "y": p0.1, "turn": p0.2, "opacity": 0.0, "reveal": 0.15, "easing": "ease-in-out"},
            {"at": a1, "x": p1.0, "y": p1.1, "turn": p1.2, "opacity": 0.88, "reveal": 0.92, "easing": "ease-in-out"},
            {"at": a2, "x": p2.0, "y": p2.1, "turn": p2.2, "opacity": 0.94, "reveal": 1.0, "easing": "ease-out"},
            {"at": a3, "x": p3.0, "y": p3.1, "turn": p3.2, "opacity": 0.0, "reveal": 0.25},
            {"at": 1.0, "x": p0.0, "y": p0.1, "turn": p0.2, "opacity": 0.0, "reveal": 0.15}
        ])
    };
    vec![
        json!({
            "kind": "ribbon",
            "points": pts_a,
            "color": color,
            "highlight": highlight,
            "width": round2(width),
            "blend": glow_blend(context),
            "frames": build_flow(&pts_a, 1.0, 0.0)
        }),
        json!({
            "kind": "ribbon",
            "points": pts_b,
            "color": secondary,
            "highlight": highlight,
            "width": round2((width * 0.7).clamp(2.4, 9.0)),
            "blend": glow_blend(context),
            "frames": build_flow(&pts_b, -1.0, 0.14)
        }),
    ]
}

/// 水波涟漪扩散：两圈以球心 (50,50) 对称展开的细环错拍向外漾开，清爽克制。
fn compile_ripple_wave(recipe: &Value, closes: bool, context: Option<&BallSurfaceContext>) -> Vec<Value> {
    let (def_color, def_hl) = default_colors(context);
    let color = pick_hex(recipe["color"].as_str(), &def_color);
    let highlight = pick_hex(recipe["highlight"].as_str(), &def_hl);
    let width = recipe["width"].as_f64().unwrap_or(2.2).clamp(1.2, 5.0);
    let radius = recipe["radius"].as_f64().unwrap_or(44.0).clamp(34.0, 46.5);
    // 12 点平滑闭合圆环（ribbon Catmull-Rom 曲线），中心严格在 (50,50)
    let ring = sample_arc_points(50.0, 50.0, radius, -90.0, 360.0, 12);
    if !closes {
        return vec![json!({
            "kind": "ribbon",
            "points": ring,
            "color": color,
            "highlight": highlight,
            "width": round2(width),
            "frames": [
                {"at": 0.0, "scaleX": 0.78, "scaleY": 0.78, "opacity": 0.0, "easing": "ease-out"},
                {"at": 0.55, "scaleX": 1.01, "scaleY": 1.01, "opacity": 0.86, "easing": "ease-out"},
                {"at": 1.0, "scaleX": 1.0, "scaleY": 1.0, "opacity": 0.78}
            ]
        })];
    }
    vec![
        json!({
            "kind": "ribbon",
            "points": ring,
            "color": color,
            "highlight": highlight,
            "width": round2(width),
            "frames": [
                {"at": 0.0, "scaleX": 0.68, "scaleY": 0.68, "opacity": 0.0, "easing": "ease-out"},
                {"at": 0.16, "scaleX": 0.78, "scaleY": 0.78, "opacity": 0.88, "easing": "ease-out"},
                {"at": 0.62, "scaleX": 1.05, "scaleY": 1.05, "opacity": 0.0},
                {"at": 1.0, "scaleX": 0.68, "scaleY": 0.68, "opacity": 0.0}
            ]
        }),
        json!({
            "kind": "ribbon",
            "points": ring,
            "color": color,
            "highlight": highlight,
            "width": round2((width * 0.75).max(1.2)),
            "frames": [
                {"at": 0.0, "scaleX": 0.68, "scaleY": 0.68, "opacity": 0.0},
                {"at": 0.34, "scaleX": 0.68, "scaleY": 0.68, "opacity": 0.0, "easing": "ease-out"},
                {"at": 0.50, "scaleX": 0.80, "scaleY": 0.80, "opacity": 0.76, "easing": "ease-out"},
                {"at": 0.92, "scaleX": 1.06, "scaleY": 1.06, "opacity": 0.0},
                {"at": 1.0, "scaleX": 0.68, "scaleY": 0.68, "opacity": 0.0}
            ]
        }),
    ]
}

/// 雷达扇光扫描：外圈渐变弧扇 + 锋利前导光标沿球缘 360° 巡扫，科技仪表质感。
fn compile_radar_sweep(recipe: &Value, closes: bool, context: Option<&BallSurfaceContext>) -> Vec<Value> {
    let (def_color, def_hl) = default_colors(context);
    let color = pick_hex(recipe["color"].as_str(), &def_color);
    let highlight = pick_hex(recipe["highlight"].as_str(), &def_hl);
    let start_deg = recipe["startAngle"].as_f64().unwrap_or(-90.0).clamp(-360.0, 360.0);
    let span = recipe["span"].as_f64().unwrap_or(52.0).clamp(25.0, 90.0);
    let outer_r = recipe["radius"].as_f64().unwrap_or(46.5).clamp(38.0, 47.0);
    let inner_r = (outer_r - 12.0).max(30.0);
    let ccw = recipe["direction"].as_str() == Some("ccw") || recipe["direction"].as_f64().is_some_and(|d| d < 0.0);
    let sweep = if closes {
        if ccw { -360.0 } else { 360.0 }
    } else {
        let s = recipe["sweep"].as_f64().unwrap_or(150.0).clamp(-300.0, 300.0);
        if ccw && s > 0.0 { -s } else { s }
    };
    let tail_start = if sweep < 0.0 { start_deg } else { start_deg - span };
    let outer = sample_arc_points(50.0, 50.0, outer_r, tail_start, span, 5);
    let mut inner = sample_arc_points(50.0, 50.0, inner_r, tail_start, span, 4);
    inner.reverse();
    let mut wedge = outer;
    wedge.extend(inner);

    let lead_rad = start_deg * PI / 180.0;
    let lead = vec![
        [round2(50.0 + inner_r * lead_rad.cos()), round2(50.0 + inner_r * lead_rad.sin())],
        [round2(50.0 + ((inner_r + outer_r) * 0.5) * lead_rad.cos()), round2(50.0 + ((inner_r + outer_r) * 0.5) * lead_rad.sin())],
        [round2(50.0 + outer_r * lead_rad.cos()), round2(50.0 + outer_r * lead_rad.sin())],
    ];
    let build = |pts: &[[f64; 2]], peak: f64| -> Value {
        let steps = if closes { 10usize } else { 5usize };
        let mut frames = Vec::with_capacity(steps + 1);
        for i in 0..=steps {
            let (x, y, turn) = orbit_pose_for_points(pts, sweep * (i as f64 / steps as f64));
            frames.push(json!({
                "at": round2(i as f64 / steps as f64),
                "x": x, "y": y, "turn": turn,
                "opacity": if !closes && i == 0 { 0.0 } else { round2(peak) },
                "easing": if closes { "linear" } else { "ease-out" }
            }));
        }
        Value::Array(frames)
    };
    vec![
        json!({
            "kind": "facet",
            "points": wedge,
            "color": color,
            "highlight": highlight,
            "blend": glow_blend(context),
            "frames": build(&wedge, if is_dark_context(context) { 0.52 } else { 0.34 })
        }),
        json!({
            "kind": "contour",
            "points": lead,
            "color": color,
            "highlight": highlight,
            "width": 2.4,
            "frames": build(&lead, 0.95)
        }),
    ]
}

/// 琉璃棱镜折射：对角两枚收尖月牙高光贴合球面曲率错拍掠过。
fn compile_prism_shimmer(recipe: &Value, closes: bool, context: Option<&BallSurfaceContext>) -> Vec<Value> {
    let mut r1 = recipe.clone();
    if r1.get("startAngle").is_none() { r1["startAngle"] = json!(-148.0); }
    if r1.get("span").is_none() { r1["span"] = json!(62.0); }
    if r1.get("sweep").is_none() { r1["sweep"] = json!(118.0); }
    if r1.get("width").is_none() { r1["width"] = json!(6.5); }
    let mut layers = compile_arc_glint(&r1, closes, context);
    let (def_color, def_hl) = default_colors(context);
    let color = pick_hex(recipe["color"].as_str(), &def_color);
    let highlight = pick_hex(recipe["highlight"].as_str(), &def_hl);
    let counter_pts = sample_arc_points(50.0, 50.0, 44.0, 28.0, 48.0, 5);
    let c0 = orbit_pose_for_points(&counter_pts, -35.0);
    let c1 = orbit_pose_for_points(&counter_pts, 5.0);
    let c2 = orbit_pose_for_points(&counter_pts, 45.0);
    layers.push(json!({
        "kind": "contour",
        "points": counter_pts,
        "color": color,
        "highlight": highlight,
        "width": 2.2,
        "frames": if closes {
            json!([
                {"at": 0.0, "x": c0.0, "y": c0.1, "turn": c0.2, "opacity": 0.0},
                {"at": 0.24, "x": c0.0, "y": c0.1, "turn": c0.2, "opacity": 0.0, "easing": "ease-out"},
                {"at": 0.52, "x": c1.0, "y": c1.1, "turn": c1.2, "opacity": 0.88, "easing": "ease-in-out"},
                {"at": 0.78, "x": c2.0, "y": c2.1, "turn": c2.2, "opacity": 0.0},
                {"at": 1.0, "x": c2.0, "y": c2.1, "turn": c2.2, "opacity": 0.0}
            ])
        } else {
            json!([
                {"at": 0.0, "x": c0.0, "y": c0.1, "turn": c0.2, "opacity": 0.0, "easing": "ease-out"},
                {"at": 0.65, "x": c1.0, "y": c1.1, "turn": c1.2, "opacity": 0.9, "easing": "ease-out"},
                {"at": 1.0, "x": c2.0, "y": c2.1, "turn": c2.2, "opacity": 0.85}
            ])
        }
    }));
    layers
}

/// 果冻 Q 弹活力：三拍体积守恒弹性压扁与舒展过冲，小尺寸下也有饱满触感。
fn compile_jelly_pop(recipe: &Value, state: &str, closes: bool) -> (Value, Option<u32>) {
    let k = recipe["intensity"].as_f64().unwrap_or(1.05).clamp(0.5, 1.3);
    let sx_wide = round2((1.0 + 0.075 * k).clamp(1.02, 1.08));
    let sy_flat = round2((1.0 - 0.18 * k).clamp(0.74, 0.92));
    let sx_tall = round2((1.0 - 0.065 * k).clamp(0.90, 0.97));
    let sy_tall = round2((1.0 + 0.10 * k).clamp(1.03, 1.14));
    let lift_dn = round2((4.8 * k).clamp(2.0, 7.5));
    let lift_up = round2((-3.8 * k).clamp(-6.5, -1.5));
    let turn = round2(recipe["turn"].as_f64().unwrap_or(0.0).clamp(-7.0, 7.0));
    if !closes && state == "hover" {
        return (
            json!([
                {"at": 0.0, "easing": "spring"},
                {"at": 0.52, "lift": lift_up, "turn": turn, "scaleX": sx_tall, "scaleY": sy_tall, "easing": "snappy"},
                {"at": 1.0, "lift": round2(lift_up * 0.82), "turn": turn, "scaleX": 0.99, "scaleY": 1.02}
            ]),
            None,
        );
    }
    if !closes {
        return (
            json!([
                {"at": 0.0, "easing": "snappy"},
                {"at": 0.42, "lift": lift_dn, "scaleX": sx_wide, "scaleY": sy_flat, "easing": "spring"},
                {"at": 0.78, "lift": round2(lift_dn * 0.65), "scaleX": round2(1.0 + (sx_wide - 1.0) * 0.7), "scaleY": round2(sy_flat + 0.04), "easing": "snappy"},
                {"at": 1.0, "lift": round2(lift_dn * 0.75), "scaleX": round2(1.0 + (sx_wide - 1.0) * 0.78), "scaleY": round2(sy_flat + 0.03)}
            ]),
            Some(78),
        );
    }
    (
        json!([
            {"at": 0.0, "easing": "ease-in"},
            {"at": 0.18, "lift": lift_dn, "scaleX": sx_wide, "scaleY": sy_flat, "easing": "spring"},
            {"at": 0.40, "lift": lift_up, "scaleX": sx_tall, "scaleY": sy_tall, "easing": "ease-in-out"},
            {"at": 0.58, "lift": round2(lift_dn * 0.35), "scaleX": round2(1.0 + (sx_wide - 1.0) * 0.45), "scaleY": round2(1.0 - (1.0 - sy_flat) * 0.42), "easing": "spring"},
            {"at": 0.74, "lift": round2(lift_up * 0.25), "scaleX": 0.985, "scaleY": 1.025, "easing": "ease-out"},
            {"at": 0.86},
            {"at": 1.0}
        ]),
        None,
    )
}

/// 将模型输出的语义动效原语（`recipes`）确定性编译为标准 v3 `frames` / `layers` / `split`。
/// 如果未包含 `recipes`，保持原 JSON 不变并返回 `Ok(false)`。
pub(crate) fn compile_shell_recipes(
    value: &mut Value,
    context: Option<&BallSurfaceContext>,
) -> Result<bool, String> {
    let Some(states) = value.get_mut("states").and_then(Value::as_object_mut) else {
        return Ok(false);
    };
    let mut compiled_any = false;
    for (state, scene) in states.iter_mut() {
        let Some(scene_obj) = scene.as_object_mut() else {
            continue;
        };
        let Some(recipes_val) = scene_obj.remove("recipes") else {
            continue;
        };
        let Some(recipes) = recipes_val.as_array() else {
            return Err(format!("{state}.recipes 须为数组。"));
        };
        if recipes.is_empty() {
            continue;
        }
        compiled_any = true;
        let closes = !matches!(state.as_str(), "hover" | "pressed");
        let mut layers = scene_obj
            .get("layers")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();

        for recipe in recipes.iter().take(4) {
            let raw_kind = recipe["kind"].as_str().unwrap_or("").trim().to_ascii_lowercase();
            match raw_kind.as_str() {
                "arc-glint" | "glint" | "light-sweep" => {
                    layers.extend(compile_arc_glint(recipe, closes, context));
                }
                "rim-sweep" | "rim" | "border-sweep" => {
                    layers.push(compile_rim_sweep(recipe, closes, context));
                }
                "edge-wash" | "wash" | "glow" | "aura" => {
                    layers.push(compile_edge_wash(recipe, closes, context));
                }
                "elastic-body" | "elastic" | "press" => {
                    let (frames, release_ms) = compile_elastic_body(recipe, state, closes);
                    scene_obj.insert("frames".into(), frames);
                    if state == "pressed" && !scene_obj.contains_key("releaseMs") {
                        if let Some(ms) = release_ms {
                            scene_obj.insert("releaseMs".into(), json!(ms));
                        }
                    }
                }
                "split-choreo" | "split" => {
                    scene_obj.insert("split".into(), compile_split_choreo(recipe, closes));
                }
                "dual-arcs" | "arcs" => {
                    layers.extend(compile_dual_arcs(recipe, closes, context));
                }
                "pulse-ring" | "pulse" | "ring" => {
                    layers.push(compile_pulse_ring(recipe, closes, context));
                }
                "pendulum-sway" | "pendulum" | "sway" => {
                    scene_obj.insert("frames".into(), compile_pendulum_sway(recipe, closes));
                }
                "comet-orbit" | "comet" | "orbit" | "star-orbit" => {
                    layers.extend(compile_comet_orbit(recipe, closes, context));
                }
                "aurora-ribbon" | "aurora" | "ribbon-flow" => {
                    layers.extend(compile_aurora_ribbon(recipe, closes, context));
                }
                "ripple-wave" | "ripple" | "wave" => {
                    layers.extend(compile_ripple_wave(recipe, closes, context));
                }
                "radar-sweep" | "radar" | "scan" => {
                    layers.extend(compile_radar_sweep(recipe, closes, context));
                }
                "prism-shimmer" | "prism" | "shimmer" | "glass" => {
                    layers.extend(compile_prism_shimmer(recipe, closes, context));
                }
                "jelly-pop" | "jelly" | "bounce-pop" => {
                    let (frames, release_ms) = compile_jelly_pop(recipe, state, closes);
                    scene_obj.insert("frames".into(), frames);
                    if state == "pressed" && !scene_obj.contains_key("releaseMs") {
                        if let Some(ms) = release_ms {
                            scene_obj.insert("releaseMs".into(), json!(ms));
                        }
                    }
                }
                other => {
                    return Err(format!(
                        "{state}.recipes 包含未知原语 {other}。支持 comet-orbit、aurora-ribbon、ripple-wave、radar-sweep、prism-shimmer、jelly-pop、arc-glint、rim-sweep、edge-wash、elastic-body、split-choreo、dual-arcs、pulse-ring、pendulum-sway。"
                    ));
                }
            }
        }
        if !layers.is_empty() {
            layers.truncate(6);
            scene_obj.insert("layers".into(), Value::Array(layers));
        }
        if !scene_obj.get("frames").is_some_and(Value::is_array) {
            scene_obj.insert("frames".into(), json!([{"at": 0}, {"at": 1}]));
        }
    }
    if compiled_any {
        value["version"] = json!(3);
    }
    Ok(compiled_any)
}

/// 美学质量门禁：检查中心读数侵占与球面对比度，避免“合法但难看”的 AI 产出。
pub(crate) fn evaluate_shell_aesthetics(
    value: &Value,
    context: Option<&BallSurfaceContext>,
) -> Result<(), String> {
    if value["version"] != 3 {
        return Ok(());
    }
    let Some(states) = value["states"].as_object() else {
        return Ok(());
    };
    let paper = context
        .and_then(|c| c.paper_color.as_deref())
        .filter(|c| is_hex_color(c));

    for (state, scene) in states {
        let Some(layers) = scene["layers"].as_array().filter(|l| !l.is_empty()) else {
            continue;
        };
        let mut max_contrast: f64 = 0.0;
        let mut checked_colors = false;

        for layer in layers {
            let kind = layer["kind"].as_str().unwrap_or("");
            let width = layer["width"].as_f64().unwrap_or(4.0);
            let peak_opacity = layer["frames"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|f| f["opacity"].as_f64().unwrap_or(1.0))
                .fold(0.0_f64, f64::max);

            // 1. 中心读数安全区 (35..65, 35..65) 大面积实色侵占检测
            if peak_opacity >= 0.55 && (kind == "facet" || (kind == "ribbon" && width >= 8.0)) {
                if let Some(points) = layer["points"].as_array().filter(|p| p.len() >= 3) {
                    let mut min_x = 100.0_f64;
                    let mut max_x = 0.0_f64;
                    let mut min_y = 100.0_f64;
                    let mut max_y = 0.0_f64;
                    let mut inside_center = 0usize;
                    for pt in points {
                        if let (Some(x), Some(y)) = (pt[0].as_f64(), pt[1].as_f64()) {
                            min_x = min_x.min(x);
                            max_x = max_x.max(x);
                            min_y = min_y.min(y);
                            max_y = max_y.max(y);
                            if (35.0..=65.0).contains(&x) && (35.0..=65.0).contains(&y) {
                                inside_center += 1;
                            }
                        }
                    }
                    let span_x = max_x - min_x;
                    let span_y = max_y - min_y;
                    let thick_block = kind != "facet" || (span_x > 14.0 && span_y > 14.0);
                    let covers_center_box = min_x <= 36.0 && max_x >= 64.0 && min_y <= 36.0 && max_y >= 64.0;
                    let mostly_in_center = inside_center * 2 > points.len();
                    if thick_block && (covers_center_box || mostly_in_center) {
                        return Err(format!(
                            "{state} 的图形大面积盖住了中心读数区 (35..65)。请把形状移至球缘外圈（半径 32–46），或改用 recipes 中的 arc-glint / rim-sweep / edge-wash 语义原语。"
                        ));
                    }
                }
            }

            // 2. 与当前球面底色的最低可见对比度或冷暖色差检查
            if let Some(paper_hex) = paper {
                for key in ["color", "highlight"] {
                    if let Some(hex) = layer[key].as_str() {
                        if let Some(ratio) = contrast_ratio(hex, paper_hex) {
                            checked_colors = true;
                            let chroma_boost = match (parse_rgb(hex), parse_rgb(paper_hex)) {
                                (Some([r1, g1, b1]), Some([r2, g2, b2])) => {
                                    let dist = ((r1 - r2).powi(2) + (g1 - g2).powi(2) + (b1 - b2).powi(2)).sqrt();
                                    if dist >= 0.16 { 0.25 } else { 0.0 }
                                }
                                _ => 0.0,
                            };
                            max_contrast = max_contrast.max(ratio + chroma_boost);
                        }
                    }
                }
            }
        }

        if checked_colors && max_contrast < 1.32 {
            let paper_hex = paper.unwrap_or("");
            return Err(format!(
                "{state} 图层配色与当前球面底色 {paper_hex} 过于接近（对比度仅 {:.2}），在桌面小球上难以看清。请拉开明暗对比或使用主题强调色。",
                max_contrast
            ));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ball_shell;

    #[test]
    fn recipes_compile_to_valid_v3_ball_shell_motion() {
        let mut raw = json!({
            "format": "edgenote.ball-shell-motion",
            "version": 3,
            "name": "青釉掠光与弹性按压",
            "states": {
                "idle": {
                    "durationMs": 3200,
                    "recipes": [
                        { "kind": "arc-glint", "startAngle": -140, "sweep": 120, "width": 8 }
                    ]
                },
                "hover": {
                    "durationMs": 420,
                    "recipes": [
                        { "kind": "elastic-body", "mode": "hover-lift", "intensity": 1.0 },
                        { "kind": "rim-sweep", "startAngle": -110, "sweep": 130, "holdEnd": true }
                    ]
                },
                "pressed": {
                    "durationMs": 180,
                    "recipes": [
                        { "kind": "elastic-body", "mode": "press", "intensity": 1.1 }
                    ]
                },
                "due": {
                    "durationMs": 960,
                    "recipes": [
                        { "kind": "split-choreo", "axis": "diagonal", "gap": 6, "slide": 5, "fold": 12 }
                    ]
                }
            }
        });
        let ctx = BallSurfaceContext {
            tone: Some("light".into()),
            paper_color: Some("#F8F5EB".into()),
            accent_color: Some("#537E78".into()),
            shape: Some("circle".into()),
        };
        assert!(compile_shell_recipes(&mut raw, Some(&ctx)).unwrap());
        assert!(evaluate_shell_aesthetics(&raw, Some(&ctx)).is_ok());
        let bytes = serde_json::to_vec(&raw).unwrap();
        let parsed = ball_shell::parse(&bytes).expect("compiled recipes must pass strict v3 schema validation");
        assert!(!parsed.is_static());
    }

    #[test]
    fn aesthetics_rejects_center_blocking_slab_and_low_contrast_layers() {
        let blocked = json!({
            "format": "edgenote.ball-shell-motion",
            "version": 3,
            "name": "遮挡测试",
            "states": {
                "idle": {
                    "durationMs": 2000,
                    "frames": [{"at": 0}, {"at": 1}],
                    "layers": [{
                        "kind": "facet",
                        "points": [[20, 20], [80, 20], [80, 80], [20, 80]],
                        "color": "#334455",
                        "frames": [{"at": 0, "opacity": 0.9}, {"at": 1, "opacity": 0.9}]
                    }]
                }
            }
        });
        let err = evaluate_shell_aesthetics(&blocked, None).unwrap_err();
        assert!(err.contains("中心读数区"), "{err}");

        let invisible = json!({
            "format": "edgenote.ball-shell-motion",
            "version": 3,
            "name": "浅底白线",
            "states": {
                "idle": {
                    "durationMs": 2000,
                    "frames": [{"at": 0}, {"at": 1}],
                    "layers": [{
                        "kind": "contour",
                        "points": [[18, 22], [50, 10], [82, 22]],
                        "color": "#FBF9F2",
                        "highlight": "#FFFFFF",
                        "width": 3,
                        "frames": [{"at": 0, "reveal": 0}, {"at": 0.5, "reveal": 1}, {"at": 1, "reveal": 0}]
                    }]
                }
            }
        });
        let ctx = BallSurfaceContext {
            tone: Some("light".into()),
            paper_color: Some("#F8F5EB".into()),
            accent_color: None,
            shape: Some("circle".into()),
        };
        let err = evaluate_shell_aesthetics(&invisible, Some(&ctx)).unwrap_err();
        assert!(err.contains("对比度"), "{err}");
    }

    #[test]
    fn extended_recipes_and_v3_sanitizer_produce_valid_motions() {
        let mut raw = json!({
            "format": "edgenote.ball-shell-motion",
            "version": 3,
            "name": "双弧与脉冲节拍",
            "states": {
                "idle": {
                    "durationMs": 3000,
                    "recipes": [
                        { "kind": "dual-arcs", "startAngle": -135, "span": 80 },
                        { "kind": "elastic-body", "mode": "double-press", "intensity": 1.0 }
                    ]
                },
                "focus": {
                    "durationMs": 2600,
                    "recipes": [
                        { "kind": "pulse-ring", "radius": 44, "width": 2.4 }
                    ]
                },
                "hover": {
                    "durationMs": 420,
                    "recipes": [
                        { "kind": "pendulum-sway", "angle": 5.0, "shift": 2.0 }
                    ]
                }
            }
        });
        assert!(compile_shell_recipes(&mut raw, None).unwrap());
        let parsed = ball_shell::parse(&serde_json::to_vec(&raw).unwrap())
            .expect("extended recipes must compile to strict v3 motion");
        assert!(!parsed.is_static());

        let mut noisy = json!({
            "format": "edgenote.ball-shell-motion",
            "version": 3,
            "name": "容错归一",
            "states": {
                "idle": {
                    "durationMs": 9500,
                    "frames": [{"at": 0}, {"at": 0.5, "lift": 15.0}, {"at": 1}],
                    "layers": [{
                        "kind": "contour",
                        "points": [[-2, 20], [50, 8], [102, 20]],
                        "color": "#369",
                        "highlight": "#aabbccff",
                        "width": 22,
                        "frames": [{"at": 20, "reveal": 0}, {"at": 80, "reveal": 1.2}]
                    }]
                }
            }
        });
        assert!(sanitize_generated_shell(&mut noisy));
        assert_eq!(noisy["states"]["idle"]["durationMs"], 8000);
        assert_eq!(noisy["states"]["idle"]["layers"][0]["color"], "#336699");
        assert_eq!(noisy["states"]["idle"]["layers"][0]["highlight"], "#AABBCC");
        let parsed_noisy = ball_shell::parse(&serde_json::to_vec(&noisy).unwrap())
            .expect("sanitized noisy v3 motion should pass validation");
        assert!(!parsed_noisy.is_static());
    }

    #[test]
    fn six_new_procedural_recipes_compile_and_pass_aesthetics_on_light_and_dark() {
        let light_ctx = BallSurfaceContext {
            tone: Some("light".into()),
            paper_color: Some("#F8F5EB".into()),
            accent_color: Some("#4D7770".into()),
            shape: Some("circle".into()),
        };
        let dark_ctx = BallSurfaceContext {
            tone: Some("dark".into()),
            paper_color: Some("#1C222A".into()),
            accent_color: Some("#66D6C4".into()),
            shape: Some("circle".into()),
        };

        for (label, ctx, expect_screen) in [
            ("light", &light_ctx, false),
            ("dark", &dark_ctx, true),
        ] {
            let mut raw = json!({
                "format": "edgenote.ball-shell-motion",
                "version": 3,
                "name": format!("六大新配方-{label}"),
                "states": {
                    "idle": {
                        "durationMs": 3400,
                        "recipes": [
                            { "kind": "comet-orbit", "startAngle": -135, "radius": 44, "span": 56 }
                        ]
                    },
                    "focus": {
                        "durationMs": 3600,
                        "recipes": [
                            { "kind": "aurora-ribbon", "startAngle": -125, "span": 100 }
                        ]
                    },
                    "upcoming": {
                        "durationMs": 3000,
                        "recipes": [
                            { "kind": "ripple-wave", "radius": 44.5, "width": 2.4 }
                        ]
                    },
                    "deadline": {
                        "durationMs": 2800,
                        "recipes": [
                            { "kind": "radar-sweep", "startAngle": -100, "span": 54, "radius": 44 }
                        ]
                    },
                    "hover": {
                        "durationMs": 420,
                        "recipes": [
                            { "kind": "prism-shimmer", "startAngle": -130, "holdEnd": true },
                            { "kind": "jelly-pop", "intensity": 0.9 }
                        ]
                    },
                    "pressed": {
                        "durationMs": 190,
                        "recipes": [
                            { "kind": "jelly-pop", "intensity": 1.1 }
                        ]
                    }
                }
            });

            assert!(compile_shell_recipes(&mut raw, Some(ctx)).unwrap(), "{label} should compile");
            evaluate_shell_aesthetics(&raw, Some(ctx))
                .unwrap_or_else(|err| panic!("{label} aesthetics failed: {err}"));

            let idle_layers = raw["states"]["idle"]["layers"].as_array().unwrap();
            assert_eq!(idle_layers.len(), 3, "{label} comet-orbit should emit 3 layers");
            let first_blend = idle_layers[0]["blend"].as_str().unwrap_or("normal");
            assert_eq!(
                first_blend == "screen",
                expect_screen,
                "{label} blend mismatch: got {first_blend}"
            );
            assert!(
                raw["states"]["pressed"]["releaseMs"].as_u64().is_some(),
                "{label} jelly-pop pressed should include releaseMs"
            );

            let bytes = serde_json::to_vec(&raw).unwrap();
            let parsed = ball_shell::parse(&bytes)
                .unwrap_or_else(|err| panic!("{label} strict v3 parse failed: {err}"));
            assert!(!parsed.is_static());
            let hover_lift = raw["states"]["hover"]["frames"][1]["lift"].as_f64().unwrap_or(0.0);
            assert!(hover_lift < 0.0, "{label} hover jelly-pop should lift upward, got {hover_lift}");
            let pressed_lift = raw["states"]["pressed"]["frames"][1]["lift"].as_f64().unwrap_or(0.0);
            assert!(pressed_lift > 0.0, "{label} pressed jelly-pop should press downward, got {pressed_lift}");
        }

        let mut ccw_raw = json!({
            "format": "edgenote.ball-shell-motion",
            "version": 3,
            "name": "逆向轨光与雷达",
            "states": {
                "idle": {
                    "durationMs": 3200,
                    "recipes": [
                        { "kind": "comet-orbit", "direction": -1, "width": 5.0 },
                        { "kind": "radar-sweep", "direction": -1, "radius": 43.0 }
                    ]
                }
            }
        });
        assert!(compile_shell_recipes(&mut ccw_raw, None).unwrap());
        let layers = ccw_raw["states"]["idle"]["layers"].as_array().unwrap();
        assert!(layers[0]["frames"].as_array().unwrap().last().unwrap()["turn"].as_f64().unwrap() < 0.0);
        assert!(layers[3]["frames"].as_array().unwrap().last().unwrap()["turn"].as_f64().unwrap() < 0.0);
        assert!(ball_shell::parse(&serde_json::to_vec(&ccw_raw).unwrap()).is_ok());
    }
}
