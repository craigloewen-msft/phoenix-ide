# Kingdom -- Executive Summary

## Requirements Summary

Kingdom IDE names its workspace with one three-noun taxonomy: a **kingdom** (the
whole workspace, rooted at a dev folder the user designates), the **lands** it
holds (one per dev project / git repo, discovered as the repositories directly
inside that folder), and the **houses** standing in each land (one per task,
appearance driven by task status). Every user-facing surface uses these words;
internal identifiers keep the `phoenix` naming.

The kingdom is the *ground* of the new-work surface: a full-bleed map with the
composer floating over it, interactive around the card so selecting a land sets
the working directory and selecting a house also seeds the draft. The sidebar
presents the same model as text -- a kingdom header naming the seat, then the
task list grouped into collapsible lands -- reading from the same survey rather
than fetching its own.

## Technical Summary

`kingdomModel.ts` is the pure core: `commonAncestor` (segment-wise, so
`/home/dev/api` cannot swallow `/home/dev/api-client`), `houseStateForStatus`,
and `buildKingdom`, which lays lands out on an isometric grid and gives each
house a kingdom-unique `uid` (task ids collide across lands). `buildKingdom`
takes the designated root and uses it verbatim; `commonAncestor` now serves only
as the pre-designation fallback. It is React- and DOM-free, which is what makes
the layout directly assertable.

The root itself lives server-side under the `kingdom_root` key in `app_settings`,
behind `GET`/`PUT /api/kingdom/root` and `POST /api/kingdom/rescan`
(`api::kingdom`). `PUT` validates through `validate_conversation_cwd`, so the dev
folder inherits the REQ-PROJ-000 floor, then scans. `kingdom::scan_lands` reads
one level of children, admits any directory holding a `.git` entry, and skips
dot-directories -- which is what keeps `.phoenix/worktrees` and the seeded QA
fixtures out of the land list structurally rather than by filter. Registration is
additive; projects outside the root are returned separately as `outside`.

`useKingdom` performs the survey: one kingdom-root read supplying both the seat
and the lands, then a per-project task fan-out settled independently so one
unreadable `tasks/` directory marks that land `unsurveyed` instead of blanking
the map. Both `KingdomMap` and `KingdomSidebarHeader` consume this one hook.

Cross-surface hover linking travels as a DOM custom event
(`kingdomHighlight.ts`) rather than context: hover is high-frequency and
transient, and an event costs nothing when the map is not mounted.

`KingdomMap` renders SVG under a `useCamera` pan/zoom transform, re-fitting when
the kingdom's extent changes shape or the viewport resizes -- not on every task
poll. On the new-conversation page it sits in an absolutely-positioned layer
behind `.new-conv-main`; the scrim and the composer card are the only
pointer-capturing things above it.

## Requirement Coverage

| Requirement | Surface | Verification |
| --- | --- | --- |
| REQ-KGD-001 One vocabulary | UI prose, product name, logo | Reviewed at authoring; no automated check |
| REQ-KGD-002 Designated dev folder roots the kingdom | `api::kingdom::get_root`/`set_root`, `buildKingdom`, `DevFolderChooser` | `kingdomModel.test.ts` |
| REQ-KGD-003 Kingdom-unique house identity | `House.uid`, `KingdomMap` | `kingdomModel.test.ts` |
| REQ-KGD-004 Unreadable is not empty | `useKingdom` unsurveyed set, `LandPlot` | Settled-per-project fan-out; no automated check |
| REQ-KGD-005 Kingdom as ground | `NewConversationPage`, `.new-conv-kingdom-bg` | `NewConversationPage.kingdom.test.tsx` |
| REQ-KGD-006 Read once | `useKingdom` shared by map and sidebar | Structural: single hook, no automated check |
| REQ-KGD-007 Cross-surface hover | `kingdomHighlight`, `KingdomMap`, sidebar project group headers | No automated check |
| REQ-KGD-008 New work without reload | `KingdomMap` fresh-uid diff, focus refresh | No automated check |
| REQ-KGD-009 Dev folder validated | `api::kingdom::set_root` via `validate_conversation_cwd` | `conversation_cwd` tests (shared floor) |
| REQ-KGD-010 Top-level repos are lands | `kingdom::scan_lands` | `kingdom::tests` |
| REQ-KGD-011 Outside projects shown, not dropped | `api::kingdom::is_land_of`, `KingdomMap` outside stat | `api::kingdom::tests` |

## Known Gaps

- The vocabulary rule (REQ-KGD-001) is enforced by review only. A lint over
  user-facing strings would catch drift earlier but does not exist.
- Sidebar project groups do not surface the `unsurveyed` distinction the map
  draws; a land whose tasks failed to read presents there as a land with no
  conversations.
- The sidebar names lands but not individual houses, so hover linking from the
  sidebar addresses a land only; house-level linking exists on the map alone.
- Houses are read per project on survey; there is no push channel, so a task
  created while the tab is focused appears on the next window-focus refresh.
- Rescanning is manual. A repository cloned into the dev folder appears only
  after the user rescans or reloads; there is no filesystem watch.
- The out-of-kingdom set is reported as a count with the paths in a tooltip.
  There is no surface for acting on those projects individually.
