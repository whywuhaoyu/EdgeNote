use std::fs::File;
use sha2::{Digest, Sha256};
use std::io::{self, Seek, Write};
use std::path::Path;
use zip::write::SimpleFileOptions;
use zip::ZipWriter;

const PACKAGE_FILES: &[(&str, &[u8])] = &[
    ("部署悬笺.ps1", include_bytes!("../package-share/部署悬笺.ps1")),
    ("使用说明.txt", include_bytes!("../package-share/试用说明.txt")),
    ("LICENSE", include_bytes!("../../LICENSE")),
    ("第三方许可/组件说明.md", include_bytes!("../../docs/third-party/README.md")),
    ("第三方许可/chrono-LICENSE.txt", include_bytes!("../../docs/third-party/chrono-LICENSE.txt")),
    ("第三方许可/jetbrains-mono-OFL.txt", include_bytes!("../../docs/third-party/jetbrains-mono-OFL.txt")),
    ("第三方许可/lunar-javascript-LICENSE.txt", include_bytes!("../../docs/third-party/lunar-javascript-LICENSE.txt")),
    ("第三方许可/markdown-notices.txt", include_bytes!("../../docs/third-party/markdown-notices.txt")),
    ("第三方许可/material-symbols-LICENSE.txt", include_bytes!("../../docs/third-party/material-symbols-LICENSE.txt")),
    ("第三方许可/newsreader-OFL.txt", include_bytes!("../../docs/third-party/newsreader-OFL.txt")),
    ("第三方许可/noto-sans-sc-OFL.txt", include_bytes!("../../docs/third-party/noto-sans-sc-OFL.txt")),
    ("第三方许可/noto-serif-sc-OFL.txt", include_bytes!("../../docs/third-party/noto-serif-sc-OFL.txt")),
    ("第三方许可/react-dom-LICENSE.txt", include_bytes!("../../docs/third-party/react-dom-LICENSE.txt")),
    ("第三方许可/react-LICENSE.txt", include_bytes!("../../docs/third-party/react-LICENSE.txt")),
    ("第三方许可/reqwest-LICENSE-MIT.txt", include_bytes!("../../docs/third-party/reqwest-LICENSE-MIT.txt")),
    ("第三方许可/rust-notices.txt", include_bytes!("../../docs/third-party/rust-notices.txt")),
    ("第三方许可/scheduler-LICENSE.txt", include_bytes!("../../docs/third-party/scheduler-LICENSE.txt")),
    ("第三方许可/single-instance-LICENSE-MIT.txt", include_bytes!("../../docs/third-party/single-instance-LICENSE-MIT.txt")),
    ("第三方许可/tauri-api-LICENSE-APACHE.txt", include_bytes!("../../docs/third-party/tauri-api-LICENSE-APACHE.txt")),
    ("第三方许可/tauri-api-LICENSE-MIT.txt", include_bytes!("../../docs/third-party/tauri-api-LICENSE-MIT.txt")),
    ("第三方许可/tauri-LICENSE-APACHE.txt", include_bytes!("../../docs/third-party/tauri-LICENSE-APACHE.txt")),
    ("第三方许可/tauri-LICENSE-MIT.txt", include_bytes!("../../docs/third-party/tauri-LICENSE-MIT.txt")),
    ("第三方许可/work-sans-OFL.txt", include_bytes!("../../docs/third-party/work-sans-OFL.txt")),
    ("第三方许可/inter-OFL.txt", include_bytes!("../../docs/third-party/inter-OFL.txt")),
    ("第三方许可/zip-LICENSE.txt", include_bytes!("../../docs/third-party/zip-LICENSE.txt")),
];

pub fn export(path: &Path) -> Result<(), String> {
    if cfg!(debug_assertions) || option_env!("EDGENOTE_SHARE_BUILD") != Some("1") {
        return Err("当前构建未启用安全分发。请使用正式分发构建导出部署包。".into());
    }
    if !path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("zip")) {
        return Err("请将部署包保存为 .zip 文件。".into());
    }
    let parent = path.parent().ok_or("请选择部署包保存目录。")?;
    let mut executable = std::env::current_exe()
        .and_then(File::open)
        .map_err(|_| "无法读取当前悬笺程序。")?;
    let mut temporary = tempfile::NamedTempFile::new_in(parent)
        .map_err(|_| "无法写入此目录，请选择其他位置。")?;
    write_archive(temporary.as_file_mut(), &mut executable)
        .and_then(|()| temporary.as_file().sync_all())
        .map_err(|_| "写入部署包失败，请检查磁盘空间或另选目录。")?;
    temporary.persist_noclobber(path).map_err(|error| {
        if error.error.kind() == io::ErrorKind::AlreadyExists {
            "已有同名文件，请换一个文件名。"
        } else {
            "无法保存部署包，请另选文件名或目录。"
        }
    })?;
    Ok(())
}

fn write_archive(output: &mut File, executable: &mut File) -> io::Result<()> {
    let mut digest = Sha256::new();
    io::copy(executable, &mut digest)?;
    executable.rewind()?;
    let mut zip = ZipWriter::new(output);
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    zip.start_file("EdgeNote.exe", options)?;
    io::copy(executable, &mut zip)?;
    zip.start_file("一键部署.cmd", options)?;
    let launcher = include_str!("../package-share/一键部署.cmd").replace("\r\n", "\n");
    zip.write_all(launcher.replace('\n', "\r\n").as_bytes())?;
    zip.start_file("部署清单.json", options)?;
    serde_json::to_writer(&mut zip, &serde_json::json!({
        "format": 1,
        "application": "local.edgenote.prototype",
        "version": env!("CARGO_PKG_VERSION"),
        "sha256": format!("{:x}", digest.finalize()),
    }))?;
    for &(name, bytes) in PACKAGE_FILES {
        zip.start_file(name, options)?;
        zip.write_all(bytes)?;
    }
    zip.finish()?;
    Ok(())
}

pub fn announce_ready(path: &Path) -> io::Result<()> {
    let parent = path.parent().ok_or_else(|| io::Error::other("部署回执目录无效"))?;
    let mut temporary = tempfile::NamedTempFile::new_in(parent)?;
    serde_json::to_writer(temporary.as_file_mut(), &serde_json::json!({
        "pid": std::process::id(),
        "version": env!("CARGO_PKG_VERSION"),
    }))?;
    temporary.as_file().sync_all()?;
    temporary.persist_noclobber(path)?;
    Ok(())
}
