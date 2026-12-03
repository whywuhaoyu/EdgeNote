use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::{de::Error, Deserialize, Deserializer, Serialize};
use std::{io::Cursor, sync::Arc};

const MAX_BYTES: usize = 128 * 1024;
const MAX_SIDE: u32 = 256;
const INVALID_PNG: &str = "贴图须是完整的静态 PNG 图片。";

// 在 JSON 进入资料库时检查像素；已验证的快照被克隆和保存时可直接复用。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(transparent)]
pub(super) struct Texture(Arc<str>);

impl<'de> Deserialize<'de> for Texture {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let encoded = String::deserialize(deserializer)?;
        validate(&encoded).map_err(D::Error::custom)?;
        Ok(Self(encoded.into()))
    }
}

fn validate(encoded: &str) -> Result<(), &'static str> {
    if encoded.len() > MAX_BYTES.div_ceil(3) * 4 {
        return Err("每张 PNG 贴图最大为 128 KiB。");
    }
    let bytes = STANDARD.decode(encoded).map_err(|_| "PNG 贴图须使用标准 Base64 编码。")?;
    if bytes.len() > MAX_BYTES {
        return Err("每张 PNG 贴图最大为 128 KiB。");
    }
    let mut input = Cursor::new(&bytes);
    let mut decoder = png::Decoder::new_with_limits(&mut input, png::Limits { bytes: 1024 * 1024 });
    decoder.set_ignore_text_chunk(true);
    decoder.set_ignore_iccp_chunk(true);
    let header = decoder.read_header_info().map_err(|_| INVALID_PNG)?;
    if !(1..=MAX_SIDE).contains(&header.width) || !(1..=MAX_SIDE).contains(&header.height) {
        return Err("PNG 贴图的宽和高须在 1 至 256 像素之间。");
    }
    let mut reader = decoder.read_info().map_err(|_| INVALID_PNG)?;
    if reader.info().animation_control.is_some() {
        return Err(INVALID_PNG);
    }
    let mut pixels = vec![0; reader.output_buffer_size().ok_or(INVALID_PNG)?];
    reader.next_frame(&mut pixels).map_err(|_| INVALID_PNG)?;
    reader.finish().map_err(|_| INVALID_PNG)?;
    drop(reader);
    if input.position() != bytes.len() as u64 {
        return Err(INVALID_PNG);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ball_design::{apply_motion_only, apply_to_settings, parse, parse_generated, save_to_library, BallDesign, FORMAT, TEXTURE_FILE_LIMIT};
    use serde_json::{json, Value};

    fn png(width: u32, animated: bool) -> Vec<u8> {
        let mut bytes = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut bytes, width, 2);
            encoder.set_color(png::ColorType::Rgba);
            if animated { encoder.set_animated(1, 0).unwrap(); }
            let mut writer = encoder.write_header().unwrap();
            writer.write_image_data(&vec![128; (width * 2 * 4) as usize]).unwrap();
            writer.finish().unwrap();
        }
        bytes
    }

    fn document() -> Value {
        json!({
            "format":FORMAT,"version":2,"name":"花瓣贴图",
            "layers":[{"id":"petal","geometry":{"kind":"image","x":8,"y":13,"width":15,"height":16,"png":STANDARD.encode(png(2, false))}}],
            "states":{"idle":{"tracks":[{"layerId":"petal","property":"opacity","durationMs":3000,"keyframes":[{"offset":0,"value":0.2},{"offset":1,"value":1}]}]}}
        })
    }

    fn read(value: &Value) -> Result<BallDesign, String> { parse(&serde_json::to_vec(value).unwrap()) }

    #[test]
    fn v2_texture_round_trips_and_keeps_version_and_size_boundaries() {
        let art = document();
        let design = read(&art).unwrap();
        assert_eq!(parse(&serde_json::to_vec_pretty(&design).unwrap()).unwrap(), design);
        assert!(parse_generated(&serde_json::to_vec(&art).unwrap()).is_err());
        let mut larger = serde_json::to_vec(&art).unwrap();
        larger.resize(TEXTURE_FILE_LIMIT, b' ');
        assert_eq!(parse(&larger).unwrap(), design);
        larger.push(b' ');
        assert!(parse(&larger).unwrap_err().contains("256 KiB"));

        let mut wrong_version = art.clone();
        wrong_version["version"] = json!(1);
        assert!(read(&wrong_version).unwrap_err().contains("需要 v2"));
        for (key, value) in [("paint", json!({"type":"solid","color":"#112233"})), ("stroke", json!({"color":"#112233","width":1}))] {
            let mut invalid = art.clone();
            invalid["layers"][0][key] = value;
            assert!(read(&invalid).unwrap_err().contains("移除 paint 和 stroke"));
        }
        let mut invalid = art;
        invalid["states"]["idle"]["tracks"][0]["property"] = json!("color");
        assert!(read(&invalid).unwrap_err().contains("纯色"));
    }

    #[test]
    fn rejects_bad_pixels_truncated_trailing_animated_and_oversized_textures() {
        let valid = png(2, false);
        let mut trailing = valid.clone();
        trailing.push(1);
        let mut broken = valid.clone();
        let idat = broken.windows(4).position(|word| word == b"IDAT").unwrap();
        broken[idat + 5] ^= 1;
        for encoded in [
            "https://example.invalid/a.png".into(), format!("data:image/png;base64,{}", STANDARD.encode(&valid)),
            STANDARD.encode(&valid[..valid.len() - 1]), STANDARD.encode(b"<svg/>"), STANDARD.encode(broken),
            STANDARD.encode(trailing), STANDARD.encode(png(2, true)), STANDARD.encode(png(257, false)),
            STANDARD.encode(vec![0; MAX_BYTES + 1]),
        ] {
            let mut value = document();
            value["layers"][0]["geometry"]["png"] = json!(encoded);
            assert!(read(&value).is_err());
        }
        assert!(validate(&STANDARD.encode(png(256, false))).is_ok());
    }

    #[test]
    fn v2_mixes_apply_round_trip_and_restore_the_link_or_builtin() {
        let mut settings = crate::storage::AppData::default().settings;
        let builtin = json!({"format":FORMAT,"version":1,"name":"当前球面","layers":[]});
        let mut saved = builtin.clone();
        saved["name"] = json!("我的底面");
        save_to_library(&mut settings, "saved".into(), read(&saved).unwrap()).unwrap();
        for (base, expected_id) in [(builtin, None), (saved, Some("saved"))] {
            apply_to_settings(&mut settings, expected_id.map(str::to_owned), None).unwrap();
            let mut mixed = base.clone();
            mixed["motionMix"] = json!({"effects":[{"id":"petal","design":document()}],"defaultEffect":"petal"});
            assert!(read(&mixed).unwrap_err().contains("外层"));
            mixed["version"] = json!(2);
            let design = read(&mixed).unwrap();
            assert_eq!(parse(&serde_json::to_vec(&design).unwrap()).unwrap(), design);
            assert!(apply_motion_only(&mut settings, None, Some(design)).unwrap());
            mixed.as_object_mut().unwrap().remove("motionMix");
            apply_motion_only(&mut settings, None, Some(read(&mixed).unwrap())).unwrap();
            assert_eq!(settings.active_ball_design.as_ref().map(|active| active.id.as_deref().unwrap()), expected_id);
            if let Some(active) = &settings.active_ball_design { assert_eq!(active.design, read(&base).unwrap()); }
        }
    }
}
