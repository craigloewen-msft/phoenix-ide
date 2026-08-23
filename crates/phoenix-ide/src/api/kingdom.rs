//! Kingdom root endpoints: designate a dev folder, and discover the lands in it.
//!
//! See `specs/kingdom/requirements.md` (REQ-KGD-010..013).

use super::AppState;
use crate::api::handlers::AppError;
use crate::api::types::FileViewerKind;
use crate::kingdom::{scan_lands, KINGDOM_ROOT_SETTING_KEY};
use axum::{
    extract::{Query, State},
    Json,
};
use phoenix_core::domain::db_schema::Project;
use serde::{Deserialize, Serialize};
use std::path::Path;

/// The designated dev folder, as the UI sees it.
///
/// Not `ts_rs`-generated: it carries [`Project`], which has no `TS` derive, and
/// `/api/projects` already hand-types the same shape in `ui/src/api.ts`.
/// Generating half of this response would put two representations of `Project`
/// in front of the UI.
#[derive(Debug, Serialize)]
pub struct KingdomRootResponse {
    /// `None` on a fresh install: no dev folder has been chosen yet. This is a
    /// legal state, not an error, and the UI renders a chooser for it.
    pub path: Option<String>,
    /// Whether `path` still resolves to a directory. A root can go missing when
    /// a folder is renamed or an external drive is unmounted; the stored value
    /// is kept so the user can see *which* folder vanished.
    pub exists: bool,
    /// Lands currently registered inside the root.
    pub projects: Vec<Project>,
    /// Registered projects that lie outside the root. They keep their
    /// conversations and stay addressable — dropping them would orphan work —
    /// but the UI marks them as standing outside the kingdom.
    pub outside: Vec<Project>,
}

#[derive(Debug, Deserialize)]
pub struct SetKingdomRootRequest {
    pub path: String,
}

/// `GET /api/kingdom/root`
pub async fn get_root(
    State(state): State<AppState>,
) -> Result<Json<KingdomRootResponse>, AppError> {
    let stored = state
        .db
        .get_app_setting(KINGDOM_ROOT_SETTING_KEY)
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?;
    respond(&state, stored).await
}

/// `PUT /api/kingdom/root` — validate, persist, then scan.
pub async fn set_root(
    State(state): State<AppState>,
    Json(req): Json<SetKingdomRootRequest>,
) -> Result<Json<KingdomRootResponse>, AppError> {
    // The dev folder is a working-directory-shaped path, so it inherits the
    // REQ-PROJ-000 floor: canonicalised, must exist, never the filesystem root.
    let valid = crate::conversation_cwd::validate_conversation_cwd(&req.path)
        .map_err(|e| AppError::BadRequest(e.to_string()))?;
    let root = valid.into_raw();

    state
        .db
        .set_app_setting(KINGDOM_ROOT_SETTING_KEY, &root)
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?;

    register_lands(&state, Path::new(&root)).await?;
    respond(&state, Some(root)).await
}

/// `POST /api/kingdom/rescan` — re-run discovery against the stored root.
pub async fn rescan(State(state): State<AppState>) -> Result<Json<KingdomRootResponse>, AppError> {
    let stored = state
        .db
        .get_app_setting(KINGDOM_ROOT_SETTING_KEY)
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?;
    let Some(root) = stored else {
        return Err(AppError::BadRequest(
            "No dev folder has been chosen yet".to_string(),
        ));
    };
    register_lands(&state, Path::new(&root)).await?;
    respond(&state, Some(root)).await
}

/// Register every repo found under `root` as a project.
///
/// Additive only. Projects that have dropped out of the root keep their rows so
/// their conversations stay reachable; `respond` reports them as `outside`.
async fn register_lands(state: &AppState, root: &Path) -> Result<(), AppError> {
    let lands = scan_lands(root)
        .map_err(|e| AppError::BadRequest(format!("Cannot read dev folder: {e}")))?;
    for land in lands {
        let Some(path) = land.to_str() else {
            tracing::debug!(
                path = %land.display(),
                "skipping land with non-UTF-8 path — project paths are stored as TEXT"
            );
            continue;
        };
        state
            .db
            .find_or_create_project(path)
            .await
            .map_err(|e| AppError::Internal(e.to_string()))?;
    }
    Ok(())
}

async fn respond(
    state: &AppState,
    root: Option<String>,
) -> Result<Json<KingdomRootResponse>, AppError> {
    let all = state
        .db
        .list_projects()
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?;

    let exists = root.as_ref().is_some_and(|r| Path::new(r).is_dir());

    let (projects, outside) = match root.as_ref() {
        Some(r) => all
            .into_iter()
            .partition(|p| is_land_of(Path::new(&p.canonical_path), Path::new(r))),
        // With no root chosen, nothing is inside a kingdom and nothing is
        // outside one either; every project is simply awaiting a root.
        None => (Vec::new(), all),
    };

    Ok(Json(KingdomRootResponse {
        path: root,
        exists,
        projects,
        outside,
    }))
}

/// Whether `project` is an immediate child of `root` — the same containment
/// rule the scan applies, so a project registered by conversation creation
/// deep inside the dev folder is reported as outside rather than silently
/// appearing as a land the scan would never produce.
fn is_land_of(project: &Path, root: &Path) -> bool {
    project.parent() == Some(root)
}

/// Upper bound on houses returned for one land.
///
/// A repository with a vendored dependency tree can hold hundreds of thousands
/// of files, which is neither drawable nor useful. The cap is high enough that
/// an ordinary source repository is never truncated.
const CITY_ENTRY_LIMIT: usize = 20_000;

/// One house: a file standing in a land.
#[derive(Debug, Serialize, ts_rs::TS)]
#[ts(export, export_to = "../../../ui/src/generated/")]
pub struct CityEntry {
    /// Path relative to the land root, `/`-separated. Districts are implied by
    /// this path rather than carried as their own entries: a district exists
    /// exactly when a house stands in it, so sending both would be two
    /// representations of one fact.
    pub path: String,
    /// Byte length, which drives house height.
    pub size: u64,
    pub viewer: FileViewerKind,
}

/// A land's houses, or the reason there are none to show.
///
/// `Partial` is a distinct variant rather than a flag on `Surveyed` because a
/// truncated city and a small one are different facts and only one of them is
/// actionable — the same distinction REQ-KGD-004 draws between an unsurveyed
/// land and an empty one.
#[derive(Debug, Serialize, ts_rs::TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export, export_to = "../../../ui/src/generated/")]
pub enum LandCityResponse {
    Surveyed {
        entries: Vec<CityEntry>,
    },
    /// The walk hit [`CITY_ENTRY_LIMIT`]; `entries` is a prefix of the land.
    Partial {
        entries: Vec<CityEntry>,
        limit: usize,
    },
    Unreadable {
        reason: String,
    },
}

#[derive(Debug, Deserialize)]
pub struct LandCityQuery {
    /// The land root to survey.
    pub cwd: String,
}

/// `GET /api/kingdom/land/city` — every house standing in one land.
///
/// Returns a flat list: the client folds it into districts, and a flat encoding
/// avoids sending each directory name once per level of nesting.
pub async fn land_city(
    Query(query): Query<LandCityQuery>,
) -> Result<Json<LandCityResponse>, AppError> {
    // A land root is a working-directory-shaped path, so it inherits the
    // REQ-PROJ-000 floor: canonicalised, must exist, never the filesystem root.
    let valid = crate::conversation_cwd::validate_conversation_cwd(&query.cwd)
        .map_err(|e| AppError::BadRequest(e.to_string()))?;
    let root = valid.into_raw();
    let root = Path::new(&root);

    if !root.is_dir() {
        return Ok(Json(LandCityResponse::Unreadable {
            reason: "Land is not a directory".to_string(),
        }));
    }

    Ok(Json(survey_land(root, CITY_ENTRY_LIMIT)))
}

/// Walk `root` gitignore-aware, collecting one entry per file.
///
/// Split from the handler so the walk is testable without an HTTP layer.
fn survey_land(root: &Path, limit: usize) -> LandCityResponse {
    // Same walk configuration as file search: dot-files are included unless
    // gitignored, and `.git` is excluded explicitly because it is not itself
    // gitignored.
    let walker = ignore::WalkBuilder::new(root)
        .hidden(false)
        .git_ignore(true)
        .git_global(true)
        .git_exclude(true)
        .ignore(true)
        .filter_entry(|e| e.file_name() != ".git")
        .build();

    let mut entries: Vec<CityEntry> = Vec::new();
    let mut truncated = false;

    for result in walker {
        let Ok(entry) = result else { continue };
        if !entry.file_type().is_some_and(|ft| ft.is_file()) {
            continue;
        }

        if entries.len() >= limit {
            truncated = true;
            break;
        }

        let abs = entry.path();
        let Some(rel) = abs.strip_prefix(root).ok().and_then(|p| p.to_str()) else {
            tracing::debug!(
                path = %abs.display(),
                "skipping house with non-UTF-8 path — city entries are JSON strings"
            );
            continue;
        };

        entries.push(CityEntry {
            // Normalise to `/` so the client's district split is
            // platform-independent.
            path: rel.replace('\\', "/"),
            size: entry.metadata().map(|m| m.len()).unwrap_or(0),
            viewer: FileViewerKind::for_path(abs),
        });
    }

    // Deterministic order, so a re-survey never reshuffles the city.
    entries.sort_by(|a, b| a.path.cmp(&b.path));

    if truncated {
        LandCityResponse::Partial { entries, limit }
    } else {
        LandCityResponse::Surveyed { entries }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_immediate_children_count_as_lands() {
        let root = Path::new("/home/dev");
        assert!(is_land_of(Path::new("/home/dev/api"), root));
        assert!(!is_land_of(Path::new("/home/dev/api/vendor/inner"), root));
        assert!(!is_land_of(Path::new("/srv/other"), root));
        assert!(!is_land_of(root, root));
    }

    fn entries_of(response: &LandCityResponse) -> &[CityEntry] {
        match response {
            LandCityResponse::Surveyed { entries } | LandCityResponse::Partial { entries, .. } => {
                entries
            }
            LandCityResponse::Unreadable { reason } => panic!("unreadable land: {reason}"),
        }
    }

    /// The survey must apply the repository's own ignore rules, or a land with a
    /// vendored dependency tree renders as that tree rather than as the user's
    /// code.
    #[test]
    fn survey_excludes_gitignored_and_git_internals() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();

        std::fs::write(root.join(".gitignore"), "target/\n*.log\n").unwrap();
        std::fs::write(root.join("main.rs"), "fn main() {}").unwrap();
        std::fs::write(root.join("debug.log"), "noise").unwrap();
        std::fs::create_dir(root.join("target")).unwrap();
        std::fs::write(root.join("target/artifact.bin"), "binary").unwrap();
        std::fs::create_dir(root.join(".git")).unwrap();
        std::fs::write(root.join(".git/HEAD"), "ref: refs/heads/main").unwrap();

        let surveyed = survey_land(root, 20_000);
        let paths: Vec<&str> = entries_of(&surveyed)
            .iter()
            .map(|e| e.path.as_str())
            .collect();

        assert!(paths.contains(&"main.rs"));
        assert!(paths.contains(&".gitignore"), "dot-files are houses too");
        assert!(!paths.contains(&"debug.log"));
        assert!(!paths.iter().any(|p| p.starts_with("target/")));
        assert!(!paths.iter().any(|p| p.starts_with(".git/")));
    }

    /// A capped city must not be reported as a complete one: `Surveyed` with a
    /// short list and `Partial` are different facts about the land.
    #[test]
    fn survey_reports_truncation_rather_than_a_short_city() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        for i in 0..10 {
            std::fs::write(root.join(format!("f{i}.rs")), "x").unwrap();
        }

        match survey_land(root, 4) {
            LandCityResponse::Partial { entries, limit } => {
                assert_eq!(entries.len(), 4);
                assert_eq!(limit, 4);
            }
            other @ (LandCityResponse::Surveyed { .. } | LandCityResponse::Unreadable { .. }) => {
                panic!("expected Partial, got {other:?}")
            }
        }

        assert!(matches!(
            survey_land(root, 10),
            LandCityResponse::Surveyed { .. }
        ));
    }
}
