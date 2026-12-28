//! Switching the screen to suit the film — step 4 of the native-output plan.
//!
//! Three things can change, each behind its own switch in Settings and only
//! while the player is fullscreen (a mode change is a whole-desktop change,
//! and in a window the picture is scaled to the window anyway): the refresh
//! rate, the resolution, and Windows' HDR. The frontend decides *what* to
//! switch to (`player/displayMode.ts`); this only does it, and undoes it.
//!
//! **Undoing is the part that matters.** A screen left at 23.976 Hz 1080p
//! after the app has gone is the failure people remember. So the mode before
//! the first change is saved to the settings table *before* anything is
//! changed, restored when the player closes or the app exits, and — if the app
//! died in between — at the next launch. The mode change itself is made with
//! `CDS_FULLSCREEN`, which never writes the registry: Windows' own idea of the
//! desktop mode is never touched, and resetting to it is how the mode is put
//! back.

//!
//! On Linux the desktop is asked instead (`display/linux.rs` → `desktop.rs`:
//! GNOME, KDE Plasma, and Sway, Hyprland and the other wlroots desktops). GNOME
//! takes it as a temporary configuration it never saves; Plasma may keep it
//! as the screen's setup; the wlroots desktops keep it until their own
//! configuration is reloaded. Either way the restore below, at the end of the
//! film or at the next launch, puts it back.

use serde::{Deserialize, Serialize};

/// Whether this build can change the screen's refresh rate, resolution and
/// HDR at all (`capabilities.rs`). Where it cannot, Settings does not offer
/// to. On Linux that depends on the desktop, so it is asked: only a desktop
/// Skrin knows how to ask counts.
pub fn switches() -> bool {
    #[cfg(windows)]
    return true;
    #[cfg(target_os = "linux")]
    return linux::can_switch();
    #[cfg(not(any(windows, target_os = "linux")))]
    false
}

use crate::equipment::{HdrState, Mode};

/// Settings key for [`Original`].
pub const RESTORE_KEY: &str = "display_restore";

/// Switches and restores take turns. Leaving fullscreen and then the player
/// asks for a restore twice, a second apart; on the test TV the second arrived
/// while the first was still turning HDR off, found the record not yet
/// cleared, and did it all again (two "restored" lines in the same second).
/// Holding this for the whole of each, the second finds nothing to do.
static TURN: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// The screen as it is right now.
#[derive(Debug, Clone, Serialize, Default)]
pub struct ScreenNow {
    pub gdi_name: String,
    pub width: u32,
    pub height: u32,
    /// As Windows lists it: 23 for 23.976.
    pub hz: u32,
    pub rate: f64,
    /// The rate the display is really running at, from `QueryDisplayConfig`
    /// (the development monitor here: 59972/1000). What mpv is told after a switch — it does
    /// not notice the change itself (see `displaySwitch.ts`).
    pub exact_rate: f64,
    /// The signal actually on the cable — size and refresh — which is not
    /// always the desktop mode (GPU scaling, or Windows confused; see
    /// `restore`).
    pub signal: Option<(u32, u32, f64)>,
    /// Bits per colour channel on the link, and its encoding ("RGB",
    /// "YCbCr 4:2:2", ...), as the driver set it up.
    pub link_bits: Option<u32>,
    pub link_encoding: Option<String>,
    pub hdr: HdrState,
    /// The screen's own resolution, where the system says (Windows'
    /// "Recommended"). Auto never raises the resolution past it
    /// (`displayMode.ts`).
    pub native: Option<(u32, u32)>,
    pub modes: Vec<Mode>,
}

/// What the screen was before Skrin changed anything.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Original {
    pub gdi_name: String,
    pub width: u32,
    pub height: u32,
    pub hz: u32,
    /// `None` when HDR was never touched, so restoring leaves it alone.
    pub hdr_on: Option<bool>,
    /// The signal on the cable before the first switch, to check the restore
    /// against: the desktop mode coming back is not proof the signal did.
    #[serde(default)]
    pub signal: Option<(u32, u32, f64)>,
    /// Linux: GNOME's colour mode before, to put back exactly — it may be
    /// sdr-native (2) rather than the default, which "HDR off" alone loses.
    #[serde(default)]
    pub color_mode: Option<u32>,
    /// Windows: the link's colour format before ("10-bit YCbCr 4:2:2"). A
    /// switch the driver could make only in a smaller format lowers it, and
    /// the restore checks it came back.
    #[serde(default)]
    pub link: Option<String>,
}

/// Only one original is persisted. Before touching a second output, put
/// the first back. If that fails, keep its recovery record and leave the
/// second output alone. The caller holds TURN throughout the handoff.
#[cfg(any(windows, target_os = "linux", test))]
fn original_for_target(
    saved: Option<Original>,
    target: &str,
    restore_previous: impl FnOnce(Original) -> Result<(), String>,
) -> Result<Option<Original>, String> {
    if target.is_empty() {
        return Err("Could not identify the display to switch.".into());
    }
    match saved {
        Some(original) if original.gdi_name != target => {
            restore_previous(original)?;
            Ok(None)
        }
        same => Ok(same),
    }
}

fn load_original(app: &tauri::AppHandle) -> Option<Original> {
    use tauri::Manager;
    let db = app.state::<crate::library::Db>();
    let conn = db.0.lock().ok()?;
    crate::settings::setting(&conn, RESTORE_KEY).and_then(|json| serde_json::from_str(&json).ok())
}

fn save_original(app: &tauri::AppHandle, original: Option<&Original>) -> Result<(), String> {
    use tauri::Manager;
    let db = app.state::<crate::library::Db>();
    let conn = db.0.lock().map_err(crate::util::to_string_err)?;
    let json = match original {
        Some(o) => serde_json::to_string(o).map_err(crate::util::to_string_err)?,
        None => String::new(),
    };
    crate::settings::store(&conn, RESTORE_KEY, &json)
}

// The switchers' log lines; Android has none (the system switches itself).
#[cfg(any(windows, target_os = "linux"))]
fn describe(width: u32, height: u32, hz: u32) -> String {
    format!(
        "{width}×{height}@{}",
        crate::equipment::format_rate(crate::equipment::rate_meaning(hz))
    )
}

// The signal on the cable is read on Windows only (`ScreenNow.signal`); these
// two are for its switcher. Allowed by name, so Linux's clippy still reports
// anything else in this file that nothing uses.
#[cfg_attr(not(windows), allow(dead_code))]
fn describe_signal(signal: Option<(u32, u32, f64)>) -> String {
    match signal {
        Some((w, h, rate)) => format!("{w}×{h}@{}", crate::equipment::format_rate(rate)),
        None => "unknown".into(),
    }
}

/// The link's colour format: "10-bit YCbCr 4:2:2".
#[cfg_attr(not(windows), allow(dead_code))]
fn describe_link(s: &ScreenNow) -> String {
    match (s.link_bits, s.link_encoding.as_deref()) {
        (Some(b), Some(e)) => format!("{b}-bit {e}"),
        (Some(b), None) => format!("{b}-bit"),
        (None, Some(e)) => e.to_string(),
        (None, None) => "link format unknown".into(),
    }
}

/// Two signals are the same if size matches and the refresh is within 0.5 %.
#[cfg_attr(not(windows), allow(dead_code))]
fn same_signal(a: Option<(u32, u32, f64)>, b: Option<(u32, u32, f64)>) -> bool {
    match (a, b) {
        (Some((aw, ah, ar)), Some((bw, bh, br))) => {
            aw == bw && ah == bh && (ar - br).abs() <= ar.max(br) * 0.005
        }
        // Nothing to compare against: trust the desktop mode.
        _ => true,
    }
}

/// The screen the picture is on, now. `screen` names it where the picture is
/// mpv's own window (Linux: mpv's `display-names`); on Windows it is the
/// screen Skrin's window is on, and `screen` is not needed.
#[tauri::command]
pub fn screen_now(window: tauri::WebviewWindow, screen: Option<String>) -> Result<ScreenNow, String> {
    #[cfg(windows)]
    {
        let _ = screen;
        let hwnd = window.hwnd().map_err(|e| e.to_string())?;
        win::screen_now(&crate::equipment::win::monitor_of(hwnd))
    }
    #[cfg(target_os = "linux")]
    {
        let _ = window;
        linux::screen_now(screen.as_deref()).map(|(now, _)| now)
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        let _ = (window, screen);
        Err("display switching is not written for this system".into())
    }
}

/// Switch the screen the picture is on. `hdr` is `None` to leave HDR alone.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn switch_screen(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    width: u32,
    height: u32,
    hz: u32,
    hdr: Option<bool>,
    screen: Option<String>,
) -> Result<ScreenNow, String> {
    crate::jobs::off_main(move || {
        let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
        #[cfg(not(target_os = "linux"))]
        let _ = &screen;
        #[cfg(windows)]
        {
            let hwnd = window.hwnd().map_err(|e| e.to_string())?;
            let gdi = crate::equipment::win::monitor_of(hwnd);
            let saved = original_for_target(load_original(&app), &gdi, |old| {
                restore_locked(&app, old)?;
                if crate::equipment::win::monitor_of(hwnd) != gdi {
                    return Err("The player moved to another display during restoration.".into());
                }
                Ok(())
            })?;
            let before = win::screen_now(&gdi)?;
            let hdr_change = hdr.filter(|&on| match before.hdr {
                HdrState::On => !on,
                HdrState::Off => on,
                _ => false,
            });

            // Saved first, and only the first time: a second switch within
            // the same film must not overwrite the desktop's own mode with
            // the one the first switch made.
            let mut original = saved.unwrap_or(Original {
                gdi_name: gdi.clone(),
                width: before.width,
                height: before.height,
                hz: before.hz,
                hdr_on: None,
                signal: before.signal,
                color_mode: None,
                link: Some(describe_link(&before)),
            });
            if hdr_change.is_some() && original.hdr_on.is_none() {
                original.hdr_on = Some(before.hdr == HdrState::On);
            }
            save_original(&app, Some(&original))?;

            // HDR first, then the mode. Turning HDR on makes Windows put back
            // the mode it last used with HDR: on the test TV a switch that set
            // 4K@23.976 and *then* turned HDR on ended at 4K@30 — and from a
            // 1080p desktop, at 1080p@30. Set after HDR, the mode stays.
            if let Some(on) = hdr_change {
                win::set_hdr(&gdi, on)?;
            }
            let mut after = win::screen_now(&gdi)?;
            // And checked: if anything still moved it, set it once more.
            for _ in 0..2 {
                if (after.width, after.height, after.hz) == (width, height, hz) {
                    break;
                }
                win::set_mode(&gdi, width, height, hz)?;
                after = win::screen_now(&gdi)?;
            }
            crate::log!(
                "display: {} {} HDR {:?} (signal {}, {}) → {} HDR {:?} (signal {}, {})",
                gdi,
                describe(before.width, before.height, before.hz),
                before.hdr,
                describe_signal(before.signal),
                describe_link(&before),
                describe(after.width, after.height, after.hz),
                after.hdr,
                describe_signal(after.signal),
                describe_link(&after)
            );
            if (after.width, after.height, after.hz) != (width, height, hz) {
                crate::log!(
                    "display: asked for {} and Windows kept {}",
                    describe(width, height, hz),
                    describe(after.width, after.height, after.hz)
                );
            }
            // The window to the screen's new size before the film goes on:
            // Windows leaves a full-screen window at the old one.
            fit_window(&window);
            Ok(after)
        }
        #[cfg(target_os = "linux")]
        {
            let _ = window;
            let mut current = linux::screen_now(screen.as_deref())?;
            let gdi = current.0.gdi_name.clone();
            let saved = original_for_target(load_original(&app), &gdi, |old| {
                restore_locked(&app, old)?;
                // A layout change can affect the other outputs too.
                current = linux::screen_now(Some(&gdi))?;
                if current.0.gdi_name != gdi {
                    return Err(format!("Display {gdi} is no longer available."));
                }
                Ok(())
            })?;
            let (before, colour) = current;
            let hdr_change = hdr.filter(|&on| match before.hdr {
                HdrState::On => !on,
                HdrState::Off => on,
                _ => false,
            });
            // Saved first, and only the first time, as on Windows.
            let mut original = saved.unwrap_or(Original {
                gdi_name: gdi.clone(),
                width: before.width,
                height: before.height,
                hz: before.hz,
                hdr_on: None,
                signal: before.signal,
                color_mode: colour,
                link: None,
            });
            if hdr_change.is_some() && original.hdr_on.is_none() {
                original.hdr_on = Some(before.hdr == HdrState::On);
            }
            save_original(&app, Some(&original))?;

            // Mode and HDR in one request: GNOME applies the whole layout at
            // once, so Windows' "HDR first, or it moves the mode" does not
            // arise.
            linux::set(&gdi, Some((width, height, hz)), hdr_change.map(crate::desktop::Colour::Hdr))?;
            let (after, _) = linux::screen_now(Some(&gdi))?;
            crate::log!(
                "display: {} {} HDR {:?} → {} ({:.3} Hz) HDR {:?}",
                gdi,
                describe(before.width, before.height, before.hz),
                before.hdr,
                describe(after.width, after.height, after.hz),
                after.exact_rate,
                after.hdr
            );
            if (after.width, after.height, after.hz) != (width, height, hz) {
                crate::log!(
                    "display: asked for {} and the desktop kept {}",
                    describe(width, height, hz),
                    describe(after.width, after.height, after.hz)
                );
            }
            Ok(after)
        }
        #[cfg(not(any(windows, target_os = "linux")))]
        {
            let _ = (app, window, width, height, hz, hdr);
            Err("display switching is not written for this system".into())
        }
    })
    .await
}

/// Put back whatever `switch_screen` changed. Returns whether there was
/// anything to put back.
pub fn restore(app: &tauri::AppHandle) -> Result<bool, String> {
    let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
    let Some(original) = load_original(app) else { return Ok(false) };
    restore_locked(app, original)?;
    Ok(true)
}

// Called by both restore and switch_screen, with TURN already held.
fn restore_locked(app: &tauri::AppHandle, original: Original) -> Result<(), String> {
    #[cfg(windows)]
    {
        let gdi = &original.gdi_name;
        // The reverse of the switch: HDR back first, then the mode — so
        // Windows' own mode-for-this-HDR-state cannot land after ours.
        if let Some(on) = original.hdr_on {
            win::set_hdr(gdi, on)?;
        }
        win::reset_mode(gdi)?;
        let mut now = win::screen_now(gdi)?;
        // The desktop coming back is not the whole of it. On the test TV,
        // Windows reported 1080p while the TV went on receiving 4K 60 Hz, and
        // only a full mode change (done by hand in the NVIDIA panel) cleared
        // it. So the signal is checked against the one before the first
        // switch, and a mismatch gets a forced mode change.
        let link_back = original.link.as_ref().is_none_or(|l| *l == describe_link(&now));
        if !same_signal(original.signal, now.signal) || !link_back {
            crate::log!(
                "display: {gdi} is back at {} but the signal is {}, {} (was {}, {}); forcing a full mode change",
                describe(now.width, now.height, now.hz),
                describe_signal(now.signal),
                describe_link(&now),
                describe_signal(original.signal),
                original.link.as_deref().unwrap_or("unknown")
            );
            // Belt and braces, so a refusal is no failure: the desktop is
            // already back at Windows' own mode. Returned as an error, it
            // kept the record, and a record from a day the desktop was 4K@60
            // on a TV that no longer offers that mode failed at every launch
            // and every film, and stood in for the real desktop (TV PC,
            // round 8 J).
            if let Err(e) = win::force_mode(gdi, original.width, original.height, original.hz) {
                crate::log!("display: {e}; leaving {gdi} at Windows' own mode");
            }
            now = win::screen_now(gdi)?;
        }
        crate::log!(
            "display: restored {} to {} HDR {:?} (signal {}, {})",
            gdi,
            describe(now.width, now.height, now.hz),
            now.hdr,
            describe_signal(now.signal),
            describe_link(&now)
        );
    }
    #[cfg(target_os = "linux")]
    {
        let gdi = &original.gdi_name;
        // The colour mode as it was — sdr-native included — when HDR was
        // touched; left alone when it was not.
        use crate::desktop::Colour;
        let colour = original
            .hdr_on
            .map(|on| original.color_mode.map_or(Colour::Hdr(on), Colour::Exactly));
        linux::set(gdi, Some((original.width, original.height, original.hz)), colour)?;
        let (now, _) = linux::screen_now(Some(gdi))?;
        crate::log!(
            "display: restored {} to {} ({:.3} Hz) HDR {:?}",
            gdi,
            describe(now.width, now.height, now.hz),
            now.exact_rate,
            now.hdr
        );
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    let _ = original;
    save_original(app, None)
}

#[tauri::command]
pub async fn restore_screen(app: tauri::AppHandle) -> Result<bool, String> {
    crate::jobs::off_main(move || {
        let restored = restore(&app)?;
        // A window still full screen (TV mode keeps it so) shrinks with the
        // screen. Here rather than in `restore`, which also runs on the
        // window's own thread at exit, where asking the window would wait on
        // itself.
        #[cfg(windows)]
        if restored {
            use tauri::Manager;
            for window in app.webview_windows().values() {
                fit_window(window);
            }
        }
        Ok(restored)
    })
    .await
}

/// Skrin's window while the player is open, and what becomes of the film's own.
///
/// The answer: whether the film's window is to be maximised as it leaves full
/// screen (`tile`). It opened full screen, so the desktop never gave it a place
/// of its own, and GNOME puts it at the screen's corner: its top under the
/// top bar, Skrin's bigger window with a second set of controls showing round
/// it (GitHub #40). Wayland lets no program say where a window goes; maximised
/// is the one place it can ask for. False wherever the desktop does not say.
///
/// Where mpv has a window of its own, the player's controls are a photo of
/// Skrin's window drawn over the film at mpv's size. Sway and Hyprland tile
/// windows, so when the film's window appears Skrin's is squeezed beside it
/// and the photo comes out the wrong shape, blown up (seen on the test TV).
/// Both float a window whose size is fixed when it appears (sway
/// `wants_floating`, Hyprland `shouldBeFloated`), so for the player Skrin's
/// window is shown again — hidden first, which is what makes it a new window
/// to them — at the screen's size and not resizable, and put back as it was
/// when the player closes. Elsewhere (GNOME, Plasma, Windows) nothing is done
/// to it: their windows float already.
#[tauri::command]
pub fn player_window(window: tauri::WebviewWindow, how: String) -> Result<bool, String> {
    #[cfg(target_os = "linux")]
    {
        // A desktop that tiles gives the film's window its place itself.
        if crate::desktop::which() == Some(crate::desktop::Desktop::Wlroots) {
            return linux::player_window(&window, &how).map(|()| false);
        }
        if how == "tile" {
            let fills = window.is_maximized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false);
            return Ok(film_maximised(fills, linux::desktop_draws_frames()));
        }
    }
    let _ = (window, how);
    Ok(false)
}

/// Whether the film's window is maximised when it leaves full screen: over a
/// Skrin that fills the screen, so nothing of it shows, and where the desktop
/// draws no frame round a window that brings none - mpv's then has nothing to
/// be moved by, and stays under the top bar. `None`: the desktop did not say.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn film_maximised(skrin_fills: bool, frames: Option<bool>) -> bool {
    skrin_fills || frames == Some(false)
}

/// A full-screen window's new place when its screen's bounds have changed
/// under it: the screen's, or `None` when it already fits. Rectangles are
/// left, top, right, bottom.
#[cfg(any(windows, test))]
fn fitted(window: (i32, i32, i32, i32), screen: (i32, i32, i32, i32)) -> Option<(i32, i32, i32, i32)> {
    (window != screen).then_some(screen)
}

/// Skrin's window, when it is full screen, to the size of its screen as
/// Windows reports it now. Called after every switch and restore, and
/// whenever Windows says a screen changed mode (`watch_screen_changes`), so
/// the window follows what Windows reports rather than a guess at when it is
/// done. Never fails; a window not full screen is left alone.
#[cfg(windows)]
fn fit_window(window: &tauri::WebviewWindow) {
    if !window.is_fullscreen().unwrap_or(false) {
        return;
    }
    let Ok(hwnd) = window.hwnd() else { return };
    match win::fit_to_screen(hwnd) {
        Ok(Some((from, to))) => crate::log!(
            "display: full-screen window {}×{} → {}×{}, the screen's size now",
            from.0,
            from.1,
            to.0,
            to.1
        ),
        Ok(None) => {}
        Err(e) => crate::log!("display: the window could not be fitted to its screen: {e}"),
    }
}

/// Said to the page when the window's screen changed mode, or the window went
/// to another screen: whether HDR is shown may have changed (displayHdr.ts).
#[cfg(windows)]
const SCREEN_CHANGED: &str = "screen-changed";

/// Keep a full-screen window the size of its screen whenever the screen
/// changes mode, by whoever, and tell the page of that and of another screen
/// under the window: Windows only. Elsewhere the desktop does the first.
pub fn watch_screen_changes(app: &tauri::AppHandle) {
    #[cfg(windows)]
    {
        use tauri::{Emitter, Manager};
        for window in app.webview_windows().into_values() {
            let Ok(hwnd) = window.hwnd() else { continue };
            let label = window.label().to_string();
            let watched = window.clone();
            let then = Box::new(move |change| {
                if change == win::ScreenChange::Mode {
                    fit_window(&watched);
                }
                let _ = watched.emit(SCREEN_CHANGED, ());
            });
            if let Err(e) = win::on_screen_change(hwnd, then) {
                crate::log!("display: screen changes not heard for window {label}: {e}");
            }
        }
    }
    #[cfg(not(windows))]
    let _ = app;
}

/// A switched screen left behind by a session that never got to restore it —
/// a crash, a power cut, a killed process.
pub fn restore_after_crash(app: &tauri::AppHandle) {
    match restore(app) {
        Ok(true) => crate::log!("display: put back a screen mode left by the last session"),
        Ok(false) => {}
        Err(e) => crate::log!("display: could not put back the last session's screen mode: {e}"),
    }
}

#[cfg(windows)]
mod win;

#[cfg(target_os = "linux")]
pub(crate) mod linux;

#[cfg(test)]
mod signal_tests {
    use super::{original_for_target, same_signal, Original};

    #[test]
    fn switching_monitors_restores_the_previous_original_first() {
        let first = Original {
            gdi_name: "A".into(),
            width: 3840,
            height: 2160,
            hz: 60,
            hdr_on: Some(true),
            signal: Some((3840, 2160, 59.94)),
            color_mode: Some(1),
            link: None,
        };
        assert!(original_for_target(Some(first.clone()), "", |_| panic!("unknown output")).is_err());
        let same = original_for_target(Some(first.clone()), "A", |_| panic!("same output")).unwrap();
        assert_eq!(same.as_ref(), Some(&first));

        let mut restored = Vec::new();
        let saved = original_for_target(same, "B", |old| {
            restored.push(old);
            Ok(())
        }).unwrap();
        assert_eq!(restored.as_slice(), std::slice::from_ref(&first));
        assert_eq!(saved, None, "B must save its own desktop and HDR");

        let failed = original_for_target(Some(first), "B", |_| Err("A is offline".into()));
        assert_eq!(failed.unwrap_err(), "A is offline");
        assert_eq!(original_for_target(None, "B", |_| panic!("nothing saved")).unwrap(), None);
    }

    #[test]
    fn a_full_screen_window_takes_the_screens_new_bounds() {
        use super::fitted;
        // Made full screen on a 1080p desktop, then the screen went to 4K.
        assert_eq!(fitted((0, 0, 1920, 1080), (0, 0, 3840, 2160)), Some((0, 0, 3840, 2160)));
        // And back: a 4K window on a screen put back to 1080p.
        assert_eq!(fitted((0, 0, 3840, 2160), (0, 0, 1920, 1080)), Some((0, 0, 1920, 1080)));
        // A second screen whose origin moved with its size.
        assert_eq!(
            fitted((2560, 0, 3840, 720), (2560, 0, 4480, 1080)),
            Some((2560, 0, 4480, 1080))
        );
        assert_eq!(fitted((0, 0, 3840, 2160), (0, 0, 3840, 2160)), None);
    }

    #[test]
    fn signals_match_on_size_and_near_enough_rate() {
        assert!(same_signal(Some((3840, 2160, 60.0)), Some((3840, 2160, 59.94))));
        assert!(!same_signal(Some((3840, 2160, 60.0)), Some((1920, 1080, 60.0))));
        assert!(!same_signal(Some((1920, 1080, 60.0)), Some((1920, 1080, 23.976))));
        // Unknown on either side: nothing to go on, so no forced change.
        assert!(same_signal(None, Some((1920, 1080, 60.0))));
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::win;

    /// Switches a real screen to 1080p at `KINEMA_SWITCH_HZ` (default 50) for
    /// four seconds and back. Ignored by default: it blanks the screen twice.
    /// Run with `--ignored --nocapture`; the screen is `KINEMA_SWITCH_SCREEN`,
    /// by default `\\.\DISPLAY2` — the second screen, since the first is the
    /// one somebody is usually using.
    #[test]
    #[ignore]
    fn switch_and_restore_a_real_screen() {
        let gdi = std::env::var("KINEMA_SWITCH_SCREEN").unwrap_or_else(|_| r"\\.\DISPLAY2".into());
        let hz: u32 = std::env::var("KINEMA_SWITCH_HZ").ok().and_then(|v| v.parse().ok()).unwrap_or(50);
        let before = win::screen_now(&gdi).unwrap();
        println!(
            "before: {}×{}@{} ({:?}), signal {:?}",
            before.width, before.height, before.hz, before.hdr, before.signal
        );
        // KINEMA_SWITCH_CCD=1: the way Windows' Settings switches, which
        // `set_mode` falls back to when the old call refuses a mode.
        if std::env::var("KINEMA_SWITCH_CCD").is_ok() {
            win::set_mode_letting_driver_fit(&gdi, 1920, 1080, hz).unwrap();
        } else {
            win::set_mode(&gdi, 1920, 1080, hz).unwrap();
        }
        std::thread::sleep(std::time::Duration::from_secs(4));
        let during = win::screen_now(&gdi).unwrap();
        println!(
            "during: {}×{}@{} = {:.3} Hz, signal {:?}",
            during.width, during.height, during.hz, during.rate, during.signal
        );
        win::reset_mode(&gdi).unwrap();
        std::thread::sleep(std::time::Duration::from_secs(3));
        // The forced full mode change `restore` uses for a stuck signal.
        win::force_mode(&gdi, before.width, before.height, before.hz).unwrap();
        std::thread::sleep(std::time::Duration::from_secs(3));
        let after = win::screen_now(&gdi).unwrap();
        println!("after:  {}×{}@{}, signal {:?}", after.width, after.height, after.hz, after.signal);
        assert_eq!(after.signal.map(|s| (s.0, s.1)), before.signal.map(|s| (s.0, s.1)));
        assert_eq!((during.width, during.height, during.hz), (1920, 1080, hz));
        assert_eq!((after.width, after.height, after.hz), (before.width, before.height, before.hz));
    }
}

#[cfg(test)]
mod film_window_tests {
    use super::film_maximised;

    #[test]
    fn the_film_covers_a_skrin_that_fills_the_screen_and_is_never_left_unmovable() {
        // GNOME and Plasma with Skrin's window filling the screen.
        assert!(film_maximised(true, Some(false)));
        assert!(film_maximised(true, Some(true)));
        assert!(film_maximised(true, None));
        // A smaller Skrin: only where the film's window gets no frame to move it by.
        assert!(film_maximised(false, Some(false)));
        assert!(!film_maximised(false, Some(true)));
        // Not said (X11): left as it was.
        assert!(!film_maximised(false, None));
    }
}
