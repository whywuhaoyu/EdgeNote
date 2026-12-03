//! Opt-in quality check for a locally served model using the application's prompts and validators.
use super::*;

struct LocalModel {
    client: reqwest::Client,
    url: String,
    model: String,
}

impl LocalModel {
    fn connect() -> Self {
        let port: u16 = std::env::var("EDGENOTE_QA_MODEL_PORT").unwrap().parse().unwrap();
        Self {
            client: reqwest::Client::builder().no_proxy().timeout(Duration::from_secs(120)).build().unwrap(),
            url: format!("http://127.0.0.1:{port}/api/chat"),
            model: std::env::var("EDGENOTE_QA_MODEL").unwrap_or_else(|_| "qwen3:8b".to_owned()),
        }
    }
    async fn sample(&self, system: &str, user: &str, json_output: bool) -> Vec<u8> {
        let mut request = json!({"model": self.model, "stream": false, "think": false,
            "messages": [{"role":"system","content":system}, {"role":"user","content":user}],
            "options": {"num_ctx":8192, "num_predict":3072}});
        if json_output { request["format"] = json!("json"); }
        let response = self.client.post(&self.url).json(&request).send().await.unwrap()
            .error_for_status().unwrap().json::<Value>().await.unwrap();
        let content = response["message"]["content"].as_str().expect("local model returned no text");
        if json_output && std::env::var_os("EDGENOTE_QA_TRACE_SAMPLES").is_some() {
            println!("RAW_SAMPLE {}", serde_json::to_string(content).unwrap());
        }
        serde_json::to_vec(&json!({"choices":[{"finish_reason":response["done_reason"],"message":{"content":content}}]})).unwrap()
    }
}

#[test]
#[ignore = "需要已运行的本地 Ollama 和现有模型，设置 EDGENOTE_QA_MODEL_PORT 后手动执行"]
fn repeated_shell_prompt_with_local_model() {
    let model = LocalModel::connect();
    let direction = "给桌面纸笺设计一款容易看清读数的小动作，具体风格自由发挥。";
    tauri::async_runtime::block_on(async {
        let mut recent: Vec<RecentSuggestion> = Vec::new();
        for index in 0..3 {
            let previous = recent.last().map_or("", |old| old.description.as_str());
            let mut accepted = Err(String::new());
            for attempt in 0..2 {
                let variation = format!("live-description-{index}-{attempt}");
                let (brief, system, input) = suggestion_prompt(SuggestionTarget::Shell, direction, &variation, previous, &recent);
                let reply = model.sample(system, &input, false).await;
                accepted = parse_directed_suggestion(&reply, previous, &recent, SuggestionTarget::Shell, Some(brief), direction);
                if accepted.is_ok() { break; }
                eprintln!("suggestion attempt {}: {:?}", attempt + 1, accepted.as_ref().err());
            }
            let next = accepted.unwrap();
            println!("SUGGESTION {}", serde_json::to_string(&next).unwrap());
            recent.push(RecentSuggestion { description: next.description, direction_id: next.direction_id.map(str::to_owned) });
        }
        // Generate from exactly the same text each time, independently of the three descriptions.
        for index in 0..3 {
            let variation = format!("live-motion-{index}");
            let local = &model;
            let motion = generate_varied(Kind::Shell, direction, Some(&variation), parse_shell_response, |input| async move {
                Ok(local.sample(SHELL_PROMPT, &input, true).await)
            }).await.unwrap();
            println!("MOTION {}", serde_json::to_string(&motion).unwrap());
        }
    });
}

#[test]
#[ignore = "用本地模型对照主题、球面、纸笺及模板的真实生成结果"]
fn repeated_visual_and_writing_prompts_with_local_model() {
    let model = LocalModel::connect();
    let local = &model;
    tauri::async_runtime::block_on(async {
        for (kind, label, prompt, subject) in [
            (Kind::Note, "NOTE", PAPER_DRAFT_PROMPT, "写一条交接纸笺。周四 14 点评审桌面设置，界面稿由张宁准备。"),
            (Kind::Template, "TEMPLATE", PAPER_TEMPLATE_PROMPT, "制作下周评审交接模板。负责人、时间和材料待填。"),
            (Kind::Palette, "PALETTE", PALETTE_PROMPT, "给长时间阅读的桌面工具做一套清晰的主题配色。"),
            (Kind::Ball, "SURFACE", BALL_DESIGN_PROMPT, "设计适合看长标题的静态桌面球面，材质和外观自由发挥。"),
        ] {
            for index in 0..2 {
                let id = format!("live-{label}-{index}");
                let call = |input: String| async move { Ok(local.sample(prompt, &input, true).await) };
                let output = match kind {
                    Kind::Ball => {
                        let v = Generation::begin(kind, subject, Some(&id)).unwrap();
                        let result = generate_design_with_correction(&v.input, |design, _| {
                            let prepared = design.prepare_generated_static_surface()?;
                            v.accept(&prepared)?;
                            Ok(prepared)
                        }, call).await.unwrap();
                        serde_json::to_value(result).unwrap()
                    }
                    Kind::Palette => serde_json::to_value(generate_varied(kind,subject,Some(&id),parse_palette,call).await.unwrap()).unwrap(),
                    _ => serde_json::to_value(generate_varied(kind,subject,Some(&id),parse_paper_draft,call).await.unwrap()).unwrap(),
                };
                if kind == Kind::Note {
                    let text = format!("{}\n{}", output["title"].as_str().unwrap(), output["body"].as_str().unwrap());
                    assert!(text.contains("张宁") && text.contains("桌面设置") && text.contains("周四"));
                    // A former comparison brief introduced two fictitious meetings and reviewers.
                    assert!(!["周二","周三","李明","王芳","指定邮箱"].iter().any(|invented| text.contains(invented)), "{text}");
                }
                println!("{label} {output}");
            }
        }
    });
}
