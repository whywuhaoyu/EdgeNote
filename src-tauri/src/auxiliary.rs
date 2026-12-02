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
    let mut output = BufWriter::new(file);
    serde_json::to_writer_pretty(&mut output, value)
        .map_err(|e| format!("无法保存：{e}"))?;
    output.flush()
        .and_then(|_| output.get_ref().sync_all())
        .map_err(|e| format!("无法保存：{e}"))?;
    drop(output);
    crate::storage::replace_atomically(&temporary, path, &path.with_extension("json.bak"))
        .map_err(|e| format!("保存未完成，原数据和临时文件已保留：{e}"))
}
