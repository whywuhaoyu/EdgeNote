use super::{generated_time_unit, valid_times};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Axis { Diagonal, Horizontal, Vertical }

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct SplitFrame {
    at: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    gap: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    slide: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    fold: Option<f64>,
}

impl SplitFrame {
    fn pose(&self) -> [f64; 3] {
        [self.gap.unwrap_or(0.), self.slide.unwrap_or(0.), self.fold.unwrap_or(0.)]
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(super) struct Split {
    axis: Axis,
    frames: Vec<SplitFrame>,
}

impl Split {
    pub(super) fn validate(&self, state: &str, closes: bool) -> Result<bool, String> {
        if !valid_times(self.frames.iter().map(|f| f.at)) {
            return Err(format!("{state} 分片需要 2 至 12 个关键帧，时刻从 0 严格递增到 1。"));
        }
        for frame in &self.frames {
            let [gap, slide, fold] = frame.pose();
            if !(0.0..=12.).contains(&gap) || !(-10.0..=10.).contains(&slide) || !(0.0..=45.).contains(&fold) {
                return Err(format!("{state} 分片间距须为 0–12，错位为 −10 至 10，折角为 0–45 度。"));
            }
        }
        let neutral = [0.; 3];
        if self.frames[0].pose() != neutral || (closes && self.frames.last().unwrap().pose() != neutral) {
            return Err(format!("{state} 分片首帧要合拢，循环和到期动作也要在末帧合拢。"));
        }
        Ok(self.frames.iter().any(|frame| frame.pose() != neutral))
    }

    pub(super) fn normalize_generated(&mut self, duration_ms: u32) {
        if let Some(unit) = generated_time_unit(self.frames.iter().map(|f| f.at), duration_ms) {
            for frame in &mut self.frames { frame.at /= unit; }
        }
    }
}
