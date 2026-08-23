# Kingdom root: user picks a dev folder, Phoenix discovers lands in it

## Problem

The project list (lands) is not discovered from the user's filesystem at all. Projects
only ever enter the `projects` table as a *side effect* of creating a conversation whose
working directory happens to sit inside a git repo — plus whatever `./dev.py seed` writes.

Consequences the user actually hits:

- A seeded QA fixture (`.phoenix/seed-worktrees/grounding-panel-qa`, created by
  `_ensure_grounding_panel_fixture_worktree()` in `dev.py` and registered via
  `_find_or_create_project`) shows up as a real land, with six fake houses
  (`22001`…`22006`). It corresponds to nothing the user owns.
- The kingdom root is *derived* as the deepest common ancestor of registered project
  paths (`ui/src/components/Kingdom/kingdomModel.ts`). One stray project therefore
  relocates the whole kingdom.
- Real projects the user has on disk but has never opened a conversation in are invisible.

## Goal

The user names one **dev folder** (the kingdom root). Phoenix scans its immediate
children, and every child that is a git repository root becomes a land. The kingdom root
is a stored fact, not an inference.

## Plan

### 1. Persist the kingdom root

- Store under the existing `app_settings` key/value table (`crates/phoenix-db/src/ddl.rs`)
  as `kingdom_root`; reuse the existing `get_app_setting`/`set_app_setting` accessors in
  `crates/phoenix-db/src/lib.rs` rather than adding a new table.
- Validate on write with the same rules as REQ-PROJ-000: canonicalise (resolve symlinks
  and `..`), require an existing directory, reject filesystem root.
- Unset is a legal state (fresh install) and must be represented as such — `Option`, not
  an empty string.

### 2. Scan for lands

- New module `crates/phoenix-ide/src/discovery/kingdom_scan.rs` (the existing
  `discovery/` tree is about network services; keep the concerns separate and say so).
- Scan **immediate children only** of the kingdom root. A child is a land iff it contains
  a `.git` entry (dir or file, so submodules/worktrees count). No recursion — a monorepo's
  inner directories are not separate lands.
- Skip dotfiles/dot-directories and anything under the Phoenix-owned
  `.phoenix/` tree, so seed fixtures and allocated worktrees can never be mistaken for
  user lands.
- Reconcile into `projects`: insert unseen repos, keep existing rows for repos still
  present. **Do not delete** rows that have conversations attached — instead mark them so
  the UI can show them as out-of-kingdom (see step 4); silently dropping a project would
  orphan its conversations.

### 3. API

- `GET /api/kingdom/root` → `{ path: string | null, exists: bool }`.
- `PUT /api/kingdom/root` → validate, persist, run a scan, return the resulting projects.
- `POST /api/kingdom/rescan` → re-run the scan against the stored root.
- Register in `crates/phoenix-ide/src/api/handlers.rs` alongside `/api/projects`.
- Types feeding the wire need `#[derive(ts_rs::TS)]` + `export_to = "../ui/src/generated/"`;
  run `./dev.py codegen`.

### 4. Kingdom model + UI

- `kingdomModel.ts`: when a kingdom root is supplied, use it verbatim; fall back to the
  deepest-common-ancestor derivation only when it is unset. Update the module doc comment,
  which currently states the derivation as the design.
- `useKingdom.ts`: fetch the root alongside projects.
- Empty state: when no root is set, the map shows a "choose your dev folder" affordance
  rather than an empty or bogus kingdom.
- Settings surface to change the folder + a rescan action. Follow the inline status
  conventions (`✓` valid, `✗` invalid, `+` will be created) from AGENTS.md.
- A project registered outside the current root renders as a distinct out-of-kingdom
  state — visible and actionable, not hidden.

### 5. Stop seed fixtures polluting the real land list

- Fixture projects under `.phoenix/seed-worktrees/` must be excluded from the scan by the
  path rule in step 2.
- Decide (and record) whether `dev.py seed` should also point `kingdom_root` at the seed
  worktree root in dev DBs so the seeded kingdom is coherent instead of mixed with the
  developer's real repos.

### 6. Specs

- `specs/kingdom/requirements.md`: the taxonomy table defines Kingdom as "the deepest
  common ancestor directory of every registered project". That becomes "the dev folder the
  user designates", with the common-ancestor rule retained only as the unset fallback.
  Add REQ-KGD-* for: root selection + validation, top-level-only scan, exclusion of
  Phoenix-owned directories, out-of-kingdom project handling.
- `specs/projects/requirements.md`: REQ-PROJ-001 currently makes conversation creation the
  only way a project is born. Add the scan as a second, explicit origin — and state that
  conversation-created projects outside the kingdom root remain valid.
- ADR under `specs/adrs/` for the shift from inferred to designated kingdom root, since it
  reverses a decision the kingdom spec currently encodes.
- Update `specs/kingdom/executive.md`.

## Testing

Minimal, behaviour-level:

- Scan over a temp tree: top-level git repos become lands, nested repos and
  `.phoenix/`/dotfile children do not.
- Root validation rejects filesystem root and non-directories (REQ-PROJ-000 parity).
- `kingdomModel` honours a configured root and falls back to the ancestor derivation only
  when unset.

No test for the plain settings round-trip — `app_settings` is already covered.

## Open question for the user

When a project already registered from a conversation lives outside the newly chosen dev
folder, should it be shown as out-of-kingdom (proposed), hidden, or should the kingdom
support several dev folders? Proposal here assumes a single root plus a visible
out-of-kingdom state; multi-root is a larger change and would want its own ADR.
