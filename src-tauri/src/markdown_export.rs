use crate::attachments::{self, ASSET_SCHEME};
use crate::repository::Snapshot;
use crate::storage::{CaptureReference, Item, PriorityLevel};
use chrono::Local;
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MarkdownExportResult {
    pub directory: String,
    pub exported_notes: usize,
    pub copied_attachments: usize,
    pub categories: usize,
}

fn sanitize_segment(raw: &str, fallback: &str) -> String {
    let mut cleaned = String::new();
    for ch in raw.trim().chars() {
        if ch.is_control() || matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
            cleaned.push('_');
        } else {
            cleaned.push(ch);
        }
    }
    let trimmed = cleaned.trim_matches(|c| c == '.' || c == ' ').to_string();
    let base = if trimmed.is_empty() {
        fallback.to_string()
    } else {
        trimmed.chars().take(64).collect::<String>().trim_end_matches(['.', ' ']).to_string()
    };
    let upper = base.to_ascii_uppercase();
    let reserved = matches!(
        upper.as_str(),
        "CON" | "PRN" | "AUX" | "NUL"
            | "COM1" | "COM2" | "COM3" | "COM4" | "COM5" | "COM6" | "COM7" | "COM8" | "COM9"
            | "LPT1" | "LPT2" | "LPT3" | "LPT4" | "LPT5" | "LPT6" | "LPT7" | "LPT8" | "LPT9"
    );
    if base.is_empty() {
        fallback.to_string()
    } else if reserved {
        format!("{base}_")
    } else {
        base
    }
}

fn yaml_quote(value: &str) -> String {
    let escaped = value
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\r', " ")
        .replace('\n', " ");
    format!("\"{escaped}\"")
}

fn split_title_and_body(text: &str) -> (&str, &str) {
    if let Some(pos) = text.find('\n') {
        let title = text[..pos].trim_end_matches('\r').trim();
        let body = &text[pos + 1..];
        (if title.is_empty() { "未命名纸笺" } else { title }, body)
    } else {
        let title = text.trim();
        (if title.is_empty() { "未命名纸笺" } else { title }, "")
    }
}

fn rewrite_and_collect_assets(body: &str, rel_prefix: &str, used_assets: &mut BTreeSet<String>) -> String {
    if !body.contains(ASSET_SCHEME) {
        return body.to_string();
    }
    let mut out = String::with_capacity(body.len());
    let mut rest = body;
    while let Some(idx) = rest.find(ASSET_SCHEME) {
        out.push_str(&rest[..idx]);
        let after = &rest[idx + ASSET_SCHEME.len()..];
        let end = after
            .find(|c: char| c.is_whitespace() || matches!(c, ')' | '"' | '\'' | '>' | ']'))
            .unwrap_or(after.len());
        let candidate = &after[..end];
        if let Ok((filename, _)) = attachments::parse_asset_filename(candidate) {
            used_assets.insert(filename.clone());
            out.push_str(rel_prefix);
            out.push_str("attachments/");
            out.push_str(&filename);
        } else {
            out.push_str(ASSET_SCHEME);
            out.push_str(candidate);
        }
        rest = &after[end..];
    }
    out.push_str(rest);
    out
}

fn priority_label(item: &Item) -> &'static str {
    match item.priority_level() {
        PriorityLevel::Urgent => "urgent",
        PriorityLevel::Important => "important",
        PriorityLevel::Normal => "normal",
    }
}

fn build_markdown_document(
    item: &Item,
    category_name: &str,
    rel_prefix: &str,
    used_assets: &mut BTreeSet<String>,
) -> String {
    let (title, raw_body) = split_title_and_body(&item.text);
    let mut doc = String::new();
    doc.push_str("---\n");
    doc.push_str(&format!("id: {}\n", yaml_quote(&item.id)));
    doc.push_str(&format!("title: {}\n", yaml_quote(title)));
    doc.push_str(&format!("kind: {}\n", yaml_quote(&item.kind)));
    doc.push_str(&format!("category: {}\n", yaml_quote(category_name)));
    doc.push_str(&format!("priority: {}\n", priority_label(item)));
    doc.push_str(&format!("done: {}\n", item.done));
    if item.archived {
        doc.push_str("archived: true\n");
    }
    if item.pinned {
        doc.push_str("pinned: true\n");
    }
    if !item.tags.is_empty() {
        let tags = item.tags.iter().map(|t| yaml_quote(t)).collect::<Vec<_>>().join(", ");
        doc.push_str(&format!("tags: [{tags}]\n"));
    }
    if let Some(schedule) = &item.schedule {
        let due = match &schedule.time {
            Some(time) if !time.is_empty() => format!("{} {}", schedule.date, time),
            _ => schedule.date.clone(),
        };
        doc.push_str(&format!("due: {}\n", yaml_quote(&due)));
        if schedule.repeat != "none" && !schedule.repeat.is_empty() {
            doc.push_str(&format!("repeat: {}\n", yaml_quote(&schedule.repeat)));
        }
    }
    doc.push_str(&format!("created: {}\n", yaml_quote(&item.created_at)));
    doc.push_str(&format!("updated: {}\n", yaml_quote(&item.updated_at)));
    doc.push_str("---\n\n");

    doc.push_str(&format!("# {title}\n"));
    let body = rewrite_and_collect_assets(raw_body.trim_end(), rel_prefix, used_assets);
    if !body.trim().is_empty() {
        doc.push('\n');
        doc.push_str(&body);
        doc.push('\n');
    }

    if !item.checklist.is_empty() {
        doc.push_str("\n## 清单\n\n");
        for row in &item.checklist {
            let mark = if row.done { "x" } else { " " };
            doc.push_str(&format!("- [{mark}] {}\n", row.text.trim()));
        }
    }

    if !item.references.is_empty() {
        doc.push_str("\n## 引用与附件\n\n");
        for reference in &item.references {
            match reference {
                CaptureReference::Url { target } => {
                    doc.push_str(&format!("- 链接：{target}\n"));
                }
                CaptureReference::File { target } => {
                    doc.push_str(&format!("- 本机文件：`{target}`\n"));
                }
            }
        }
    }

    doc
}

fn unique_export_root(destination_parent: &Path) -> Result<PathBuf, String> {
    if !destination_parent.is_dir() {
        return Err("导出目标目录不存在或无法访问。".into());
    }
    let stamp = Local::now().format("%Y%m%d-%H%M%S").to_string();
    let base_name = format!("EdgeNote-Markdown-{stamp}");
    let first = destination_parent.join(&base_name);
    if !first.exists() {
        fs::create_dir_all(&first).map_err(|e| format!("无法创建导出目录：{e}"))?;
        return Ok(first);
    }
    for n in 2..=99 {
        let candidate = destination_parent.join(format!("{base_name}-{n}"));
        if !candidate.exists() {
            fs::create_dir_all(&candidate).map_err(|e| format!("无法创建导出目录：{e}"))?;
            return Ok(candidate);
        }
    }
    Err("导出目录已存在过多同名文件夹，请换一个目标位置。".into())
}

pub fn export_snapshot_to_markdown(
    snapshot: &Snapshot,
    data_dir: &Path,
    destination_parent: &Path,
) -> Result<MarkdownExportResult, String> {
    let export_root = unique_export_root(destination_parent)?;
    let category_names: HashMap<&str, &str> = snapshot
        .data
        .categories
        .iter()
        .map(|cat| (cat.id.as_str(), cat.name.as_str()))
        .collect();

    let mut used_assets = BTreeSet::new();
    let mut used_paths_per_dir: HashMap<PathBuf, BTreeSet<String>> = HashMap::new();
    let mut index_sections: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut exported_notes = 0usize;

    for item in &snapshot.data.items {
        if item.trashed {
            continue;
        }
        let category_raw = item
            .category_id
            .as_deref()
            .and_then(|id| category_names.get(id).copied())
            .unwrap_or("未分类");
        let category_folder = sanitize_segment(category_raw, "未分类");
        let (target_dir, rel_prefix, index_group) = if item.archived {
            (
                export_root.join("_归档").join(&category_folder),
                "../../",
                format!("归档 / {category_raw}"),
            )
        } else {
            (
                export_root.join(&category_folder),
                "../",
                category_raw.to_string(),
            )
        };
        fs::create_dir_all(&target_dir).map_err(|e| format!("无法创建分类目录：{e}"))?;

        let (title, _) = split_title_and_body(&item.text);
        let stem = sanitize_segment(title, "未命名纸笺");
        let seen = used_paths_per_dir.entry(target_dir.clone()).or_default();
        let mut final_stem = stem.clone();
        let mut seq = 2usize;
        while !seen.insert(final_stem.to_lowercase()) {
            final_stem = format!("{stem}-{seq}");
            seq += 1;
        }

        let content = build_markdown_document(item, category_raw, rel_prefix, &mut used_assets);
        let file_path = target_dir.join(format!("{final_stem}.md"));
        fs::write(&file_path, content.as_bytes()).map_err(|e| format!("写入 Markdown 失败：{e}"))?;

        let link_target = if item.archived {
            format!("_归档/{category_folder}/{final_stem}")
        } else {
            format!("{category_folder}/{final_stem}")
        };
        index_sections
            .entry(index_group)
            .or_default()
            .push(format!("- [[{link_target}|{title}]]"));
        exported_notes += 1;
    }

    // 复制正文引用到的本地图片附件
    let src_attachments = data_dir.join("attachments");
    let dst_attachments = export_root.join("attachments");
    let mut copied_attachments = 0usize;
    if !used_assets.is_empty() {
        fs::create_dir_all(&dst_attachments).map_err(|e| format!("无法创建附件目录：{e}"))?;
        for filename in &used_assets {
            let src = src_attachments.join(filename);
            if src.is_file() {
                fs::copy(&src, dst_attachments.join(filename))
                    .map_err(|e| format!("复制图片附件失败：{e}"))?;
                copied_attachments += 1;
            }
        }
    }

    // 生成总索引 INDEX.md（兼容 Obsidian 双链导航）
    let mut index_md = String::new();
    index_md.push_str("# 悬笺 EdgeNote 导出总览\n\n");
    index_md.push_str(&format!(
        "- 导出时间：{}\n- 纸笺总数：{exported_notes} 篇\n- 复制附件：{copied_attachments} 个\n\n",
        Local::now().format("%Y-%m-%d %H:%M:%S")
    ));
    for (section, links) in &index_sections {
        index_md.push_str(&format!("## {section}\n\n"));
        for line in links {
            index_md.push_str(line);
            index_md.push('\n');
        }
        index_md.push('\n');
    }
    fs::write(export_root.join("INDEX.md"), index_md.as_bytes())
        .map_err(|e| format!("写入索引文档失败：{e}"))?;

    Ok(MarkdownExportResult {
        directory: export_root.to_string_lossy().into_owned(),
        exported_notes,
        copied_attachments,
        categories: index_sections.len(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::repository::Repository;
    use crate::storage::{BodyFormat, ChecklistItem};

    #[test]
    fn exports_obsidian_compatible_markdown_folder_with_attachments_and_dedup() {
        let data_dir = tempfile::tempdir().unwrap();
        let export_parent = tempfile::tempdir().unwrap();
        let repo = Repository::new(data_dir.path().to_path_buf());
        let mut snap = repo.load_snapshot().unwrap();

        // 准备一张本地图片附件
        let att_dir = data_dir.path().join("attachments");
        fs::create_dir_all(&att_dir).unwrap();
        let sample_name = "0123456789abcdef0123456789abcdef.png";
        fs::write(att_dir.join(sample_name), b"\x89PNG\r\n\x1a\nfake").unwrap();

        let cat_id = snap.data.categories[0].id.clone();
        let cat_name = snap.data.categories[0].name.clone();
        snap.data.items.push(Item {
            id: "n-1".into(),
            kind: "task".into(),
            text: format!(
                "接口排查:A/B\n查看 [[周报汇总]]\n![截图](edgenote-asset://{sample_name})"
            ),
            text_styles: vec![],
            body_format: Some(BodyFormat::Markdown),
            done: false,
            archived: false,
            created_at: "2026-12-08T09:00:00+08:00".into(),
            updated_at: "2026-12-08T10:00:00+08:00".into(),
            category_id: Some(cat_id.clone()),
            schedule: None,
            completed_dates: vec![],
            revision: 1,
            pinned: true,
            overrides: BTreeMap::new(),
            series_from: None,
            occurrence_revisions: BTreeMap::new(),
            previous_schedules: vec![],
            tags: vec!["后端".into(), "高优".into()],
            checklist: vec![ChecklistItem {
                id: "c1".into(),
                text: "确认日志".into(),
                done: true,
            }],
            references: vec![],
            trashed: false,
            priority: true,
            priority_level: Some(PriorityLevel::Important),
        });
        // 同标题去重
        snap.data.items.push(Item {
            id: "n-2".into(),
            kind: "note".into(),
            text: "接口排查:A/B\n第二份同名笔记".into(),
            text_styles: vec![],
            body_format: Some(BodyFormat::Markdown),
            done: false,
            archived: false,
            created_at: "2026-12-08T09:05:00+08:00".into(),
            updated_at: "2026-12-08T10:05:00+08:00".into(),
            category_id: Some(cat_id),
            schedule: None,
            completed_dates: vec![],
            revision: 1,
            pinned: false,
            overrides: BTreeMap::new(),
            series_from: None,
            occurrence_revisions: BTreeMap::new(),
            previous_schedules: vec![],
            tags: vec![],
            checklist: vec![],
            references: vec![],
            trashed: false,
            priority: true,
            priority_level: Some(PriorityLevel::Urgent),
        });

        let result = export_snapshot_to_markdown(&snap, data_dir.path(), export_parent.path())
            .expect("导出 Markdown 文件夹失败");
        assert_eq!(result.exported_notes, 2);
        assert_eq!(result.copied_attachments, 1);

        let root = PathBuf::from(&result.directory);
        let first_file = root.join(&cat_name).join("接口排查_A_B.md");
        let second_file = root.join(&cat_name).join("接口排查_A_B-2.md");
        assert!(first_file.is_file());
        assert!(second_file.is_file());
        assert!(root.join("attachments").join(sample_name).is_file());
        assert!(root.join("INDEX.md").is_file());

        let md = fs::read_to_string(&first_file).unwrap();
        assert!(md.contains("title: \"接口排查:A/B\""));
        assert!(md.contains("priority: important"));
        assert!(md.contains("tags: [\"后端\", \"高优\"]"));
        assert!(md.contains("[[周报汇总]]"));
        assert!(md.contains(&format!("![截图](../attachments/{sample_name})")));
        assert!(md.contains("- [x] 确认日志"));

        let md2 = fs::read_to_string(&second_file).unwrap();
        assert!(md2.contains("priority: urgent"));
    }
}
