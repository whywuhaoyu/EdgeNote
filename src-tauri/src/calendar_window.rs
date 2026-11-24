use serde::{Deserialize, Serialize};
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum WeekStart {
    #[default]
    Sunday,
    Monday,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarPreferences {
    pub opacity: f64,
    pub embedded: bool,
    pub topmost: bool,
    #[serde(default = "default_lunar")]
    pub show_lunar: bool,
    #[serde(default)]
    pub week_start: WeekStart,
    #[serde(default)]
    pub gan_zhi: bool,
}

fn default_lunar() -> bool {
    true
}
impl Default for CalendarPreferences {
    fn default() -> Self {
        Self {
            opacity: 1.0,
            embedded: false,
            topmost: false,
            show_lunar: true,
            week_start: WeekStart::default(),
            gan_zhi: false,
        }
    }
}

pub(crate) fn validate(preferences: &CalendarPreferences) -> Result<(), String> {
    if !preferences.opacity.is_finite() || !(0.35..=1.0).contains(&preferences.opacity) {
        return Err("透明度需在 35% 到 100% 之间。".into());
    }
    if preferences.embedded && preferences.topmost {
        return Err("嵌入桌面时，请先关闭置顶。".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn minimum_opacity_round_trips_without_quantization() {
        let preferences = CalendarPreferences {
            opacity: 0.35,
            ..CalendarPreferences::default()
        };
        let encoded = serde_json::to_vec(&preferences).unwrap();
        let reopened: CalendarPreferences = serde_json::from_slice(&encoded).unwrap();
        assert_eq!(reopened.opacity, 0.35);
        validate(&reopened).unwrap();
    }

    #[test]
    fn week_start_defaults_for_existing_data_and_round_trips_monday() {
        let mut preferences: CalendarPreferences = serde_json::from_str(
            r#"{"opacity":0.8,"embedded":false,"topmost":true,"showLunar":false}"#,
        )
        .unwrap();
        assert_eq!(preferences.week_start, WeekStart::Sunday);
        assert!(!preferences.show_lunar);
        preferences.week_start = WeekStart::Monday;
        let encoded = serde_json::to_value(&preferences).unwrap();
        assert_eq!(encoded["weekStart"], "monday");
        let reopened: CalendarPreferences = serde_json::from_value(encoded).unwrap();
        assert_eq!(reopened.week_start, WeekStart::Monday);
    }
}
