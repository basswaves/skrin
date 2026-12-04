//! What the system's sound server plays to now: its default output's name
//! and channel count (Linux).
//!
//! Sound that is not sent straight to a device goes to the sound server
//! (PipeWire, or PulseAudio), which takes whatever mpv gives it — 7.1 from a
//! 7.1 film — and folds it to its output's own layout. mpv's
//! `audio-out-params` then say 7.1, and the stats panel said "all 8 channels
//! kept" on a PC whose only output was a stereo HDMI screen (owner,
//! 2026-12-04, the Linux test PC). Only the server knows its output's
//! layout, so it is asked: `pactl`, the sound server's own tool, which both
//! PipeWire (pipewire-pulse) and PulseAudio answer. No answer — no pactl, an
//! old one without JSON, no server — is "not known", and the panel says so
//! rather than guess.

use serde::{Deserialize, Serialize};

/// The default output, as the panel says it.
#[derive(Serialize, Debug, PartialEq, Eq)]
pub struct ServerOutput {
    /// The server's own name for it ("Built-in Audio Digital Stereo (HDMI)").
    pub name: String,
    /// Channels it takes; what anything played through the server ends up as.
    pub channels: u32,
}

#[derive(Deserialize)]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
struct Sink {
    name: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    channel_map: String,
    #[serde(default)]
    sample_specification: String,
}

/// The sink called `default` in `pactl --format=json list sinks`. Channels
/// from the channel map; the sample specification ("s32le 2ch 48000Hz") if
/// the map is missing.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn from_pactl(default: &str, sinks_json: &str) -> Option<ServerOutput> {
    let sinks: Vec<Sink> = serde_json::from_str(sinks_json).ok()?;
    let sink = sinks.into_iter().find(|s| s.name == default.trim())?;
    let mapped = sink.channel_map.split(',').filter(|c| !c.trim().is_empty()).count();
    let channels = if mapped > 0 {
        u32::try_from(mapped).ok()?
    } else {
        sink.sample_specification
            .split_whitespace()
            .find_map(|p| p.strip_suffix("ch")?.parse().ok())?
    };
    let name = if sink.description.is_empty() { sink.name } else { sink.description };
    (channels > 0).then_some(ServerOutput { name, channels })
}

#[cfg(target_os = "linux")]
fn ask() -> Option<ServerOutput> {
    use std::process::Command;
    let run = |args: &[&str]| -> Option<String> {
        let out = Command::new("pactl").args(args).output().ok()?;
        out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
    };
    let default = run(&["get-default-sink"])?;
    let sinks = run(&["--format=json", "list", "sinks"])?;
    from_pactl(&default, &sinks)
}

/// Tauri command: the sound server's default output, or null where there is
/// no sound server to ask (Windows: the mixer's format is what mpv reports;
/// Android) or it did not answer.
#[tauri::command]
pub async fn sound_server_output() -> Option<ServerOutput> {
    #[cfg(target_os = "linux")]
    {
        tauri::async_runtime::spawn_blocking(ask).await.ok().flatten()
    }
    #[cfg(not(target_os = "linux"))]
    {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// As the Linux test PC answered (2026-12-04), names made neutral.
    const SINKS: &str = r#"[
      {"index":46,"name":"raop_sink.receiver.local","description":"A receiver",
       "sample_specification":"s16le 2ch 44100Hz","channel_map":"front-left,front-right"},
      {"index":75,"name":"alsa_output.pci-0000_00_1f.3.hdmi-stereo",
       "description":"Built-in Audio Digital Stereo (HDMI)",
       "sample_specification":"s32le 2ch 48000Hz","channel_map":"front-left,front-right"},
      {"index":80,"name":"alsa_output.hdmi-surround71","description":"HDMI 7.1",
       "sample_specification":"s32le 8ch 48000Hz",
       "channel_map":"front-left,front-right,rear-left,rear-right,front-center,lfe,side-left,side-right"}
    ]"#;

    #[test]
    fn the_default_sink_says_how_many_channels_reach_the_speakers() {
        let out = from_pactl("alsa_output.pci-0000_00_1f.3.hdmi-stereo\n", SINKS).unwrap();
        assert_eq!(out, ServerOutput { name: "Built-in Audio Digital Stereo (HDMI)".into(), channels: 2 });
        assert_eq!(from_pactl("alsa_output.hdmi-surround71", SINKS).unwrap().channels, 8);
    }

    #[test]
    fn no_map_falls_back_to_the_sample_specification() {
        let json = r#"[{"name":"s","description":"","sample_specification":"s16le 6ch 48000Hz"}]"#;
        assert_eq!(from_pactl("s", json), Some(ServerOutput { name: "s".into(), channels: 6 }));
    }

    #[test]
    fn an_answer_it_cannot_read_is_not_known() {
        assert_eq!(from_pactl("missing", SINKS), None);
        assert_eq!(from_pactl("s", "not json"), None);
        assert_eq!(from_pactl("s", r#"[{"name":"s"}]"#), None);
    }
}
