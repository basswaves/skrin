//! What is inside each file on Android, where no ffprobe can run: Android's
//! own `MediaExtractor` reads the container (`FactsPlugin.kt`), and this turns
//! what it reports into the same [`MediaDetails`] ffprobe fills on a computer,
//! so the detail page's badges come from the same place on every system.
//!
//! **Only what was read.** The extractor reports less than ffprobe (the table
//! in notes/PORTING-ANDROID.md, "What MediaExtractor reads"): no track names,
//! no DTS-HD MA from HRA, a frame rate only from some readers. Atmos inside
//! TrueHD, and E-AC-3's outside MP4, are read from the first bytes of the
//! track the reader keeps (`object_audio.rs`), since its formats say neither. A fact it does not report stays empty, and the page shows no badge
//! for it — never a value worked out from the name or filled in as likely.
//!
//! Two things are read from the picture's own bytes, because the extractor
//! does not name them: the bit depth, from the sequence parameter set in the
//! codec setup (`csd-0`), and HDR10+, from the SEI of the first picture.

#![cfg_attr(not(target_os = "android"), allow(dead_code))]

use crate::probe::{Audio, DolbyVision, MediaDetails, Subtitle, Transfer, Video};
use serde::Deserialize;

/// One track as the plugin reports it: the `MediaFormat` keys that were there.
#[derive(Deserialize, Default, Debug)]
pub(crate) struct RawTrack {
    #[serde(default)]
    mime: String,
    language: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
    #[serde(rename = "sar-width")]
    sar_width: Option<u32>,
    #[serde(rename = "sar-height")]
    sar_height: Option<u32>,
    profile: Option<i64>,
    level: Option<i64>,
    #[serde(rename = "color-transfer")]
    color_transfer: Option<i64>,
    #[serde(rename = "frame-rate")]
    frame_rate: Option<f64>,
    #[serde(rename = "durationUs")]
    duration_us: Option<i64>,
    #[serde(rename = "channel-count")]
    channel_count: Option<u32>,
    #[serde(rename = "channel-mask")]
    channel_mask: Option<i64>,
    #[serde(rename = "aac-profile")]
    aac_profile: Option<i64>,
    #[serde(rename = "pcm-encoding")]
    pcm_encoding: Option<i64>,
    #[serde(rename = "is-default")]
    is_default: Option<i64>,
    #[serde(rename = "is-forced-subtitle")]
    is_forced: Option<i64>,
    #[serde(rename = "hdr-static-info")]
    hdr_static_info: Option<String>,
    #[serde(rename = "hdr10-plus-info")]
    hdr10_plus_info: Option<String>,
    #[serde(rename = "csd-0")]
    csd0: Option<String>,
    /// The start of a TrueHD or E-AC-3 track, base64: where Atmos is told
    /// (object_audio.rs), since Media3's readers do not say.
    sample: Option<String>,
    /// Media3's: the container's type (`video/x-matroska`…).
    container: Option<String>,
    /// Media3's RFC 6381 codec string: `hvc1.2.4.L153.B0`, `dvhe.08.06`, `mp4a.40.2`.
    codecs: Option<String>,
    /// The track's name in the file.
    label: Option<String>,
    #[serde(rename = "bit-depth")]
    bit_depth: Option<u8>,
    #[serde(rename = "role-flags")]
    role_flags: Option<i64>,
    /// Width over height of one pixel, as the container states it (its
    /// spec's square when it states none).
    #[serde(rename = "pixel-ratio")]
    pixel_ratio: Option<f64>,
}

/// The plugin's whole answer for one file.
#[derive(Deserialize, Default, Debug)]
pub(crate) struct RawFacts {
    /// Which of Android's readers took the file (MediaExtractor, Android 8 and later).
    reader: Option<String>,
    /// The file's length, from Media3's seek map.
    #[serde(rename = "durationUs")]
    duration_us: Option<i64>,
    #[serde(default)]
    tracks: Vec<RawTrack>,
    /// The start of the main picture's first sample, base64.
    #[serde(rename = "firstSample")]
    first_sample: Option<String>,
}

// MediaCodecInfo.CodecProfileLevel's numbers, as Android reports a track's profile.
const HEVC_MAIN: i64 = 0x1;
const HEVC_MAIN10: i64 = 0x2;
const HEVC_MAIN_STILL: i64 = 0x4;
const HEVC_MAIN10_HDR10: i64 = 0x1000;
const HEVC_MAIN10_HDR10_PLUS: i64 = 0x2000;
const VP9_HDR10_PLUS: [i64; 2] = [0x4000, 0x8000];
const AV1_HDR10_PLUS: i64 = 0x2000;
// Media3's C.ROLE_FLAG_COMMENTARY and C.ROLE_FLAG_DESCRIBES_MUSIC_AND_SOUND.
const ROLE_COMMENTARY: i64 = 1 << 3;
const ROLE_DESCRIBES_SOUND: i64 = 1 << 10;
// MediaFormat's (and Media3's) colour transfer numbers.
const TRANSFER_ST2084: i64 = 6;
const TRANSFER_HLG: i64 = 7;

/// [`RawFacts`] as the details ffprobe would have given, as far as they were
/// read. `size` is the file's length, for the overall bit rate.
pub(crate) fn details_from(raw: &RawFacts, size: Option<u64>) -> MediaDetails {
    let duration_us = raw
        .duration_us
        .or_else(|| raw.tracks.iter().filter_map(|t| t.duration_us).max())
        .filter(|d| *d > 0);
    let duration_secs = duration_us.map(|d| d as f64 / 1_000_000.0);
    let video = raw
        .tracks
        .iter()
        .position(|t| t.mime.starts_with("video/"))
        .map(|i| video_from(raw, i));
    MediaDetails {
        container: raw
            .reader
            .as_deref()
            .or_else(|| raw.tracks.iter().find_map(|t| t.container.as_deref()))
            .and_then(container_name)
            .map(str::to_string),
        duration_secs,
        // What ffprobe gives for a Matroska file too: the length over the time.
        bit_rate: match (size, duration_secs) {
            (Some(bytes), Some(secs)) if secs > 0.0 => Some((bytes as f64 * 8.0 / secs) as u64),
            _ => None,
        },
        video,
        audio: raw.tracks.iter().filter(|t| t.mime.starts_with("audio/")).map(audio_from).collect(),
        subtitles: raw.tracks.iter().filter_map(subtitle_from).collect(),
        late: false,
    }
}

fn container_name(reader: &str) -> Option<&'static str> {
    Some(match reader {
        "MatroskaExtractor" | "video/x-matroska" | "audio/x-matroska" | "video/webm" | "audio/webm" => {
            "matroska,webm"
        }
        "MPEG4Extractor" | "video/mp4" | "audio/mp4" => "mov,mp4,m4a,3gp,3g2,mj2",
        "MPEG2TSExtractor" | "video/mp2t" => "mpegts",
        "MPEG2PSExtractor" => "mpeg",
        "AVIExtractor" => "avi",
        "OggExtractor" => "ogg",
        _ => return None,
    })
}

fn video_from(raw: &RawFacts, index: usize) -> Video {
    let t = &raw.tracks[index];
    // A Dolby Vision track names its own codec only through its profile.
    let dolby_vision = raw
        .tracks
        .iter()
        .find(|t| t.mime == "video/dolby-vision")
        .and_then(dolby_vision_from);
    let codec = match t.mime.as_str() {
        "video/dolby-vision" => match dolby_vision.as_ref().map(|dv| dv.profile) {
            Some(0 | 1 | 9) => "h264",
            Some(10) => "av1",
            _ => "hevc",
        }
        .to_string(),
        mime => codec_name(mime),
    };
    let codecs = Codecs::parse(t.codecs.as_deref());
    let csd = t.csd0.as_deref().and_then(decode64);
    let sample = raw.first_sample.as_deref().and_then(decode64);
    // Media3's own figure only where it reads it from the picture's setup:
    // for VP9 it said 8 for a 10-bit file whose container states none.
    let bit_depth = t
        .bit_depth
        .filter(|d| (8..=16).contains(d) && matches!(codec.as_str(), "hevc" | "h264" | "av1"))
        .or_else(|| csd.as_deref()
        .and_then(|c| match codec.as_str() {
            "hevc" => hevc_bit_depth(c),
            "h264" => avc_bit_depth(c),
            _ => None,
        })
        .or_else(|| profile_bit_depth(&codec, t.profile?)))
        .or(codecs.bit_depth)
        .or_else(|| codecs.profile.and_then(|p| profile_bit_depth(&codec, p)));
    let width = t.width.unwrap_or(0);
    let height = t.height.unwrap_or(0);
    // The container's mastering and light levels; where it has none, the
    // picture's own SEI (where x265 writes them, and ffprobe reads them).
    let sei = sample.as_deref().filter(|_| codec == "hevc").map(sei_facts).unwrap_or_default();
    let static_info = t
        .hdr_static_info
        .as_deref()
        .and_then(decode64)
        .and_then(|b| static_info(&b))
        .or_else(|| (sei.peak_nits.is_some() || sei.max_cll.is_some()).then_some((sei.peak_nits, sei.max_cll, sei.max_fall)));
    let hdr10_plus = t.hdr10_plus_info.is_some()
        || matches!((codec.as_str(), t.profile), ("hevc", Some(HEVC_MAIN10_HDR10_PLUS)))
        || matches!((codec.as_str(), t.profile), ("av1", Some(AV1_HDR10_PLUS)))
        || (codec == "vp9" && t.profile.is_some_and(|p| VP9_HDR10_PLUS.contains(&p)))
        || sei.hdr10_plus;
    Video {
        stream_index: Some(index as u32),
        profile: t.profile.or(codecs.profile).and_then(|p| profile_name(&codec, p)).map(str::to_string),
        codec,
        width,
        height,
        bit_depth,
        // Media3 does not say it; no badge rather than a guess.
        chroma: None,
        frame_rate: t.frame_rate.filter(|r| *r > 0.0).map(snap_rate),
        interlaced: false,
        // Only where the file states its pixels' shape; square is not assumed.
        aspect_ratio: match (t.sar_width, t.sar_height, t.pixel_ratio) {
            _ if height == 0 => None,
            (Some(sw), Some(sh), _) if sw > 0 && sh > 0 => {
                Some(width as f64 * sw as f64 / (height as f64 * sh as f64))
            }
            (_, _, Some(ratio)) if ratio > 0.0 => Some(width as f64 * ratio / height as f64),
            _ => None,
        },
        transfer: match t.color_transfer {
            Some(TRANSFER_ST2084) => Transfer::Pq,
            Some(TRANSFER_HLG) => Transfer::Hlg,
            _ => Transfer::Sdr,
        },
        hdr10_plus,
        hdr10_plus_metadata: None,
        dolby_vision,
        mastering_peak_nits: static_info.and_then(|s| s.0),
        max_cll: static_info.and_then(|s| s.1),
        max_fall: static_info.and_then(|s| s.2),
        stereo: None,
    }
}

/// The position of a profile's or level's single bit: Android numbers Dolby
/// Vision's profiles 0–10 and levels 1–13 as 1 << n.
fn bit_number(value: i64) -> Option<u8> {
    (value > 0 && value.count_ones() == 1).then(|| value.trailing_zeros() as u8)
}

fn dolby_vision_from(t: &RawTrack) -> Option<DolbyVision> {
    // Media3 names them in the codec string (`dvhe.08.06`); MediaExtractor as bits.
    let (profile, level) = match dolby_vision_codecs(t.codecs.as_deref()) {
        Some(pl) => pl,
        None => (bit_number(t.profile?)?, t.level.and_then(bit_number).map(|n| n + 1)),
    };
    Some(DolbyVision {
        profile,
        level,
        // The base layer's compatibility is in the configuration record, which
        // the extractor does not pass on.
        compatibility: None,
        enhancement_layer: None,
        metadata: None,
    })
}

/// `dvhe.08.06` → profile 8, level 6.
fn dolby_vision_codecs(codecs: Option<&str>) -> Option<(u8, Option<u8>)> {
    let mut parts = codecs?.split('.');
    if !matches!(parts.next()?, "dvhe" | "dvh1" | "dvav" | "dva1" | "dav1") {
        return None;
    }
    let profile = parts.next()?.parse().ok()?;
    Some((profile, parts.next().and_then(|l| l.parse().ok())))
}

/// What an RFC 6381 codec string says, in Android's profile numbers so the
/// same names apply.
#[derive(Default)]
struct Codecs {
    profile: Option<i64>,
    bit_depth: Option<u8>,
}

impl Codecs {
    fn parse(codecs: Option<&str>) -> Self {
        let Some(codecs) = codecs else { return Self::default() };
        let parts: Vec<&str> = codecs.split('.').collect();
        let field = |i: usize| parts.get(i).copied().unwrap_or("");
        match field(0) {
            "hvc1" | "hev1" => Self {
                profile: match field(1).trim_start_matches(['A', 'B', 'C']).parse::<u8>().ok() {
                    Some(1) => Some(HEVC_MAIN),
                    Some(2) => Some(HEVC_MAIN10),
                    Some(3) => Some(HEVC_MAIN_STILL),
                    _ => None,
                },
                bit_depth: None,
            },
            "avc1" | "avc3" => {
                let hex = field(1);
                let byte = |i: usize| hex.get(i..i + 2).and_then(|b| u8::from_str_radix(b, 16).ok());
                Self {
                    profile: match (byte(0), byte(2)) {
                        (Some(66), _) if byte(2).is_some_and(|c| c & 0x40 != 0) => Some(0x10000),
                        (Some(66), _) => Some(0x1),
                        (Some(77), _) => Some(0x2),
                        (Some(88), _) => Some(0x4),
                        (Some(100), _) => Some(0x8),
                        (Some(110), _) => Some(0x10),
                        (Some(122), _) => Some(0x20),
                        (Some(244), _) => Some(0x40),
                        _ => None,
                    },
                    bit_depth: None,
                }
            }
            // av01.P.LLT.DD…, vp09.PP.LL.DD…: the bit depth is written in the string.
            "av01" => Self {
                profile: (field(1) == "0").then_some(0x2),
                bit_depth: field(3).parse().ok(),
            },
            "vp09" => Self {
                profile: match field(1) {
                    "00" => Some(0x1),
                    "01" => Some(0x2),
                    "02" => Some(0x4),
                    "03" => Some(0x8),
                    _ => None,
                },
                bit_depth: field(3).parse().ok(),
            },
            "mp4a" if field(1) == "40" => Self { profile: field(2).parse().ok(), bit_depth: None },
            _ => Self::default(),
        }
    }
}

fn codec_name(mime: &str) -> String {
    match mime {
        "video/hevc" => "hevc",
        "video/avc" => "h264",
        "video/av01" => "av1",
        "video/x-vnd.on2.vp9" => "vp9",
        "video/x-vnd.on2.vp8" => "vp8",
        "video/mpeg2" => "mpeg2video",
        "video/mp4v-es" => "mpeg4",
        "video/3gpp" => "h263",
        "video/wvc1" | "video/vc1" => "vc1",
        other => return other.trim_start_matches("video/").to_string(),
    }
    .to_string()
}

/// ffprobe's names for the profiles Android reports.
fn profile_name(codec: &str, p: i64) -> Option<&'static str> {
    Some(match (codec, p) {
        ("hevc", HEVC_MAIN) => "Main",
        ("hevc", HEVC_MAIN10 | HEVC_MAIN10_HDR10 | HEVC_MAIN10_HDR10_PLUS) => "Main 10",
        ("hevc", HEVC_MAIN_STILL) => "Main Still Picture",
        ("h264", 0x1) => "Baseline",
        ("h264", 0x10000) => "Constrained Baseline",
        ("h264", 0x2) => "Main",
        ("h264", 0x4) => "Extended",
        ("h264", 0x8 | 0x80000) => "High",
        ("h264", 0x10) => "High 10",
        ("h264", 0x20) => "High 4:2:2",
        ("h264", 0x40) => "High 4:4:4 Predictive",
        ("av1", 0x1 | 0x2 | 0x1000 | 0x2000) => "Main",
        ("vp9", 0x1) => "Profile 0",
        ("vp9", 0x2) => "Profile 1",
        ("vp9", 0x4 | 0x1000 | 0x4000) => "Profile 2",
        ("vp9", 0x8 | 0x2000 | 0x8000) => "Profile 3",
        _ => return None,
    })
}

/// Where the profile alone fixes the bit depth (AV1's Main 8, VP9's profiles
/// 0 and 1, HEVC's Main). Main 10 allows 8 bits too, so it says nothing here.
fn profile_bit_depth(codec: &str, p: i64) -> Option<u8> {
    match (codec, p) {
        ("hevc", HEVC_MAIN) => Some(8),
        ("av1", 0x1) => Some(8),
        ("vp9", 0x1 | 0x2) => Some(8),
        ("h264", 0x1 | 0x2 | 0x4 | 0x8 | 0x10000 | 0x80000) => Some(8),
        _ => None,
    }
}

/// A rate a reader rounded to a few decimals, put back on the standard one
/// it is within a thousandth of (24000/1001 rather than 23.976).
fn snap_rate(r: f64) -> f64 {
    for base in [24.0, 30.0, 60.0, 120.0] {
        let ntsc = base * 1000.0 / 1001.0;
        if (r - ntsc).abs() < 0.001 {
            return ntsc;
        }
    }
    r
}

/// Whether the track's kept start says Atmos. No bytes, or none that could
/// be read, is no: the badge is left off, as ffprobe leaves the profile.
fn atmos_in(t: &RawTrack, check: fn(&[u8]) -> Option<bool>) -> bool {
    t.sample.as_deref().and_then(decode64).and_then(|b| check(&b)) == Some(true)
}

fn audio_from(t: &RawTrack) -> Audio {
    let (codec, profile): (String, Option<&str>) = match t.mime.as_str() {
        "audio/mp4a-latm" => (
            "aac".into(),
            match t.aac_profile.or(Codecs::parse(t.codecs.as_deref()).profile) {
                Some(2) => Some("LC"),
                Some(5) => Some("HE-AAC"),
                Some(29) => Some("HE-AACv2"),
                _ => None,
            },
        ),
        "audio/ac3" => ("ac3".into(), None),
        // Atmos (JOC) from the frames themselves where the reader kept some.
        "audio/eac3" => (
            "eac3".into(),
            atmos_in(t, crate::object_audio::eac3_atmos).then_some("Dolby Digital Plus + Dolby Atmos"),
        ),
        // The reader found the Atmos (JOC) extension itself.
        "audio/eac3-joc" => ("eac3".into(), Some("Dolby Digital Plus + Dolby Atmos")),
        "audio/ac4" => ("ac4".into(), None),
        "audio/true-hd" => (
            "truehd".into(),
            atmos_in(t, crate::object_audio::truehd_atmos).then_some("Dolby TrueHD + Dolby Atmos"),
        ),
        "audio/vnd.dts" => ("dts".into(), None),
        // HD, but not which: Master Audio and High Resolution share the type.
        "audio/vnd.dts.hd" => ("dts".into(), Some("DTS-HD")),
        "audio/vnd.dts.uhd" => ("dts".into(), Some("DTS-UHD")),
        "audio/flac" => ("flac".into(), None),
        "audio/alac" => ("alac".into(), None),
        "audio/opus" => ("opus".into(), None),
        "audio/vorbis" => ("vorbis".into(), None),
        "audio/mpeg" => ("mp3".into(), None),
        "audio/mpeg-L2" => ("mp2".into(), None),
        "audio/raw" => (
            match t.pcm_encoding {
                Some(3) => "pcm_u8",
                Some(4) => "pcm_f32le",
                Some(21) => "pcm_s24le",
                Some(22) => "pcm_s32le",
                // ENCODING_PCM_16BIT, and Android's default when none is given.
                _ => "pcm_s16le",
            }
            .into(),
            None,
        ),
        other => (other.trim_start_matches("audio/").to_string(), None),
    };
    Audio {
        codec,
        profile: profile.map(str::to_string),
        channels: t.channel_count.filter(|c| *c > 0),
        layout: t.channel_mask.and_then(layout_from_mask),
        language: language(t),
        title: t.label.clone().filter(|l| !l.is_empty()),
        default: t.is_default == Some(1),
        commentary: t.role_flags.is_some_and(|r| r & ROLE_COMMENTARY != 0),
    }
}

/// `5.1`, `7.1`, `stereo`… from Android's channel mask (AudioFormat.CHANNEL_OUT_*).
fn layout_from_mask(mask: i64) -> Option<String> {
    const LFE: i64 = 0x20;
    match mask {
        0x4 | 0x10 => return Some("mono".into()),
        0xC => return Some("stereo".into()),
        _ => {}
    }
    let all = (mask & !0x3).count_ones();
    if all == 0 {
        return None;
    }
    let lfe = u32::from(mask & LFE != 0);
    Some(format!("{}.{}", all - lfe, lfe))
}

fn language(t: &RawTrack) -> Option<String> {
    t.language.clone().filter(|l| !l.is_empty() && l != "und")
}

fn subtitle_from(t: &RawTrack) -> Option<Subtitle> {
    let codec = match t.mime.as_str() {
        "application/x-subrip" => "subrip",
        "text/vtt" => "webvtt",
        "text/x-ssa" => "ass",
        "application/pgs" => "hdmv_pgs_subtitle",
        "application/dvbsubs" => "dvb_subtitle",
        "application/vobsub" => "dvd_subtitle",
        "text/3gpp-tt" => "mov_text",
        _ if t.mime.starts_with("text/") => t.mime.trim_start_matches("text/"),
        _ => return None,
    };
    Some(Subtitle {
        codec: codec.to_string(),
        language: language(t),
        title: t.label.clone().filter(|l| !l.is_empty()),
        default: t.is_default == Some(1),
        forced: t.is_forced == Some(1),
        hearing_impaired: t.role_flags.is_some_and(|r| r & ROLE_DESCRIBES_SOUND != 0),
    })
}

/// Standard base64, as Android's `Base64.NO_WRAP` writes it.
fn decode64(text: &str) -> Option<Vec<u8>> {
    let value = |c: u8| -> Option<u32> {
        Some(match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        } as u32)
    };
    let text = text.trim_end_matches('=').as_bytes();
    let mut out = Vec::with_capacity(text.len() * 3 / 4);
    for chunk in text.chunks(4) {
        let mut n = 0u32;
        for (i, &c) in chunk.iter().enumerate() {
            n |= value(c)? << (18 - 6 * i);
        }
        let bytes = n.to_be_bytes();
        out.extend_from_slice(&bytes[1..chunk.len()]);
    }
    Some(out)
}

/// Android's HDR static info (CTA-861.3 type 1, little-endian): the mastering
/// display's peak in nits, MaxCLL, MaxFALL. A zero is "not given".
fn static_info(b: &[u8]) -> Option<(Option<f64>, Option<u32>, Option<u32>)> {
    if b.len() < 25 || b[0] != 0 {
        return None;
    }
    let at = |i: usize| u16::from_le_bytes([b[i], b[i + 1]]);
    let nonzero = |v: u16| (v > 0).then_some(v);
    Some((
        nonzero(at(17)).map(f64::from),
        nonzero(at(21)).map(u32::from),
        nonzero(at(23)).map(u32::from),
    ))
}

// ---- the picture's own bytes -------------------------------------------------

/// The NAL units of an Annex B stream (start codes), or of a length-prefixed
/// one (four-byte lengths), whichever this is.
fn nal_units(data: &[u8]) -> Vec<&[u8]> {
    let annex_b = data.starts_with(&[0, 0, 1]) || data.starts_with(&[0, 0, 0, 1]);
    let mut units = Vec::new();
    if annex_b {
        let mut starts = Vec::new();
        let mut i = 0;
        while i + 3 <= data.len() {
            if data[i] == 0 && data[i + 1] == 0 && data[i + 2] == 1 {
                starts.push(i + 3);
                i += 3;
            } else {
                i += 1;
            }
        }
        for (n, &start) in starts.iter().enumerate() {
            let mut end = starts.get(n + 1).map_or(data.len(), |next| next - 3);
            while end > start && data[end - 1] == 0 {
                end -= 1;
            }
            units.push(&data[start..end]);
        }
    } else {
        let mut i = 0;
        while i + 4 <= data.len() {
            let len = u32::from_be_bytes([data[i], data[i + 1], data[i + 2], data[i + 3]]) as usize;
            let end = (i + 4).saturating_add(len).min(data.len());
            units.push(&data[i + 4..end]);
            i = end;
        }
    }
    units
}

/// A NAL unit's payload with the emulation-prevention bytes taken out.
fn unescape(nal: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(nal.len());
    let mut zeros = 0;
    for &b in nal {
        if zeros >= 2 && b == 3 {
            zeros = 0;
            continue;
        }
        zeros = if b == 0 { zeros + 1 } else { 0 };
        out.push(b);
    }
    out
}

struct Bits<'a> {
    data: &'a [u8],
    pos: usize,
}

impl Bits<'_> {
    fn bit(&mut self) -> Option<u32> {
        let byte = self.data.get(self.pos / 8)?;
        let b = (byte >> (7 - self.pos % 8)) & 1;
        self.pos += 1;
        Some(u32::from(b))
    }
    fn bits(&mut self, n: usize) -> Option<u32> {
        (0..n).try_fold(0, |v, _| Some((v << 1) | self.bit()?))
    }
    fn skip(&mut self, n: usize) -> Option<()> {
        self.pos += n;
        (self.pos <= self.data.len() * 8).then_some(())
    }
    fn ue(&mut self) -> Option<u32> {
        let mut zeros = 0;
        while self.bit()? == 0 {
            zeros += 1;
            if zeros > 31 {
                return None;
            }
        }
        Some((1u32 << zeros) - 1 + self.bits(zeros)?)
    }
}

/// The luma bit depth from HEVC's codec setup: its SPS (Annex B, as Android
/// gives it), or an `hvcC` record.
fn hevc_bit_depth(csd: &[u8]) -> Option<u8> {
    if csd.first() == Some(&1) && csd.len() > 22 {
        return Some((csd[17] & 0x7) + 8);
    }
    let sps = nal_units(csd).into_iter().find(|n| n.first().map(|b| (b >> 1) & 0x3f) == Some(33))?;
    let rbsp = unescape(sps.get(2..)?);
    let mut r = Bits { data: &rbsp, pos: 0 };
    r.skip(4)?;
    let sub_layers = r.bits(3)? as usize;
    r.skip(1)?;
    r.skip(96)?; // general profile, tier and level
    let mut present = Vec::new();
    for _ in 0..sub_layers {
        present.push((r.bit()?, r.bit()?));
    }
    if sub_layers > 0 {
        r.skip(2 * (8 - sub_layers))?;
    }
    for (profile, level) in present {
        r.skip(if profile == 1 { 88 } else { 0 } + if level == 1 { 8 } else { 0 })?;
    }
    r.ue()?; // sps id
    if r.ue()? == 3 {
        r.skip(1)?;
    }
    r.ue()?;
    r.ue()?; // width, height
    if r.bit()? == 1 {
        for _ in 0..4 {
            r.ue()?;
        }
    }
    u8::try_from(r.ue()? + 8).ok().filter(|d| *d <= 16)
}

/// The luma bit depth from H.264's SPS: only the high profiles write it; the
/// others are 8-bit by definition.
fn avc_bit_depth(csd: &[u8]) -> Option<u8> {
    let sps = nal_units(csd).into_iter().find(|n| n.first().map(|b| b & 0x1f) == Some(7))?;
    let rbsp = unescape(sps.get(1..)?);
    let mut r = Bits { data: &rbsp, pos: 0 };
    let profile = r.bits(8)?;
    r.skip(16)?;
    r.ue()?;
    if [100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135].contains(&profile) {
        if r.ue()? == 3 {
            r.skip(1)?;
        }
        u8::try_from(r.ue()? + 8).ok().filter(|d| *d <= 16)
    } else {
        Some(8)
    }
}

/// What an HEVC picture's prefix SEI messages say.
#[derive(Default, Debug, PartialEq)]
struct SeiFacts {
    /// An ITU-T T.35 message from Samsung (country 0xB5, provider 0x003C,
    /// oriented code 1, application 4) — the same test ffmpeg makes.
    hdr10_plus: bool,
    /// Mastering display colour volume (payload 137): the peak, in nits.
    peak_nits: Option<f64>,
    /// Content light level (payload 144). A zero is "not given".
    max_cll: Option<u32>,
    max_fall: Option<u32>,
}

fn sei_facts(sample: &[u8]) -> SeiFacts {
    let mut facts = SeiFacts::default();
    for n in nal_units(sample).into_iter().filter(|n| n.first().map(|b| (b >> 1) & 0x3f) == Some(39)) {
        sei_messages(n, &mut facts);
    }
    facts
}

fn sei_messages(n: &[u8], facts: &mut SeiFacts) {
    let rbsp = unescape(n.get(2..).unwrap_or_default());
    let mut i = 0;
    while i < rbsp.len() && rbsp[i] != 0x80 {
        let mut kind = 0usize;
        while rbsp.get(i) == Some(&0xff) {
            kind += 255;
            i += 1;
        }
        kind += usize::from(*rbsp.get(i).unwrap_or(&0));
        i += 1;
        let mut size = 0usize;
        while rbsp.get(i) == Some(&0xff) {
            size += 255;
            i += 1;
        }
        size += usize::from(*rbsp.get(i).unwrap_or(&0));
        i += 1;
        let payload = rbsp.get(i..(i + size).min(rbsp.len())).unwrap_or_default();
        if kind == 4 && payload.starts_with(&[0xB5, 0x00, 0x3C, 0x00, 0x01, 0x04]) {
            facts.hdr10_plus = true;
        }
        if kind == 137 && payload.len() >= 24 {
            let peak = u32::from_be_bytes([payload[16], payload[17], payload[18], payload[19]]);
            facts.peak_nits = (peak > 0).then(|| f64::from(peak) / 10_000.0);
        }
        if kind == 144 && payload.len() >= 4 {
            let cll = u16::from_be_bytes([payload[0], payload[1]]);
            let fall = u16::from_be_bytes([payload[2], payload[3]]);
            facts.max_cll = (cll > 0).then_some(u32::from(cll));
            facts.max_fall = (fall > 0).then_some(u32::from(fall));
        }
        i += size;
    }
}

// ---- reading, on Android -------------------------------------------------------

#[cfg(target_os = "android")]
static PLUGIN: std::sync::OnceLock<tauri::plugin::PluginHandle<tauri::Wry>> = std::sync::OnceLock::new();

/// The Android half (FactsPlugin.kt), called from Rust alone. Nothing on a computer.
pub fn register(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    #[cfg(desktop)]
    return builder;
    #[cfg(mobile)]
    builder.plugin(
        tauri::plugin::Builder::<tauri::Wry>::new("facts")
            .setup(|_app, api| {
                #[cfg(target_os = "android")]
                {
                    let handle = api.register_android_plugin("com.kinema.app", "FactsPlugin")?;
                    let _ = PLUGIN.set(handle);
                }
                #[cfg(not(target_os = "android"))]
                let _ = api;
                Ok(())
            })
            .build(),
    )
}

/// One file read by the extractor. A film on a share is read over this
/// device's own link (stream.rs), as the player reads it.
#[cfg(target_os = "android")]
pub(crate) fn read(path: &str, size: Option<u64>) -> Result<MediaDetails, String> {
    let source = if crate::netshare::is_share_path(path) {
        crate::stream::address_for(path)?
    } else {
        path.to_string()
    };
    let plugin = PLUGIN.get().ok_or("the file reader is not ready")?;
    let raw: serde_json::Value = plugin
        .run_mobile_plugin("factsRead", serde_json::json!({ "source": source }))
        .map_err(|e| e.to_string())?;
    // What was read, without the bytes: the measure behind the table in
    // PORTING-ANDROID.md, and what to look at when a badge is missing.
    let mut shown = raw.clone();
    if let Some(o) = shown.as_object_mut() {
        o.remove("firstSample");
    }
    if let Some(tracks) = shown.get_mut("tracks").and_then(|t| t.as_array_mut()) {
        for t in tracks.iter_mut().filter_map(|t| t.as_object_mut()) {
            t.remove("csd-0");
            t.remove("sample");
            t.remove("csd-2");
        }
    }
    crate::log!("probe: extractor read {shown}");
    let raw: RawFacts = serde_json::from_value(raw).map_err(|e| e.to_string())?;
    Ok(details_from(&raw, size))
}

/// The scan's examining step on Android: every file that needs it, one at a
/// time on the plugin's background thread, waiting while a film plays or
/// Skrin is behind (`jobs::wait_for_turn`), as on the desktop.
#[cfg(target_os = "android")]
pub(crate) async fn probe_library(app: tauri::AppHandle) -> Result<crate::probe::ProbeReport, String> {
    use crate::library::Db;
    use crate::probe::{pending, save, ProbeProgress, ProbeReport, PROGRESS_EVENT};
    use crate::util::to_string_err;
    use std::path::Path;
    use tauri::{Emitter, Manager};

    let Some(running) = app.state::<crate::jobs::Jobs>().try_start(crate::jobs::Job::Probe) else {
        return Ok(ProbeReport::default());
    };
    let files = {
        let db = app.state::<Db>();
        let conn = db.0.lock().map_err(to_string_err)?;
        pending(&conn).map_err(to_string_err)?
    };
    if files.is_empty() {
        return Ok(ProbeReport::default());
    }
    crate::jobs::off_main_background(move || {
        let _running = running;
        let started = std::time::Instant::now();
        let total = files.len();
        let mut report = ProbeReport::default();
        for (done, file) in files.iter().enumerate() {
            crate::jobs::wait_for_turn();
            let _ = app.emit(PROGRESS_EVENT, ProbeProgress { done, total });
            let share = crate::netshare::is_share_path(&file.path);
            let path = crate::disc::readable(Path::new(&file.path));
            // Offline right now (a drive unplugged): left for the next scan.
            if !share && !path.is_file() {
                continue;
            }
            let result = read(&path.to_string_lossy(), u64::try_from(file.size).ok());
            match &result {
                Ok(_) => report.read += 1,
                Err(e) => {
                    crate::log!("probe: could not read file {}: {e}", file.id);
                    // A share that did not answer is not a file that cannot be read.
                    if share {
                        continue;
                    }
                    report.add_failed(&file.path);
                }
            }
            let db = app.state::<Db>();
            let conn = db.0.lock().map_err(to_string_err)?;
            save(&conn, file, &result).map_err(to_string_err)?;
        }
        crate::log!(
            "probe: read {} file(s) with the extractor, {} failed, in {:.1}s",
            report.read,
            report.failed,
            started.elapsed().as_secs_f64()
        );
        Ok(report)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn b64(bytes: &[u8]) -> String {
        const ABC: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut out = String::new();
        for chunk in bytes.chunks(3) {
            let n = chunk.iter().enumerate().fold(0u32, |n, (i, &b)| n | u32::from(b) << (16 - 8 * i));
            for i in 0..=chunk.len() {
                out.push(ABC[(n >> (18 - 6 * i) & 63) as usize] as char);
            }
        }
        out
    }

    fn has_hdr10_plus_sei(sample: &[u8]) -> bool {
        sei_facts(sample).hdr10_plus
    }

    fn facts(json: serde_json::Value) -> MediaDetails {
        let raw: RawFacts = serde_json::from_value(json).unwrap();
        details_from(&raw, Some(10_000_000))
    }

    /// The SPS x265 writes for a 10-bit Main 10 picture, 3840×2160 (Annex B,
    /// with the VPS before it), from a clip made with ffmpeg.
    const HEVC_10BIT_CSD: &str = "AAAAAUABDAH//wIgAAADAJAAAAMAAAMAlpWUCQAAAAFCAQECIAAAAwCQAAADAAADAJagAeAgAhxNllZUpMLwFoCAAAH0gAAu4AQAAAABRAHAc8GJ";

    #[test]
    fn an_hdr10_film_reads_as_hdr10_with_its_mastering_and_light_levels() {
        // 1000 nits peak, MaxCLL 1000, MaxFALL 400.
        let mut info = vec![0u8; 25];
        info[17..19].copy_from_slice(&1000u16.to_le_bytes());
        info[21..23].copy_from_slice(&1000u16.to_le_bytes());
        info[23..25].copy_from_slice(&400u16.to_le_bytes());
        let d = facts(serde_json::json!({
            "reader": "MatroskaExtractor",
            "tracks": [{
                "mime": "video/hevc", "width": 3840, "height": 2160, "profile": 4096,
                "color-transfer": 6, "durationUs": 5_000_000, "hdr-static-info": b64(&info),
                "csd-0": HEVC_10BIT_CSD,
            }]
        }));
        let v = d.video.unwrap();
        assert_eq!(v.codec, "hevc");
        assert_eq!(v.profile.as_deref(), Some("Main 10"));
        assert_eq!(v.bit_depth, Some(10));
        assert_eq!(v.transfer, Transfer::Pq);
        assert_eq!(v.mastering_peak_nits, Some(1000.0));
        assert_eq!((v.max_cll, v.max_fall), (Some(1000), Some(400)));
        assert!(!v.hdr10_plus);
        assert_eq!(d.container.as_deref(), Some("matroska,webm"));
        assert_eq!(d.bit_rate, Some(16_000_000));
    }

    #[test]
    fn atmos_from_the_kept_start_of_a_truehd_track() {
        // An access unit with a major sync whose substream_info has the
        // 16-channel presentation's bit set (object_audio.rs).
        let unit = |info: u8| {
            let mut v = vec![0x51, 0x2A, 0, 0, 0xF8, 0x72, 0x6F, 0xBA, 0, 0, 0, 0, 0xB7, 0x52];
            v.extend_from_slice(&[0, 0, 0, 0, 0x80, 0, 0x40, info]);
            v.extend_from_slice(&[0; 16]);
            v
        };
        let d = facts(serde_json::json!({
            "tracks": [
                { "mime": "audio/true-hd", "channel-count": 8, "sample": b64(&unit(0x84)) },
                { "mime": "audio/true-hd", "channel-count": 6, "sample": b64(&unit(0x04)) },
                { "mime": "audio/true-hd", "channel-count": 8, "sample": "" },
            ]
        }));
        let profiles: Vec<_> = d.audio.iter().map(|a| a.profile.as_deref()).collect();
        assert_eq!(profiles, vec![Some("Dolby TrueHD + Dolby Atmos"), None, None]);
    }

    #[test]
    fn a_fact_the_extractor_did_not_report_stays_empty() {
        let d = facts(serde_json::json!({
            "tracks": [
                { "mime": "video/hevc", "width": 1920, "height": 1080 },
                { "mime": "audio/true-hd", "channel-count": 8 },
            ]
        }));
        let v = d.video.unwrap();
        // No profile, no setup: no bit depth, no frame rate, no shape, no HDR.
        assert_eq!((v.profile, v.bit_depth, v.frame_rate, v.aspect_ratio), (None, None, None, None));
        assert_eq!(v.transfer, Transfer::Sdr);
        assert!(v.dolby_vision.is_none() && !v.hdr10_plus);
        // TrueHD, but no Atmos: the extractor does not say.
        assert_eq!(d.audio[0].codec, "truehd");
        assert_eq!(d.audio[0].profile, None);
        assert_eq!(d.audio[0].layout, None);
        assert_eq!(d.container, None);
        assert_eq!(d.bit_rate, None);
    }

    #[test]
    fn sound_names_follow_ffprobe_and_say_only_what_was_read() {
        let d = facts(serde_json::json!({
            "tracks": [
                { "mime": "audio/eac3-joc", "channel-count": 6, "channel-mask": 0xFC, "language": "eng", "is-default": 1 },
                { "mime": "audio/eac3", "channel-count": 6, "language": "nor" },
                { "mime": "audio/vnd.dts.hd", "channel-count": 8, "channel-mask": 0x18FC },
                { "mime": "audio/mp4a-latm", "channel-count": 2, "channel-mask": 0xC, "aac-profile": 2, "language": "und" },
                { "mime": "audio/ac3", "channel-count": 1, "channel-mask": 0x10 },
            ]
        }));
        let a = &d.audio;
        assert_eq!((a[0].codec.as_str(), a[0].profile.as_deref()), ("eac3", Some("Dolby Digital Plus + Dolby Atmos")));
        assert_eq!(a[0].layout.as_deref(), Some("5.1"));
        assert_eq!(a[0].language.as_deref(), Some("eng"));
        assert!(a[0].default);
        assert_eq!((a[1].profile.as_deref(), a[1].layout.as_deref(), a[1].channels), (None, None, Some(6)));
        // HD, never "MA": the type does not tell Master Audio from High Resolution.
        assert_eq!((a[2].codec.as_str(), a[2].profile.as_deref(), a[2].layout.as_deref()), ("dts", Some("DTS-HD"), Some("7.1")));
        assert_eq!((a[3].codec.as_str(), a[3].profile.as_deref(), a[3].layout.as_deref()), ("aac", Some("LC"), Some("stereo")));
        assert_eq!(a[3].language, None);
        assert_eq!(a[4].layout.as_deref(), Some("mono"));
    }

    #[test]
    fn subtitles_keep_their_language_and_flags() {
        let d = facts(serde_json::json!({
            "tracks": [
                { "mime": "application/x-subrip", "language": "eng", "is-forced-subtitle": 1 },
                { "mime": "text/vtt", "language": "fre", "is-default": 1 },
                { "mime": "application/octet-stream" },
            ]
        }));
        assert_eq!(d.subtitles.len(), 2);
        assert_eq!((d.subtitles[0].codec.as_str(), d.subtitles[0].forced), ("subrip", true));
        assert_eq!((d.subtitles[1].language.as_deref(), d.subtitles[1].default), (Some("fre"), true));
    }

    #[test]
    fn dolby_vision_takes_its_profile_and_level_from_androids_bits() {
        let d = facts(serde_json::json!({
            "tracks": [{ "mime": "video/dolby-vision", "width": 3840, "height": 2160, "profile": 0x100, "level": 0x20, "color-transfer": 6 }]
        }));
        let v = d.video.unwrap();
        assert_eq!(v.codec, "hevc");
        let dv = v.dolby_vision.unwrap();
        assert_eq!((dv.profile, dv.level, dv.compatibility), (8, Some(6), None));
        assert!(dv.enhancement_layer.is_none());
    }

    #[test]
    fn hdr10_plus_is_read_from_the_first_pictures_sei() {
        // A prefix SEI (type 39) holding a T.35 message: Samsung, HDR10+, app version 1.
        let sei = [0x4E, 0x01, 0x04, 0x08, 0xB5, 0x00, 0x3C, 0x00, 0x01, 0x04, 0x01, 0x40, 0x80];
        let mut sample = vec![0, 0, 0, 1];
        sample.extend_from_slice(&sei);
        sample.extend_from_slice(&[0, 0, 0, 1, 0x26, 0x01, 0xAF]);
        assert!(has_hdr10_plus_sei(&sample));
        // The same, length-prefixed.
        let mut prefixed = (sei.len() as u32).to_be_bytes().to_vec();
        prefixed.extend_from_slice(&sei);
        assert!(has_hdr10_plus_sei(&prefixed));
        // A mastering-display SEI (type 137) is not HDR10+.
        let other = [0, 0, 1, 0x4E, 0x01, 0x89, 0x02, 0x00, 0x00, 0x80];
        assert!(!has_hdr10_plus_sei(&other));

        let d = facts(serde_json::json!({
            "tracks": [{ "mime": "video/hevc", "width": 3840, "height": 2160, "color-transfer": 6 }],
            "firstSample": b64(&sample),
        }));
        assert!(d.video.unwrap().hdr10_plus);
    }

    #[test]
    fn mastering_and_light_levels_are_read_from_the_pictures_sei() {
        // Payload 137: primaries and white point (16 bytes), peak 1000 nits in
        // 0.0001 units, minimum; then payload 144: MaxCLL 1000, MaxFALL 400.
        let mut sei = vec![0x4E, 0x01, 137, 24];
        sei.extend_from_slice(&[0x11; 16]);
        sei.extend_from_slice(&10_000_000u32.to_be_bytes());
        sei.extend_from_slice(&0x0101_0101u32.to_be_bytes());
        sei.extend_from_slice(&[144, 4, 0x03, 0xE8, 0x01, 0x90, 0x80]);
        let mut sample = vec![0, 0, 0, 1];
        sample.extend_from_slice(&sei);
        let f = sei_facts(&sample);
        assert_eq!((f.peak_nits, f.max_cll, f.max_fall, f.hdr10_plus), (Some(1000.0), Some(1000), Some(400), false));
        let d = facts(serde_json::json!({
            "tracks": [{ "mime": "video/hevc", "width": 3840, "height": 2160, "color-transfer": 6 }],
            "firstSample": b64(&sample),
        }));
        let v = d.video.unwrap();
        assert_eq!((v.mastering_peak_nits, v.max_cll, v.max_fall), (Some(1000.0), Some(1000), Some(400)));
    }

    #[test]
    fn media3s_bit_depth_is_used_only_where_it_reads_the_picture_setup() {
        let d = facts(serde_json::json!({
            "tracks": [{ "mime": "video/x-vnd.on2.vp9", "width": 1280, "height": 720, "bit-depth": 8, "color-transfer": 6 }]
        }));
        assert_eq!(d.video.unwrap().bit_depth, None);
    }

    #[test]
    fn bit_depth_comes_from_the_sequence_parameter_set() {
        let csd = decode64(HEVC_10BIT_CSD).unwrap();
        assert_eq!(hevc_bit_depth(&csd), Some(10));
        // An hvcC record: bitDepthLumaMinus8 in byte 17.
        let mut hvcc = vec![0u8; 23];
        hvcc[0] = 1;
        hvcc[17] = 0xF8 | 2;
        assert_eq!(hevc_bit_depth(&hvcc), Some(10));
        // H.264 High (100): 8-bit, written; Main (77): 8-bit by definition.
        // SPS: profile 100, constraints 0, level 40, id ue(0)=1, chroma ue(1)=010, depth ue(0)=1.
        assert_eq!(avc_bit_depth(&[0, 0, 0, 1, 0x67, 100, 0, 40, 0b1010_1000]), Some(8));
        // High 10 (110) with bit_depth_luma_minus8 = 2 (ue 011).
        assert_eq!(avc_bit_depth(&[0, 0, 0, 1, 0x67, 110, 0, 40, 0b1010_0110]), Some(10));
        assert_eq!(avc_bit_depth(&[0, 0, 0, 1, 0x67, 77, 0, 40, 0b1000_0000]), Some(8));
    }

    #[test]
    fn media3s_formats_give_the_codec_string_label_flags_and_bit_depth() {
        let d = facts(serde_json::json!({
            "durationUs": 4_004_000,
            "tracks": [
                { "mime": "video/hevc", "container": "video/x-matroska", "codecs": "hvc1.2.4.L153.B0",
                  "width": 3840, "height": 2160, "pixel-ratio": 1.0, "bit-depth": 10, "color-transfer": 6 },
                { "mime": "audio/mp4a-latm", "codecs": "mp4a.40.2", "channel-count": 2, "label": "Director",
                  "role-flags": 8, "is-default": 0 },
                { "mime": "application/x-subrip", "language": "eng", "role-flags": 1024, "is-forced-subtitle": 0 },
            ]
        }));
        let v = d.video.as_ref().unwrap();
        assert_eq!((v.profile.as_deref(), v.bit_depth), (Some("Main 10"), Some(10)));
        assert!((v.aspect_ratio.unwrap() - 16.0 / 9.0).abs() < 1e-9);
        assert_eq!(d.container.as_deref(), Some("matroska,webm"));
        assert_eq!(d.duration_secs, Some(4.004));
        assert_eq!(d.audio[0].profile.as_deref(), Some("LC"));
        assert_eq!(d.audio[0].title.as_deref(), Some("Director"));
        assert!(d.audio[0].commentary && !d.audio[0].default);
        assert!(d.subtitles[0].hearing_impaired);
    }

    #[test]
    fn dolby_vision_and_other_codec_strings() {
        assert_eq!(dolby_vision_codecs(Some("dvhe.08.06")), Some((8, Some(6))));
        assert_eq!(dolby_vision_codecs(Some("dvav.09.05")), Some((9, Some(5))));
        assert_eq!(dolby_vision_codecs(Some("hvc1.2.4.L153")), None);
        let d = facts(serde_json::json!({
            "tracks": [{ "mime": "video/dolby-vision", "codecs": "dvhe.07.06", "width": 3840, "height": 2160 }]
        }));
        let v = d.video.unwrap();
        assert_eq!((v.codec.as_str(), v.dolby_vision.unwrap().profile), ("hevc", 7));
        assert_eq!(Codecs::parse(Some("avc1.640028")).profile, Some(0x8));
        assert_eq!(Codecs::parse(Some("avc1.42C01E")).profile, Some(0x10000));
        assert_eq!(Codecs::parse(Some("vp09.02.10.10")).bit_depth, Some(10));
        assert_eq!(Codecs::parse(Some("av01.0.08M.10")).bit_depth, Some(10));
    }

    #[test]
    fn a_rounded_rate_is_put_back_on_its_standard_one() {
        assert!((snap_rate(23.976) - 24000.0 / 1001.0).abs() < 1e-9);
        assert_eq!(snap_rate(25.0), 25.0);
        assert_eq!(snap_rate(24.0), 24.0);
    }

    #[test]
    fn the_pixel_shape_is_used_only_where_the_file_states_it() {
        let d = facts(serde_json::json!({
            "tracks": [{ "mime": "video/mpeg2", "width": 720, "height": 576, "sar-width": 64, "sar-height": 45 }]
        }));
        let v = d.video.unwrap();
        assert_eq!(v.codec, "mpeg2video");
        assert!((v.aspect_ratio.unwrap() - 16.0 / 9.0).abs() < 1e-9);
    }
}
