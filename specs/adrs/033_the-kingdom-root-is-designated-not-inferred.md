# ADR-033: The kingdom root is a dev folder the user designates

- **Status:** Accepted
- **Date:** 2026-02-14
- **Affects:** REQ-KGD-002, REQ-KGD-009, REQ-KGD-010, REQ-KGD-011, REQ-PROJ-001

## Context

Projects enter Phoenix only as a side effect: creating a conversation whose working
directory sits inside a git repository registers that repository. Nothing scans the
user's filesystem. The kingdom's root is then *inferred* from the resulting set, as the
deepest common ancestor of the registered project paths.

Both halves of that arrangement misfire in practice:

- The project list contains whatever has been opened, including Phoenix's own seeded QA
  fixtures under `.phoenix/seed-worktrees/`. A user sees a land, with tasks, that
  corresponds to nothing they own.
- Because the root is a function of the project set, one project registered outside the
  user's usual tree pulls the root up to a shared ancestor — often `/home` or `/`. The
  seat of the kingdom moves as a side effect of opening an unrelated directory.
- Projects the user genuinely has on disk but has never opened are invisible. The map
  claims to show the kingdom while showing only its browsing history.

The taxonomy (ADR-032) makes the kingdom the outermost place in the product. An
outermost place whose location is a side effect of unrelated actions cannot anchor the
vocabulary.

## Options considered

1. **Keep inference, filter the inputs.** Exclude `.phoenix/` from the project list and
   leave the common-ancestor derivation. Cheap, and fixes the fixture symptom. But it
   leaves the root a function of browsing history: the seat still moves when a project
   is opened elsewhere, and repos never opened stay invisible. It treats the visible
   symptom and not the structure.
2. **Designate one dev folder; scan its immediate children.** The user names the folder;
   every git repository directly inside becomes a land. Costs a stored setting and a new
   scan, and imposes a layout convention on users who keep projects scattered.
3. **Designate several roots.** As above, but a list. Accommodates scattered layouts
   without the out-of-kingdom concept. Costs a collection to manage in schema and UI,
   and makes "where is my kingdom?" — the first question the transparency contract asks
   — answerable only as a list, which weakens the metaphor at its root.

## Decision

Option 2: a single designated dev folder, scanned one level deep.

Inference was chosen originally to avoid persistence, and that trade looked good while
the root was merely a caption. It is a bad trade once the root is the thing the map
hangs from: the cost of a stored setting is one `app_settings` key, while the cost of
inference is that the kingdom's location is not a fact anyone stated and cannot be
corrected except by changing which projects exist.

Option 3 was rejected on the metaphor rather than the mechanics. "Kingdom" is singular
by construction; a list of roots is a workspace list wearing the word. Users with
scattered projects are served instead by REQ-KGD-011, which keeps outside projects
visible and usable — the case is handled without a second root. If that proves
insufficient in practice, multi-root deserves its own ADR rather than arriving by
increment.

Scanning one level only, and skipping dot-directories, is what makes the scan safe to
run unattended: it cannot descend into vendored dependencies, and it structurally cannot
pick up Phoenix's own worktrees and fixtures — the original symptom is now excluded by
the scan's shape rather than by a filter that a future directory could slip past.

The scan is additive. It never unregisters a project, because projects own
conversations, and a scan that could delete them would make changing the dev folder a
destructive act.

## Consequences

- **Positive:** The seat is a stated fact, stable against unrelated activity. Repos on
  disk appear without being opened first. Phoenix's own scaffolding cannot present
  itself as user projects. Changing the dev folder is non-destructive, so it is safe to
  experiment with.
- **Negative:** A setting now exists that can be wrong, missing, or stale — hence
  REQ-KGD-009's validation and missing-folder reporting. Users whose projects are not
  under one parent get a kingdom plus an out-of-kingdom set rather than one coherent
  map. Nested-repo layouts are not expressible as multiple lands.
- **Neutral:** Conversation creation still registers projects (REQ-PROJ-001); the scan
  is a second origin, not a replacement. A project can therefore be registered inside
  the dev folder but below its top level, which the containment rule reports as outside
  — deliberately, so what is shown as a land is exactly what the scan would produce.

## References

- ADR-032 — establishes the kingdom/land/house taxonomy this decision roots.
- `specs/kingdom/requirements.md` — REQ-KGD-002, 009, 010, 011.
- `specs/projects/requirements.md` — REQ-PROJ-000 (working-directory floor, reused for
  the dev folder), REQ-PROJ-001 (conversation-created projects).
- Code: `phoenix_ide::kingdom::scan_lands`, `phoenix_ide::api::kingdom`,
  `buildKingdom` in `ui/src/components/Kingdom/kingdomModel.ts`.
