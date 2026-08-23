# Kingdom: districts and overlapping claims

Give position on the Kingdom map meaning, and surface when two live tasks are
building on the same ground.

## Problem

Today a house's position on the map carries no information:

```ts
// ui/src/components/Kingdom/kingdomModel.ts, buildKingdom()
house.gx = i % cols;
house.gy = Math.floor(i / cols);
```

Houses are packed in `(state, taskId)` sort order. Position -- the highest-
bandwidth channel a map has -- is spent on nothing. The map can show *what* is
urgent and *what* is moving, but not *where* in the codebase any of it happens,
and it cannot show that two active tasks are editing the same files.

The underlying truth the map should convey: **a task is not built on the land,
it is built on a survey of the land taken at a moment in time.** Two tasks hold
different surveys. When their claims overlap, that is a fact the user needs
before both land.

## Approach

Extend the existing metaphor rather than inventing a parallel one:

| Metaphor | Reality | Source |
|---|---|---|
| Land | project / repo | exists today |
| **District** | top-level code area (`ui/src`, `crates/phoenix-ide`) | `git ls-tree -r` |
| **Terrain wear** | churn -- worn paths where work happens | `git log --name-only` |
| House | task | exists today |
| **House location** | district the task's changed files fall in | `git diff --name-only` |
| **Overlapping claim** | two live tasks touching the same file | set intersection |

Single view. This replaces the current layout inside the existing embedded
`KingdomMap` on `NewConversationPage` -- no new route, no second map component.
Bulldozing the current land-interior layout is expected and fine.

## Backend

One new endpoint, `GET /api/kingdom/survey?cwd=<project>`, returning:

- **districts**: partition of tracked paths. Depth-1, except `crates/` and `ui/`
  which split at depth-2 (they are the workspace roots -- `crates/` alone would
  collapse 11 crates into one district). Verified: this yields ~28 districts on
  this repo, a legible map.
- **weight per district**: churn = distinct files touched in the last N commits
  (start N=200). **Not raw file count.** Raw count would make `tasks/` (944
  files) the largest district on the map, dwarfing every crate -- a broken map.
  By churn, `ui/src` and `crates/phoenix-ide` dominate, which matches reality.
- **claims**: for each *live* work-scope, the set of changed paths, reduced to
  district hit-counts plus the raw path set for intersection.

### Cost -- the part to get right

Do **not** reuse `git_ops::review::list_changed_files` for this. It calls
`current_blob_sha` per changed file, which shells out to `git hash-object -w`
-- one subprocess per file, and it *writes objects into the object store*.
That is appropriate for a review manifest and far too heavy for a polled map.

Add a lightweight sibling in `git_ops/review.rs` that reuses the existing
`review_comparator` + `merge_base` helpers and runs a single
`git diff --name-only <merge-base>` per live scope. Measured on this repo:
`git ls-tree -r` is ~3ms and `git log --name-only -200` is ~12ms.

Cache district/churn by resolved commit SHA, mirroring the existing pattern in
`resolution_root.rs::tree_listing_cache` (a tree is immutable per commit, so
SHA-keyed caching is exactly right). Claims are working-tree state and must
**not** be SHA-cached.

Scope is naturally small: **4 `in-progress` tasks** on this repo, not 400.

## Frontend

- `kingdomModel.ts` -- lay out districts within a land; place a house in the
  district holding most of its changed files.
- Cross-cutting houses (changes spread across districts) sit on the district
  boundary rather than being forced into one -- the split is the honest
  depiction, same instinct as the existing `foundation` treatment.
- `useKingdom.ts` -- fetch the survey alongside tasks, settled independently.
  A failed survey must degrade to today's packed layout, not blank the map.
  This mirrors the existing per-land `unsurveyed` handling.
- Terrain wear uses a **ground-texture** channel (density/tone), **not**
  elevation -- building height already encodes priority and the two would
  collide visually.
- Overlapping claims: a visible contested marker between the two houses, plus
  the shared file count on hover.

### Unplaced tasks

~145 `ready` tasks have no changed files and therefore **cannot** be placed.
Do not infer a district from task-body text -- that fabricates a fact the system
does not know. Render them as foundations in a staging strip at the land's
edge, and let a house claim its plot when work begins.

The ~750 `done` tasks are not placed either: their worktrees are gone. Churn-
weighted terrain *is* the accumulated record of that finished work -- no
per-task archaeology.

## Constraints

- **REQ-WL-003** forbids commits-ahead/behind as a branch health signal. This
  task deliberately excludes survey-drift/staleness, so it stays clear of that
  rule. Do not add a "N commits behind" readout while implementing this.
- Phoenix stores `base_branch` as a name but never the base SHA at worktree
  creation, so drift is not computable today anyway. Out of scope here.

## Verification

- Two live conversations with an overlapping changed-file set produce a
  contested marker; disjoint sets do not. This is the one behaviour a user
  depends on that nothing else in Phoenix reports -- worth a test at the
  district/claim-reduction level in `kingdomModel.test.ts`.
- Survey endpoint failure falls back to the current layout with the map intact.
- No new spec (deferred by decision). The Kingdom has no `specs/` entry at all;
  if the encoding grows past this slice, revisit that.
