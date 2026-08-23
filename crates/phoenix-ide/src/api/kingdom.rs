//! Kingdom root endpoints: designate a dev folder, and discover the lands in it.
//!
//! See `specs/kingdom/requirements.md` (REQ-KGD-010..013).

use super::AppState;
use crate::api::handlers::AppError;
use crate::kingdom::{scan_lands, KINGDOM_ROOT_SETTING_KEY};
use axum::{extract::State, Json};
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
}
