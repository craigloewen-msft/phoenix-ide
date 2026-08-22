# The Dome

## User Story

As a developer running Phoenix against a project, I need to put a dome down around that
project — so a build script, a test suite, or a compromised transitive dependency cannot
write outside the project folder, cannot see or reach another project's processes and
servers, and cannot leave orphaned dev servers behind — while still using the language
runtimes, package managers, and tools already installed on my machine, without downloading
a copy of them per project.

## The metaphor, and where it stops

A Dome is raised over a project. Inside it, the project runs normally; what it does cannot
reach the world outside. Raise the Dome and the project is enclosed; drop it and
everything under it is gone.

The metaphor is load-bearing in three places, and it earns its name in each:

- **A dome encloses a place, not a thing.** It is raised over the project directory and
  scoped to it — not to a command, a tool, or a session.
- **A dome sits on the ground it covers.** It does not replace the earth beneath it. The
  project keeps the host's own filesystem, interpreters, and package caches; only the
  boundary is new. This is the distinction from a container image, which brings its own
  ground.
- **A dome comes down all at once.** There is no partial teardown and no sweeping up
  afterwards; when it drops, everything under it goes with it.

The metaphor breaks in one place, and the break matters more than the fit:

**A physical dome is symmetric — it keeps things out as well as in. This one is not.** It
is a one-way membrane: writes, processes, and network connections cannot get out, but
*reads* pass freely inward. Code under the Dome can read the entire host filesystem,
including files that have nothing to do with the project.

This is deliberate — it is exactly what lets the project use the host's toolchain
(REQ-DOME-010) — but it means the Dome does not, on its own, protect secrets from the code
running under it. That gap is what REQ-DOME-012 exists to close, and why REQ-DOME-015
requires the asymmetry to be visible rather than left to the metaphor to imply. A user who
reasons only from the word "dome" will assume a symmetry the system does not provide.

## Background: a dome, not a bubble

A container is conventionally understood as an image plus the kernel isolation applied
when it runs. The image is the expensive half: it must be built, downloaded, stored, and
kept current per project, and it delivers a *different* userland than the developer's own
— a different Python, a different Node, a cold package cache. That is a bubble: the
project is lifted off its ground and put somewhere else.

The isolation half is separable, and it is what serves the need here. A Dome is a set of
Linux namespaces with the host's own root filesystem bind-mounted read-only inside it.
Interpreters and tools resolve to the same host binaries at the same paths, so nothing is
downloaded and startup is immediate; what changes is only what a process may write, see,
and connect to.

This is the same read-broad / write-narrow shape the Explore bash sandbox already applies
to a single command (`specs/bash` REQ-BASH-012), extended along two axes: it persists for
the life of a WorkScope rather than one invocation, and it adds process and network
identity, which a per-command sandbox structurally cannot provide.

## Requirements

### REQ-DOME-001: Host Capability Detection

WHEN the server starts
THE SYSTEM SHALL determine, without creating any namespace, which Dome tier the host
supports
AND SHALL classify the host as exactly one of: Dome with proxied network egress, Dome
without network egress, or Dome unavailable
AND SHALL record, for the unavailable classification, a typed reason distinguishing a
non-Linux host, a kernel that forbids unprivileged user namespaces, and a missing
namespace utility.

Detection reads kernel configuration and `PATH` only. The long-running server process must
never create or enter a namespace during detection: an irreversible or partially-applied
namespace change in the server would affect every conversation it hosts.

### REQ-DOME-002: No Silent Downgrade

WHERE the host supports a tier below full
THE SYSTEM SHALL surface the tier and a human-readable explanation to the user
AND SHALL NOT raise a Dome that silently lacks a capability the user was led to expect.

**Rationale:** a Dome missing network egress behaves identically to a working one until a
dependency fetch fails, at which point the failure is attributed to the network rather
than to the Dome. The tier must be legible before the first command runs.

### REQ-DOME-003: The Dome Is Opt-In Per Project

THE SYSTEM SHALL treat an undomed project as the default
AND SHALL raise a Dome over a project only on explicit user request
AND SHALL refuse to raise one, with the detected reason, when the host tier is
unavailable.

### REQ-DOME-004: One Dome Per WorkScope

WHEN a project with the Dome enabled acquires a WorkScope
THE SYSTEM SHALL raise at most one Dome for that WorkScope
AND SHALL keep it standing for the WorkScope's lifetime
AND SHALL admit every process the WorkScope spawns into it.

**Rationale:** a per-command Dome cannot satisfy REQ-DOME-007 — a dev server started by one
command would be unreachable from the next, because it would live in a network namespace
that no longer exists.

### REQ-DOME-005: Filesystem Containment

WHERE a process is under a Dome
THE SYSTEM SHALL present the host filesystem read-only
AND SHALL present the project directory read-write
AND SHALL deny writes to every path outside the project directory and the Dome's own
scratch and cache areas
AND SHALL make paths outside the Dome's root unnameable rather than merely unwritable.

**Rationale:** an unwritable-but-nameable path is still an information-disclosure surface
and still permits a write that fails late and confusingly. Changing the root removes the
name.

### REQ-DOME-006: Process Containment

WHERE a process is under a Dome
THE SYSTEM SHALL place it in a process namespace private to that Dome, in which it cannot
observe or signal any process outside

WHEN a Dome is dropped
THE SYSTEM SHALL terminate every process under it, including processes detached from the
command that started them.

**Rationale:** this makes orphan cleanup structural rather than heuristic. A dev server
backed away from its parent shell is still under the Dome, so it cannot outlive the
WorkScope that raised it.

### REQ-DOME-007: Network Containment

WHERE a process is under a Dome
THE SYSTEM SHALL place it in a network namespace private to that Dome, containing a
loopback interface reachable by everything under it

WHEN two domed projects each bind the same loopback port
THE SYSTEM SHALL allow both bindings to succeed
AND SHALL keep each project's listener reachable only from under its own Dome.

**Rationale:** this is what lets a project use its natural `localhost:3000` unmodified.
Without it, every project must either negotiate a unique port or implement its own
indirection, and each additional project raises the chance of a collision.

### REQ-DOME-008: Deliberate Network Egress

WHERE a Dome is standing and the host tier provides proxied egress
THE SYSTEM SHALL route the Dome's outbound connections through an unprivileged userspace
network proxy

WHERE the host tier provides no egress backend
THE SYSTEM SHALL leave the Dome without outbound network access
AND SHALL state this as part of the tier explanation required by REQ-DOME-002.

### REQ-DOME-009: Ingress Is Discovered and Forwarded

WHEN a process under a Dome begins listening on a loopback port
THE SYSTEM SHALL discover the listening port without requiring the project to declare it
AND SHALL make it reachable from the machine running the user's browser through a
forwarded host port
AND SHALL surface the mapping between the Dome port and the host port.

**Rationale:** the browser may run on a different machine than the Phoenix server, so a
port under a Dome on the server host is no more reachable to it than a server-local file
path — the same boundary the file viewer resolves by streaming content rather than handing
out paths.

### REQ-DOME-010: Host Toolchains Are Shared, Not Copied

WHERE a Dome is standing
THE SYSTEM SHALL resolve interpreters, compilers, and package managers to the host
installations already present
AND SHALL NOT require a project-specific copy or download of them.

### REQ-DOME-011: Writable Caches Are Classified

WHERE a host toolchain cache must be writable for the toolchain to function
THE SYSTEM SHALL classify that cache as shared, overlaid, or private
AND SHALL default an unclassified cache to overlaid, so its existing host content is
readable while writes are visible only under the Dome that made them.

**Rationale:** the value of REQ-DOME-010 is lost if every Dome starts with an empty package
cache, but a shared writable cache reintroduces exactly the cross-project influence
REQ-DOME-005 exists to prevent. Overlaying keeps the read benefit without the write
coupling; sharing is reserved for content-addressed stores, where a write is
self-verifying.

### REQ-DOME-012: Credentials Are Scoped

WHERE a Dome is standing
THE SYSTEM SHALL present a home directory private to that project
AND SHALL expose a host credential under the Dome only when that credential is explicitly
allowed for it.

**Rationale:** the Dome is a one-way membrane — reads pass inward freely, which is what
makes REQ-DOME-010 possible. That same inward permeability means process and filesystem
containment do not by themselves stop a dependency running in one project from reading
another project's tokens out of a shared home directory. Without this requirement the
Dome is defeated by the most valuable thing it was meant to protect.

### REQ-DOME-013: Everything Phoenix Spawns Is Under the Dome

WHERE a Dome is standing
THE SYSTEM SHALL admit every Phoenix-spawned process for that project into it, including
shell commands, interactive terminal sessions and their PTY children, persistent
multiplexer servers, and browser processes
AND SHALL, where a subsystem cannot be admitted, disable that subsystem for the project
rather than run it outside the Dome.

**Rationale:** a single subsystem left outside is not a partial Dome, it is no Dome — an
interactive shell obtained through it has the unrestricted access the Dome was raised to
remove. The interactive terminal is the most consequential case precisely because it is a
direct human-driven shell. Disabling is the only safe degradation, and it must be visible
rather than silent.

### REQ-DOME-014: Dome State Is Observable

WHILE a Dome is standing
THE SYSTEM SHALL report whether the project is domed, its tier, the number of processes
under it, and its forwarded port mappings.

### REQ-DOME-015: The Dome Is Legible Where Work Happens

WHERE a Dome is standing over the project a surface is acting on
THE SYSTEM SHALL indicate that the surface's processes run under it, at that surface

WHERE a surface is disabled because it cannot be admitted (REQ-DOME-013)
THE SYSTEM SHALL state that the Dome is the reason

THE SYSTEM SHALL describe the Dome's containment as directional — naming what cannot get
out — rather than as a symmetric enclosure.

**Rationale:** a boundary a user cannot see is a boundary they will misjudge in both
directions: they will attribute an ordinary failure to the Dome, or assume protection it
does not provide. The directional wording is required because the name invites the
opposite reading: "dome" suggests keeping things out, while this one only keeps things in
(see *The metaphor, and where it stops*). Stating it as "nothing gets out" is accurate;
leaving it at "contained" invites a user to store a secret under the Dome believing the
Dome is what protects it.

## Out of Scope

- **Non-Linux hosts.** Namespaces are a Linux facility; hosts without them are classified
  unavailable by REQ-DOME-001 and continue to use the per-command Explore sandbox
  (`specs/bash` REQ-BASH-012), which is a separate and narrower guarantee.
- **Resource limiting.** Memory, CPU, and process-count caps are a cgroup concern that
  composes with, but is independent of, the containment specified here.
- **Defence against kernel exploitation.** The Dome raises the cost of accidental and
  opportunistic escape; it is not a security boundary against an attacker with a kernel
  vulnerability.
