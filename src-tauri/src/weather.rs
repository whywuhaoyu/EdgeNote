use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

const CACHE_TTL: Duration = Duration::from_secs(45 * 60);
const HTTP_TIMEOUT: Duration = Duration::from_secs(6);

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WeatherSnapshot {
    pub city: String,
    pub resolved_name: String,
    pub temperature: f64,
    pub apparent_temperature: f64,
    pub temp_min: f64,
    pub temp_max: f64,
    pub precipitation_probability: u8,
    pub weather_code: u16,
    pub condition: String,
    pub kind: String,
    pub advice: Option<String>,
    pub fetched_at: i64,
}

struct CachedWeather {
    fetched_at: Instant,
    snapshot: WeatherSnapshot,
}

static WEATHER_CACHE: LazyLock<Mutex<HashMap<String, CachedWeather>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

#[derive(Deserialize)]
struct GeoResponse {
    results: Option<Vec<GeoPlace>>,
}

#[derive(Deserialize)]
struct GeoPlace {
    name: String,
    admin1: Option<String>,
    latitude: f64,
    longitude: f64,
}

#[derive(Deserialize)]
struct ForecastResponse {
    current: ForecastCurrent,
    daily: Option<ForecastDaily>,
}

#[derive(Deserialize)]
struct ForecastCurrent {
    temperature_2m: f64,
    #[serde(default)]
    apparent_temperature: Option<f64>,
    weather_code: u16,
}

#[derive(Deserialize)]
struct ForecastDaily {
    #[serde(default)]
    temperature_2m_max: Vec<f64>,
    #[serde(default)]
    temperature_2m_min: Vec<f64>,
    #[serde(default)]
    precipitation_probability_max: Vec<Option<u8>>,
}

pub fn sanitize_city(raw: &str) -> Result<String, String> {
    if raw.chars().any(char::is_control) {
        return Err("城市名称不能包含控制字符或换行。".into());
    }
    let city = raw.trim();
    if city.is_empty() || city.chars().count() > 40 {
        return Err("请输入 1 至 40 字的有效城市名称。".into());
    }
    Ok(city.to_owned())
}

pub fn describe_wmo(code: u16) -> (&'static str, &'static str) {
    match code {
        0 => ("晴", "clear"),
        1 => ("大部晴朗", "clear"),
        2 => ("多云", "cloudy"),
        3 => ("阴", "cloudy"),
        45 | 48 => ("有雾", "fog"),
        51 | 53 | 55 | 56 | 57 => ("毛毛雨", "rain"),
        61 | 63 | 65 | 66 | 67 | 80 | 81 | 82 => ("有雨", "rain"),
        71 | 73 | 75 | 77 | 85 | 86 => ("有雪", "snow"),
        95 | 96 | 99 => ("雷阵雨", "thunder"),
        _ => ("多云", "cloudy"),
    }
}

pub fn build_advice(
    kind: &str,
    temperature: f64,
    temp_min: f64,
    temp_max: f64,
    precip_prob: u8,
) -> Option<String> {
    if matches!(kind, "rain" | "thunder") {
        return Some("正在下雨，出门记得带伞".into());
    }
    if kind == "snow" {
        return Some("外面有雪，注意保暖防滑".into());
    }
    if precip_prob >= 50 {
        return Some(format!("今日降水概率 {precip_prob}%，备把伞更稳妥"));
    }
    if temp_max >= 34.0 {
        return Some("气温较高，注意防晒补水".into());
    }
    if temperature <= 4.0 || temp_min <= 0.0 {
        return Some("气温偏低，注意添衣保暖".into());
    }
    if (temp_max - temp_min) >= 12.0 {
        return Some("昼夜温差较大，早晚记得添衣".into());
    }
    None
}

fn encode_query_component(value: &str) -> String {
    let mut out = String::with_capacity(value.len() * 3);
    for byte in value.as_bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(*byte as char);
        } else {
            use std::fmt::Write;
            let _ = write!(&mut out, "%{byte:02X}");
        }
    }
    out
}

#[tauri::command]
pub async fn get_spirit_weather(
    city: String,
    force: Option<bool>,
) -> Result<WeatherSnapshot, String> {
    let clean_city = sanitize_city(&city)?;
    let cache_key = clean_city.to_lowercase();
    if !force.unwrap_or(false) {
        if let Ok(cache) = WEATHER_CACHE.lock() {
            if let Some(entry) = cache.get(&cache_key) {
                if entry.fetched_at.elapsed() < CACHE_TTL {
                    return Ok(entry.snapshot.clone());
                }
            }
        }
    }

    let client = reqwest::Client::builder()
        .timeout(HTTP_TIMEOUT)
        .user_agent("EdgeNote-Spirit/0.4")
        .build()
        .map_err(|error| format!("天气客户端初始化失败：{error}"))?;

    let geo_url = format!(
        "https://geocoding-api.open-meteo.com/v1/search?name={}&count=1&language=zh&format=json",
        encode_query_component(&clean_city)
    );
    let geo: GeoResponse = client
        .get(&geo_url)
        .send()
        .await
        .map_err(|_| "暂时无法连接天气服务，请检查网络。".to_owned())?
        .error_for_status()
        .map_err(|_| "天气城市查询暂时不可用。".to_owned())?
        .json()
        .await
        .map_err(|_| "城市坐标解析失败。".to_owned())?;

    let place = geo
        .results
        .and_then(|mut list| list.drain(..).next())
        .ok_or_else(|| format!("未找到城市「{clean_city}」，请换用常见市名（如 北京、上海）。"))?;

    let forecast_url = format!(
        "https://api.open-meteo.com/v1/forecast?latitude={}&longitude={}&current=temperature_2m,apparent_temperature,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1",
        place.latitude, place.longitude
    );
    let forecast: ForecastResponse = client
        .get(&forecast_url)
        .send()
        .await
        .map_err(|_| "暂时无法获取天气预报。".to_owned())?
        .error_for_status()
        .map_err(|_| "天气预报接口返回异常。".to_owned())?
        .json()
        .await
        .map_err(|_| "天气数据格式异常。".to_owned())?;

    let temperature = forecast.current.temperature_2m;
    let apparent_temperature = forecast.current.apparent_temperature.unwrap_or(temperature);
    let temp_max = forecast
        .daily
        .as_ref()
        .and_then(|d| d.temperature_2m_max.first().copied())
        .unwrap_or(temperature);
    let temp_min = forecast
        .daily
        .as_ref()
        .and_then(|d| d.temperature_2m_min.first().copied())
        .unwrap_or(temperature);
    let precip_prob = forecast
        .daily
        .as_ref()
        .and_then(|d| d.precipitation_probability_max.first().copied().flatten())
        .unwrap_or(0);
    let (condition, kind) = describe_wmo(forecast.current.weather_code);
    let advice = build_advice(kind, temperature, temp_min, temp_max, precip_prob);
    let resolved_name = match place.admin1 {
        Some(region) if !region.is_empty() && region != place.name => {
            format!("{} · {}", place.name, region)
        }
        _ => place.name,
    };

    let snapshot = WeatherSnapshot {
        city: clean_city,
        resolved_name,
        temperature,
        apparent_temperature,
        temp_min,
        temp_max,
        precipitation_probability: precip_prob,
        weather_code: forecast.current.weather_code,
        condition: condition.into(),
        kind: kind.into(),
        advice,
        fetched_at: chrono::Local::now().timestamp(),
    };

    if let Ok(mut cache) = WEATHER_CACHE.lock() {
        cache.insert(
            cache_key,
            CachedWeather {
                fetched_at: Instant::now(),
                snapshot: snapshot.clone(),
            },
        );
    }
    Ok(snapshot)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_city_and_maps_wmo_codes_with_advice() {
        assert_eq!(sanitize_city("  北京  ").unwrap(), "北京");
        assert!(sanitize_city("   ").is_err());
        assert!(sanitize_city("北京\n").is_err());
        assert_eq!(describe_wmo(0), ("晴", "clear"));
        assert_eq!(describe_wmo(63), ("有雨", "rain"));
        assert_eq!(describe_wmo(95), ("雷阵雨", "thunder"));
        assert!(build_advice("rain", 16.0, 12.0, 20.0, 80)
            .unwrap()
            .contains("带伞"));
        assert!(build_advice("clear", 22.0, 8.0, 24.0, 10)
            .unwrap()
            .contains("温差"));
        assert_eq!(build_advice("clear", 22.0, 18.0, 25.0, 10), None);
    }
}
