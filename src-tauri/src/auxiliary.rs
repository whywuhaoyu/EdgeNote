use serde::{de::DeserializeOwned, Serialize};
use std::fs::{self, OpenOptions};
use std::io::{BufWriter, ErrorKind, Write};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};

static SEQUENCE: AtomicU64 = AtomicU64::new(0);

pub fn read<T: DeserializeOwned + Default>(path: &Path) -> Result<T, String> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|e| format!("保存文件无法读取，请保留原文件：{e}")),
        Err(error) if error.kind() == ErrorKind::NotFound => {
            if path.with_extension("json.bak").exists() {
                Err("保存文件缺失，但备份仍在，请先恢复备份。".into())
            } else {
                Ok(T::default())
            }
        }
        Err(error) => Err(format!("无法读取保存文件：{error}")),
    }
}

pub fn write<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let directory = path.parent().ok_or("数据目录不可用")?;
    fs::create_dir_all(directory).map_err(|e| e.to_string())?;
    let temporary = directory.join(format!(
        "pending-{}-{}-{}.tmp",
        path.file_stem().unwrap_or_default().to_string_lossy(),
        std::process::id(),
        SEQUENCE.fetch_add(1, Ordering::Relaxed)
    ));
    let file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temporary)
        .map_err(|e| format!("无法创建保存文件：{e}"))?;
    let mut output = BufWriter::with_capacity(64 * 1024, file);
    serde_json::to_writer(&mut output, value)
        .map_err(|e| format!("无法保存：{e}"))?;
    output.flush()
        .and_then(|_| output.get_ref().sync_all())
        .map_err(|e| format!("无法保存：{e}"))?;
    drop(output);
    crate::storage::replace_atomically(&temporary, path, &path.with_extension("json.bak"))
        .map_err(|e| format!("保存未完成，原数据和临时文件已保留：{e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::{Deserialize, Serialize};
    use std::time::Instant;

    #[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
    struct SyntheticItem {
        id: String,
        title: String,
        body: String,
        tags: Vec<String>,
        done: bool,
    }

    #[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
    struct SyntheticPayload {
        items: Vec<SyntheticItem>,
    }

    #[test]
    fn compact_write_reduces_size_and_roundtrips_1000_entries() {
        let dir = tempfile::tempdir().expect("创建临时目录失败");
        let path = dir.path().join("edgenote-v3.json");
        let payload = SyntheticPayload {
            items: (0..1000)
                .map(|i| SyntheticItem {
                    id: format!("entry-{i:04}"),
                    title: format!("第 {i} 条待办事项排查与跟进"),
                    body: format!("# 标题 {i}\n- [ ] 检查接口日志\n- [x] 验证数据一致性\n"),
                    tags: vec!["后端".into(), "高优".into(), format!("批次{}", i % 10)],
                    done: i % 3 == 0,
                })
                .collect(),
        };

        let pretty_len = serde_json::to_vec_pretty(&payload).unwrap().len();
        let t_write = Instant::now();
        write(&path, &payload).expect("紧凑写入失败");
        let write_ms = t_write.elapsed().as_millis();

        let compact_bytes = fs::read(&path).expect("读取文件失败");
        assert!(
            compact_bytes.len() * 100 < pretty_len * 80,
            "紧凑序列化应至少减少 20% 体积：compact={} pretty={}",
            compact_bytes.len(),
            pretty_len
        );
        assert!(!compact_bytes.contains(&b'\n'), "热存储 JSON 应为单行紧凑格式");

        let t_read = Instant::now();
        let loaded: SyntheticPayload = read(&path).expect("读取反序列化失败");
        let read_ms = t_read.elapsed().as_millis();
        assert_eq!(loaded, payload);
        eprintln!(
            "[Phase C Benchmark] 1000 entries: pretty={} KB -> compact={} KB (-{:.1}%), write={}ms, read={}ms",
            pretty_len / 1024,
            compact_bytes.len() / 1024,
            (1.0 - compact_bytes.len() as f64 / pretty_len as f64) * 100.0,
            write_ms,
            read_ms
        );
    }
}
