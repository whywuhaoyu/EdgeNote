use crate::storage::{reference_path, reference_url, CaptureReference};
use serde::Serialize;
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::path::{Path, PathBuf};
use std::ptr::{null, null_mut};
use windows_sys::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS, HWND};
use windows_sys::Win32::System::Com::{
    CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
};
use windows_sys::Win32::System::Registry::*;
use windows_sys::Win32::UI::Controls::Dialogs::*;
use windows_sys::Win32::UI::Shell::{SHOpenFolderAndSelectItems, SHParseDisplayName, ShellExecuteW};
use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

const RUN_KEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const RUN_NAME: &str = "EdgeNote";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutostartStatus {
    enabled: bool,
    stale: bool,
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
    if line.len() > 260 {
        return Err("应用与数据目录路径过长，无法登记开机启动。".into());
    }
    line.push(0);
    Ok(line)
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
        return Ok(AutostartStatus {
            enabled: false,
            stale: false,
        });
    }
    if result != ERROR_SUCCESS {
        return Err(format!("无法读取当前用户的开机启动设置（{result}）。"));
    }
    if bytes == 0 || bytes > 4096 || bytes % 2 != 0 {
        return Ok(AutostartStatus {
            enabled: false,
            stale: true,
        });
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
    if result != ERROR_SUCCESS {
        return Err(format!("无法读取当前用户的开机启动设置（{result}）。"));
    }
    let enabled = command_line(directory).is_ok_and(|line| line == value);
    Ok(AutostartStatus {
        enabled,
        stale: !enabled,
    })
}

pub fn set_autostart(directory: &Path, enabled: bool) -> Result<AutostartStatus, String> {
    let path = wide(RUN_KEY);
    let name = wide(RUN_NAME);
    // 仅由明确的设置操作进入；启动、迁移和恢复都不会写系统启动项。
    let command = enabled.then(|| command_line(directory)).transpose()?;
    let mut key = null_mut();
    let opened =
        unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, path.as_ptr(), 0, KEY_SET_VALUE, &mut key) };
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
    choose_path(owner, title, "悬笺备份（*.json）\0*.json\0", Some("json"), export)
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
