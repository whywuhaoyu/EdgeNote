use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

const DEFAULT_CACHE_TTL_MINUTES: u32 = 45;
const HTTP_TIMEOUT: Duration = Duration::from_secs(7);
const CHINA_DISTRICTS_TSV: &str = include_str!("china_districts.tsv");

struct ChinaDistrictEntry {
    name: String,
    short_name: String,
    region: String,
    region_compact: String,
    short_region_compact: String,
    last_region: String,
    short_last_region: String,
    display_name: String,
    latitude: f64,
    longitude: f64,
    level: u8,
    order: usize,
}

static CHINA_DISTRICTS: LazyLock<Vec<ChinaDistrictEntry>> = LazyLock::new(load_china_districts);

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

fn strip_cn_admin_suffix(raw: &str) -> &str {
    const SUFFIXES: &[&str] = &[
        "特别行政区",
        "维吾尔自治区",
        "壮族自治区",
        "回族自治区",
        "自治区",
        "自治州",
        "自治县",
        "自治旗",
        "新区",
        "地区",
        "林区",
        "特区",
        "省",
        "市",
        "区",
        "县",
        "盟",
        "旗",
    ];
    let trimmed = raw.trim();
    for suffix in SUFFIXES {
        if let Some(stem) = trimmed.strip_suffix(suffix) {
            if stem.chars().count() >= 2 {
                return stem;
            }
        }
    }
    trimmed
}

fn strip_query_separators(raw: &str) -> String {
    raw.chars()
        .filter(|c| {
            !c.is_whitespace()
                && !matches!(c, '·' | '•' | ',' | '，' | '/' | '-' | '、' | '.' | '。')
        })
        .collect()
}

fn split_query_tokens(raw: &str) -> Vec<&str> {
    raw.split(|c: char| {
        c.is_whitespace()
            || matches!(c, '·' | '•' | ',' | '，' | '/' | '-' | '、' | '.' | '。')
    })
    .map(str::trim)
    .filter(|s| !s.is_empty())
    .collect()
}

fn load_china_districts() -> Vec<ChinaDistrictEntry> {
    let mut entries = Vec::with_capacity(3300);
    for (idx, line) in CHINA_DISTRICTS_TSV.lines().enumerate() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let mut parts = line.split('\t');
        let (Some(name), Some(region), Some(lat_s), Some(lon_s), Some(level_s)) = (
            parts.next(),
            parts.next(),
            parts.next(),
            parts.next(),
            parts.next(),
        ) else {
            continue;
        };
        let (Ok(latitude), Ok(longitude), Ok(level)) = (
            lat_s.parse::<f64>(),
            lon_s.parse::<f64>(),
            level_s.parse::<u8>(),
        ) else {
            continue;
        };
        let name = name.to_owned();
        let short_name = strip_cn_admin_suffix(&name).to_owned();
        let region = region.to_owned();
        let region_parts: Vec<&str> = region.split_whitespace().collect();
        let region_compact: String = region_parts.concat();
        let short_region_compact: String = region_parts
            .iter()
            .map(|p| strip_cn_admin_suffix(p))
            .collect();
        let last_region = region_parts.last().copied().unwrap_or("").to_owned();
        let short_last_region = strip_cn_admin_suffix(&last_region).to_owned();
        let display_name = if region.is_empty() {
            name.clone()
        } else {
            format!("{region} · {name}")
        };
        entries.push(ChinaDistrictEntry {
            name,
            short_name,
            region,
            region_compact,
            short_region_compact,
            last_region,
            short_last_region,
            display_name,
            latitude,
            longitude,
            level,
            order: idx,
        });
    }
    entries
}

pub fn search_china_districts(query: &str) -> Vec<WeatherLocationCandidate> {
    let clean = query.trim();
    if clean.is_empty() || !contains_cjk(clean) {
        return Vec::new();
    }
    let compact = strip_query_separators(clean);
    if compact.is_empty() {
        return Vec::new();
    }
    let compact_short = strip_cn_admin_suffix(&compact);
    let tokens = split_query_tokens(clean);
    let query_wants_district =
        compact.ends_with('区') || compact.ends_with('县') || compact.ends_with('旗');

    let mut scored: Vec<(i32, usize, &ChinaDistrictEntry)> = Vec::new();
    for entry in CHINA_DISTRICTS.iter() {
        let mut score = 0i32;

        // 1. 省/市 + 区县组合精确匹配（如 北京市丰台区 / 北京丰台 / 杭州西湖区 / 浙江省杭州市西湖区）
        if !entry.region.is_empty() {
            let matches_compound = (compact.len() > entry.name.len()
                && (compact == format!("{}{}", entry.region_compact, entry.name)
                    || compact == format!("{}{}", entry.short_region_compact, entry.name)
                    || compact == format!("{}{}", entry.last_region, entry.name)
                    || compact == format!("{}{}", entry.short_last_region, entry.name)))
                || (compact.len() > entry.short_name.len()
                    && (compact == format!("{}{}", entry.region_compact, entry.short_name)
                        || compact == format!("{}{}", entry.short_region_compact, entry.short_name)
                        || compact == format!("{}{}", entry.last_region, entry.short_name)
                        || compact == format!("{}{}", entry.short_last_region, entry.short_name)));
            if matches_compound {
                score = 120 + i32::from(entry.level);
            } else if tokens.len() >= 2 {
                let last_tok = tokens[tokens.len() - 1];
                let last_tok_short = strip_cn_admin_suffix(last_tok);
                let leaf_ok = last_tok == entry.name
                    || last_tok == entry.short_name
                    || last_tok_short == entry.short_name;
                let parents_ok = leaf_ok
                    && tokens[..tokens.len() - 1].iter().all(|tok| {
                        let ts = strip_cn_admin_suffix(tok);
                        entry.region.contains(tok) || entry.region.contains(ts)
                    });
                if parents_ok {
                    score = 118 + i32::from(entry.level);
                }
            }
        }

        // 2. 区县/城市完整名精确匹配（如 丰台区 / 朝阳区 / 北京市 / 浦东新区）
        if score == 0 && compact == entry.name {
            score = if query_wants_district {
                100 + i32::from(entry.level)
            } else {
                104 - i32::from(entry.level)
            };
        }

        // 3. 去后缀精确匹配（如 丰台 -> 丰台区 / 北京 -> 北京市 / 杭州 -> 杭州市 / 浦东 -> 浦东新区）
        if score == 0 && (compact == entry.short_name || compact_short == entry.short_name) {
            let exact_short = compact == entry.short_name;
            let level_bonus = if query_wants_district {
                i32::from(entry.level)
            } else {
                4 - i32::from(entry.level)
            };
            score = (if exact_short { 90 } else { 86 }) + level_bonus;
        }

        // 4. 局部前缀或包含兜底（至少 2 个汉字）
        if score == 0 && compact.chars().count() >= 2 {
            if entry.name.starts_with(&compact) {
                score = 72 + i32::from(entry.level);
            } else if entry.name.contains(&compact) {
                score = 60;
            } else if tokens.len() >= 2 {
                let last_tok = tokens[tokens.len() - 1];
                if entry.name.contains(last_tok)
                    && tokens[..tokens.len() - 1]
                        .iter()
                        .all(|tok| entry.region.contains(strip_cn_admin_suffix(tok)))
                {
                    score = 68;
                }
            }
        }

        if score > 0 {
            scored.push((score, entry.order, entry));
        }
    }

    if scored.is_empty() {
        return Vec::new();
    }

    let max_score = scored.iter().map(|(s, _, _)| *s).max().unwrap_or(0);
    let min_keep = if max_score >= 115 {
        115
    } else if max_score >= 86 {
        86
    } else {
        60
    };
    scored.retain(|(s, _, _)| *s >= min_keep);
    scored.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));

    let candidates = scored
        .into_iter()
        .map(|(_, _, entry)| WeatherLocationCandidate {
            name: entry.name.clone(),
            display_name: entry.display_name.clone(),
            region: entry.region.clone(),
            latitude: entry.latitude,
            longitude: entry.longitude,
        })
        .collect();
    dedupe_candidates(candidates)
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
    // Nominatim 对中国直辖市区县常只把区名放进 address.city，需从 display_name（如 "丰台区, 北京市, 中国"）补回上级省市。
    if region_parts.is_empty() && !place.display_name.trim().is_empty() {
        let segs: Vec<&str> = place
            .display_name
            .split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty() && *s != leaf && *s != "中国" && *s != "China" && !s.chars().all(|c| c.is_ascii_digit()))
            .collect();
        for seg in segs.into_iter().rev().take(2) {
            if !region_parts.iter().any(|x| x == seg) {
                region_parts.push(seg.to_owned());
            }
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

async fn resolve_location_candidates(
    client: &reqwest::Client,
    clean: &str,
) -> Result<Vec<WeatherLocationCandidate>, String> {
    // 1. 优先命中内置全国 3,237 个省市区县精准坐标（0ms 离线完成，完全不受海外 DNS 污染影响）
    let local = search_china_districts(clean);
    if !local.is_empty() {
        return Ok(local);
    }

    // 2. 尝试 Open-Meteo（国内直连稳定；若带区/县后缀未命中，自动尝试去后缀查询）
    if let Ok(candidates) = search_via_open_meteo(client, clean).await {
        if !candidates.is_empty() {
            return Ok(candidates);
        }
    }
    if contains_cjk(clean) {
        let stripped = strip_cn_admin_suffix(clean);
        if stripped != clean {
            if let Ok(candidates) = search_via_open_meteo(client, stripped).await {
                if !candidates.is_empty() {
                    return Ok(candidates);
                }
            }
        }
    }

    // 3. 兜底 OpenStreetMap Nominatim（覆盖乡镇/街道/海外细分地名）
    if let Ok(candidates) = search_via_nominatim(client, clean).await {
        if !candidates.is_empty() {
            return Ok(candidates);
        }
    }
    Ok(Vec::new())
}

#[tauri::command]
pub async fn search_weather_locations(
    query: String,
) -> Result<Vec<WeatherLocationCandidate>, String> {
    let clean = sanitize_city(&query)?;
    let local = search_china_districts(&clean);
    if !local.is_empty() {
        return Ok(local);
    }
    let client = build_http_client()?;
    resolve_location_candidates(&client, &clean).await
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
        let candidates = resolve_location_candidates(&client, &clean_city).await?;
        let place = candidates.into_iter().next().ok_or_else(|| {
            format!("未找到「{clean_city}」，可输入如 北京市丰台区、杭州市西湖区。")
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

        // 验证 Nominatim 缺省 municipality 时从 display_name 补齐直辖市
        let ft = NominatimPlace {
            name: "丰台区".into(),
            display_name: "丰台区, 北京市, 中国".into(),
            lat: "39.8571".into(),
            lon: "116.2804".into(),
            address: Some(NominatimAddress {
                city: Some("丰台区".into()),
                ..Default::default()
            }),
        };
        assert_eq!(
            format_nominatim_candidate(ft).unwrap().display_name,
            "北京市 · 丰台区"
        );
    }

    #[test]
    fn searches_china_districts_offline_accurately() {
        let fengtai = search_china_districts("丰台区");
        assert_eq!(fengtai.len(), 1);
        assert_eq!(fengtai[0].display_name, "北京市 · 丰台区");
        assert!((fengtai[0].latitude - 39.86).abs() < 0.05);

        let fengtai_short = search_china_districts("丰台");
        assert_eq!(fengtai_short[0].display_name, "北京市 · 丰台区");

        let bj_ft = search_china_districts("北京市丰台区");
        assert_eq!(bj_ft.len(), 1);
        assert_eq!(bj_ft[0].display_name, "北京市 · 丰台区");

        let bj_ft2 = search_china_districts("北京丰台");
        assert_eq!(bj_ft2[0].display_name, "北京市 · 丰台区");

        let chaoyang = search_china_districts("朝阳区");
        assert!(chaoyang.len() >= 2);
        assert_eq!(chaoyang[0].display_name, "北京市 · 朝阳区");

        let hz_xihu = search_china_districts("杭州西湖区");
        assert_eq!(hz_xihu.len(), 1);
        assert_eq!(hz_xihu[0].display_name, "浙江省 杭州市 · 西湖区");

        let qiantang = search_china_districts("钱塘区");
        assert_eq!(qiantang[0].display_name, "浙江省 杭州市 · 钱塘区");

        let wuhou = search_china_districts("武侯区");
        assert_eq!(wuhou[0].display_name, "四川省 成都市 · 武侯区");

        let bj = search_china_districts("北京市");
        assert_eq!(bj[0].display_name, "北京市");
    }
}
