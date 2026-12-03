use super::{parse, BallDesign, Geometry};
use crate::storage::Settings;
use sha2::{Digest, Sha256};

// 完整匹配历史版本的内容，避免覆盖同名的个人作品。
macro_rules! revisions {
    ($(($id:literal, $hash:literal)),+ $(,)?) => {
        &[$(($id, $hash, include_bytes!(concat!("../../../src/ball-effects/", $id, ".json")).as_slice())),+]
    };
}
const PREVIOUS: &[(&str, &str, &[u8])] = revisions![
    ("phosphor-scope", "f91c78ab7a9b64281b25b30cdfa3e60a291e90caf59c29e5c6c00f2aaef4f245"),
    ("eink-matrix", "1a39d606762f2906b7e1bd0c4fd15c74dcb5b827941e405045b0dc599c3fcc6c"),
    ("optical-prism", "04567fc2bb8334ab3fca298b6fec787bd574b19da3d4522059e804cdc074d5cb"),
    ("paper-crane", "50c094f79575e89f1f7f71cc18042eb4c449f0de3a68f5707d94bbcc0cab15a5"),
    ("lantern-firefly", "c74ef49da8e1b2d8d016c6ece851188ed3b02f34b6d70c1e4f810db2e916c484"),
    ("celadon-koi", "1fa95095cb8d88a7aee10afd0cd514bcf79164374fa95356f4672661060e7579"),
    ("ginkgo-breeze", "80bbb58b6234f9f4ca7f75de5685f1813a91ee9767bf14ef3eee3a1a77f51895"),
    ("falling-petals", "d5e5f09e3ea10e379295621e6f37bfaac10a7a8e4b6ae1138711a7fb3e83c142"),
    ("falling-petals", "998a007ae42bd5c1dc054f3fd65e6d0379f7ceadb013b5fb5f386e2d90bc27c0"),
    ("aurora-ribbon", "0d146cac37d186489bbdc2b2357340c4db188b1692f87b30c6ffd477fbb4abd6"),
    ("bead-relay", "182a136449f62f94be12bd38d115e95912df57e15d30e3cc3bf5ff3d0c23b33d"),
    ("brush-tip", "9bef5bfa1475050bf345a462ebe5134d47d308d2b38e8fb7042b914061493e76"),
    ("chasing-stars", "dbd2ee92311325c3570ae1074480224cca32a652a625ba16a698bd23a9ecbc10"),
    ("cinnabar-orbit", "12d16f17229d1523b1e2ccb20248caada6c53a72295ef0e0547d287544c24aea"),
    ("clock-hand", "5c10ff988675af709c017fec42df01f9ca715f89147e2d6686245cb7bfd1ff11"),
    ("comet-tail", "5f66983419a3d7c39e3a01f5ed9b7db09eb7f85270f617e713a101b35f7bf0be"),
    ("crossing-satellites", "b4ac2253f871b51c3cfec47d3ab0d2e9151edc0aa99e72444a984e42f049e2ea"),
    ("descending-raster", "0964a792e71446d2724471bdafe27659af6826bae750486ec2115d182eade439"),
    ("equalizer", "f2440de50d6fd2f112f9ad4d55bd8310f4f139ab533acfed0009e0c88b60b5f6"),
    ("falling-petals", "cc1ba601287ba5caa2e5f71e72303360a9f9362b997bb736b8cede9282b8d477"),
    ("firefly-walk", "73474c16afc11b2a32b5dc07e71f98bc62a85d73141e827d1087654f65f6b07a"),
    ("flip-clock", "d091253bba2738a5a7e6b372157db8f083b301ade36d8d22a198f35ddc323b0b"),
    ("folded-corner", "3ed4f462b7e58aa7c1bc08728c26f559d9fa9667dc28aaa840b8de5ecf7d8d56"),
    ("folding-fan", "d411a9fd39fdabd470ec3579459678161951913f9eeb155374ad0ad3651c7926"),
    ("graduation-reader", "4fa334aeffc584a185698e3668e536ba31842610b030808b1b2c9145819b365f"),
    ("ink-bloom", "38df594b84beddc983aacfd80c0429d62ed005ae23d0e52b18a5627cb238d9ad"),
    ("layered-clouds", "5243eda84275dff65c5a643cc510eb123aec1ad832c1329881d345414d0acc3c"),
    ("meeting-waves", "8a0ec19461ea1357ac91fb0e320860b432febf443a14f7fdfba7cb80eeaa7e59"),
    ("meshing-gears", "96f46d021b98cfdd26a43a70f3b79e2b263fe60a69636b83e04641fdf505f85e"),
    ("moving-louvers", "38e941d133f1e4e122ac03b3802e832fe2606f7b8b839a3179d9fe1188c45347"),
    ("passing-meteor", "9ae366e6363f5b53754e96e6aa544f43131ed89ea3cefe2742a31acb2d89a8e4"),
    ("radar-sweep", "196a46726f706cf7b1b1335caac037b40961c94cf955d22fc57837617c25e569"),
    ("raindrop-pool", "307259b9b90affd70802ac071b175fa01adca220e4a069893fa9d4c0739fa8c9"),
    ("rising-bubbles", "05651a140588d696efb70e83e84e8a340509e5a7b1c89c75a6adb0aecc889fed"),
    ("rising-tide", "c7c2f29303705ed6341d56f7a6babd9285f63de0b3b103bd74157c3556dbb863"),
    ("sandglass", "f7593dea9896225015b1fde9c344a34ec619284c6b8572e54a5bf3ea4fe13be4"),
    ("seal-impression", "0caaf4f0f8a25c722ee3165c228551567a5ab656ff710cfe56ec769cfda0b9e4"),
    ("swinging-pendulum", "990321a0283572d63bffb2910757ba9aa2c59e63141a611ab64e5bb8392b74be"),
    ("water-ripples", "6e5b728a0c8b613e9271ba82c293bc4067b161d92e6a61ba9c6bc707589bfe74"),
];

#[cfg(test)]
#[test]
fn shipped_petals_match_typed_fingerprints() {
    for source in [
        include_bytes!("../../../tests/fixtures/ball-effects-0.4.26/falling-petals.json").as_slice(),
        include_bytes!("../../../tests/fixtures/ball-effects-0.4.27/falling-petals.json").as_slice(),
    ] {
        let old = parse(source).unwrap();
        let fingerprint = format!("{:x}", Sha256::digest(serde_json::to_vec(&old).unwrap()));
        assert!(PREVIOUS.iter().any(|(key, hash, _)| *key == "falling-petals" && *hash == fingerprint), "{fingerprint}");
    }
}

fn startup_candidate(design: &BallDesign) -> Option<&'static str> {
    // 先检查旧图层的标记和尺寸，避免为已升级的贴图重复序列化和计算指纹。
    let (id, layer_id, width, height) = match design.name.as_str() {
        "磷光示波" if design.version == 2 => return Some("phosphor-scope"),
        "墨屏点阵" if design.version == 2 => return Some("eink-matrix"),
        "花瓣飘落" => return (design.version == 1 || design.layers.iter().any(|layer| layer.id == "small-petal"))
            .then_some("falling-petals"),
        "雾蓝棱镜" => ("optical-prism", "prism", 26.0, 22.0),
        "纸鹤乘风" => ("paper-crane", "crane", 33.0, 23.0),
        "夏夜流萤" => ("lantern-firefly", "firefly", 27.0, 23.0),
        "青池游鲤" => ("celadon-koi", "koi", 27.0, 32.0),
        "银杏听风" => ("ginkgo-breeze", "ginkgo", 26.0, 28.0),
        _ => return None,
    };
    (design.version == 2 && design.layers.iter().any(|layer| {
        layer.id == layer_id && matches!(layer.geometry, Geometry::Image { width: w, height: h, .. } if w == width && h == height)
    })).then_some(id)
}

// 同一搭配里遇到重名时，设置页会给内置标识追加数字序号。
fn matches_id(builtin: &str, saved: &str) -> bool {
    saved == builtin || saved.strip_prefix(builtin).and_then(|rest| rest.strip_prefix('-'))
        .is_some_and(|suffix| !suffix.is_empty() && suffix.bytes().all(|c| c.is_ascii_digit()))
}

fn refresh(design: &mut BallDesign, id: Option<&str>, startup_only: bool) -> Result<bool, String> {
    if startup_only || design.version != 1 {
        let Some(candidate) = startup_candidate(design) else { return Ok(false) };
        if id.is_some_and(|key| !matches_id(candidate, key)) { return Ok(false); }
    }
    let bytes = serde_json::to_vec(design).map_err(|e| e.to_string())?;
    let digest = format!("{:x}", Sha256::digest(bytes));
    let Some((_, _, source)) = PREVIOUS.iter().find(|(key, hash, _)| *hash == digest && id.is_none_or(|id| matches_id(key, id))) else {
        return Ok(false);
    };
    let next = parse(source)?;
    if *design == next { return Ok(false); }
    *design = next;
    Ok(true)
}

pub(crate) fn has_startup_effect_candidate(settings: &Settings) -> bool {
    settings.active_ball_design.as_ref().is_some_and(|active| {
        let design = &active.design;
        (active.id.is_none() && startup_candidate(design).is_some()) ||
            design.motion_mix.as_ref().is_some_and(|mix| mix.effects.iter().any(|entry|
                startup_candidate(&entry.design).is_some_and(|key| matches_id(key, &entry.id))))
    })
}

// 旧版本导出的搭配也可能内嵌原厂图案。先核对内容，再交给当前内置库校验。
pub(super) fn parse_import(bytes: &[u8]) -> Result<BallDesign, String> {
    let mut design = parse(bytes)?;
    if let Some(mix) = &mut design.motion_mix {
        for entry in &mut mix.effects {
            if refresh(&mut entry.design, Some(&entry.id), true)? {
                design.version = design.version.max(entry.design.version);
            }
        }
        design.validate()?;
    }
    Ok(design)
}

#[cfg(test)]
#[test]
fn exported_tech_mix_upgrades_only_exact_factory_artwork() {
    use serde_json::{json, Value};
    let old: Value = serde_json::from_slice(include_bytes!("../../../tests/fixtures/ball-effects-0.4.30/eink-matrix.json")).unwrap();
    let mut source = json!({"format":"edgenote.ball-design","version":2,"name":"我的搭配","layers":[],
        "motionMix":{"effects":[{"id":"eink-matrix-2","design":old}],"defaultEffect":"eink-matrix-2"}});
    let bytes = serde_json::to_vec(&source).unwrap();
    let updated = parse_import(&bytes).unwrap().motion_mix.unwrap();
    assert_eq!(updated.effects[0].design, parse(include_bytes!("../../../src/ball-effects/eink-matrix.json")).unwrap());
    assert_eq!(updated.default_effect.as_deref(), Some("eink-matrix-2"));
    source["motionMix"]["effects"][0]["design"]["layers"][0]["opacity"] = json!(0.83);
    let custom = serde_json::to_vec(&source).unwrap();
    assert_eq!(parse_import(&custom).unwrap(), parse(&custom).unwrap());
}

pub(crate) fn refresh_active(settings: &mut Settings, startup_only: bool) -> Result<bool, String> {
    let Some(active) = settings.active_ball_design.as_mut() else { return Ok(false) };
    let mut next = active.design.clone();
    let mut mix = next.motion_mix.take();
    let mut changed = active.id.is_none() && refresh(&mut next, None, startup_only)?;
    if let Some(mix) = &mut mix {
        for entry in &mut mix.effects {
            changed |= refresh(&mut entry.design, Some(&entry.id), startup_only)?;
            next.version = next.version.max(entry.design.version);
        }
    }
    if !changed { return Ok(false); }
    next.motion_mix = mix;
    next.validate()?;
    active.id = settings.ball_designs.iter().find(|preset| preset.design == next).map(|preset| preset.id.clone());
    active.design = next;
    Ok(true)
}
