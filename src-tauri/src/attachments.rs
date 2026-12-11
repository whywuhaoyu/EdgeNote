use crate::Runtime;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use tauri::State;
use tempfile::NamedTempFile;

pub const ASSET_SCHEME: &str = "edgenote-asset://";
const MAX_IMAGE_BYTES: usize = 8 * 1024 * 1024;
const ATTACHMENTS_DIR: &str = "attachments";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ImageKind {
    Png,
    Jpeg,
    Webp,
    Gif,
}

impl ImageKind {
    fn ext(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Jpeg => "jpg",
            Self::Webp => "webp",
            Self::Gif => "gif",
        }
    }

    fn mime(self) -> &'static str {
        match self {
            Self::Png => "image/png",
            Self::Jpeg => "image/jpeg",
            Self::Webp => "image/webp",
            Self::Gif => "image/gif",
        }
    }

    fn from_magic(bytes: &[u8]) -> Option<Self> {
        if bytes.len() >= 8 && bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
            return Some(Self::Png);
        }
        if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
            return Some(Self::Jpeg);
        }
        if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
            return Some(Self::Webp);
        }
        if bytes.len() >= 6 && (&bytes[0..6] == b"GIF87a" || &bytes[0..6] == b"GIF89a") {
            return Some(Self::Gif);
        }
        None
    }

    fn from_ext(ext: &str) -> Option<Self> {
        match ext {
            "png" => Some(Self::Png),
            "jpg" | "jpeg" => Some(Self::Jpeg),
            "webp" => Some(Self::Webp),
            "gif" => Some(Self::Gif),
            _ => None,
        }
    }
}

/// 严格校验附件文件名：仅允许 16~64 位小写十六进制哈希 + 允许的图片扩展名，彻底杜绝路径穿越。
pub fn parse_asset_filename(asset_or_name: &str) -> Result<(String, &'static str), String> {
    let raw = asset_or_name.trim();
    let name = raw.strip_prefix(ASSET_SCHEME).unwrap_or(raw);
    if name.contains('/') || name.contains('\\') || name.contains("..") || name.contains('\0') {
        return Err("无效的图片附件名称。".into());
    }
    let Some((stem, ext)) = name.split_once('.') else {
        return Err("无效的图片附件格式。".into());
    };
    if !(16..=64).contains(&stem.len())
        || !stem.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    {
        return Err("无效的图片附件标识。".into());
    }
    let kind = ImageKind::from_ext(ext).ok_or_else(|| "不支持的图片格式。".to_string())?;
    Ok((format!("{stem}.{ext}"), kind.mime()))
}

fn attachments_root(data_dir: &Path) -> PathBuf {
    data_dir.join(ATTACHMENTS_DIR)
}

pub fn store_image_bytes(data_dir: &Path, bytes: &[u8]) -> Result<String, String> {
    if bytes.is_empty() {
        return Err("图片内容为空。".into());
    }
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err("单张图片不能超过 8 MB。".into());
    }
    let kind = ImageKind::from_magic(bytes)
        .ok_or_else(|| "仅支持 PNG、JPEG、WebP 或 GIF 图片。".to_string())?;
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(24);
    for byte in &digest[..12] {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{byte:02x}");
    }
    let filename = format!("{hex}.{}", kind.ext());
    let dir = attachments_root(data_dir);
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建图片附件目录：{e}"))?;
    let target = dir.join(&filename);
    if !target.exists() {
        let mut temp =
            NamedTempFile::new_in(&dir).map_err(|e| format!("无法创建临时图片文件：{e}"))?;
        temp.write_all(bytes)
            .and_then(|_| temp.as_file().sync_all())
            .map_err(|e| format!("无法写入图片附件：{e}"))?;
        match temp.persist_noclobber(&target) {
            Ok(_) => {}
            Err(err) if err.error.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(err) => return Err(format!("无法保存图片附件：{}", err.error)),
        }
    }
    Ok(format!("{ASSET_SCHEME}{filename}"))
}

pub fn load_image_data_url(data_dir: &Path, asset: &str) -> Result<String, String> {
    let (filename, mime) = parse_asset_filename(asset)?;
    let path = attachments_root(data_dir).join(filename);
    let bytes = fs::read(&path).map_err(|_| "未找到对应的本地图片附件。".to_string())?;
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err("图片附件体积超出限制。".into());
    }
    Ok(format!("data:{mime};base64,{}", BASE64.encode(&bytes)))
}

pub fn extract_asset_filenames_from_text(text: &str, out: &mut BTreeSet<String>) {
    let mut rest = text;
    while let Some(pos) = rest.find(ASSET_SCHEME) {
        let after = &rest[pos + ASSET_SCHEME.len()..];
        let end = after
            .find(|c: char| !c.is_ascii_alphanumeric() && c != '.')
            .unwrap_or(after.len());
        let candidate = &after[..end];
        if let Ok((filename, _)) = parse_asset_filename(&candidate.to_ascii_lowercase()) {
            out.insert(filename);
        }
        rest = &after[end..];
    }
}

pub fn collect_referenced_assets(snapshot: &crate::repository::Snapshot) -> BTreeSet<String> {
    let mut referenced = BTreeSet::new();
    for item in &snapshot.data.items {
        extract_asset_filenames_from_text(&item.text, &mut referenced);
        for row in &item.checklist {
            extract_asset_filenames_from_text(&row.text, &mut referenced);
        }
    }
    extract_asset_filenames_from_text(&snapshot.data.draft.text, &mut referenced);
    for draft in snapshot.data.drafts.values() {
        extract_asset_filenames_from_text(&draft.text, &mut referenced);
    }
    for template in &snapshot.data.templates {
        extract_asset_filenames_from_text(&template.fields.text, &mut referenced);
    }
    snapshot.for_each_history_text(|text| {
        extract_asset_filenames_from_text(text, &mut referenced);
    });
    referenced
}

pub fn load_attachment_bytes(data_dir: &Path, filename: &str) -> Result<Option<Vec<u8>>, String> {
    let (clean, _) = parse_asset_filename(filename)?;
    let path = attachments_root(data_dir).join(clean);
    if !path.is_file() {
        return Ok(None);
    }
    let bytes = fs::read(&path).map_err(|e| format!("读取图片附件失败：{e}"))?;
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err("图片附件体积超出限制。".into());
    }
    Ok(Some(bytes))
}

pub fn write_attachment_bytes(data_dir: &Path, filename: &str, bytes: &[u8]) -> Result<(), String> {
    let (clean, _) = parse_asset_filename(filename)?;
    if bytes.is_empty() || bytes.len() > MAX_IMAGE_BYTES {
        return Err("备份中的图片附件体积无效。".into());
    }
    if ImageKind::from_magic(bytes).is_none() {
        return Err("备份中的图片附件格式无效。".into());
    }
    let dir = attachments_root(data_dir);
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建图片附件目录：{e}"))?;
    let target = dir.join(&clean);
    if target.exists() {
        return Ok(());
    }
    let mut temp = NamedTempFile::new_in(&dir).map_err(|e| format!("无法创建临时图片文件：{e}"))?;
    temp.write_all(bytes)
        .and_then(|_| temp.as_file().sync_all())
        .map_err(|e| format!("无法写入图片附件：{e}"))?;
    match temp.persist_noclobber(&target) {
        Ok(_) => Ok(()),
        Err(err) if err.error.kind() == std::io::ErrorKind::AlreadyExists => Ok(()),
        Err(err) => Err(format!("无法恢复图片附件：{}", err.error)),
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentCleanupResult {
    pub removed_count: usize,
    pub reclaimed_bytes: u64,
    pub kept_count: usize,
}

pub fn cleanup_unused_attachments(
    data_dir: &Path,
    referenced: &BTreeSet<String>,
) -> Result<AttachmentCleanupResult, String> {
    let dir = attachments_root(data_dir);
    if !dir.is_dir() {
        return Ok(AttachmentCleanupResult {
            removed_count: 0,
            reclaimed_bytes: 0,
            kept_count: 0,
        });
    }
    let mut removed_count = 0usize;
    let mut reclaimed_bytes = 0u64;
    let mut kept_count = 0usize;
    let entries = fs::read_dir(&dir).map_err(|e| format!("无法读取图片附件目录：{e}"))?;
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|v| v.to_str()) else {
            continue;
        };
        let Ok((clean, _)) = parse_asset_filename(name) else {
            continue;
        };
        if referenced.contains(&clean) {
            kept_count += 1;
            continue;
        }
        let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
        if fs::remove_file(&path).is_ok() {
            removed_count += 1;
            reclaimed_bytes = reclaimed_bytes.saturating_add(size);
        }
    }
    Ok(AttachmentCleanupResult {
        removed_count,
        reclaimed_bytes,
        kept_count,
    })
}

#[tauri::command]
pub fn cleanup_orphan_attachments(
    runtime: State<'_, Runtime>,
) -> Result<AttachmentCleanupResult, String> {
    runtime.sales_license.require_write()?;
    let snapshot = runtime.store.load_snapshot()?;
    let dir = runtime.store.active_directory()?;
    let referenced = collect_referenced_assets(&snapshot);
    cleanup_unused_attachments(&dir, &referenced)
}

#[tauri::command]
pub fn save_markdown_image(
    data_base64: String,
    runtime: State<'_, Runtime>,
) -> Result<String, String> {
    runtime.sales_license.require_write()?;
    let payload = data_base64
        .trim()
        .split_once(",")
        .map(|(_, body)| body)
        .unwrap_or(data_base64.trim());
    if payload.len() > (MAX_IMAGE_BYTES * 4 / 3 + 16) {
        return Err("单张图片不能超过 8 MB。".into());
    }
    let bytes = BASE64
        .decode(payload)
        .map_err(|_| "图片数据解码失败。".to_string())?;
    let dir = runtime.store.active_directory()?;
    store_image_bytes(&dir, &bytes)
}

#[tauri::command]
pub fn read_markdown_image(
    asset: String,
    runtime: State<'_, Runtime>,
) -> Result<String, String> {
    let dir = runtime.store.active_directory()?;
    load_image_data_url(&dir, &asset)
}

#[cfg(test)]
mod tests {
    use super::*;

    const TINY_PNG: &[u8] = &[
        0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, b'I', b'H', b'D',
        b'R', 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90,
        0x77, 0x53, 0xDE,
    ];

    #[test]
    fn stores_deduplicates_and_reads_valid_png_attachment() {
        let dir = tempfile::tempdir().unwrap();
        let url1 = store_image_bytes(dir.path(), TINY_PNG).unwrap();
        let url2 = store_image_bytes(dir.path(), TINY_PNG).unwrap();
        assert_eq!(url1, url2);
        assert!(url1.starts_with(ASSET_SCHEME));
        assert!(url1.ends_with(".png"));

        let data_url = load_image_data_url(dir.path(), &url1).unwrap();
        assert!(data_url.starts_with("data:image/png;base64,"));
        let decoded = BASE64
            .decode(data_url.strip_prefix("data:image/png;base64,").unwrap())
            .unwrap();
        assert_eq!(decoded, TINY_PNG);
    }

    #[test]
    fn rejects_invalid_magic_and_path_traversal() {
        let dir = tempfile::tempdir().unwrap();
        assert!(store_image_bytes(dir.path(), b"not-an-image").is_err());
        assert!(parse_asset_filename("edgenote-asset://../secret.png").is_err());
        assert!(parse_asset_filename("edgenote-asset://abc.svg").is_err());
        assert!(parse_asset_filename("edgenote-asset://0123456789abcdef.png").is_ok());
    }

    #[test]
    fn cleanup_removes_only_unreferenced_images() {
        let dir = tempfile::tempdir().unwrap();
        let kept_url = store_image_bytes(dir.path(), TINY_PNG).unwrap();
        let kept_name = kept_url.strip_prefix(ASSET_SCHEME).unwrap().to_string();
        let mut alt_png = TINY_PNG.to_vec();
        alt_png.push(0x00);
        let orphan_url = store_image_bytes(dir.path(), &alt_png).unwrap();
        let orphan_name = orphan_url.strip_prefix(ASSET_SCHEME).unwrap().to_string();

        let mut referenced = BTreeSet::new();
        extract_asset_filenames_from_text(&format!("正文配图 ![图]({kept_url})"), &mut referenced);
        assert!(referenced.contains(&kept_name));
        assert!(!referenced.contains(&orphan_name));

        let result = cleanup_unused_attachments(dir.path(), &referenced).unwrap();
        assert_eq!(result.removed_count, 1);
        assert_eq!(result.kept_count, 1);
        assert!(result.reclaimed_bytes > 0);
        assert!(load_attachment_bytes(dir.path(), &kept_name).unwrap().is_some());
        assert!(load_attachment_bytes(dir.path(), &orphan_name).unwrap().is_none());
    }
}
