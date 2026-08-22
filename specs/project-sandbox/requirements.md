# Project Sandbox

## User Story

As a developer running Phoenix against a project, I need that project's processes
confined to the project — so a build script, a test suite, or a compromised transitive
dependency cannot write outside the project folder, cannot see or reach another project's
processes and servers, and cannot leave orphaned dev servers behind — while still using
the language runtimes, package managers, and tools already installed on my machine,
without downloading a copy of them per project.

## Background: a container without an image

A container is conventionally understood as an image plus the kernel isolation applied
when it runs. The image is the expensive half: it must be built, downloaded, stored, and
kept current per project, and it delivers a *different* userland than the developer's own
— a different Python, a different Node, a cold package cache.

The isolation half is what serves the need here, and it is separable. A project sandbox is
a set of Linux namespaces with the host's own root filesystem bind-mounted read-only
inside it. Interpreters and tools resolve to the same host binaries at the same paths, so
nothing is downloaded and startup is immediate; what changes is only what a process may
write, see, and connect to.

This is the same read-broad / write-narrow shape the Explore bash sandbox already applies
to a single command (`specs/bash` REQ-BASH-012), extended along two axes: it persists for
the life of a WorkScope rather than one invocation, and it adds process and network
identity, which a per-command sandbox structurally cannot provide.

## Requirements

### REQ-PSBX-001: Host Capability Detection

WHEN the server starts
THE SYSTEM SHALL determine, without creating any namespace, which project-sandbox tier
the host supports
AND SHALL classify the host as exactly one of: sandbox with proxied network egress,
sandbox without network egress, or sandbox unavailable
AND SHALL record, for the unavailable classification, a typed reason distinguishing a
non-Linux host, a kernel that forbids unprivileged user namespaces, and a missing
namespace utility.

Detection reads kernel configuration and `PATH` only. The long-running server process
must never create or enter a namespace during detection: an irreversible or
partially-applied namespace change in the server would affect every conversation it hosts.

### REQ-PSBX-002: No Silent Downgrade

WHERE the host supports a tier below full
THE SYSTEM SHALL surface the tier and a human-readable explanation to the user
AND SHALL NOT enable a project sandbox that silently lacks a capability the user was led
to expect.

**Rationale:** a sandbox missing network egress behaves identically to a working one until
a dependency fetch fails, at which point the failure is attributed to the network rather
than to the sandbox. The tier must be legible before the first command runs.

### REQ-PSBX-003: Sandboxing Is Opt-In Per Project

THE SYSTEM SHALL treat an unsandboxed project as the default
AND SHALL enable the sandbox for a project only on explicit user request
AND SHALL refuse to enable it, with the detected reason, when the host tier is
unavailable.

### REQ-PSBX-004: One Sandbox Per WorkScope

WHEN a project with sandboxing enabled acquires a WorkScope
THE SYSTEM SHALL create at most one sandbox for that WorkScope
AND SHALL keep it alive for the WorkScope's lifetime
AND SHALL make every process the WorkScope spawns a member of it.

**Rationale:** a per-command sandbox cannot satisfy REQ-PSBX-007 — a dev server started by
one command would be unreachable from the next, because it would live in a network
namespace that no longer exists.

### REQ-PSBX-005: Filesystem Containment

WHERE a process is a member of a project sandbox
THE SYSTEM SHALL present the host filesystem read-only
AND SHALL present the project directory read-write
AND SHALL deny writes to every path outside the project directory and the sandbox's own
scratch and cache areas
AND SHALL make paths outside the sandbox root unnameable rather than merely unwritable.

**Rationale:** an unwritable-but-nameable path is still an information-disclosure surface
and still permits a write that fails late and confusingly. Changing the root removes the
name.

### REQ-PSBX-006: Process Containment

WHERE a process is a member of a project sandbox
THE SYSTEM SHALL place it in a process namespace private to that sandbox, in which it
cannot observe or signal any process outside the sandbox

WHEN a project sandbox is torn down
THE SYSTEM SHALL terminate every member process, including processes detached from the
command that started them.

**Rationale:** this makes orphan cleanup structural rather than heuristic. A dev server
backed away from its parent shell is still a namespace member, so it cannot outlive the
WorkScope that created it.

### REQ-PSBX-007: Network Containment

WHERE a process is a member of a project sandbox
THE SYSTEM SHALL place it in a network namespace private to that sandbox, containing a
loopback interface reachable by every member

WHEN two sandboxed projects each bind the same loopback port
THE SYSTEM SHALL allow both bindings to succeed
AND SHALL keep each project's listener reachable only from within its own sandbox.

**Rationale:** this is what lets a project use its natural `localhost:3000` unmodified.
Without it, every project must either negotiate a unique port or implement its own
indirection, and each additional project raises the chance of a collision.

### REQ-PSBX-008: Deliberate Network Egress

WHERE a project sandbox is enabled and the host tier provides proxied egress
THE SYSTEM SHALL route the sandbox's outbound connections through an unprivileged
userspace network proxy

WHERE the host tier provides no egress backend
THE SYSTEM SHALL leave the sandbox without outbound network access
AND SHALL state this as part of the tier explanation required by REQ-PSBX-002.

### REQ-PSBX-009: Ingress Is Discovered and Forwarded

WHEN a member process begins listening on a loopback port inside a project sandbox
THE SYSTEM SHALL discover the listening port without requiring the project to declare it
AND SHALL make it reachable from the machine running the user's browser through a
forwarded host port
AND SHALL surface the mapping between the sandbox port and the host port.

**Rationale:** the browser may run on a different machine than the Phoenix server, so a
port inside a sandbox on the server host is no more reachable to it than a server-local
file path — the same boundary the file viewer resolves by streaming content rather than
handing out paths.

### REQ-PSBX-010: Host Toolchains Are Shared, Not Copied

WHERE a project sandbox is enabled
THE SYSTEM SHALL resolve interpreters, compilers, and package managers to the host
installations already present
AND SHALL NOT require a project-specific copy or download of them.

### REQ-PSBX-011: Writable Caches Are Classified

WHERE a host toolchain cache must be writable for the toolchain to function
THE SYSTEM SHALL classify that cache as shared, overlaid, or private
AND SHALL default an unclassified cache to overlaid, so its existing host content is
readable while writes are visible only within the sandbox that made them.

**Rationale:** the value of REQ-PSBX-010 is lost if every sandbox starts with an empty
package cache, but a shared writable cache reintroduces exactly the cross-project
influence REQ-PSBX-005 exists to prevent. Overlaying keeps the read benefit without the
write coupling; sharing is reserved for content-addressed stores, where a write is
self-verifying.

### REQ-PSBX-012: Credentials Are Scoped

WHERE a project sandbox is enabled
THE SYSTEM SHALL present a home directory private to that project
AND SHALL expose a host credential to the sandbox only when that credential is explicitly
allowed for it.

**Rationale:** process and filesystem containment do not by themselves prevent a
dependency running in one project from reading another project's tokens out of a shared
home directory. Without this requirement the containment is defeated by the most valuable
thing it was meant to protect.

### REQ-PSBX-013: Sandbox Membership Is Not Optional Per Tool

WHERE a project sandbox is enabled
THE SYSTEM SHALL make every Phoenix-spawned process for that project a member, including
shell commands, terminal sessions, persistent multiplexer servers, and browser processes
AND SHALL, where a subsystem cannot be made a member, disable that subsystem for the
project rather than run it outside the sandbox.

**Rationale:** a single subsystem left outside is a complete bypass — a shell obtained
through it has the unrestricted access the sandbox was created to remove. Disabling is the
only safe degradation, and it must be visible rather than silent.

### REQ-PSBX-014: Sandbox State Is Observable

WHILE a project sandbox exists
THE SYSTEM SHALL report whether the project is sandboxed, its tier, its member process
count, and its forwarded port mappings.

## Out of Scope

- **Non-Linux hosts.** Namespaces are a Linux facility; hosts without them are classified
  unavailable by REQ-PSBX-001 and continue to use the per-command Explore sandbox
  (`specs/bash` REQ-BASH-012), which is a separate and narrower guarantee.
- **Resource limiting.** Memory, CPU, and process-count caps are a cgroup concern that
  composes with, but is independent of, the containment specified here.
- **Defence against kernel exploitation.** The sandbox raises the cost of accidental and
  opportunistic escape; it is not a security boundary against an attacker with a kernel
  vulnerability.
