use crate::storage::{reference_path, reference_url, CaptureReference};
use serde::Serialize;
use std::ffi::OsString;
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::path::{Path, PathBuf};
use std::ptr::{null, null_mut};
use windows_sys::Win32::Foundation::{
    LocalFree, ERROR_FILE_NOT_FOUND, ERROR_SUCCESS, ERROR_UNSUPPORTED_TYPE, HWND,
};
use windows_sys::Win32::System::Com::{
    CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
};
use windows_sys::Win32::System::Registry::*;
use windows_sys::Win32::UI::Controls::Dialogs::*;
use windows_sys::Win32::UI::Shell::{
    CommandLineToArgvW, SHBrowseForFolderW, SHGetPathFromIDListW, SHOpenFolderAndSelectItems,
    SHParseDisplayName, ShellExecuteW, BIF_NEWDIALOGSTYLE, BIF_RETURNONLYFSDIRS, BROWSEINFOW,
};
use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

const RUN_KEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const RUN_NAME: &str = "EdgeNote";
const RUN_COMMAND_LIMIT: usize = 260;

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutostartStatus {
    enabled: bool,
    stale: bool,
    other_installation: bool,
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(Some(0)).collect()
}

fn command_line(directory: &Path) -> Result<Vec<u16>, String> {
    let exe = std::env::current_exe().map_err(|e| format!("无法读取应用位置：{e}"))?;
    let mut line = Vec::new();
    fn quote(target: &mut Vec<u16>, value: &Path) -> Result<(), String> {
        let value: Vec<u16> = value.as_os_str().encode_wide().collect();
        if value.contains(&0) || value.contains(&34) {
            return Err("启动路径含有不支持的字符。".into());
        }
        target.push(34);
        target.extend_from_slice(&value);
        target.extend(value.iter().rev().take_while(|&&ch| ch == 92).copied());
        target.push(34);
        Ok(())
    }
    quote(&mut line, &exe)?;
    line.extend(" --data-dir ".encode_utf16());
    quote(&mut line, directory)?;
    if line.len() > RUN_COMMAND_LIMIT {
        return Err("应用与数据目录路径过长，无法登记开机启动。".into());
    }
    line.push(0);
    Ok(line)
}

fn startup_target(command: &[u16]) -> Option<(PathBuf, PathBuf)> {
    // 只有带结束符且符合 Run 长度限制的 Windows 命令才交给系统解析器。
    let end = command.iter().position(|&value| value == 0)?;
    if end == 0 || end > RUN_COMMAND_LIMIT {
        return None;
    }
    let mut count = 0;
    let values = unsafe { CommandLineToArgvW(command.as_ptr(), &mut count) };
    if values.is_null() {
        return None;
    }
    let args: Vec<OsString> = unsafe {
        let args = std::slice::from_raw_parts(values, count as usize)
            .iter()
            .map(|&value| {
                let length = (0..).take_while(|&index| *value.add(index) != 0).count();
                OsString::from_wide(std::slice::from_raw_parts(value, length))
            })
            .collect();
        LocalFree(values.cast());
        args
    };
    let (exe, directory) = match args.as_slice() {
        [exe] => {
            let exe = PathBuf::from(exe);
            let directory = exe.parent()?.join("data");
            (exe, directory)
        }
        [exe, flag, directory] if flag == "--data-dir" => (PathBuf::from(exe), PathBuf::from(directory)),
        _ => return None,
    };
    (exe.is_absolute() && directory.is_absolute()).then_some((exe, directory))
}

fn same_location(left: &Path, right: &Path) -> bool {
    // 用系统解析后的路径比较，接受不同大小写、盘符路径写法和同一目标的联接。
    left == right
        || std::fs::canonicalize(left)
            .ok()
            .is_some_and(|path| std::fs::canonicalize(right).ok().as_ref() == Some(&path))
}

fn stale_autostart() -> AutostartStatus {
    AutostartStatus {
        stale: true,
        ..Default::default()
    }
}

pub fn autostart_status(directory: &Path) -> Result<AutostartStatus, String> {
    let path = wide(RUN_KEY);
    let name = wide(RUN_NAME);
    let mut bytes = 0u32;
    let result = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            path.as_ptr(),
            name.as_ptr(),
            RRF_RT_REG_SZ,
            null_mut(),
            null_mut(),
            &mut bytes,
        )
    };
    if result == ERROR_FILE_NOT_FOUND {
        return Ok(AutostartStatus::default());
    }
    if result == ERROR_UNSUPPORTED_TYPE {
        return Ok(stale_autostart());
    }
    if result != ERROR_SUCCESS {
        return Err(format!("无法读取当前用户的开机启动设置（{result}）。"));
    }
    if bytes == 0 || bytes > 4096 || bytes % 2 != 0 {
        return Ok(stale_autostart());
    }
    let mut value = vec![0u16; bytes as usize / 2];
    let result = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            path.as_ptr(),
            name.as_ptr(),
            RRF_RT_REG_SZ,
            null_mut(),
            value.as_mut_ptr().cast(),
            &mut bytes,
        )
    };
    if result == ERROR_FILE_NOT_FOUND {
        return Ok(AutostartStatus::default());
    }
    if result == ERROR_UNSUPPORTED_TYPE {
        return Ok(stale_autostart());
    }
    if result != ERROR_SUCCESS {
        return Err(format!("无法读取当前用户的开机启动设置（{result}）。"));
    }
    let Some((registered_exe, registered_dir)) = startup_target(&value) else {
        return Ok(stale_autostart());
    };
    if !registered_exe.is_file() || !registered_dir.is_dir() {
        return Ok(stale_autostart());
    }
    let current_exe =
        std::env::current_exe().map_err(|error| format!("无法读取应用位置：{error}"))?;
    let enabled =
        same_location(&registered_exe, &current_exe) && same_location(&registered_dir, directory);
    Ok(AutostartStatus {
        enabled,
        stale: false,
        other_installation: !enabled,
    })
}

pub fn set_autostart(directory: &Path, enabled: bool) -> Result<AutostartStatus, String> {
    let path = wide(RUN_KEY);
    let name = wide(RUN_NAME);
    // 仅由明确的设置操作进入；启动、迁移和恢复都不会写系统启动项。
    if enabled && !directory.is_dir() {
        return Err("当前启动数据目录无法访问，请恢复目录后再启用开机启动。".into());
    }
    let command = enabled.then(|| command_line(directory)).transpose()?;
    let mut key = null_mut();
    let opened = unsafe {
        if enabled {
            RegCreateKeyExW(
                HKEY_CURRENT_USER, path.as_ptr(), 0, null(), REG_OPTION_NON_VOLATILE,
                KEY_SET_VALUE, null(), &mut key, null_mut(),
            )
        } else {
            RegOpenKeyExW(HKEY_CURRENT_USER, path.as_ptr(), 0, KEY_SET_VALUE, &mut key)
        }
    };
    if opened == ERROR_FILE_NOT_FOUND && !enabled {
        return autostart_status(directory);
    }
    if opened != ERROR_SUCCESS {
        return Err(format!("无法访问当前用户的开机启动设置（{opened}）。"));
    }
    let result = unsafe {
        let result = if let Some(command) = command {
            RegSetValueExW(
                key,
                name.as_ptr(),
                0,
                REG_SZ,
                command.as_ptr().cast(),
                (command.len() * 2) as u32,
            )
        } else {
            RegDeleteValueW(key, name.as_ptr())
        };
        RegCloseKey(key);
        result
    };
    if result != ERROR_SUCCESS && !(result == ERROR_FILE_NOT_FOUND && !enabled) {
        return Err(format!("无法更新当前用户的开机启动设置（{result}）。"));
    }
    autostart_status(directory)
}

pub fn choose_backup(owner: HWND, export: Option<&str>) -> Result<Option<PathBuf>, String> {
    let title = if export.is_some() { "保存悬笺备份" } else { "选择悬笺备份" };
    let default_ext = export
        .and_then(|name| Path::new(name).extension().and_then(|ext| ext.to_str()))
        .unwrap_or("zip");
    let filter = if export.is_some() {
        if default_ext.eq_ignore_ascii_case("json") {
            "悬笺 JSON 备份（*.json）\0*.json\0悬笺完整备份包（含图片，*.zip）\0*.zip\0"
        } else {
            "悬笺完整备份包（含图片，*.zip）\0*.zip\0悬笺 JSON 备份（*.json）\0*.json\0"
        }
    } else {
        "悬笺备份（*.zip、*.json、*.json.bak）\0*.zip;*.json;*.json.bak\0"
    };
    choose_path(owner, title, filter, Some(default_ext), export)
}

pub fn choose_ball_design(owner: HWND, export: Option<&str>) -> Result<Option<PathBuf>, String> {
    let title = if export.is_some() { "导出悬笺球方案" } else { "导入悬笺球方案" };
    choose_path(owner, title, "悬笺球方案（*.json）\0*.json\0", Some("json"), export)
}

pub fn choose_ball_shell(owner: HWND, export: Option<&str>) -> Result<Option<PathBuf>, String> {
    let title = if export.is_some() { "导出球体动效" } else { "导入球体动效" };
    choose_path(owner, title, "球体动效插件（*.json）\0*.json\0", Some("json"), export)
}

pub fn choose_trial_package(owner: HWND, filename: &str) -> Result<Option<PathBuf>, String> {
    choose_path(owner, "导出一键部署包", "ZIP 压缩包（*.zip）\0*.zip\0", Some("zip"), Some(filename))
}

pub fn choose_capture_file(owner: HWND) -> Result<Option<String>, String> {
    let Some(path) = choose_path(owner, "选择要引用的文件", "全部文件\0*.*\0", None, None)? else {
        return Ok(None);
    };
    let target = path.to_str().ok_or("文件路径含有无法记录的字符。")?;
    reference_path(target)?;
    Ok(Some(target.to_owned()))
}

pub fn choose_library(owner: HWND) -> Result<Option<PathBuf>, String> {
    choose_path(
        owner,
        "选择旧库文件",
        "悬笺数据文件\0edgenote-v3.json;edgenote-v2.json;edgenote.json\0",
        None,
        None,
    )
}

pub fn open_library_directory(owner: HWND, path: &Path) -> Result<(), String> {
    if !path.is_dir() {
        return Err("当前数据目录无法访问。".into());
    }
    let target: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let action = wide("open");
    let status = unsafe {
        ShellExecuteW(owner, action.as_ptr(), target.as_ptr(), null(), null(), SW_SHOWNORMAL)
    };
    if status as isize <= 32 {
        return Err("无法在资源管理器中打开数据目录。".into());
    }
    Ok(())
}

pub fn choose_directory(owner: HWND, title: &str) -> Result<Option<PathBuf>, String> {
    let apartment = unsafe {
        CoInitializeEx(null(), (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32)
    };
    let should_uninit = apartment >= 0;
    let title_wide = wide(title);
    let mut display = vec![0u16; 260];
    let mut info = BROWSEINFOW {
        hwndOwner: owner,
        pidlRoot: null_mut(),
        pszDisplayName: display.as_mut_ptr(),
        lpszTitle: title_wide.as_ptr(),
        ulFlags: BIF_RETURNONLYFSDIRS | BIF_NEWDIALOGSTYLE,
        lpfn: None,
        lParam: 0,
        iImage: 0,
    };
    let pidl = unsafe { SHBrowseForFolderW(&mut info) };
    let result = if pidl.is_null() {
        Ok(None)
    } else {
        let mut path_buf = vec![0u16; 32_768];
        let ok = unsafe { SHGetPathFromIDListW(pidl, path_buf.as_mut_ptr()) } != 0;
        unsafe { CoTaskMemFree(pidl.cast()) };
        if ok {
            let end = path_buf.iter().position(|&c| c == 0).unwrap_or(path_buf.len());
            Ok(Some(PathBuf::from(OsString::from_wide(&path_buf[..end]))))
        } else {
            Err("无法读取所选文件夹路径。".into())
        }
    };
    if should_uninit {
        unsafe { CoUninitialize() };
    }
    result
}

fn choose_path(
    owner: HWND,
    title: &str,
    filter: &str,
    extension: Option<&str>,
    export: Option<&str>,
) -> Result<Option<PathBuf>, String> {
    let title = wide(title);
    let mut filter = wide(filter);
    filter.push(0);
    let extension = extension.map(wide);
    let mut path = vec![0u16; 32_768];
    if let Some(filename) = export {
        let default = wide(filename);
        path[..default.len()].copy_from_slice(&default);
    }
    let mut dialog = OPENFILENAMEW {
        lStructSize: std::mem::size_of::<OPENFILENAMEW>() as u32,
        hwndOwner: owner,
        lpstrFilter: filter.as_ptr(),
        nFilterIndex: 1,
        lpstrFile: path.as_mut_ptr(),
        nMaxFile: path.len() as u32,
        lpstrTitle: title.as_ptr(),
        lpstrDefExt: extension.as_ref().map_or(null(), |value| value.as_ptr()),
        lpstrInitialDir: null(),
        Flags: OFN_EXPLORER
            | OFN_NOCHANGEDIR
            | OFN_PATHMUSTEXIST
            | OFN_DONTADDTORECENT
            | if export.is_some() {
                0
            } else {
                OFN_FILEMUSTEXIST
            },
        ..unsafe { std::mem::zeroed() }
    };
    let result = unsafe {
        if export.is_some() {
            GetSaveFileNameW(&mut dialog)
        } else {
            GetOpenFileNameW(&mut dialog)
        }
    };
    if result == 0 {
        let code = unsafe { CommDlgExtendedError() };
        if code == 0 {
            return Ok(None);
        }
        return Err(format!("无法打开文件选择窗口（{code}）。"));
    }
    let end = path.iter().position(|&ch| ch == 0).unwrap_or(path.len());
    Ok(Some(PathBuf::from(std::ffi::OsString::from_wide(
        &path[..end],
    ))))
}

pub fn open_capture_reference(owner: HWND, reference: CaptureReference) -> Result<(), String> {
    let apartment = unsafe {
        CoInitializeEx(null(), (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32)
    };
    if apartment < 0 {
        return Err("无法准备打开引用所需的 Windows 环境。".into());
    }
    let result = match reference {
        CaptureReference::Url { target } => open_reference_link(owner, &target),
        CaptureReference::File { target } => locate_reference_file(&target),
    };
    unsafe { CoUninitialize() };
    result
}

fn open_reference_link(owner: HWND, target: &str) -> Result<(), String> {
    let url = reference_url(target)?;
    let path = wide(url.as_str());
    let action = wide("open");
    let status = unsafe {
        ShellExecuteW(owner, action.as_ptr(), path.as_ptr(), null(), null(), SW_SHOWNORMAL)
    };
    if status as isize <= 32 {
        return Err("无法打开网页链接，请检查默认浏览器设置。".into());
    }
    Ok(())
}

fn locate_reference_file(target: &str) -> Result<(), String> {
    let path = reference_path(target)?;
    match path.metadata() {
        Ok(metadata) if metadata.is_file() => {}
        Ok(_) => return Err("引用位置已不再是文件。".into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Err("引用文件已移动或删除。".into())
        }
        Err(_) => return Err("无法访问引用文件。".into()),
    }
    let path = wide(target);
    let mut item = null_mut();
    let parsed = unsafe { SHParseDisplayName(path.as_ptr(), null_mut(), &mut item, 0, null_mut()) };
    if parsed < 0 || item.is_null() {
        if !item.is_null() {
            unsafe { CoTaskMemFree(item.cast()) };
        }
        return Err("无法在资源管理器中识别该文件。".into());
    }
    let status = unsafe { SHOpenFolderAndSelectItems(item, 0, null(), 0) };
    unsafe { CoTaskMemFree(item.cast()) };
    if status < 0 {
        return Err("无法在资源管理器中定位该文件。".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn startup_target_parses_spaces_and_windows_quoting() {
        let command = wide(r#""D:\应用 工具\EdgeNote.exe"   --data-dir   "F:\我的资料\\"  "#);
        let (exe, directory) = startup_target(&command).unwrap();
        assert_eq!(exe, Path::new(r"D:\应用 工具\EdgeNote.exe"));
        assert_eq!(directory, Path::new(r"F:\我的资料"));

        let legacy = wide(r#""D:\应用 工具\EdgeNote.exe""#);
        assert_eq!(startup_target(&legacy).unwrap().1, Path::new(r"D:\应用 工具\data"));
        assert!(startup_target(&wide(r#""EdgeNote.exe" --data-dir "F:\资料""#)).is_none());
        assert!(startup_target(&wide(r#""D:\EdgeNote.exe" --unsupported"#)).is_none());
    }
}
