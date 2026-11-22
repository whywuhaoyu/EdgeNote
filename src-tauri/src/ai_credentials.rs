use sha2::{Digest, Sha256};
use std::{ffi::OsStr, os::windows::ffi::OsStrExt, path::Path, ptr, slice};
use windows_sys::Win32::{
    Foundation::{GetLastError, ERROR_NOT_FOUND},
    Security::Credentials::{
        CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE,
        CRED_TYPE_GENERIC,
    },
};

pub(super) const KEY_LIMIT: usize = 2048;
const READ_ERROR: &str = "无法读取 Windows 凭据，请检查当前用户的凭据管理器。";

pub(super) fn target(directory: &Path, provider: &str) -> Vec<u16> {
    // 一个启动资料目录对应一组凭据，便携版与隔离测试不会借用正式版密钥。
    let absolute = directory.canonicalize();
    let path = absolute.as_deref().unwrap_or(directory);
    let digest = Sha256::digest(path.to_string_lossy().to_lowercase().as_bytes());
    OsStr::new(&format!("EdgeNote.Model.{digest:x}.{provider}"))
        .encode_wide()
        .chain([0])
        .collect()
}

struct Credential(*mut CREDENTIALW);

impl Drop for Credential {
    fn drop(&mut self) {
        // CredReadW 返回的整个分配只能由 CredFree 释放。
        unsafe { CredFree(self.0.cast()) }
    }
}

impl Credential {
    fn open(target: &[u16]) -> Result<Option<Self>, String> {
        let mut entry = ptr::null_mut();
        // target 含终止符并在调用期间保持可读。
        if unsafe { CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut entry) } == 0 {
            return if unsafe { GetLastError() } == ERROR_NOT_FOUND {
                Ok(None)
            } else {
                Err(READ_ERROR.into())
            };
        }
        if entry.is_null() {
            return Err(READ_ERROR.into());
        }
        Ok(Some(Self(entry)))
    }
}

pub(super) fn exists(target: &[u16]) -> Result<bool, String> {
    Ok(Credential::open(target)?.is_some())
}

pub(super) fn read(target: &[u16]) -> Result<Option<String>, String> {
    let Some(entry) = Credential::open(target)? else {
        return Ok(None);
    };
    // entry 由 CredReadW 分配，且在读取期间保持有效。
    let entry = unsafe { &*entry.0 };
    let length = entry.CredentialBlobSize as usize;
    if entry.CredentialBlob.is_null() || length == 0 || length > KEY_LIMIT {
        return Err("已保存的接口密钥无效，请重新保存。".into());
    }
    let bytes = unsafe { slice::from_raw_parts(entry.CredentialBlob, length) };
    let value = std::str::from_utf8(bytes).map_err(|_| "已保存的接口密钥无效，请重新保存。")?;
    Ok(Some(value.to_owned()))
}

pub(super) fn write(target: &[u16], key: &str) -> Result<(), String> {
    let mut entry = CREDENTIALW {
        Type: CRED_TYPE_GENERIC,
        TargetName: target.as_ptr().cast_mut(),
        CredentialBlob: key.as_ptr().cast_mut(),
        CredentialBlobSize: key.len() as u32,
        Persist: CRED_PERSIST_LOCAL_MACHINE,
        ..Default::default()
    };
    // 这是 Windows 的输入缓冲区，不会修改 Rust 字符串或目标名。
    if unsafe { CredWriteW(&mut entry, 0) } == 0 {
        return Err("无法保存到 Windows 凭据管理器，请检查当前 Windows 账户后重试。".into());
    }
    Ok(())
}

pub(super) fn remove(target: &[u16]) -> Result<(), String> {
    // 凭据只属于由已知服务和启动资料目录生成的目标。
    if unsafe { CredDeleteW(target.as_ptr(), CRED_TYPE_GENERIC, 0) } == 0
        && unsafe { GetLastError() } != ERROR_NOT_FOUND
    {
        return Err("无法删除 Windows 凭据，请稍后再试。".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_keeps_each_service_and_library_credential_separate() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let namespace = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../work")
            .join(format!("ai-credential-test-{}-{nonce}", std::process::id()));
        let first = namespace.join("first");
        let second = namespace.join("second");
        let a = target(&first, "deepseek");
        let b = target(&first, "glm");
        let c = target(&second, "deepseek");
        struct Cleanup<'a>(&'a [u16]);
        impl Drop for Cleanup<'_> {
            fn drop(&mut self) {
                let _ = remove(self.0);
            }
        }
        let _cleanup = Cleanup(&a);
        assert!(!exists(&a).unwrap());
        write(&a, "edgenote-synthetic-api-key-for-test").unwrap();
        assert!(exists(&a).unwrap());
        assert!(read(&a)
            .unwrap()
            .is_some_and(|key| key == "edgenote-synthetic-api-key-for-test"));
        assert!(!exists(&b).unwrap());
        assert!(!exists(&c).unwrap());
        remove(&a).unwrap();
        remove(&a).unwrap();
        assert!(read(&a).unwrap().is_none());
    }
}
