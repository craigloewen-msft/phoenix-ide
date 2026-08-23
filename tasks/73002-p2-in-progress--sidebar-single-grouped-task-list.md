# Sidebar: one list, grouped by kingdom → project

## Problem

The expanded sidebar currently stacks two competing views of the same facts:

1. `KingdomSidebarTree` — a seat row plus per-land rows with *active houses* underneath (derived from `useKingdom`: projects + taskmd entries), which doubles as a **project scope filter**.
2. `ConversationList` (`sidebarMode`) — the flat recency-ordered conversation list, filtered by that scope, with the Active/Archived lifecycle tabs above it.

Two lists of overlapping things, one of which silently re-scopes the other. Users read it as two unrelated panels and lose track of which filter is in effect.

## Goal

One list in the expanded sidebar: the conversation list as it is today, but **sorted and grouped by kingdom, then project**. Active/Archived remains the only filter and applies across *all* projects.

Decisions taken with the user:

- **The project scope filter is removed entirely.** No `activeProjectId` state, no `phoenix:sidebar-project-filter` persistence, no scoped counts, no "reveal active conversation by clearing the filter" effect.
- **One kingdom header row at the top** (`Kingdom · <seat dir name>`, full path as tooltip), then project group headers beneath it.

## Scope

### `ui/src/components/Sidebar.tsx`
- Delete `KingdomSidebarTree` usage, `PROJECT_FILTER_KEY`, `activeProjectId` / `setActiveProjectId`, the stale-filter cleanup effect, `filteredConversations` / `filteredArchivedConversations`, `projectLabels` / `activeProjectLabel`, and the `lastProjectFilterRevealSlugRef` effect.
- Keep the `projects` fetch only if the grouped list needs labels (see below); otherwise drop it and `projectsLoaded` with it.
- Keep the Active/Archived lifecycle tabs; counts become whole-list counts (`conversations.length` / `archivedConversations.length`).
- Keep the archive-reveal effect (`lastArchiveRevealSlugRef`) — it still matters, since opening an archived conversation must flip the tab.
- Pass the full lists to `ConversationList` plus the new grouping opt-in.

### Grouping in the list
- Add a `groupByProject` (sidebar-only) mode to `ConversationList`, or a thin wrapper that partitions `SidebarItem[]` by `project_id` before rendering. Grouping must happen **after** `computeChainRoots` / `groupConversationsForSidebar` so chains stay intact; a chain is assigned to its root's project.
- Group order: by project label, ascending; conversations with no `project_id` land in a trailing "Unassigned" group. Within a group, preserve existing recency order.
- Group header: disambiguated project label (`getDisambiguatedPathLabels`) + count, collapsible, with the existing `emitKingdomHighlight({ kind: 'land', projectId })` hover linkage preserved so REQ-KGD-007 still holds.
- Empty state stays for a wholly empty list; `emptyScopeLabel` becomes dead and should be removed if the non-sidebar list doesn't use it.

### Kingdom header
- A single row above the groups showing `Kingdom` + seat directory name + total count. The seat comes from `useKingdom().kingdom.seat`. Keep the existing `seatLabel` helper (move it out of `KingdomSidebarTree`).

### Deletions
- `components/Kingdom/KingdomSidebarTree.tsx`, its CSS, and `KingdomSidebarTree.test.tsx` — unless the kingdom header row is cleanest as a slimmed-down version of it, in which case rename to `KingdomSidebarHeader` and strip the land/house tree.
- `ui/src/fixtures/sidebar/renderFixture.tsx` and `index.css` references need updating either way.

## Specs

`specs/kingdom/requirements.md` REQ-KGD-006 (kingdom read once) and REQ-KGD-007 (sidebar↔map hover) both name the sidebar; REQ-KGD-007's sidebar half moves from house rows to project group headers (conversation rows already emit house highlights). Update `specs/kingdom/executive.md`'s surface/verification table rows that cite `KingdomSidebarTree`. If the map remains the only place a *house* is listed in the sidebar-free sense, say so in requirements rather than leaving the old wording.

## Tests

- Replace `Sidebar — active conversation project filter` in `Sidebar.test.tsx` (it tests behaviour being removed) with one test asserting the grouped rendering: conversations from two projects appear under their respective project headers, and both are visible with no scoping applied.
- One test that the Archived tab shows archived conversations from *all* projects, grouped the same way.
- Reuse/trim `KingdomSidebarTree.test.tsx` coverage that still applies to the kingdom header row (seat label from path); drop the rest.

## Verification

`./dev.py check`, plus a visual pass in the running UI with ≥2 projects seeded, checking: group ordering, collapse, Active/Archived switch, hover linkage to the map, and the collapsed-sidebar rail (unchanged).
