# ADR-036: The sidebar is one grouped list, not a tree over a filtered list

- **Status:** Accepted
- **Date:** 2026-06-18
- **Affects:** REQ-PROJ-014, REQ-PROJ-019, REQ-KGD-006, REQ-KGD-007

## Context

The expanded sidebar stacks two views of overlapping facts. At the top, a kingdom
tree lists the seat, each land, and the *active houses* (taskmd entries) standing
in it. Beneath it, the conversation list shows conversations in recency order,
with Active/Archived lifecycle tabs.

The two are coupled by a project scope filter: clicking a land in the tree scopes
the list below to that project, persisted in `localStorage`. That coupling is the
problem. Nothing in the lower list announces that it is scoped, so a user who set
the filter days ago sees a sidebar that has quietly stopped showing most of their
work. Compensating machinery accumulated around it — an effect that clears the
filter when it would hide the routed conversation, another that clears it when
the project disappears server-side, and lifecycle counts that mean "in the
current scope" rather than "in total", which makes the Active/Archived tabs read
as project-relative in one moment and global in the next.

The two panels also present two different units — tasks above, conversations
below — for what the user experiences as one thing: work in flight.

## Options considered

1. **Keep both panels, label the scope loudly.** A persistent "scoped to X —
   clear" chip above the list. Cheapest, and it fixes the invisibility. It does
   not fix the two-panels-one-idea confusion, and it adds chrome to the surface
   that is already too busy.
2. **Keep the tree, drop the filter; make the tree navigation only.** The tree
   becomes a table of contents that scrolls the list. Two panels still show
   overlapping content, and scroll-linking between two lists of different units
   (tasks vs. conversations) has no obvious correspondence when a task has no
   conversation.
3. **Collapse to one list, grouped by kingdom then project.** One kingdom header
   naming the seat, then the conversation list partitioned under per-project
   headers. Active/Archived is the only filter and applies across all projects.

## Decision

Option 3. Grouping expresses the same structure the filter did — which project
work belongs to — without the property that made the filter hazardous: nothing is
hidden. A collapsed group is hidden *by an act the user just performed*, visible
as a collapsed header with its count, and is re-expanded automatically if the
route points inside it.

Removing the filter deletes its state, its persistence, and both compensating
effects; lifecycle counts become unambiguous because there is no scope for them
to be relative to. The kingdom is still named — one header row over the groups —
so the taxonomy's containment order (kingdom → land → house) still reads
top-to-bottom, and the header still reads from the shared `useKingdom` survey, so
REQ-KGD-006 holds.

## Consequences

- **Positive:** One list, one filter. "Where is my work?" has one answer, and no
  persisted state can make the sidebar lie about it. Counts mean one thing.
- **Positive:** Chains stay intact — grouping is applied after chain grouping, so
  a chain is filed whole under its root's project.
- **Negative:** The sidebar no longer lists *tasks without conversations*. Work
  that exists only as a taskmd file is visible on the map, not in the sidebar.
  This is the real loss, accepted because the sidebar's job is navigating to open
  work and an unstarted task has nothing to navigate to.
- **Negative:** Cross-surface hover from the sidebar now addresses a land only;
  house-level hover linking exists on the map alone.
- **Neutral:** With many projects the list is longer than a scoped one was.
  Sticky group headers and collapse absorb this; if it stops scaling, the answer
  is group ordering by activity, not a return to scoping.

## References

- ADR-032 (product taxonomy is kingdom / land / house) — the vocabulary the
  header and group rows use.
- `groupSidebarItemsByProject`, `KingdomSidebarHeader`, `ConversationList`
  (`groupByProject`).
- `specs/projects/requirements.md` REQ-PROJ-014, REQ-PROJ-019;
  `specs/kingdom/requirements.md` REQ-KGD-006, REQ-KGD-007.
