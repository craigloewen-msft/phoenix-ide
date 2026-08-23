# Kingdom map becomes a city of files, with agents flying over it

Replace the task-based Kingdom map on the new-conversation page with a **city of
files**: folders are districts on the ground, files are towers rising from them,
and each active agent hovers over the city carrying the files it is changing.

The point is not decoration. The map today shows tasks, which the sidebar already
lists better. The map should show the one thing no other surface shows: **where in
the codebase the agents are working right now.**

## Current state

| Piece | Where | Verdict |
| --- | --- | --- |
| Isometric SVG scene, camera, pan/zoom/fit | `useCamera.ts`, `KingdomMap.tsx` | **Reuse as-is** |
| Cross-surface hover bus (window `CustomEvent`) | `kingdomHighlight.ts` | **Reuse, extend** |
| Full-bleed background + floating composer | `Kingdom.css`, `NewConversationPage.tsx` | **Reuse as-is** |
| Land ground plot | `LandPlot.tsx` | Adapt |
| `House = task` model + sprite | `kingdomModel.ts`, `HouseSprite.tsx` | **Replace** |
| Data: `/api/kingdom/root` + `/api/tasks?cwd=` per land | `useKingdom.ts` | Keep root; add city read |

The camera/scene/overlay shell is already generic. This is mostly a **model and
data swap**, not an architecture rewrite.

## Decisions taken

- **Tasks leave the map.** The city is files only. A task appears only via the
  agent working it. Unstarted tasks stay in the sidebar.
- **Zoom-level semantics.** Kingdom view (lands as plots) -> land view (districts
  as blocks) -> district view (individual towers). Bounds what renders.
- **Tower height = file size, log-scaled.** Already returned by the file APIs.
- **No speculation about agent plans.** Show files actually changed and actually
  touched. Predicted/declared plans are explicitly out of scope.

## Blocking design decision: the taxonomy

ADR-032 fixes the product vocabulary at exactly three nouns and REQ-KGD-001 routes
a fourth through an ADR. This change needs one, so **stage 0 is an ADR, not code.**

Recommended resolution, to be argued properly in the ADR:

- **`House` is redefined from *task* to *file*.** A house is a standing structure;
  a file is durable and a task is transient. Today's "settled house = finished
  task" is already the weaker reading — finished work leaves no building behind,
  whereas a file genuinely stands there. This is a redefinition, not a new noun.
- **`District` is added for a folder.** Kingdom > Land > District > House then
  mirrors the filesystem exactly, so the metaphor becomes structurally true rather
  than an analogy. Districts nest, because folders do.
- **The taxonomy governs places, not actors or work.** *Agent* and *task* keep
  their plain names. REQ-KGD-001 binds "a place, a container, or a unit of work";
  the ADR should narrow this to places and say why — a vocabulary that also renames
  the actors buys nothing and costs a translation table.

If the ADR lands differently, the rest of this task follows it.

## Stage 1 — Read a land's city

No recursive tree endpoint exists; `/api/files/list` is one directory per request.
The city needs the whole tree at once.

Add `GET /api/kingdom/land/city?cwd=<land path>` in `crates/phoenix-ide/src/api/kingdom.rs`.

Reuse the walk in `handlers.rs::search_files_in_root` — already gitignore-aware,
already excludes `.git`, and `ignore` is already a `phoenix-ide` dependency.

Return a **flat** entry list; the client reshapes it into a tree anyway, and flat
is smaller on the wire.

```rust
#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum LandCityResponse {
    Surveyed { entries: Vec<CityEntry> },
    /// Hit the entry cap. Distinct from `Surveyed` so a truncated city can never
    /// be mistaken for a complete one (REQ-KGD-004's "unreadable is not empty").
    Partial { entries: Vec<CityEntry>, limit: usize },
    Unreadable { reason: String },
}

#[derive(Serialize)]
pub struct CityEntry {
    /// Path relative to the land root. Directories are implied by their
    /// children, so only files are carried.
    pub path: String,
    pub size: u64,
    pub viewer: FileViewerKind,
}
```

The three-variant response is load-bearing: a silently-capped city that renders as
a small one would misreport the codebase, which is exactly the failure the existing
`unsurveyed` handling was built to avoid.

Cap at ~20k entries. This repo is ~2.4k files / ~230 folders; a `node_modules`-bearing
repo is not.

## Stage 2 — Render the city

New `ui/src/components/Kingdom/cityModel.ts`, pure and React-free, mirroring the
existing `kingdomModel.ts` discipline (that file's purity is why its layout is
directly testable — keep that).

**Layout.** Fold the flat entry list into a district tree, then pack recursively:
each district gets a ground rectangle sized to its subtree, children packed inside
it, files placed on the remaining floor. Squarified packing keeps districts
square-ish so deep trees stay legible.

**Height.** `log`-scaled over file size, clamped to a min/max so an empty file is
still visible and a 500 KB lockfile does not dwarf the skyline.

**Colour.** From the existing `FileViewerKind` / `TextCategory` classification —
no new backend metadata needed.

**Ordering.** Deterministic (path sort), so a re-survey never reshuffles the city.
This is the same stability requirement `kingdomModel.ts` already documents.

**Level of detail** — the scale mechanism, driven by `camera.scale`:

| Zoom | Renders |
| --- | --- |
| Kingdom | Lands as plots, as today. No file geometry built. |
| Land | Top-level districts as solid blocks with counts. |
| District | Individual towers, viewport-culled in the pure model. |

Culling belongs in `cityModel.ts`, not in the component: it is exactly the kind of
thing worth asserting directly.

**Performance is the main risk here.** ~2.4k tower groups is already heavy for SVG.
Budget: keep rendered nodes under ~1.5k at any zoom. Measure with the
`run_scenario` harness before and after rather than by eye — a slow map on the
first screen of the app is worse than no map.

## Stage 3 — Agents over the city

An agent marker per active conversation in the land, hovering above the centroid
of the files it is changing, tethered to them by a light line.

**Data — files changed (real, available now):**
`GET /api/conversations/:id/git-status` already returns `changed_paths:
Vec<GitChangedPath>` for the conversation's worktree. Fetch per active
conversation; skip idle ones. Highlight those towers **solid**.

**Data — files touched (needs a small addition):**
Tool-call paths are persisted inside `messages.content` as `ContentBlock::ToolUse
{ name, input }`. Extracting `path` from `patch` / `read_file` / `read_image`
inputs needs a new read endpoint. Highlight those towers **faint**.

Do this last so stage 3 can ship on git-status alone if the endpoint proves
awkward.

**Click an agent** -> panel listing its task title, state, and its files split into
changed vs touched, each row flying the camera to its tower.

**Extend `kingdomHighlight.ts`** with a `file` highlight kind so hovering a
conversation in the sidebar lights up the files it is changing. This is the payoff
for the whole change and it reuses the existing bus — sidebar hover already emits
`{ kind: 'conversation' }`.

**Liveness.** Today the map refreshes only on window focus, which is too stale for
"what is happening now". Poll git-status for active conversations only, on a
bounded interval. Do not poll the file tree at that rate.

## Composer contract

`onOpenTask` disappears with task-houses. Replace it:

- Click a **land** -> set cwd. Unchanged.
- Click a **district** -> set cwd to the land, insert a reference to the folder.
- Click a **house** -> set cwd to the land, insert an `@file` reference via the
  existing `useInlineReferences` engine.

This keeps REQ-KGD-005's "the map is a way into work, not a picture of it" and is
strictly more useful than seeding prose about a task id.

## Specs to update

- **New ADR** (`specs/adrs/037_*`) — the taxonomy decision above.
- `specs/kingdom/requirements.md` — the House row of the taxonomy table changes
  meaning; add requirements for districts, the zoom levels, city truncation, and
  agent-over-city. The house-state table (`lit`/`settled`/...) goes away with tasks.
- `specs/kingdom/executive.md` — status and coverage.
- `specs/file-explorer/` — note the new tree endpoint if it lands there instead.

Keep both spec files timeless; no "currently", no task ids.

## Tests

Minimal and targeted:

- `cityModel.test.ts` — district packing determinism, height scaling bounds,
  viewport culling. This is the part worth asserting directly.
- One Rust test for the city endpoint: gitignore exclusion and the cap producing
  `Partial` rather than a short `Surveyed`.
- Keep `NewConversationPage.kingdom.test.tsx` green — it pins REQ-KGD-005.

No test per sprite shape or per colour constant.

## Out of scope

- Predicted or declared agent plans. Needs an intent-declaration mechanism
  spanning the tool layer, DB schema, and runtime — a separate task.
- Line-count or churn-based heights.
- Mobile. The map is desktop-only today and stays so.
- Renaming internal identifiers. ADR-032 option 4 already rejected this.

## Open risk

If stage 2 cannot hit the render budget in SVG, the fallback is a canvas renderer
for the tower layer. That would keep `cityModel.ts` and `useCamera.ts` intact but
is a meaningful extra cost — decide it on measurements, not upfront.
