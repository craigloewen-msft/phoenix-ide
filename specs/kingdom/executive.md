# Kingdom -- Executive Summary

## Requirements Summary

Kingdom IDE names its workspace with one four-noun taxonomy of places: a
**kingdom** (the whole workspace, rooted at a dev folder the user designates),
the **lands** it holds (one per dev project / git repo, discovered as the
repositories directly inside that folder), the **districts** in each land (its
folders, nested as they are on disk), and the **houses** standing in them (its
files, sized by their bytes). Things that act keep their plain names: an agent is
an agent, a task is a task. Internal identifiers keep the `phoenix` naming.

The kingdom is the *ground* of the new-work surface: a full-bleed map with the
composer floating over it. Selecting a land sets the working directory and opens
its city; selecting a district or house also inserts a path reference into the
draft. Each agent with its own worktree hovers over the files it has changed, and
clicking it lists them.

The map shows observed effects only. Phoenix does not store what an agent intends
to touch, and the map does not guess.

## Technical Summary

`kingdomModel.ts` is the kingdom-level pure core: `commonAncestor` (segment-wise,
so `/home/dev/api` cannot swallow `/home/dev/api-client`) and `buildKingdom`,
which packs uniformly-sized land plots on an isometric grid. Land plots are a
fixed size because a land's real magnitude is its file count, which is known only
after surveying it -- and surveying every land to lay out the kingdom would pay
for geometry that is never drawn.

`cityModel.ts` is the land-level pure core: `buildCity` folds a flat path list
into a district tree, measures each district bottom-up, then places it top-down.
Packing is shelf-based over several candidate widths, scored on `cols + rows`
because that is what the isometric bounding box scales with. `houseHeight` is
log-scaled and clamped, so a generated lockfile cannot flatten the rest of the
skyline. `detailLevelForScale` and `cullHouses` bound how much geometry exists;
`agentAnchor` resolves an agent's changed paths to a position, falling back to the
deepest existing ancestor district for a file that does not stand in the tree.
Both modules are React- and DOM-free, which is what makes the layout directly
assertable.

The root lives server-side under the `kingdom_root` key in `app_settings`, behind
`GET`/`PUT /api/kingdom/root` and `POST /api/kingdom/rescan` (`api::kingdom`).
`PUT` validates through `validate_conversation_cwd`, so the dev folder inherits
the REQ-PROJ-000 floor. `kingdom::scan_lands` reads one level of children, admits
any directory holding a `.git` entry, and skips dot-directories -- which is what
keeps `.phoenix/worktrees` and the seeded QA fixtures out of the land list
structurally rather than by filter.

`api::kingdom::land_city` surveys one land with a gitignore-aware `ignore` walk,
returning a flat entry list capped at 20k. `LandCityResponse` is a three-variant
sum -- `Surveyed`, `Partial`, `Unreadable` -- so a truncated city cannot be
mistaken for a small one.

`useKingdom` reads the root and its lands; `useCity` surveys one land on demand.
`useCityAgents` reads every in-land conversation's worktree git status once, then
polls only those mid-turn: a finished agent's changes still matter but its
worktree is static. Only conversations with their own worktree are drawn over the
city, since a direct-mode conversation shares the land's directory with the user's
editor and its changes are not attributable.

Cross-surface hover linking travels as a DOM custom event (`kingdomHighlight.ts`)
rather than context: hover is high-frequency and transient, and an event costs
nothing when the map is not mounted.

`KingdomMap` renders SVG under a `useCamera` pan/zoom transform, re-fitting when
the view's extent changes shape or the viewport resizes. Lands are also listed as
chips in the map chrome, because the composer covers the middle of the map where a
centred plot's natural click target sits.

## Requirement Coverage

| Requirement | Surface | Verification |
| --- | --- | --- |
| REQ-KGD-001 One vocabulary | UI prose, product name, logo | Reviewed at authoring; no automated check |
| REQ-KGD-002 Designated dev folder roots the kingdom | `api::kingdom::get_root`/`set_root`, `buildKingdom`, `DevFolderChooser` | `kingdomModel.test.ts` |
| REQ-KGD-003 Kingdom-unique house identity | `CityHouse.uid` | `cityModel.test.ts` |
| REQ-KGD-004 Unreadable is not empty | `LandCityResponse` variants, `City.truncated`/`unreadable` | `api::kingdom::tests`, `cityModel.test.ts` |
| REQ-KGD-005 Kingdom as ground | `NewConversationPage`, `.new-conv-kingdom-bg`, `kingdom__lands` chips | `NewConversationPage.kingdom.test.tsx` |
| REQ-KGD-006 Read once | `KingdomMap` owns the conversation read and passes it down | Structural: single fetch, no automated check |
| REQ-KGD-007 Cross-surface hover | `kingdomHighlight`, `CityView` focus paths, sidebar project groups | No automated check |
| REQ-KGD-008 New work without reload | `useCityAgents` poll, focus refresh | No automated check |
| REQ-KGD-009 Dev folder validated | `api::kingdom::set_root` via `validate_conversation_cwd` | `conversation_cwd` tests (shared floor) |
| REQ-KGD-010 Top-level repos are lands | `kingdom::scan_lands` | `kingdom::tests` |
| REQ-KGD-011 Outside projects shown, not dropped | `api::kingdom::is_land_of`, `KingdomMap` outside stat | `api::kingdom::tests` |
| REQ-KGD-012 Land drawn as a city | `api::kingdom::survey_land`, `cityModel::buildCity` | `api::kingdom::tests`, `cityModel.test.ts` |
| REQ-KGD-013 Detail bounded by legibility | `detailLevelForScale`, `cullHouses` | `cityModel.test.ts` |
| REQ-KGD-014 Agent shown over its files | `useCityAgents`, `agentAnchor`, `AgentMarker`, `AgentPanel` | `cityModel.test.ts` (anchoring); marker rendering unverified |
| REQ-KGD-015 Effects, not intentions | `CityAgent` carries only observed paths | Structural: no intent field exists |

## Known Gaps

- The vocabulary rule (REQ-KGD-001) is enforced by review only. A lint over
  user-facing strings would catch drift earlier but does not exist.
- Files an agent has *read* rather than changed are not marked. `HouseAgentMark`
  carries a `touched` variant and the styling exists, but nothing populates it:
  extracting tool-call paths from persisted message content needs an endpoint that
  has not been built.
- A direct-mode agent is counted on its land but never drawn over the city, so a
  user working without worktrees sees agent counts and no city markers.
- Agent effects are polled, not pushed. A change lands within one poll interval
  rather than immediately.
- Rescanning is manual. A repository cloned into the dev folder appears only after
  the user rescans or reloads; there is no filesystem watch.
- A land's city is re-surveyed only on entry, so a file created while its city is
  open does not appear until the land is re-entered.
- The out-of-kingdom set is reported as a count with the paths in a tooltip. There
  is no surface for acting on those projects individually.
- The map is desktop-only; the mobile new-conversation surface has no kingdom.
