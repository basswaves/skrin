//! One sound track's packets out of an MPEG transport stream — a Blu-ray's
//! `.m2ts` (192-byte packets) or a plain `.ts` (188) — for the sound
//! objects (`audio_source.rs`). The stream list from the PAT and PMT (in the
//! PMT's order, as the player numbers streams), the time by halving the file
//! on the track's own PES time stamps, then the track's PES packets put back
//! together. ISO/IEC 13818-1; Blu-ray's stream types: 0x83 Dolby TrueHD,
//! 0x84 and 0xA1 Dolby Digital Plus (0x87 in ATSC), 0x82/0x85/0x86 DTS,
//! 0x80 LPCM.
//!
//! A Blu-ray TrueHD stream also carries a plain Dolby Digital copy, frame by
//! frame, in the same packets; those frames are taken out, or TrueHD's
//! access units would not follow on from each other.

use crate::sound_objects::Codec;
use crate::files::Film;
use std::io::{self, BufReader, Read, Seek, SeekFrom};
use std::path::Path;

const SYNC: u8 = 0x47;
/// 90 kHz: the PES time stamps' clock.
const CLOCK: f64 = 90_000.0;

pub struct Ts {
    f: BufReader<Film>,
    len: u64,
    /// 192 (Blu-ray, a 4-byte time code first) or 188.
    packet: u64,
    lead: usize,
    /// (PID, stream type), in the PMT's order.
    streams: Vec<(u16, u8)>,
    /// The earliest time stamp near the start: the film's 0.
    base: u64,
    duration: Option<f64>,
    /// Where the reader stands, so reading on needs no seek: a seek empties
    /// the read buffer, and one per 192-byte packet made reading ten seconds
    /// of a UHD Blu-ray take 13-24 s (2026-11-28).
    pos: u64,
}

fn bad(what: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, what.to_string())
}

fn codec_of(stream_type: u8) -> Option<Codec> {
    match stream_type {
        0x83 => Some(Codec::TrueHd),
        0x84 | 0x87 | 0xA1 => Some(Codec::Eac3),
        // DTS, DTS-HD High Resolution, DTS-HD Master Audio.
        0x82 | 0x85 | 0x86 => Some(Codec::Dts),
        // Blu-ray LPCM: channels and depth in each packet's own header.
        0x80 => Some(Codec::Pcm(crate::sound_objects::PcmLayout {
            channels: 0,
            bits: 0,
            big_endian: true,
            bluray: true,
        })),
        _ => None,
    }
}

/// One packet's PID, whether it starts a PES or section, and its payload.
fn split(p: &[u8]) -> Option<(u16, bool, &[u8])> {
    if p.first() != Some(&SYNC) || p.len() < 188 {
        return None;
    }
    let pid = (((p[1] & 0x1F) as u16) << 8) | p[2] as u16;
    let start = p[1] & 0x40 != 0;
    let control = (p[3] >> 4) & 3;
    let body = match control {
        1 => &p[4..188],
        3 => {
            let a = 5 + p[4] as usize;
            if a > 188 {
                return None;
            }
            &p[a..188]
        }
        _ => &[][..],
    };
    Some((pid, start, body))
}

/// A PES header's PTS and where its payload starts.
fn pes(b: &[u8]) -> Option<(Option<u64>, usize)> {
    if b.get(..3)? != [0, 0, 1] {
        return None;
    }
    let flags = *b.get(7)?;
    let head = 9 + *b.get(8)? as usize;
    let pts = if flags & 0x80 != 0 {
        let t = b.get(9..14)?;
        Some(
            (((t[0] >> 1) & 7) as u64) << 30
                | (t[1] as u64) << 22
                | ((t[2] >> 1) as u64) << 15
                | (t[3] as u64) << 7
                | (t[4] >> 1) as u64,
        )
    } else {
        None
    };
    Some((pts, head))
}

/// AC-3 frame lengths in 16-bit words at 48 kHz, by `frmsizecod`.
const AC3_WORDS: [u16; 38] = [
    64, 64, 80, 80, 96, 96, 112, 112, 128, 128, 160, 160, 192, 192, 224, 224, 256, 256, 320, 320, 384, 384, 448,
    448, 512, 512, 640, 640, 768, 768, 896, 896, 1024, 1024, 1152, 1152, 1280, 1280,
];

/// TrueHD's bytes with the Dolby Digital frames that share its packets taken
/// out (each an AC-3 sync frame: 0x0B77, `bsid` 8 or less, a known size).
pub(crate) fn without_ac3(b: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(b.len());
    let mut at = 0;
    while at < b.len() {
        if let Some(h) = b.get(at..at + 6) {
            if h[0] == 0x0B && h[1] == 0x77 && (h[5] >> 3) <= 8 && h[4] >> 6 == 0 {
                if let Some(&words) = AC3_WORDS.get((h[4] & 0x3F) as usize) {
                    let size = words as usize * 2;
                    if at + size <= b.len() {
                        at += size;
                        continue;
                    }
                }
            }
        }
        // Not a frame start: the rest is TrueHD (its access units carry no
        // such sync, and a Dolby Digital frame starts a packet's run).
        out.extend_from_slice(&b[at..]);
        break;
    }
    out
}

impl Ts {
    pub fn open(path: &Path) -> io::Result<Ts> {
        let mut f = BufReader::with_capacity(256 << 10, Film::open(path)?);
        let len = f.get_ref().len()?;
        let mut head = vec![0u8; 192 * 3];
        f.read_exact(&mut head)?;
        let (packet, lead) = if head[4] == SYNC && head[196] == SYNC && head[388] == SYNC {
            (192, 4)
        } else if head[0] == SYNC && head[188] == SYNC && head[376] == SYNC {
            (188, 0)
        } else {
            return Err(bad("not a transport stream"));
        };
        let mut ts = Ts { f, len, packet, lead, streams: Vec::new(), base: 0, duration: None, pos: 192 * 3 };
        ts.read_tables()?;
        let (base, _) = ts.pts_span(0, 4 << 20).ok_or_else(|| bad("no time stamps"))?;
        ts.base = base;
        // The end: the latest time stamp in the last few megabytes.
        ts.duration = ts
            .pts_span(len.saturating_sub(8 << 20), 8 << 20)
            .map(|(_, last)| last.saturating_sub(base) as f64 / CLOCK);
        Ok(ts)
    }

    /// The earliest time stamp near the start (90 kHz): what `blocks` counts
    /// its seconds from.
    pub fn base_pts(&self) -> u64 {
        self.base
    }

    /// Reads the packet at `at` (its sync byte onward); `None` past the end.
    fn packet_at(&mut self, at: u64, buf: &mut [u8; 192]) -> Option<()> {
        if at + self.packet > self.len {
            return None;
        }
        if at != self.pos {
            self.f.seek(SeekFrom::Start(at)).ok()?;
        }
        self.pos = u64::MAX;
        self.f.read_exact(&mut buf[..self.packet as usize]).ok()?;
        self.pos = at + self.packet;
        Some(())
    }

    fn read_tables(&mut self) -> io::Result<()> {
        let mut buf = [0u8; 192];
        let mut pmt_pid = None;
        let mut at = 0;
        for _ in 0..50_000 {
            if self.packet_at(at, &mut buf).is_none() {
                break;
            }
            at += self.packet;
            let Some((pid, start, body)) = split(&buf[self.lead..]) else { continue };
            if !start || body.is_empty() {
                continue;
            }
            // Past the pointer; a damaged one can lead out of the packet.
            let sec = body.get(1 + body[0] as usize..).unwrap_or_default();
            if pid == 0 && pmt_pid.is_none() && sec.len() >= 3 && sec[0] == 0 {
                // Programs from byte 8 to the CRC (3 + length - 4).
                let n = (((sec[1] & 0x0F) as usize) << 8 | sec[2] as usize) + 3;
                let end = n.saturating_sub(4).min(sec.len());
                let mut i = 8;
                while i + 4 <= end {
                    let program = (sec[i] as u16) << 8 | sec[i + 1] as u16;
                    let p = (((sec[i + 2] & 0x1F) as u16) << 8) | sec[i + 3] as u16;
                    if program != 0 {
                        pmt_pid = Some(p);
                        break;
                    }
                    i += 4;
                }
            } else if Some(pid) == pmt_pid && sec.len() >= 12 && sec[0] == 2 {
                let n = (((sec[1] & 0x0F) as usize) << 8 | sec[2] as usize) + 3;
                let n = n.saturating_sub(4).min(sec.len());
                let info = (((sec[10] & 0x0F) as usize) << 8) | sec[11] as usize;
                let mut i = 12 + info;
                while i + 5 <= n {
                    let kind = sec[i];
                    let p = (((sec[i + 1] & 0x1F) as u16) << 8) | sec[i + 2] as u16;
                    let es = (((sec[i + 3] & 0x0F) as usize) << 8) | sec[i + 4] as usize;
                    self.streams.push((p, kind));
                    i += 5 + es;
                }
                return Ok(());
            }
        }
        Err(bad("no stream table"))
    }

    /// The earliest and latest PES time stamp of any stream in `bytes` from `from`.
    fn pts_span(&mut self, from: u64, bytes: u64) -> Option<(u64, u64)> {
        let mut buf = [0u8; 192];
        let mut at = from - from % self.packet;
        let end = (from + bytes).min(self.len);
        let mut span: Option<(u64, u64)> = None;
        while at < end && self.packet_at(at, &mut buf).is_some() {
            at += self.packet;
            let Some((_, true, body)) = split(&buf[self.lead..]) else { continue };
            if let Some((Some(pts), _)) = pes(body) {
                span = Some(span.map_or((pts, pts), |(a, b)| (a.min(pts), b.max(pts))));
            }
        }
        span
    }

    /// The first PES of `pid` at or after `at`: (its packet's offset, its time stamp).
    fn next_pes(&mut self, pid: u16, at: u64) -> Option<(u64, u64)> {
        let mut buf = [0u8; 192];
        let mut at = at - at % self.packet;
        for _ in 0..200_000 {
            self.packet_at(at, &mut buf)?;
            let here = at;
            at += self.packet;
            let Some((p, true, body)) = split(&buf[self.lead..]) else { continue };
            if p == pid {
                if let Some((Some(pts), _)) = pes(body) {
                    return Some((here, pts));
                }
            }
        }
        None
    }
}

/// A picture's PID, time, first bytes and last bytes (`Ts::video_frames`).
pub type VideoEach<'a> = dyn FnMut(u16, f64, &[u8], &[u8]) + 'a;

/// A video PES gathered for `Ts::video_frames`: its time, its first bytes
/// and a rolling copy of its last bytes.
struct VideoPes {
    time: Option<f64>,
    head: Vec<u8>,
    tail: std::collections::VecDeque<u8>,
}

impl VideoPes {
    fn new() -> Self {
        VideoPes { time: None, head: Vec::new(), tail: std::collections::VecDeque::new() }
    }

    fn add(&mut self, bytes: &[u8], head: usize, tail: usize) {
        if self.head.len() < head {
            let n = (head - self.head.len()).min(bytes.len());
            self.head.extend_from_slice(&bytes[..n]);
        }
        let keep = bytes.len().min(tail);
        self.tail.extend(&bytes[bytes.len() - keep..]);
        while self.tail.len() > tail {
            self.tail.pop_front();
        }
    }
}

impl Ts {
    /// The HEVC picture streams in the PMT's order: a UHD Blu-ray's base
    /// layer first, its Dolby Vision enhancement layer (PID 0x1015 on discs)
    /// second, where there is one.
    pub fn hevc_pids(&self) -> Vec<u16> {
        self.streams.iter().filter(|&&(_, k)| k == 0x24).map(|&(p, _)| p).collect()
    }

    /// Each picture of the streams in `pids` shown in `from..to` seconds, as
    /// `each(pid, time, first bytes, last bytes)`: a Blu-ray picture is one
    /// PES, its HDR10+ (a prefix SEI) near its start and the enhancement
    /// layer's Dolby Vision RPU (NAL 62) at its end. Every packet in the
    /// stretch is walked in order (never a seek per packet); only these
    /// bytes are kept.
    pub fn video_frames(
        &mut self,
        pids: &[u16],
        from: f64,
        to: f64,
        head: usize,
        tail: usize,
        each: &mut VideoEach,
    ) -> io::Result<()> {
        let Some(&first) = pids.first() else { return Ok(()) };
        let target = self.base + (from.max(0.0) * CLOCK) as u64;
        let (mut lo, mut hi) = (0u64, self.len);
        while hi - lo > 4 << 20 {
            let mid = lo + (hi - lo) / 2;
            match self.next_pes(first, mid) {
                Some((_, pts)) if pts <= target => lo = mid,
                _ => hi = mid,
            }
        }
        // Pictures come in decoding order, so one shown before `to` can
        // follow one shown after it: carry on a second past it.
        let stop = to + 1.0;
        let mut open: Vec<VideoPes> = pids.iter().map(|_| VideoPes::new()).collect();
        let finish = |pid: u16, v: &mut VideoPes, each: &mut VideoEach| {
            if let Some(t) = v.time.take() {
                if t >= from && t < to && !v.head.is_empty() {
                    let tail: Vec<u8> = v.tail.iter().copied().collect();
                    each(pid, t, &v.head, &tail);
                }
            }
            v.head.clear();
            v.tail.clear();
        };
        let mut buf = [0u8; 192];
        let mut at = lo - lo % self.packet;
        while self.packet_at(at, &mut buf).is_some() {
            at += self.packet;
            let Some((p, start, body)) = split(&buf[self.lead..]) else { continue };
            let Some(k) = pids.iter().position(|&x| x == p) else { continue };
            let v = &mut open[k];
            if start {
                finish(p, v, each);
                let Some((pts, h)) = pes(body) else { continue };
                v.time = pts.map(|x| x.saturating_sub(self.base) as f64 / CLOCK);
                if v.time.is_some_and(|t| t >= stop) {
                    return Ok(());
                }
                v.add(body.get(h..).unwrap_or_default(), head, tail);
            } else if v.time.is_some() {
                v.add(body, head, tail);
            }
        }
        for (k, v) in open.iter_mut().enumerate() {
            finish(pids[k], v, each);
        }
        Ok(())
    }
}

impl crate::audio_source::AudioSource for Ts {
    fn track(&self, stream: usize) -> Option<(u64, Codec)> {
        let (pid, kind) = *self.streams.get(stream)?;
        Some((pid as u64, codec_of(kind)?))
    }

    fn first_track(&self) -> Option<(u64, Codec)> {
        self.streams.iter().find_map(|&(pid, kind)| Some((pid as u64, codec_of(kind)?)))
    }

    fn track_by_pid(&self, pid: u16) -> Option<(u64, Codec)> {
        let &(p, kind) = self.streams.iter().find(|&&(p, _)| p == pid)?;
        Some((p as u64, codec_of(kind)?))
    }

    fn duration(&self) -> Option<f64> {
        self.duration
    }

    fn blocks(&mut self, track: u64, from: f64, to: f64, each: &mut dyn FnMut(f64, &[u8])) -> io::Result<()> {
        let pid = track as u16;
        let truehd = self.streams.iter().any(|&(p, k)| p == pid && codec_of(k) == Some(Codec::TrueHd));
        let target = self.base + (from.max(0.0) * CLOCK) as u64;
        // Halving: the last place whose next PES of the track is still before the time.
        let (mut lo, mut hi) = (0u64, self.len);
        while hi - lo > 4 << 20 {
            let mid = lo + (hi - lo) / 2;
            match self.next_pes(pid, mid) {
                Some((_, pts)) if pts <= target => lo = mid,
                _ => hi = mid,
            }
        }
        let mut buf = [0u8; 192];
        let mut at = lo - lo % self.packet;
        let mut gathered: Vec<u8> = Vec::new();
        let mut time: Option<f64> = None;
        let flush = |time: Option<f64>, data: &mut Vec<u8>, each: &mut dyn FnMut(f64, &[u8])| {
            if let Some(t) = time {
                if t >= from && t < to && !data.is_empty() {
                    if truehd {
                        each(t, &without_ac3(data));
                    } else {
                        each(t, data);
                    }
                }
            }
            data.clear();
        };
        while self.packet_at(at, &mut buf).is_some() {
            at += self.packet;
            let Some((p, start, body)) = split(&buf[self.lead..]) else { continue };
            if p != pid {
                continue;
            }
            if start {
                flush(time, &mut gathered, each);
                let Some((pts, head)) = pes(body) else {
                    time = None;
                    continue;
                };
                time = pts.map(|v| v.saturating_sub(self.base) as f64 / CLOCK);
                if time.is_some_and(|t| t >= to) {
                    return Ok(());
                }
                gathered.extend_from_slice(body.get(head..).unwrap_or_default());
            } else if time.is_some() {
                gathered.extend_from_slice(body);
            }
        }
        flush(time, &mut gathered, each);
        Ok(())
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::audio_source::AudioSource;

    fn packet(pid: u16, start: bool, payload: &[u8]) -> Vec<u8> {
        let mut p = vec![0u8; 4];
        p.extend_from_slice(&[SYNC, ((start as u8) << 6) | (pid >> 8) as u8, pid as u8, 0x10]);
        let mut body = payload.to_vec();
        body.resize(184, 0xFF);
        p.extend_from_slice(&body);
        p
    }

    fn pts_bytes(pts: u64) -> [u8; 5] {
        [
            0x21 | (((pts >> 30) & 7) << 1) as u8,
            (pts >> 22) as u8,
            (((pts >> 15) & 0x7F) << 1) as u8 | 1,
            (pts >> 7) as u8,
            ((pts & 0x7F) << 1) as u8 | 1,
        ]
    }

    /// A Blu-ray-like file: PAT, PMT (video 0x1011, TrueHD 0x1100), then a
    /// sound PES every 0.1 s for 60 s, each "t=<tenths>", behind a video
    /// packet that fills the bytes between.
    fn sample_file() -> std::path::PathBuf {
        let p = std::env::temp_dir().join(format!("skrin-ts-{}.m2ts", std::process::id()));
        std::fs::write(&p, sample_bytes()).unwrap();
        p
    }

    /// The bytes of `sample_file` (also a disc's clip, audio_source.rs).
    pub(crate) fn sample_bytes() -> Vec<u8> {
        let mut f = tables();
        let base = 900_000u64;
        for k in 0..600u64 {
            let pts = base + k * 9000;
            let mut v = vec![0, 0, 1, 0xE0, 0, 0, 0x80, 0x80, 5];
            v.extend_from_slice(&pts_bytes(pts));
            f.extend(packet(0x1011, true, &v));
            for _ in 0..200 {
                f.extend(packet(0x1011, false, &[0xAB; 8]));
            }
            let mut a = vec![0, 0, 1, 0xFD, 0, 0, 0x80, 0x80, 5];
            a.extend_from_slice(&pts_bytes(pts));
            a.extend_from_slice(format!("t={k:03}").as_bytes());
            f.extend(packet(0x1100, true, &a));
        }
        f
    }

    /// The PAT and PMT packets.
    fn tables() -> Vec<u8> {
        let mut f = Vec::new();
        let mut pat = vec![0, 0x00, 0xB0, 13, 0, 1, 0xC1, 0, 0, 0, 1, 0xE1, 0x00];
        pat.extend_from_slice(&[0; 4]);
        f.extend(packet(0, true, &pat));
        let mut pmt = vec![0, 0x02, 0xB0, 0, 0, 1, 0xC1, 0, 0, 0xF0, 0x11, 0xF0, 0];
        pmt.extend_from_slice(&[0x1B, 0xF0, 0x11, 0xF0, 0, 0x83, 0xF1, 0x00, 0xF0, 0]);
        pmt[3] = (pmt.len() - 4 + 4) as u8;
        pmt.extend_from_slice(&[0; 4]);
        f.extend(packet(0x100, true, &pmt));
        f
    }

    #[test]
    fn finds_the_stream_and_a_time_by_halving() {
        let p = sample_file();
        let mut ts = Ts::open(&p).unwrap();
        assert_eq!(ts.track(1), Some((0x1100, Codec::TrueHd)));
        assert_eq!(ts.track(0), None);
        let mut got = Vec::new();
        ts.blocks(0x1100, 40.0, 40.35, &mut |t, b| {
            let text = String::from_utf8_lossy(b);
            got.push(format!("{:.1}:{}", t, text.trim_end_matches('\u{FFFD}').chars().take(5).collect::<String>()));
        })
        .unwrap();
        std::fs::remove_file(&p).ok();
        assert_eq!(got, ["40.0:t=400", "40.1:t=401", "40.2:t=402", "40.3:t=403"]);
    }

    #[test]
    fn dolby_digital_frames_are_taken_out_of_truehd() {
        // An AC-3 frame (48 kHz, frmsizecod 0: 64 words = 128 bytes), then TrueHD bytes.
        let mut ac3 = vec![0x0B, 0x77, 0, 0, 0x00, 8 << 3];
        ac3.resize(128, 0);
        let data = [ac3.clone(), ac3, vec![1, 2, 3, 4]].concat();
        assert_eq!(without_ac3(&data), vec![1, 2, 3, 4]);
        assert_eq!(without_ac3(&[9, 9, 9]), vec![9, 9, 9]);
    }

    /// A program's tables, then a sound PES at each time stamp, its bytes
    /// over as many packets as they need.
    fn stream(sounds: &[(u64, Vec<u8>)]) -> Vec<u8> {
        let mut f = tables();
        for (pts, data) in sounds {
            let mut pes = vec![0, 0, 1, 0xFD, 0, 0, 0x80, 0x80, 5];
            pes.extend_from_slice(&pts_bytes(*pts));
            pes.extend_from_slice(data);
            for (i, part) in pes.chunks(184).enumerate() {
                f.extend(packet(0x1100, i == 0, part));
                f.extend(packet(0x1011, false, &[0xAB; 8]));
            }
        }
        f
    }

    /// Any stretch gives exactly the sound inside it, whole.
    #[test]
    fn any_stretch_gives_exactly_its_sound() {
        crate::damage::cases(300, |rng| {
            let mut pts = rng.u64(0..1 << 32);
            let first = pts;
            let mut sounds = Vec::new();
            for _ in 0..rng.usize(1..12) {
                // Whole packets: the sample's packets are filled up, not stuffed.
                let data: Vec<u8> = (0..170 + 184 * rng.usize(0..4)).map(|_| rng.u8(0x10..)).collect();
                sounds.push((pts, data));
                pts += rng.u64(90..90_000);
            }
            let file = crate::damage::MemoryFile::new("good.m2ts", &stream(&sounds));
            let (from, to) = (rng.u64(first..=pts), rng.u64(first..=pts));
            let secs = |p: u64| (p - first) as f64 / CLOCK;
            let mut got = Vec::new();
            Ts::open(file.path())
                .unwrap()
                .blocks(0x1100, secs(from), secs(to), &mut |t, b| got.push(((t * CLOCK).round() as u64 + first, b.to_vec())))
                .unwrap();
            sounds.retain(|(p, _)| (from..to).contains(p));
            assert_eq!(got, sounds);
        });
    }

    #[test]
    fn a_damaged_file_never_panics_or_hangs() {
        let whole = stream(&[(900_000, vec![1; 170]), (990_000, vec![2; 400]), (1_080_000, vec![3; 20])]);
        crate::damage::cases(3000, move |rng| {
            let mut bytes = whole.clone();
            // Half the time only the tables: small, and all indexing.
            if rng.bool() {
                let packet = rng.usize(..2) * 192;
                for _ in 0..rng.usize(1..4) {
                    bytes[packet + rng.usize(4..30)] = rng.u8(..);
                }
            } else {
                bytes = crate::damage::damaged(&bytes, rng);
            }
            let file = crate::damage::MemoryFile::new("bad.m2ts", &bytes);
            let Ok(mut ts) = Ts::open(file.path()) else { return };
            let (from, to) = (rng.f64() * 3.0, rng.f64() * 4.0);
            let _ = ts.blocks(0x1100, from, to, &mut |t, _| assert!(t >= from && t < to));
            let _ = ts.video_frames(&[0x1100, 0x1011], from, to, 8, 8, &mut |_, t, a, b| {
                assert!(t >= from && t < to && a.len() <= 8 && b.len() <= 8)
            });
        });
    }

    #[test]
    fn a_table_cut_short_in_its_packet_is_passed_over() {
        // An adaptation field that leaves the payload 1 to 13 bytes.
        for (n, left) in (0..2).flat_map(|n| (1..14).map(move |l| (n, l))) {
            let mut bytes = stream(&[(900_000, vec![1; 170])]);
            let p = &mut bytes[n * 192 + 4..(n + 1) * 192];
            let table = p[4..4 + left].to_vec();
            p[3] = 0x30;
            p[4] = (183 - left) as u8;
            p[188 - left..].copy_from_slice(&table);
            let file = crate::damage::MemoryFile::new("cut.m2ts", &bytes);
            let _ = Ts::open(file.path());
        }
    }

    #[test]
    fn taking_out_dolby_digital_only_ever_removes_from_the_front() {
        crate::damage::cases(2000, |rng| {
            let mut data = vec![0x0B, 0x77, 0, 0, rng.u8(..64), 8 << 3];
            data.extend((0..rng.usize(0..3000)).map(|_| rng.u8(..)));
            assert!(data.ends_with(&without_ac3(&data)));
        });
    }
}
