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

fn sanitize_frame_times(frames: &mut Vec<Value>) -> bool {
    if frames.is_empty() {
        return false;
    }
    let mut changed = false;
    frames.retain(|f| f.is_object() && f["at"].as_f64().is_some_and(f64::is_finite));
    if frames.is_empty() {
        return true;
    }
    let max_at = frames.iter().filter_map(|f| f["at"].as_f64()).fold(0.0_f64, f64::max);
    if max_at > 1.0 && max_at <= 100.0 {
        for f in frames.iter_mut() {
            if let Some(at) = f["at"].as_f64() {
                f["at"] = json!(round2((at / 100.0).clamp(0.0, 1.0)));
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

/// 对 AI 生成的原始 JSON 做安全容错归一化（钳位轻微越界、展开简写色值、补齐首尾帧），
/// 避免因极小浮点或格式细节反复打回。仅用于 AI 生成链路，不影响严格文件导入。
pub(crate) fn sanitize_generated_shell(value: &mut Value) -> bool {
    let version = value["version"].as_u64().unwrap_or(0);
    if version != 3 {
        return false;
    }
    let Some(states) = value.get_mut("states").and_then(Value::as_object_mut) else {
        return false;
    };
    let mut changed = false;
    let (lift_max, sy_min, sy_max) = if version == 3 { (12.0, 0.72, 1.15) } else { (4.0, 0.88, 1.08) };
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
        if let Some(dur) = scene_obj.get("durationMs").and_then(Value::as_f64) {
            let max_dur = if state == "due" { 6000.0 } else { 8000.0 };
            let c = dur.round().clamp(120.0, max_dur);
            if (c - dur).abs() > 1e-6 {
                scene_obj.insert("durationMs".into(), json!(c as u32));
                changed = true;
            }
        }
        if let Some(rel) = scene_obj.get("releaseMs").and_then(Value::as_f64) {
            if state == "pressed" && version == 3 {
                let c = rel.round().clamp(1.0, 100.0);
                if (c - rel).abs() > 1e-6 {
                    scene_obj.insert("releaseMs".into(), json!(c as u32));
                    changed = true;
                }
            } else {
                scene_obj.remove("releaseMs");
                changed = true;
            }
        }
        if let Some(frames) = scene_obj.get_mut("frames").and_then(Value::as_array_mut) {
            if sanitize_frame_times(frames) {
                changed = true;
            }
            for frame in frames.iter_mut().filter_map(Value::as_object_mut) {
                clamp_field(frame, "shift", -4.0, 4.0, &mut changed);
                clamp_field(frame, "lift", -lift_max, lift_max, &mut changed);
                clamp_field(frame, "turn", -8.0, 8.0, &mut changed);
                clamp_field(frame, "scale", 0.86, 1.0, &mut changed);
                clamp_field(frame, "scaleX", 0.88, 1.08, &mut changed);
                clamp_field(frame, "scaleY", sy_min, sy_max, &mut changed);
            }
        }
        if let Some(split) = scene_obj.get_mut("split").and_then(Value::as_object_mut) {
            if let Some(frames) = split.get_mut("frames").and_then(Value::as_array_mut) {
                if sanitize_frame_times(frames) {
                    changed = true;
                }
                for frame in frames.iter_mut().filter_map(Value::as_object_mut) {
                    clamp_field(frame, "gap", 0.0, 12.0, &mut changed);
                    clamp_field(frame, "slide", -10.0, 10.0, &mut changed);
                    clamp_field(frame, "fold", 0.0, 45.0, &mut changed);
                    if frame.remove("easing").is_some() {
                        changed = true;
                    }
                }
            }
        }
        if let Some(layers) = scene_obj.get_mut("layers").and_then(Value::as_array_mut) {
            if layers.len() > 6 {
                layers.truncate(6);
                changed = true;
            }
            for layer in layers.iter_mut().filter_map(Value::as_object_mut) {
                let kind = layer.get("kind").and_then(Value::as_str).unwrap_or("").to_string();
                let stroke = matches!(kind.as_str(), "ribbon" | "contour");
                for key in ["color", "highlight"] {
                    if let Some(raw) = layer.get(key).and_then(Value::as_str) {
                        if !is_hex_color(raw) {
                            if let Some(norm) = normalize_hex_color(raw) {
                                layer.insert(key.into(), json!(norm));
                                changed = true;
                            }
                        }
                    }
                }
                if stroke {
                    clamp_field(layer, "width", 1.0, 18.0, &mut changed);
                } else if layer.remove("width").is_some() {
                    changed = true;
                }
                if let Some(pts) = layer.get_mut("points").and_then(Value::as_array_mut) {
                    if pts.len() > 12 {
                        pts.truncate(12);
                        changed = true;
                    }
                    for pt in pts.iter_mut().filter_map(Value::as_array_mut) {
                        for coord in pt.iter_mut().take(2) {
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
                if let Some(frames) = layer.get_mut("frames").and_then(Value::as_array_mut) {
                    let closes = !matches!(state.as_str(), "hover" | "pressed");
                    let ended_early = frames.last().and_then(|f| f["at"].as_f64()).is_some_and(|at| {
                        let norm = if at > 1.0 && at <= 100.0 { at / 100.0 } else { at };
                        norm < 0.999
                    });
                    if sanitize_frame_times(frames) {
                        changed = true;
                    }
                    for frame in frames.iter_mut().filter_map(Value::as_object_mut) {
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
                    if closes && frames.len() >= 2 {
                        let first = frames[0].clone();
                        let last_idx = frames.len() - 1;
                        let same_pose = ["x", "y", "scaleX", "scaleY", "turn", "opacity", "reveal"].iter().all(|k| {
                            let def = if matches!(*k, "scaleX" | "scaleY" | "opacity" | "reveal") { 1.0 } else { 0.0 };
                            let a = first[*k].as_f64().unwrap_or(def);
                            let b = frames[last_idx][*k].as_f64().unwrap_or(def);
                            (a - b).abs() < 1e-4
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

fn default_colors(context: Option<&BallSurfaceContext>) -> (String, String) {
    let dark = context.and_then(|c| c.tone.as_deref()) == Some("dark");
    if let Some(accent) = context.and_then(|c| c.accent_color.as_deref()).filter(|c| is_hex_color(c)) {
        let highlight = if dark { "#E8FAF5" } else { "#F5FFF9" };
        return (accent.to_string(), highlight.to_string());
    }
    if dark {
        ("#6FA8A0".to_string(), "#E6FBF6".to_string())
    } else {
        ("#537E78".to_string(), "#DEEFF0".to_string())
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

    // 沿球面曲率精确采样的主光带弧线
    let ribbon_points = sample_arc_points(50.0, 50.0, radius, start_deg, span_deg, 6);
    let mid_rad = (start_deg + span_deg * 0.5) * PI / 180.0;
    let step_pose = |frac: f64| -> (f64, f64, f64) {
        let angle = (frac - 0.5) * sweep_deg;
        let rad = mid_rad + angle * PI / 180.0;
        let dx = radius * (rad.cos() - mid_rad.cos()) * 0.72;
        let dy = radius * (rad.sin() - mid_rad.sin()) * 0.72;
        (round2(dx.clamp(-42.0, 42.0)), round2(dy.clamp(-42.0, 42.0)), round2(angle.clamp(-140.0, 140.0)))
    };

    let (x0, y0, t0) = step_pose(0.0);
    let (x1, y1, t1) = step_pose(0.25);
    let (x2, y2, t2) = step_pose(0.55);
    let (x3, y3, t3) = step_pose(0.85);
    let (x4, y4, t4) = step_pose(1.0);

    let frames = if hold_end {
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
            {"at": round2(active * 0.32), "x": x1, "y": y1, "turn": t1, "opacity": 0.78, "easing": "ease-in-out"},
            {"at": round2(active * 0.58), "x": x2, "y": y2, "turn": t2, "opacity": 0.96, "easing": "ease-out"},
            {"at": round2(active * 0.82), "x": x3, "y": y3, "turn": t3, "opacity": 0.74, "easing": "ease-out"},
            {"at": round2(active), "x": x4, "y": y4, "turn": t4, "opacity": 0.0},
            {"at": 1.0, "x": x4, "y": y4, "turn": t4, "opacity": 0.0}
        ])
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
        "frames": frames
    });
    let sharp_glint = json!({
        "kind": "facet",
        "points": facet_points,
        "color": highlight,
        "blend": "screen",
        "frames": frames
    });
    vec![main_ribbon, sharp_glint]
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
    let points = sample_arc_points(50.0, 50.0, radius, -90.0, 355.0, 10);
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
        "kind": "contour",
        "points": points,
        "color": color,
        "highlight": highlight,
        "width": round2(width),
        "blend": "screen",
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
            let kind = recipe["kind"].as_str().unwrap_or("");
            match kind {
                "arc-glint" => {
                    layers.extend(compile_arc_glint(recipe, closes, context));
                }
                "rim-sweep" => {
                    layers.push(compile_rim_sweep(recipe, closes, context));
                }
                "edge-wash" => {
                    layers.push(compile_edge_wash(recipe, closes, context));
                }
                "elastic-body" => {
                    let (frames, release_ms) = compile_elastic_body(recipe, state, closes);
                    scene_obj.insert("frames".into(), frames);
                    if state == "pressed" && !scene_obj.contains_key("releaseMs") {
                        if let Some(ms) = release_ms {
                            scene_obj.insert("releaseMs".into(), json!(ms));
                        }
                    }
                }
                "split-choreo" => {
                    scene_obj.insert("split".into(), compile_split_choreo(recipe, closes));
                }
                "dual-arcs" => {
                    layers.extend(compile_dual_arcs(recipe, closes, context));
                }
                "pulse-ring" => {
                    layers.push(compile_pulse_ring(recipe, closes, context));
                }
                "pendulum-sway" => {
                    scene_obj.insert("frames".into(), compile_pendulum_sway(recipe, closes));
                }
                other => {
                    return Err(format!(
                        "{state}.recipes 包含未知原语 {other}。仅支持 arc-glint、rim-sweep、edge-wash、elastic-body、split-choreo、dual-arcs、pulse-ring、pendulum-sway。"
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
                    let covers_center_box = min_x <= 36.0 && max_x >= 64.0 && min_y <= 36.0 && max_y >= 64.0;
                    let mostly_in_center = inside_center * 2 > points.len();
                    if covers_center_box || mostly_in_center {
                        return Err(format!(
                            "{state} 的图形大面积盖住了中心读数区 (35..65)。请把形状移至球缘外圈（半径 32–46），或改用 recipes 中的 arc-glint / rim-sweep / edge-wash 语义原语。"
                        ));
                    }
                }
            }

            // 2. 与当前球面底色的最低可见对比度检查
            if let Some(paper_hex) = paper {
                for key in ["color", "highlight"] {
                    if let Some(hex) = layer[key].as_str() {
                        if let Some(ratio) = contrast_ratio(hex, paper_hex) {
                            checked_colors = true;
                            max_contrast = max_contrast.max(ratio);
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
}
