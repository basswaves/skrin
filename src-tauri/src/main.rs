// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // The installer's uninstaller, before it deletes the program. Handled here,
    // ahead of everything: a running Skrin must not be handed this as a file.
    if std::env::args_os().nth(1).is_some_and(|a| a == "--uninstall-cleanup") {
        kinema_lib::uninstall_cleanup();
        return;
    }
    // The installer, after it has copied the program: offer it to Windows.
    if std::env::args_os().nth(1).is_some_and(|a| a == "--offer-player") {
        kinema_lib::offer_on_install();
        return;
    }
    kinema_lib::run()
}
