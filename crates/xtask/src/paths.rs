//! Repo layout and per-worktree dev paths.

use std::path::{Path, PathBuf};

/// Kingdom's default dev ports. `up` walks upward from these to the first free
/// pair, so several worktrees can run at once without coordinating.
pub const DEFAULT_PHOENIX_PORT: u16 = 8042;
pub const DEFAULT_VITE_PORT: u16 = 8043;

pub struct Paths {
    pub root: PathBuf,
}

impl Paths {
    /// Locate the workspace root by walking up from the current directory.
    pub fn discover() -> Result<Self, String> {
        let cwd = std::env::current_dir().map_err(|e| format!("cannot read cwd: {e}"))?;
        let root = cwd
            .ancestors()
            .find(|dir| is_workspace_root(dir))
            .ok_or_else(|| "not inside the phoenix-ide workspace".to_string())?;
        Ok(Self {
            root: root.to_path_buf(),
        })
    }

    pub fn ui_dir(&self) -> PathBuf {
        self.root.join("ui")
    }

    pub fn binary(&self) -> PathBuf {
        self.root.join("target").join("release").join("phoenix_ide")
    }

    pub fn phoenix_log(&self) -> PathBuf {
        self.root.join("phoenix.log")
    }

    pub fn vite_log(&self) -> PathBuf {
        self.root.join("vite.log")
    }

    pub fn phoenix_pid(&self) -> PathBuf {
        self.root.join(".phoenix.pid")
    }

    pub fn vite_pid(&self) -> PathBuf {
        self.root.join(".vite.pid")
    }

    pub fn phoenix_port(&self) -> PathBuf {
        self.root.join(".phoenix.port")
    }

    pub fn vite_port(&self) -> PathBuf {
        self.root.join(".vite.port")
    }

    /// Per-worktree dev database, so parallel worktrees never share state.
    pub fn db(&self) -> PathBuf {
        let home = std::env::var_os("HOME").map_or_else(std::env::temp_dir, PathBuf::from);
        home.join(".phoenix-ide")
            .join(format!("phoenix-{}.db", worktree_tag(&self.root)))
    }
}

fn is_workspace_root(dir: &Path) -> bool {
    let manifest = dir.join("Cargo.toml");
    std::fs::read_to_string(manifest).is_ok_and(|text| text.contains("[workspace]"))
}

/// Short stable tag for a worktree path (FNV-1a, hex).
fn worktree_tag(path: &Path) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in path.as_os_str().as_encoded_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x100_0000_01b3);
    }
    format!("{:08x}", hash & 0xffff_ffff)
}

#[cfg(test)]
mod tests {
    use super::worktree_tag;
    use std::path::Path;

    #[test]
    fn worktree_tag_is_stable_and_path_specific() {
        let a = worktree_tag(Path::new("/home/dev/phoenix-ide"));
        assert_eq!(a, worktree_tag(Path::new("/home/dev/phoenix-ide")));
        assert_ne!(a, worktree_tag(Path::new("/home/dev/phoenix-ide-2")));
        assert_eq!(a.len(), 8);
    }
}
