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
| **Kingdom** | The whole workspace — everything the user is building | The dev folder the user designates |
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

### REQ-KGD-002: The Kingdom Is Rooted in a Dev Folder the User Designates

WHERE the user has designated a dev folder
THE SYSTEM SHALL treat that folder as the kingdom's root.

WHERE the user has not designated a dev folder
THE SYSTEM SHALL derive a provisional root as the deepest directory containing every
registered project path
AND SHALL compare paths segment-wise rather than by character prefix.

WHERE no dev folder has been designated
THE SYSTEM SHALL present a means of designating one
AND SHALL distinguish that state from a designated folder that holds no lands.

**Rationale:** The root is the one fact from which the whole map hangs, so it must be
something the user stated rather than something inferred from which projects happen to
be registered — under inference a single project opened outside the user's usual tree
silently relocates the entire kingdom. The derivation survives only as the fallback
before a folder is chosen, so a fresh install still draws something truthful. There,
segment-wise comparison is load-bearing: the character-level common prefix of
`/home/dev/api` and `/home/dev/api-client` is `/home/dev/api` — a real but wrong
directory that would make one land appear to contain its sibling.

"No folder chosen" and "folder holds no repositories" call for different responses —
one needs a chooser, the other needs a repository — so they must not present alike.

---

### REQ-KGD-009: A Dev Folder Is Validated Before It Is Accepted

WHEN the user designates a dev folder
THE SYSTEM SHALL resolve symlinks and parent-directory traversal before accepting it
AND SHALL reject it if it resolves to the filesystem root
AND SHALL reject it if the system cannot prove it is an existing directory.

WHERE a designated dev folder no longer resolves to a directory
THE SYSTEM SHALL retain the designation
AND SHALL report that the folder is missing.

**Rationale:** The dev folder roots a filesystem scan, so it inherits the working-directory
floor of REQ-PROJ-000 for the same reason: a scan rooted at `/` is unbounded. Retaining a
missing designation rather than clearing it lets the user see *which* folder vanished —
a renamed directory and an unmounted drive are both recoverable, but only if named.

---

### REQ-KGD-010: Lands Are the Repositories Directly Inside the Dev Folder

WHEN the dev folder is scanned
THE SYSTEM SHALL register each immediate child directory that is a git repository root
as a land
AND SHALL NOT descend below the immediate children
AND SHALL exclude directories whose names begin with a dot.

WHEN a directory holds a git entry of any kind at its top level
THE SYSTEM SHALL treat it as a repository root.

**Rationale:** Immediate children only, because a monorepo's inner directories are part
of one land rather than several, and an unbounded descent would turn every vendored
dependency into a territory. Dot-directories are excluded because Phoenix's own
worktrees and QA fixtures live under one: they are git repositories by construction, so
without the exclusion the system would present its own scaffolding to the user as their
projects. Accepting a git entry of any kind — not only a directory — keeps submodules
and linked worktrees eligible, since theirs is a file.

---

### REQ-KGD-011: A Project Outside the Kingdom Is Shown, Not Dropped

WHERE a registered project lies outside the designated dev folder
THE SYSTEM SHALL continue to present it as a project
AND SHALL distinguish it from the lands inside the kingdom
AND SHALL NOT remove its registration.

WHEN the dev folder is scanned
THE SYSTEM SHALL add newly-found repositories
AND SHALL NOT remove registrations for repositories it did not find.

**Rationale:** A project registered outside the dev folder still owns conversations, so
unregistering it would orphan work the user can no longer reach. Silence is equally
wrong: a project that is present but invisible is indistinguishable from one that was
lost. Making the scan purely additive means designating a folder can never destroy
state, which is what makes changing the folder a safe thing to try.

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

- **One dev folder, not many.** The kingdom has a single root. Projects outside it are
  surfaced (REQ-KGD-011) rather than accommodated by a second root.
- **No change to task semantics.** Houses render task status; they do not redefine it.
- **Not a lifecycle.** This is vocabulary and presentation, which is why it carries no
  Allium spec.
