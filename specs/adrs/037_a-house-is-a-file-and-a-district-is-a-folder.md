# ADR-037: A House is a file, and a District is a folder

- **Status:** Accepted
- **Date:** 2026-08-23
- **Affects:** REQ-KGD-001, REQ-KGD-003, REQ-KGD-004, REQ-KGD-005, REQ-KGD-008,
  REQ-KGD-012 through REQ-KGD-015

## Context

ADR-032 fixed the product vocabulary at three nouns — Kingdom, Land, House — and
mapped House to a task. REQ-KGD-001 routes any fourth noun through an ADR, so
changing what the map shows is a design decision rather than a rendering choice.

The map as built shows tasks. The sidebar also shows tasks, in a list, with more
detail and less ambiguity. So the map's whole content is a second, worse rendering
of something the user can already read — which makes it decoration competing for
the first screen of the application.

Meanwhile the question the product exists to answer has no surface at all: *what
are my agents doing to my code right now?* An agent's effect on a repository is
felt as files changed. A user running several agents at once has no way to see
where in the codebase they are working, whether two of them are converging on the
same file, or which parts of the tree are untouched. That information exists — it
is in each conversation's worktree git status — and nothing draws it.

A further strain: House-as-task is already the weaker reading of the metaphor. A
house is a structure that stands; the map's own `settled` state means a *finished
task*, which leaves no building behind. The thing in a repository that actually
persists, accumulates, and can be pointed at is the file.

The filesystem is also a hierarchy deeper than two levels — this repository nests
six deep — and the taxonomy has exactly one container below Kingdom. Nothing in
the vocabulary can express a folder.

## Options considered

1. **Keep House = task; add no nouns.** Preserves ADR-032 verbatim and costs
   nothing today. But it leaves the map duplicating the sidebar, leaves the
   agent-to-file question unanswered, and means the most valuable thing the
   product could show has nowhere to live. This is the status quo, and it is what
   prompted the question.

2. **Keep House = task; add Tower for a file and District for a folder.** No
   redefinition, so no existing prose changes meaning. But it puts two kinds of
   structure on the same ground with no containment relationship between them — a
   task-house and a file-tower would sit side by side meaning entirely different
   things — and it grows the vocabulary from three nouns to five. ADR-032's
   load-bearing constraint was that a vocabulary growing a noun per feature
   communicates no better than no vocabulary at all.

3. **Redefine House = file; add District = folder; tasks and agents keep plain
   names.** Four place-nouns in strict containment order, mirroring the filesystem
   exactly. Costs a redefinition of an accepted term and the removal of the
   house-state vocabulary that encodes task status.

4. **Replace the metaphor entirely with a literal file-tree visualisation.**
   Honest and cheap to explain, but discards ADR-032's finding that the
   accumulation a user builds should be *visible* — and a tree view already exists
   in the file explorer.

## Decision

Option 3.

**A House is a file.** This is a redefinition of an existing noun, not a fourth
noun. It resolves the strain ADR-032 left behind: a house is a structure that
stands in a land, and a file is the thing in a repository that actually stands.
Work ceases to be a building and becomes what it always was — something that acts
*on* the buildings.

**A District is a folder**, and districts nest because folders do. This is the one
genuinely new noun, and it is justified by the containment order becoming
structurally true rather than analogical: Kingdom > Land > District > House is the
filesystem, not a picture of it. A metaphor whose containment matches the domain's
containment needs no translation table, which is the property ADR-032 was buying.

**The taxonomy governs places, not actors or work.** ADR-032's REQ-KGD-001 binds
"a place, a container, or a unit of work"; this narrows it to places and
containers. *Task* and *agent* keep their plain names. Renaming the actors would
grow the vocabulary to six nouns to describe things the user already has words
for, and the cost of a metaphor is paid per noun while the benefit accrues only
where the metaphor does real work — here, in expressing containment.

**Tasks leave the map.** A task appears only through the agent working it. The
sidebar remains the place to read tasks as a list, which it does better. This is
the point of the change: the map stops duplicating a surface that exists and
starts showing one that does not.

**Agents are shown by their effects, not their intentions.** An agent renders over
the city and marks the files it has actually changed. Phoenix does not store what
an agent *plans* to touch, and inferring it from prose would put speculation on
the same canvas as fact with no structural way to tell them apart. Until an agent
can declare its targets, the map shows only what is true.

## Consequences

- **Positive:** The map answers a question no other surface answers — where in the
  codebase each agent is working. Two agents converging on one file becomes
  visible rather than something discovered at merge time.
- **Positive:** Containment is structurally true, so the metaphor stops needing
  defence. "Which district is that house in" has exactly one answer, and it is the
  file's directory.
- **Positive:** The map's content no longer duplicates the sidebar's, so the two
  surfaces stop competing to be the place you read tasks.
- **Negative:** "House" changes meaning. Prose, and the reader's memory, carry the
  old sense for a while. The house-state vocabulary
  (`lit`/`settled`/`halted`/`foundation`) is retired with it — accumulated
  finished work is no longer visible as a dense settlement, which was a real thing
  ADR-032 bought and this gives back.
- **Negative:** The vocabulary grows from three place-nouns to four. ADR-032's
  constraint is weakened by exactly one, and the next such request has an easier
  precedent to cite. The mitigation is that this noun buys structural truth rather
  than a name for a feature, which is the bar the next one must also clear.
- **Negative:** A city of files is far more geometry than a plot of tasks, so the
  map acquires a rendering budget and a level-of-detail mechanism it did not need
  before. Scale becomes a permanent design constraint on this surface.
- **Neutral:** The kingdom-level view is unchanged — lands are still plots. The new
  structure appears only when zoomed into a land, so the first-glance composition
  of the new-work surface is preserved.
- **Neutral:** Internal identifiers keep their existing naming per ADR-032 option
  4, which remains rejected.

## References

- ADR-032 (the taxonomy this refines), ADR-033 (the designated root), ADR-036 (the
  sidebar as the place tasks are read as a list).
- `specs/kingdom/requirements.md` — REQ-KGD-012 through REQ-KGD-015 carry the
  city, level-of-detail, agent-over-city, and effects-not-intentions rules.
- `cityModel.ts::buildCity` — the pure layout this decision produces.
- `kingdom::land_city` — the survey endpoint that reads a land's files.
