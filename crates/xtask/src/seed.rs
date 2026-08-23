//! Offline dev-database seeding.
//!
//! Writes through `phoenix-db`'s public API rather than raw SQL, so the rows
//! produced here cannot drift from the shapes the server reads back. Runs
//! only while Phoenix is stopped: a live runtime owns the database and
//! overwrites offline writes at its next checkpoint.

use crate::paths::Paths;
use crate::proc;
use phoenix_core::domain::db_schema::{ConvMode, MessageContent};
use phoenix_core::llm_language::LlmLanguage;
use phoenix_db::Database;

const STANDALONES: [&str; 3] = [
    "Review the recent changes to the authentication middleware and identify any security concerns",
    "Update the README with installation instructions for the new Docker-based dev setup",
    "Investigate why the integration test test_user_login is flaky in CI — fails ~30% of runs",
];
const CHAIN_3: &str =
    "Refactor the database connection pool — current impl leaks connections under sustained load";
const CHAIN_2: &str = "Debug memory leak in the background worker service";
const EXPLORE: &str =
    "Analyze the project structure and summarise the key architectural components";
const CONTEXT_SUMMARY: &str = "Context limit reached after extended session";

pub fn run(paths: &Paths, quiet_if_populated: bool) -> Result<(), String> {
    if let Some(pid) = proc::read_pid(&paths.phoenix_pid()) {
        return Err(format!(
            "Phoenix is running (pid {pid}) against this database.\n  \
             The seeder is offline-only. Run `cargo x down` first."
        ));
    }
    let runtime = tokio::runtime::Runtime::new().map_err(|e| format!("runtime: {e}"))?;
    runtime.block_on(seed(paths, quiet_if_populated))
}

async fn seed(paths: &Paths, quiet_if_populated: bool) -> Result<(), String> {
    let db_path = paths.db();
    if let Some(parent) = db_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("cannot create db dir: {e}"))?;
    }
    let db = Database::open(&db_path.to_string_lossy())
        .await
        .map_err(|e| format!("cannot open database: {e}"))?;
    phoenix_db::run_pending_migrations(db.pool())
        .await
        .map_err(|e| format!("migrations failed: {e}"))?;

    let existing = db
        .list_conversations()
        .await
        .map_err(|e| format!("cannot list conversations: {e}"))?;
    if !existing.is_empty() {
        if !quiet_if_populated {
            println!(
                "Database already populated ({} conversations)",
                existing.len()
            );
        }
        return Ok(());
    }

    // The checkout's parent directory is the closest thing a dev box has to a
    // real dev folder, and it makes the seeded kingdom hold this checkout.
    if let Some(kingdom_root) = paths.root.parent() {
        db.set_app_setting("kingdom_root", &kingdom_root.to_string_lossy())
            .await
            .map_err(|e| format!("cannot set kingdom_root: {e}"))?;
    }
    let project = db
        .find_or_create_project(&paths.root.to_string_lossy())
        .await
        .map_err(|e| format!("cannot create project: {e}"))?;

    let cwd = paths.root.to_string_lossy().into_owned();
    for text in STANDALONES {
        create(&db, text, &ConvMode::Direct, &cwd, Some(&project.id)).await?;
    }
    chain(&db, CHAIN_3, 3, &ConvMode::Direct, &cwd, Some(&project.id)).await?;
    chain(&db, CHAIN_2, 2, &ConvMode::Direct, &cwd, Some(&project.id)).await?;
    chain(
        &db,
        EXPLORE,
        2,
        &ConvMode::Explore {
            worktree_path: None,
            next_taskmd_id_hint: None,
        },
        &cwd,
        Some(&project.id),
    )
    .await?;

    println!("Seeded dev database at {}", db_path.display());
    Ok(())
}

/// Create one conversation with a single opening user message.
async fn create(
    db: &Database,
    text: &str,
    mode: &ConvMode,
    cwd: &str,
    project_id: Option<&str>,
) -> Result<String, String> {
    let id = uuid::Uuid::new_v4().to_string();
    let suffix: String = id.chars().take(4).collect();
    let slug = format!("{}-{suffix}", slugify(text));
    db.create_conversation_with_project(
        &id,
        &slug,
        cwd,
        true,
        None,
        Some("mock"),
        project_id,
        mode,
        None,
        None,
        None,
        LlmLanguage::default(),
    )
    .await
    .map_err(|e| format!("cannot create conversation: {e}"))?;
    db.add_message(
        &uuid::Uuid::new_v4().to_string(),
        &id,
        &MessageContent::user(text),
        None,
        None,
    )
    .await
    .map_err(|e| format!("cannot add message: {e}"))?;
    Ok(id)
}

/// Create a continuation chain of `members` conversations.
///
/// Each parent must be `ContextExhausted` before `continue_conversation`
/// accepts it — that gate is the production rule, so the seeder satisfies it
/// rather than bypassing it.
async fn chain(
    db: &Database,
    text: &str,
    members: usize,
    mode: &ConvMode,
    cwd: &str,
    project_id: Option<&str>,
) -> Result<(), String> {
    let mut current = create(db, text, mode, cwd, project_id).await?;
    for _ in 1..members {
        db.update_conversation_state(
            &current,
            &phoenix_core::domain::sm_state::ConvState::ContextExhausted {
                summary: CONTEXT_SUMMARY.to_string(),
            },
        )
        .await
        .map_err(|e| format!("cannot exhaust conversation: {e}"))?;
        let outcome = db
            .continue_conversation(&current)
            .await
            .map_err(|e| format!("cannot continue conversation: {e}"))?;
        current = match outcome {
            phoenix_db::ContinueOutcome::Created(conv)
            | phoenix_db::ContinueOutcome::AlreadyContinued(conv) => conv.id,
            phoenix_db::ContinueOutcome::ParentNotContextExhausted { state_variant } => {
                return Err(format!(
                    "seed chain parent was {state_variant}, not exhausted"
                ))
            }
        };
    }

    // A continuation writes parent and child in one transaction, so they share
    // an `updated_at`. The sidebar picks a chain's latest member by that column
    // and a tie there resolves to the wrong member, so re-stamp the final one
    // the way real elapsed work would.
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    db.update_conversation_state(&current, &phoenix_core::domain::sm_state::ConvState::Idle)
        .await
        .map_err(|e| format!("cannot stamp chain tail: {e}"))?;
    Ok(())
}

/// Lowercase, alphanumeric, dash-separated, first six words.
fn slugify(text: &str) -> String {
    let slug = text
        .split_whitespace()
        .take(6)
        .map(|word| {
            word.chars()
                .filter(char::is_ascii_alphanumeric)
                .flat_map(char::to_lowercase)
                .collect::<String>()
        })
        .filter(|word| !word.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    if slug.is_empty() {
        "seed-conv".to_string()
    } else {
        slug
    }
}

#[cfg(test)]
mod tests {
    use super::slugify;

    #[test]
    fn slugify_trims_punctuation_and_length() {
        assert_eq!(
            slugify("Investigate why test_user_login is flaky in CI — fails ~30%"),
            "investigate-why-testuserlogin-is-flaky-in"
        );
        assert_eq!(slugify("— —"), "seed-conv");
    }
}
