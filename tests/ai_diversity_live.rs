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

/// The Windows check uses the production prompts and validators with either a local model or
/// its captured replies. Replays need only the synthetic job and perform no network requests.
#[test]
#[ignore = "供隔离 Windows 实窗测试使用，指定合成输入文件；实时生成时另需本地模型端口"]
fn preview_from_accepted_shell_suggestion() {
    let job: Value = serde_json::from_slice(&std::fs::read(std::env::var_os("EDGENOTE_QA_SHELL_JOB").unwrap()).unwrap()).unwrap();
    let description = job["description"].as_str().unwrap();
    let variation = job["variation"].as_str().unwrap();
    let model = (job.get("recordedReplies").is_none() && job.get("recordedSuggestion").is_none()).then(LocalModel::connect);
    let saved = job.get("recentShells").map(|v|serde_json::from_value::<Vec<crate::ball_shell::BallShellMotion>>(v.clone()).unwrap()).unwrap_or_default();
    let works = std::sync::Mutex::new(shell_history::RecentWorks::default());
    works.lock().unwrap().sync(&saved).unwrap();
    let reply = tauri::async_runtime::block_on(async {
        if job["action"] == "suggest" {
            let previous = job["previous"].as_str().unwrap_or("");
            let recent: Vec<RecentSuggestion> = serde_json::from_value(job["recent"].clone()).unwrap();
            let (brief, system, mut input) = suggestion_prompt(SuggestionTarget::Shell, description, variation, previous, &recent);
            input.push_str(&works.lock().unwrap().prompt());
            let bytes = match &model {
                Some(model) => model.sample(system, &input, false).await,
                None => serde_json::to_vec(&job["recordedSuggestion"]).unwrap(),
            };
            println!("RAW_SUGGESTION {}", String::from_utf8_lossy(&bytes));
            parse_directed_suggestion(&bytes, previous, &recent, SuggestionTarget::Shell, Some(brief), description)
                .map(|output| serde_json::to_value(output).unwrap())
        } else {
            assert_eq!(job["action"], "generate");
            let local = model.as_ref();
            let mut recorded = job["recordedReplies"].as_array().into_iter().flatten();
            generate_shell_with_history(description, Some(variation), &saved, None, &works, |input| {
                let reply = recorded.next();
                async move {
                    println!("GENERATION_INPUT {}", serde_json::to_string(&input).unwrap());
                    if let Some(local) = local { return Ok(local.sample(shell_model_prompt(description), &input, true).await); }
                    let content = reply.and_then(Value::as_str).ok_or("现场记录的回包已用完")?;
                    Ok(serde_json::to_vec(&json!({"choices":[{"finish_reason":"stop","message":{"content":content}}]})).unwrap())
                }
            }).await.map(|output| serde_json::to_value(output).unwrap())
        }
    });
    let result = match reply { Ok(value) => json!({"ok":value}), Err(error) => json!({"error":error}) };
    println!("SHELL_PREVIEW_REPLY {result}");
}

#[test]
#[ignore = "需要已运行的本地 Ollama 和现有模型，设置 EDGENOTE_QA_MODEL_PORT 后手动执行"]
fn repeated_shell_prompt_with_local_model() {
    let model = LocalModel::connect();
    let direction = "";
    tauri::async_runtime::block_on(async {
        let mut recent: Vec<RecentSuggestion> = Vec::new();
        let mut saved = Vec::new();
        let works = std::sync::Mutex::new(shell_history::RecentWorks::default());
        for index in 0..3 {
            let previous = recent.first().map_or("", |old| old.description.as_str());
            let mut accepted = Err(String::new());
            for attempt in 0..2 {
                let variation = format!("live-description-{index}-{attempt}");
                let (brief, system, mut input) = suggestion_prompt(SuggestionTarget::Shell, direction, &variation, previous, &recent);
                input.push_str(&works.lock().unwrap().prompt());
                let reply = model.sample(system, &input, false).await;
                accepted = parse_directed_suggestion(&reply, previous, &recent, SuggestionTarget::Shell, Some(brief), direction);
                if accepted.is_ok() { break; }
                eprintln!("suggestion attempt {}: {:?}", attempt + 1, accepted.as_ref().err());
            }
            let next = accepted.unwrap();
            println!("SUGGESTION {}", serde_json::to_string(&next).unwrap());
            let variation = format!("live-motion-{index}");
            let local = &model;
            let prompt = shell_model_prompt(&next.description);
            let motion = generate_shell_with_history(&next.description, Some(&variation), &saved, None, &works, |input| async move {
                Ok(local.sample(prompt, &input, true).await)
            }).await.unwrap();
            println!("MOTION {}", serde_json::to_string(&motion).unwrap());
            saved.insert(0, motion);
            recent.insert(0, RecentSuggestion { description: next.description, direction_id: next.direction_id.map(str::to_owned) });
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
