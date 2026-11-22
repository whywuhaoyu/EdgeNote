#[path = "ai_credentials.rs"]
mod credentials;

use crate::storage::{FloatingBallAppearance, FloatingIslandStyle};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;
use tauri::Manager;

const RESPONSE_LIMIT: usize = 32 * 1024;
const DESCRIPTION_LIMIT: usize = 240;
const PALETTE_FORMAT_ERROR: &str = "模型返回的配色格式不正确，请重新生成。";
const SUGGESTION_FORMAT_ERROR: &str = "模型返回的描述格式不正确，请重新生成。";
const BALL_FORMAT_ERROR: &str = "模型返回的悬笺球方案格式不正确，请重新生成。";

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum PaletteProvider {
    Deepseek,
    Glm,
    Moonshot,
    Siliconflow,
    Openai,
}

#[derive(Serialize)]
struct ModelChoice {
    id: &'static str,
    label: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProviderChoice {
    id: PaletteProvider,
    label: &'static str,
    models: &'static [ModelChoice],
    credential_saved: bool,
}

impl PaletteProvider {
    const ALL: [Self; 5] = [
        Self::Deepseek,
        Self::Glm,
        Self::Moonshot,
        Self::Siliconflow,
        Self::Openai,
    ];

    fn id(self) -> &'static str {
        match self {
            Self::Deepseek => "deepseek",
            Self::Glm => "glm",
            Self::Moonshot => "moonshot",
            Self::Siliconflow => "siliconflow",
            Self::Openai => "openai",
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::Deepseek => "DeepSeek",
            Self::Glm => "智谱 GLM",
            Self::Moonshot => "Kimi",
            Self::Siliconflow => "硅基流动",
            Self::Openai => "OpenAI",
        }
    }

    fn models(self) -> &'static [ModelChoice] {
        match self {
            Self::Deepseek => &[
                ModelChoice {
                    id: "deepseek-flash",
                    label: "DeepSeek Flash",
                },
                ModelChoice {
                    id: "deepseek-v4-pro",
                    label: "DeepSeek V4 Pro",
                },
            ],
            Self::Glm => &[
                ModelChoice {
                    id: "glm-4.7",
                    label: "GLM-4.7",
                },
                ModelChoice {
                    id: "glm-5.2",
                    label: "GLM-5.2",
                },
            ],
            Self::Moonshot => &[
                ModelChoice {
                    id: "kimi-k3",
                    label: "Kimi K3",
                },
                ModelChoice {
                    id: "kimi-k3.1-pro",
                    label: "Kimi K3.1 Pro",
                },
            ],
            Self::Siliconflow => &[
                ModelChoice {
                    id: "deepseek-ai/DeepSeek-V4-Flash",
                    label: "DeepSeek V4 Flash",
                },
                ModelChoice {
                    id: "Pro/zai-org/GLM-5.2",
                    label: "GLM-5.2 Pro",
                },
            ],
            Self::Openai => &[
                ModelChoice {
                    id: "gpt-5.4-mini",
                    label: "GPT-5.4 mini",
                },
                ModelChoice {
                    id: "gpt-5.4-nano",
                    label: "GPT-5.4 nano",
                },
            ],
        }
    }

    fn endpoint(self) -> &'static str {
        match self {
            Self::Deepseek => "https://api.deepseek.com/chat/completions",
            Self::Glm => "https://open.bigmodel.cn/api/paas/v4/chat/completions",
            Self::Moonshot => "https://api.moonshot.cn/v1/chat/completions",
            Self::Siliconflow => "https://api.siliconflow.cn/v1/chat/completions",
            Self::Openai => "https://api.openai.com/v1/chat/completions",
        }
    }

    fn request_body(self, model: &str, system: &str, input: &str) -> Value {
        let mut body = json!({
            "model": model,
            "stream": false,
            "response_format": { "type": "json_object" },
            "messages": [
                { "role": "system", "content": system },
                { "role": "user", "content": input }
            ]
        });
        let recommended = self.models().iter().any(|choice| choice.id == model);
        match self {
            Self::Deepseek | Self::Glm => {
                body["max_tokens"] = json!(768);
                if recommended {
                    body["thinking"] = json!({"type": "disabled"});
                }
            }
            Self::Siliconflow => {
                body["max_tokens"] = json!(768);
                if recommended {
                    body["enable_thinking"] = json!(false);
                }
            }
            Self::Moonshot => {
                body["max_completion_tokens"] = json!(4096);
                if model.starts_with("kimi-k3") {
                    body["reasoning_effort"] = json!("low");
                }
            }
            Self::Openai => {
                body["max_completion_tokens"] = json!(768);
                if recommended {
                    body["reasoning_effort"] = json!("none");
                }
            }
        }
        body
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct PaletteRequest {
    provider: PaletteProvider,
    model: String,
    api_key: Option<String>,
    description: String,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
enum SuggestionTarget {
    #[default]
    Palette,
    Ball,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct SuggestionRequest {
    provider: PaletteProvider,
    model: String,
    api_key: Option<String>,
    description: Option<String>,
    variation: String,
    previous: Option<String>,
    #[serde(default)]
    target: SuggestionTarget,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct GeneratedPalette {
    paper: String,
    ink: String,
    button: String,
    button_text: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct GeneratedSuggestion {
    description: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct GeneratedBallPreset {
    name: String,
    style: FloatingIslandStyle,
    appearance: FloatingBallAppearance,
}

fn check_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != "workbench" {
        return Err("请在纸笺中心的设置中使用 AI。".into());
    }
    Ok(())
}

fn key_for_ipc(
    window: &tauri::WebviewWindow,
    provider: PaletteProvider,
    provided: Option<&str>,
) -> Result<String, String> {
    let key = match provided.map(str::trim).filter(|value| !value.is_empty()) {
        Some(key) => key.to_owned(),
        None => {
            let runtime = window.state::<crate::Runtime>();
            credentials::read(&credentials::target(&runtime.directory, provider.id()))?
                .ok_or("请填写或保存该服务的接口密钥。")?
        }
    };
    validate_key(&key)?;
    Ok(key)
}

fn validate_key(key: &str) -> Result<(), String> {
    if key.is_empty()
        || key.len() > credentials::KEY_LIMIT
        || !key.bytes().all(|byte| byte.is_ascii_graphic())
    {
        return Err("请填写有效的模型接口密钥。".into());
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn get_ai_providers(
    window: tauri::WebviewWindow,
) -> Result<Vec<ProviderChoice>, String> {
    check_window(&window)?;
    let runtime = window.state::<crate::Runtime>();
    Ok(PaletteProvider::ALL
        .into_iter()
        .map(|provider| ProviderChoice {
            id: provider,
            label: provider.label(),
            models: provider.models(),
            // Windows 凭据服务不可用时仍可手动使用临时密钥。
            credential_saved: credentials::exists(&credentials::target(
                &runtime.directory,
                provider.id(),
            ))
            .unwrap_or(false),
        })
        .collect())
}

#[tauri::command]
pub(crate) fn save_ai_credential(
    window: tauri::WebviewWindow,
    provider: PaletteProvider,
    api_key: String,
) -> Result<bool, String> {
    check_window(&window)?;
    let key = api_key.trim();
    validate_key(key)?;
    let runtime = window.state::<crate::Runtime>();
    credentials::write(&credentials::target(&runtime.directory, provider.id()), key)?;
    Ok(true)
}

#[tauri::command]
pub(crate) fn remove_ai_credential(
    window: tauri::WebviewWindow,
    provider: PaletteProvider,
) -> Result<bool, String> {
    check_window(&window)?;
    let runtime = window.state::<crate::Runtime>();
    credentials::remove(&credentials::target(&runtime.directory, provider.id()))?;
    Ok(false)
}

fn parse_result<T: DeserializeOwned>(bytes: &[u8], format_error: &str) -> Result<T, String> {
    let response: Value = serde_json::from_slice(bytes).map_err(|_| format_error)?;
    let output = response
        .pointer("/choices/0/message/content")
        .and_then(Value::as_str)
        .ok_or(format_error)?
        .trim();
    // 少数模型会包裹代码块。仅接受一个完整 JSON 对象，不执行返回内容。
    let output = output
        .strip_prefix("```json")
        .or_else(|| output.strip_prefix("```"))
        .and_then(|text| text.strip_suffix("```"))
        .unwrap_or(output)
        .trim();
    serde_json::from_str(output).map_err(|_| format_error.into())
}

fn parse_palette(bytes: &[u8]) -> Result<GeneratedPalette, String> {
    let mut palette: GeneratedPalette = parse_result(bytes, PALETTE_FORMAT_ERROR)?;
    for color in [
        &mut palette.paper,
        &mut palette.ink,
        &mut palette.button,
        &mut palette.button_text,
    ] {
        if color.len() != 7
            || !color.starts_with('#')
            || !color.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)
        {
            return Err(PALETTE_FORMAT_ERROR.into());
        }
        color.make_ascii_uppercase();
    }
    Ok(palette)
}

fn valid_text(text: &str, min: usize, max: usize) -> bool {
    (min..=max).contains(&text.chars().count()) && !text.chars().any(char::is_control)
}

fn parse_suggestion(bytes: &[u8], previous: &str) -> Result<GeneratedSuggestion, String> {
    let output: GeneratedSuggestion = parse_result(bytes, SUGGESTION_FORMAT_ERROR)?;
    let description = output.description.trim();
    if !valid_text(description, 8, DESCRIPTION_LIMIT) {
        return Err(SUGGESTION_FORMAT_ERROR.into());
    }
    let comparable = |text: &str| {
        text.chars()
            .filter(|character| character.is_alphanumeric())
            .collect::<String>()
    };
    if comparable(description) == comparable(previous) {
        return Err("模型重复了上一条描述，请换一个方向再试。".into());
    }
    Ok(GeneratedSuggestion {
        description: description.to_owned(),
    })
}

fn parse_ball(bytes: &[u8]) -> Result<GeneratedBallPreset, String> {
    let mut result: GeneratedBallPreset = parse_result(bytes, BALL_FORMAT_ERROR)?;
    result.name = result.name.trim().to_owned();
    if !valid_text(&result.name, 1, 32) || !result.appearance.is_valid() {
        return Err(BALL_FORMAT_ERROR.into());
    }
    if let Some(color) = &mut result.appearance.accent {
        color.make_ascii_uppercase();
    }
    Ok(result)
}

fn network_error(error: reqwest::Error) -> String {
    if error.is_timeout() {
        "连接或等待模型超时，请稍后再试。".into()
    } else {
        "暂时无法连接模型服务，请检查网络。".into()
    }
}

async fn exchange(
    client: &reqwest::Client,
    endpoint: &str,
    key: &str,
    request: &Value,
    format_error: &str,
) -> Result<Vec<u8>, String> {
    let mut response = client
        .post(endpoint)
        .bearer_auth(key)
        .json(request)
        .send()
        .await
        .map_err(network_error)?;
    if !response.status().is_success() {
        return Err(match response.status().as_u16() {
            401 | 403 => "模型服务未通过身份验证，请检查密钥和模型权限。",
            402 => "模型服务余额不足，请检查账户。",
            429 => "调用过于频繁或额度不足，请稍后再试。",
            400 | 404 | 422 => "模型服务未接受请求，请检查所选模型、服务权限或换一个模型。",
            _ => "模型服务暂时无法完成生成，请稍后再试。",
        }
        .into());
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(network_error)? {
        if body.len() + chunk.len() > RESPONSE_LIMIT {
            return Err(format_error.into());
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

async fn model_response(
    window: &tauri::WebviewWindow,
    provider: PaletteProvider,
    model: &str,
    provided_key: Option<&str>,
    system: &str,
    input: &str,
    format_error: &str,
) -> Result<Vec<u8>, String> {
    let model = model.trim();
    if !valid_model_name(model) {
        return Err("请填写模型服务提供的有效模型名称。".into());
    }
    let key = key_for_ipc(window, provider, provided_key)?;
    let client = reqwest::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(50))
        .build()
        .map_err(|_| "无法初始化模型连接。")?;
    let request = provider.request_body(model, system, input);
    exchange(&client, provider.endpoint(), &key, &request, format_error).await
}

fn valid_model_name(model: &str) -> bool {
    !model.is_empty()
        && model.len() <= 120
        && !model.contains("://")
        && model
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-_.:/".contains(&byte))
}

fn generation_description(text: &str) -> Result<&str, String> {
    let text = text.trim();
    if text.is_empty() || text.chars().count() > DESCRIPTION_LIMIT {
        return Err("请填写 240 字以内的设计描述。".into());
    }
    Ok(text)
}

const PALETTE_PROMPT: &str = r##"你为中文桌面纸笺应用设计耐看的无障碍配色。根据用户描述选择纸面、正文、主按钮、主按钮文字颜色。正文与纸面、按钮文字与主按钮的对比度都应至少为 4.5:1。只输出以下四个键的 JSON 对象，每个值都是 #RRGGBB，例如 { "paper":"#F8F5EB", "ink":"#252A25", "button":"#765424", "buttonText":"#FFFFFF" }。"##;
const SUGGESTION_PROMPT: &str = r#"你为桌面的悬笺应用写设计提示词。参考用户给出的方向，写一句具体的中文描述，24 至 100 字。和上一条选择不同的灵感意象与设计搭配，以本轮灵感角度为引子；用户提供的方向优先。只输出 JSON {"description":"描述文字"}，不要复述用户原文或输出参数表。"#;
const BALL_PROMPT: &str = r##"你为中文桌面应用的悬笺球设计外观。只输出 JSON 对象，结构为 { "name":"中文方案名", "style":"paper", "appearance": { "motion":"breathe", "ornament":"double-ring", "accent":"#587B74", "intensity":50 } }。name 为一行且不超过 32 字。style 只可取 paper、glow、outline。motion 只可取 none、breathe、ripple、orbit、shimmer。ornament 只可取 plain、double-ring、dotted-ring、halo。accent 是 #RRGGBB，若沿用主题可省略。intensity 是 20 到 80 的整数。请准确匹配用户偏好，保持被动待机动效克制。不要创建其它字段、HTML、CSS、脚本或链接。"##;

#[tauri::command]
pub(crate) async fn generate_theme_palette(
    window: tauri::WebviewWindow,
    request: PaletteRequest,
) -> Result<GeneratedPalette, String> {
    check_window(&window)?;
    let description = generation_description(&request.description)?;
    let bytes = model_response(
        &window,
        request.provider,
        &request.model,
        request.api_key.as_deref(),
        PALETTE_PROMPT,
        description,
        PALETTE_FORMAT_ERROR,
    )
    .await?;
    parse_palette(&bytes)
}

#[tauri::command]
pub(crate) async fn suggest_ai_description(
    window: tauri::WebviewWindow,
    request: SuggestionRequest,
) -> Result<GeneratedSuggestion, String> {
    check_window(&window)?;
    let direction = request.description.as_deref().unwrap_or_default().trim();
    let previous = request.previous.as_deref().unwrap_or_default().trim();
    let variation = request.variation.trim();
    if direction.chars().count() > DESCRIPTION_LIMIT || previous.chars().count() > DESCRIPTION_LIMIT
    {
        return Err("灵感方向和上一条描述最多各 240 字。".into());
    }
    if variation.is_empty()
        || variation.len() > 64
        || !variation
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-_".contains(&byte))
    {
        return Err("本轮生成标记无效，请重新生成描述。".into());
    }
    let angles = [
        "自然时令",
        "纸张与印刷",
        "器物材质",
        "晨昏光线",
        "城市一隅",
        "传统织物",
        "安静的风景",
        "几何秩序",
    ];
    let angle = angles[variation.bytes().fold(0u8, u8::wrapping_add) as usize % angles.len()];
    let target = match request.target {
        SuggestionTarget::Palette => "全局主题配色。描述纸面、正文和重点色之间的关系",
        SuggestionTarget::Ball => "悬笺球外观。描述球面、装饰和待机动效",
    };
    let input = format!("设计目标：{target}。\n本轮编号：{variation}，灵感角度：{angle}。\n用户方向：{direction}\n上一条：{previous}");
    let bytes = model_response(
        &window,
        request.provider,
        &request.model,
        request.api_key.as_deref(),
        SUGGESTION_PROMPT,
        &input,
        SUGGESTION_FORMAT_ERROR,
    )
    .await?;
    parse_suggestion(&bytes, previous)
}

#[tauri::command]
pub(crate) async fn generate_ball_preset(
    window: tauri::WebviewWindow,
    request: PaletteRequest,
) -> Result<GeneratedBallPreset, String> {
    check_window(&window)?;
    let description = generation_description(&request.description)?;
    let bytes = model_response(
        &window,
        request.provider,
        &request.model,
        request.api_key.as_deref(),
        BALL_PROMPT,
        description,
        BALL_FORMAT_ERROR,
    )
    .await?;
    parse_ball(&bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn response(content: &str) -> Vec<u8> {
        json!({"choices": [{"message": {"content": content}}]})
            .to_string()
            .into_bytes()
    }

    #[test]
    fn accepts_complete_palette_and_normalizes_colors() {
        let content = "```json\n{\"paper\":\"#f8f5eb\",\"ink\":\"#252a25\",\"button\":\"#765424\",\"buttonText\":\"#ffffff\"}\n```";
        let palette = parse_palette(&response(content)).unwrap();
        assert_eq!(palette.paper, "#F8F5EB");
        assert_eq!(palette.button_text, "#FFFFFF");
    }

    #[test]
    fn rejects_missing_colors_invalid_hex_and_extra_fields() {
        for content in [
            r##"{"paper":"#FFFFFZ","ink":"#252A25","button":"#765424","buttonText":"#FFFFFF"}"##,
            r##"{"paper":"#F8F5EB","ink":"#252A25","button":"#765424"}"##,
            r##"{"paper":"#F8F5EB","ink":"#252A25","button":"#765424","buttonText":"#FFFFFF","css":"other"}"##,
        ] {
            assert!(parse_palette(&response(content)).is_err());
        }
    }

    #[test]
    fn suggestion_does_not_repeat_the_previous_text() {
        let content = r#"{"description":"浅燕麦纸面、深墨文字和沉静的湖绿。"}"#;
        assert!(parse_suggestion(&response(content), "浅燕麦纸面，深墨文字和沉静的湖绿").is_err());
        assert!(parse_suggestion(&response(content), "保留石板色").is_ok());
    }

    #[test]
    fn ball_preset_cannot_introduce_unknown_styles_actions_or_large_values() {
        let content = r##"{"name":"薄荷晨光","style":"glow","appearance":{"motion":"orbit","ornament":"double-ring","accent":"#6da87e","intensity":54}}"##;
        let result = parse_ball(&response(content)).ok().unwrap();
        assert_eq!(result.appearance.accent.as_deref(), Some("#6DA87E"));
        for bad in [
            content.replace("orbit", "translate(80px)"),
            content.replace("54", "95"),
            content.replace("double-ring", "moving-window"),
            content.replace(
                "\"intensity\":54",
                "\"intensity\":54,\"script\":\"alert()\"",
            ),
        ] {
            assert!(parse_ball(&response(&bad)).is_err());
        }
    }

    fn fake_exchange(status: &str, response_body: Vec<u8>) -> Result<Vec<u8>, String> {
        use std::{
            io::{BufRead, BufReader, Read, Write},
            net::TcpListener,
            thread,
        };

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let status = status.to_owned();
        let server = thread::spawn(move || {
            let (mut connection, _) = listener.accept().unwrap();
            connection
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let mut reader = BufReader::new(&mut connection);
            let mut length = 0usize;
            let mut authenticated = false;
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                    break;
                }
                if let Some((name, value)) = line.split_once(':') {
                    match name.to_ascii_lowercase().as_str() {
                        "content-length" => length = value.trim().parse().unwrap(),
                        "authorization" => authenticated = value.trim() == "Bearer local-unit-test",
                        _ => {}
                    }
                }
            }
            assert!(authenticated, "没有收到测试鉴权头");
            assert!(length > 0 && length < 4096);
            let mut body = vec![0; length];
            reader.read_exact(&mut body).unwrap();
            let request: Value = serde_json::from_slice(&body).unwrap();
            assert_eq!(request["model"], "deepseek-flash");
            write!(connection, "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\nContent-Type: application/json\r\n\r\n", response_body.len()).unwrap();
            connection.write_all(&response_body).unwrap();
        });
        let client = reqwest::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        let endpoint = format!("http://{address}/chat/completions");
        let request = PaletteProvider::Deepseek.request_body(
            "deepseek-flash",
            PALETTE_PROMPT,
            "使用柔和的暖纸色",
        );
        let response = tauri::async_runtime::block_on(exchange(
            &client,
            &endpoint,
            "local-unit-test",
            &request,
            PALETTE_FORMAT_ERROR,
        ));
        server.join().unwrap();
        response
    }

    #[test]
    fn fake_transport_validates_payload_bounds_and_keeps_provider_errors_private() {
        let content =
            r##"{"paper":"#F8F5EB","ink":"#252A25","button":"#765424","buttonText":"#FFFFFF"}"##;
        let body = fake_exchange("200 OK", response(content)).unwrap();
        assert!(parse_palette(&body).is_ok());
        assert_eq!(
            fake_exchange("200 OK", vec![b' '; RESPONSE_LIMIT + 1]).unwrap_err(),
            PALETTE_FORMAT_ERROR
        );
        let error =
            fake_exchange("401 Unauthorized", b"remote provider detail".to_vec()).unwrap_err();
        assert!(error.contains("未通过身份验证") && !error.contains("remote provider detail"));
    }

    #[test]
    fn custom_models_preserve_the_provider_endpoint_and_skip_optional_thinking_flags() {
        let model = "ft:gpt-4.1-mini:example:palette:local";
        assert!(valid_model_name(model));
        assert!(valid_model_name("deepseek-ai/DeepSeek-V4-Flash"));
        for value in ["https://example.com", "model name", "x?key=hidden", ""] {
            assert!(!valid_model_name(value));
        }
        let provider = PaletteProvider::Openai;
        let body = provider.request_body(model, "JSON", "用浅色");
        assert_eq!(body["model"], model);
        assert!(body.get("reasoning_effort").is_none());
        assert_eq!(
            provider.endpoint(),
            "https://api.openai.com/v1/chat/completions"
        );
    }

    #[test]
    fn each_service_uses_its_documented_request_fields() {
        for provider in PaletteProvider::ALL {
            assert!(provider.endpoint().starts_with("https://"));
            assert!(provider.models().len() > 1);
            let choices = provider.models();
            let body = provider.request_body(choices[1].id, "JSON", "用浅色");
            assert_eq!(body["model"], choices[1].id);
            assert_eq!(body["stream"], false);
            assert_eq!(body["response_format"]["type"], "json_object");
            assert_eq!(body["messages"][1]["content"], "用浅色");
            match provider {
                PaletteProvider::Deepseek | PaletteProvider::Glm => {
                    assert_eq!(body["thinking"]["type"], "disabled");
                    assert!(body.get("max_completion_tokens").is_none());
                }
                PaletteProvider::Siliconflow => assert_eq!(body["enable_thinking"], false),
                _ => assert!(body["max_completion_tokens"].is_u64()),
            }
        }
    }
}
