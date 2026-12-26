//! Finding ffmpeg, and getting raw audio out of a video with it.
//!
//! **Shipped with Skrin since 0.26.0**: a small ffmpeg + ffprobe of our own,
//! LGPL, with only what Skrin calls for (scripts/build-ffmpeg.sh), beside the
//! program on Windows and in `/usr/lib/skrin/ffmpeg` on Linux. Which one runs:
//! a path set in Settings, then Skrin's own, then whatever `PATH` finds
//! ([`resolve`]). Without any, the detector is unavailable and every other
//! part of the app behaves exactly as it did.
//!
//! ffmpeg rather than a Rust decoder, and the reason is not laziness: Symphonia
//! is pure Rust and decodes AAC, MP3, FLAC and Vorbis perfectly well, but it
//! cannot read **AC-3, E-AC-3, DTS or TrueHD**, which is what most of a Blu-ray
//! remux library actually contains. A detector that silently skipped every
//! remux would be worse than no detector.
//!
//! Only *windows* of audio are ever decoded — the opening minutes and the
//! closing minutes — never whole files. A 45-minute episode is analysed by
//! reading about six minutes of it, which is the difference between a season
//! taking minutes and taking an hour.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

/// How long a `-version` question may take. A first start of an ffmpeg on a
/// network share or behind an antivirus scan takes seconds; one that has not
/// answered after this is not going to, and must not hold anything up (R26-05).
const CHECK_TIMEOUT: Duration = Duration::from_secs(30);

/// Run `command` for at most `timeout`: whether it succeeded and what it wrote
/// to stdout; `None` when it could not be started or did not finish.
fn run_within(command: &mut Command, timeout: Duration) -> Option<(bool, Vec<u8>)> {
    let output = crate::limited::output(command, timeout).ok()?;
    Some((output.status.success(), output.stdout))
}

/// Setting key: where ffmpeg is, when it is not simply on `PATH`.
pub const PATH_KEY: &str = "ffmpeg_path";

/// The sample rate fingerprinting wants.
///
/// Chromaprint works at 11025 Hz mono internally. Asking ffmpeg for exactly
/// that means the resampler in `rusty-chromaprint` has nothing to do, and it is
/// a fourth of the bytes crossing the pipe compared to 44.1 kHz.
pub const SAMPLE_RATE: u32 = 11_025;

/// For a program that answers a short question (`-version`, a file's header,
/// its first frames): no console window flashing over the app, and **normal
/// priority**.
///
/// On a processor that is full, a program below normal priority hardly runs at
/// all: with one busy core `ffprobe -version` took a second at normal priority
/// and a minute below it, while the time it was given ran out. A working
/// ffmpeg was then "missing" and a file "unreadable". So nothing with a time
/// limit may be [`long_work`]; `limited::output` sees to that by itself.
///
/// A film that plays loses nothing by it: a scan waits between two files while
/// one does (`jobs::wait_for_turn`), so at most the file at hand is finished.
#[cfg(windows)]
pub(crate) fn short_question(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    use windows::Win32::System::Threading::{CREATE_NO_WINDOW, NORMAL_PRIORITY_CLASS};
    // Said outright: a program started without a class takes ours, if ours is low.
    command.creation_flags((CREATE_NO_WINDOW | NORMAL_PRIORITY_CLASS).0);
}

#[cfg(not(windows))]
pub(crate) fn short_question(_command: &mut Command) {}

/// For a program that decodes or reads for long: no console window, and
/// **below normal priority**, off the back of whatever is playing.
///
/// Analysis was once something a user chose to start, from Settings, while not
/// watching anything. It now runs by itself at the end of a scan, so it can
/// overlap with playback of an episode from the season *before* the one being
/// analysed — and a dropped frame during an intro is a far worse trade than an
/// analysis that finishes a minute later. Below-normal only yields when
/// something else wants the CPU; on an idle machine it still runs flat out.
/// Never with a time limit: see [`short_question`].
#[cfg(windows)]
pub(crate) fn long_work(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    use windows::Win32::System::Threading::{BELOW_NORMAL_PRIORITY_CLASS, CREATE_NO_WINDOW};
    command.creation_flags((CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS).0);
}

#[cfg(not(windows))]
pub(crate) fn long_work(_command: &mut Command) {}

/// Which ffmpeg to run: the path set in Settings, as given, found or not (it
/// is what the person said); else the one shipped with Skrin; else plain
/// `ffmpeg`, for `PATH` to find.
///
/// Between the last two, what each *can do* decides and the order only breaks
/// a tie: a damaged copy of our own (a quarantined DLL, a partly deleted
/// folder) must not hide a working ffmpeg on `PATH`, and a copy without its
/// ffprobe loses to one that has both. A path set in Settings is never
/// second-guessed: it is what the person said.
pub fn resolve(configured: Option<&str>) -> PathBuf {
    match configured.map(str::trim).filter(|s| !s.is_empty()) {
        Some(path) => PathBuf::from(path),
        None => pick(bundled(), PathBuf::from("ffmpeg")),
    }
}

/// How much of what Skrin needs one ffmpeg can do: 2 runs and has its ffprobe,
/// 1 runs, 0 does not run. Remembered for half a minute: `resolve` is asked
/// per file in places, and each answer is two process starts.
fn rank(ffmpeg: &Path) -> u8 {
    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};
    use std::time::{Duration, Instant};
    static KNOWN: OnceLock<Mutex<HashMap<PathBuf, (Instant, u8)>>> = OnceLock::new();
    let known = KNOWN.get_or_init(Default::default);
    if let Some((at, rank)) = known.lock().ok().and_then(|k| k.get(ffmpeg).copied()) {
        if at.elapsed() < Duration::from_secs(30) {
            return rank;
        }
    }
    let rank = if !is_available(ffmpeg) {
        0
    } else if has_probe(ffmpeg) {
        2
    } else {
        1
    };
    if let Ok(mut k) = known.lock() {
        k.insert(ffmpeg.to_path_buf(), (Instant::now(), rank));
    }
    rank
}

/// Skrin's own when it is there and no worse than the system's, else the
/// system's; with nothing of our own, the system's.
///
/// A whole pair of our own (rank 2) cannot be beaten, so the system's is not
/// even started: an `ffmpeg` on `PATH` that stalls (a wrapper, a share gone
/// away) would otherwise be waited for on every scan (R26-05).
fn pick(own: Option<PathBuf>, system: PathBuf) -> PathBuf {
    match own {
        Some(own) => {
            let own_rank = rank(&own);
            if own_rank == 2 || own_rank >= rank(&system) {
                own
            } else {
                system
            }
        }
        None => system,
    }
}

/// Whether the ffprobe beside this ffmpeg runs. Without it no duration is
/// known, so no credits are looked for and a Library picture is taken at 0 s.
pub fn has_probe(ffmpeg: &Path) -> bool {
    has_probe_within(ffmpeg, CHECK_TIMEOUT)
}

fn has_probe_within(ffmpeg: &Path, timeout: Duration) -> bool {
    let mut command = Command::new(probe_binary(ffmpeg));
    command.arg("-version");
    run_within(&mut command, timeout).is_some_and(|(ok, _)| ok)
}

/// The ffmpeg shipped with Skrin, when it is there.
pub fn bundled() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    bundled_places(exe.parent()?).into_iter().find(|p| p.is_file())
}

/// Where Skrin's own ffmpeg is, by how Skrin was installed. Windows (the
/// installer, the ZIP, `npm run app:build`): beside `skrin.exe`, where
/// Windows finds its DLLs. Linux: `ffmpeg/` beside the program in the folder
/// to unpack, `/usr/lib/skrin/ffmpeg` from the .deb and .rpm — not on `PATH`,
/// so it never stands in for the system's own; its libraries sit beside it
/// and are found through the `$ORIGIN` written into it.
fn bundled_places(exe_dir: &Path) -> Vec<PathBuf> {
    if cfg!(windows) {
        vec![exe_dir.join("ffmpeg.exe")]
    } else {
        vec![
            exe_dir.join("ffmpeg").join("ffmpeg"),
            PathBuf::from("/usr/lib/skrin/ffmpeg/ffmpeg"),
        ]
    }
}

/// For tests that read files with ffmpeg: `SKRIN_TEST_FFMPEG` when set (to
/// run them against Skrin's own build, src-tauri/lib/ffmpeg), else the one on
/// `PATH`. Tests that *make* clips keep `ffmpeg` from `PATH`: that needs a
/// full build, with encoders Skrin's own leaves out.
#[cfg(test)]
pub(crate) fn under_test() -> PathBuf {
    std::env::var_os("SKRIN_TEST_FFMPEG").map_or_else(|| PathBuf::from("ffmpeg"), PathBuf::from)
}

/// ffprobe, alongside whichever ffmpeg is being used.
///
/// Derived rather than configured separately: the two ship together in every
/// build, and a second path field would be one more thing to get wrong for no
/// benefit. A bare `ffmpeg` from `PATH` yields a bare `ffprobe` from `PATH`.
pub(crate) fn probe_binary(ffmpeg: &Path) -> PathBuf {
    match ffmpeg.parent().filter(|p| !p.as_os_str().is_empty()) {
        Some(dir) => {
            // A `.cmd` shim stands in for the program in tests; real ones are `.exe`.
            let shim = ffmpeg.extension().is_some_and(|e| e == "cmd");
            let name = match (cfg!(windows), shim) {
                (true, true) => "ffprobe.cmd",
                (true, false) => "ffprobe.exe",
                _ => "ffprobe",
            };
            dir.join(name)
        }
        None => PathBuf::from("ffprobe"),
    }
}

/// Whether this ffmpeg can actually be run.
///
/// Checked once before a detection run rather than discovered per episode, so
/// "ffmpeg not found" is one clear message instead of two hundred identical
/// failures.
pub fn is_available(ffmpeg: &Path) -> bool {
    is_available_within(ffmpeg, CHECK_TIMEOUT)
}

fn is_available_within(ffmpeg: &Path, timeout: Duration) -> bool {
    let mut command = Command::new(ffmpeg);
    command.arg("-version");
    run_within(&mut command, timeout).is_some_and(|(ok, _)| ok)
}

/// The oldest ffmpeg that can measure a picture: `-fps_mode` came with 5.1.
pub const MEASURE_MIN_VERSION: (u32, u32) = (5, 1);

/// `(major, minor)` from `ffmpeg -version`'s first line: "ffmpeg version
/// 4.4.2-0ubuntu0.22.04.1", "n6.1.1", "7.0-static". A development build
/// ("N-123456-gabc", "git-2024-…") has no number and is taken as new (None).
pub fn parse_version(text: &str) -> Option<(u32, u32)> {
    let word = text.lines().next()?.split_whitespace().nth(2)?;
    let word = word.strip_prefix(['n', 'v']).unwrap_or(word);
    let mut parts = word.split(|c: char| !c.is_ascii_digit());
    let major: u32 = parts.next()?.parse().ok()?;
    let minor: u32 = parts.next().and_then(|m| m.parse().ok()).unwrap_or(0);
    Some((major, minor))
}

/// The version this ffmpeg reports, when it can be asked and says one.
pub fn version(ffmpeg: &Path) -> Option<(u32, u32)> {
    let mut command = Command::new(ffmpeg);
    command.arg("-version");
    let (ok, stdout) = run_within(&mut command, CHECK_TIMEOUT)?;
    if !ok {
        return None;
    }
    parse_version(&String::from_utf8_lossy(&stdout))
}

/// Whether this ffmpeg is too old to measure a picture with.
pub fn too_old_to_measure(ffmpeg: &Path) -> bool {
    version(ffmpeg).is_some_and(|v| v < MEASURE_MIN_VERSION)
}

/// What is wrong with an ffmpeg that runs, for Settings: `too_old` (older
/// than [`MEASURE_MIN_VERSION`], so pictures cannot be measured) or
/// `no_ffprobe` (no durations: no credits, a black Library picture). None
/// when it does everything, and when it does not run (that has its own words).
pub fn problem(ffmpeg: &Path) -> Option<&'static str> {
    if !is_available(ffmpeg) {
        return None;
    }
    if too_old_to_measure(ffmpeg) {
        return Some("too_old");
    }
    if !has_probe(ffmpeg) {
        return Some("no_ffprobe");
    }
    None
}

/// What Settings shows next to the ffmpeg path field.
#[derive(serde::Serialize)]
pub struct FfmpegStatus {
    /// The path actually being used, resolved from the setting or `PATH`.
    pub resolved: String,
    pub available: bool,
    /// The one shipped with Skrin is the one in use.
    pub bundled: bool,
    /// It runs but cannot do all Skrin needs: `too_old` or `no_ffprobe`
    /// ([`problem`]).
    pub problem: Option<String>,
    /// The version it reports, e.g. "4.4", when it says one.
    pub version: Option<String>,
    /// Skrin's own copy is there but damaged, and another is in use.
    pub own_damaged: bool,
}

/// Whether the configured ffmpeg works, answered while the user is still
/// looking at the field.
///
/// Before this, a mistyped path was silent until a detection run minutes later
/// blamed it on Skiptro. The check is one `-version` call, so asking on every
/// keystroke would be wasteful but asking when the field settles is free.
///
/// Off the main thread: it starts a process, and a first start of an ffmpeg on
/// a network share or behind an antivirus scan can take seconds.
#[tauri::command]
pub async fn ffmpeg_status(configured: Option<String>) -> Result<FfmpegStatus, String> {
    crate::jobs::off_main(move || {
        let path = resolve(configured.as_deref());
        Ok(FfmpegStatus {
            resolved: path.display().to_string(),
            available: is_available(&path),
            bundled: bundled().is_some_and(|own| own == path),
            problem: problem(&path).map(str::to_string),
            version: version(&path).map(|(a, b)| format!("{a}.{b}")),
            own_damaged: configured.as_deref().is_none_or(|c| c.trim().is_empty())
                && bundled().is_some_and(|own| own != path && rank(&own) < 2),
        })
    })
    .await
}

/// The formats Skrin decodes itself and that some builds of ffmpeg leave
/// out, each with the decoders that can do it. A system's own "free" build —
/// Fedora's `ffmpeg-free` — has no HEVC or E-AC-3, and H.264 only through
/// Cisco's OpenH264; ffmpeg picks whichever decoder it has, so any one counts.
const NEEDED_DECODERS: [(&str, &[&str]); 6] = [
    ("hevc", &["hevc"]),
    ("h264", &["h264", "libopenh264"]),
    ("eac3", &["eac3"]),
    ("ac3", &["ac3", "ac3_fixed"]),
    ("dts", &["dca"]),
    ("truehd", &["truehd"]),
];

/// Which of [`NEEDED_DECODERS`] this ffmpeg cannot decode, by their first
/// names (`hevc`, `eac3`, …). Empty when it has them all, **and** when it
/// could not be asked: a missing answer is not a missing format.
pub fn lacking_decoders(ffmpeg: &Path) -> Vec<&'static str> {
    let mut command = Command::new(ffmpeg);
    command
        .args(["-hide_banner", "-decoders"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    short_question(&mut command);
    let Ok(output) = command.output() else {
        return Vec::new();
    };
    if !output.status.success() {
        return Vec::new();
    }
    lacking_in(&decoder_names(&String::from_utf8_lossy(&output.stdout)))
}

/// The decoder names in `ffmpeg -decoders`' list: below the `------` line,
/// each line is its flags and then its name.
fn decoder_names(text: &str) -> Vec<String> {
    text.lines()
        .skip_while(|line| !line.trim_start().starts_with("------"))
        .skip(1)
        .filter_map(|line| line.split_whitespace().nth(1).map(str::to_string))
        .collect()
}

fn lacking_in(names: &[String]) -> Vec<&'static str> {
    if names.is_empty() {
        return Vec::new();
    }
    NEEDED_DECODERS
        .iter()
        .filter(|(_, any)| !any.iter().any(|d| names.iter().any(|n| n == d)))
        .map(|(format, _)| *format)
        .collect()
}

/// What Settings says about an ffmpeg that runs but cannot decode some
/// formats (`lacking_decoders`). Asked only by the two places that show it —
/// one `-decoders` call — never before a pass.
#[tauri::command]
pub async fn ffmpeg_lacks(configured: Option<String>) -> Result<Vec<String>, String> {
    crate::jobs::off_main(move || {
        let path = resolve(configured.as_deref());
        Ok(lacking_decoders(&path).into_iter().map(str::to_string).collect())
    })
    .await
}

/// How long a video is, in seconds.
///
/// `None` when ffprobe is missing or the file has no readable duration. The
/// caller needs this to know where the *end* of the file is; without it the
/// closing window cannot be placed and only an intro can be looked for.
pub fn duration_secs(ffmpeg: &Path, video: &Path) -> Option<f64> {
    let mut command = Command::new(probe_binary(ffmpeg));
    command
        .args([
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
        ])
        .arg(video)
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    short_question(&mut command);

    let output = command.output().ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let secs: f64 = text.trim().parse().ok()?;
    (secs.is_finite() && secs > 0.0).then_some(secs)
}

/// Decode one window of a file's first audio track to 11025 Hz mono samples.
///
/// `-ss` goes **before** `-i`, which makes it an input seek: ffmpeg jumps to
/// the keyframe and starts decoding there rather than decoding the whole file
/// and throwing away the part before the window. On a 45-minute episode that is
/// the difference between reading six minutes and reading forty-five.
pub fn decode_window(
    ffmpeg: &Path,
    video: &Path,
    start_secs: f64,
    length_secs: f64,
) -> Result<Vec<i16>, String> {
    let mut command = Command::new(ffmpeg);
    command
        .args(["-v", "error", "-nostdin"])
        .args(["-ss", &format!("{start_secs:.3}")])
        .args(["-t", &format!("{length_secs:.3}")])
        .arg("-i")
        .arg(video)
        // First audio track only. A remux with a commentary track would
        // otherwise fingerprint whichever ffmpeg felt like picking, and two
        // episodes analysed from different tracks never match.
        .args(["-map", "0:a:0"])
        .args(["-vn", "-ac", "1"])
        .args(["-ar", &SAMPLE_RATE.to_string()])
        .args(["-f", "s16le", "-"])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    long_work(&mut command);

    let output = command
        .output()
        .map_err(|e| format!("could not run {}: {e}", ffmpeg.display()))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!(
            "ffmpeg failed on {}: {}",
            video.display(),
            stderr.lines().last().unwrap_or("no output")
        ));
    }

    // s16le, little-endian, two bytes a sample. A trailing odd byte would mean
    // a truncated write; dropping it is right and silently reinterpreting the
    // stream is not.
    let (pairs, _odd_byte) = output.stdout.as_chunks::<2>();
    Ok(pairs.iter().map(|pair| i16::from_le_bytes(*pair)).collect())
}

/// The shortest run of black frames worth reporting, in seconds.
///
/// ffmpeg's own default is two seconds, which is useless here: the fade between
/// two credit cards is a fraction of a second, and those transitions are most
/// of what identifies a credits sequence at all.
const BLACK_MIN_SECS: f64 = 0.05;

/// Periods of black picture in one window of a file, as `(start, end)` in
/// seconds from the **start of the file**.
///
/// `blackdetect` reports times relative to the seek point, so the window offset
/// is added back here — every caller wants file time, and a relative time that
/// looks absolute is the kind of thing that produces a marker in the wrong
/// place with nothing to show for it.
///
/// An empty result is ordinary: it means the picture never went black, which is
/// true of plenty of files.
pub fn black_periods(
    ffmpeg: &Path,
    video: &Path,
    start_secs: f64,
    length_secs: f64,
) -> Vec<(f64, f64)> {
    let mut command = Command::new(ffmpeg);
    command
        // `blackdetect` reports at info level, so `-v error` — which every other
        // call here uses — would return nothing at all, successfully.
        // `-nostats` drops the progress spam that comes with it.
        .args(["-v", "info", "-nostats", "-nostdin"])
        .args(["-ss", &format!("{start_secs:.3}")])
        .args(["-t", &format!("{length_secs:.3}")])
        .arg("-i")
        .arg(video)
        .args(["-an", "-sn"])
        .args(["-vf", &format!("blackdetect=d={BLACK_MIN_SECS}:pix_th=0.10")])
        .args(["-f", "null", "-"])
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    long_work(&mut command);

    let Ok(output) = command.output() else {
        return Vec::new();
    };

    String::from_utf8_lossy(&output.stderr)
        .lines()
        .filter_map(|line| parse_black_line(line, start_secs))
        .collect()
}

/// Pull `black_start:… black_end:…` out of one log line.
fn parse_black_line(line: &str, offset: f64) -> Option<(f64, f64)> {
    let field = |name: &str| -> Option<f64> {
        let rest = line.split_once(name)?.1;
        let value: String = rest
            .chars()
            .take_while(|c| c.is_ascii_digit() || *c == '.')
            .collect();
        value.parse::<f64>().ok()
    };

    let start = field("black_start:")?;
    let end = field("black_end:")?;
    (end > start).then_some((offset + start, offset + end))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A real line, copied from ffmpeg 8.1.2 running over this library.
    #[test]
    fn reads_a_black_period_from_a_real_log_line() {
        let line = "[Parsed_blackdetect_0 @ 000001dd7ce39600] black_start:110.008833 \
                    black_end:111.760583 black_duration:1.75175";
        assert_eq!(parse_black_line(line, 0.0), Some((110.008833, 111.760583)));
    }

    /// Times are relative to the seek point, and every caller wants file time.
    #[test]
    fn the_window_offset_is_added_back() {
        let line = "[Parsed_blackdetect_0 @ x] black_start:110.008833 black_end:111.760583";
        let (start, end) = parse_black_line(line, 1430.697).unwrap();
        assert!((start - 1540.705833).abs() < 1e-6, "got {start}");
        assert!((end - 1542.457583).abs() < 1e-6, "got {end}");
    }

    #[test]
    fn ordinary_ffmpeg_output_is_not_a_black_period() {
        assert_eq!(parse_black_line("frame= 2849 fps=368 q=-0.0 size=N/A", 0.0), None);
        assert_eq!(parse_black_line("  Stream #0:0: Video: hevc, yuv420p", 0.0), None);
        assert_eq!(parse_black_line("", 0.0), None);
    }

    #[test]
    fn a_line_missing_its_end_is_dropped_rather_than_guessed_at() {
        assert_eq!(parse_black_line("black_start:110.0 black_duration:1.7", 0.0), None);
    }

    /// A test run has no ffmpeg beside its test program, so an unset path
    /// falls through to the one on `PATH` (Linux: unless the .deb's is installed).
    #[test]
    fn an_unset_path_falls_back_to_the_one_on_path() {
        if bundled().is_none() {
            assert_eq!(resolve(None), PathBuf::from("ffmpeg"));
            assert_eq!(resolve(Some("   ")), PathBuf::from("ffmpeg"));
        }
    }

    #[test]
    fn skrins_own_ffmpeg_is_looked_for_beside_the_program() {
        let dir = Path::new("app");
        let places = bundled_places(dir);
        assert!(places[0].starts_with(dir), "{places:?}");
        if cfg!(windows) {
            assert_eq!(places, [dir.join("ffmpeg.exe")]);
        } else {
            assert_eq!(places[1], Path::new("/usr/lib/skrin/ffmpeg/ffmpeg"));
        }
    }

    /// The shape of `ffmpeg -decoders` (8.x), cut down.
    const DECODERS: &str = "Decoders:
 V..... = Video
 A..... = Audio
 ------
 V....D h264                 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10
 V....D hevc                 HEVC (High Efficiency Video Coding)
 V....D hevc_cuvid           Nvidia CUVID HEVC decoder (codec hevc)
 A....D ac3                  ATSC A/52A (AC-3)
 A....D eac3                 ATSC A/52B (AC-3, E-AC-3)
 A....D dca                  DCA (DTS Coherent Acoustics) (codec dts)
 A....D truehd               TrueHD
";

    #[test]
    fn a_full_build_lacks_nothing() {
        assert!(lacking_in(&decoder_names(DECODERS)).is_empty());
    }

    /// Fedora's ffmpeg-free: no HEVC, no E-AC-3, H.264 through OpenH264 only.
    #[test]
    fn a_free_build_lacks_hevc_and_e_ac_3() {
        let text = DECODERS
            .replace(" V....D hevc                 HEVC (High Efficiency Video Coding)\n", "")
            .replace(" A....D eac3                 ATSC A/52B (AC-3, E-AC-3)\n", "")
            .replace(" h264 ", " libopenh264 ");
        // A hardware decoder named after HEVC is not the decoder ffmpeg uses.
        assert_eq!(lacking_in(&decoder_names(&text)), ["hevc", "eac3"]);
    }

    #[test]
    fn no_list_is_no_answer_not_everything_missing() {
        assert!(lacking_in(&decoder_names("")).is_empty());
        assert!(lacking_in(&decoder_names("Decoders:\n ------\n")).is_empty());
    }

    #[test]
    fn a_configured_path_is_used_as_given() {
        assert_eq!(
            resolve(Some(r"C:\tools\ffmpeg\bin\ffmpeg.exe")),
            PathBuf::from(r"C:\tools\ffmpeg\bin\ffmpeg.exe")
        );
    }

    /// ffprobe has to come from the same install, or a configured ffmpeg would
    /// silently be paired with some other copy off `PATH`.
    #[test]
    fn ffprobe_is_found_beside_the_configured_ffmpeg() {
        // Built with `join`: `C:\tools\…` is one file name on Linux.
        let bin = Path::new("tools").join("ffmpeg").join("bin");
        let probe = probe_binary(&bin.join("ffmpeg.exe"));
        assert_eq!(probe.parent().unwrap(), bin);
        assert!(probe.file_name().unwrap().to_string_lossy().starts_with("ffprobe"));
    }

    #[test]
    fn a_bare_ffmpeg_yields_a_bare_ffprobe() {
        assert_eq!(probe_binary(Path::new("ffmpeg")), PathBuf::from("ffprobe"));
    }

    /// A program that prints `stdout` and exits with `code`, for tests: a
    /// `.cmd` on Windows, a shell script elsewhere. `name` is `ffmpeg` or
    /// `ffprobe`; the folder is the caller's.
    pub(crate) fn fake_program(dir: &Path, name: &str, stdout: &str, code: i32) -> PathBuf {
        std::fs::create_dir_all(dir).unwrap();
        if cfg!(windows) {
            let path = dir.join(format!("{name}.cmd"));
            let mut text = String::from("@echo off\r\n");
            for line in stdout.lines() {
                text.push_str(&format!("echo {line}\r\n"));
            }
            text.push_str(&format!("exit /b {code}\r\n"));
            std::fs::write(&path, text).unwrap();
            path
        } else {
            let path = dir.join(name);
            std::fs::write(&path, format!("#!/bin/sh\ncat <<'EOT'\n{stdout}\nEOT\nexit {code}\n")).unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
            }
            path
        }
    }

    pub(crate) fn test_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("skrin-ffmpeg-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    /// R26-02a: our own ffmpeg is there but will not run (a quarantined DLL);
    /// a whole one on PATH is used instead of "ffmpeg is missing".
    #[test]
    fn a_damaged_own_copy_does_not_hide_a_working_one() {
        let own = test_dir("damaged-own");
        let system = test_dir("damaged-system");
        let broken = fake_program(&own, "ffmpeg", "", 1);
        fake_program(&own, "ffprobe", "ffprobe version 8.0", 0);
        let working = fake_program(&system, "ffmpeg", "ffmpeg version 8.0", 0);
        fake_program(&system, "ffprobe", "ffprobe version 8.0", 0);
        assert_eq!(pick(Some(broken), working.clone()), working);
    }

    /// R26-02b: ffprobe gone from our own folder: a complete one wins, and
    /// the missing one is reported, never silent.
    #[test]
    fn an_own_copy_without_ffprobe_loses_to_a_whole_one_and_is_reported() {
        let own = test_dir("noprobe-own");
        let system = test_dir("noprobe-system");
        let lame = fake_program(&own, "ffmpeg", "ffmpeg version 8.0", 0);
        let whole = fake_program(&system, "ffmpeg", "ffmpeg version 8.0", 0);
        fake_program(&system, "ffprobe", "ffprobe version 8.0", 0);
        assert_eq!(problem(&lame), Some("no_ffprobe"));
        assert_eq!(problem(&whole), None);
        assert_eq!(pick(Some(lame), whole.clone()), whole);
    }

    /// The settled order holds when both are equally good, and a lame own
    /// copy is still better than nothing.
    #[test]
    fn own_comes_first_on_a_tie_and_beats_nothing() {
        let own = test_dir("tie-own");
        let system = test_dir("tie-system");
        let mine = fake_program(&own, "ffmpeg", "ffmpeg version 8.0", 0);
        fake_program(&own, "ffprobe", "ffprobe version 8.0", 0);
        let theirs = fake_program(&system, "ffmpeg", "ffmpeg version 8.0", 0);
        fake_program(&system, "ffprobe", "ffprobe version 8.0", 0);
        assert_eq!(pick(Some(mine), theirs), own.join(if cfg!(windows) { "ffmpeg.cmd" } else { "ffmpeg" }));

        let lame_dir = test_dir("tie-lame");
        let lame = fake_program(&lame_dir, "ffmpeg", "ffmpeg version 8.0", 0);
        let none = test_dir("tie-none").join("ffmpeg");
        assert_eq!(pick(Some(lame.clone()), none), lame);
    }

    #[test]
    fn versions_are_read_from_the_first_line() {
        assert_eq!(parse_version("ffmpeg version 4.4.2-0ubuntu0.22.04.1 Copyright"), Some((4, 4)));
        assert_eq!(parse_version("ffmpeg version n6.1.1 Copyright"), Some((6, 1)));
        assert_eq!(parse_version("ffmpeg version 8.0-static"), Some((8, 0)));
        assert_eq!(parse_version("ffmpeg version N-123456-gabcdef Copyright"), None);
        assert_eq!(parse_version("ffmpeg version git-2024-05-01 Copyright"), None);
        assert!(parse_version("ffmpeg version 5.0.3").unwrap() < MEASURE_MIN_VERSION);
        assert!(parse_version("ffmpeg version 5.1").unwrap() >= MEASURE_MIN_VERSION);
    }

    /// A program that leaves a marker file when it is started, and then waits
    /// `secs` seconds before answering: a system ffmpeg that stalls.
    fn stalling_program(dir: &Path, name: &str, secs: u32, marker: &Path) -> PathBuf {
        std::fs::create_dir_all(dir).unwrap();
        if cfg!(windows) {
            let path = dir.join(format!("{name}.cmd"));
            let text = format!(
                "@echo off\r\necho started> \"{}\"\r\nping -n {} 127.0.0.1 >nul\r\nexit /b 0\r\n",
                marker.display(),
                secs + 1
            );
            std::fs::write(&path, text).unwrap();
            path
        } else {
            let path = dir.join(name);
            let text = format!("#!/bin/sh\necho started > '{}'\nsleep {secs}\nexit 0\n", marker.display());
            std::fs::write(&path, text).unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
            }
            path
        }
    }

    /// R26-05: with our own ffmpeg + ffprobe whole, the system's is never
    /// started: it cannot win, and a wrapper that stalls would hold the scan.
    #[test]
    fn a_whole_own_copy_is_picked_without_starting_the_system_one() {
        let own = test_dir("nostart-own");
        let system = test_dir("nostart-system");
        let mine = fake_program(&own, "ffmpeg", "ffmpeg version 8.0", 0);
        fake_program(&own, "ffprobe", "ffprobe version 8.0", 0);
        let marker = test_dir("nostart-marker");
        std::fs::create_dir_all(&marker).unwrap();
        let marker = marker.join("started");
        let theirs = stalling_program(&system, "ffmpeg", 5, &marker);
        assert_eq!(pick(Some(mine.clone()), theirs), mine);
        assert!(!marker.exists(), "the system ffmpeg was started");
    }

    /// R26-05: a version check that never answers gives up, as "does not run".
    #[test]
    fn a_stalled_version_check_gives_up() {
        let dir = test_dir("stall");
        let stalled = stalling_program(&dir, "ffmpeg", 60, &dir.join("started"));
        let started = std::time::Instant::now();
        assert!(!is_available_within(&stalled, Duration::from_millis(300)));
        assert!(!has_probe_within(&stalled, Duration::from_millis(300)));
        // Gave up long before the 60 s it would have taken (a loaded machine
        // takes seconds to start anything).
        assert!(started.elapsed() < Duration::from_secs(45), "{:?}", started.elapsed());
    }

    /// R26-01b: the old ffmpeg runs and answers `-version`, and is called out.
    #[test]
    fn an_ffmpeg_older_than_5_1_is_called_too_old() {
        let dir = test_dir("old");
        let old = fake_program(&dir, "ffmpeg", "ffmpeg version 4.4.2-0ubuntu0.22.04.1", 0);
        fake_program(&dir, "ffprobe", "ffprobe version 4.4.2", 0);
        assert!(is_available(&old));
        assert_eq!(problem(&old), Some("too_old"));
    }
}
