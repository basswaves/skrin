//! A Dolby Vision film's own metadata frame by frame, a few seconds at a
//! time, for the stats panel's Dolby Vision tab (notes: STATS-PANEL.md,
//! "Live Dolby Vision and queues").
//!
//! mpv passes on only L1 (the frame's brightness); the trims the grader made
//! for other screens (L2, L8), the picture's active area (L5) and the rest
//! sit in each frame's RPU, which is read here, from the file, while the
//! tab is open. The RPU is the last NAL unit of a frame — a few hundred
//! bytes of a frame of 100 kB or more — so only each frame's last
//! [`TAIL`] bytes are read (Matroska and MP4, on a drive or a share), and
//! the RPU is found from the end and read by the `dolby_vision` crate.
//!
//! What is shown is the file's metadata, nothing more: Skrin's tone mapping
//! (mpv, libplacebo) uses L1; the trims are for screens that play Dolby
//! Vision themselves.
//!
//! A UHD Blu-ray's transport stream keeps the RPU in a second picture
//! stream, the enhancement layer (PID 0x1015 on discs): its packets are
//! walked in order as `ts_audio.rs` walks a sound track's, and the RPU is
//! the last NAL unit of each of its pictures. HDR10+ (SMPTE ST 2094-40, a
//! prefix SEI) sits near the start of each base-layer picture: each frame's
//! first [`HEAD`] bytes are read for it, in every container.

use crate::mkv_audio::Mkv;
use crate::mp4_audio::Mp4;
use crate::ts_audio::Ts;
use dolby_vision::rpu::dovi_rpu::DoviRpu;
use dolby_vision::rpu::extension_metadata::blocks::ExtMetadataBlock;
use dolby_vision::utils::pq_to_nits;
use serde::Serialize;
use std::io;
use std::path::Path;

/// Bytes read from the end of each frame. RPUs measured 150–600 bytes
/// (2026-11-29); a frame whose RPU does not fit is counted as missed.
const TAIL: u32 = 4096;
/// Bytes read from the start of each frame, for HDR10+: after the access
/// unit delimiter and, on a key frame, the parameter sets.
const HEAD: u32 = 2048;
/// The longest stretch asked for at once.
const MAX_WINDOW: f64 = 10.0;

/// One trim, for one target screen, as the change from neutral: 0 leaves
/// the picture as it is, -0.5 … +0.5 is the code's whole range.
#[derive(Debug, Serialize, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Trim {
    /// The target screen's peak, in nits.
    pub target: u16,
    pub slope: f32,
    pub offset: f32,
    pub power: f32,
    pub chroma: f32,
    pub saturation: f32,
    pub ms_weight: f32,
    /// L8 only (content mapping 4.0).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mid_contrast: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub clip: Option<f32>,
}

#[derive(Debug, Serialize, PartialEq, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Frame {
    /// When it is shown, in seconds of the film.
    pub t: f64,
    /// L1: the frame's darkest, average and brightest, in nits.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub l1: Option<[f32; 3]>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub l2: Vec<Trim>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub l8: Vec<Trim>,
    /// L5: the picture's edges inside the frame, in pixels — left, right, top, bottom.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub l5: Option<[u16; 4]>,
    /// L11: what the content is (1 film, 2 game, 3 sport, 4 user-generated),
    /// whether it was graded for a reference mode, and its white point code.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub l11: Option<(u8, bool, u8)>,
    /// HDR10+: the target display's peak, the picture's brightest (MaxSCL)
    /// and its average (MaxRGB), in nits.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hdr10p: Option<[f32; 3]>,
}

#[derive(Debug, Serialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct DvWindow {
    pub from: f64,
    pub to: f64,
    pub profile: Option<u8>,
    /// The content-mapping version: "2.9" or "4.0".
    pub cm: Option<String>,
    /// Frames read whose RPU was not found in their last bytes.
    pub missed: u32,
    pub frames: Vec<Frame>,
}

/// A picture's time, first bytes, last bytes, and whether its NAL units are
/// length-prefixed (Matroska, MP4) rather than Annex B.
type Ends<'a> = dyn FnMut(f64, &[u8], &[u8], bool) + 'a;

enum Source {
    Mkv(Mkv, u64),
    Mp4(Mp4, usize),
    /// A transport stream: its picture streams, base layer first.
    Ts(Ts, Vec<u16>),
    /// A Blu-ray disc folder's film (played as `bd://`): its playlist read
    /// clip by clip in the playlist's time, the way `audio_source::Disc` is.
    Disc(Vec<crate::disc::PlayItem>, usize, Ts, Vec<u16>),
}

/// A transport stream's base layer gives only its first bytes, its
/// enhancement layer only its last.
fn ts_ends(ts: &mut Ts, pids: &[u16], from: f64, to: f64, each: &mut Ends) -> io::Result<()> {
    let base = pids[0];
    ts.video_frames(pids, from, to, HEAD as usize, TAIL as usize, &mut |pid, t, a, b| {
        if pid == base {
            each(t, a, &[], false);
        } else {
            each(t, &[], b, false);
        }
    })
}

impl Source {
    /// The reader for a film with an HEVC picture track; `None` for any other.
    fn open(path: &Path) -> io::Result<Option<Source>> {
        // A disc folder (or its BDMV): the film is its longest playlist.
        if path.is_dir() {
            let Some(items) = crate::disc::main_playlist(path).filter(|i| !i.is_empty()) else { return Ok(None) };
            let t = Ts::open(&items[0].clip)?;
            let pids: Vec<u16> = t.hevc_pids().into_iter().take(2).collect();
            return Ok((!pids.is_empty()).then(|| Source::Disc(items, 0, t, pids)));
        }
        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or_default().to_ascii_lowercase();
        Ok(match ext.as_str() {
            "mkv" | "webm" => {
                // A small buffer: each frame's head and tail are read, the rest skipped.
                let m = Mkv::open_with_buffer(path, 8 << 10)?;
                let track = m.tracks.iter().find(|t| t.kind == 1 && t.codec == "V_MPEGH/ISO/HEVC").map(|t| t.number);
                track.map(|t| Source::Mkv(m, t))
            }
            "mp4" | "m4v" | "mov" => {
                let m = Mp4::open(path)?;
                m.video_track().map(|t| Source::Mp4(m, t))
            }
            "m2ts" | "mts" | "ts" => {
                let t = Ts::open(path)?;
                let pids = t.hevc_pids();
                (!pids.is_empty()).then(|| Source::Ts(t, pids.into_iter().take(2).collect()))
            }
            _ => None,
        })
    }

    /// Each picture in `from..to`: `each(time, first bytes, last bytes, NAL
    /// units length-prefixed)`. A transport stream's base layer gives only
    /// its first bytes, its enhancement layer only its last.
    fn ends(&mut self, from: f64, to: f64, each: &mut Ends) -> io::Result<()> {
        match self {
            Source::Mkv(m, track) => {
                m.block_ends(*track, from, to, u64::from(HEAD), u64::from(TAIL), |t, a, b| each(t, a, b, true))
            }
            Source::Mp4(m, track) => m.sample_ends(*track, from, to, HEAD, TAIL, &mut |t, a, b| each(t, a, b, true)),
            Source::Ts(ts, pids) => ts_ends(ts, pids, from, to, each),
            Source::Disc(items, open, ts, pids) => {
                for i in 0..items.len() {
                    let (start, end, in_pts) = (items[i].start, items[i].start + items[i].seconds(), items[i].in_pts);
                    if end <= from || start >= to {
                        continue;
                    }
                    // The same clip again (a film that returns to it) stays open.
                    if i != *open {
                        if items[i].clip != items[*open].clip {
                            *ts = Ts::open(&items[i].clip)?;
                        }
                        *open = i;
                    }
                    // The clip's own seconds (from its first time stamp) where the stretch begins.
                    let shift = (in_pts as f64 - ts.base_pts() as f64) / 90_000.0;
                    let (lo, hi) = (from.max(start) - start + shift, to.min(end) - start + shift);
                    ts_ends(ts, pids, lo, hi, &mut |t, a, b, p| each(t - shift + start, a, b, p))?;
                }
                Ok(())
            }
        }
    }
}

/// The RPU NAL unit (its two header bytes on) at the end of an Annex B
/// picture (a transport stream's): the last NAL unit, type 62.
fn rpu_in_annexb(tail: &[u8]) -> Option<&[u8]> {
    crate::dynamic_hdr::nal_units(tail).last().filter(|n| n.len() > 2 && (n[0] >> 1) & 0x3f == 62)
}

/// The HDR10+ in a picture's first bytes: its prefix SEI units (type 39),
/// whole ones only. Length-prefixed (Matroska, MP4) or Annex B.
fn hdr10p_in(head: &[u8], prefixed: bool) -> Option<[f32; 3]> {
    let found = |nal: &[u8]| {
        (nal.len() > 2 && (nal[0] >> 1) & 0x3f == 39)
            .then(|| crate::dynamic_hdr::hdr10_plus_in_sei(nal))
            .flatten()
    };
    let got = if prefixed {
        let mut at = 0;
        let mut hit = None;
        while at + 4 <= head.len() {
            let len = u32::from_be_bytes(head[at..at + 4].try_into().ok()?) as usize;
            let Some(nal) = head.get(at + 4..at + 4 + len) else { break };
            hit = found(nal);
            if hit.is_some() {
                break;
            }
            at += 4 + len;
        }
        hit
    } else {
        crate::dynamic_hdr::nal_units(head).find_map(found)
    };
    got.map(|(target, peak, average)| [target as f32, peak as f32, average as f32])
}

/// The RPU NAL unit (its two header bytes on) at the end of a frame's last
/// bytes: NAL units are each led by a 4-byte length, and the RPU's (type 62)
/// runs exactly to the end.
fn rpu_in(tail: &[u8]) -> Option<&[u8]> {
    let n = tail.len();
    (0..n.saturating_sub(6)).rev().find_map(|p| {
        let len = u32::from_be_bytes(tail[p..p + 4].try_into().ok()?) as usize;
        (len == n - p - 4 && (tail[p + 4] >> 1) & 0x3f == 62).then(|| &tail[p + 4..])
    })
}

/// A 12-bit PQ code in nits.
fn pq12(code: u16) -> f32 {
    pq_to_nits(f64::from(code) / 4095.0) as f32
}

/// A 12-bit trim code as its change from neutral (2048).
fn change(code: u16) -> f32 {
    ((f32::from(code) - 2048.0) / 4096.0 * 1000.0).round() / 1000.0
}

fn frame_of(t: f64, rpu: &DoviRpu) -> Frame {
    let mut f = Frame { t, ..Default::default() };
    let Some(dm) = rpu.vdr_dm_data.as_ref() else { return f };
    for block in dm.level_blocks_iter(1) {
        if let ExtMetadataBlock::Level1(b) = block {
            f.l1 = Some([pq12(b.min_pq), pq12(b.avg_pq), pq12(b.max_pq)]);
        }
    }
    for block in dm.level_blocks_iter(2) {
        if let ExtMetadataBlock::Level2(b) = block {
            f.l2.push(Trim {
                target: pq12(b.target_max_pq).round() as u16,
                slope: change(b.trim_slope),
                offset: change(b.trim_offset),
                power: change(b.trim_power),
                chroma: change(b.trim_chroma_weight),
                saturation: change(b.trim_saturation_gain),
                // L2's weight is signed, -1 for "not given".
                ms_weight: if b.ms_weight < 0 { 0.0 } else { change(b.ms_weight as u16) },
                mid_contrast: None,
                clip: None,
            });
        }
    }
    for block in dm.level_blocks_iter(8) {
        if let ExtMetadataBlock::Level8(b) = block {
            f.l8.push(Trim {
                target: b.trim_target_nits(),
                slope: change(b.trim_slope),
                offset: change(b.trim_offset),
                power: change(b.trim_power),
                chroma: change(b.trim_chroma_weight),
                saturation: change(b.trim_saturation_gain),
                ms_weight: change(b.ms_weight),
                mid_contrast: Some(change(b.target_mid_contrast)),
                clip: Some(change(b.clip_trim)),
            });
        }
    }
    if let Some(ExtMetadataBlock::Level5(b)) = dm.get_block(5) {
        f.l5 = Some([
            b.active_area_left_offset,
            b.active_area_right_offset,
            b.active_area_top_offset,
            b.active_area_bottom_offset,
        ]);
    }
    if let Some(ExtMetadataBlock::Level11(b)) = dm.get_block(11) {
        f.l11 = Some((b.content_type, b.reference_mode_flag, b.whitepoint));
    }
    f
}

/// Reads `from..to` seconds: each frame's RPU and HDR10+, in time order.
/// A frame without an RPU counts as missed only in a Dolby Vision film.
fn read_window(src: &mut Source, from: f64, to: f64) -> io::Result<DvWindow> {
    let mut out = DvWindow { from, to, ..Default::default() };
    // By time in milliseconds: a transport stream's two layers give the
    // same picture's halves separately.
    let mut by_time: std::collections::BTreeMap<i64, Frame> = std::collections::BTreeMap::new();
    src.ends(from, to, &mut |t, head, tail, prefixed| {
        let key = (t * 1000.0).round() as i64;
        if !tail.is_empty() || prefixed {
            // A frame shorter than HEAD + TAIL was read whole, split in two.
            let whole;
            let tail = if prefixed && (tail.len() as u32) < TAIL {
                whole = [head, tail].concat();
                &whole[..]
            } else {
                tail
            };
            let rpu = if prefixed { rpu_in(tail) } else { rpu_in_annexb(tail) };
            match rpu.map(DoviRpu::parse_unspec62_nalu) {
                Some(Ok(rpu)) => {
                    out.profile = out.profile.or(Some(rpu.dovi_profile));
                    if out.cm.is_none() {
                        if let Some(dm) = rpu.vdr_dm_data.as_ref() {
                            out.cm = Some(if dm.cmv40_metadata.is_some() { "4.0" } else { "2.9" }.to_string());
                        }
                    }
                    let f = frame_of(t, &rpu);
                    let slot = by_time.entry(key).or_insert_with(|| Frame { t, ..Default::default() });
                    let hdr10p = slot.hdr10p;
                    *slot = Frame { hdr10p, ..f };
                }
                _ => out.missed += 1,
            }
        }
        if !head.is_empty() {
            if let Some(h) = hdr10p_in(head, prefixed) {
                by_time.entry(key).or_insert_with(|| Frame { t, ..Default::default() }).hdr10p = Some(h);
            }
        }
    })?;
    if out.profile.is_none() {
        // No Dolby Vision here: frames without an RPU are not missed ones.
        out.missed = 0;
    }
    out.frames = by_time.into_values().collect();
    Ok(out)
}

/// The film last read, kept open between stretches (one film plays at a time).
static OPEN: std::sync::Mutex<Option<(String, Source)>> = std::sync::Mutex::new(None);

/// Tauri command: `seconds` of a Dolby Vision film's per-frame metadata from
/// `from`; `None` for a film this cannot read (not MKV or MP4, no HEVC
/// track, a stream, an unreadable file — logged).
#[tauri::command]
pub async fn dv_frames(path: String, from: f64, seconds: f64) -> Result<Option<DvWindow>, String> {
    crate::jobs::off_main(move || {
        if path.contains("://") && !crate::netshare::is_share_path(&path) {
            return Ok(None);
        }
        let mut open = OPEN.lock().map_err(|e| e.to_string())?;
        if open.as_ref().map(|(p, _)| p != &path).unwrap_or(true) {
            *open = None;
            match Source::open(Path::new(&path)) {
                Ok(Some(s)) => *open = Some((path.clone(), s)),
                Ok(None) => return Ok(None),
                Err(e) => {
                    crate::log!("dv live: {e}");
                    return Ok(None);
                }
            }
        }
        let Some((_, src)) = open.as_mut() else { return Ok(None) };
        let from = from.max(0.0);
        let read = read_window(src, from, from + seconds.clamp(0.5, MAX_WINDOW));
        if let Err(e) = &read {
            crate::log!("dv live: {e}");
            *open = None;
        }
        read.map(Some).map_err(|e| e.to_string())
    })
    .await
}

/// Tauri command: the tab is closed; let go of the film.
#[tauri::command]
pub fn dv_frames_close() {
    if let Ok(mut open) = OPEN.lock() {
        *open = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_rpu_is_found_at_the_end_of_a_frame() {
        // A slice NAL (type 1) of 10 bytes, then an RPU NAL (0x7C01) of 6.
        let mut frame = vec![0, 0, 0, 10, 0x02, 0x01, 1, 2, 3, 4, 5, 6, 7, 8];
        frame.extend_from_slice(&[0, 0, 0, 6, 0x7C, 0x01, 9, 9, 9, 9]);
        assert_eq!(rpu_in(&frame), Some(&[0x7C, 0x01, 9, 9, 9, 9][..]));
        // Cut into the middle of the slice: still found from the end.
        assert_eq!(rpu_in(&frame[5..]), Some(&[0x7C, 0x01, 9, 9, 9, 9][..]));
        // No RPU last: none.
        assert_eq!(rpu_in(&frame[..14]), None);
    }

    #[test]
    fn trims_are_told_as_their_change_from_neutral() {
        assert_eq!(change(2048), 0.0);
        assert_eq!(change(4095), 0.5);
        assert_eq!(change(0), -0.5);
    }

    /// On a real film: `SKRIN_DV_FILM` (MKV or MP4, Dolby Vision), read at
    /// `SKRIN_DV_AT` seconds (default 600) for 10 s.
    #[test]
    #[ignore]
    fn real_film() {
        let path = std::env::var("SKRIN_DV_FILM").expect("SKRIN_DV_FILM");
        let _ = crate::netshare::test_share();
        let at = std::env::var("SKRIN_DV_AT").ok().and_then(|v| v.parse().ok()).unwrap_or(600.0);
        let started = std::time::Instant::now();
        let mut src = Source::open(Path::new(&path)).unwrap().expect("an HEVC track");
        let opened = started.elapsed();
        let w = read_window(&mut src, at, at + 10.0).unwrap();
        println!(
            "opened in {opened:?}, read in {:?}: profile {:?}, CM {:?}, {} frames, {} missed",
            started.elapsed() - opened,
            w.profile,
            w.cm,
            w.frames.len(),
            w.missed
        );
        let mut avgs: Vec<String> = w.frames.iter().filter_map(|f| f.l1.map(|l| format!("{:.2}/{:.1}", l[1], l[2]))).collect();
        avgs.dedup();
        println!("  L1 avg/max changes: {} {:?}", avgs.len(), &avgs[..avgs.len().min(12)]);
        for f in w.frames.iter().step_by(48) {
            println!("  {f:?}");
        }
        assert!(w.frames.len() > 200, "10 s of frames");
        assert!(w.frames.windows(2).all(|x| x[1].t > x[0].t), "one frame per time");
        assert!(w.frames.iter().all(|f| f.t >= at - 0.05 && f.t < at + 10.0));
    }

    /// A transport stream packet: payload, padded with adaptation-field
    /// stuffing as a real stream is (never by filling the payload).
    fn ts_packet(pid: u16, start: bool, cc: &mut u8, payload: &[u8]) -> Vec<u8> {
        let mut p = vec![0u8; 4];
        let n = payload.len().min(184);
        let pad = 184 - n;
        let control = if pad > 0 { 0x30 } else { 0x10 };
        p.extend_from_slice(&[0x47, ((start as u8) << 6) | (pid >> 8) as u8, pid as u8, control | (*cc & 0x0F)]);
        *cc = cc.wrapping_add(1);
        if pad > 0 {
            p.push((pad - 1) as u8);
            if pad > 1 {
                p.push(0);
                p.extend(std::iter::repeat_n(0xFF, pad - 2));
            }
        }
        p.extend_from_slice(&payload[..n]);
        p
    }

    fn pes_packets(pid: u16, pts: u64, data: &[u8], cc: &mut u8, out: &mut Vec<u8>) {
        let mut pes = vec![0, 0, 1, 0xE0, 0, 0, 0x80, 0x80, 5];
        pes.extend_from_slice(&[
            0x21 | (((pts >> 30) & 7) << 1) as u8,
            (pts >> 22) as u8,
            (((pts >> 15) & 0x7F) << 1) as u8 | 1,
            (pts >> 7) as u8,
            ((pts & 0x7F) << 1) as u8 | 1,
        ]);
        pes.extend_from_slice(data);
        for (i, chunk) in pes.chunks(184).enumerate() {
            out.extend(ts_packet(pid, i == 0, cc, chunk));
        }
    }

    /// A disc folder (played as `bd://`) is read clip by clip in the
    /// playlist's time: a clip of HEVC pictures every 0.1 s from PTS 900 000,
    /// and a playlist of two stretches of it, 10–20 s then 40–50 s (round 18 E;
    /// the Sound objects tab had the same cause, #22).
    #[test]
    fn a_disc_folder_is_read_in_its_playlists_time() {
        let dir = std::env::temp_dir().join(format!("skrin-disc-dv-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let bdmv = dir.join("BDMV");
        for sub in ["PLAYLIST", "STREAM", "CLIPINF"] {
            std::fs::create_dir_all(bdmv.join(sub)).unwrap();
        }
        std::fs::write(bdmv.join("index.bdmv"), b"INDX0300").unwrap();
        let (mut c0, mut c1, mut c2) = (0u8, 0u8, 0u8);
        let mut clip = Vec::new();
        let mut pat = vec![0, 0x00, 0xB0, 13, 0, 1, 0xC1, 0, 0, 0, 1, 0xE1, 0x00];
        pat.extend_from_slice(&[0; 4]);
        clip.extend(ts_packet(0, true, &mut c0, &pat));
        let mut pmt = vec![0, 0x02, 0xB0, 0, 0, 1, 0xC1, 0, 0, 0xF0, 0x11, 0xF0, 0];
        pmt.extend_from_slice(&[0x24, 0xF0, 0x11, 0xF0, 0]);
        pmt[3] = (pmt.len() - 4 + 4) as u8;
        pmt.extend_from_slice(&[0; 4]);
        clip.extend(ts_packet(0x100, true, &mut c1, &pmt));
        for k in 0..600u64 {
            pes_packets(0x1011, 900_000 + k * 9000, &[0, 0, 0, 1, 0x02, 0x01, 0xAB, 0xAB], &mut c2, &mut clip);
        }
        std::fs::write(bdmv.join("STREAM").join("00001.m2ts"), clip).unwrap();
        let at = |s: u32| (900_000 + s * 90_000) / 2;
        std::fs::write(
            bdmv.join("PLAYLIST").join("00001.mpls"),
            crate::audio_source::tests::mpls(&[("00001", at(10), at(20)), ("00001", at(40), at(50))]),
        )
        .unwrap();
        let mut src = Source::open(&dir).unwrap().expect("a disc folder is read");
        let mut times = Vec::new();
        src.ends(9.75, 10.25, &mut |t, _, _, _| times.push((t * 10.0).round() as i64)).unwrap();
        // Through the join: the first stretch's end, then the second's start.
        assert_eq!(times, [98, 99, 100, 101, 102]);
        assert!(Source::open(&dir.join("BDMV")).unwrap().is_some());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A UHD Blu-ray's two picture streams made from a real profile 7 MKV
    /// (`SKRIN_DV_P7_MKV`, 10 s from `SKRIN_DV_AT`): each frame's NAL units
    /// split as a disc carries them — the base layer on PID 0x1011, the
    /// enhancement layer (Matroska wraps its units in NAL type 63) and the
    /// RPU on 0x1015, Annex B in 192-byte packets — then read back through
    /// the transport stream reader and compared frame by frame with the MKV.
    #[test]
    #[ignore]
    fn bluray_layers_from_a_real_p7_film() {
        let path = std::env::var("SKRIN_DV_P7_MKV").expect("SKRIN_DV_P7_MKV");
        let at = std::env::var("SKRIN_DV_AT").ok().and_then(|v| v.parse().ok()).unwrap_or(600.0);
        let mut mkv = Mkv::open(Path::new(&path)).unwrap();
        let track = mkv.tracks.iter().find(|t| t.kind == 1).unwrap().number;
        let mut file = Vec::new();
        let (mut c0, mut c1, mut c2, mut c3) = (0u8, 0u8, 0u8, 0u8);
        let mut pat = vec![0, 0x00, 0xB0, 13, 0, 1, 0xC1, 0, 0, 0, 1, 0xE1, 0x00, 0, 0, 0, 0];
        pat.resize(17, 0);
        file.extend(ts_packet(0, true, &mut c0, &pat));
        let mut pmt = vec![0, 0x02, 0xB0, 0, 0, 1, 0xC1, 0, 0, 0xF0, 0x11, 0xF0, 0];
        pmt.extend_from_slice(&[0x24, 0xF0, 0x11, 0xF0, 0, 0x24, 0xF0, 0x15, 0xF0, 0]);
        pmt[3] = (pmt.len() - 4 + 4) as u8;
        pmt.extend_from_slice(&[0; 4]);
        file.extend(ts_packet(0x100, true, &mut c1, &pmt));
        let mut frames = 0;
        mkv.blocks(track, at, at + 10.0, |t, data| {
            let (mut bl, mut el) = (Vec::new(), Vec::new());
            let mut i = 0;
            while i + 4 <= data.len() {
                let len = u32::from_be_bytes(data[i..i + 4].try_into().unwrap()) as usize;
                let Some(nal) = data.get(i + 4..i + 4 + len) else { break };
                match (nal[0] >> 1) & 0x3f {
                    63 => {
                        el.extend_from_slice(&[0, 0, 0, 1]);
                        el.extend_from_slice(&nal[2..]);
                    }
                    62 => {
                        el.extend_from_slice(&[0, 0, 0, 1]);
                        el.extend_from_slice(nal);
                    }
                    _ => {
                        bl.extend_from_slice(&[0, 0, 0, 1]);
                        bl.extend_from_slice(nal);
                    }
                }
                i += 4 + len;
            }
            let pts = ((t - at + 10.0) * 90_000.0).round() as u64;
            pes_packets(0x1011, pts, &bl, &mut c2, &mut file);
            pes_packets(0x1015, pts, &el, &mut c3, &mut file);
            frames += 1;
        })
        .unwrap();
        // Blu-ray's 4-byte time code before each 188-byte packet.
        let m2ts: Vec<u8> = file.chunks(192).flat_map(|p| p.to_vec()).collect();
        let out = std::env::temp_dir().join(format!("skrin-bd-{}.m2ts", std::process::id()));
        std::fs::write(&out, &m2ts).unwrap();

        let started = std::time::Instant::now();
        let mut ts = Source::open(&out).unwrap().expect("two HEVC streams");
        let w = read_window(&mut ts, 0.0, 10.0).unwrap();
        let took = started.elapsed();
        let mut direct = Source::open(Path::new(&path)).unwrap().unwrap();
        let d = read_window(&mut direct, at, at + 10.0).unwrap();
        let _ = std::fs::remove_file(&out);
        println!(
            "{frames} frames muxed ({} MB); m2ts: profile {:?}, {} frames with L1, {} missed, {:?}; mkv: {} frames with L1",
            m2ts.len() >> 20,
            w.profile,
            w.frames.iter().filter(|f| f.l1.is_some()).count(),
            w.missed,
            took,
            d.frames.iter().filter(|f| f.l1.is_some()).count()
        );
        assert_eq!(w.profile, Some(7));
        let a: Vec<_> = w.frames.iter().map(|f| (f.l1, f.l2.len(), f.l5)).collect();
        let b: Vec<_> = d.frames.iter().map(|f| (f.l1, f.l2.len(), f.l5)).collect();
        assert_eq!(a.len(), b.len(), "every frame's RPU found");
        assert_eq!(a, b, "the same metadata, frame by frame");
    }
}

