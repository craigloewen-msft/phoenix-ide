//! Kingdom root: the dev folder the user designates, and the lands found in it.
//!
//! This is filesystem discovery of the user's own projects. It is deliberately
//! *not* part of `crate::discovery`, which discovers peer Phoenix services on
//! the network — the two share a word and nothing else.

use std::path::{Path, PathBuf};

/// `app_settings` key holding the designated dev folder.
pub(crate) const KINGDOM_ROOT_SETTING_KEY: &str = "kingdom_root";

/// A directory name Phoenix owns and must never mistake for a user land.
///
/// Allocated worktrees and seeded QA fixtures both live under here. They are
/// git repositories by construction, so without this exclusion every seeded
/// fixture and every in-flight task worktree would register as a land.
const PHOENIX_OWNED_DIR: &str = ".phoenix";

/// Immediate children of `root` that are git repository roots, sorted by path.
///
/// Immediate children only: a monorepo's inner directories are part of one
/// land, not several. A child qualifies when it holds a `.git` entry of any
/// kind — a directory for a normal clone, a file for a submodule or linked
/// worktree.
///
/// Dot-directories are skipped wholesale. That covers `.phoenix` (see
/// [`PHOENIX_OWNED_DIR`]) along with caches and tool state that a user would
/// never call a project.
pub(crate) fn scan_lands(root: &Path) -> std::io::Result<Vec<PathBuf>> {
    let mut found = Vec::new();
    for entry in std::fs::read_dir(root)? {
        let Ok(entry) = entry else { continue };
        let path = entry.path();
        if !entry.file_type().is_ok_and(|t| t.is_dir()) {
            continue;
        }
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.starts_with('.') {
            if name == PHOENIX_OWNED_DIR {
                tracing::debug!(
                    path = %path.display(),
                    "skipping Phoenix-owned directory during kingdom scan"
                );
            }
            continue;
        }
        if path.join(".git").exists() {
            found.push(path);
        }
    }
    found.sort();
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo(at: &Path) {
        std::fs::create_dir_all(at.join(".git")).unwrap();
    }

    #[test]
    fn scans_top_level_repos_only_and_skips_phoenix_owned_trees() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();

        repo(&root.join("api"));
        repo(&root.join("web"));

        // A nested repo belongs to its parent land, not to the kingdom.
        repo(&root.join("api/vendor/inner"));
        // A plain directory is not a land.
        std::fs::create_dir_all(root.join("notes")).unwrap();
        // Phoenix-owned worktrees and seed fixtures are real git repos but not
        // the user's projects.
        repo(&root.join(".phoenix/worktrees/task-1"));
        repo(&root.join(".cache/somerepo"));

        let lands = scan_lands(root).unwrap();

        assert_eq!(lands, vec![root.join("api"), root.join("web")]);
    }

    #[test]
    fn treats_a_git_file_as_a_repo_root() {
        // Submodules and linked worktrees have a `.git` *file*, not a directory.
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        std::fs::create_dir_all(root.join("linked")).unwrap();
        std::fs::write(root.join("linked/.git"), "gitdir: /elsewhere\n").unwrap();

        assert_eq!(scan_lands(root).unwrap(), vec![root.join("linked")]);
    }
}
