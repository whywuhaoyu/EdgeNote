use base64::{engine::general_purpose::STANDARD, Engine as _};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{fs::File, io::{ErrorKind, Read}, path::{Path, PathBuf}, sync::Mutex};

const MAX_DOCUMENT_BYTES: usize = 8192;
const TRIAL_SECONDS: i64 = 14 * 24 * 60 * 60;
#[cfg(feature = "commercial")]
const FEATURE_KEY: Option<&str> = Some(env!("EDGENOTE_SALES_PUBLIC_KEY",
    "商用构建必须提供卖家公钥 EDGENOTE_SALES_PUBLIC_KEY"));
#[cfg(not(feature = "commercial"))]
const FEATURE_KEY: Option<&str> = None;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Tier { Trial, Personal, Suite }

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Grant {
    version: u8,
    product: String,
    order: String,
    tier: Tier,
    starts_at: i64,
    expires_at: Option<i64>,
    max_major: u32,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Document {
    payload: String,
    signature: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    access: &'static str,
    order: Option<String>,
    starts_at: Option<i64>,
    expires_at: Option<i64>,
    reminders_muted: bool,
    error: Option<String>,
}

pub(crate) struct SalesLicense {
    path: PathBuf,
    public_key: Option<[u8; 64]>,
    grant: Mutex<Result<Option<Grant>, String>>,
    reminders_muted: Mutex<bool>,
}

impl SalesLicense {
    pub(crate) fn load(directory: &Path) -> Self {
        let path = directory.join("edgenote-license.json");
        let key = FEATURE_KEY.map(|value| {
            STANDARD.decode(value).ok().and_then(|bytes| bytes.try_into().ok())
                .expect("EDGENOTE_SALES_PUBLIC_KEY 必须是 64 字节的 P-256 公钥坐标")
        });
        let grant = key.as_ref().map_or(Ok(None), |key| match File::open(&path) {
            Ok(file) => {
                let mut text = String::new();
                file.take(MAX_DOCUMENT_BYTES as u64 + 1).read_to_string(&mut text)
                    .map_err(|_| "无法读取许可文件，请重新导入。".to_owned())
                    .and_then(|_| decode(&text, key).map(|(_, grant)| Some(grant)))
            }
            Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
            Err(_) => Err("无法读取许可文件，请重新导入。".into()),
        });
        let muted = key.is_some() && crate::auxiliary::read::<bool>(&directory.join("edgenote-reminder-mute.json")).unwrap_or(false);
        Self { path, public_key: key, grant: Mutex::new(grant), reminders_muted: Mutex::new(muted) }
    }

    pub(crate) fn status(&self) -> Result<Status, String> {
        let grant = self.grant.lock().map_err(|_| "无法读取许可状态。")?;
        let current = grant.as_ref().ok().and_then(Option::as_ref);
        let access = if self.public_key.is_none() {
            "development"
        } else {
            current.map_or("unlicensed", |grant| grant.access(Utc::now().timestamp()))
        };
        Ok(Status { access, order: current.map(|grant| grant.order.clone()),
            starts_at: current.map(|grant| grant.starts_at), expires_at: current.and_then(|grant| grant.expires_at),
            reminders_muted: self.reminders_muted()?, error: grant.as_ref().err().cloned() })
    }

    pub(crate) fn require_write(&self) -> Result<(), String> {
        match self.status()?.access {
            "development" | "trial" | "personal" | "suite" => Ok(()),
            "expired" => Err("试用已到期。可以查看、搜索和导出资料；导入购买许可后即可继续编辑。".into()),
            _ => Err("请在「设置 → 数据与备份 → 购买与授权」导入有效许可后再编辑。".into()),
        }
    }

    pub(crate) fn install(&self, text: &str) -> Result<Status, String> {
        let key = self.public_key.as_ref().ok_or("此开发构建无需许可。")?;
        let (document, next) = decode(text, key)?;
        let now = Utc::now().timestamp();
        if matches!(next.access(now), "unlicensed" | "expired") {
            return Err("许可尚未生效、已到期，或不适用于当前版本。".into());
        }
        {
            let mut current = self.grant.lock().map_err(|_| "无法更新许可状态。")?;
            if current.as_ref().ok().and_then(Option::as_ref).is_some_and(|grant|
                (grant.tier == Tier::Suite && next.tier != Tier::Suite) ||
                (grant.tier == Tier::Personal && next.tier == Tier::Trial)) {
                return Err("已持有更高的购买权益，现有许可已保留。".into());
            }
            crate::auxiliary::write(&self.path, &document)?;
            *current = Ok(Some(next));
        }
        self.status()
    }

    pub(crate) fn reminders_muted(&self) -> Result<bool, String> {
        self.reminders_muted.lock().map(|muted| *muted).map_err(|_| "无法读取提醒设置。".into())
    }

    pub(crate) fn set_reminders_muted(&self, muted: bool) -> Result<(), String> {
        if self.public_key.is_none() { return Ok(()); }
        let mut current = self.reminders_muted.lock().map_err(|_| "无法更新提醒设置。")?;
        crate::auxiliary::write(&self.path.with_file_name("edgenote-reminder-mute.json"), &muted)?;
        *current = muted;
        Ok(())
    }
}

impl Grant {
    fn access(&self, now: i64) -> &'static str {
        let major: u32 = env!("CARGO_PKG_VERSION_MAJOR").parse().expect("major version");
        if now < self.starts_at || major > self.max_major { return "unlicensed"; }
        match self.tier {
            Tier::Trial if self.expires_at.is_some_and(|end| now < end) => "trial",
            Tier::Trial => "expired",
            Tier::Personal => "personal",
            Tier::Suite => "suite",
        }
    }
}

fn decode(text: &str, key: &[u8; 64]) -> Result<(Document, Grant), String> {
    let invalid = || "无法验证悬笺许可，请使用订单中收到的原始文件。".to_owned();
    if text.len() > MAX_DOCUMENT_BYTES { return Err(invalid()); }
    let document: Document = serde_json::from_str(text).map_err(|_| invalid())?;
    let payload = STANDARD.decode(&document.payload).map_err(|_| invalid())?;
    let signature: [u8; 64] = STANDARD.decode(&document.signature).ok()
        .and_then(|bytes| bytes.try_into().ok()).ok_or_else(invalid)?;
    if !verified(key, &Sha256::digest(&payload).into(), &signature) { return Err(invalid()); }
    let grant: Grant = serde_json::from_slice(&payload).map_err(|_| invalid())?;
    let valid_range = match grant.tier {
        Tier::Trial => grant.expires_at.is_some_and(|end|
            end.checked_sub(grant.starts_at) == Some(TRIAL_SECONDS) && DateTime::<Utc>::from_timestamp(end, 0).is_some()),
        Tier::Personal | Tier::Suite => grant.expires_at.is_none(),
    };
    if grant.version != 1 || grant.product != "edgenote" || grant.order.is_empty() || grant.order.chars().count() > 80 ||
        grant.order.chars().any(char::is_control) || grant.starts_at <= 0 ||
        DateTime::<Utc>::from_timestamp(grant.starts_at, 0).is_none() || !valid_range {
        return Err(invalid());
    }
    Ok((document, grant))
}

fn verified(public_key: &[u8; 64], hash: &[u8; 32], signature: &[u8; 64]) -> bool {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Security::Cryptography::{
        BCryptCloseAlgorithmProvider, BCryptDestroyKey, BCryptImportKeyPair, BCryptOpenAlgorithmProvider,
        BCryptVerifySignature, BCRYPT_ECCPUBLIC_BLOB, BCRYPT_ECDSA_P256_ALGORITHM, BCRYPT_ECDSA_PUBLIC_P256_MAGIC,
    };
    let mut blob = [0u8; 72];
    blob[..4].copy_from_slice(&BCRYPT_ECDSA_PUBLIC_P256_MAGIC.to_le_bytes());
    blob[4..8].copy_from_slice(&32u32.to_le_bytes());
    blob[8..].copy_from_slice(public_key);
    unsafe {
        let mut algorithm = null_mut();
        if BCryptOpenAlgorithmProvider(&mut algorithm, BCRYPT_ECDSA_P256_ALGORITHM, null(), 0) < 0 { return false; }
        let mut key = null_mut();
        let imported = BCryptImportKeyPair(algorithm, null_mut(), BCRYPT_ECCPUBLIC_BLOB, &mut key,
            blob.as_ptr(), blob.len() as u32, 0) >= 0;
        let accepted = imported && BCryptVerifySignature(key, null(), hash.as_ptr(), hash.len() as u32,
            signature.as_ptr(), signature.len() as u32, 0) >= 0;
        if imported { BCryptDestroyKey(key); }
        BCryptCloseAlgorithmProvider(algorithm, 0);
        accepted
    }
}
