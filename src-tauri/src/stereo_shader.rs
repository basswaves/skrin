//! The 3D layout shader (notes/3D.md, phase 2): mpv's `glsl-shaders` takes a
//! file, so the text `src/player/stereoOutput.ts` generates is written to the
//! app's data folder, named by its content, and the path handed back.
//! Written once per layout; a file already there is left as it is.

use std::path::{Path, PathBuf};

/// FNV-1a: a stable name for the same text on every run and platform.
fn name_for(text: &str) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in text.as_bytes() {
        h ^= u64::from(*b);
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    format!("stereo-{h:016x}.glsl")
}

fn write_in(dir: &Path, text: &str) -> Result<PathBuf, String> {
    let dir = dir.join("shaders");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(name_for(text));
    let same = std::fs::read_to_string(&path).map(|t| t == text).unwrap_or(false);
    if !same {
        std::fs::write(&path, text).map_err(|e| e.to_string())?;
    }
    Ok(path)
}

/// Write the shader and say where it is.
#[tauri::command]
pub fn stereo_shader(app: tauri::AppHandle, text: String) -> Result<String, String> {
    if text.len() > 64 * 1024 || !text.starts_with("//!HOOK") {
        return Err("not a layout shader".into());
    }
    let dir = crate::data_dir(&app)?;
    Ok(write_in(&dir, &text)?.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn same_text_same_file_written_once() {
        let dir = std::env::temp_dir().join(format!("skrin-stereo-{}", std::process::id()));
        let a = write_in(&dir, "//!HOOK MAIN\nA").unwrap();
        let b = write_in(&dir, "//!HOOK MAIN\nA").unwrap();
        let c = write_in(&dir, "//!HOOK MAIN\nB").unwrap();
        assert_eq!(a, b);
        assert_ne!(a, c);
        assert_eq!(std::fs::read_to_string(&a).unwrap(), "//!HOOK MAIN\nA");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
