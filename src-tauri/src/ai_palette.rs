use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;

const FORMAT_ERROR: &str = "模型返回的配色格式不正确，请重新生成。";
const RESPONSE_LIMIT: usize = 32 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum PaletteProvider {
    Deepseek,
    Glm,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct PaletteRequest {
    provider: PaletteProvider,
    model: String,
    api_key: String,
    description: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct GeneratedPalette {
    paper: String,
    ink: String,
    button: String,
    button_text: String,
}

fn parse_palette(bytes: &[u8]) -> Result<GeneratedPalette, String> {
    let response: Value = serde_json::from_slice(bytes).map_err(|_| FORMAT_ERROR)?;
    let output = response.pointer("/choices/0/message/content").and_then(Value::as_str)
        .ok_or(FORMAT_ERROR)?.trim();
    // 少数模型会把 JSON 放在代码块中，只接受完整的对象。
    let output = output.strip_prefix("```json").and_then(|text| text.strip_suffix("```"))
        .unwrap_or(output).trim();
    let mut palette: GeneratedPalette = serde_json::from_str(output).map_err(|_| FORMAT_ERROR)?;
    for color in [&mut palette.paper, &mut palette.ink, &mut palette.button, &mut palette.button_text] {
        if color.len() != 7 || !color.starts_with('#') || !color.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit) {
            return Err(FORMAT_ERROR.into());
        }
        color.make_ascii_uppercase();
    }
    Ok(palette)
}

fn network_error(error: reqwest::Error) -> String {
    if error.is_timeout() { "连接或等待模型超时，请稍后再试。".into() }
    else { "暂时无法连接模型服务，请检查网络。".into() }
}

#[tauri::command]
pub(crate) async fn generate_theme_palette(window: tauri::WebviewWindow, request: PaletteRequest) -> Result<GeneratedPalette, String> {
    if window.label() != "workbench" {
        return Err("请在纸笺中心的外观设置生成配色。".into());
    }
    let key = request.api_key.trim();
    let model = request.model.trim();
    let description = request.description.trim();
    if key.is_empty() || key.len() > 512 || !key.bytes().all(|byte| byte.is_ascii_graphic()) {
        return Err("请填写有效的模型接口密钥。".into());
    }
    if model.is_empty() || model.len() > 80 || !model.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"-_.".contains(&byte)) {
        return Err("请填写模型服务提供的模型名称。".into());
    }
    if description.is_empty() || description.chars().count() > 240 {
        return Err("请填写 240 字以内的配色描述。".into());
    }
    let (endpoint, max_tokens) = match request.provider {
        PaletteProvider::Deepseek => ("https://api.deepseek.com/chat/completions", 384),
        PaletteProvider::Glm => ("https://open.bigmodel.cn/api/paas/v4/chat/completions", 1024),
    };
    let client = reqwest::Client::builder().https_only(true).redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(8)).timeout(Duration::from_secs(30)).build()
        .map_err(|_| "无法初始化模型连接。")?;
    let mut response = client.post(endpoint).bearer_auth(key).json(&json!({
        "model": model,
        "max_tokens": max_tokens,
        "stream": false,
        "thinking": { "type": "disabled" },
        "response_format": { "type": "json_object" },
        "messages": [
            { "role": "system", "content": r##"你为中文桌面纸笺应用设计耐看的无障碍配色。根据描述选择纸面、正文、主按钮、主按钮文字四个颜色。正文与纸面、按钮文字与主按钮的对比度都应至少为 4.5:1。只输出这四个键的 JSON 对象，每个值都是 #RRGGBB。例如 {"paper":"#F8F5EB","ink":"#252A25","button":"#765424","buttonText":"#FFFFFF"}"## },
            { "role": "user", "content": description }
        ]
    })).send().await.map_err(network_error)?;
    if !response.status().is_success() {
        return Err(match response.status().as_u16() {
            401 | 403 => "模型服务未通过身份验证，请检查密钥和模型权限。",
            402 => "模型服务余额不足，请检查账户。",
            429 => "调用过于频繁或额度不足，请稍后再试。",
            400 | 404 | 422 => "模型服务未接受请求，请检查模型名称，并确认支持关闭思考和输出 JSON。",
            _ => "模型服务暂时无法完成生成，请稍后再试。",
        }.into());
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(network_error)? {
        if body.len() + chunk.len() > RESPONSE_LIMIT { return Err(FORMAT_ERROR.into()); }
        body.extend_from_slice(&chunk);
    }
    parse_palette(&body)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn response(content: &str) -> Vec<u8> {
        json!({"choices": [{"message": {"content": content}}]}).to_string().into_bytes()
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
}
