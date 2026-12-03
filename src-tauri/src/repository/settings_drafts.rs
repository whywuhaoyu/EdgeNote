use crate::{
    ball_design::{self, BallDesign},
    storage::{validate_text_styles, valid_theme_color, IslandPalette, TemplateFields, TextStyleSpan},
};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;
use std::{collections::BTreeMap, sync::Arc};

#[derive(Clone, Copy, Debug, Deserialize, Eq, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DraftSlot { Template, Palette, Ball, Shell }

pub(super) type Drafts = BTreeMap<DraftSlot, Arc<Value>>;

// 可选编辑草稿独立读取。一条损坏的草稿不能阻止打开原有纸笺或其他草稿。
pub(super) fn read_drafts<'de, D: Deserializer<'de>>(reader: D) -> Result<Drafts, D::Error> {
    let value = Value::deserialize(reader)?;
    let mut drafts = Drafts::new();
    if let Value::Object(slots) = value {
        for (key, raw) in slots {
            if let Ok(slot) = serde_json::from_value(Value::String(key)) {
                if let Ok(value) = checked(slot, raw) {
                    drafts.insert(slot, Arc::new(value));
                }
            }
        }
    }
    Ok(drafts)
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TemplateDocument {
    title: String,
    body: String,
    title_styles: Vec<TextStyleSpan>,
    body_styles: Vec<TextStyleSpan>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TemplateDraft {
    template: TemplateFields,
    revision: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    content: Option<TemplateDocument>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pending_tag: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pending_step: Option<String>,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Composer {
    #[serde(skip_serializing_if = "Option::is_none")]
    description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    authored_direction: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    direction: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    suggestion: Option<String>,
}

impl Composer {
    fn validate(&self, limit: usize) -> Result<(), String> {
        // 用户可接受按 Unicode 字符计长的模型建议，包括代理对。
        if [&self.description, &self.authored_direction, &self.suggestion].into_iter()
            .flatten().any(|value| value.chars().count() > limit)
            || !within(&self.direction, 128)
        { return Err("描述超出当前草稿的长度限制。".into()); }
        Ok(())
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct PaletteCandidate { id: String, name: String, colors: IslandPalette }

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct PaletteDraft {
    #[serde(skip_serializing_if = "Option::is_none")]
    composer: Option<Composer>,
    #[serde(skip_serializing_if = "Option::is_none")]
    candidate: Option<PaletteCandidate>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ShellDraft {
    #[serde(skip_serializing_if = "Option::is_none")]
    composer: Option<Composer>,
    #[serde(skip_serializing_if = "Option::is_none")]
    from_ai: Option<bool>,
    // 0.4.31 stored the handwritten prompt directly in this slot.
    #[serde(skip_serializing_if = "Option::is_none")]
    description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    candidate: Option<crate::ball_shell::BallShellMotion>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SelectedBall {
    id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    legacy: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    base_design: Option<BallDesign>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct BallDraft {
    #[serde(skip_serializing_if = "Option::is_none")]
    composer: Option<Composer>,
    #[serde(skip_serializing_if = "Option::is_none")]
    source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    candidate: Option<BallDesign>,
    #[serde(skip_serializing_if = "Option::is_none")]
    raw_json: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    from_ai: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    selected: Option<SelectedBall>,
    #[serde(skip_serializing_if = "Option::is_none")]
    preview: Option<bool>,
}

fn within(value: &Option<String>, limit: usize) -> bool {
    value.as_ref().is_none_or(|v| v.encode_utf16().count() <= limit)
}

fn format_error(_: serde_json::Error) -> String { "设置草稿字段无效。".into() }

fn checked(slot: DraftSlot, value: Value) -> Result<Value, String> {
    match slot {
        DraftSlot::Template => {
            let draft: TemplateDraft = serde_json::from_value(value).map_err(format_error)?;
            let fields = &draft.template;
            if fields.id.trim().is_empty() || draft.revision == Some(0)
                || !matches!(fields.kind.as_str(), "task" | "note") || fields.name.encode_utf16().count() > 64
                || fields.text.encode_utf16().count() > 20_000
                || !within(&draft.pending_tag, 64) || !within(&draft.pending_step, 500)
            { return Err("模板草稿的标识、内容或版本无效。".into()); }
            validate_text_styles(&fields.text, &fields.text_styles)?;
            if let Some(doc) = &draft.content {
                // 从已有长纸笺创建模板时，允许先暂存，再缩短到正式模板上限。
                if doc.title.encode_utf16().count() > 20_000 || doc.body.encode_utf16().count() > 20_000 {
                    return Err("模板编辑草稿过长。".into());
                }
                validate_text_styles(&doc.title, &doc.title_styles)?;
                validate_text_styles(&doc.body, &doc.body_styles)?;
            }
            serde_json::to_value(draft).map_err(format_error)
        }
        DraftSlot::Palette => {
            let draft: PaletteDraft = serde_json::from_value(value).map_err(format_error)?;
            if let Some(composer) = &draft.composer { composer.validate(420)?; }
            if let Some(palette) = &draft.candidate {
                let colors = serde_json::to_value(&palette.colors).map_err(format_error)?;
                if !ball_design::id_is_valid(&palette.id) || palette.name.encode_utf16().count() > 48
                    || ["paper", "ink", "button", "buttonText"].iter().any(|key| colors.get(key).is_none())
                    || colors.as_object().is_none_or(|values| values.values().any(|value|
                        value.as_str().is_none_or(|color| !valid_theme_color(color))))
                { return Err("主题草稿的候选配色无效。".into()); }
            }
            serde_json::to_value(draft).map_err(format_error)
        }
        DraftSlot::Shell => {
            let mut draft: ShellDraft = serde_json::from_value(value).map_err(format_error)?;
            if let Some(description) = draft.description.take() {
                draft.composer.get_or_insert_with(|| Composer {
                    authored_direction: Some(description.clone()),
                    description: Some(description),
                    ..Composer::default()
                });
            }
            if let Some(composer) = &draft.composer { composer.validate(800)?; }
            if let Some(candidate) = &draft.candidate { candidate.validate()?; }
            serde_json::to_value(draft).map_err(format_error)
        }
        DraftSlot::Ball => {
            let draft: BallDraft = serde_json::from_value(value).map_err(format_error)?;
            if let Some(composer) = &draft.composer { composer.validate(800)?; }
            if draft.source.as_deref().is_some_and(|mode| !matches!(mode, "ai" | "json"))
                || !within(&draft.name, 64) || draft.raw_json.as_ref().is_some_and(|raw| raw.len() > ball_design::MIX_FILE_LIMIT)
            { return Err("球面草稿的模式或文本长度无效。".into()); }
            if let Some(candidate) = &draft.candidate { candidate.validate()?; }
            if let Some(selected) = &draft.selected {
                if !ball_design::id_is_valid(&selected.id) { return Err("球面草稿的原方案标识无效。".into()); }
                if let Some(base) = &selected.base_design { base.validate()?; }
            }
            serde_json::to_value(draft).map_err(format_error)
        }
    }
}

pub(super) fn set(drafts: &mut Drafts, slot: DraftSlot, raw: Option<Value>) -> Result<bool, String> {
    let Some(raw) = raw else { return Ok(drafts.remove(&slot).is_some()); };
    let value = checked(slot, raw)?;
    if value.as_object().is_some_and(|fields| fields.is_empty()) { return Ok(drafts.remove(&slot).is_some()); }
    if drafts.get(&slot).is_some_and(|current| **current == value) { return Ok(false); }
    drafts.insert(slot, Arc::new(value));
    Ok(true)
}

pub(super) fn finish_template(drafts: &mut Drafts, id: &str, revision: Option<u64>) -> bool {
    let matches = drafts.get(&DraftSlot::Template).is_some_and(|draft|
        draft["template"]["id"].as_str() == Some(id) && draft["revision"].as_u64() == revision);
    if matches { drafts.remove(&DraftSlot::Template); }
    matches
}

pub(super) fn finish_ball(drafts: &mut Drafts, id: &str, design: &BallDesign, existing: Option<&BallDesign>) -> Result<(), String> {
    let error = "球面草稿或原方案已变更，请重新检查后再保存。";
    let draft = drafts.get(&DraftSlot::Ball).ok_or(error)?;
    let candidate = draft.get("candidate").ok_or(error)?;
    if let Some(raw) = draft["rawJson"].as_str() {
        if serde_json::from_str::<Value>(raw).ok().as_ref() != Some(candidate) { return Err(error.into()); }
    }
    let value = serde_json::to_value(design).map_err(format_error)?;
    let mut renamed = candidate.clone();
    let name = draft["name"].as_str().or_else(|| candidate["name"].as_str()).ok_or(error)?;
    renamed["name"] = Value::String(name.trim().into());
    if renamed != value { return Err(error.into()); }
    let selected = &draft["selected"];
    if selected["id"].as_str() == Some(id) && selected["legacy"] != Value::Bool(true) {
        if selected.get("baseDesign").is_none()
            || existing.map(serde_json::to_value).transpose().map_err(format_error)?.as_ref() != selected.get("baseDesign")
        { return Err(error.into()); }
    } else if existing.is_some() {
        return Err(error.into());
    }
    let mut remaining = serde_json::Map::new();
    for field in ["composer", "source"] {
        if let Some(value) = draft.get(field) { remaining.insert(field.into(), value.clone()); }
    }
    if remaining.is_empty() { drafts.remove(&DraftSlot::Ball); }
    else { drafts.insert(DraftSlot::Ball, Arc::new(Value::Object(remaining))); }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn shell_drafts_keep_old_prompts_and_validate_new_suggestions() {
        let saved = json!({"description":"移入时向上轻抬","candidate":{
            "format":"edgenote.ball-shell-motion","version":1,"name":"轻抬",
            "states":{"hover":{"durationMs":400,"frames":[{"at":0},{"at":1,"lift":-2}]}}
        }});
        let restored = checked(DraftSlot::Shell, saved.clone()).unwrap();
        assert_eq!(restored["composer"]["description"], saved["description"]);
        assert_eq!(restored["composer"]["authoredDirection"], saved["description"]);
        assert_eq!(restored["candidate"]["name"], "轻抬");
        assert_eq!(checked(DraftSlot::Shell, restored.clone()).unwrap(), restored);
        assert!(checked(DraftSlot::Shell, json!({"composer":{"suggestion":"动".repeat(801)}})).is_err());
    }
}
