use crate::repository::Snapshot;
use crate::storage::Item;
use chrono::DateTime;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const INDEX_FILE: &str = "edgenote-index.db";
const INDEX_SCHEMA_VERSION: &str = "3";

/// 清洗 Markdown 中的图片附件协议 `![alt](edgenote-asset://...)` 与常见标记，
/// 避免搜 `edgenote` / `asset` / `png` 误命中图片，也让搜索摘要干净可读。
fn sanitize_markdown_for_index(raw: &str) -> String {
    if !raw.contains("![") && !raw.contains("](") {
        return raw.to_string();
    }
    let mut out = String::with_capacity(raw.len());
    let bytes = raw.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'!' && i + 1 < bytes.len() && bytes[i + 1] == b'[' {
            if let Some(close_bracket) = raw[i + 2..].find(']') {
                let alt_end = i + 2 + close_bracket;
                if alt_end + 1 < bytes.len() && bytes[alt_end + 1] == b'(' {
                    if let Some(close_paren) = raw[alt_end + 2..].find(')') {
                        let url_start = alt_end + 2;
                        let url_end = url_start + close_paren;
                        let url = &raw[url_start..url_end];
                        let alt = raw[i + 2..alt_end].trim();
                        if url.starts_with("edgenote-asset://") || url.starts_with("data:image/") {
                            if !alt.is_empty() && !alt.starts_with("Snipaste_") {
                                out.push_str("[图片：");
                                out.push_str(alt);
                                out.push(']');
                            } else {
                                out.push_str("[图片]");
                            }
                            i = url_end + 1;
                            continue;
                        }
                    }
                }
            }
        }
        let ch = raw[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FtsSearchHit {
    pub id: String,
    pub title: String,
    pub snippet: String,
    pub category: String,
    pub kind: String,
    pub archived: bool,
    pub updated_at: i64,
    pub score: f64,
}

struct IndexHandle {
    directory: PathBuf,
    conn: Connection,
}

#[derive(Default)]
pub struct SearchIndex {
    inner: Mutex<Option<IndexHandle>>,
}

fn is_cjk(ch: char) -> bool {
    matches!(
        ch as u32,
        0x3400..=0x4DBF
            | 0x4E00..=0x9FFF
            | 0xF900..=0xFAFF
            | 0x20000..=0x2A6DF
            | 0x3040..=0x30FF
            | 0xAC00..=0xD7AF
    )
}

/// 生成供 SQLite FTS5 `unicode61` 使用的中英混合索引词流：
/// - 英文/数字连续串保留完整小写词元
/// - 连续中文片段同时输出单字与相邻二元组（bigram），实现 1 字 / 2 字 / 多字子串零词典全召回
pub fn tokenize_for_index(text: &str) -> String {
    let mut tokens: Vec<String> = Vec::new();
    let mut ascii_buf = String::new();
    let mut cjk_run: Vec<char> = Vec::new();

    let flush_ascii = |buf: &mut String, out: &mut Vec<String>| {
        if !buf.is_empty() {
            out.push(std::mem::take(buf));
        }
    };
    let flush_cjk = |run: &mut Vec<char>, out: &mut Vec<String>| {
        if run.is_empty() {
            return;
        }
        for &ch in run.iter() {
            out.push(ch.to_string());
        }
        for pair in run.windows(2) {
            let mut bi = String::with_capacity(8);
            bi.push(pair[0]);
            bi.push(pair[1]);
            out.push(bi);
        }
        run.clear();
    };

    for ch in text.chars() {
        if ch.is_ascii_alphanumeric() {
            flush_cjk(&mut cjk_run, &mut tokens);
            ascii_buf.push(ch.to_ascii_lowercase());
        } else if is_cjk(ch) {
            flush_ascii(&mut ascii_buf, &mut tokens);
            cjk_run.push(ch);
        } else {
            flush_ascii(&mut ascii_buf, &mut tokens);
            flush_cjk(&mut cjk_run, &mut tokens);
        }
    }
    flush_ascii(&mut ascii_buf, &mut tokens);
    flush_cjk(&mut cjk_run, &mut tokens);

    tokens.join(" ")
}

/// 将用户查询转换为安全、防注入的 FTS5 MATCH 表达式。
pub fn build_fts_query(raw_query: &str) -> Option<String> {
    let trimmed = raw_query.trim();
    if trimmed.is_empty() {
        return None;
    }

    let mut clauses: Vec<String> = Vec::new();
    let mut ascii_buf = String::new();
    let mut cjk_run: Vec<char> = Vec::new();

    let flush_ascii = |buf: &mut String, out: &mut Vec<String>| {
        if !buf.is_empty() {
            let word = std::mem::take(buf);
            // 前缀匹配支持英文/数字半词输入
            out.push(format!("\"{word}\"*"));
        }
    };
    let flush_cjk = |run: &mut Vec<char>, out: &mut Vec<String>| {
        if run.is_empty() {
            return;
        }
        if run.len() == 1 {
            out.push(format!("\"{}\"", run[0]));
        } else {
            for pair in run.windows(2) {
                let mut bi = String::with_capacity(8);
                bi.push(pair[0]);
                bi.push(pair[1]);
                out.push(format!("\"{bi}\""));
            }
        }
        run.clear();
    };

    for ch in trimmed.chars() {
        if ch.is_ascii_alphanumeric() {
            flush_cjk(&mut cjk_run, &mut clauses);
            ascii_buf.push(ch.to_ascii_lowercase());
        } else if is_cjk(ch) {
            flush_ascii(&mut ascii_buf, &mut clauses);
            cjk_run.push(ch);
        } else {
            flush_ascii(&mut ascii_buf, &mut clauses);
            flush_cjk(&mut cjk_run, &mut clauses);
        }
    }
    flush_ascii(&mut ascii_buf, &mut clauses);
    flush_cjk(&mut cjk_run, &mut clauses);

    if clauses.is_empty() {
        None
    } else {
        Some(clauses.join(" AND "))
    }
}

fn split_title_and_body(text: &str) -> (String, String) {
    if let Some(pos) = text.find('\n') {
        let title = text[..pos].trim_end_matches('\r').trim();
        let body = text[pos + 1..].trim();
        (
            if title.is_empty() { "未命名纸笺".into() } else { title.into() },
            body.into(),
        )
    } else {
        let title = text.trim();
        (
            if title.is_empty() { "未命名纸笺".into() } else { title.into() },
            String::new(),
        )
    }
}

fn parse_updated_ms(updated_at: &str) -> i64 {
    DateTime::parse_from_rfc3339(updated_at)
        .map(|dt| dt.timestamp_millis())
        .unwrap_or(0)
}

fn extract_snippet(body: &str, query: &str) -> String {
    if body.is_empty() {
        return String::new();
    }
    let needle = query.trim().to_lowercase();
    for line in body.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if !needle.is_empty() && trimmed.to_lowercase().contains(&needle) {
            return trimmed.chars().take(96).collect();
        }
    }
    body.lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(|line| line.chars().take(96).collect())
        .unwrap_or_default()
}

fn compose_searchable_body(body: &str, item: &Item) -> String {
    if item.checklist.is_empty() && item.references.is_empty() {
        return body.to_string();
    }
    let mut parts: Vec<String> = Vec::new();
    if !body.is_empty() {
        parts.push(body.to_string());
    }
    for row in &item.checklist {
        let t = row.text.trim();
        if !t.is_empty() {
            parts.push(t.to_string());
        }
    }
    for reference in &item.references {
        let target = reference.target().trim();
        if !target.is_empty() {
            parts.push(target.to_string());
        }
    }
    parts.join("\n")
}

fn init_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA temp_store = MEMORY;
        PRAGMA busy_timeout = 3000;

        CREATE TABLE IF NOT EXISTS meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS entries (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            body TEXT NOT NULL,
            category TEXT NOT NULL,
            tags TEXT NOT NULL,
            kind TEXT NOT NULL,
            archived INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            item_rev INTEGER NOT NULL DEFAULT 0
        );

        CREATE VIRTUAL TABLE IF NOT EXISTS entries_fts USING fts5(
            entry_id UNINDEXED,
            title_tokens,
            body_tokens,
            tags_tokens,
            category_tokens,
            tokenize='unicode61 remove_diacritics 2'
        );
        ",
    )
    .map_err(|e| format!("初始化 SQLite FTS5 索引失败：{e}"))?;

    // 旧版 v1 索引表缺少 item_rev 列时自动补列，配合 schema=2 触发一次重建即可平滑升级。
    let has_item_rev: bool = conn
        .prepare("PRAGMA table_info(entries)")
        .and_then(|mut stmt| {
            let mut rows = stmt.query([])?;
            while let Some(row) = rows.next()? {
                let name: String = row.get(1)?;
                if name == "item_rev" {
                    return Ok(true);
                }
            }
            Ok(false)
        })
        .unwrap_or(false);
    if !has_item_rev {
        conn.execute(
            "ALTER TABLE entries ADD COLUMN item_rev INTEGER NOT NULL DEFAULT 0",
            [],
        )
        .map_err(|e| format!("升级索引表结构失败：{e}"))?;
    }
    Ok(())
}

fn open_connection(directory: &Path) -> Result<Connection, String> {
    fs::create_dir_all(directory).map_err(|e| format!("无法创建索引目录：{e}"))?;
    let db_path = directory.join(INDEX_FILE);
    let conn = Connection::open(&db_path).or_else(|_| {
        // 损坏自愈：索引属于可重建派生缓存，损坏时自动删旧重建，绝不影响主库 JSON。
        let _ = fs::remove_file(&db_path);
        let _ = fs::remove_file(directory.join(format!("{INDEX_FILE}-wal")));
        let _ = fs::remove_file(directory.join(format!("{INDEX_FILE}-shm")));
        Connection::open(&db_path)
    }).map_err(|e| format!("无法打开 SQLite 索引库：{e}"))?;

    if let Err(err) = init_schema(&conn) {
        drop(conn);
        let _ = fs::remove_file(&db_path);
        let _ = fs::remove_file(directory.join(format!("{INDEX_FILE}-wal")));
        let _ = fs::remove_file(directory.join(format!("{INDEX_FILE}-shm")));
        let rebuilt = Connection::open(&db_path)
            .map_err(|e| format!("重建 SQLite 索引失败：{err}; {e}"))?;
        init_schema(&rebuilt)?;
        return Ok(rebuilt);
    }
    Ok(conn)
}

fn get_meta(conn: &Connection, key: &str) -> Result<Option<String>, String> {
    conn.query_row("SELECT value FROM meta WHERE key = ?1", params![key], |row| row.get(0))
        .optional()
        .map_err(|e| format!("读取索引元数据失败：{e}"))
}

fn set_meta(tx: &Connection, key: &str, value: &str) -> Result<(), String> {
    tx.execute(
        "INSERT INTO meta (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )
    .map_err(|e| format!("更新索引元数据失败：{e}"))?;
    Ok(())
}

fn upsert_item_in_tx(tx: &Connection, item: &Item, category: &str) -> Result<(), String> {
    tx.execute("DELETE FROM entries WHERE id = ?1", params![item.id])
        .map_err(|e| format!("清理旧索引条目失败：{e}"))?;
    tx.execute("DELETE FROM entries_fts WHERE entry_id = ?1", params![item.id])
        .map_err(|e| format!("清理旧全文索引失败：{e}"))?;
    if item.trashed {
        return Ok(());
    }

    let (title, raw_body) = split_title_and_body(&item.text);
    let clean_body = sanitize_markdown_for_index(&raw_body);
    let body = compose_searchable_body(&clean_body, item);
    let tags_joined = item.tags.join(" ");
    let updated_ms = parse_updated_ms(&item.updated_at);
    let archived = if item.archived { 1i64 } else { 0i64 };
    let item_rev = item.revision as i64;

    tx.execute(
        "INSERT INTO entries (id, title, body, category, tags, kind, archived, updated_at, item_rev)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![item.id, title, body, category, tags_joined, item.kind, archived, updated_ms, item_rev],
    )
    .map_err(|e| format!("写入索引表失败：{e}"))?;

    tx.execute(
        "INSERT INTO entries_fts (entry_id, title_tokens, body_tokens, tags_tokens, category_tokens)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![
            item.id,
            tokenize_for_index(&title),
            tokenize_for_index(&body),
            tokenize_for_index(&tags_joined),
            tokenize_for_index(category)
        ],
    )
    .map_err(|e| format!("写入 FTS5 索引失败：{e}"))?;
    Ok(())
}

fn rebuild_all(conn: &mut Connection, snapshot: &Snapshot) -> Result<(), String> {
    let category_names: HashMap<&str, &str> = snapshot
        .data
        .categories
        .iter()
        .map(|cat| (cat.id.as_str(), cat.name.as_str()))
        .collect();

    let tx = conn
        .transaction()
        .map_err(|e| format!("开启索引重建事务失败：{e}"))?;
    tx.execute_batch("DELETE FROM entries; DELETE FROM entries_fts;")
        .map_err(|e| format!("清空旧索引失败：{e}"))?;

    {
        let mut insert_entry = tx
            .prepare_cached(
                "INSERT INTO entries (id, title, body, category, tags, kind, archived, updated_at, item_rev)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            )
            .map_err(|e| format!("准备 entries 写入语句失败：{e}"))?;
        let mut insert_fts = tx
            .prepare_cached(
                "INSERT INTO entries_fts (entry_id, title_tokens, body_tokens, tags_tokens, category_tokens)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
            )
            .map_err(|e| format!("准备 FTS5 写入语句失败：{e}"))?;

        for item in &snapshot.data.items {
            if item.trashed {
                continue;
            }
            let category = item
                .category_id
                .as_deref()
                .and_then(|id| category_names.get(id).copied())
                .unwrap_or("未分类");
            let (title, raw_body) = split_title_and_body(&item.text);
            let body = compose_searchable_body(&raw_body, item);
            let tags_joined = item.tags.join(" ");
            let updated_ms = parse_updated_ms(&item.updated_at);
            let archived = if item.archived { 1i64 } else { 0i64 };
            let item_rev = item.revision as i64;

            insert_entry
                .execute(params![
                    item.id,
                    title,
                    body,
                    category,
                    tags_joined,
                    item.kind,
                    archived,
                    updated_ms,
                    item_rev
                ])
                .map_err(|e| format!("批量写入索引失败：{e}"))?;
            insert_fts
                .execute(params![
                    item.id,
                    tokenize_for_index(&title),
                    tokenize_for_index(&body),
                    tokenize_for_index(&tags_joined),
                    tokenize_for_index(category)
                ])
                .map_err(|e| format!("批量写入 FTS5 失败：{e}"))?;
        }
    }

    set_meta(&tx, "schema", INDEX_SCHEMA_VERSION)?;
    set_meta(&tx, "generation", &snapshot.generation.to_string())?;
    set_meta(&tx, "revision", &snapshot.revision.to_string())?;
    tx.commit().map_err(|e| format!("提交索引重建事务失败：{e}"))
}

fn sync_diff(conn: &mut Connection, snapshot: &Snapshot) -> Result<(), String> {
    let category_names: HashMap<&str, &str> = snapshot
        .data
        .categories
        .iter()
        .map(|cat| (cat.id.as_str(), cat.name.as_str()))
        .collect();

    let mut existing: HashMap<String, (i64, String, i64)> = HashMap::new();
    {
        let mut stmt = conn
            .prepare_cached("SELECT id, item_rev, category, archived FROM entries")
            .map_err(|e| format!("读取现有索引条目状态失败：{e}"))?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    (row.get::<_, i64>(1)?, row.get::<_, String>(2)?, row.get::<_, i64>(3)?),
                ))
            })
            .map_err(|e| format!("扫描现有索引条目失败：{e}"))?;
        for row in rows {
            let (id, state) = row.map_err(|e| format!("解析索引条目状态失败：{e}"))?;
            existing.insert(id, state);
        }
    }

    let mut to_upsert: Vec<(&Item, &str)> = Vec::new();
    for item in &snapshot.data.items {
        if item.trashed {
            continue;
        }
        let category = item
            .category_id
            .as_deref()
            .and_then(|id| category_names.get(id).copied())
            .unwrap_or("未分类");
        let archived = if item.archived { 1i64 } else { 0i64 };
        let rev = item.revision as i64;
        let unchanged = existing
            .remove(&item.id)
            .is_some_and(|(old_rev, old_cat, old_arch)| {
                old_rev == rev && old_cat == category && old_arch == archived
            });
        if !unchanged {
            to_upsert.push((item, category));
        }
    }
    let to_delete: Vec<String> = existing.into_keys().collect();

    let tx = conn
        .transaction()
        .map_err(|e| format!("开启差分索引同步事务失败：{e}"))?;
    for id in &to_delete {
        tx.execute("DELETE FROM entries WHERE id = ?1", params![id])
            .map_err(|e| format!("删除过期索引条目失败：{e}"))?;
        tx.execute("DELETE FROM entries_fts WHERE entry_id = ?1", params![id])
            .map_err(|e| format!("删除过期全文索引失败：{e}"))?;
    }
    for (item, category) in to_upsert {
        upsert_item_in_tx(&tx, item, category)?;
    }
    set_meta(&tx, "revision", &snapshot.revision.to_string())?;
    tx.commit().map_err(|e| format!("提交差分索引同步事务失败：{e}"))
}

fn ensure_synced(conn: &mut Connection, snapshot: &Snapshot) -> Result<(), String> {
    let schema = get_meta(conn, "schema")?;
    let gen = get_meta(conn, "generation")?;
    let rev = get_meta(conn, "revision")?;
    if schema.as_deref() == Some(INDEX_SCHEMA_VERSION)
        && gen.as_deref() == Some(&snapshot.generation.to_string())
    {
        if rev.as_deref() == Some(&snapshot.revision.to_string()) {
            return Ok(());
        }
        return sync_diff(conn, snapshot);
    }
    rebuild_all(conn, snapshot)
}

impl SearchIndex {
    /// 主动释放当前 SQLite 连接与 WAL 句柄，供切换资料库、恢复备份与退出前调用，避免 Windows 目录占用。
    pub fn close(&self) {
        if let Ok(mut guard) = self.inner.lock() {
            guard.take();
        }
    }

    fn with_conn<T>(
        &self,
        directory: &Path,
        f: impl FnOnce(&mut Connection) -> Result<T, String>,
    ) -> Result<T, String> {
        let mut guard = self.inner.lock().map_err(|_| "检索索引锁暂不可用")?;
        let needs_open = guard
            .as_ref()
            .is_none_or(|handle| handle.directory != directory);
        if needs_open {
            let conn = open_connection(directory)?;
            *guard = Some(IndexHandle {
                directory: directory.to_path_buf(),
                conn,
            });
        }
        let handle = guard.as_mut().expect("index handle initialized");
        f(&mut handle.conn)
    }

    /// 单条 O(1) WAL 增量同步（仅在库版本连续时跳过全量重建）
    pub fn upsert_single_entry(&self, directory: &Path, snapshot: &Snapshot, entry_id: &str) -> Result<(), String> {
        self.with_conn(directory, |conn| {
            let schema = get_meta(conn, "schema")?;
            let gen = get_meta(conn, "generation")?;
            let rev = get_meta(conn, "revision")?;
            let prev_rev = snapshot.revision.saturating_sub(1).to_string();
            let contiguous = schema.as_deref() == Some(INDEX_SCHEMA_VERSION)
                && gen.as_deref() == Some(&snapshot.generation.to_string())
                && (rev.as_deref() == Some(&prev_rev) || rev.as_deref() == Some(&snapshot.revision.to_string()));
            if !contiguous {
                return rebuild_all(conn, snapshot);
            }
            let tx = conn
                .transaction()
                .map_err(|e| format!("开启单条增量索引事务失败：{e}"))?;
            if let Some(item) = snapshot.data.items.iter().find(|it| it.id == entry_id) {
                let category = item
                    .category_id
                    .as_deref()
                    .and_then(|cid| snapshot.data.categories.iter().find(|c| c.id == cid).map(|c| c.name.as_str()))
                    .unwrap_or("未分类");
                upsert_item_in_tx(&tx, item, category)?;
            } else {
                tx.execute("DELETE FROM entries WHERE id = ?1", params![entry_id])
                    .map_err(|e| format!("移除索引失败：{e}"))?;
                tx.execute("DELETE FROM entries_fts WHERE entry_id = ?1", params![entry_id])
                    .map_err(|e| format!("移除 FTS5 索引失败：{e}"))?;
            }
            set_meta(&tx, "revision", &snapshot.revision.to_string())?;
            tx.commit().map_err(|e| format!("提交单条索引事务失败：{e}"))
        })
    }

    pub fn sync_snapshot(&self, directory: &Path, snapshot: &Snapshot) -> Result<(), String> {
        self.with_conn(directory, |conn| ensure_synced(conn, snapshot))
    }

    pub fn search(
        &self,
        directory: &Path,
        snapshot: &Snapshot,
        raw_query: &str,
        include_archived: bool,
        limit: usize,
    ) -> Result<Vec<FtsSearchHit>, String> {
        let Some(fts_query) = build_fts_query(raw_query) else {
            return Ok(Vec::new());
        };
        let clamped_limit = limit.clamp(1, 100) as i64;
        self.with_conn(directory, |conn| {
            ensure_synced(conn, snapshot)?;
            let sql = if include_archived {
                "SELECT e.id, e.title, e.body, e.category, e.kind, e.archived, e.updated_at,
                        bm25(entries_fts, 0.0, 10.0, 2.0, 5.0, 3.0) AS rank
                 FROM entries_fts
                 JOIN entries e ON e.id = entries_fts.entry_id
                 WHERE entries_fts MATCH ?1
                 ORDER BY rank ASC, e.updated_at DESC
                 LIMIT ?2"
            } else {
                "SELECT e.id, e.title, e.body, e.category, e.kind, e.archived, e.updated_at,
                        bm25(entries_fts, 0.0, 10.0, 2.0, 5.0, 3.0) AS rank
                 FROM entries_fts
                 JOIN entries e ON e.id = entries_fts.entry_id
                 WHERE entries_fts MATCH ?1 AND e.archived = 0
                 ORDER BY rank ASC, e.updated_at DESC
                 LIMIT ?2"
            };
            let mut stmt = conn
                .prepare_cached(sql)
                .map_err(|e| format!("准备 FTS5 检索语句失败：{e}"))?;
            let rows = stmt
                .query_map(params![fts_query, clamped_limit], |row| {
                    let body: String = row.get(2)?;
                    Ok(FtsSearchHit {
                        id: row.get(0)?,
                        title: row.get(1)?,
                        snippet: extract_snippet(&body, raw_query),
                        category: row.get(3)?,
                        kind: row.get(4)?,
                        archived: row.get::<_, i64>(5)? != 0,
                        updated_at: row.get(6)?,
                        score: row.get(7)?,
                    })
                })
                .map_err(|e| format!("执行 FTS5 检索失败：{e}"))?;

            let mut hits = Vec::new();
            for row in rows {
                hits.push(row.map_err(|e| format!("读取检索行失败：{e}"))?);
            }
            Ok(hits)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::repository::Repository;
    use crate::storage::{BodyFormat, PriorityLevel};
    use std::collections::BTreeMap;
    use std::time::Instant;

    fn make_item(id: &str, text: &str, category_id: &str, tags: Vec<&str>, archived: bool) -> Item {
        Item {
            id: id.into(),
            kind: "note".into(),
            text: text.into(),
            text_styles: vec![],
            body_format: Some(BodyFormat::Markdown),
            done: false,
            archived,
            created_at: "2026-12-08T09:00:00+08:00".into(),
            updated_at: "2026-12-08T10:00:00+08:00".into(),
            category_id: Some(category_id.into()),
            schedule: None,
            completed_dates: vec![],
            revision: 1,
            pinned: false,
            overrides: BTreeMap::new(),
            series_from: None,
            occurrence_revisions: BTreeMap::new(),
            previous_schedules: vec![],
            tags: tags.into_iter().map(String::from).collect(),
            checklist: vec![],
            references: vec![],
            trashed: false,
            priority: false,
            priority_level: Some(PriorityLevel::Normal),
        }
    }

    #[test]
    fn fts5_matches_single_double_and_multi_char_chinese_and_mixed_english() {
        let dir = tempfile::tempdir().unwrap();
        let repo = Repository::new(dir.path().to_path_buf());
        let mut snap = repo.load_snapshot().unwrap();
        let cat_id = snap.data.categories[0].id.clone();

        snap.data.items.push(make_item(
            "id-1",
            "五局附件上传接口问题排查\n排查 SpringBoot 文件流与超时配置",
            &cat_id,
            vec!["后端", "排障"],
            false,
        ));
        snap.data.items.push(make_item(
            "id-2",
            "历史归档会议纪要\n关于短信通道切换的旧方案",
            &cat_id,
            vec!["归档"],
            true,
        ));
        snap.revision += 1;

        let index = SearchIndex::default();
        // 2 字子串命中
        let hits = index.search(dir.path(), &snap, "接口", false, 20).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].id, "id-1");

        // 4 字连续子串 + 英文混合命中
        let hits2 = index
            .search(dir.path(), &snap, "附件上传 springboot", false, 20)
            .unwrap();
        assert_eq!(hits2.len(), 1);
        assert_eq!(hits2[0].id, "id-1");

        // 单字命中
        let hits3 = index.search(dir.path(), &snap, "局", false, 20).unwrap();
        assert_eq!(hits3.len(), 1);

        // 归档过滤控制
        assert!(index.search(dir.path(), &snap, "短信通道", false, 20).unwrap().is_empty());
        let archived_hits = index.search(dir.path(), &snap, "短信通道", true, 20).unwrap();
        assert_eq!(archived_hits.len(), 1);
        assert_eq!(archived_hits[0].id, "id-2");

        // 标题命中排序应高于正文命中（验证 bm25 列权重对齐）
        snap.data.items.push(make_item(
            "id-3",
            "周报汇总\n附注：关注五局附件上传接口进度",
            &cat_id,
            vec![],
            false,
        ));
        snap.revision += 1;
        let ranked = index.search(dir.path(), &snap, "附件上传", false, 20).unwrap();
        assert_eq!(ranked.len(), 2);
        assert_eq!(ranked[0].id, "id-1");
    }

    #[test]
    fn benchmark_5000_entries_fts5_search_and_single_row_wal_upsert() {
        let dir = tempfile::tempdir().unwrap();
        let repo = Repository::new(dir.path().to_path_buf());
        let mut snap = repo.load_snapshot().unwrap();
        let cat_id = snap.data.categories[0].id.clone();

        for i in 0..5000 {
            let text = if i == 3456 {
                "重点目标：悬笺架构零延迟检索基准测试\n验证 SQLite WAL 与 FTS5 在五千篇中文纸笺中的毫秒级召回速度".to_string()
            } else {
                format!(
                    "第 {i} 篇日常工作记录与复盘\n处理日常开发、联调、接口文档和周报整理，批次编号 BATCH{i}"
                )
            };
            snap.data
                .items
                .push(make_item(&format!("entry-{i:05}"), &text, &cat_id, vec!["日常"], false));
        }
        snap.revision = 10;

        let index = SearchIndex::default();
        let t_build = Instant::now();
        index.sync_snapshot(dir.path(), &snap).unwrap();
        let build_ms = t_build.elapsed().as_millis();

        let t_query = Instant::now();
        let hits = index
            .search(dir.path(), &snap, "零延迟检索 FTS5", false, 20)
            .unwrap();
        let query_ms = t_query.elapsed().as_micros() as f64 / 1000.0;
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].id, "entry-03456");
        assert!(query_ms < 50.0, "5000 条检索耗时过高：{query_ms:.2}ms");

        // 单条 O(1) WAL 增量更新耗时
        snap.data.items.push(make_item(
            "entry-new-1",
            "新增即时验证事项\n测试单条写入立即进入 FTS5 索引",
            &cat_id,
            vec!["即时"],
            false,
        ));
        snap.revision = 11;
        let t_upsert = Instant::now();
        index
            .upsert_single_entry(dir.path(), &snap, "entry-new-1")
            .unwrap();
        let upsert_ms = t_upsert.elapsed().as_micros() as f64 / 1000.0;

        let hits_new = index
            .search(dir.path(), &snap, "即时验证", false, 20)
            .unwrap();
        assert_eq!(hits_new.len(), 1);
        assert_eq!(hits_new[0].id, "entry-new-1");

        eprintln!(
            "[Phase D SQLite FTS5 Benchmark] 5000 entries: full_index={build_ms}ms, query={query_ms:.2}ms, single_wal_upsert={upsert_ms:.2}ms"
        );
    }

    #[test]
    fn close_releases_handle_and_reopens_cleanly_on_next_search() {
        let dir = tempfile::tempdir().unwrap();
        let repo = Repository::new(dir.path().to_path_buf());
        let mut snap = repo.load_snapshot().unwrap();
        let cat_id = snap.data.categories[0].id.clone();
        snap.data.items.push(make_item(
            "id-close-1",
            "句柄释放测试\n切换资料库后不应残留旧库锁定",
            &cat_id,
            vec!["索引"],
            false,
        ));
        snap.revision += 1;

        let index = SearchIndex::default();
        assert_eq!(index.search(dir.path(), &snap, "句柄释放", false, 10).unwrap().len(), 1);
        index.close();
        assert!(index.inner.lock().unwrap().is_none());
        assert_eq!(index.search(dir.path(), &snap, "旧库锁定", false, 10).unwrap().len(), 1);
    }

    #[test]
    fn incremental_diff_sync_indexes_checklist_and_references_without_full_rebuild() {
        use crate::storage::{CaptureReference, ChecklistItem};
        let dir = tempfile::tempdir().unwrap();
        let repo = Repository::new(dir.path().to_path_buf());
        let mut snap = repo.load_snapshot().unwrap();
        let cat_id = snap.data.categories[0].id.clone();

        let mut item = make_item("id-rich", "发布清单\n准备周五上线材料", &cat_id, vec![], false);
        item.checklist.push(ChecklistItem {
            id: "c1".into(),
            text: "核对财税对账脚本".into(),
            done: false,
        });
        item.references.push(CaptureReference::File {
            target: r"E:\docs\release-runbook-v2.pdf".into(),
        });
        snap.data.items.push(item);
        snap.revision = 2;

        let index = SearchIndex::default();
        let cl_hits = index.search(dir.path(), &snap, "财税对账", false, 10).unwrap();
        assert_eq!(cl_hits.len(), 1);
        assert_eq!(cl_hits[0].id, "id-rich");
        assert!(cl_hits[0].snippet.contains("财税对账"));

        let ref_hits = index.search(dir.path(), &snap, "release-runbook", false, 10).unwrap();
        assert_eq!(ref_hits.len(), 1);
        assert_eq!(ref_hits[0].id, "id-rich");

        // 模拟仅设置变更（snapshot.revision 跳跃 50，但条目 revision 未变），差分同步应零重建保持命中
        snap.revision = 52;
        assert_eq!(index.search(dir.path(), &snap, "财税对账", false, 10).unwrap().len(), 1);

        // 条目进入回收站后，差分同步自动从索引摘除
        snap.data.items[0].trashed = true;
        snap.data.items[0].revision += 1;
        snap.revision = 53;
        assert!(index.search(dir.path(), &snap, "财税对账", false, 10).unwrap().is_empty());
    }
}
