use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

const DEFAULT_CACHE_TTL_MINUTES: u32 = 45;
const HTTP_TIMEOUT: Duration = Duration::from_secs(7);

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WeatherLocationCandidate {
    pub name: String,
    pub display_name: String,
    pub region: String,
    pub latitude: f64,
    pub longitude: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WeatherSnapshot {
    pub city: String,
    pub resolved_name: String,
    pub latitude: f64,
    pub longitude: f64,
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
    admin2: Option<String>,
    latitude: f64,
    longitude: f64,
}

#[derive(Deserialize)]
struct NominatimPlace {
    #[serde(default)]
    name: String,
    #[serde(default)]
    display_name: String,
    lat: String,
    lon: String,
    #[serde(default)]
    address: Option<NominatimAddress>,
}

#[derive(Deserialize, Default)]
struct NominatimAddress {
    state: Option<String>,
    province: Option<String>,
    municipality: Option<String>,
    city: Option<String>,
    county: Option<String>,
    city_district: Option<String>,
    district: Option<String>,
    suburb: Option<String>,
    town: Option<String>,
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
        return Err("地区名称不能包含控制字符或换行。".into());
    }
    let city = raw.trim();
    if city.is_empty() || city.chars().count() > 40 {
        return Err("请输入 1 至 40 字的有效省市区县名称。".into());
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

fn contains_cjk(text: &str) -> bool {
    text.chars()
        .any(|c| ('\u{4E00}'..='\u{9FFF}').contains(&c))
}

fn format_nominatim_candidate(place: NominatimPlace) -> Option<WeatherLocationCandidate> {
    let latitude = place.lat.parse::<f64>().ok()?;
    let longitude = place.lon.parse::<f64>().ok()?;
    if !latitude.is_finite()
        || !longitude.is_finite()
        || !(-90.0..=90.0).contains(&latitude)
        || !(-180.0..=180.0).contains(&longitude)
    {
        return None;
    }

    let addr = place.address.unwrap_or_default();
    let leaf = if !place.name.trim().is_empty() {
        place.name.trim().to_owned()
    } else {
        addr.city_district
            .clone()
            .or(addr.district.clone())
            .or(addr.county.clone())
            .or(addr.suburb.clone())
            .or(addr.town.clone())
            .or(addr.city.clone())
            .or(addr.municipality.clone())
            .or(addr.state.clone())
            .unwrap_or_else(|| place.display_name.split(',').next().unwrap_or("").trim().to_owned())
    };
    if leaf.is_empty() {
        return None;
    }

    let mut region_parts: Vec<String> = Vec::new();
    for part in [
        addr.province.as_deref(),
        addr.state.as_deref(),
        addr.municipality.as_deref(),
        addr.city.as_deref(),
    ]
    .into_iter()
    .flatten()
    {
        let p = part.trim();
        if !p.is_empty() && p != leaf && !region_parts.iter().any(|x| x == p) {
            region_parts.push(p.to_owned());
        }
    }
    let region = region_parts.join(" ");
    let display_name = if region.is_empty() {
        leaf.clone()
    } else {
        format!("{region} · {leaf}")
    };

    Some(WeatherLocationCandidate {
        name: leaf,
        display_name,
        region,
        latitude,
        longitude,
    })
}

fn dedupe_candidates(mut raw: Vec<WeatherLocationCandidate>) -> Vec<WeatherLocationCandidate> {
    let mut out: Vec<WeatherLocationCandidate> = Vec::new();
    for item in raw.drain(..) {
        let duplicate = out.iter().any(|existing| {
            existing.display_name == item.display_name
                || ((existing.latitude - item.latitude).abs() < 0.03
                    && (existing.longitude - item.longitude).abs() < 0.03
                    && existing.name == item.name)
        });
        if !duplicate {
            out.push(item);
        }
        if out.len() >= 6 {
            break;
        }
    }
    out
}

async fn search_via_nominatim(
    client: &reqwest::Client,
    query: &str,
) -> Result<Vec<WeatherLocationCandidate>, String> {
    let country_param = if contains_cjk(query) {
        "&countrycodes=cn"
    } else {
        ""
    };
    let url = format!(
        "https://nominatim.openstreetmap.org/search?q={}&format=jsonv2&accept-language=zh-CN&addressdetails=1&limit=8{}",
        encode_query_component(query),
        country_param
    );
    let places: Vec<NominatimPlace> = client
        .get(&url)
        .send()
        .await
        .map_err(|_| "区县定位服务暂时不可达".to_owned())?
        .error_for_status()
        .map_err(|_| "区县定位服务返回异常".to_owned())?
        .json()
        .await
        .map_err(|_| "区县坐标解析失败".to_owned())?;
    let mapped = places
        .into_iter()
        .filter_map(format_nominatim_candidate)
        .collect();
    Ok(dedupe_candidates(mapped))
}

async fn search_via_open_meteo(
    client: &reqwest::Client,
    query: &str,
) -> Result<Vec<WeatherLocationCandidate>, String> {
    let url = format!(
        "https://geocoding-api.open-meteo.com/v1/search?name={}&count=6&language=zh&format=json",
        encode_query_component(query)
    );
    let geo: GeoResponse = client
        .get(&url)
        .send()
        .await
        .map_err(|_| "暂时无法连接天气定位服务，请检查网络。".to_owned())?
        .error_for_status()
        .map_err(|_| "天气地区查询暂时不可用。".to_owned())?
        .json()
        .await
        .map_err(|_| "地区坐标解析失败。".to_owned())?;
    let mapped = geo
        .results
        .unwrap_or_default()
        .into_iter()
        .map(|place| {
            let mut region_parts = Vec::new();
            for part in [place.admin1.as_deref(), place.admin2.as_deref()]
                .into_iter()
                .flatten()
            {
                let p = part.trim();
                if !p.is_empty() && p != place.name && !region_parts.iter().any(|x| x == p) {
                    region_parts.push(p.to_owned());
                }
            }
            let region = region_parts.join(" ");
            let display_name = if region.is_empty() {
                place.name.clone()
            } else {
                format!("{region} · {}", place.name)
            };
            WeatherLocationCandidate {
                name: place.name,
                display_name,
                region,
                latitude: place.latitude,
                longitude: place.longitude,
            }
        })
        .collect();
    Ok(dedupe_candidates(mapped))
}

fn build_http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(HTTP_TIMEOUT)
        .user_agent("EdgeNote-Desktop/0.4.38 (https://github.com/whywuhaoyu/EdgeNote)")
        .build()
        .map_err(|error| format!("天气客户端初始化失败：{error}"))
}

#[tauri::command]
pub async fn search_weather_locations(
    query: String,
) -> Result<Vec<WeatherLocationCandidate>, String> {
    let clean = sanitize_city(&query)?;
    let client = build_http_client()?;

    if let Ok(candidates) = search_via_nominatim(&client, &clean).await {
        if !candidates.is_empty() {
            return Ok(candidates);
        }
    }
    search_via_open_meteo(&client, &clean).await
}

#[tauri::command]
pub async fn get_spirit_weather(
    city: String,
    force: Option<bool>,
    latitude: Option<f64>,
    longitude: Option<f64>,
    cache_ttl_minutes: Option<u32>,
) -> Result<WeatherSnapshot, String> {
    let clean_city = sanitize_city(&city)?;
    let ttl_mins = cache_ttl_minutes
        .unwrap_or(DEFAULT_CACHE_TTL_MINUTES)
        .clamp(15, 240);
    let cache_ttl = Duration::from_secs(u64::from(ttl_mins) * 60);

    let explicit_coords = match (latitude, longitude) {
        (Some(lat), Some(lon))
            if lat.is_finite()
                && lon.is_finite()
                && (-90.0..=90.0).contains(&lat)
                && (-180.0..=180.0).contains(&lon) =>
        {
            Some((lat, lon))
        }
        _ => None,
    };

    let cache_key = match explicit_coords {
        Some((lat, lon)) => format!("coord:{lat:.3},{lon:.3}"),
        None => format!("name:{}", clean_city.to_lowercase()),
    };

    if !force.unwrap_or(false) {
        if let Ok(cache) = WEATHER_CACHE.lock() {
            if let Some(entry) = cache.get(&cache_key) {
                if entry.fetched_at.elapsed() < cache_ttl {
                    return Ok(entry.snapshot.clone());
                }
            }
        }
    }

    let client = build_http_client()?;

    let (lat, lon, resolved_name) = if let Some((lat, lon)) = explicit_coords {
        (lat, lon, clean_city.clone())
    } else {
        let mut candidates = search_via_nominatim(&client, &clean_city)
            .await
            .unwrap_or_default();
        if candidates.is_empty() {
            candidates = search_via_open_meteo(&client, &clean_city).await?;
        }
        let place = candidates.into_iter().next().ok_or_else(|| {
            format!("未找到「{clean_city}」，可输入如 北京市朝阳区、杭州市西湖区。")
        })?;
        (place.latitude, place.longitude, place.display_name)
    };

    let forecast_url = format!(
        "https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}&current=temperature_2m,apparent_temperature,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1"
    );
    let forecast: ForecastResponse = client
        .get(&forecast_url)
        .send()
        .await
        .map_err(|_| "暂时无法获取天气预报，请检查网络。".to_owned())?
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

    let snapshot = WeatherSnapshot {
        city: clean_city,
        resolved_name,
        latitude: lat,
        longitude: lon,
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
        assert_eq!(sanitize_city("  北京市朝阳区  ").unwrap(), "北京市朝阳区");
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

    #[test]
    fn formats_and_dedupes_district_candidates() {
        let place = NominatimPlace {
            name: "朝阳区".into(),
            display_name: "朝阳区, 北京市, 中国".into(),
            lat: "39.9204".into(),
            lon: "116.4369".into(),
            address: Some(NominatimAddress {
                state: Some("北京市".into()),
                city: Some("北京市".into()),
                ..Default::default()
            }),
        };
        let c = format_nominatim_candidate(place).unwrap();
        assert_eq!(c.name, "朝阳区");
        assert_eq!(c.display_name, "北京市 · 朝阳区");
        let deduped = dedupe_candidates(vec![c.clone(), c]);
        assert_eq!(deduped.len(), 1);
    }
}
