//! Kingdom survey: the repository's shape, and where live work is claiming it.
//!
//! Two independent halves, with deliberately different cache lifetimes:
//!
//! - **Districts** partition the repo's tracked paths into the areas the map
//!   draws as ground. Derived from a commit's tree, so they are immutable per
//!   commit and cached by resolved SHA.
//! - **Claims** are the paths a live work-scope has changed. These are
//!   working-tree state that changes on every agent edit, so they are never
//!   cached.
//!
//! Everything here is read-only with respect to the index, refs, and the object
//! store. That is a hard constraint rather than an accident: the survey feeds a
//! polled map, so it must stay cheap enough to run repeatedly and must never
//! write objects the way the review manifest's blob checkpointing does.

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::{Mutex, OnceLock};

use super::run_git;

/// How many commits of history define "where work happens".
///
/// Churn, not file count, is what sizes a district. A repo's file count is
/// dominated by whatever directory accumulates the most artifacts - in a repo
/// that keeps per-task markdown files, that directory alone can hold more files
/// than all source combined, which would make the map's largest region the one
/// nobody edits.
const CHURN_COMMITS: usize = 200;

/// Fraction of total churn above which a top-level directory is split into its
/// children.
///
/// A workspace root (`crates/`, `packages/`, `ui/`) is one directory holding
/// many independent areas; leaving it whole collapses the busiest part of the
/// repo into a single district. Splitting is driven by measured churn share
/// rather than a hardcoded directory list so it holds for any repo layout.
const SPLIT_SHARE: f64 = 0.15;

/// Maximum districts drawn individually; the remainder fold into the outskirts.
///
/// A long tail of near-zero-churn directories is real but not navigable - past
/// a dozen regions the map stops being readable at a glance, which is the only
/// thing it is for.
const MAX_DISTRICTS: usize = 12;

/// District holding every path that did not earn one of its own.
pub(crate) const OUTSKIRTS: &str = "outskirts";

/// One region of a land, sized by how much work flows through it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub(crate) struct District {
    /// Path prefix, e.g. `crates/phoenix-ide` or `specs/`. Also the display
    /// label, and the key claims are reduced against.
    pub name: String,
    /// Distinct file-touches in the last [`CHURN_COMMITS`] commits.
    pub churn: u32,
    /// Tracked files currently under this district.
    pub files: u32,
}

/// Assigns a repo-relative path to its district name.
///
/// `split` holds the top-level directories busy enough to be broken into
/// children. A trailing `/` marks a whole top-level directory so a directory
/// and a root file of the same name cannot collide.
fn district_for(path: &str, split: &HashSet<String>) -> String {
    let mut parts = path.split('/');
    let Some(top) = parts.next() else {
        return OUTSKIRTS.to_string();
    };
    let Some(second) = parts.next() else {
        // A file at the repo root is its own district: it has no directory to
        // belong to, and folding root files together would invent a grouping.
        return top.to_string();
    };
    if split.contains(top) {
        return format!("{top}/{second}");
    }
    format!("{top}/")
}

/// Counts file-touches per path over recent history.
fn churn_counts(repo_root: &Path) -> HashMap<String, u32> {
    let depth = format!("-{CHURN_COMMITS}");
    let log = run_git(
        repo_root,
        &["log", "--format=", "--name-only", "--no-merges", &depth],
    )
    .unwrap_or_default();

    let mut counts: HashMap<String, u32> = HashMap::new();
    for line in log.lines() {
        let path = line.trim();
        if path.is_empty() {
            continue;
        }
        *counts.entry(path.to_string()).or_default() += 1;
    }
    counts
}

/// Top-level directories whose churn share earns them a per-child split.
fn directories_to_split(tracked: &[&str], churn: &HashMap<String, u32>) -> HashSet<String> {
    let total: u32 = churn.values().sum();
    if total == 0 {
        return HashSet::new();
    }

    let mut top_churn: HashMap<&str, u32> = HashMap::new();
    for (path, count) in churn {
        let top = path.split('/').next().unwrap_or(path);
        *top_churn.entry(top).or_default() += count;
    }

    let mut split = HashSet::new();
    for (top, count) in top_churn {
        if f64::from(count) / f64::from(total) <= SPLIT_SHARE {
            continue;
        }
        // Only split a directory that is actually subdivided; splitting a flat
        // directory would produce one district per file.
        let prefix = format!("{top}/");
        let children: HashSet<&str> = tracked
            .iter()
            .filter_map(|p| p.strip_prefix(&prefix))
            .filter(|rest| rest.contains('/'))
            .filter_map(|rest| rest.split('/').next())
            .collect();
        if children.len() >= 2 {
            split.insert(top.to_string());
        }
    }
    split
}

/// Computes the district partition for a commit's tree.
fn compute_districts(repo_root: &Path, sha: &str) -> Vec<District> {
    let listing = run_git(repo_root, &["ls-tree", "-r", "--name-only", sha]).unwrap_or_default();
    let tracked: Vec<&str> = listing
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    if tracked.is_empty() {
        return Vec::new();
    }

    let churn = churn_counts(repo_root);
    let split = directories_to_split(&tracked, &churn);

    let mut files: HashMap<String, u32> = HashMap::new();
    for path in &tracked {
        *files.entry(district_for(path, &split)).or_default() += 1;
    }

    let mut district_churn: HashMap<String, u32> = HashMap::new();
    for (path, count) in &churn {
        // History references paths that have since been deleted. They describe
        // where work happened, but only a district that still exists can be
        // drawn, so churn for a vanished district is dropped rather than
        // resurrecting ground that is no longer there.
        let name = district_for(path, &split);
        if files.contains_key(&name) {
            *district_churn.entry(name).or_default() += count;
        }
    }

    let mut districts: Vec<District> = files
        .into_iter()
        .map(|(name, file_count)| District {
            churn: district_churn.get(&name).copied().unwrap_or(0),
            files: file_count,
            name,
        })
        .collect();

    // Busiest first, then by name so equal-churn districts keep a stable order
    // across polls rather than reshuffling the map.
    districts.sort_by(|a, b| b.churn.cmp(&a.churn).then_with(|| a.name.cmp(&b.name)));

    if districts.len() > MAX_DISTRICTS {
        let tail = districts.split_off(MAX_DISTRICTS);
        tracing::debug!(
            folded = tail.len(),
            "folding low-churn districts into the outskirts"
        );
        districts.push(District {
            name: OUTSKIRTS.to_string(),
            churn: tail.iter().map(|d| d.churn).sum(),
            files: tail.iter().map(|d| d.files).sum(),
        });
    }

    districts
}

type DistrictCache = Mutex<HashMap<String, Vec<District>>>;

/// Districts by resolved commit SHA.
///
/// Keyed on the SHA rather than a ref name so a moved branch key-misses and
/// re-derives naturally, and two refs at the same commit share one entry - the
/// same reasoning as the committed-tree listing cache in `resolution_root`.
fn district_cache() -> &'static DistrictCache {
    static CACHE: OnceLock<DistrictCache> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// The land's districts as of `HEAD`.
pub(crate) fn districts(repo_root: &Path) -> Vec<District> {
    // Bound memory: a session surveys few distinct trees, so dropping the cache
    // wholesale is cheaper than tracking per-entry recency.
    const MAX_CACHED_TREES: usize = 8;

    let Ok(sha) = run_git(repo_root, &["rev-parse", "HEAD"]) else {
        // An unborn HEAD (a repo with no commits) has no tree to survey. The
        // land still exists; it simply has no shape yet.
        return Vec::new();
    };
    let sha = sha.trim().to_string();

    if let Some(hit) = district_cache().lock().unwrap().get(&sha) {
        return hit.clone();
    }

    let computed = compute_districts(repo_root, &sha);

    let mut cache = district_cache().lock().unwrap();
    if cache.len() >= MAX_CACHED_TREES {
        cache.clear();
    }
    cache.insert(sha, computed.clone());
    computed
}

/// Repo-relative paths a work-scope has changed relative to its base.
///
/// Deliberately *not* [`super::review::list_changed_files`]: that resolves a
/// blob SHA per changed file, which spawns one `git hash-object -w` per path
/// and writes loose objects. Correct for a review manifest, which must retrieve
/// those bytes on a later turn; far too heavy for a polled map, which needs
/// only the path set.
pub(crate) fn claimed_paths(worktree: &Path, base_branch: &str) -> Vec<String> {
    let comparator = super::review::review_comparator(worktree, base_branch);
    let merge_base = super::review::merge_base(worktree, &comparator);

    let tracked = run_git(
        worktree,
        &["diff", "--no-ext-diff", "--name-only", "-M", &merge_base],
    )
    .unwrap_or_default();
    // A task that has only created new files has staked a claim just as much as
    // one that edited existing files; omitting untracked paths would silently
    // under-report an overlap.
    let untracked =
        run_git(worktree, &["ls-files", "--others", "--exclude-standard"]).unwrap_or_default();

    let mut seen = HashSet::new();
    tracked
        .lines()
        .chain(untracked.lines())
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .filter(|p| seen.insert(p.to_string()))
        .map(str::to_string)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn district_assignment_distinguishes_split_from_whole() {
        let split: HashSet<String> = ["crates".to_string()].into_iter().collect();

        assert_eq!(
            district_for("crates/phoenix-ide/src/main.rs", &split),
            "crates/phoenix-ide"
        );
        // Unsplit directories stay whole, keeping the trailing slash that
        // separates a directory from a root file of the same name.
        assert_eq!(district_for("specs/mcp/requirements.md", &split), "specs/");
        assert_eq!(district_for("README.md", &split), "README.md");
    }

    #[test]
    fn only_busy_and_subdivided_directories_split() {
        let tracked = vec![
            "crates/a/src/lib.rs",
            "crates/b/src/lib.rs",
            "docs/one.md",
            "flat/a.md",
            "flat/b.md",
        ];
        let churn: HashMap<String, u32> = [
            ("crates/a/src/lib.rs".to_string(), 80),
            ("crates/b/src/lib.rs".to_string(), 10),
            ("docs/one.md".to_string(), 1),
            // Busy, but flat: every path is a direct child, so there is no
            // subdivision to split on.
            ("flat/a.md".to_string(), 50),
            ("flat/b.md".to_string(), 50),
        ]
        .into_iter()
        .collect();

        let split = directories_to_split(&tracked, &churn);

        assert!(split.contains("crates"));
        assert!(!split.contains("flat"));
        assert!(!split.contains("docs"));
    }
}
