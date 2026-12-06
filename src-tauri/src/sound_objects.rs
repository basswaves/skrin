//! Where a Dolby Atmos track's sound objects are, a few seconds at a time,
//! for the stats panel's Sound objects tab (notes: OBJECT-AUDIO.md, step B).
//!
//! Metadata only: no sound is decoded or written. The track's bytes come out
//! of the file with our own Matroska reader (`mkv_audio.rs`); the open
//! `truehd` parser (truehdd, Apache-2.0) splits them into access units and
//! reads each one's object audio metadata (OAMD, Evolution payload 11) — the
//! same steps its own decoder takes before it decodes, which this skips.
//! Dolby Digital Plus (JOC) carries the same OAMD in EMDF containers inside
//! its frames (ETSI TS 102 366 Annex H): found by their sync word, read with
//! the same crate's payload and bit readers — EMDF and TrueHD's Evolution
//! share their payload layout. Checked on two streaming films: 15 objects,
//! 100–220 position changes in 10 s of an action scene (2026-11-28).
//!
//! Read only while the tab is open, only just ahead of the playhead: about a
//! second of work per minute of sound (measured 2026-11-28), and the film's
//! own bitrate read from disk while it runs.

use crate::audio_source::AudioSource;
use serde::Serialize;
use std::path::Path;
use truehd::process::extract::Extractor;
use truehd::process::parse::Parser;
use truehd::structs::evolution::EvoPayload;
use truehd::structs::oamd::{ObjectAudioMetadataPayload, SpeakerLabels, GAIN_MINUS_INFINITY};
use truehd::utils::bitstream_io::BsIoSliceReader;

/// One TrueHD access unit is 1/1200 s at 48 kHz and its multiples.
const ACCESS_UNIT: f64 = 1.0 / 1200.0;
/// OAMD's sample offsets count at 48 kHz.
const OAMD_RATE: f64 = 48_000.0;
/// The Evolution payload that carries OAMD.
const OAMD_PAYLOAD: u32 = 11;
/// The longest window asked for at once.
const MAX_WINDOW: f64 = 30.0;

/// The film last read, kept open while the tab reads it again and again.
/// One at a time: there is one film playing. Closed when another is asked for.
static OPEN: std::sync::Mutex<Option<(String, Box<dyn AudioSource>)>> = std::sync::Mutex::new(None);

/// A stretch of the film's objects.
#[derive(Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ObjectWindow {
    /// The seconds read, in the file's own time.
    pub from: f64,
    pub to: f64,
    /// Objects that move (the bed's channels are not among them).
    pub objects: usize,
    /// Objects that are fixed bed channels.
    pub beds: usize,
    /// The bed's channels, by name and place in the room (the LFE on the
    /// floor beside the front left, as it has no place of its own).
    pub bed_channels: Vec<BedChannel>,
    /// Each moment new positions arrived, in time order.
    pub moments: Vec<Moment>,
    /// What the track is, read from it, where that is more than its codec
    /// says: "DTS:X 7.1.4 (DTS-HD MA)", "Auro-3D 11.1, carried in 7.1 PCM".
    pub format: Option<String>,
    /// The format's channel identities rest on harletty's corpus, not on a
    /// published layout (DTS:X's alternate profiles): said so in the tab.
    pub experimental: bool,
}

#[derive(Debug, Serialize, PartialEq, Clone)]
pub struct BedChannel {
    pub name: String,
    pub at: [f32; 3],
}

#[derive(Debug, Serialize, PartialEq)]
pub struct Moment {
    pub t: f64,
    /// Per moving object: x (-1 left … 1 right), y (-1 back … 1 front),
    /// z (0 ear height … 1 ceiling), gain in dB; `None` while it is silent.
    pub p: Vec<Option<[f32; 4]>>,
    /// Per bed channel (`bed_channels`): sounding now.
    pub b: Vec<bool>,
}

/// One bed channel's name and place, from the speaker labels OAMD counts in
/// (the same room as the objects: x left to right, y back to front, z up).
pub(crate) fn bed_channel(index: usize) -> Option<BedChannel> {
    let label = SpeakerLabels::from_u8(u8::try_from(index).ok()?)?;
    let [x, y, z] = *label.pos();
    let name = match format!("{label:?}").as_str() {
        "Lss" => "Ls".to_string(),
        "Rss" => "Rs".to_string(),
        other => other.to_string(),
    };
    // The LFE (and LFE2) sit below the floor in OAMD's table: put them on
    // the floor, a little in from the front corner, so they can be seen.
    let at = if z < 0.0 { [x * 0.85, y * 0.85, 0.0] } else { [x, y, z] };
    Some(BedChannel { name, at })
}

/// The bed's channels and, per channel, whether it sounds in this payload.
fn beds_of(oamd: &ObjectAudioMetadataPayload) -> (Vec<BedChannel>, Vec<bool>) {
    let pa = &oamd.program_assignment;
    let data = oamd.object_element.as_ref().map(|e| &e.object_data);
    let sounding = |k: usize| {
        data.and_then(|d| d.get(k))
            .and_then(|b| b.last())
            .is_some_and(|b| !b.b_object_not_active && b.object_basic_info.object_gain != GAIN_MINUS_INFINITY)
    };
    let mut channels = Vec::new();
    let mut on = Vec::new();
    let per_object = pa.bed_assignment.len() == pa.num_bed_objects;
    let flat: Vec<usize> = pa.bed_assignment.iter().flat_map(|a| a.to_index_vec()).collect();
    let any = (0..pa.num_bed_objects).any(sounding);
    for (k, assignment) in pa.bed_assignment.iter().enumerate() {
        for index in assignment.to_index_vec() {
            let Some(c) = bed_channel(index) else { continue };
            // One assignment a bed object: its own gain. One assignment for
            // all, as many channels as bed objects: each its own. Else any.
            let sounds = if per_object {
                sounding(k)
            } else if flat.len() == pa.num_bed_objects {
                sounding(channels.len())
            } else {
                any
            };
            channels.push(c);
            on.push(sounds);
        }
    }
    (channels, on)
}

/// The positions in one OAMD payload: its moving objects at the end of its
/// last block, which is where they are heading.
fn positions(oamd: &ObjectAudioMetadataPayload) -> (usize, Vec<Option<[f32; 4]>>) {
    let beds = oamd.program_assignment.beds_or_isf_count().min(oamd.object_count);
    let pos = oamd.get_damf_pos();
    let data = oamd.object_element.as_ref().map(|e| &e.object_data);
    let p = (beds..oamd.object_count)
        .map(|i| {
            let block = data.and_then(|d| d.get(i)).and_then(|b| b.last())?;
            let gain = block.object_basic_info.object_gain;
            if block.b_object_not_active || gain == GAIN_MINUS_INFINITY {
                return None;
            }
            let [x, y, z] = *pos.get(i)?.last()?;
            Some([x as f32, y as f32, z as f32, gain as f32])
        })
        .collect();
    (beds, p)
}

/// The track formats whose objects can be read.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Codec {
    TrueHd,
    /// Dolby Digital Plus; its objects (JOC) are described in EMDF.
    Eac3,
    /// DTS, DTS-HD (MA): DTS:X and Auro-3D inside (`dts_audio.rs`).
    Dts,
    /// Plain PCM, for Auro-3D in its low bits.
    Pcm(PcmLayout),
}

/// How a PCM track's samples are laid out, where the container says.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PcmLayout {
    pub channels: u8,
    pub bits: u8,
    pub big_endian: bool,
    /// Blu-ray LPCM: each packet starts with a header saying channels and depth.
    pub bluray: bool,
}

impl Codec {
    /// From Matroska's codec ID.
    pub fn of(codec_id: &str) -> Option<Codec> {
        match codec_id {
            "A_TRUEHD" => Some(Codec::TrueHd),
            "A_EAC3" => Some(Codec::Eac3),
            "A_DTS" => Some(Codec::Dts),
            _ => None,
        }
    }
}

/// Reads `from..to` seconds of a track (its Matroska track number).
pub fn read_window(src: &mut dyn AudioSource, track: u64, codec: Codec, from: f64, to: f64) -> Result<ObjectWindow, String> {
    match codec {
        Codec::TrueHd => read_truehd(src, track, from, to),
        Codec::Eac3 => read_eac3(src, track, from, to),
        Codec::Dts => crate::dts_audio::read_dts(src, track, from, to),
        Codec::Pcm(layout) => crate::dts_audio::read_pcm(src, track, layout, from, to),
    }
}

/// One OAMD payload as a moment of the window, at `t` plus its offsets.
fn add_moment(out: &mut ObjectWindow, t: f64, smploffst: Option<u32>, bytes: &[u8]) {
    let Ok(oamd) = ObjectAudioMetadataPayload::read(bytes) else { return };
    let offset = smploffst.unwrap_or(0) as f64
        + oamd.object_element.as_ref().map_or(0, |e| e.md_update_info.sample_offset) as f64;
    let (beds, p) = positions(&oamd);
    let (channels, b) = beds_of(&oamd);
    out.beds = beds;
    out.objects = out.objects.max(p.len());
    if channels.len() >= out.bed_channels.len() {
        out.bed_channels = channels;
    }
    out.moments.push(Moment { t: t + offset / OAMD_RATE, p, b });
}

fn read_truehd(src: &mut dyn AudioSource, track: u64, from: f64, to: f64) -> Result<ObjectWindow, String> {
    let mut extractor = Extractor::default();
    let mut parser = Parser::default();
    let mut out = ObjectWindow { from, to, ..Default::default() };
    // The block each byte of the pushed stream came from: (first byte, time).
    let mut starts: Vec<(u64, f64)> = Vec::new();
    let mut pushed = 0u64;
    let mut last_block = usize::MAX;
    let mut in_block = 0u32;

    let mut take = |frame: truehd::process::extract::Frame,
                    starts: &[(u64, f64)],
                    out: &mut ObjectWindow| {
        let i = starts.partition_point(|s| s.0 <= frame.offset).saturating_sub(1);
        if i != last_block {
            last_block = i;
            in_block = 0;
        }
        let t = starts.get(i).map_or(from, |s| s.1) + in_block as f64 * ACCESS_UNIT;
        in_block += 1;
        let Some(au) = parser.parse_recovering(&frame) else { return };
        let Some(evo) = au.extra_data.as_ref().and_then(|e| e.evo_frame.as_ref()) else { return };
        for payload in evo.evo_payloads.iter().filter(|p| p.evo_payload_id == OAMD_PAYLOAD) {
            add_moment(out, t, payload.evo_payload_config.smploffst, &payload.evo_payload_byte);
        }
    };

    src.blocks(track, from, to, &mut |t, bytes| {
        starts.push((pushed, t));
        pushed += bytes.len() as u64;
        extractor.push_bytes(bytes);
        for frame in extractor.by_ref() {
            match frame {
                Ok(frame) => take(frame, &starts, &mut out),
                // Mid-stream until the next major sync: carry on.
                Err(_) => continue,
            }
        }
    })
    .map_err(|e| e.to_string())?;
    out.moments.sort_by(|a, b| a.t.total_cmp(&b.t));
    Ok(out)
}

// ---- Dolby Digital Plus ---------------------------------------------------------

/// EMDF's sync word, which opens a container (ETSI TS 102 366 Annex H).
const EMDF_SYNC: u32 = 0x5838;

/// The E-AC-3 sync frames in a block, each with how many samples it holds
/// (256 per audio block) and whether it starts a new stretch of time (the
/// first independent substream; dependent ones run alongside it). A block
/// whose bytes are not E-AC-3 frames is given back whole.
fn eac3_frames(block: &[u8]) -> Vec<(&[u8], u32, bool)> {
    let mut out = Vec::new();
    let mut at = 0;
    while let Some(h) = block.get(at..at + 6) {
        if h[0] != 0x0B || h[1] != 0x77 || (h[5] >> 3) <= 10 {
            break;
        }
        let strmtyp = h[2] >> 6;
        let substream = (h[2] >> 3) & 7;
        let size = ((((h[2] & 7) as usize) << 8) | h[3] as usize) * 2 + 2;
        let fscod = h[4] >> 6;
        let blocks = if fscod == 3 { 6 } else { [1, 2, 3, 6][((h[4] >> 4) & 3) as usize] };
        let Some(frame) = block.get(at..at + size) else { break };
        out.push((frame, blocks * 256, strmtyp != 1 && substream == 0));
        at += size;
    }
    if out.is_empty() {
        out.push((block, 1536, true));
    }
    out
}

/// 16 bits from any bit position.
fn bits16(b: &[u8], bit: usize) -> Option<u32> {
    let i = bit / 8;
    let w = ((*b.get(i)? as u32) << 16) | ((*b.get(i + 1)? as u32) << 8) | *b.get(i + 2).unwrap_or(&0) as u32;
    Some((w >> (8 - bit % 8)) & 0xFFFF)
}

/// The OAMD payloads of a frame's EMDF containers: (sample offset, bytes).
/// The container sits where the frame leaves room (skip fields, auxiliary
/// data), at any bit, after its sync word and length; a match inside the
/// sound data is told apart by the container not reading through to its
/// end mark within the length it gave.
fn emdf_oamd(frame: &[u8]) -> Vec<(Option<u32>, Vec<u8>)> {
    let mut out = Vec::new();
    let total = frame.len() * 8;
    let mut bit = 0;
    while bit + 32 <= total {
        if bits16(frame, bit) != Some(EMDF_SYNC) {
            bit += 1;
            continue;
        }
        let Some(len) = bits16(frame, bit + 16) else { break };
        let start = bit + 32;
        let end = start + len as usize * 8;
        if len == 0 || end > total {
            bit += 1;
            continue;
        }
        match emdf_container(&frame[start / 8..], start % 8, end - start) {
            Some(found) => {
                out.extend(found);
                bit = end;
            }
            None => bit += 1,
        }
    }
    out
}

fn emdf_container(bytes: &[u8], skip: usize, length_bits: usize) -> Option<Vec<(Option<u32>, Vec<u8>)>> {
    let r = &mut BsIoSliceReader::from_slice(bytes);
    r.skip_n(skip as u32).ok()?;
    let version = r.get_n::<u32>(2).ok()?;
    if version == 3 {
        r.get_variable_bits_max(2, 8).ok()?;
    }
    let key_id = r.get_n::<u32>(3).ok()?;
    if key_id == 7 {
        r.get_variable_bits_max(3, 8).ok()?;
    }
    let mut found = Vec::new();
    loop {
        let payload = EvoPayload::read(r).ok()?;
        // An extended ID (31) is a payload this does not know how to step over.
        if payload.evo_payload_id == 31 {
            return None;
        }
        if r.position().ok()? as usize > skip + length_bits {
            return None;
        }
        if payload.evo_payload_id == 0 {
            return Some(found);
        }
        if payload.evo_payload_id == OAMD_PAYLOAD {
            found.push((payload.evo_payload_config.smploffst, payload.evo_payload_byte));
        }
    }
}

fn read_eac3(src: &mut dyn AudioSource, track: u64, from: f64, to: f64) -> Result<ObjectWindow, String> {
    let mut out = ObjectWindow { from, to, ..Default::default() };
    src.blocks(track, from, to, &mut |t, bytes| {
        let mut samples = 0u32;
        for (frame, n, starts) in eac3_frames(bytes) {
            let at = t + samples as f64 / OAMD_RATE;
            for (offset, oamd) in emdf_oamd(frame) {
                add_moment(&mut out, at, offset, &oamd);
            }
            if starts {
                samples += n;
            }
        }
    })
    .map_err(|e| e.to_string())?;
    out.moments.sort_by(|a, b| a.t.total_cmp(&b.t));
    Ok(out)
}

/// Tauri command: the sound objects of a track in `from..from+seconds`.
/// `stream` is the track's place among the file's tracks (mpv's
/// `current-tracks/audio/ff-index`); for a disc played as `bd://`, which
/// has none, `pid` names it instead (`current-tracks/audio/src-id`). Nothing (`None`) when the file is not
/// a film file (Matroska, MP4, M2TS) or a Blu-ray disc folder on a local or
/// mapped disk or a share, or the track is neither TrueHD nor
/// Dolby Digital Plus — the tab
/// then says it cannot read this film's objects.
#[tauri::command]
pub async fn sound_objects(
    path: String,
    stream: Option<usize>,
    pid: Option<u16>,
    from: f64,
    seconds: f64,
) -> Result<Option<ObjectWindow>, String> {
    crate::jobs::off_main(move || {
        // A share Skrin opens itself is read through it; other addresses
        // (a stream) have no file to read.
        if path.contains("://") && !crate::netshare::is_share_path(&path) {
            return Ok(None);
        }
        // The file stays open between two stretches: opening reads its track
        // list and Cues, over a second for a large film on a share.
        let mut open = OPEN.lock().map_err(|e| e.to_string())?;
        if open.as_ref().map(|(p, _)| p != &path).unwrap_or(true) {
            *open = None;
            match crate::audio_source::open(Path::new(&path)) {
                Ok(Some(m)) => *open = Some((path.clone(), m)),
                Ok(None) => return Ok(None),
                Err(e) => {
                    crate::log!("sound objects: {e}");
                    return Ok(None);
                }
            }
        }
        let Some((_, src)) = open.as_mut() else { return Ok(None) };
        let found = match (pid, stream) {
            (Some(pid), _) => src.track_by_pid(pid),
            (None, Some(stream)) => src.track(stream),
            (None, None) => None,
        };
        let Some((track, codec)) = found else {
            return Ok(None);
        };
        let from = from.max(0.0);
        let read = read_window(src.as_mut(), track, codec, from, from + seconds.clamp(0.5, MAX_WINDOW));
        if read.is_err() {
            // Read again from the start next time.
            *open = None;
        }
        read.map(Some)
    })
    .await
}

/// Tauri command: the tab is closed; let go of the film, which Windows would
/// otherwise keep from being moved or deleted.
#[tauri::command]
pub fn sound_objects_close() {
    if let Ok(mut open) = OPEN.lock() {
        *open = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mkv_audio::tests::{el, uint};
    use crate::mkv_audio::Mkv;

    /// A Matroska file around a TrueHD stream: one block per access unit
    /// (as in the wild), all in one cluster.
    fn mkv_around(truehd: &[u8]) -> std::path::PathBuf {
        let mut units = Vec::new();
        let mut extractor = Extractor::default();
        extractor.push_bytes(truehd);
        for f in extractor.by_ref().flatten() {
            units.push(f.data.to_vec());
        }
        assert!(!units.is_empty());
        let tracks = el(0xAE, &[uint(0xD7, 1), uint(0x83, 2), el(0x86, b"A_TRUEHD")].concat());
        let mut cluster = uint(0xE7, 0);
        for (i, u) in units.iter().enumerate() {
            let mut b = vec![0x81];
            b.extend_from_slice(&(i as i16).to_be_bytes());
            b.push(0x80);
            b.extend_from_slice(u);
            cluster.extend(el(0xA3, &b));
        }
        let seg = [el(0x1549_A966, &uint(0x2A_D7B1, 1_000_000)), el(0x1654_AE6B, &tracks), el(0x1F43_B675, &cluster)].concat();
        let file = [el(0x1A45_DFA3, &[]), el(0x1853_8067, &seg)].concat();
        let p = std::env::temp_dir().join(format!("skrin-objects-{}.mkv", std::process::id()));
        std::fs::write(&p, file).unwrap();
        p
    }

    /// An E-AC-3 frame header: independent or dependent, substream 0, six
    /// blocks at 48 kHz, `words` 16-bit words long, the rest zeros.
    fn eac3_frame(dependent: bool, words: usize) -> Vec<u8> {
        let frmsiz = words - 1;
        let mut f = vec![0x0B, 0x77, ((dependent as u8) << 6) | ((frmsiz >> 8) as u8 & 7), frmsiz as u8, 0x30, 16 << 3];
        f.resize(words * 2, 0);
        f
    }

    #[test]
    fn eac3_blocks_split_into_frames_and_time_follows_the_independent_ones() {
        let block = [eac3_frame(false, 100), eac3_frame(true, 50), eac3_frame(false, 100)].concat();
        let frames = eac3_frames(&block);
        assert_eq!(frames.len(), 3);
        assert_eq!(frames.iter().map(|f| (f.0.len(), f.1, f.2)).collect::<Vec<_>>(), [(200, 1536, true), (100, 1536, false), (200, 1536, true)]);
        // Not E-AC-3 at all: the block whole, as one frame.
        assert_eq!(eac3_frames(&[1, 2, 3]).len(), 1);
    }

    #[test]
    fn an_emdf_container_is_found_at_any_bit_and_a_false_sync_is_passed_over() {
        // version 0, key 0; payload id 11, no config flags, discard set,
        // size 3 (variable bits: 8 and a "more" bit), three bytes; then the
        // end mark (id 0). Then padding.
        let mut bits = String::new();
        bits += "00";
        bits += "000";
        bits += "01011";
        bits += "00001";
        bits += "00000011";
        bits += "0";
        bits += "101010101100110011110000"; bits += "00000";
        while !bits.len().is_multiple_of(8) { bits.push('0'); }
        let body: Vec<u8> = bits.as_bytes().chunks(8).map(|c| u8::from_str_radix(std::str::from_utf8(c).unwrap(), 2).unwrap()).collect();
        let len = body.len() as u16;
        // Three bits in, after a sync word that leads nowhere (length too long).
        let mut stream = String::from("101");
        stream += &format!("{:016b}{:016b}", 0x5838, 0xFFFF);
        stream += &format!("{:016b}{:016b}", 0x5838, len);
        for b in &body { stream += &format!("{b:08b}"); }
        while !stream.len().is_multiple_of(8) { stream.push('0'); }
        let frame: Vec<u8> = stream.as_bytes().chunks(8).map(|c| u8::from_str_radix(std::str::from_utf8(c).unwrap(), 2).unwrap()).collect();
        let found = emdf_oamd(&frame);
        assert_eq!(found, vec![(None, vec![0xAA, 0xCC, 0xF0])]);
    }

    #[test]
    fn dolby_and_dts_tracks_are_read_others_are_not() {
        assert_eq!(Codec::of("A_TRUEHD"), Some(Codec::TrueHd));
        assert_eq!(Codec::of("A_EAC3"), Some(Codec::Eac3));
        assert_eq!(Codec::of("A_AC3"), None);
        assert_eq!(Codec::of("A_DTS"), Some(Codec::Dts));
        assert_eq!(Codec::of("A_AAC"), None);
    }

    #[test]
    fn a_stream_without_objects_gives_no_moments() {
        let p = mkv_around(truehd::process::EXAMPLE_DATA);
        let mut m = Mkv::open(&p).unwrap();
        let w = read_window(&mut m, 1, Codec::TrueHd, 0.0, 10.0).unwrap();
        std::fs::remove_file(&p).ok();
        assert_eq!(w.objects, 0);
        assert!(w.moments.is_empty());
    }

    /// On a whole film, as the tab reads it: `SKRIN_OBJECT_AUDIO_FILM` (an
    /// .mkv whose first TrueHD or Dolby Digital Plus track has Atmos), 10 s
    /// from 40 % through; says how long the seek and the read took and how
    /// much moved.
    #[test]
    #[ignore]
    fn real_film() {
        let path = std::env::var("SKRIN_OBJECT_AUDIO_FILM").expect("SKRIN_OBJECT_AUDIO_FILM");
        // An smb:// film signs in with KINEMA_TEST_SHARE's login.
        let _ = crate::netshare::test_share();
        let started = std::time::Instant::now();
        let mut m = crate::audio_source::open(Path::new(&path)).unwrap().unwrap();
        let (track, codec) = m.first_track().unwrap();
        let share = std::env::var("SKRIN_OBJECT_AUDIO_AT").ok().and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.4);
        let at = m.duration().unwrap() * share;
        let opened = started.elapsed();
        let w = read_window(m.as_mut(), track, codec, at, at + 10.0).unwrap();
        let changed = w.moments.windows(2).filter(|x| x[0].p != x[1].p).count();
        println!(
            "opened in {opened:?}, read in {:?}: {} objects + {} beds, {} moments, {changed} change, from {:.2} to {:.2}",
            started.elapsed() - opened,
            w.objects,
            w.beds,
            w.moments.len(),
            w.moments.first().map_or(0.0, |x| x.t),
            w.moments.last().map_or(0.0, |x| x.t),
        );
        // Objects in a quiet stretch may all stand still: the readings must be
        // there and in time; how much moved is printed above.
        assert!(w.objects > 0 && w.moments.len() > 100);
        assert!(w.moments.iter().all(|x| x.t >= at && x.t < at + 10.5));
    }

    /// On real tracks: `SKRIN_OBJECT_AUDIO_SAMPLES` names a folder of .mkv
    /// clips (cut with `ffmpeg -c copy`, never committed), TrueHD or Dolby
    /// Digital Plus; one named `*atmos*` must have sounding objects, any
    /// other none.
    #[test]
    #[ignore]
    fn real_tracks() {
        let dir = std::env::var("SKRIN_OBJECT_AUDIO_SAMPLES").expect("SKRIN_OBJECT_AUDIO_SAMPLES");
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            let name = path.file_name().unwrap().to_string_lossy().to_string();
            let Ok(Some(mut m)) = crate::audio_source::open(&path) else { continue };
            let Some((track, codec)) = m.first_track() else {
                continue;
            };
            let started = std::time::Instant::now();
            let w = read_window(m.as_mut(), track, codec, 2.0, 12.0).unwrap();
            let moving = w.moments.iter().filter(|x| x.p.iter().any(|o| o.is_some())).count();
            let changed = w.moments.windows(2).filter(|x| x[0].p != x[1].p).count();
            println!("{name}: {changed} moments change a position or gain");
            println!(
                "{name}: {} objects + {} beds, {} moments ({moving} with a sounding object) in {:?}",
                w.objects,
                w.beds,
                w.moments.len(),
                started.elapsed()
            );
            println!("  bed: {:?}, sounding at first: {:?}", w.bed_channels.iter().map(|c| &c.name).collect::<Vec<_>>(), w.moments.first().map(|m| &m.b));
            if let Some(m) = w.moments.iter().find(|x| x.p.iter().any(|o| o.is_some())) {
                println!("  first at {:.2} s: {:?}", m.t, m.p);
            }
            if name.contains("atmos") {
                assert!(w.objects > 0 && moving > 0, "{name}");
                assert!(w.moments.iter().all(|x| (2.0..12.5).contains(&x.t)), "{name}");
            } else {
                assert_eq!(w.objects, 0, "{name}");
            }
        }
    }
}
