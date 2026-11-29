//! crownguard desktop: the web app in a locked-down Tauri webview, with SQLite instead of localStorage and native
//! file dialogs instead of downloads. See docs/desktop/security.md for the threat model.

mod commands;
pub mod db;

use commands::{Db, LaunchFile, PendingUpdate};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

/// Event sent to the webview when the operating system asks the running app to open a file.
pub const OPEN_FILE_EVENT: &str = "open-file";

/// True when the build carries an updater public key. Without one the update check stays unavailable.
pub fn updater_key_configured(app: &AppHandle) -> bool {
    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|u| u.get("pubkey"))
        .and_then(|k| k.as_str())
        .is_some_and(|k| !k.trim().is_empty())
}

/// Held for the life of the process: the lock that makes this copy the database's only user.
struct InstanceLock(#[allow(dead_code)] std::fs::File);

/// Take the per-user instance lock, or None when another copy of the app holds it. The operating system drops the
/// lock when the process exits, however it exits.
fn acquire_instance_lock(dir: &Path) -> Option<std::fs::File> {
    let file = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(dir.join("crownguard.lock"))
        .ok()?;
    file.try_lock().ok()?;
    Some(file)
}

fn has_json_extension(path: &Path) -> bool {
    path.file_name()
        .is_some_and(|n| n.to_string_lossy().to_ascii_lowercase().ends_with(".json"))
}

/// A file handed to us by the operating system, if it looks like an assessment we can open.
fn assessment_file(candidate: &Path) -> Option<PathBuf> {
    if !has_json_extension(candidate) {
        return None;
    }
    let path = candidate.canonicalize().ok()?;
    // Re-check after symlink resolution so a symlink named `x.json` cannot point at a non-JSON file.
    if !has_json_extension(&path) {
        return None;
    }
    let meta = std::fs::metadata(&path).ok()?;
    (meta.is_file() && meta.len() <= commands::MAX_VALUE_BYTES as u64).then_some(path)
}

/// Queue a file the operating system asked us to open and nudge the webview. The webview takes the path with
/// `launch_file_take`, which grants `fs_scope` access only for the file that is actually handed over.
fn offer_file(app: &AppHandle, path: PathBuf) {
    if let Ok(mut slot) = app.state::<LaunchFile>().0.lock() {
        *slot = Some(path);
    }
    let _ = app.emit(OPEN_FILE_EVENT, ());
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(PendingUpdate::default())
        .manage(LaunchFile::default())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            // One copy of the app per user owns the database. A second copy (on Windows and Linux, double-clicking
            // a file while crownguard is open starts one) gets no database, and its window says so, instead of both
            // writing autosave over each other.
            let Some(lock) = acquire_instance_lock(&dir) else {
                app.manage(Db(Mutex::new(None)));
                return Ok(());
            };
            app.manage(InstanceLock(lock));
            let conn = db::open(&dir.join("crownguard.db"))?;
            app.manage(Db(Mutex::new(Some(conn))));

            // Windows and Linux pass a double-clicked file as an argument. macOS sends RunEvent::Opened below.
            if let Some(path) = std::env::args_os()
                .skip(1)
                .find_map(|a| assessment_file(Path::new(&a)))
            {
                offer_file(app.handle(), path);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::autosave_load,
            commands::autosave_set,
            commands::autosave_remove,
            commands::recent_list,
            commands::recent_record,
            commands::recent_forget,
            commands::launch_file_take,
            commands::settings_get,
            commands::settings_set_update_check,
            commands::update_check,
            commands::update_install,
        ])
        .build(tauri::generate_context!())
        .expect("error while building crownguard");

    app.run(|_app, _event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = _event {
            for url in urls {
                if let Some(path) = url.to_file_path().ok().and_then(|p| assessment_file(&p)) {
                    offer_file(_app, path);
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_one_copy_holds_the_instance_lock() {
        let dir = tempfile::tempdir().unwrap();
        let first = acquire_instance_lock(dir.path()).expect("first copy gets the lock");
        assert!(acquire_instance_lock(dir.path()).is_none());
        drop(first);
        assert!(acquire_instance_lock(dir.path()).is_some());
    }

    #[test]
    fn only_json_files_are_offered() {
        let dir = tempfile::tempdir().unwrap();
        let good = dir.path().join("org.crownguard.json");
        std::fs::write(&good, "{}").unwrap();
        let other = dir.path().join("notes.txt");
        std::fs::write(&other, "x").unwrap();
        assert!(assessment_file(&good).is_some());
        assert!(assessment_file(&other).is_none());
        assert!(assessment_file(dir.path()).is_none());
        assert!(assessment_file(&dir.path().join("missing.json")).is_none());
    }

    #[cfg(unix)]
    #[test]
    fn json_symlink_to_non_json_target_is_rejected() {
        use std::os::unix::fs::symlink;

        let dir = tempfile::tempdir().unwrap();
        let secret = dir.path().join("secret.txt");
        std::fs::write(&secret, "private").unwrap();
        let bad_link = dir.path().join("disguised.json");
        symlink(&secret, &bad_link).unwrap();
        assert!(assessment_file(&bad_link).is_none());

        let good = dir.path().join("real.crownguard.json");
        std::fs::write(&good, "{}").unwrap();
        let good_link = dir.path().join("alias.json");
        symlink(&good, &good_link).unwrap();
        assert_eq!(assessment_file(&good_link), Some(good.canonicalize().unwrap()));
    }
}
