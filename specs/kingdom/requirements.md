# Kingdom: The Governing Metaphor of Kingdom IDE

## User Story

As a developer using Kingdom IDE, I need one consistent spatial vocabulary for my
workspace so that every surface — map, sidebar, composer, and features not yet
built — names the same thing the same way, and I can see at a glance where my
work stands.

The product is not a list of chats over a list of folders. It is a **kingdom**
the user is building: territories they hold, and structures rising in them as
work progresses.

## The Taxonomy

Three nouns, in strict containment order. Nothing else is a first-class place.

| Term | What it is to the user | What it is in data |
| --- | --- | --- |
| **Kingdom** | The whole workspace — everything the user is building | The deepest common ancestor directory of every registered project |
| **Land** (territory) | One dev project | One project; a git repository root |
| **House** | One task standing in a land | One task entry; its state derives from the task's status |

A house is built by work, and its appearance states that work's status:

| House state | Means | Task status |
| --- | --- | --- |
| `foundation` | Planned, not started | `ready`, `brainstorming`, and any unrecognised status |
| `lit` | Being worked right now | `in-progress` |
| `halted` | Stalled, needs the user | `blocked` |
| `settled` | Finished | `done`, `wont-do` |

## Transparency Contract

From any kingdom surface, the user must be able to answer at a glance:

1. Where is my kingdom rooted?
2. What lands does it hold, and which is busiest?
3. In each land, what work is standing — and which of it is lit, halted, or merely planned?
4. Which conversation is building which house?

## Requirements

### REQ-KGD-001: One Vocabulary Across Every Surface

WHERE a surface names the workspace, a project, or a task in user-facing prose
THE SYSTEM SHALL use *kingdom*, *land*, and *house* respectively
AND SHALL NOT introduce a synonym for a concept this taxonomy already names.

WHERE a new feature introduces a place, a container, or a unit of work
THE SYSTEM SHALL express it in terms of this taxonomy
OR record in an ADR why the taxonomy cannot express it, before adding a fourth noun.

WHERE an identifier is internal — crate name, type name, CSS class, storage key,
API path —
THE SYSTEM SHALL be free to keep any naming, as these are not user-facing prose.

**Rationale:** A metaphor earns its cost only if it is total. A product that says
"kingdom" on one screen and "workspace" on the next has paid for the metaphor and
bought nothing. The ADR escape hatch is deliberate but expensive: extending the
vocabulary is a design decision, not a naming convenience. Internal identifiers are
excluded because renaming them carries migration cost with no communicative gain.

---

### REQ-KGD-002: The Kingdom Is Derived, Not Configured

WHEN the set of registered projects changes
THE SYSTEM SHALL derive the kingdom's root as the deepest directory containing every
project path
AND SHALL compare paths segment-wise rather than by character prefix.

WHERE there are no registered projects
THE SYSTEM SHALL present an empty kingdom that invites the founding of a first land,
rather than an error or a blank surface.

**Rationale:** A configured root is a setting to get wrong, migrate, and keep in sync;
a derived one follows the user as they add projects and needs no persistence.
Segment-wise comparison is load-bearing: the character-level common prefix of
`/home/dev/api` and `/home/dev/api-client` is `/home/dev/api` — a real but wrong
directory that would make one land appear to contain its sibling.

---

### REQ-KGD-003: A House Is Addressed Across the Whole Kingdom

WHERE a house is identified for highlighting, selection, or any cross-surface action
THE SYSTEM SHALL address it by an identity unique across the kingdom
AND SHALL NOT address it by task id alone.

**Rationale:** Task ids are unique only within a land, so two lands routinely hold
different tasks sharing an id. Addressing by task id makes an action aimed at one
house fire in every land at once.

---

### REQ-KGD-004: Unreadable Is Not Empty

WHEN the work in a land cannot be read
THE SYSTEM SHALL present that land as unsurveyed
AND SHALL NOT present it as a land holding no work.

WHEN one land's work cannot be read
THE SYSTEM SHALL still present every other land.

**Rationale:** "We could not read this land" and "this land has no work" are different
facts, and only one is actionable. Collapsing them hides the actionable one. For the
same reason a single unreadable land must not blank the whole kingdom.

---

### REQ-KGD-005: The Kingdom Is the Ground of the New-Work Surface

WHERE the user is starting new work
THE SYSTEM SHALL present the kingdom as the background of that surface
AND SHALL float the composer above it
AND SHALL keep the kingdom interactive around the composer.

WHEN the user selects a land
THE SYSTEM SHALL set the composer's working directory to that land.

WHEN the user selects a house
THE SYSTEM SHALL set the composer's working directory to that house's land
AND SHALL seed the composer's draft with that house's task.

**Rationale:** Choosing *where* to work precedes saying *what* to work on. Making the
kingdom the ground rather than a panel states that ordering structurally, and keeping
it interactive makes the map a way *into* work rather than a picture of it.

---

### REQ-KGD-006: The Kingdom Is Read Once

WHERE a surface presents lands or houses
THE SYSTEM SHALL derive them from the shared kingdom read
AND SHALL NOT maintain a second, independently-fetched representation of the same
lands and houses.

**Rationale:** Two fetch paths for one set of facts is a parallel representation: they
diverge and neither is authoritative. The sidebar and the map must agree about what is
standing because they read the same survey, not because both happen to be fresh.

---

### REQ-KGD-007: Cross-Surface Hover Links Sidebar and Map

WHEN the pointer rests on a land or a house in one surface
THE SYSTEM SHALL highlight the corresponding land or house in every other mounted
kingdom surface that presents it
AND SHALL cost nothing when no other kingdom surface is mounted.

**Rationale:** The sidebar names the kingdom and its lands in text and the map draws
them in space;
the link is what makes them one model rather than two lists. Hover is high-frequency
and transient, so it must not be routed through shared state that re-renders unrelated
subtrees on each pointer move.

---

### REQ-KGD-008: New Work Appears Without a Reload

WHEN a house appears in a land after the kingdom has first been surveyed
THE SYSTEM SHALL distinguish it as newly built.

WHEN the user returns to the application after being away
THE SYSTEM SHALL re-survey the kingdom.

**Rationale:** Tasks are files on disk that agents create while the user is elsewhere,
so return-to-tab is exactly when the kingdom is most likely stale. Marking arrivals
only *after* the first survey keeps "the kingdom loaded" from looking identical to
"twenty tasks were just created".

## Non-Goals

- **No new persistence.** The kingdom is a view over projects and tasks that already
  exist. It introduces no table, column, or endpoint of its own.
- **No change to task semantics.** Houses render task status; they do not redefine it.
- **Not a lifecycle.** This is vocabulary and presentation, which is why it carries no
  Allium spec.
