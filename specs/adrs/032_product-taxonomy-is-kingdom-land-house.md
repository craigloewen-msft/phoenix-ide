# ADR-032: The product is a Kingdom, and its taxonomy is Kingdom / Land / House

- **Status:** Accepted
- **Date:** 2026-08-22
- **Affects:** REQ-KGD-001 through REQ-KGD-008; user-facing prose across every surface

## Context

The product presents a flat list of conversations over a flat list of project
directories. Nothing in the interface communicates that the user is accumulating
something: a project with twenty finished tasks looks exactly like a project with
none, and the relationship between "the folder I picked", "the repos inside it",
and "the tasks running in those repos" exists only in the user's head.

The product name has also just changed once (Phoenix to TheDome), so the cost and
blast radius of a rename are known: user-facing prose is cheap to change, and
internal identifiers are not worth touching.

An isometric map of projects-as-territories and tasks-as-buildings already exists
as a panel on the new-conversation page. The open question is whether that map is
a decorative extra or the organising idea of the product — and if the latter, what
the words are, and what binds future features to them.

## Options considered

1. **Keep the neutral vocabulary (workspace / project / task), map stays a panel.**
   No rename, no risk, no learning cost. But the map remains an ornament competing
   with the real UI for space, and the accumulation the user is building stays
   invisible. This is the status quo, and it is what prompted the question.

2. **Adopt the metaphor for the map only.** The map says "land" and "house"; the
   sidebar and composer keep saying "project" and "task". Cheapest path to the
   visual, but it means two names for one thing on adjacent surfaces — the user has
   to hold a translation table, and every new feature has to pick a side.

3. **Adopt the metaphor as the product's governing taxonomy.** Rename the product
   to Kingdom IDE, define exactly three nouns, apply them to all user-facing prose,
   and make the map the ground of the new-work surface rather than a panel on it.
   Highest commitment: the vocabulary must hold for features not yet designed, and
   a concept that does not fit the three nouns becomes a design problem rather than
   a naming one.

4. **Rename internals to match (crates, types, CSS classes, storage keys, routes).**
   Considered and rejected as part of option 3's scope: a large mechanical diff plus
   a storage/route migration, buying no communicative gain, since users never see
   these strings.

## Decision

Option 3, with option 4 explicitly excluded.

The taxonomy is exactly three nouns in strict containment order: a **Kingdom**
contains **Lands**, and a Land holds **Houses**. Each maps to something that
already exists in the data — kingdom to the common-ancestor directory of the
registered projects, land to a project, house to a task — so the metaphor is a
renaming of the real model rather than a second model layered over it.

The kingdom root is *derived*, not configured. A configured root would be a
setting to persist, migrate, and get wrong; deriving it as the deepest common
ancestor makes it follow the user automatically as they add projects, at the price
of moving when they add a project outside the current ancestor.

Three nouns rather than more is the load-bearing constraint. A vocabulary that
grows a noun per feature communicates no better than no vocabulary at all, so
REQ-KGD-001 routes a fourth noun through an ADR: extending the taxonomy is a
design decision, deliberately more expensive than a naming choice.

The map becomes the *ground* of the new-work surface with the composer floating
over it, because choosing where to work precedes saying what to work on, and a
background states that ordering structurally where a panel merely implies it. The
map stays interactive around the composer so it remains a way into work rather
than a picture of it.

## Consequences

- **Positive:** One vocabulary across map, sidebar, and composer, so there is no
  translation table for the user to hold. Accumulated work becomes visible: a land
  dense with settled houses reads as a history at a glance. New features get a
  ready-made place to live, and a forcing question when they do not fit.
- **Positive:** No new persistence, table, or endpoint — the kingdom is a view over
  projects and tasks that already exist, so it cannot drift from them.
- **Negative:** The metaphor must hold for concepts not yet designed. Something
  genuinely unlike a place or a building (a cross-project query, an account
  setting) will strain it, and the ADR escape hatch is the pressure valve.
- **Negative:** Internal identifiers now diverge from the product name — code says
  `phoenix`, the UI says Kingdom. This is a deliberate, permanent, second layer of
  naming that new contributors must be told about.
- **Negative:** The derived kingdom root moves when a project is registered outside
  the current ancestor, which can make the kingdom header jump to a much shallower
  directory without the user having asked for anything.
- **Neutral:** The rename is the second the product has taken. Prose-only renames
  are cheap enough to repeat; this ADR does not promise there will not be a third.

## References

- ADR-031 (The Dome), whose product naming this replaces at the user-facing layer.
  The Dome remains the name of the per-project sandbox mechanism.
- ADR-037 refines this decision: a House is redefined from a task to a file, and
  District is added for a folder.
- `specs/kingdom/requirements.md` — the taxonomy as a standing contract.
- Code: `buildKingdom`, `commonAncestor`, `houseStateForStatus`, `useKingdom`,
  `KingdomMap`, `KingdomSidebarTree`, `emitKingdomHighlight`.
