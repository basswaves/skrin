mod analyse;
mod applog;
mod fetched_online;
mod aspect;
mod collections;
#[cfg(test)]
mod contract_tests;
#[cfg(test)]
mod damage;
mod audio_reserve;
mod capabilities;
mod artwork;
mod backup;
mod db;
mod app_menu;
mod default_player;
pub use default_player::uninstall_cleanup;
pub use default_player::offer_on_install;
mod detect;
mod disc;
mod discord;
mod stereo_shader;
mod file_state;
mod display;
mod engine;
mod equipment;
mod ffmpeg;
mod files;
mod history;
mod imdb;
mod imdb_titles;
mod introdb;
mod introdb_app;
mod jobs;
mod kept_places;
mod library;
mod limited;
mod lifecycle;
mod missing_file;
mod local_title;
mod metadata;
mod mini_player;
mod import_watched;
mod copying;
mod crop;
mod moving;
mod my_list;
mod versions;
#[cfg(target_os = "linux")]
mod desktop;
#[cfg(target_os = "linux")]
mod kscreen;
#[cfg(target_os = "linux")]
mod mutter;
#[cfg(target_os = "linux")]
mod wlroots;
mod local_art;
mod netshare;
mod nfo;
mod overlay;
mod home_top;
mod page_life;
mod people;
mod placing;
mod following;
mod posters;
mod thumbs;
mod pointer;
mod omdb;
mod opened;
mod opensubtitles;
mod places;
mod playlists;
mod pin;
mod profiles;
mod playback;
mod power;
mod dynamic_hdr;
mod dts_audio;
mod dv_live;
mod probe;
mod probe_android;
mod object_audio;
mod mkv_audio;
mod sound_objects;
mod audio_source;
mod mp4_audio;
mod ts_audio;
mod procstats;
mod sysload;
mod vblank;
mod scanner;
mod preview_job;
mod seek_preview;
mod sub_timing;
mod selftest;
mod startup;
mod startup_dialog;
mod net;
mod reach;
mod report;
mod secrets;
mod settings;
mod share_logins;
mod simkl;
mod skip;
mod skiptro;
mod sound_server;
mod srvsvc;
mod stream;
mod subtitle_by_hand;
mod subtitle_files;
mod subtitle_names;
mod tracking;
mod trakt;
mod trakt_resume;
mod extras;
mod region;
mod trailer;
mod trailer_relay;
mod updates;
mod util;
mod videos;
mod webkit_drawing;
mod worth_a_look;

use library::{Db, ScanDb};
use std::sync::Mutex;
use tauri::Manager;

/// A session's last line when Skrin closed as it should. A log without it is
/// one that crashed or was stopped (report.rs says which).
pub(crate) const CLOSED: &str = "--- Skrin closed ---";

/// Where the library, its backups, the artwork cache and the logs live.
///
/// App data, always — except under a self-test, which works on a copy in the
/// plan's own folder so it can never write to the real library. Every caller
/// goes through here; asking Tauri directly would quietly bypass that.
pub fn data_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    match selftest::plan_path() {
        Some(plan) => Ok(selftest::data_dir_for(&plan)),
        None => app.path().app_data_dir().map_err(|e| e.to_string()),
    }
}

/// Open the library, or say what went wrong in a sentence a user can act on.
///
/// Split out of `setup` so every failure has somewhere to be *reported* rather
/// than propagated. The three things that can go wrong here — no app data
/// directory, a directory that cannot be written to, a database that is corrupt
/// or from a newer build — are all conditions a person can do something about,
/// and none of them used to produce a single visible character.
fn open_library(app: &tauri::AppHandle) -> Result<(), String> {
    // The library database lives in app data, never next to the media —
    // network shares stay read-only as far as this app is concerned.
    let dir = data_dir(app)
        .map_err(|e| format!("Skrin could not work out where to keep its library.\n\n{e}"))?;

    if selftest::plan_path().is_some() {
        let real = app
            .path()
            .app_data_dir()
            .map_err(|e| e.to_string())?
            .join("library.db");
        selftest::seed(&real, &dir)
            .map_err(|e| format!("Self-test could not copy the library.\n\n{e}"))?;
        // The asset scope in tauri.conf.json names the real app data folder,
        // so a self-test's own artwork cache was refused and every poster fell
        // back to the network. Allowing the copy's folder lets a run show the
        // library the way the real app does.
        let _ = app
            .asset_protocol_scope()
            .allow_directory(dir.join("artwork"), false);
    }

    std::fs::create_dir_all(&dir).map_err(|e| {
        format!(
            "Skrin could not create its data folder.\n\n{}\n\n{e}",
            dir.display()
        )
    })?;

    // Before the database, so a failure opening it is itself logged.
    if let Err(e) = applog::init(&dir.join(applog::DIR)) {
        // Not fatal: the app works without a log, it is just harder to help.
        eprintln!("could not start the log in {}: {e}", dir.display());
    }
    log!("--- Skrin {} started ---", env!("CARGO_PKG_VERSION"));
    startup::log_is_open(app.path().app_data_dir().ok().as_deref());
    log!("capabilities: {:?}", capabilities::current());
    webkit_drawing::say_choice();
    if let Err(e) = util::keep_private(&dir) {
        log!("could not make {} private to this account: {e}", dir.display());
    }

    // Before anything opens the library: a restore asked for in Settings is
    // carried out here, as Skrin starts again. Its outcome is said in a dialog,
    // since the webview does not exist yet and a restore nobody hears about is
    // one nobody can tell from one that did nothing.
    if selftest::plan_path().is_none() {
        match backup::apply_pending_restore(&dir) {
            Ok(Some(done)) => {
                log!("backup: restored the copy made at {}", done.made_at);
                startup_dialog::tell(
                    app,
                    "Skrin",
                    &format!(
                        "Your library was put back from the safety copy you chose.\n\n{}",
                        backup::SIGN_IN_AGAIN
                    ),
                    startup_dialog::Kind::Info,
                );
            }
            Ok(None) => {}
            Err(reason) => {
                log!("backup: restore failed: {reason}");
                // The library's latest changes are in a log that could not be
                // put back yet. Opening it now shows it without them, and the
                // next start would take that for the way it is. Stop here, say
                // so, and try again at the next start.
                if backup::rollback_unfinished(&dir) {
                    return Err(reason);
                }
                startup_dialog::tell(
                    app,
                    "The safety copy could not be put back",
                    &reason,
                    startup_dialog::Kind::Warning,
                );
            }
        }
    }

    let path = dir.join("library.db");

    startup::step("opening the library");
    let primary = match db::open(&path) {
        Ok(conn) => conn,
        Err(e) => open_from_a_safety_copy(app, &dir, &path, e)?,
    };
    // The library's own files now exist (-wal, -shm): the same again, for them.
    if let Err(e) = util::keep_private(&dir) {
        log!("could not make the library files private to this account: {e}");
    }
    // A library brought from another system (a restored safety copy).
    match artwork::use_this_systems_separator(&primary) {
        Ok(0) => {}
        Ok(n) => log!("artwork: {n} cached paths rewritten for this system"),
        Err(e) => log!("artwork: could not check cached paths: {e}"),
    }
    match local_art::use_this_systems_separator(&primary) {
        Ok(0) => {}
        Ok(n) => log!("local pictures: {n} paths rewritten for this system"),
        Err(e) => log!("local pictures: could not check paths: {e}"),
    }
    // Not under a self-test, whose library is a throwaway copy.
    if selftest::plan_path().is_none() {
        startup::weekly_copy_soon(dir.clone());
    }
    // Opened second, and only after the first has migrated: the scanner's
    // connection must never be the one that defines the schema. See `ScanDb`
    // for why it exists at all.
    let scanner = db::open_secondary(&path).map_err(|e| {
        format!(
            "Skrin opened its library but could not open a second connection \
             for scanning.\n\n{}\n\n{e}",
            path.display()
        )
    })?;

    // Before anything can ask the internet for something.
    net::reload(&primary);
    profiles::load(&primary);
    kept_places::take_all_or_say(&primary);
    app.manage(Db(Mutex::new(primary)));
    app.manage(ScanDb(Mutex::new(scanner)));
    app.manage(jobs::Jobs::default());
    app.manage(equipment::EquipmentState::default());
    app.manage(audio_reserve::Reserved::default());
    app.manage(simkl::SimklState::default());
    app.manage(trakt::TraktState::default());
    startup::step("the library is open; waiting for the page");
    Ok(())
}

/// The library will not open. Say why and, where a safety copy could help, offer
/// to put the newest good one back: Settings, which does this otherwise, cannot be
/// reached now. Returns the library opened from the copy, or what to tell the
/// person if that is not to be.
fn open_from_a_safety_copy(
    app: &tauri::AppHandle,
    dir: &std::path::Path,
    path: &std::path::Path,
    failure: db::DbError,
) -> Result<rusqlite::Connection, String> {
    log!("library: could not open it: {failure}");
    let copy = backup::copy_to_offer(dir, &failure);
    let said = backup::failed_open_message(path, &failure, copy.as_ref(), &dir.join(db::BACKUP_DIR));
    let Some(copy) = copy else { return Err(said) };

    let put_back = startup_dialog::ask(
        app,
        "Skrin could not open its library",
        &said,
        startup_dialog::Kind::Warning,
        "Put it back",
        Some("Close Skrin"),
    );
    if !put_back {
        log!("library: the safety copy was declined; closing");
        log!("{CLOSED}");
        std::process::exit(0);
    }
    backup::put_back(dir, &copy.name)?;
    log!("library: put back {}", copy.name);
    let conn = db::open(path).map_err(|e| {
        format!(
            "Skrin put back the safety copy from {}, and could not open that either. The \
             library as it was is kept among the safety copies.\n\n{}\n\n{e}",
            backup::date_of(&copy),
            path.display()
        )
    })?;
    startup_dialog::tell(
        app,
        "Skrin",
        &format!(
            "Your library was put back from the safety copy from {}.\n\n{}",
            backup::date_of(&copy),
            backup::SIGN_IN_AGAIN
        ),
        startup_dialog::Kind::Info,
    );
    Ok(conn)
}

/// How long the page gets to show the window itself before the backend does.
#[cfg(desktop)]
const REVEAL_FALLBACK: std::time::Duration = std::time::Duration::from_secs(4);

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // First, so a panic anywhere after this, on any thread, is written down.
    applog::install_panic_hook();
    opened::mark_start();
    startup::step("Skrin's own code runs");
    applog::forward_library_logs();
    // With the graphics card, unless this computer showed the player's photos
    // of the page stop that way (webkit_drawing.rs). Before any window exists.
    #[cfg(target_os = "linux")]
    webkit_drawing::choose();
    #[cfg(target_os = "linux")]
    pointer::keep_our_signals();

    #[cfg_attr(mobile, allow(unused_mut))]
    let mut builder = tauri::Builder::default();
    // One Skrin at a time. Two would each switch the display and take the
    // sound device, and the second player would either fail or fight the
    // first for the screen. Starting it again brings the running one forward.
    //
    // Not in a development build, or it would refuse to start beside the
    // release build in use, and not under a self-test, which works on its own
    // copy of the library and must be able to run while Skrin is open. Both
    // are decided here rather than in the plugin because it registers itself
    // for the whole process. It has to come before the other plugins.
    //
    // A desktop matter: Android keeps one Skrin by itself (the activity's
    // `singleTask`), and the plugin has no mobile side.
    #[cfg(desktop)]
    if !cfg!(debug_assertions) && selftest::plan_path().is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            log!("a second Skrin was started; bringing this one forward");
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            // Started for a video (opened.rs): this one plays it instead.
            // Looked at off the window's thread: this runs on it, and the
            // second Skrin waits until it returns (A5-02); a file on a share
            // that has gone silent would hold both (A5-01).
            let app = app.clone();
            let args: Vec<std::ffi::OsString> = args.into_iter().map(Into::into).collect();
            std::thread::spawn(move || {
                if let Some(path) = opened::from_args(args, std::path::Path::new(&cwd)) {
                    log!("opened: {} passed on by a second Skrin", path.display());
                    use tauri::Emitter;
                    let _ = app.emit(
                        opened::EVENT,
                        opened::Opened {
                            path: path.to_string_lossy().into_owned(),
                            launched: false,
                            started_ms: opened::started_ms(),
                        },
                    );
                }
            });
        }));
    }

    probe_android::register(seek_preview::register(updates::register(share_logins::register(places::register(engine::register(builder))))))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .register_asynchronous_uri_scheme_protocol(thumbs::SCHEME, |context, request, responder| {
            thumbs::serve(context.app_handle().clone(), request, responder)
        })
        .setup(|app| {
            startup::step("the web engine answered; finding the library");
            if let Err(message) = open_library(app.handle()) {
                // Release builds set `windows_subsystem = "windows"`, so there
                // is no console: returning this error would abort the process
                // with no window, no message and nothing in either log — an app
                // that "just doesn't start". A dialog is the only surface left
                // this early, since the webview does not exist yet.
                // The library is not open, so none of its state is managed. The
                // dialog turns the same loop that runs the page, and a page
                // asking for it would panic every command (A5-02): hold it
                // on a blank page until we exit.
                startup_dialog::hold_page(app.handle());
                startup_dialog::tell(
                    app.handle(),
                    "Skrin could not start",
                    &message,
                    startup_dialog::Kind::Error,
                );
                // Not a returned error: that path ends in `.expect` below, and
                // panicking after we have already explained ourselves would
                // only add an invisible second failure.
                std::process::exit(1);
            }
            // A video Skrin was started for (opened.rs), for the page to
            // take. Read before the page asks, which is after this returns.
            let cwd = std::env::current_dir().unwrap_or_default();
            let at_launch = opened::from_args(std::env::args_os(), &cwd);
            if let Some(path) = &at_launch {
                log!("opened: started for {}", path.display());
            }
            app.manage(opened::AtLaunch(Mutex::new(at_launch)));
            // A dialog before this point spoils the page's start. On Linux it ran
            // before the library was open, said "state not managed" and showed
            // Welcome over a library that was there; on Android it stayed black.
            // Both seen 2026-11-08 after "Put it back". Start it again now. Not
            // on Windows, where the page waits for the dialog and starts well.
            #[cfg(not(target_os = "windows"))]
            if startup_dialog::any_shown() {
                let app = app.handle().clone();
                std::thread::spawn(move || {
                    // Android makes its window after `setup`; wait for it.
                    for _ in 0..50 {
                        if let Some(window) = app.get_webview_window("main") {
                            log!("window: a start-up dialog was shown; starting the page again");
                            if let Err(e) = window.reload() {
                                log!("window: could not start the page again: {e}");
                            }
                            return;
                        }
                        std::thread::sleep(std::time::Duration::from_millis(200));
                    }
                    log!("window: no window to start again after a start-up dialog");
                });
            }
            // An offer to Windows naming a folder Skrin has moved from.
            default_player::refresh();
            // Seek preview pictures of files that left the library while Skrin was closed.
            seek_preview::sweep_soon(app.handle());
            // The whole-library preview job, if the owner switched it on.
            preview_job::kick(app.handle());

            // Network sign-ins kept from before, unlocked for the shares
            // Skrin opens itself.
            share_logins::load(app.handle());

            // What this machine is connected to: checked, saved beside what
            // was seen before, and written to app.log, so a log from any
            // machine answers "what screen, what receiver" by itself.
            equipment::check_at_startup(app.handle().clone());
            // A screen a crashed session switched and never put back.
            display::restore_after_crash(app.handle());
            // A full-screen window follows its screen's mode changes.
            display::watch_screen_changes(app.handle());
            // Anything finished while SIMKL could not be reached goes now.
            tracking::send_soon(app.handle());

            // The page's own process ending must not look like a frozen window.
            #[cfg(desktop)]
            page_life::watch(app.handle());

            // The window starts hidden and the page shows it once it has
            // something to paint (App.tsx). If that never happens — a script
            // error before the first render — an app that never appears is a
            // far worse failure than a white flash, so show it anyway.
            // On Android the window is always shown and cannot say whether it
            // is, so there is nothing to wait for.
            #[cfg(desktop)]
            if let Some(window) = app.get_webview_window("main") {
                std::thread::spawn(move || {
                    std::thread::sleep(REVEAL_FALLBACK);
                    if !window.is_visible().unwrap_or(true) {
                        log!("window: the page never showed it; showing it anyway");
                        let _ = window.show();
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            updates::latest_release,
            updates::install_update,
            updates::restart_after_update,
            engine::mpv_started,
            engine::mpv_give_back,
            engine::mpv_get_many,
            page_life::page_recovery,
            startup::start_step,
            home_top::home_top,
            capabilities::capabilities,
            places::list_folders,
            places::folder_places,
            netshare::list_shares,
            netshare::check_server,
            share_logins::save_share_login,
            share_logins::forget_share_login,
            share_logins::share_logins,
            stream::stream_address,
            procstats::process_stats,
            procstats::read_rate,
            sysload::system_load,
            sysload::system_load_stop,
            vblank::vblank_sample,
            subtitle_files::subtitle_files,
            subtitle_files::subtitle_span,
            subtitle_by_hand::subtitles_by_hand,
            subtitle_by_hand::subtitle_file_at,
            subtitle_by_hand::remember_subtitle,
            subtitle_by_hand::pick_subtitle,
            subtitle_by_hand::pass_over_subtitles,
            overlay::overlay_frame,
            webkit_drawing::webkit_drawing,
            webkit_drawing::page_screen_hz,
            overlay::overlay_reset,
            pointer::pointer_script,
            pointer::mpv_reads_pads,
            pointer::pointer_event,
            library::add_library_root,
            library::library_roots_inside,
            library::merge_library_roots,
            library::check_library_root_move,
            library::move_library_root,
            library::remove_library_root,
            library::set_library_root_kind,
            library::list_library_roots,
            library::scan_library,
            library::refresh_query_statistics,
            library::list_unparsed,
            library::folder_names,
            library::list_media_files,
            library::save_parse_results,
            library::reset_parse,
            library::library_stats,
            settings::get_setting,
            settings::set_setting,
            settings::append_log,
            settings::log_paths,
            settings::open_log_folder,
            reach::check_reach,
            net::proxy_current,
            net::offline_current,
            net::proxy_normalise,
            net::check_proxy,
            net::fetch_remote_image,
            report::make_report,
            report::show_report,
            report::serve::report_serve_start,
            report::serve::report_serve_status,
            report::serve::report_serve_stop,
            tracking::link_qr,
            settings::open_backup_folder,
            discord::discord_presence,
            discord::discord_clear,
            stereo_shader::stereo_shader,
            simkl::simkl_status,
            simkl::simkl_start_connect,
            simkl::simkl_poll_connect,
            simkl::simkl_cancel_connect,
            simkl::simkl_disconnect,
            trakt::trakt_status,
            trakt::trakt_start_connect,
            trakt::trakt_poll_connect,
            trakt::trakt_cancel_connect,
            trakt::trakt_disconnect,
            trakt_resume::trakt_resume_sync,
            opensubtitles::opensubtitles_status,
            opensubtitles::opensubtitles_sign_in,
            opensubtitles::opensubtitles_sign_out,
            opensubtitles::find_subtitles,
            opensubtitles::fetch_subtitle,
            opensubtitles::forced_subtitle,
            opensubtitles::subtitles_here,
            opensubtitles::season_subtitle,
            backup::list_backups,
            backup::restore_backup,
            selftest::selftest_plan,
            selftest::selftest_finish,
            metadata::save_title,
            metadata::save_episodes,
            lifecycle::record_match,
            placing::title_files,
            placing::place_files,
            placing::unplace_files,
            placing::placed_beside,
            placing::place_as_beside,
            lifecycle::record_refusal,
            lifecycle::record_provider_failure,
            lifecycle::ignore_files,
            lifecycle::return_to_review,
            lifecycle::unlink_files,
            local_title::add_without_match,
            local_title::rename_local_title,
            local_title::find_match_for_local,
            metadata::list_titles,
            metadata::get_title_detail,
            people::get_person,
            people::save_person,
            posters::poster_options,
            posters::choose_poster,
            metadata::list_unmatched,
            metadata::list_needs_review,
            metadata::count_needs_review,
            worth_a_look::worth_a_look_next,
            worth_a_look::worth_a_look_save,
            worth_a_look::worth_a_look_list,
            worth_a_look::worth_a_look_keep,
            worth_a_look::worth_a_look_reread,
            metadata::reset_matches,
            metadata::list_titles_needing_detail,
            metadata::list_stale_titles,
            metadata::list_titles_in_other_language,
            metadata::list_fallback_titles,
            metadata::mark_upgrade_checked,
            metadata::adopt_provider,
            artwork::cache_artwork,
            artwork::artwork_stats,
            artwork::clear_artwork_cache,
            local_art::find_local_pictures,
            local_art::choose_local_picture,
            playback::save_progress,
            playback::get_progress,
            playback::short_recording,
            playback::get_loose_progress,
            playback::save_loose_progress,
            opened::opened_at_launch,
            opened::dropped_files,
            opened::folder_neighbours,
            opened::library_file,
            default_player::player_offer,
            default_player::offer_as_player,
            default_player::open_default_apps,
            default_player::make_default_player,
            default_player::remove_as_player,
            playback::set_watched,
            playback::continue_watching,
            playback::dismiss_continue,
            playback::next_episode,
            playback::previous_episode,
            playback::first_unwatched_episode,
            playback::get_title_prefs,
            metadata::get_original_language,
            playback::set_title_prefs,
            playlists::list_playlists,
            playlists::playlist_entries,
            playlists::create_playlist,
            playlists::rename_playlist,
            playlists::delete_playlist,
            playlists::add_to_playlist,
            playlists::remove_playlist_item,
            playlists::move_playlist_item,
            playlists::set_playlist_current,
            playlists::playlist_step,
            playlists::set_playlist_mode,
            import_watched::kodi_database,
            import_watched::import_watched_file,
            import_watched::import_watched_server,
            copying::copy_find,
            copying::copy_send,
            copying::copy_receive_start,
            copying::copy_receive_status,
            copying::copy_receive_stop,
            copying::copy_receive_apply,
            moving::export_move,
            moving::import_move,
            moving::moved_matches_ready,
            moving::moved_match_done,
            my_list::my_list,
            my_list::set_in_my_list,
            profiles::list_profiles,
            profiles::current_profile,
            profiles::profile_known,
            profiles::set_current_profile,
            profiles::add_profile,
            profiles::rename_profile,
            profiles::delete_profile,
            profiles::update_profile,
            profiles::profile_roots,
            profiles::set_profile_roots,
            profiles::set_child_rules,
            profiles::watch_time_left,
            profiles::watch_time_add,
            profiles::watch_time_extend,
            pin::pin_status,
            pin::make_pin,
            pin::check_pin,
            versions::title_versions,
            versions::version_choice,
            versions::choose_version,
            versions::duplicate_titles,
            playlists::export_playlist,
            playlists::import_playlist,
            videos::list_videos,
            videos::list_all_videos,
            videos::folder_pictures,
            missing_file::locate_file,
            missing_file::relink_file,
            missing_file::remove_missing_file,
            missing_file::remove_emptied_folder,
            videos::video_frame,
            seek_preview::seek_preview,
            seek_preview::seek_preview_fill,
            seek_preview::seek_preview_close,
            seek_preview::seek_preview_usage,
            seek_preview::delete_seek_previews,
            preview_job::preview_job_status,
            preview_job::preview_job_set,
            sub_timing::sub_timing_check,
            videos::get_video_prefs,
            videos::set_video_prefs,
            videos::dismiss_continue_video,
            skip::get_skip_markers,
            skip::is_episode,
            detect::detect_intros,
            detect::auto_detect,
            detect::analysis_backlog,
            ffmpeg::ffmpeg_status,
            ffmpeg::ffmpeg_lacks,
            skiptro::skiptro_found,
            probe::probe_library,
            sound_objects::sound_objects,
            sound_objects::sound_objects_close,
            dv_live::dv_frames,
            dv_live::dv_frames_close,
            disc::disc_source,
            disc::disc_failure,
            file_state::file_state,
            imdb::refresh_imdb_ratings,
            imdb_titles::refresh_imdb_titles,
            imdb_titles::imdb_titles_status,
            imdb_titles::imdb_titles_search,
            imdb_titles::imdb_titles_get,
            imdb_titles::imdb_file_minutes,
            imdb_titles::imdb_titles_remove,
            fetched_online::remove_fetched_online,
            omdb::list_titles_needing_scores,
            omdb::save_omdb_scores,
            probe::file_facts,
            probe::season_facts,
            collections::title_traits,
            aspect::measure_pictures,
            equipment::get_equipment,
            sound_server::sound_server_output,
            equipment::check_equipment,
            equipment::window_display,
            audio_reserve::reserve_audio_device,
            audio_reserve::release_audio_device,
            display::screen_now,
            display::switch_screen,
            mini_player::mini_player_enter,
            mini_player::mini_player_leave,
            display::restore_screen,
            display::player_window,
            trailer::find_local_trailer,
            trailer_relay::trailer_page_address,
            extras::list_extras,
            extras::read_theme,
            region::system_region,
            nfo::read_nfo,
            nfo::read_show_nfo,
            nfo::write_nfo,
            nfo::nfo_targets,
            jobs::stop_detection,
            jobs::set_playing,
            jobs::set_behind,
            power::power_action,
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, event| {
            // Quitting never waits long on a drive that has gone silent (A5-01).
            if let tauri::RunEvent::ExitRequested { .. } = event {
                engine::arm_exit_limit(app);
            }
            // The close button: the mpv plugin holds the window open while it
            // shuts mpv down, and that waits on a dead drive for good, so
            // ExitRequested never comes (Linux test PC, sshfs stopped). Start
            // the limit at the close itself.
            if let tauri::RunEvent::WindowEvent {
                label,
                event: tauri::WindowEvent::CloseRequested { .. },
                ..
            } = &event
            {
                if label == "main" {
                    engine::arm_exit_limit(app);
                }
            }
            if let tauri::RunEvent::Exit = event {
                engine::arm_exit_limit(app);
                // The player before the process ends (engine.rs says why).
                engine::shut_down(app);
                // Windows does not end a child with its parent: without this a
                // Skiptro started by the scan goes on scanning after the window
                // has closed, where nobody can see it or stop it.
                app.state::<jobs::Jobs>().stop_detection();
                // The screen goes back to the desktop's own mode however the
                // app is closed; a crash is caught at the next launch instead.
                if let Err(e) = display::restore(app) {
                    log!("display: could not restore on exit: {e}");
                }
                // Last, with the player gone and the screen given back. Under a
                // self-test too: `data_dir` is then the throwaway copy's.
                #[cfg(desktop)]
                if let Ok(dir) = data_dir(app) {
                    startup::copy_at_close(&dir, || {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.hide();
                        }
                    });
                }
                log!("{CLOSED}");
            }
        });
}
