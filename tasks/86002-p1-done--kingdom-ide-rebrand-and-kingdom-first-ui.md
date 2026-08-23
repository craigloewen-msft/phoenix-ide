# Kingdom IDE: rebrand, write down the philosophy, and make the Kingdom the primary surface

Rename the product to **Kingdom IDE**, record its governing metaphor somewhere
agents will actually read, and promote the existing Kingdom map from a card on
the new-conversation page to the *background* of that page — with the composer
floating over it. Then re-cut the sidebar so its vocabulary and grouping match
the metaphor.

## The metaphor (the thing being written down)

| Domain concept | Metaphor | Real data today |
|---|---|---|
| The whole workspace | **Kingdom** | common-ancestor directory of every registered project (`kingdomModel.commonAncestor`) |
| One dev project | **Land** (a territory) | one `Project` row / git repo root |
| One task in a project | **House** | one `TaskEntry`; state from taskmd status (`houseStateForStatus`) |

A house is *built* by work: `foundation` (ready/brainstorming), `lit`
(in-progress), `halted` (blocked), `settled` (done/wont-do). The user is
building a kingdom; every feature we add should be expressible as something
that happens to a land or a house.

## Current state (verified)

- `ui/src/components/Kingdom/` already exists: `kingdomModel.ts` (pure, tested),
  `useKingdom.ts`, `KingdomMap.tsx`, `LandPlot.tsx`, `HouseSprite.tsx`,
  `useCamera.ts`, `kingdomHighlight.ts`, `Kingdom.css`.
- `NewConversationPage.tsx` renders `<section className="new-conv-kingdom desktop-only">`
  *above* the composer card, inside the scrolling `.new-conv-main`.
- `Sidebar.tsx` shows a flat "Projects" tab strip plus an Active/Archived
  conversation list; it already emits kingdom highlights on project hover.
- Product name is currently "TheDome" (rebrand precedent: commit `0f129453`).

## Scope

### 1. Rebrand to Kingdom IDE

Follow the `0f129453` precedent exactly: rename **user-facing prose only** —
product name, `ui/index.html` `<title>`, sidebar brand text + logo, the agent
message sender label, login page title, and served backend strings
(`codex_login.rs` HTML, `phoenix-tls` CA common names, `phoenix-mcp` OAuth
`client_name`, `llm_language.rs` reviewer prompt, crate doc headers).

Explicitly **not** renamed: crate names, type names, CSS classes, localStorage
keys, API paths, `phoenix-client.py`, the `phoenix-*` identifiers throughout.
That churn carries migration cost and buys nothing.

- New logo asset `ui/public/kingdom.svg` (keep or retire `dome.svg` accordingly).
- `clippy.toml` doc-valid-idents: drop `TheDome` if no longer referenced.
- Update `AGENTS.md` / `README.md` product naming where it appears.

### 2. Write the philosophy down for agents

Create `specs/kingdom/requirements.md` + `specs/kingdom/executive.md` (spEARS
v2; no `design.md`). `requirements.md` states the taxonomy as timeless fact:
Kingdom → Land → House, what each maps to in real data, and the naming rule for
future features ("a new surface names itself in kingdom terms or explains why it
cannot"). Add an ADR under `specs/adrs/` recording the rebrand + metaphor
decision and its consequences, and index it in `specs/adrs/README.md`.

Add a short pointer in `AGENTS.md` under *Constraints on the artifact* so agents
hit the vocabulary without hunting: one paragraph + link, not a copy of the spec
(duplicated prose diverges).

No Allium spec — this is vocabulary and a view, not a lifecycle.

### 3. Kingdom map as the new-chat background

- Move `<KingdomMap>` out of the `.new-conv-main` flow into a fixed/absolute
  full-bleed layer behind the page content, filling the desktop main pane.
- The composer card floats over it: raised surface, backdrop blur or scrim so
  text stays legible against the map, centred and width-capped as today.
- Map stays interactive around the card — clicking a land still sets cwd,
  clicking a house still seeds the draft. The card must not swallow map pans;
  pointer handling at the boundary needs to be deliberate.
- Keep `useCamera` fit-to-view working against the new (larger) viewport, and
  re-fit on resize.
- Mobile is unchanged (`desktop-only`); the fallback when there are zero
  projects must still read as an empty kingdom, not a broken page.
- Scroll ownership: `.new-conv-main` currently carries `data-app-scroll-owner`.
  The background layer must not become a second scroll container.

### 4. Sidebar reflects the taxonomy

Replace the flat project tab strip with a **Kingdom → Land → House** tree:

- Header names the kingdom (the common-ancestor dir, e.g. `~/dev`), reusing
  `useKingdom()`'s `seat` so there is one derivation, not two.
- Each land is a collapsible group labelled with the disambiguated project label,
  showing its active houses (in-progress / blocked tasks) and the conversations
  working them. Selecting a land keeps today's project-scoping behaviour.
- Preserve existing behaviour: Active/Archived lifecycle tabs, hover→map
  highlight (`emitKingdomHighlight`, both `land` and `house` kinds), collapsed
  rail mode, resize via `--sidebar-pane-width`.
- Reuse `useKingdom` rather than re-fetching tasks per project a second time —
  two fetch paths for the same data is a parallel representation.

## Tests

Minimal, behaviour-level only:

- Sidebar: renders lands grouped under the kingdom with their active houses, and
  hovering a house emits the house-scoped highlight (guards the uid-vs-taskId
  cross-land bug `kingdomModel` already calls out).
- NewConversationPage: clicking a land in the background map still sets the
  composer cwd — i.e. the map stayed interactive after moving behind the card.

No new tests for renamed strings; `./dev.py check` covers the rest.

## Out of scope

- Renaming crates, DB tables, API routes, or storage keys.
- New backend endpoints — the Kingdom is derived from data that already exists.
- Any change to task/`taskmd` semantics.

## Verification

`./dev.py check`, then visual QA of the new-chat page at desktop and narrow
widths and of the sidebar in expanded + collapsed modes.
