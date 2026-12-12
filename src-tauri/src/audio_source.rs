//! One sound track's bytes from a film file, whatever the container, for the
//! stats panel's sound objects (`sound_objects.rs`): Matroska
//! (`mkv_audio.rs`), MP4 (`mp4_audio.rs`) and the Blu-ray transport stream
//! (`ts_audio.rs`). Each finds the track the player plays, jumps near a time
//! and hands over that track's packets with their times, nothing else.

use crate::sound_objects::Codec;
use std::io;
use std::path::Path;

pub trait AudioSource: Send {
    /// The track at `stream` — its place among the file's streams as the
    /// player counts them (mpv's `current-tracks/audio/ff-index`) — as this
    /// reader names it, and its format; `None` when it is not one whose
    /// objects can be read.
    fn track(&self, stream: usize) -> Option<(u64, Codec)>;

    /// The track whose PID is `pid` (mpv's `src-id` for a transport
    /// stream), for a disc played as `bd://`, where mpv gives no ff-index.
    /// `None` where the container has no PIDs.
    fn track_by_pid(&self, _pid: u16) -> Option<(u64, Codec)> {
        None
    }

    /// The first track whose objects can be read (for the tests).
    #[cfg_attr(not(test), allow(dead_code))]
    fn first_track(&self) -> Option<(u64, Codec)>;

    /// The first track of a kind (for the tests).
    #[cfg(test)]
    fn first_track_of(&self, want: fn(Codec) -> bool) -> Option<(u64, Codec)> {
        (0..64).find_map(|i| self.track(i).filter(|&(_, c)| want(c)))
    }

    /// The film's length in seconds, where the file says (for the tests).
    #[cfg_attr(not(test), allow(dead_code))]
    fn duration(&self) -> Option<f64>;

    /// Every packet of `track` whose time is in `from..to` seconds, in file
    /// order, with its time.
    fn blocks(&mut self, track: u64, from: f64, to: f64, each: &mut dyn FnMut(f64, &[u8])) -> io::Result<()>;
}

/// The reader for a file, by its extension; `None` for one no reader takes.
pub fn open(path: &Path) -> io::Result<Option<Box<dyn AudioSource>>> {
    // A disc folder (or its BDMV): played as `bd://`, its film is a playlist
    // of clips (the owner's finding, round 17 F).
    if path.is_dir() {
        return Ok(match crate::disc::main_playlist(path) {
            Some(items) if !items.is_empty() => Some(Box::new(Disc::open(items)?)),
            _ => None,
        });
    }
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or_default().to_ascii_lowercase();
    Ok(match ext.as_str() {
        "mkv" | "mka" | "webm" => Some(Box::new(crate::mkv_audio::Mkv::open(path)?)),
        "mp4" | "m4v" | "m4a" | "mov" => Some(Box::new(crate::mp4_audio::Mp4::open(path)?)),
        "m2ts" | "mts" | "ts" => Some(Box::new(crate::ts_audio::Ts::open(path)?)),
        _ => None,
    })
}

/// A Blu-ray disc folder's film, read clip by clip in the playlist's time —
/// the time the player counts for `bd://`. Each clip's own time stamps are
/// turned into the playlist's: its IN time is the stretch's start.
pub struct Disc {
    items: Vec<crate::disc::PlayItem>,
    /// The clip open now, by its place in `items`.
    open: (usize, crate::ts_audio::Ts),
}

impl Disc {
    fn open(items: Vec<crate::disc::PlayItem>) -> io::Result<Disc> {
        let first = crate::ts_audio::Ts::open(&items[0].clip)?;
        Ok(Disc { items, open: (0, first) })
    }

    fn clip(&mut self, i: usize) -> io::Result<&mut crate::ts_audio::Ts> {
        if self.open.0 != i {
            // The same clip again (a film that returns to it) stays open.
            if self.items[i].clip != self.items[self.open.0].clip {
                self.open.1 = crate::ts_audio::Ts::open(&self.items[i].clip)?;
            }
            self.open.0 = i;
        }
        Ok(&mut self.open.1)
    }
}

impl AudioSource for Disc {
    // A film's clips share one stream layout: the first one's names the tracks.
    fn track(&self, stream: usize) -> Option<(u64, Codec)> {
        self.open.1.track(stream)
    }

    fn track_by_pid(&self, pid: u16) -> Option<(u64, Codec)> {
        self.open.1.track_by_pid(pid)
    }

    fn first_track(&self) -> Option<(u64, Codec)> {
        self.open.1.first_track()
    }

    fn duration(&self) -> Option<f64> {
        Some(self.items.iter().map(|i| i.seconds()).sum())
    }

    fn blocks(&mut self, track: u64, from: f64, to: f64, each: &mut dyn FnMut(f64, &[u8])) -> io::Result<()> {
        for i in 0..self.items.len() {
            let (start, end, in_pts) = {
                let it = &self.items[i];
                (it.start, it.start + it.seconds(), it.in_pts)
            };
            if end <= from || start >= to {
                continue;
            }
            let ts = self.clip(i)?;
            // The clip's own seconds (from its first time stamp) where the stretch begins.
            let shift = (in_pts as f64 - ts.base_pts() as f64) / 90_000.0;
            let (lo, hi) = (from.max(start) - start + shift, to.min(end) - start + shift);
            ts.blocks(track, lo, hi, &mut |t, b| each(t - shift + start, b))?;
        }
        Ok(())
    }
}

impl AudioSource for crate::mkv_audio::Mkv {
    fn track(&self, stream: usize) -> Option<(u64, Codec)> {
        self.tracks.get(stream).and_then(|t| Some((t.number, t.readable()?)))
    }

    fn first_track(&self) -> Option<(u64, Codec)> {
        self.tracks.iter().find_map(|t| Some((t.number, t.readable()?)))
    }

    fn duration(&self) -> Option<f64> {
        self.duration
    }

    fn blocks(&mut self, track: u64, from: f64, to: f64, each: &mut dyn FnMut(f64, &[u8])) -> io::Result<()> {
        crate::mkv_audio::Mkv::blocks(self, track, from, to, |t, b| each(t, b))
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A playlist as a disc writes it (libbluray's `mpls_parse.c`): header,
    /// then the PlayList with its PlayItems, each a clip and its IN/OUT
    /// times on the 45 kHz clock.
    pub(crate) fn mpls(items: &[(&str, u32, u32)]) -> Vec<u8> {
        let mut b = b"MPLS0300".to_vec();
        b.extend(40u32.to_be_bytes()); // PlayList here
        b.resize(40, 0);
        let mut list = vec![0, 0]; // reserved
        list.extend((items.len() as u16).to_be_bytes());
        list.extend(0u16.to_be_bytes()); // no SubPaths
        for &(clip, tin, tout) in items {
            let mut item = clip.as_bytes().to_vec();
            item.extend(b"M2TS");
            item.extend([0x00, 0x01, 0]); // not multi-angle, connection 1, STC 0
            item.extend(tin.to_be_bytes());
            item.extend(tout.to_be_bytes());
            item.resize(item.len() + 12, 0); // UO mask, flags, still
            list.extend((item.len() as u16).to_be_bytes());
            list.extend(item);
        }
        b.extend((list.len() as u32).to_be_bytes());
        b.extend(list);
        b
    }

    /// A disc folder with one clip (`ts_audio`'s sample: 60 s from PTS
    /// 900 000, "t=<tenths>" every 0.1 s) and a playlist of two stretches of
    /// it: clip 10–20 s, then clip 40–50 s.
    fn disc() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("skrin-disc-objects-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let bdmv = dir.join("BDMV");
        for sub in ["PLAYLIST", "STREAM", "CLIPINF"] {
            std::fs::create_dir_all(bdmv.join(sub)).unwrap();
        }
        std::fs::write(bdmv.join("index.bdmv"), b"INDX0300").unwrap();
        std::fs::write(bdmv.join("STREAM").join("00001.m2ts"), crate::ts_audio::tests::sample_bytes()).unwrap();
        let at = |s: u32| (900_000 + s * 90_000) / 2;
        std::fs::write(bdmv.join("PLAYLIST").join("00001.mpls"), mpls(&[("00001", at(10), at(20)), ("00001", at(40), at(50))])).unwrap();
        // A short extra's playlist, which is not the film.
        std::fs::write(bdmv.join("PLAYLIST").join("00002.mpls"), mpls(&[("00001", at(0), at(5))])).unwrap();
        dir
    }

    #[test]
    fn a_disc_folder_is_read_in_its_playlists_time() {
        let dir = disc();
        let mut src = open(&dir).unwrap().expect("a disc folder is read");
        assert_eq!(src.track(1), Some((0x1100, Codec::TrueHd)));
        // Played as `bd://`, mpv names the track only by its PID (`src-id`).
        assert_eq!(src.track_by_pid(0x1100), Some((0x1100, Codec::TrueHd)));
        assert_eq!(src.track_by_pid(0x1011), None);
        assert_eq!(src.duration().map(|d| d.round()), Some(20.0));
        let mut got = Vec::new();
        src.blocks(0x1100, 9.75, 10.25, &mut |t, b| {
            got.push(format!("{t:.1}:{}", String::from_utf8_lossy(&b[..5])));
        })
        .unwrap();
        // Through the join: the first stretch's end, then the second's start.
        assert_eq!(got, ["9.8:t=198", "9.9:t=199", "10.0:t=400", "10.1:t=401", "10.2:t=402"]);
        // Its BDMV folder names the same disc.
        assert!(open(&dir.join("BDMV")).unwrap().is_some());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
