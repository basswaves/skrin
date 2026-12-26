//! What is inside each file: picture, sound and subtitles, read with ffprobe.
//!
//! This is what the detail page's badges are made from — 4K, Dolby Vision
//! profile 7 FEL, HDR10+, TrueHD Atmos 7.1, 23.976 — so it has to be the file's
//! own account of itself, never the release name's. A file called `…DV…` that
//! has no Dolby Vision in it gets no Dolby Vision badge.
//!
//! **Invoked, never shipped**, like everything else ffmpeg does here (see
//! `ffmpeg.rs`). Without ffprobe the scan skips this step and the badges that
//! need it are simply not shown.
//!
//! Two ffprobe runs per file, both short, and for some files an ffmpeg run:
//!
//! 1. **The streams**, from the container's headers. Codec, size, frame rate,
//!    bit depth, HDR transfer, the Dolby Vision configuration record, every
//!    audio and subtitle track. ffprobe names object audio itself — its
//!    `profile` for TrueHD reads "Dolby TrueHD + Dolby Atmos", for DTS
//!    "DTS-HD MA + DTS:X" — so nothing here second-guesses it.
//! 2. **The first two frames of the main video**, decoded. HDR10+ and the
//!    Dolby Vision RPU travel inside the video itself rather than in the
//!    headers, and the RPU is the only place that says whether a profile 7
//!    enhancement layer is full (FEL) or minimal (MEL). About 0.2 s for a 4K
//!    frame.
//! 3. **Only for a Dolby Vision or HDR10+ file: the film's own dynamic
//!    metadata**, one frame at each of ten places across it, with ffmpeg
//!    (`dynamic_hdr.rs`) — brightness, the grade's L6 figures, trims. About
//!    half a second to two seconds on a 4K film; nothing for other files.
//!
//! Everything is read once and kept in `media_probe`; a file is read again only
//! when its size or modification time changes, when [`PROBE_VERSION`] is
//! raised, or when ffprobe was given up at its limit ([`LATE`]).

use crate::dynamic_hdr::{DvMetadata, Hdr10PlusMetadata};
use crate::library::Db;
use crate::limited::{self, Failed};
use crate::util::{now_secs, to_string_err};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::path::Path;
use std::process::{Command, Stdio};
use tauri::{Emitter, Manager};

/// Raise to read every file again, after a change to what is read or how.
///
/// 2: the video's stream index, which the aspect measurement needs.
/// 3: Dolby Vision's and HDR10+'s own metadata (`dynamic_hdr.rs`).
/// 4: 3D — the stream's stereo tag, MVC (`Video::stereo`).
/// 5: the chroma (`Video::chroma`). Not a re-read of everything: see
///    [`MIN_VERSION`] — only files whose stored profile leaves 4:2:2 / 4:4:4
///    possible are read again.
/// 6: a Blu-ray-style file whose enhancement-layer stream has no Dolby Vision
///    record, only an RPU in its frames. Computers only.
/// 5, Android only: Atmos inside TrueHD and E-AC-3, from the sound's own
///    bytes (`object_audio.rs`). ffprobe already said so on a computer, so a
///    computer's library is not read again for it.
#[cfg(not(target_os = "android"))]
pub const PROBE_VERSION: i64 = 6;
#[cfg(target_os = "android")]
pub const PROBE_VERSION: i64 = 5;

/// Rows below this are read again for the version-6 fact (an RPU in an
/// unrecorded second stream). Android never reads it, so there it is 0 and
/// the clause never matches; a literal 6 re-read every Android .m2ts for ever.
#[cfg(not(target_os = "android"))]
const EL_RPU_VERSION: i64 = 6;
#[cfg(target_os = "android")]
const EL_RPU_VERSION: i64 = 0;

/// Files read below this are read again, whatever they are. Below
/// [`PROBE_VERSION`] but not below this, a file is read again only where
/// the one new fact could differ (`pending`). On Android the two are one.
#[cfg(not(target_os = "android"))]
pub const MIN_VERSION: i64 = 4;
#[cfg(target_os = "android")]
pub const MIN_VERSION: i64 = 5;

/// Profiles that are 4:2:0 by definition, so a file read before the chroma
/// was kept, with one of these, has nothing new to learn. Anything else
/// (`Rext`, `High 4:4:4 Predictive`, ProRes, no profile at all) is read again.
const FOUR_TWO_ZERO_PROFILES: &str = "'Main','Main 10','Main Still Picture','High','High 10',\
    'High 10 Intra','Constrained Baseline','Baseline','Extended','Profile 0','Profile 2',\
    'Simple','Advanced Simple','Advanced'";

/// Emitted once per file, so the scan can say how far it has got.
pub(crate) const PROGRESS_EVENT: &str = "probe-progress";

// ---- what is kept ----------------------------------------------------------

/// Everything the detail page may want to know about one file.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
pub struct MediaDetails {
    /// ffprobe's own name for the container, e.g. `matroska,webm`.
    pub container: Option<String>,
    pub duration_secs: Option<f64>,
    /// Bits per second across the whole file.
    pub bit_rate: Option<u64>,
    /// The main picture. `None` for a file with no video, or only cover art.
    pub video: Option<Video>,
    pub audio: Vec<Audio>,
    pub subtitles: Vec<Subtitle>,
    /// A read of the first frames was given up at its limit, so HDR10+ or an
    /// enhancement layer may be missing here ([`save`] has it read again).
    #[serde(skip)]
    pub late: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
pub struct Video {
    /// Which stream in the file this is, for tools that must pick the same
    /// one (`aspect.rs`). Absent from details read before version 2.
    #[serde(default)]
    pub stream_index: Option<u32>,
    /// ffprobe's codec name: `hevc`, `h264`, `av1`, `vc1`, `mpeg2video`…
    pub codec: String,
    /// `Main 10`, `High`… as ffprobe reports it.
    pub profile: Option<String>,
    pub width: u32,
    pub height: u32,
    pub bit_depth: Option<u8>,
    /// `4:2:0`, `4:2:2` or `4:4:4`, from the pixel format. Absent before
    /// version 5, for a pixel format that says no (palette) and on Android,
    /// which is not told it.
    #[serde(default)]
    pub chroma: Option<String>,
    /// Frames per second: 23.976… is kept as 24000/1001 works out, not rounded.
    pub frame_rate: Option<f64>,
    pub interlaced: bool,
    /// Width over height of the picture as stored, pixel shape included. Black
    /// bars that are part of the picture count as picture here.
    pub aspect_ratio: Option<f64>,
    pub transfer: Transfer,
    pub hdr10_plus: bool,
    /// What the HDR10+ metadata says, read across the film. Absent before
    /// version 3, or where it could not be read.
    #[serde(default)]
    pub hdr10_plus_metadata: Option<Hdr10PlusMetadata>,
    pub dolby_vision: Option<DolbyVision>,
    /// The brightest the mastering display could go, in nits.
    pub mastering_peak_nits: Option<f64>,
    /// MaxCLL and MaxFALL, in nits.
    pub max_cll: Option<u32>,
    pub max_fall: Option<u32>,
    /// A 3D film, as the file itself says: the stream's stereo tag
    /// (Matroska `StereoMode`, MP4 `st3d`) or an MVC stream. `None` for a 2D
    /// file and for one read before version 4 — never guessed from the name
    /// here; the frontend falls back to the name (`stereo.ts`).
    #[serde(default)]
    pub stereo: Option<Stereo>,
}

/// How the two eyes are stored.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct Stereo {
    /// `sbs` (side by side), `tab` (top and bottom), `mvc` (3D Blu-ray: a
    /// second view mpv and ffmpeg do not decode), or ffprobe's own name for
    /// any other layout (`frame alternate`, `checkerboard`…).
    pub layout: String,
    /// The right eye comes first (left of, or above, the left eye).
    pub inverted: bool,
}

/// How brightness is encoded.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum Transfer {
    #[default]
    Sdr,
    /// SMPTE ST 2084 — what HDR10, HDR10+ and most Dolby Vision are built on.
    Pq,
    Hlg,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct DolbyVision {
    pub profile: u8,
    pub level: Option<u8>,
    /// The base layer's fallback: 1 HDR10, 2 SDR, 4 HLG, 6 Blu-ray; 0 none.
    pub compatibility: Option<u8>,
    /// Only for a file carrying an enhancement layer (profile 7), and only when
    /// its RPU could be read. `None` otherwise — never guessed.
    pub enhancement_layer: Option<EnhancementLayer>,
    /// What the RPU itself says, read across the film. Absent before
    /// version 3, or where it could not be read.
    #[serde(default)]
    pub metadata: Option<DvMetadata>,
}

impl DolbyVision {
    /// Whether the file is Dolby Vision as far as was measured: a
    /// configuration record says so, and the RPU read (`dynamic_hdr.rs`)
    /// did not find every frame without one. A file whose RPU was not read
    /// — no ffmpeg, an older probe — still counts: an absence that was not
    /// measured is never claimed. Owner, 2026-11-23: such a file is shown as
    /// what its base layer is (HDR10), the panel says "labelled, but no
    /// metadata in the file".
    pub fn carried(&self) -> bool {
        self.metadata.as_ref().and_then(|m| m.rpus) != Some(0)
    }
}

/// [`DolbyVision::carried`] on a video's record, if it has one.
pub fn carries_dolby_vision(video: &Video) -> Option<&DolbyVision> {
    video.dolby_vision.as_ref().filter(|dv| dv.carried())
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
pub enum EnhancementLayer {
    /// Full: the enhancement layer carries real picture — 12-bit detail the
    /// HDR10 base layer does not have.
    #[serde(rename = "FEL")]
    Full,
    /// Minimal: the layer is there but empty; only the RPU matters.
    #[serde(rename = "MEL")]
    Minimal,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
pub struct Audio {
    /// `truehd`, `eac3`, `dts`, `ac3`, `aac`, `flac`…
    pub codec: String,
    /// ffprobe's name for the variant: `Dolby TrueHD + Dolby Atmos`,
    /// `DTS-HD MA + DTS:X`, `DTS-HD MA`, `LC`…
    pub profile: Option<String>,
    pub channels: Option<u32>,
    /// `7.1`, `5.1(side)`, `stereo`…
    pub layout: Option<String>,
    pub language: Option<String>,
    pub title: Option<String>,
    pub default: bool,
    pub commentary: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
pub struct Subtitle {
    pub codec: String,
    pub language: Option<String>,
    pub title: Option<String>,
    pub default: bool,
    pub forced: bool,
    /// Flagged for the deaf and hard of hearing (SDH) by the file itself.
    pub hearing_impaired: bool,
}

// ---- what ffprobe says -----------------------------------------------------

#[derive(Deserialize, Default)]
struct ProbeOutput {
    #[serde(default)]
    streams: Vec<Stream>,
    format: Option<Format>,
}

#[derive(Deserialize, Default)]
struct Format {
    format_name: Option<String>,
    duration: Option<String>,
    bit_rate: Option<String>,
}

#[derive(Deserialize, Default)]
struct Stream {
    index: u32,
    codec_type: Option<String>,
    codec_name: Option<String>,
    profile: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
    sample_aspect_ratio: Option<String>,
    pix_fmt: Option<String>,
    bits_per_raw_sample: Option<String>,
    field_order: Option<String>,
    color_transfer: Option<String>,
    r_frame_rate: Option<String>,
    avg_frame_rate: Option<String>,
    channels: Option<u32>,
    channel_layout: Option<String>,
    #[serde(default)]
    side_data_list: Vec<Value>,
    #[serde(default)]
    tags: HashMap<String, String>,
    #[serde(default)]
    disposition: HashMap<String, i64>,
}

impl Stream {
    fn kind(&self) -> &str {
        self.codec_type.as_deref().unwrap_or("")
    }

    fn flag(&self, name: &str) -> bool {
        self.disposition.get(name).is_some_and(|v| *v != 0)
    }

    /// A tag by name, whatever case the muxer wrote it in (Matroska writes
    /// `language`, some tools `LANGUAGE`).
    fn tag(&self, name: &str) -> Option<String> {
        self.tags
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.trim().to_string())
            .filter(|v| !v.is_empty())
    }

    fn language(&self) -> Option<String> {
        // `und` is Matroska's "not said", which is what None already means.
        self.tag("language").filter(|l| l != "und")
    }
}

#[derive(Deserialize, Default)]
struct FramesOutput {
    #[serde(default)]
    frames: Vec<Frame>,
}

#[derive(Deserialize, Default)]
struct Frame {
    stream_index: Option<u32>,
    #[serde(default)]
    side_data_list: Vec<Value>,
}

// ---- reading it --------------------------------------------------------------

/// The picture worth describing: the first video stream that is not cover art.
///
/// MP4 and Matroska both carry posters as "video" streams flagged
/// `attached_pic`, and in an MP4 the poster is often stream 0 — a 4K film
/// would be described as a 600×900 JPEG.
fn main_video(streams: &[Stream]) -> Option<&Stream> {
    streams
        .iter()
        .find(|s| s.kind() == "video" && !s.flag("attached_pic"))
}

/// `24000/1001` → 23.976…; `0/0` and nonsense → None.
fn ratio(text: Option<&str>) -> Option<f64> {
    let (num, den) = text?.split_once(['/', ':'])?;
    let num: f64 = num.trim().parse().ok()?;
    let den: f64 = den.trim().parse().ok()?;
    let value = num / den;
    (value.is_finite() && value > 0.0).then_some(value)
}

/// The frame rate to show.
///
/// `r_frame_rate` is the stream's declared rate and is right for nearly every
/// file. A variable-rate MP4 declares a timebase-ish figure there (90000/1)
/// instead; the average is then the only honest number.
fn frame_rate(stream: &Stream) -> Option<f64> {
    let declared = ratio(stream.r_frame_rate.as_deref()).filter(|r| *r <= 300.0);
    let average = ratio(stream.avg_frame_rate.as_deref()).filter(|r| *r <= 300.0);
    match (declared, average) {
        (Some(r), Some(a)) if (r - a).abs() / a > 0.01 => Some(a),
        (Some(r), _) => Some(r),
        (None, a) => a,
    }
}

/// Bits per colour sample.
///
/// ffprobe fills `bits_per_raw_sample` for some codecs only; otherwise the
/// pixel format says it — `yuv420p10le` is 10, `p010le` is 10, `yuv420p` is 8.
/// Only digits straight after a `p` count: `nv12` is an 8-bit format whose
/// name ends in 12.
fn bit_depth(stream: &Stream) -> Option<u8> {
    if let Some(bits) = stream
        .bits_per_raw_sample
        .as_deref()
        .and_then(|b| b.parse::<u8>().ok())
        .filter(|b| *b > 0)
    {
        return Some(bits);
    }
    let format = stream.pix_fmt.as_deref()?;
    let name = format
        .strip_suffix("le")
        .or_else(|| format.strip_suffix("be"))
        .unwrap_or(format);
    let digits_at = name.trim_end_matches(|c: char| c.is_ascii_digit()).len();
    let (head, digits) = name.split_at(digits_at);
    if !digits.is_empty() && head.ends_with('p') {
        digits.parse().ok()
    } else {
        Some(8)
    }
}

/// The chroma layout, from the pixel format's own name: `yuv444p12le` is
/// 4:4:4, `yuv422p10le` 4:2:2, `yuv420p`, `nv12` and `p010le` 4:2:0. RGB
/// (`gbrp`, `rgb24`) keeps all three channels whole, so it is 4:4:4. A name
/// not known gives nothing: never a guess.
fn chroma(stream: &Stream) -> Option<String> {
    let format = stream.pix_fmt.as_deref()?;
    let starts = |prefixes: &[&str]| prefixes.iter().any(|p| format.starts_with(p));
    let layout = if starts(&["yuv444", "yuva444", "nv24", "nv42", "p410", "p416", "gbr", "rgb", "bgr"]) {
        "4:4:4"
    } else if starts(&["yuv422", "yuva422", "nv16", "p210", "p216"]) {
        "4:2:2"
    } else if starts(&["yuv420", "yuva420", "nv12", "nv21", "p010", "p012", "p016"]) {
        "4:2:0"
    } else {
        return None;
    };
    Some(layout.to_string())
}

fn transfer(stream: &Stream) -> Transfer {
    match stream.color_transfer.as_deref() {
        Some("smpte2084") => Transfer::Pq,
        Some("arib-std-b67") => Transfer::Hlg,
        _ => Transfer::Sdr,
    }
}

fn side_type(entry: &Value) -> &str {
    entry
        .get("side_data_type")
        .and_then(Value::as_str)
        .unwrap_or("")
}

fn int(entry: &Value, key: &str) -> Option<i64> {
    let value = entry.get(key)?;
    value
        .as_i64()
        .or_else(|| value.as_str().and_then(|s| s.parse().ok()))
}

/// The Dolby Vision configuration record: profile, level, compatibility.
///
/// Matroska, MP4 and MPEG-TS all carry one, and ffprobe lists it among the
/// stream's side data.
fn dolby_vision_config(stream: &Stream) -> Option<(u8, Option<u8>, Option<u8>)> {
    let record = stream
        .side_data_list
        .iter()
        .find(|e| e.get("dv_profile").is_some())?;
    let profile = u8::try_from(int(record, "dv_profile")?).ok()?;
    let level = int(record, "dv_level").and_then(|l| u8::try_from(l).ok());
    let compatibility =
        int(record, "dv_bl_signal_compatibility_id").and_then(|c| u8::try_from(c).ok());
    Some((profile, level, compatibility))
}

/// A Blu-ray-style file's Dolby Vision enhancement layer, when it is a stream
/// of its own.
///
/// On a UHD Blu-ray (M2TS, a disc folder, an ISO) the profile 7 enhancement
/// layer and its RPU travel in a second video stream, and the configuration
/// record is on that stream (enhancement layer present, base layer not) —
/// the main video stream, the base layer, has none. `None` when the main
/// stream carries its own record, as every single-track file does.
fn split_enhancement_layer(streams: &[Stream]) -> Option<&Stream> {
    let main = main_video(streams)?;
    if dolby_vision_config(main).is_some() {
        return None;
    }
    streams.iter().find(|s| {
        s.kind() == "video"
            && s.index != main.index
            && s.side_data_list.iter().any(|e| {
                e.get("dv_profile").is_some()
                    && int(e, "el_present_flag") == Some(1)
                    && int(e, "bl_present_flag") == Some(0)
            })
    })
}

/// A second HEVC video stream that might be an enhancement layer whose
/// configuration record is missing: some UHD Blu-ray remuxes carry the RPU in
/// the frames of the 1080p stream (0x1015) but no record on it. Only a
/// candidate — its first frames must show an RPU before it counts.
fn unrecorded_enhancement_candidate(streams: &[Stream]) -> Option<&Stream> {
    let main = main_video(streams)?;
    if dolby_vision_config(main).is_some() || main.codec_name.as_deref() != Some("hevc") {
        return None;
    }
    streams.iter().find(|s| {
        s.kind() == "video" && s.index != main.index && s.codec_name.as_deref() == Some("hevc")
    })
}

/// How many video packets, the main picture's included, are read looking for
/// the enhancement layer's first frames.
const EL_PACKETS: u32 = 96;

/// ffprobe's arguments for the enhancement layer's first frames. Every video
/// stream is selected, never that one alone: the packet limit counts the
/// selected streams only, so a stream that is declared and holds no packets
/// would be looked for to the end of the file (R27-04).
fn enhancement_read_args() -> [String; 7] {
    [
        "-select_streams".into(),
        "v".into(),
        "-read_intervals".into(),
        format!("%+#{EL_PACKETS}"),
        "-show_frames".into(),
        "-show_entries".into(),
        "frame=stream_index,side_data_list".into(),
    ]
}

/// The first two frames of stream `index` among what was read; None if none.
fn frames_of_stream(mut read: FramesOutput, index: u32) -> Option<FramesOutput> {
    read.frames.retain(|f| f.stream_index == Some(index));
    read.frames.truncate(2);
    (!read.frames.is_empty()).then_some(read)
}

/// The base layer's frames with the enhancement layer's, and whether that
/// layer's stream is where the RPU is to be read from then on. A layer with no
/// frames is not read again, recorded or not: looking further into an empty
/// stream for its RPU would read to the end of the file (R27-04).
fn join_layers(
    base: Option<FramesOutput>,
    layer: Option<FramesOutput>,
) -> (Option<FramesOutput>, bool) {
    let split = layer.is_some();
    let joined = match (base, layer) {
        (Some(mut base), Some(layer)) => {
            base.frames.extend(layer.frames);
            Some(base)
        }
        (base, layer) => base.or(layer),
    };
    (joined, split)
}

/// Whether frames' side data carry a Dolby Vision RPU.
fn frames_carry_rpu(frames: &FramesOutput) -> bool {
    frames
        .frames
        .iter()
        .flat_map(|f| f.side_data_list.iter())
        .any(|e| side_type(e) == "Dolby Vision Metadata")
}

/// What one frame's Dolby Vision RPU says: the profile it implies, and for a
/// file with an enhancement layer, whether that layer is full or minimal.
///
/// Both rules are dovi_tool's (quietvoid, MIT) — the tool everyone uses to
/// tell a FEL disc from a MEL one — rewritten against the field names ffprobe
/// prints, which carry the same values:
///
/// * **Profile** (`RpuDataHeader::get_dovi_profile`): an RPU profile of 0 with
///   a full-range base layer is profile 5; an RPU profile of 1 is profile 7
///   when it resamples an enhancement layer and uses its residual at 12 bits,
///   4 when not at 12 bits, and 8 otherwise.
/// * **FEL or MEL** (`RpuDataNlq::is_mel`): a minimal layer has every
///   component's NLQ parameters at the do-nothing values — offset 0, a
///   `vdr_in_max` of exactly 1.0, no dead zone. Anything else is full.
///   ffmpeg prints `vdr_in_max` as one fixed-point number with
///   `coef_log2_denom` fractional bits, so 1.0 is `1 << coef_log2_denom`.
fn read_rpu(rpu: &Value) -> (Option<u8>, Option<EnhancementLayer>) {
    let flag = |key: &str| int(rpu, key).map(|v| v != 0);

    let profile = match int(rpu, "vdr_rpu_profile") {
        Some(0) if flag("bl_video_full_range_flag") == Some(true) => Some(5),
        Some(1) => {
            let resamples_el = flag("el_spatial_resampling_filter_flag") == Some(true);
            let uses_residual = flag("disable_residual_flag") == Some(false);
            if resamples_el && uses_residual {
                Some(if int(rpu, "vdr_bit_depth") == Some(12) { 7 } else { 4 })
            } else {
                Some(8)
            }
        }
        _ => None,
    };

    // NLQ is only there when there is an enhancement layer to apply it to;
    // ffprobe prints -1 ("none") otherwise. Floating-point coefficients
    // (`coef_data_type` 1) are legal and never seen; they are not classified
    // rather than classified wrongly.
    let nlq = int(rpu, "nlq_method_idc").is_some_and(|m| m >= 0);
    let fixed_point = int(rpu, "coef_data_type") == Some(0);
    let layer = match (nlq, fixed_point, int(rpu, "coef_log2_denom")) {
        (true, true, Some(denom)) if (0..64).contains(&denom) => {
            let one = 1i64 << denom;
            let components = rpu.get("components").and_then(Value::as_array);
            components.filter(|c| c.len() == 3).map(|components| {
                let minimal = components.iter().all(|c| {
                    int(c, "nlq_offset") == Some(0)
                        && int(c, "vdr_in_max") == Some(one)
                        && int(c, "linear_deadzone_slope").unwrap_or(0) == 0
                        && int(c, "linear_deadzone_threshold").unwrap_or(0) == 0
                });
                if minimal {
                    EnhancementLayer::Minimal
                } else {
                    EnhancementLayer::Full
                }
            })
        }
        _ => None,
    };

    (profile, layer)
}

/// Turn ffprobe's two answers into [`MediaDetails`]. Pure, so it is tested
/// against real ffprobe output without a video file in sight.
/// ffmpeg's names for the H.264 profiles that carry a second view (MVC).
const MVC_PROFILES: [&str; 2] = ["Stereo High", "Multiview High"];

/// The film's 3D layout, from what the file says about itself.
///
/// The "Stereo 3D" side data first — ffprobe makes it from Matroska's
/// `StereoMode` and MP4's `st3d` — then the Matroska tag as ffprobe also
/// lists it (`stereo_mode`), then MVC: a video stream whose profile is one of
/// H.264's multiview profiles. Nothing else; a name is not the file.
fn stereo(stream: &Stream, side: &[&Value], streams: &[Stream]) -> Option<Stereo> {
    let named = |layout: &str, inverted: bool| match layout {
        "" | "2D" | "2d" | "mono" | "unspecified" => None,
        "side by side" => Some(Stereo { layout: "sbs".into(), inverted }),
        "top and bottom" => Some(Stereo { layout: "tab".into(), inverted }),
        other => Some(Stereo { layout: other.into(), inverted }),
    };
    if let Some(entry) = side.iter().find(|e| side_type(e) == "Stereo 3D") {
        let layout = entry.get("type").and_then(Value::as_str).unwrap_or("");
        let inverted = int(entry, "inverted").unwrap_or(0) != 0;
        return named(layout, inverted);
    }
    // Matroska's own words (spec, StereoMode), when ffprobe left out the side data.
    if let Some(mode) = stream.tag("stereo_mode") {
        return match mode.as_str() {
            "left_right" => named("side by side", false),
            "right_left" => named("side by side", true),
            "top_bottom" => named("top and bottom", false),
            "bottom_top" => named("top and bottom", true),
            "mono" => None,
            other => named(&other.replace('_', " "), false),
        };
    }
    let mvc = streams.iter().any(|s| {
        s.kind() == "video"
            && s.profile
                .as_deref()
                .is_some_and(|p| MVC_PROFILES.iter().any(|m| p.contains(m)))
    });
    mvc.then(|| Stereo { layout: "mvc".into(), inverted: false })
}

fn details_from(probe: ProbeOutput, frames: Option<FramesOutput>) -> MediaDetails {
    let format = probe.format.unwrap_or_default();
    let frame_data: Vec<Value> = frames
        .map(|f| f.frames.into_iter().flat_map(|f| f.side_data_list).collect())
        .unwrap_or_default();

    let video = main_video(&probe.streams).map(|stream| {
        // The container's side data and the frames' together: MP4 keeps
        // mastering metadata in the header, Matroska usually in the stream.
        let side: Vec<&Value> = stream.side_data_list.iter().chain(frame_data.iter()).collect();
        let of_type = |name: &str| side.iter().copied().find(|e| side_type(e) == name);

        let mastering_peak_nits = of_type("Mastering display metadata")
            .and_then(|m| ratio(m.get("max_luminance").and_then(Value::as_str)));
        let light = of_type("Content light level metadata");
        let light_level = |key: &str| {
            light
                .and_then(|l| int(l, key))
                .and_then(|v| u32::try_from(v).ok())
                .filter(|v| *v > 0)
        };
        let hdr10_plus = side.iter().any(|e| {
            let name = side_type(e);
            name.contains("HDR10+") || name.contains("SMPTE2094-40")
        });

        let rpu = side
            .iter()
            .find(|e| side_type(e) == "Dolby Vision Metadata")
            .map(|rpu| read_rpu(rpu));
        // A Blu-ray-style file: the record is on its enhancement-layer stream.
        let config = dolby_vision_config(stream)
            .or_else(|| split_enhancement_layer(&probe.streams).and_then(dolby_vision_config));
        let dolby_vision = match (config, rpu) {
            (Some((profile, level, compatibility)), rpu) => Some(DolbyVision {
                profile,
                level,
                compatibility,
                // Only a profile with an enhancement layer has one to name.
                enhancement_layer: rpu.and_then(|(_, el)| el).filter(|_| profile == 7),
                metadata: None,
            }),
            // No configuration record, but the frames carry an RPU: an
            // elementary stream, or a container that lost the record. The RPU
            // alone still says which profile it is.
            (None, Some((Some(profile), el))) => Some(DolbyVision {
                profile,
                level: None,
                compatibility: None,
                enhancement_layer: el.filter(|_| profile == 7),
                metadata: None,
            }),
            (None, _) => None,
        };

        let width = stream.width.unwrap_or(0);
        let height = stream.height.unwrap_or(0);
        let pixel_shape = ratio(stream.sample_aspect_ratio.as_deref()).unwrap_or(1.0);
        let aspect_ratio =
            (width > 0 && height > 0).then_some(width as f64 * pixel_shape / height as f64);

        Video {
            stream_index: Some(stream.index),
            codec: stream.codec_name.clone().unwrap_or_default(),
            profile: stream.profile.clone(),
            width,
            height,
            bit_depth: bit_depth(stream),
            chroma: chroma(stream),
            frame_rate: frame_rate(stream),
            interlaced: stream
                .field_order
                .as_deref()
                .is_some_and(|f| !matches!(f, "progressive" | "unknown")),
            aspect_ratio,
            transfer: transfer(stream),
            hdr10_plus,
            hdr10_plus_metadata: None,
            dolby_vision,
            mastering_peak_nits,
            max_cll: light_level("max_content"),
            max_fall: light_level("max_average"),
            stereo: stereo(stream, &side, &probe.streams),
        }
    });

    let audio = probe
        .streams
        .iter()
        .filter(|s| s.kind() == "audio")
        .map(|s| Audio {
            codec: s.codec_name.clone().unwrap_or_default(),
            profile: s.profile.clone(),
            channels: s.channels.filter(|c| *c > 0),
            layout: s.channel_layout.clone(),
            language: s.language(),
            title: s.tag("title"),
            default: s.flag("default"),
            commentary: s.flag("comment"),
        })
        .collect();

    let subtitles = probe
        .streams
        .iter()
        .filter(|s| s.kind() == "subtitle")
        .map(|s| Subtitle {
            codec: s.codec_name.clone().unwrap_or_default(),
            language: s.language(),
            title: s.tag("title"),
            default: s.flag("default"),
            forced: s.flag("forced"),
            hearing_impaired: s.flag("hearing_impaired"),
        })
        .collect();

    MediaDetails {
        container: format.format_name,
        duration_secs: format
            .duration
            .and_then(|d| d.parse().ok())
            .filter(|d: &f64| d.is_finite() && *d > 0.0),
        bit_rate: format.bit_rate.and_then(|b| b.parse().ok()),
        video,
        audio,
        subtitles,
        late: false,
    }
}

/// A header read that has not ended by now is a stalled share.
const HEADER_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(120);
/// A read of the first frames that has not ended by now is a stalled share.
const FRAMES_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(30);

/// ffprobe was given up at its limit. That says something about the moment (a
/// share that stalled, a full processor) and not about the file, so it is not
/// kept as a file that cannot be read: it is tried again, [`LATE_TRIES`] times
/// in all. The text is what 0.27 kept too, so its rows are read again.
const LATE: &str = "ffprobe took too long reading the file";

/// A file that hangs every time costs its limit this often and no more, until
/// it changes. [`LATE_PAUSE`] apart, so that one bad hour is one try.
const LATE_TRIES: i64 = 3;
const LATE_PAUSE: i64 = 60 * 60;

/// What is kept for a file that was late for the `tries`th time.
fn late_note(tries: i64) -> String {
    if tries <= 1 { LATE.to_string() } else { format!("{LATE} (try {tries})") }
}

/// How often a file has been late, by what is kept for it.
fn late_tries(note: &str) -> i64 {
    (1..=LATE_TRIES).find(|n| late_note(*n) == note).unwrap_or(0)
}

/// Run ffprobe with `args`, then the file, and return what it printed.
fn run_ffprobe_within(
    ffmpeg: &Path,
    args: &[&str],
    video: &Path,
    limit: std::time::Duration,
) -> Result<String, String> {
    let mut command = Command::new(crate::ffmpeg::probe_binary(ffmpeg));
    command
        .args(["-v", "error", "-of", "json"])
        .args(args)
        .arg(video);
    let output = limited::output(&mut command, limit).map_err(|failed| match failed {
        Failed::Run(e) => format!("could not run ffprobe: {e}"),
        Failed::Late => LATE.to_string(),
    })?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(stderr
            .lines()
            .last()
            .unwrap_or("ffprobe could not read the file")
            .to_string());
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// Read one file.
pub fn probe(ffmpeg: &Path, video: &Path) -> Result<MediaDetails, String> {
    probe_within(ffmpeg, video, FRAMES_TIMEOUT)
}

fn probe_within(ffmpeg: &Path, video: &Path, frames_limit: std::time::Duration) -> Result<MediaDetails, String> {
    let streams = run_ffprobe_within(ffmpeg, &["-show_format", "-show_streams"], video, HEADER_TIMEOUT)?;
    let probe: ProbeOutput =
        serde_json::from_str(&streams).map_err(|e| format!("unreadable ffprobe output: {e}"))?;

    // The frames are a bonus: HDR10+ and FEL/MEL. A file whose first frames
    // will not decode still has everything the headers said.
    let mut late = false;
    let mut read_frames = |args: &[&str]| {
        run_ffprobe_within(ffmpeg, args, video, frames_limit)
            .inspect_err(|e| late |= e == LATE)
            .ok()
            .and_then(|text| serde_json::from_str::<FramesOutput>(&text).ok())
    };
    let frames = main_video(&probe.streams).and_then(|stream| {
        let index = stream.index.to_string();
        let args = [
            "-select_streams",
            index.as_str(),
            "-read_intervals",
            "%+#2",
            "-show_frames",
            "-show_entries",
            "frame=side_data_list",
        ];
        read_frames(&args)
    });

    // A Blu-ray-style file keeps its RPU in the enhancement-layer stream:
    // its first frames' side data join the base layer's.
    let recorded = split_enhancement_layer(&probe.streams).map(|s| s.index);
    // No record on any stream: a second HEVC stream whose first frames carry
    // an RPU is the enhancement layer all the same. Any failure → as before.
    let candidate = if recorded.is_none() {
        unrecorded_enhancement_candidate(&probe.streams).map(|s| s.index)
    } else {
        None
    };
    let el_index = recorded.or(candidate);
    let mut el_is_split = true;
    let frames = match el_index {
        Some(index) => {
            let args = enhancement_read_args();
            let args: Vec<&str> = args.iter().map(String::as_str).collect();
            let el_frames = read_frames(&args).and_then(|read| frames_of_stream(read, index));
            // A candidate without an RPU is not an enhancement layer.
            let el_frames = el_frames.filter(|f| recorded.is_some() || frames_carry_rpu(f));
            let (joined, split) = join_layers(frames, el_frames);
            el_is_split = split;
            joined
        }
        None => frames,
    };
    let el_index = el_index.filter(|_| el_is_split);

    let mut details = details_from(probe, frames);
    details.late = late;
    let duration = details.duration_secs;
    if let Some(v) = details.video.as_mut() {
        if v.codec == "hevc" && (v.dolby_vision.is_some() || v.hdr10_plus) {
            let index = v.stream_index.unwrap_or(0);
            // The RPU is read where it is: the enhancement layer's own stream
            // on a Blu-ray-style file. HDR10+ stays in the base layer, read
            // after it so its reading is the one kept.
            let rpu_index = el_index.filter(|_| v.dolby_vision.is_some()).unwrap_or(index);
            if let Some(reading) = crate::dynamic_hdr::sample(ffmpeg, video, rpu_index, duration) {
                add_dynamic(v, &reading);
            }
            if rpu_index != index && v.hdr10_plus {
                if let Some(reading) = crate::dynamic_hdr::sample(ffmpeg, video, index, duration) {
                    // HDR10+ only: this stream has no RPU to say anything of.
                    add_hdr10_plus(v, &reading);
                }
            }
        }
    }
    Ok(details)
}

/// Put what the film's own metadata said beside what ffprobe said.
///
/// The crate's FEL/MEL is dovi_tool's own rule run on the RPU itself, so it
/// is preferred to the same rule run on ffprobe's printout; either is kept
/// only for profile 7, the one with a layer to name.
fn add_dynamic(video: &mut Video, reading: &crate::dynamic_hdr::Reading) {
    if let Some(dv) = video.dolby_vision.as_mut() {
        if let Some(meta) = reading.dolby_vision() {
            if dv.profile == 7 {
                dv.enhancement_layer = meta.enhancement_layer.or(dv.enhancement_layer);
            }
            dv.metadata = Some(meta);
        }
    }
    add_hdr10_plus(video, reading);
}

/// Put what the film's HDR10+ metadata said beside what ffprobe said.
fn add_hdr10_plus(video: &mut Video, reading: &crate::dynamic_hdr::Reading) {
    if video.hdr10_plus || reading.has_hdr10_plus() {
        video.hdr10_plus = true;
        video.hdr10_plus_metadata = reading.hdr10_plus();
    }
}

/// Whether ffprobe runs at all, asked once before a pass rather than failing
/// once per file.
fn available(ffmpeg: &Path) -> bool {
    let mut command = Command::new(crate::ffmpeg::probe_binary(ffmpeg));
    command
        .arg("-version")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    crate::ffmpeg::short_question(&mut command);
    command.status().map(|s| s.success()).unwrap_or(false)
}

// ---- keeping it --------------------------------------------------------------

pub(crate) struct Pending {
    pub(crate) id: i64,
    pub(crate) path: String,
    pub(crate) size: i64,
    pub(crate) modified: i64,
}

/// Files never read, changed since they were read, read by an older version of
/// this module, or late last time and due another try ([`LATE`]). Matched files
/// first: they are the ones with a detail page to show them on. A late one comes
/// after all others, which it may hold up again.
pub(crate) fn pending(conn: &Connection) -> rusqlite::Result<Vec<Pending>> {
    let again: Vec<String> = (1..LATE_TRIES).map(|n| format!("'{}'", late_note(n))).collect();
    let again = again.join(", ");
    let mut statement = conn.prepare(&format!(
        "SELECT m.id, m.path, m.size_bytes, m.modified_at
           FROM media_files m
           LEFT JOIN media_probe p ON p.file_id = m.id
          WHERE m.missing = 0
            AND (p.file_id IS NULL
                 OR p.size_bytes <> m.size_bytes
                 OR p.modified_at <> m.modified_at
                 OR p.probe_version < ?1
                 OR (p.probe_version < ?2
                     AND json_extract(p.details, '$.video.codec') IS NOT NULL
                     AND COALESCE(json_extract(p.details, '$.video.profile'), '')
                         NOT IN ({FOUR_TWO_ZERO_PROFILES}))
                 -- version 6: a disc-style HEVC file with no Dolby Vision may
                 -- hold its RPU in a second stream without a record
                 OR (p.probe_version < ?3
                     AND json_extract(p.details, '$.video.codec') = 'hevc'
                     AND json_extract(p.details, '$.video.dolby_vision') IS NULL
                     AND json_extract(p.details, '$.container') = 'mpegts')
                 OR (p.error IN ({again}) AND p.probed_at NOT BETWEEN ?4 - {LATE_PAUSE} AND ?4))
          ORDER BY COALESCE(p.error IN ({again}), 0), (m.match_status = 'matched') DESC, m.id"
    ))?;
    let rows = statement.query_map(params![MIN_VERSION, PROBE_VERSION, EL_RPU_VERSION, now_secs()], |r| {
        Ok(Pending {
            id: r.get(0)?,
            path: r.get(1)?,
            size: r.get(2)?,
            modified: r.get(3)?,
        })
    })?;
    rows.collect()
}

pub(crate) fn save(
    conn: &Connection,
    file: &Pending,
    result: &Result<MediaDetails, String>,
) -> rusqlite::Result<()> {
    let (mut details, mut error) = match result {
        Ok(details) => (serde_json::to_string(details).ok(), details.late.then(|| LATE.to_string())),
        Err(e) => (None, Some(e.clone())),
    };
    if error.as_deref() == Some(LATE) {
        // What was kept for these same bytes: how often they were late, and
        // details, which a late read does not take away.
        let before: Option<(Option<String>, Option<String>)> = conn
            .query_row(
                "SELECT details, error FROM media_probe
                  WHERE file_id = ?1 AND size_bytes = ?2 AND modified_at = ?3",
                params![file.id, file.size, file.modified],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let (known, note) = before.unwrap_or_default();
        let tries = note.map_or(0, |note| late_tries(&note)) + 1;
        error = Some(late_note(tries.min(LATE_TRIES)));
        details = details.or(known);
    }
    conn.execute(
        "INSERT INTO media_probe
             (file_id, size_bytes, modified_at, probe_version, probed_at, details, error)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(file_id) DO UPDATE SET
             -- A measured picture belongs to the bytes it was measured in: kept
             -- when only the reader changed, dropped when the file did.
             picture_version = CASE WHEN size_bytes = excluded.size_bytes
                                     AND modified_at = excluded.modified_at
                                    THEN picture_version END,
             picture_aspect = CASE WHEN size_bytes = excluded.size_bytes
                                    AND modified_at = excluded.modified_at
                                   THEN picture_aspect END,
             picture_aspect_alt = CASE WHEN size_bytes = excluded.size_bytes
                                        AND modified_at = excluded.modified_at
                                       THEN picture_aspect_alt END,
             size_bytes = excluded.size_bytes, modified_at = excluded.modified_at,
             probe_version = excluded.probe_version, probed_at = excluded.probed_at,
             details = excluded.details, error = excluded.error",
        params![file.id, file.size, file.modified, PROBE_VERSION, now_secs(), details, error],
    )?;
    // A file that changed size: its new length decides what it was before.
    if let Some(length) = result.as_ref().ok().and_then(|details| details.duration_secs) {
        crate::history::settle_old_copy(conn, file.id, length)?;
    }
    Ok(())
}

/// What has been read about one file, if anything.
pub fn details_for_file(conn: &Connection, file_id: i64) -> Option<MediaDetails> {
    let text: String = conn
        .query_row(
            "SELECT details FROM media_probe WHERE file_id = ?1 AND details IS NOT NULL",
            params![file_id],
            |r| r.get(0),
        )
        .ok()?;
    serde_json::from_str(&text).ok()
}

/// Everything the detail page's badges are made from, for one file.
#[derive(Serialize)]
pub struct FileFacts {
    /// `None` until the file has been read, or when ffprobe is missing.
    pub details: Option<MediaDetails>,
    /// The picture's measured shape (`aspect.rs`) — the file's own for a
    /// film, its season's for an episode.
    pub picture_aspect: Option<f64>,
    pub picture_aspect_alt: Option<f64>,
    /// The names the source badge is read from (`release.ts`).
    pub file_name: String,
    pub parent_dir: String,
    pub extension: String,
    /// The library folder the file is in, which the source badge must not
    /// read: it is "Movies", not a release name.
    pub root_path: String,
    /// The file's folder also holds files matched to another title, so its
    /// name belongs to that title as much as this one and is not read.
    pub folder_shared: bool,
    /// The file's size on disk, in bytes: with its length, how heavy it is
    /// (the notice under Play on Android, `heavyFile.ts`).
    pub size_bytes: i64,
}

/// Whether a file's folder holds files of another title as well.
///
/// Found on a real library: a film kept inside another film's release
/// folder. The folder's name is that other film's release, and reading it
/// would label this one "UHD Blu-ray remux" on the strength of a neighbour.
/// A film's own extras, or files not matched to anything, do not count.
fn folder_shared(conn: &Connection, file_id: i64) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS (
             SELECT 1 FROM media_files o JOIN media_files m ON o.parent_dir = m.parent_dir
              WHERE m.id = ?1 AND o.id <> m.id AND o.missing = 0
                AND o.title_id IS NOT NULL AND o.title_id IS NOT m.title_id)",
        params![file_id],
        |r| r.get(0),
    )
}

/// Tauri command: the badges' facts for one file. A database read, so it
/// stays synchronous (see `jobs.rs`).
#[tauri::command]
pub fn file_facts(db: tauri::State<Db>, file_id: i64) -> Result<Option<FileFacts>, String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    facts_for(&conn, file_id).map_err(to_string_err)
}

/// One file of a season, with its facts.
#[derive(Serialize)]
pub struct EpisodeFacts {
    pub file_id: i64,
    #[serde(flatten)]
    pub facts: FileFacts,
}

/// Tauri command: the badges' facts for every file of one season of a series,
/// in episode order. The detail page's badges describe the season on screen
/// (see `seasonBadges.ts`), because a season is far more often alike than a
/// whole show is — one library's show has Blu-ray encodes for three seasons and
/// web releases from two services for the others.
#[tauri::command]
pub fn season_facts(
    db: tauri::State<Db>,
    title_id: i64,
    season: i64,
) -> Result<Vec<EpisodeFacts>, String> {
    let conn = db.0.lock().map_err(to_string_err)?;
    season_files(&conn, title_id, season)
        .and_then(|ids| {
            ids.into_iter()
                .filter_map(|id| match facts_for(&conn, id) {
                    Ok(Some(facts)) => Some(Ok(EpisodeFacts { file_id: id, facts })),
                    Ok(None) => None,
                    Err(e) => Some(Err(e)),
                })
                .collect()
        })
        .map_err(to_string_err)
}

/// A season's files that are on disk, in episode order.
fn season_files(conn: &Connection, title_id: i64, season: i64) -> rusqlite::Result<Vec<i64>> {
    let mut statement = conn.prepare(
        "SELECT id FROM media_files
          WHERE title_id = ?1 AND parsed_season = ?2 AND missing = 0
          ORDER BY parsed_episode, id",
    )?;
    let rows = statement.query_map(params![title_id, season], |r| r.get(0))?;
    rows.collect()
}

/// Everything the badges need about one file, or `None` for a file the
/// library does not have.
fn facts_for(conn: &Connection, file_id: i64) -> rusqlite::Result<Option<FileFacts>> {
    let names = conn.query_row(
        "SELECT m.file_name, m.parent_dir, m.extension, r.path, m.size_bytes
           FROM media_files m JOIN library_roots r ON r.id = m.root_id
          WHERE m.id = ?1",
        params![file_id],
        |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, i64>(4)?,
            ))
        },
    );
    let (file_name, parent_dir, extension, root_path, size_bytes) = match names {
        Ok(names) => names,
        Err(rusqlite::Error::QueryReturnedNoRows) => return Ok(None),
        Err(e) => return Err(e),
    };
    let shape = crate::aspect::shape_for_file(conn, file_id);
    let folder_shared = folder_shared(conn, file_id)?;
    Ok(Some(FileFacts {
        details: details_for_file(conn, file_id),
        picture_aspect: shape.map(|s| s.main),
        picture_aspect_alt: shape.and_then(|s| s.alt),
        file_name,
        parent_dir,
        extension,
        root_path,
        folder_shared,
        size_bytes,
    }))
}

#[derive(Serialize, Clone)]
pub struct ProbeProgress {
    pub done: usize,
    pub total: usize,
}

/// How many unreadable files a scan names; more are counted.
const FAILED_NAMED: usize = 20;

#[derive(Serialize, Default)]
pub struct ProbeReport {
    /// Files read successfully on this pass.
    pub read: usize,
    /// Files ffprobe could not read. Kept, and tried again when they change.
    pub failed: usize,
    /// The first of them by path, so the scan can name them (at most
    /// `FAILED_NAMED`); the rest only counted.
    pub failed_paths: Vec<String>,
    /// ffprobe was not found, so nothing was read.
    pub unavailable: bool,
}

impl ProbeReport {
    /// One more file that could not be read, named if there is room.
    pub(crate) fn add_failed(&mut self, path: &str) {
        self.failed += 1;
        if self.failed_paths.len() < FAILED_NAMED {
            self.failed_paths.push(path.to_owned());
        }
    }
}

/// Tauri command: read every file that needs it. The scan's last step before
/// intro detection.
///
/// One file at a time, and none while a film plays: short reads, at normal
/// priority (`ffmpeg::short_question`). The first run over a library is
/// a fraction of a second per file; later scans read only what changed.
#[tauri::command]
pub async fn probe_library(app: tauri::AppHandle) -> Result<ProbeReport, String> {
    // Where no program can be run there is no ffprobe to look for, and
    // nothing to say about not finding one. Android reads with its own
    // extractor instead (probe_android.rs).
    if !crate::capabilities::current().runs_programs {
        #[cfg(target_os = "android")]
        return crate::probe_android::probe_library(app).await;
        #[cfg(not(target_os = "android"))]
        return Ok(ProbeReport::default());
    }
    let Some(running) = app
        .state::<crate::jobs::Jobs>()
        .try_start(crate::jobs::Job::Probe)
    else {
        return Ok(ProbeReport::default());
    };

    // Only the reading is done under the database lock; which ffmpeg runs is
    // found below, off it (it starts programs: R26-05).
    let (configured, files) = {
        let db = app.state::<Db>();
        let conn = db.0.lock().map_err(to_string_err)?;
        (
            crate::settings::setting(&conn, crate::ffmpeg::PATH_KEY),
            pending(&conn).map_err(to_string_err)?,
        )
    };
    if files.is_empty() {
        return Ok(ProbeReport::default());
    }

    crate::jobs::off_main_background(move || {
        let _running = running;
        let ffmpeg = crate::ffmpeg::resolve(configured.as_deref());
        if !available(&ffmpeg) {
            crate::log!(
                "probe: ffprobe not found beside {}; {} file(s) left unread",
                ffmpeg.display(),
                files.len()
            );
            return Ok(ProbeReport {
                unavailable: true,
                ..ProbeReport::default()
            });
        }

        let started = std::time::Instant::now();
        let total = files.len();
        let mut report = ProbeReport::default();
        for (done, file) in files.iter().enumerate() {
            // Between two files: wait while a film plays. No lock is held.
            crate::jobs::wait_for_turn();
            let _ = app.emit(PROGRESS_EVENT, ProbeProgress { done, total });

            // A folder that is offline right now — a NAS asleep, a drive
            // unplugged — is not a file ffprobe failed on. Recording it as one
            // would keep it from being read until the file changed, which a
            // file on a sleeping NAS never does. Left for the next scan.
            // A disc folder is read through its film's clip (disc.rs).
            let path = crate::disc::readable(Path::new(&file.path));
            if !path.is_file() {
                continue;
            }

            let result = probe(&ffmpeg, &path);
            match &result {
                Ok(_) => report.read += 1,
                Err(e) => {
                    report.add_failed(&file.path);
                    crate::log!("probe: could not read file {}: {e}", file.id);
                }
            }
            let db = app.state::<Db>();
            let conn = db.0.lock().map_err(to_string_err)?;
            save(&conn, file, &result).map_err(to_string_err)?;
        }
        crate::log!(
            "probe: read {} file(s), {} failed, in {:.1}s",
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

    fn parse(streams: &str, frames: Option<&str>) -> MediaDetails {
        details_from(
            serde_json::from_str(streams).expect("streams json"),
            frames.map(|f| serde_json::from_str(f).expect("frames json")),
        )
    }

    /// A 4K HDR10 film with a TrueHD Atmos, a DTS-HD MA and an AC-3 track, cut
    /// down from ffprobe 8.1.2's real output (one subtitle kept of many, tags
    /// reduced to language).
    const HDR10_FILM: &str = r#"{
      "streams": [
        { "index": 0, "codec_name": "hevc", "profile": "Main 10", "codec_type": "video",
          "width": 3840, "height": 1600, "sample_aspect_ratio": "1:1",
          "display_aspect_ratio": "12:5", "pix_fmt": "yuv420p10le",
          "color_transfer": "smpte2084", "color_primaries": "bt2020",
          "field_order": "progressive", "r_frame_rate": "24000/1001",
          "avg_frame_rate": "24000/1001",
          "disposition": { "default": 1, "forced": 0, "hearing_impaired": 0, "attached_pic": 0 },
          "tags": { "language": "eng" } },
        { "index": 1, "codec_name": "dts", "profile": "DTS-HD MA", "codec_type": "audio",
          "channels": 8, "channel_layout": "7.1",
          "disposition": { "default": 1, "comment": 0 }, "tags": { "language": "eng" } },
        { "index": 2, "codec_name": "truehd", "profile": "Dolby TrueHD + Dolby Atmos",
          "codec_type": "audio", "channels": 8, "channel_layout": "7.1",
          "disposition": { "default": 0, "comment": 0 }, "tags": { "language": "eng" } },
        { "index": 3, "codec_name": "ac3", "codec_type": "audio", "channels": 6,
          "channel_layout": "5.1(side)",
          "disposition": { "default": 0, "comment": 1 },
          "tags": { "language": "eng", "title": "Commentary" } },
        { "index": 4, "codec_name": "hdmv_pgs_subtitle", "codec_type": "subtitle",
          "disposition": { "default": 0, "forced": 0, "hearing_impaired": 1 },
          "tags": { "language": "eng", "title": "SDH" } }
      ],
      "format": { "format_name": "matroska,webm", "duration": "8160.123000",
                  "bit_rate": "26511880" }
    }"#;

    /// The first frame of the same film: HDR10's static metadata only.
    const HDR10_FRAMES: &str = r#"{ "frames": [ { "side_data_list": [
      { "side_data_type": "H.26[45] User Data Unregistered SEI message" },
      { "side_data_type": "Mastering display metadata",
        "red_x": "34000/50000", "red_y": "16000/50000", "green_x": "13250/50000",
        "green_y": "34500/50000", "blue_x": "7500/50000", "blue_y": "3000/50000",
        "white_point_x": "15635/50000", "white_point_y": "16450/50000",
        "min_luminance": "20/10000", "max_luminance": "10000000/10000" },
      { "side_data_type": "Content light level metadata",
        "max_content": 739, "max_average": 331 }
    ] } ] }"#;

    #[test]
    fn a_4k_hdr10_film_is_described_as_ffprobe_saw_it() {
        let d = parse(HDR10_FILM, Some(HDR10_FRAMES));
        let v = d.video.expect("video");
        assert_eq!(v.codec, "hevc");
        assert_eq!((v.width, v.height), (3840, 1600));
        assert_eq!(v.bit_depth, Some(10));
        assert!((v.frame_rate.unwrap() - 23.976).abs() < 0.001);
        assert!((v.aspect_ratio.unwrap() - 2.4).abs() < 0.001);
        assert!(!v.interlaced);
        assert_eq!(v.transfer, Transfer::Pq);
        assert!(!v.hdr10_plus);
        assert_eq!(v.dolby_vision, None);
        assert_eq!(v.mastering_peak_nits, Some(1000.0));
        assert_eq!((v.max_cll, v.max_fall), (Some(739), Some(331)));

        assert_eq!(d.container.as_deref(), Some("matroska,webm"));
        assert_eq!(d.bit_rate, Some(26_511_880));
        assert!((d.duration_secs.unwrap() - 8160.123).abs() < 1e-6);
    }

    #[test]
    fn every_audio_track_keeps_ffprobes_own_name_for_it() {
        let d = parse(HDR10_FILM, None);
        let names: Vec<(&str, Option<&str>, Option<u32>)> = d
            .audio
            .iter()
            .map(|a| (a.codec.as_str(), a.profile.as_deref(), a.channels))
            .collect();
        assert_eq!(
            names,
            vec![
                ("dts", Some("DTS-HD MA"), Some(8)),
                ("truehd", Some("Dolby TrueHD + Dolby Atmos"), Some(8)),
                ("ac3", None, Some(6)),
            ]
        );
        assert!(d.audio[0].default);
        assert!(d.audio[2].commentary);
        assert_eq!(d.audio[2].title.as_deref(), Some("Commentary"));
        assert_eq!(d.audio[1].language.as_deref(), Some("eng"));
    }

    #[test]
    fn subtitles_keep_their_flags() {
        let d = parse(HDR10_FILM, None);
        assert_eq!(d.subtitles.len(), 1);
        assert!(d.subtitles[0].hearing_impaired);
        assert!(!d.subtitles[0].forced);
    }

    /// Without the frames, the headers still say nearly everything.
    #[test]
    fn a_file_whose_frames_would_not_decode_still_has_its_headers() {
        let v = parse(HDR10_FILM, None).video.unwrap();
        assert_eq!(v.transfer, Transfer::Pq);
        assert_eq!(v.mastering_peak_nits, None);
    }

    /// An MP4 whose poster is stream 0 must not become a 600×900 "film".
    #[test]
    fn cover_art_is_not_the_picture() {
        let d = parse(
            r#"{ "streams": [
              { "index": 0, "codec_type": "video", "codec_name": "mjpeg",
                "width": 600, "height": 900, "disposition": { "attached_pic": 1 } },
              { "index": 1, "codec_type": "video", "codec_name": "h264",
                "width": 1920, "height": 1080, "pix_fmt": "yuv420p",
                "r_frame_rate": "25/1", "avg_frame_rate": "25/1",
                "disposition": { "attached_pic": 0 } }
            ] }"#,
            None,
        );
        let v = d.video.unwrap();
        assert_eq!((v.codec.as_str(), v.width), ("h264", 1920));
        assert_eq!(v.bit_depth, Some(8));
        assert_eq!(v.transfer, Transfer::Sdr);
    }

    #[test]
    fn a_variable_rate_mp4_shows_its_average_rate() {
        let stream = Stream {
            r_frame_rate: Some("90000/1".into()),
            avg_frame_rate: Some("30000/1001".into()),
            ..Stream::default()
        };
        assert!((frame_rate(&stream).unwrap() - 29.97).abs() < 0.001);
    }

    #[test]
    fn chroma_comes_from_the_pixel_format_and_is_never_guessed() {
        let of = |fmt: &str| {
            chroma(&Stream { pix_fmt: Some(fmt.into()), ..Default::default() })
        };
        assert_eq!(of("yuv420p").as_deref(), Some("4:2:0"));
        assert_eq!(of("yuv420p10le").as_deref(), Some("4:2:0"));
        assert_eq!(of("p010le").as_deref(), Some("4:2:0"));
        assert_eq!(of("nv12").as_deref(), Some("4:2:0"));
        assert_eq!(of("yuv422p10le").as_deref(), Some("4:2:2"));
        assert_eq!(of("p210le").as_deref(), Some("4:2:2"));
        assert_eq!(of("yuv444p12le").as_deref(), Some("4:4:4"));
        assert_eq!(of("gbrp10le").as_deref(), Some("4:4:4"));
        assert_eq!(of("pal8"), None);
        assert_eq!(of("gray10le"), None);
        assert_eq!(chroma(&Stream::default()), None);
    }

    #[test]
    fn bit_depth_comes_from_the_pixel_format_when_nothing_else_says() {
        let depth = |fmt: &str| {
            bit_depth(&Stream {
                pix_fmt: Some(fmt.into()),
                ..Stream::default()
            })
        };
        assert_eq!(depth("yuv420p"), Some(8));
        assert_eq!(depth("yuv420p10le"), Some(10));
        assert_eq!(depth("yuv444p12be"), Some(12));
        assert_eq!(depth("p010le"), Some(10));
        assert_eq!(depth("nv12"), Some(8));
    }

    #[test]
    fn an_anamorphic_dvd_is_as_wide_as_it_is_shown() {
        let d = parse(
            r#"{ "streams": [ { "index": 0, "codec_type": "video",
              "codec_name": "mpeg2video", "width": 720, "height": 576,
              "sample_aspect_ratio": "64:45", "field_order": "tt" } ] }"#,
            None,
        );
        let v = d.video.unwrap();
        assert!((v.aspect_ratio.unwrap() - 16.0 / 9.0).abs() < 0.001);
        assert!(v.interlaced);
    }

    #[test]
    fn hlg_and_hdr10_plus_are_recognised() {
        let d = parse(
            r#"{ "streams": [ { "index": 0, "codec_type": "video", "codec_name": "hevc",
              "width": 3840, "height": 2160, "color_transfer": "arib-std-b67" } ] }"#,
            Some(
                r#"{ "frames": [ { "side_data_list": [
                  { "side_data_type": "HDR Dynamic Metadata SMPTE2094-40 (HDR10+)" } ] } ] }"#,
            ),
        );
        let v = d.video.unwrap();
        assert_eq!(v.transfer, Transfer::Hlg);
        assert!(v.hdr10_plus);
    }

    // ---- Dolby Vision ----
    //
    // The RPUs below are what ffprobe 8.1.2 printed for dovi_tool's own test
    // RPUs (assets/tests/fel_orig.bin, mel_orig.bin and profile8.bin in
    // quietvoid/dovi_tool, MIT), put into a short HEVC clip. Trimmed to the
    // fields this module reads.

    /// A profile 7 disc's configuration record, as ffprobe lists it.
    const P7_STREAM: &str = r#"{ "streams": [ { "index": 0, "codec_type": "video",
      "codec_name": "hevc", "width": 3840, "height": 2160, "pix_fmt": "yuv420p10le",
      "color_transfer": "smpte2084",
      "side_data_list": [ { "side_data_type": "DOVI configuration record",
        "dv_version_major": 1, "dv_version_minor": 0, "dv_profile": 7, "dv_level": 6,
        "rpu_present_flag": 1, "el_present_flag": 1, "bl_present_flag": 1,
        "dv_bl_signal_compatibility_id": 6, "dv_md_compression": "none" } ] } ] }"#;

    fn rpu_frame(fields: &str, component: &str) -> String {
        format!(
            r#"{{ "frames": [ {{ "side_data_list": [
              {{ "side_data_type": "Dolby Vision RPU Data" }},
              {{ "side_data_type": "Dolby Vision Metadata", "rpu_type": 2, "rpu_format": 18,
                 "coef_data_type": 0, "coef_log2_denom": 23, "bl_bit_depth": 10,
                 "el_bit_depth": 10, "vdr_bit_depth": 12, {fields},
                 "components": [ {component}, {component}, {component} ] }} ] }} ] }}"#
        )
    }

    const P7_HEADER: &str = r#""vdr_rpu_profile": 1, "bl_video_full_range_flag": 0,
        "el_spatial_resampling_filter_flag": 1, "disable_residual_flag": 0,
        "nlq_method_idc": 0, "nlq_method_idc_name": "linear_dz""#;

    fn fel() -> String {
        rpu_frame(
            P7_HEADER,
            r#"{ "pivots": "0 1023", "nlq_offset": 512, "vdr_in_max": 1048576,
                 "linear_deadzone_slope": 2048, "linear_deadzone_threshold": 0 }"#,
        )
    }

    fn mel() -> String {
        rpu_frame(
            P7_HEADER,
            r#"{ "pivots": "0 1023", "nlq_offset": 0, "vdr_in_max": 8388608,
                 "linear_deadzone_slope": 0, "linear_deadzone_threshold": 0 }"#,
        )
    }

    fn profile8() -> String {
        rpu_frame(
            r#""vdr_rpu_profile": 1, "bl_video_full_range_flag": 0,
               "el_spatial_resampling_filter_flag": 0, "disable_residual_flag": 1,
               "nlq_method_idc": -1, "nlq_method_idc_name": "none""#,
            r#"{ "pivots": "0 1023" }"#,
        )
    }

    #[test]
    fn a_full_enhancement_layer_is_named_fel() {
        let dv = parse(P7_STREAM, Some(&fel())).video.unwrap().dolby_vision.unwrap();
        assert_eq!(dv.profile, 7);
        assert_eq!(dv.level, Some(6));
        assert_eq!(dv.compatibility, Some(6));
        assert_eq!(dv.enhancement_layer, Some(EnhancementLayer::Full));
    }

    #[test]
    fn a_minimal_enhancement_layer_is_named_mel() {
        let dv = parse(P7_STREAM, Some(&mel())).video.unwrap().dolby_vision.unwrap();
        assert_eq!(dv.enhancement_layer, Some(EnhancementLayer::Minimal));
    }

    /// The record says profile 7 but the frames could not be read: say
    /// profile 7 and nothing about the layer, rather than guess.
    #[test]
    fn a_profile_7_without_a_readable_rpu_says_nothing_about_its_layer() {
        let dv = parse(P7_STREAM, None).video.unwrap().dolby_vision.unwrap();
        assert_eq!(dv.profile, 7);
        assert_eq!(dv.enhancement_layer, None);
    }

    /// One component off its do-nothing value is enough to make a layer full.
    #[test]
    fn one_active_component_makes_the_layer_full() {
        let frames = mel().replacen(r#""nlq_offset": 0"#, r#""nlq_offset": 64"#, 1);
        let dv = parse(P7_STREAM, Some(&frames)).video.unwrap().dolby_vision.unwrap();
        assert_eq!(dv.enhancement_layer, Some(EnhancementLayer::Full));
    }

    #[test]
    fn profile_8_has_no_layer_to_name() {
        let stream = P7_STREAM
            .replace(r#""dv_profile": 7"#, r#""dv_profile": 8"#)
            .replace(r#""dv_bl_signal_compatibility_id": 6"#, r#""dv_bl_signal_compatibility_id": 1"#);
        let dv = parse(&stream, Some(&profile8())).video.unwrap().dolby_vision.unwrap();
        assert_eq!((dv.profile, dv.compatibility), (8, Some(1)));
        assert_eq!(dv.enhancement_layer, None);
    }

    /// No configuration record at all — an elementary stream — but an RPU in
    /// every frame: the RPU alone says what it is, by dovi_tool's rule.
    #[test]
    fn the_rpu_alone_names_the_profile() {
        let bare = r#"{ "streams": [ { "index": 0, "codec_type": "video",
          "codec_name": "hevc", "width": 640, "height": 360 } ] }"#;
        let profile = |frames: &str| parse(bare, Some(frames)).video.unwrap().dolby_vision;

        let p7 = profile(&fel()).unwrap();
        assert_eq!((p7.profile, p7.enhancement_layer), (7, Some(EnhancementLayer::Full)));
        let p8 = profile(&profile8()).unwrap();
        assert_eq!((p8.profile, p8.enhancement_layer), (8, None));
        let p5 = profile(&profile8().replace(
            r#""vdr_rpu_profile": 1, "bl_video_full_range_flag": 0"#,
            r#""vdr_rpu_profile": 0, "bl_video_full_range_flag": 1"#,
        ))
        .unwrap();
        assert_eq!(p5.profile, 5);
    }

    /// A UHD Blu-ray M2TS as ffprobe 9.0.2 reads it: the HDR10 base layer on
    /// 0x1011 with no record, the profile 7 enhancement layer on 0x1015 with
    /// the record (enhancement layer present, base layer not).
    const BLURAY_SPLIT: &str = r#"{ "streams": [
        { "index": 0, "id": "0x1011", "codec_name": "hevc", "profile": "Main 10",
          "codec_type": "video", "width": 3840, "height": 2160, "pix_fmt": "yuv420p10le",
          "color_transfer": "smpte2084", "r_frame_rate": "24000/1001" },
        { "index": 1, "id": "0x1015", "codec_name": "hevc", "profile": "Main 10",
          "codec_type": "video", "width": 1920, "height": 1080,
          "side_data_list": [ { "side_data_type": "DOVI configuration record",
            "dv_version_major": 1, "dv_version_minor": 0, "dv_profile": 7, "dv_level": 6,
            "rpu_present_flag": 1, "el_present_flag": 1, "bl_present_flag": 0,
            "dv_bl_signal_compatibility_id": 0 } ] }
      ], "format": { "duration": "20.0" } }"#;

    #[test]
    fn a_blu_ray_style_file_is_dolby_vision_from_its_enhancement_layer_stream() {
        let v = parse(BLURAY_SPLIT, None).video.unwrap();
        // The base layer is the picture; the record comes from the other stream.
        assert_eq!((v.width, v.stream_index), (3840, Some(0)));
        let dv = v.dolby_vision.expect("profile from the enhancement-layer stream");
        assert_eq!((dv.profile, dv.level), (7, Some(6)));
        let streams: ProbeOutput = serde_json::from_str(BLURAY_SPLIT).unwrap();
        assert_eq!(split_enhancement_layer(&streams.streams).map(|s| s.index), Some(1));
    }

    /// The same disc when the enhancement-layer stream (0x1015) has no
    /// configuration record: only its frames carry the RPU.
    const BLURAY_NO_RECORD: &str = r#"{ "streams": [
        { "index": 0, "id": "0x1011", "codec_name": "hevc", "profile": "Main 10",
          "codec_type": "video", "width": 3840, "height": 2160, "pix_fmt": "yuv420p10le",
          "color_transfer": "smpte2084", "r_frame_rate": "24000/1001" },
        { "index": 1, "id": "0x1015", "codec_name": "hevc", "profile": "Main 10",
          "codec_type": "video", "width": 1920, "height": 1080 }
      ], "format": { "duration": "20.0" } }"#;

    #[test]
    fn an_enhancement_layer_without_a_record_is_dolby_vision_from_its_rpu() {
        let streams: ProbeOutput = serde_json::from_str(BLURAY_NO_RECORD).unwrap();
        // Not a recorded layer; a candidate to check for an RPU.
        assert!(split_enhancement_layer(&streams.streams).is_none());
        assert_eq!(unrecorded_enhancement_candidate(&streams.streams).map(|s| s.index), Some(1));
        let frames: FramesOutput = serde_json::from_str(&fel()).unwrap();
        assert!(frames_carry_rpu(&frames));
        // Frames of both streams, as the reader joins them.
        let dv = parse(BLURAY_NO_RECORD, Some(&fel())).video.unwrap().dolby_vision;
        let dv = dv.expect("profile from the RPU alone");
        assert_eq!((dv.profile, dv.enhancement_layer), (7, Some(EnhancementLayer::Full)));
        // Without an RPU anywhere there is nothing to say.
        assert!(parse(BLURAY_NO_RECORD, None).video.unwrap().dolby_vision.is_none());
        let plain: FramesOutput = serde_json::from_str(r#"{ "frames": [ { "side_data_list": [] } ] }"#).unwrap();
        assert!(!frames_carry_rpu(&plain));
    }

    #[test]
    fn a_single_track_film_has_no_split_enhancement_layer() {
        let streams: ProbeOutput = serde_json::from_str(HDR10_FILM).unwrap();
        assert!(split_enhancement_layer(&streams.streams).is_none());
    }

    #[test]
    fn a_file_without_dolby_vision_has_none() {
        let v = parse(HDR10_FILM, Some(HDR10_FRAMES)).video.unwrap();
        assert_eq!(v.dolby_vision, None);
    }

    // ---- 3D ----

    /// A half side-by-side film as ffmpeg 9 writes and reads it: the Matroska
    /// `StereoMode` both as ffprobe's side data and as its tag.
    fn stereo_film(side: &str, tag: &str, profile: &str) -> String {
        format!(
            r#"{{ "streams": [ {{ "index": 0, "codec_name": "h264", "profile": "{profile}",
              "codec_type": "video", "width": 1920, "height": 1080,
              "tags": {{ {tag} }}, "side_data_list": [ {side} ] }} ] }}"#
        )
    }

    fn stereo_of(json: &str) -> Option<Stereo> {
        parse(json, None).video.unwrap().stereo
    }

    #[test]
    fn the_streams_stereo_side_data_names_the_layout() {
        let side = |kind: &str, inverted: u8| {
            format!(
                r#"{{ "side_data_type": "Stereo 3D", "type": "{kind}", "inverted": {inverted},
                  "view": "packed", "primary_eye": "none" }}"#
            )
        };
        let sbs = stereo_of(&stereo_film(&side("side by side", 0), "", "High")).unwrap();
        assert_eq!(sbs, Stereo { layout: "sbs".into(), inverted: false });
        let tab = stereo_of(&stereo_film(&side("top and bottom", 1), "", "High")).unwrap();
        assert_eq!(tab, Stereo { layout: "tab".into(), inverted: true });
        let other = stereo_of(&stereo_film(&side("frame alternate", 0), "", "High")).unwrap();
        assert_eq!(other.layout, "frame alternate");
        assert_eq!(stereo_of(&stereo_film(&side("2D", 0), "", "High")), None);
    }

    #[test]
    fn the_matroska_tag_answers_when_there_is_no_side_data() {
        let tag = |mode: &str| stereo_film("", &format!(r#""stereo_mode": "{mode}""#), "High");
        assert_eq!(stereo_of(&tag("left_right")).unwrap().layout, "sbs");
        assert!(stereo_of(&tag("right_left")).unwrap().inverted);
        assert_eq!(stereo_of(&tag("bottom_top")).unwrap(), Stereo { layout: "tab".into(), inverted: true });
        assert_eq!(stereo_of(&tag("mono")), None);
    }

    #[test]
    fn mvc_is_read_from_the_streams_profile() {
        let mvc = stereo_of(&stereo_film("", "", "Stereo High")).unwrap();
        assert_eq!(mvc.layout, "mvc");
        assert_eq!(stereo_of(&stereo_film("", "", "Multiview High")).unwrap().layout, "mvc");
    }

    #[test]
    fn a_2d_file_has_no_stereo_and_older_details_still_read() {
        assert_eq!(parse(HDR10_FILM, None).video.unwrap().stereo, None);
        // Stored before version 4: no `stereo` key at all.
        let mut stored = serde_json::to_value(parse(HDR10_FILM, None)).unwrap();
        stored["video"].as_object_mut().unwrap().remove("stereo");
        let back: MediaDetails = serde_json::from_value(stored).unwrap();
        assert_eq!(back.video.unwrap().stereo, None);
    }

    /// Stored as JSON and read back by the detail page; the names in it are
    /// what the frontend matches on.
    #[test]
    fn details_survive_being_stored() {
        let d = parse(P7_STREAM, Some(&fel()));
        let text = serde_json::to_string(&d).unwrap();
        assert!(text.contains(r#""enhancement_layer":"FEL""#), "{text}");
        assert!(text.contains(r#""transfer":"pq""#), "{text}");
        let back: MediaDetails = serde_json::from_str(&text).unwrap();
        assert_eq!(back, d);
    }

    // ---- keeping it ----

    fn library() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
        crate::db::migrate(&conn).map_err(|e| e.to_string()).unwrap();
        conn.execute_batch(
            "INSERT INTO library_roots (id, path, kind, added_at) VALUES (1, 'D:\\Media', 'movies', 0);
             INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                                      size_bytes, modified_at, first_seen_at, last_seen_at)
             VALUES (1, 1, 'D:\\Media\\A film.mkv', 'D:\\Media', 'A film.mkv', 'mkv', 100, 5, 0, 0),
                    (2, 1, 'D:\\Media\\Another.mkv', 'D:\\Media', 'Another.mkv', 'mkv', 200, 5, 0, 0);",
        )
        .unwrap();
        conn
    }

    /// Reading the new file is enough: nobody has to play it for a partial
    /// download's false tick to go.
    #[test]
    fn reading_a_file_that_changed_size_decides_its_tick() {
        let conn = library();
        conn.execute(
            "INSERT INTO playback_state (file_id, position_secs, duration_secs, completed, updated_at)
             VALUES (1, 0, 600, 1, 0)",
            [],
        )
        .unwrap();
        crate::history::file_changed_size(&conn, 1).unwrap();
        let file = Pending { id: 1, path: String::new(), size: 300, modified: 6 };
        let read = |secs| Ok(MediaDetails { duration_secs: Some(secs), ..Default::default() });
        let ticked = |conn: &Connection| -> i64 {
            conn.query_row("SELECT completed FROM playback_state WHERE file_id = 1", [], |r| r.get(0))
                .unwrap()
        };
        save(&conn, &file, &read(610.0)).unwrap();
        assert_eq!(ticked(&conn), 1, "as long as the old copy: nothing shown");
        save(&conn, &file, &read(5400.0)).unwrap();
        assert_eq!(ticked(&conn), 0);
    }

    /// The scan names the files it could not read, so a person can find
    /// them; past `FAILED_NAMED` they are only counted.
    #[test]
    fn a_report_names_the_first_unreadable_files() {
        let mut report = ProbeReport::default();
        for i in 0..FAILED_NAMED + 5 {
            report.add_failed(&format!("D:/Media/{i}.mkv"));
        }
        assert_eq!(report.failed, FAILED_NAMED + 5);
        assert_eq!(report.failed_paths.len(), FAILED_NAMED);
        assert_eq!(report.failed_paths[0], "D:/Media/0.mkv");
    }

    fn pending_ids(conn: &Connection) -> Vec<i64> {
        pending(conn).unwrap().iter().map(|p| p.id).collect()
    }

    #[test]
    fn a_file_is_read_once() {
        let conn = library();
        assert_eq!(pending_ids(&conn), vec![1, 2]);
        for file in pending(&conn).unwrap() {
            save(&conn, &file, &Ok(parse(HDR10_FILM, None))).unwrap();
        }
        assert!(pending_ids(&conn).is_empty());
        assert_eq!(details_for_file(&conn, 1).unwrap(), parse(HDR10_FILM, None));
    }

    /// A download that finished since it was read, or a file replaced by a
    /// better copy, is read again.
    #[test]
    fn a_changed_file_is_read_again() {
        let conn = library();
        for file in pending(&conn).unwrap() {
            save(&conn, &file, &Ok(MediaDetails::default())).unwrap();
        }
        conn.execute("UPDATE media_files SET size_bytes = 300 WHERE id = 2", []).unwrap();
        assert_eq!(pending_ids(&conn), vec![2]);
    }

    /// A file ffprobe cannot read is remembered as such — not retried on
    /// every scan, and never shown as details.
    #[test]
    fn a_failure_is_kept_and_not_retried_until_the_file_changes() {
        let conn = library();
        let files = pending(&conn).unwrap();
        save(&conn, &files[0], &Err("Invalid data found when processing input".into())).unwrap();
        assert_eq!(pending_ids(&conn), vec![2]);
        assert_eq!(details_for_file(&conn, 1), None);
    }

    /// An hour and more goes by, as far as the kept rows know.
    fn later(conn: &Connection) {
        conn.execute("UPDATE media_probe SET probed_at = probed_at - ?1", [LATE_PAUSE + 1]).unwrap();
    }

    /// Late is not unreadable: such a file is read again, after the others and
    /// not at once, and a row that 0.27 kept with the same words is too.
    #[test]
    fn a_file_that_was_late_is_read_again() {
        let conn = library();
        let files = pending(&conn).unwrap();
        save(&conn, &files[0], &Err("ffprobe took too long reading the file".into())).unwrap();
        assert_eq!(pending_ids(&conn), vec![2], "not in the same hour");
        later(&conn);
        assert_eq!(pending_ids(&conn), vec![2, 1], "after the one never read");
        save(&conn, &files[0], &Ok(parse(HDR10_FILM, None))).unwrap();
        later(&conn);
        assert_eq!(pending_ids(&conn), vec![2]);
        let error: Option<String> =
            conn.query_row("SELECT error FROM media_probe WHERE file_id = 1", [], |r| r.get(0)).unwrap();
        assert_eq!(error, None);
    }

    /// One that hangs every time costs its limit three times, then no more
    /// until the file changes.
    #[test]
    fn a_file_that_is_always_late_is_given_up_after_three_tries() {
        let conn = library();
        let mut file = pending(&conn).unwrap().remove(0);
        let mut tries = 0;
        while pending_ids(&conn).contains(&1) && tries < 10 {
            save(&conn, &file, &Err(LATE.into())).unwrap();
            tries += 1;
            later(&conn);
        }
        assert_eq!(tries, 3);

        conn.execute("UPDATE media_files SET size_bytes = 300 WHERE id = 1", []).unwrap();
        file.size = 300;
        save(&conn, &file, &Err(LATE.into())).unwrap();
        later(&conn);
        assert!(pending_ids(&conn).contains(&1), "a changed file starts over");
    }

    /// An ffprobe that answers for the header and hangs on the first frames.
    #[test]
    fn a_read_that_hangs_on_the_frames_says_so() {
        let dir = crate::ffmpeg::tests::test_dir("late-frames");
        let ffmpeg = crate::ffmpeg::tests::fake_program(&dir, "ffmpeg", "", 0);
        let ffprobe = crate::ffmpeg::tests::fake_program(&dir, "ffprobe", "", 0);
        std::fs::write(dir.join("head.json"), HDR10_FILM).unwrap();
        let head = dir.join("head.json").display().to_string();
        let script = if cfg!(windows) {
            format!("@echo off\r\nif \"%5\"==\"-show_format\" (type \"{head}\") else (ping -n 10 127.0.0.1 >nul)\r\n")
        } else {
            format!("#!/bin/sh\nif [ \"$5\" = -show_format ]; then cat '{head}'; else sleep 10; fi\n")
        };
        std::fs::write(&ffprobe, script).unwrap();
        let read = probe_within(&ffmpeg, Path::new("film.mkv"), std::time::Duration::from_millis(300)).unwrap();
        assert_eq!(read, MediaDetails { late: true, ..parse(HDR10_FILM, None) });
    }

    /// Late in the first frames only: what the header said is shown, and the
    /// rest is asked for again. A later read that is late takes nothing away.
    #[test]
    fn details_without_their_frames_are_kept_and_completed_later() {
        let conn = library();
        let file = pending(&conn).unwrap().remove(0);
        let header = MediaDetails { late: true, ..parse(HDR10_FILM, None) };
        save(&conn, &file, &Ok(header)).unwrap();
        assert_eq!(details_for_file(&conn, 1).unwrap(), parse(HDR10_FILM, None));
        later(&conn);
        assert!(pending_ids(&conn).contains(&1));

        save(&conn, &file, &Err(LATE.into())).unwrap();
        assert_eq!(details_for_file(&conn, 1).unwrap(), parse(HDR10_FILM, None));
        later(&conn);
        assert!(pending_ids(&conn).contains(&1), "two of three");
    }

    #[test]
    fn a_missing_file_is_not_read() {
        let conn = library();
        conn.execute("UPDATE media_files SET missing = 1 WHERE id = 1", []).unwrap();
        assert_eq!(pending_ids(&conn), vec![2]);
    }

    #[test]
    fn a_newer_reader_reads_everything_again() {
        let conn = library();
        for file in pending(&conn).unwrap() {
            save(&conn, &file, &Ok(MediaDetails::default())).unwrap();
        }
        conn.execute("UPDATE media_probe SET probe_version = ?1", [MIN_VERSION - 1])
            .unwrap();
        assert_eq!(pending_ids(&conn), vec![1, 2]);
    }

    /// Version 5 added the chroma. Files read before it are read again only
    /// where the stored profile leaves 4:2:2 / 4:4:4 possible; a plain Main /
    /// High profile is 4:2:0 by definition, so nothing new would be learned.
    #[test]
    fn older_files_are_read_again_for_chroma_only_where_it_could_differ() {
        let conn = library();
        for file in pending(&conn).unwrap() {
            save(&conn, &file, &Ok(MediaDetails::default())).unwrap();
        }
        let set = |id: i64, version: i64, video: &str| {
            conn.execute(
                "UPDATE media_probe SET probe_version = ?1, details = ?2 WHERE file_id = ?3",
                params![version, format!("{{\"video\":{video}}}"), id],
            )
            .unwrap();
        };
        // 1: old read, Main 10 (always 4:2:0). 2: old read, Rext (could be 4:4:4).
        set(1, MIN_VERSION, r#"{"codec":"hevc","profile":"Main 10"}"#);
        set(2, MIN_VERSION, r#"{"codec":"hevc","profile":"Rext"}"#);
        assert_eq!(pending_ids(&conn), vec![2]);
        // A file read at the current version is never asked again, whatever it is.
        set(2, PROBE_VERSION, r#"{"codec":"hevc","profile":"Rext"}"#);
        assert!(pending_ids(&conn).is_empty());
        // No profile stored: unknown, so read again; no video at all: nothing to learn.
        set(1, MIN_VERSION, r#"{"codec":"prores","profile":null}"#);
        assert_eq!(pending_ids(&conn), vec![1]);
        conn.execute("UPDATE media_probe SET probe_version = ?1, details = '{\"video\":null}' WHERE file_id = 1", [MIN_VERSION]).unwrap();
        assert!(pending_ids(&conn).is_empty());
    }

    /// R27-01: a row saved by this build is never asked again, for each
    /// clause, the HEVC .m2ts without Dolby Vision included.
    #[test]
    fn a_row_saved_now_is_never_pending() {
        let conn = library();
        for file in pending(&conn).unwrap() {
            save(&conn, &file, &Ok(MediaDetails::default())).unwrap();
        }
        let details = r#"{"container":"mpegts","video":{"codec":"hevc","profile":"Rext","dolby_vision":null}}"#;
        conn.execute(
            "UPDATE media_probe SET probe_version = ?1, details = ?2",
            params![PROBE_VERSION, details],
        )
        .unwrap();
        assert!(pending_ids(&conn).is_empty());
        // Below the version that added the check, a computer asks once more.
        conn.execute("UPDATE media_probe SET probe_version = ?1", [EL_RPU_VERSION - 1]).unwrap();
        if EL_RPU_VERSION > 0 {
            assert_eq!(pending_ids(&conn).len(), 2);
        }
    }

    /// A film in another film's folder does not take that folder's name;
    /// a film beside its own extras, or beside unmatched files, does.
    #[test]
    fn a_folder_shared_with_another_title_is_not_read() {
        let conn = library();
        conn.execute_batch(
            "INSERT INTO titles (id, kind, provider, provider_id, title, fetched_at) VALUES
                 (1, 'movie', 'tmdb', '1', 'A film', 0), (2, 'movie', 'tmdb', '2', 'Another', 0);
             INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                                      size_bytes, modified_at, first_seen_at, last_seen_at, title_id)
             VALUES (3, 1, 'D:\\Media\\Extra.mkv', 'D:\\Media', 'Extra.mkv', 'mkv', 1, 1, 0, 0, NULL);
             UPDATE media_files SET title_id = 1 WHERE id = 1;",
        )
        .unwrap();
        // File 2 is unmatched and file 3 has no title: neither is another title.
        assert!(!folder_shared(&conn, 1).unwrap());
        conn.execute("UPDATE media_files SET title_id = 2 WHERE id = 2", []).unwrap();
        assert!(folder_shared(&conn, 1).unwrap());
        assert!(folder_shared(&conn, 2).unwrap());
    }

    /// A season's files, on disk, in episode order; other seasons and missing
    /// files left out.
    #[test]
    fn a_season_is_its_own_files_in_order() {
        let conn = library();
        conn.execute_batch(
            "INSERT INTO titles (id, kind, provider, provider_id, title, fetched_at)
                 VALUES (1, 'series', 'tmdb', '1', 'A show', 0);
             INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                                      size_bytes, modified_at, first_seen_at, last_seen_at,
                                      title_id, parsed_season, parsed_episode, missing)
             VALUES (3, 1, 'D:\\S2E2.mkv', 'D:\\', 'S2E2.mkv', 'mkv', 1, 1, 0, 0, 1, 2, 2, 0),
                    (4, 1, 'D:\\S2E1.mkv', 'D:\\', 'S2E1.mkv', 'mkv', 1, 1, 0, 0, 1, 2, 1, 0),
                    (5, 1, 'D:\\S2E3.mkv', 'D:\\', 'S2E3.mkv', 'mkv', 1, 1, 0, 0, 1, 2, 3, 1),
                    (6, 1, 'D:\\S1E1.mkv', 'D:\\', 'S1E1.mkv', 'mkv', 1, 1, 0, 0, 1, 1, 1, 0);",
        )
        .unwrap();
        assert_eq!(season_files(&conn, 1, 2).unwrap(), vec![4, 3]);
        let facts = facts_for(&conn, 4).unwrap().unwrap();
        assert_eq!(facts.file_name, "S2E1.mkv");
        assert!(facts_for(&conn, 99).unwrap().is_none());
    }

    /// Removing a file from the library removes what was read from it.
    #[test]
    fn details_go_with_their_file() {
        let conn = library();
        for file in pending(&conn).unwrap() {
            save(&conn, &file, &Ok(MediaDetails::default())).unwrap();
        }
        conn.execute("DELETE FROM media_files WHERE id = 1", []).unwrap();
        let left: i64 = conn
            .query_row("SELECT COUNT(*) FROM media_probe", [], |r| r.get(0))
            .unwrap();
        assert_eq!(left, 1);
    }

    /// For developers: what this module makes of any file, as the JSON the
    /// detail page will get. Run with `KINEMA_PROBE_FILE` set to a video's
    /// path and `--ignored --nocapture`.
    #[test]
    #[ignore = "reads the file named in KINEMA_PROBE_FILE"]
    fn probe_the_file_named_in_the_environment() {
        let Ok(path) = std::env::var("KINEMA_PROBE_FILE") else {
            return;
        };
        let started = std::time::Instant::now();
        let details = probe(&crate::ffmpeg::under_test(), Path::new(&path)).expect("probe");
        println!("{}", serde_json::to_string_pretty(&details).unwrap());
        println!("read in {:.2}s", started.elapsed().as_secs_f64());
    }

    /// The real thing, when ffprobe is installed: a file this module made
    /// itself, so nothing about it depends on the machine's library.
    #[test]
    #[ignore = "needs ffmpeg and ffprobe on PATH"]
    fn reads_a_real_file_end_to_end() {
        let dir = std::env::temp_dir().join(format!("kinema-probe-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("test.mkv");
        let status = Command::new("ffmpeg")
            .args(["-v", "error", "-y", "-f", "lavfi", "-i"])
            .arg("testsrc2=size=1280x720:rate=24000/1001")
            .args(["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000"])
            .args(["-t", "1", "-pix_fmt", "yuv420p10le", "-c:v", "libx265"])
            .args(["-x265-params", "log-level=error:transfer=smpte2084:colorprim=bt2020"])
            .args(["-c:a", "ac3", "-ac", "6", "-metadata:s:a:0", "language=eng"])
            .arg(&file)
            .status()
            .expect("ffmpeg");
        assert!(status.success());

        let d = probe(&crate::ffmpeg::under_test(), &file).expect("probe");
        let _ = std::fs::remove_dir_all(&dir);
        let v = d.video.unwrap();
        assert_eq!((v.codec.as_str(), v.width, v.height), ("hevc", 1280, 720));
        assert_eq!(v.bit_depth, Some(10));
        assert_eq!(v.transfer, Transfer::Pq);
        assert!((v.frame_rate.unwrap() - 23.976).abs() < 0.001);
        assert_eq!(d.audio.len(), 1);
        assert_eq!(d.audio[0].codec, "ac3");
        assert_eq!(d.audio[0].channels, Some(6));
        assert_eq!(d.audio[0].language.as_deref(), Some("eng"));
    }

    #[test]
    fn the_enhancement_layer_is_never_read_alone() {
        let args = enhancement_read_args();
        let after = |flag: &str| args[args.iter().position(|a| a == flag).unwrap() + 1].clone();
        assert_eq!(after("-select_streams"), "v");
        let read: FramesOutput = serde_json::from_str(
            r#"{ "frames": [ { "stream_index": 0 }, { "stream_index": 1 },
                 { "stream_index": 0 }, { "stream_index": 1 }, { "stream_index": 1 } ] }"#,
        )
        .unwrap();
        let second = frames_of_stream(read, 1).unwrap();
        assert_eq!(second.frames.len(), 2);
        assert!(second.frames.iter().all(|f| f.stream_index == Some(1)));
        let read: FramesOutput =
            serde_json::from_str(r#"{ "frames": [ { "stream_index": 0 } ] }"#).unwrap();
        assert!(frames_of_stream(read, 1).is_none());
    }

    #[test]
    fn a_layer_with_no_frames_is_not_read_again() {
        let one = || -> FramesOutput {
            serde_json::from_str(r#"{ "frames": [ { "stream_index": 0 } ] }"#).unwrap()
        };
        let (joined, split) = join_layers(Some(one()), None);
        assert!(!split);
        assert_eq!(joined.unwrap().frames.len(), 1);
        let (joined, split) = join_layers(Some(one()), Some(one()));
        assert!(split);
        assert_eq!(joined.unwrap().frames.len(), 2);
    }

    /// R27-04 on real files made here: a transport stream with a second HEVC
    /// stream, its layer's RPU generated (no film's data), and the same file
    /// with that stream's packets cut out but still declared.
    #[test]
    #[ignore = "needs ffmpeg with libx265, and ffprobe, on PATH"]
    fn an_empty_second_stream_does_not_read_the_whole_file() {
        use dolby_vision::rpu::dovi_rpu::DoviRpu;
        use dolby_vision::rpu::generate::GenerateConfig;

        let dir = std::env::temp_dir().join(format!("skrin-el-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let ffmpeg = crate::ffmpeg::under_test();
        let run = |args: &[&str]| {
            let status = Command::new(&ffmpeg)
                .current_dir(&dir)
                .args(["-v", "error", "-y"])
                .args(args)
                .status()
                .expect("ffmpeg");
            assert!(status.success(), "{args:?}");
        };
        run(&[
            "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=24,noise=alls=60:allf=t",
            "-t", "20", "-pix_fmt", "yuv420p10le", "-c:v", "libx265", "-preset", "ultrafast",
            "-x265-params", "log-level=error:aud=1:bframes=0:qp=12", "base.mp4",
        ]);
        run(&["-i", "base.mp4", "-c", "copy", "-bsf:v", "hevc_mp4toannexb", "base.hevc"]);

        // An RPU after each frame: before the next access unit delimiter.
        let rpu = DoviRpu::profile81_config(&GenerateConfig::default())
            .unwrap()
            .write_hevc_unspec62_nalu()
            .unwrap();
        let nal = [&[0, 0, 0, 1][..], &rpu].concat();
        let base = std::fs::read(dir.join("base.hevc")).unwrap();
        let aud = [0, 0, 0, 1, 35 << 1];
        let mut layer = Vec::new();
        for i in 0..base.len() {
            if i > 0 && base[i..].starts_with(&aud) {
                layer.extend_from_slice(&nal);
            }
            layer.push(base[i]);
        }
        layer.extend_from_slice(&nal);
        std::fs::write(dir.join("layer.hevc"), layer).unwrap();
        run(&["-r", "24", "-i", "layer.hevc", "-c", "copy", "layer.mp4"]);
        run(&[
            "-i", "base.mp4", "-i", "layer.mp4", "-map", "0:v", "-map", "1:v", "-c", "copy",
            "-f", "mpegts", "two.ts",
        ]);

        // With its packets there, the layer is found by its RPU.
        let full = probe(&ffmpeg, &dir.join("two.ts")).expect("probe").video.unwrap();
        assert_eq!(full.dolby_vision.expect("RPU in the second stream").profile, 8);

        // The second video stream is PID 0x101; its table entry stays.
        let two = std::fs::read(dir.join("two.ts")).unwrap();
        let cut: Vec<u8> = two
            .chunks(188)
            .filter(|p| (u16::from(p[1] & 0x1f) << 8 | u16::from(p[2])) != 0x101)
            .flatten()
            .copied()
            .collect();
        let empty = dir.join("empty.ts");
        std::fs::write(&empty, &cut).unwrap();

        let started = std::time::Instant::now();
        let video = probe(&ffmpeg, &empty).expect("probe").video.unwrap();
        println!("probe of {} bytes took {:?}", cut.len(), started.elapsed());
        assert!(video.dolby_vision.is_none());

        // How much that read takes from the disk, as ffprobe counts it.
        let output = Command::new(crate::ffmpeg::probe_binary(&ffmpeg))
            .args(["-v", "debug", "-of", "json"])
            .args(enhancement_read_args())
            .arg(&empty)
            .output()
            .expect("ffprobe");
        let log = String::from_utf8_lossy(&output.stderr);
        let read: usize = log
            .lines()
            .find_map(|l| l.split("Statistics: ").nth(1)?.split(' ').next()?.parse().ok())
            .expect("ffprobe's count of bytes read");
        let _ = std::fs::remove_dir_all(&dir);
        println!("read {read} of {} bytes", cut.len());
        assert!(read < cut.len() / 2, "read {read} of {}", cut.len());
    }

    /// The newer formats, read from files ffmpeg makes here (the same clips
    /// as scripts/make-format-clips.sh): the names ffprobe gives them and
    /// what the probe keeps.
    #[test]
    #[ignore = "needs ffmpeg with libvvenc, libsvtav1, libvpx-vp9, libx265 on PATH"]
    fn reads_the_newer_formats() {
        let dir = std::env::temp_dir().join(format!("kinema-formats-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let make = |name: &str, vf: &str, encoder: &[&str]| {
            let file = dir.join(name);
            let status = Command::new("ffmpeg")
                .args(["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=24"])
                .args(["-t", "1", "-vf", vf])
                .args(encoder)
                .arg(&file)
                .status()
                .expect("ffmpeg");
            assert!(status.success(), "{name}");
            probe(&crate::ffmpeg::under_test(), &file).expect("probe").video.unwrap()
        };
        let hdr = "setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc,format=yuv420p10le";
        let v = make("vvc.mkv", hdr, &["-c:v", "libvvenc", "-preset", "faster"]);
        assert_eq!((v.codec.as_str(), v.bit_depth, v.transfer), ("vvc", Some(10), Transfer::Pq));
        assert_eq!(v.chroma.as_deref(), Some("4:2:0"));
        let v = make("av1.mkv", hdr, &["-c:v", "libsvtav1"]);
        assert_eq!((v.codec.as_str(), v.bit_depth, v.transfer), ("av1", Some(10), Transfer::Pq));
        let v = make("vp9.webm", hdr, &["-c:v", "libvpx-vp9", "-deadline", "realtime"]);
        assert_eq!((v.codec.as_str(), v.bit_depth, v.transfer), ("vp9", Some(10), Transfer::Pq));
        let v = make("12.mkv", "format=yuv420p12le", &["-c:v", "libx265", "-x265-params", "log-level=error"]);
        assert_eq!((v.codec.as_str(), v.bit_depth), ("hevc", Some(12)));
        let v = make("444.mkv", "format=yuv444p", &["-c:v", "libx264"]);
        assert_eq!((v.codec.as_str(), v.chroma.as_deref()), ("h264", Some("4:4:4")));
        let v = make("422.mov", "format=yuv422p10le", &["-c:v", "prores_ks"]);
        assert_eq!((v.codec.as_str(), v.chroma.as_deref(), v.bit_depth), ("prores", Some("4:2:2"), Some(10)));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
