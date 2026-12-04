use super::{connected_angle, hex_color, valid_times, Easing};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Kind { Ribbon, Contour, Facet, Wash }

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum BlendMode { Normal, Screen, Overlay }

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Pose {
    at: f64,
    #[serde(skip_serializing_if = "Option::is_none")] x: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")] y: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")] scale_x: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")] scale_y: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")] turn: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")] opacity: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")] reveal: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")] easing: Option<Easing>,
}

impl Pose {
    fn components(&self) -> [f64; 7] {
        [self.x.unwrap_or(0.), self.y.unwrap_or(0.), self.scale_x.unwrap_or(1.),
         self.scale_y.unwrap_or(1.), self.turn.unwrap_or(0.), self.opacity.unwrap_or(1.), self.reveal.unwrap_or(1.)]
    }
    fn visible(&self) -> bool {
        self.opacity.unwrap_or(1.) > 0. && self.reveal.unwrap_or(1.) > 0.
    }
    fn joins(&self, other: &Self) -> bool {
        if !self.visible() && !other.visible() { return true; }
        let mut a = self.components();
        let b = other.components();
        if connected_angle(a[4], b[4]) { a[4] = b[4]; }
        a.iter().zip(b.iter()).all(|(x, y)| (x - y).abs() < 1e-4)
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(super) struct SurfaceLayer {
    kind: Kind,
    points: Vec<[f64; 2]>,
    color: String,
    #[serde(skip_serializing_if = "Option::is_none")] highlight: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] width: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")] blend: Option<BlendMode>,
    frames: Vec<Pose>,
}

impl SurfaceLayer {
    pub(super) fn validate(&self, state: &str, closes: bool) -> Result<bool, String> {
        let stroke = matches!(self.kind, Kind::Ribbon | Kind::Contour);
        if !(3..=12).contains(&self.points.len()) || self.points.iter().flatten().any(|v| !(0.0..=100.).contains(v)) {
            return Err(format!("{state} 球面图层须有 3 至 12 个坐标在 0 至 100 的点。"));
        }
        if !hex_color(&self.color) || self.highlight.as_deref().is_some_and(|v| !hex_color(v)) {
            return Err(format!("{state} 球面图层颜色须为 #RRGGBB。"));
        }
        if self.width.is_some_and(|v| !stroke || !(1.0..=18.).contains(&v)) {
            return Err(format!("{state} 只有色带和描线支持 1 至 18 的线宽。"));
        }
        let first = self.points[0];
        let has_geometry = self.points.iter().find(|p| **p != first).is_some_and(|second| {
            stroke || self.points.iter().any(|p| {
                let cross = (second[0] - first[0]) * (p[1] - first[1]) - (second[1] - first[1]) * (p[0] - first[0]);
                cross.abs() > 0.001
            })
        });
        if !has_geometry {
            return Err(format!("{state} 的图层几何没有可见的长度或面积。"));
        }
        if !valid_times(self.frames.iter().map(|p| p.at)) {
            return Err(format!("{state} 图层须有 2 至 12 帧，时刻从 0 严格递增到 1。"));
        }
        for pose in &self.frames {
            let [x, y, sx, sy, turn, opacity, reveal] = pose.components();
            if x.abs() > 100. || y.abs() > 100. || !(0.1..=3.).contains(&sx) || !(0.1..=3.).contains(&sy)
                || turn.abs() > 360. || !(0.0..=1.).contains(&opacity) || !(0.0..=1.).contains(&reveal)
                || (!stroke && pose.reveal.is_some()) {
                return Err(format!("{state} 的图层关键帧超出范围，或在面片上使用了描线进度。"));
            }
        }
        if closes && !self.frames[0].joins(self.frames.last().unwrap()) {
            return Err(format!("{state} 图层首尾须衔接，也可以在完全隐去时复位。"));
        }
        Ok(self.frames.windows(2).any(|pair| {
            (pair[0].visible() || pair[1].visible()) && pair[0].components() != pair[1].components()
        }))
    }

    pub(super) fn normalize_generated(&mut self, duration_ms: u32) {
        if let Some(unit) = super::generated_time_unit(self.frames.iter().map(|f| f.at), duration_ms) {
            for pose in &mut self.frames { pose.at /= unit; }
        }
        // Filled shapes only use opacity for their appearance. Models may also write a
        // binary reveal which exactly repeats the fully-hidden/fully-drawn endpoints.
        if matches!(self.kind, Kind::Facet | Kind::Wash) && self.frames.iter().all(|pose|
            pose.reveal.is_none() || pose.reveal == Some(1.) || pose.reveal == Some(0.) && pose.opacity == Some(0.)) {
            for pose in &mut self.frames { pose.reveal = None; }
        }
    }
}
