//! Dotenv loading for local development.
//!
//! Historically a Python wrapper (`dev.py`) read `.phoenix-ide.env` and
//! `.phoenix-ide.dev.env` and passed the result to the server as an inherited
//! environment, which made the wrapper the only supported way to start Phoenix
//! with working LLM configuration. Loading the files here instead makes
//! `cargo run -p phoenix_ide` a first-class entry point.
//!
//! Precedence, lowest to highest: `.phoenix-ide.env`, `.phoenix-ide.dev.env`,
//! the inherited process environment. A variable already present in the
//! process environment is never overwritten, so an explicit `FOO=bar phoenix`
//! still wins.

use std::path::{Path, PathBuf};

const BASE_FILE: &str = ".phoenix-ide.env";
const DEV_FILE: &str = ".phoenix-ide.dev.env";

/// Load the dotenv pair found by walking up from the current directory.
///
/// Returns the files that were applied, in application order, for logging.
#[must_use]
pub fn load() -> Vec<PathBuf> {
    let Ok(cwd) = std::env::current_dir() else {
        return Vec::new();
    };
    let Some(root) = find_root(&cwd) else {
        return Vec::new();
    };
    let mut loaded = Vec::new();
    for name in [BASE_FILE, DEV_FILE] {
        let path = root.join(name);
        let Ok(text) = std::fs::read_to_string(&path) else {
            continue;
        };
        apply(&text);
        loaded.push(path);
    }
    loaded
}

/// Nearest ancestor directory (including `start`) holding either dotenv file.
fn find_root(start: &Path) -> Option<PathBuf> {
    start
        .ancestors()
        .find(|dir| dir.join(BASE_FILE).is_file() || dir.join(DEV_FILE).is_file())
        .map(Path::to_path_buf)
}

/// Set every `KEY=VALUE` pair from `text` that is not already in the environment.
fn apply(text: &str) {
    for (key, value) in parse(text) {
        if std::env::var_os(&key).is_none() {
            // SAFETY: called once during startup, before any thread that reads
            // the environment concurrently has been spawned.
            unsafe { std::env::set_var(&key, &value) };
        }
    }
}

/// Parse `KEY=VALUE` lines, skipping blanks and `#` comments.
///
/// A literal `\n` in a value becomes a real newline: multi-line values such as
/// `LLM_CUSTOM_HEADERS` have no other single-line encoding.
fn parse(text: &str) -> Vec<(String, String)> {
    text.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .filter_map(|line| {
            let (key, value) = line.split_once('=')?;
            let key = key.trim();
            if key.is_empty() {
                return None;
            }
            Some((key.to_string(), value.trim().replace("\\n", "\n")))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::parse;

    #[test]
    fn parses_pairs_and_skips_noise() {
        let pairs = parse(
            "# comment\n\
             \n\
             LLM_API_KEY = secret \n\
             LLM_CUSTOM_HEADERS=a: 1\\nb: 2\n\
             PHOENIX_PASSWORD=\n\
             not-a-pair\n",
        );
        assert_eq!(
            pairs,
            vec![
                ("LLM_API_KEY".to_string(), "secret".to_string()),
                ("LLM_CUSTOM_HEADERS".to_string(), "a: 1\nb: 2".to_string()),
                ("PHOENIX_PASSWORD".to_string(), String::new()),
            ]
        );
    }
}
