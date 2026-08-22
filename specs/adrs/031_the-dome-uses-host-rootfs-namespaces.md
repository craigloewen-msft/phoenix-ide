# ADR-031: The Dome is host-rootfs namespaces, not a container image

- **Status:** Accepted
- **Date:** 2026-05-20
- **Affects:** REQ-DOME-001 through REQ-DOME-015

## Context

Phoenix runs arbitrary project code on a developer's machine: build scripts, test suites,
dev servers, and every transitive dependency they pull in. Today that code runs with the
developer's full ambient authority. Three consequences motivate a decision:

1. **Writes are unbounded.** A build script can write anywhere the user can.
2. **Processes are unbounded.** A dev server that detaches from its shell outlives the
   WorkScope that started it, which is why orphan cleanup is currently heuristic
   (`./dev.py reap`).
3. **Ports collide.** Every project wants `localhost:3000`. Running two at once requires
   one of them to be reconfigured, and each project invents its own way to be reconfigured.

Phoenix already contains a partial answer: the Explore bash sandbox (`specs/bash`
REQ-BASH-012) applies `nono` per command, giving broad read, narrow write, and blocked
network. It cannot address (2) or (3), because a per-invocation sandbox has no persistent
process or network identity to isolate — a dev server started under one invocation would
be unreachable from the next.

The constraint that makes this a genuine fork is the toolchain. A developer's machine
already has the language runtimes, package managers, and warm caches the project needs.
Any containment that replaces that userland trades a real, daily cost (downloads, cold
caches, version skew against the developer's own tools) for the isolation.

## Options considered

1. **Docker/Podman with a per-project image.** The conventional answer, and the most
   familiar to users. Gives all three properties plus resource limits and reproducibility.
   Costs: a per-project image to author and maintain; gigabytes of storage and download;
   a userland that is *not* the developer's, so the Python inside differs from the Python
   they debug with; cold package caches on every rebuild; a daemon dependency; and on
   macOS an entire VM. It also inverts the mental model — the project becomes the
   container's content rather than the host's.

2. **Devcontainer-style image plus host cache bind-mounts.** Mitigates the cold-cache
   problem in option 1 by binding host caches into the image. Costs: still an image to
   maintain, still a foreign userland, and the bound caches now sit at a version boundary
   — a host cache populated by a host toolchain being read by a different in-image
   toolchain is a class of subtle breakage.

3. **Extend `nono` to a longer-lived per-project policy.** Reuses machinery Phoenix
   already has and already ships on macOS. Costs: `nono` is a filesystem and
   network-*blocking* abstraction; it has no notion of process-namespace identity or of a
   private loopback, so it structurally cannot deliver (2) or (3) no matter how long its
   lifetime.

4. **Linux namespaces over the host's own root filesystem, no image.** Create a user,
   mount, PID, network, UTS, and IPC namespace per WorkScope; recursively bind the host
   root into it read-only, bind the project directory read-write, and `pivot_root`. Gives
   all three properties. Costs: Linux-only; requires unprivileged user namespaces to be
   enabled; needs an external userspace proxy for network egress; and the writable-cache
   question becomes explicit work rather than being answered by an image.

## Decision

Option 4. The insight that decides it is that a container is namespaces *plus* a private
rootfs, and only the rootfs carries the costs that conflict with the toolchain
constraint. Dropping it keeps every isolation property while making the Dome's
userland *identical* to the host's — the same binaries at the same paths, the same warm
caches, nothing downloaded, and no version boundary to reason about.

Option 1 loses on the toolchain constraint, which is the requirement most tied to daily
use: a developer who must wait for a Python download per project will disable the feature.
Option 2 keeps the image's costs while adding the version boundary. Option 3 loses on
capability, not cost — it cannot express the network identity that makes `localhost:3000`
project-scoped, which is the property with no workaround elsewhere in the stack.

Within option 4, three sub-decisions:

- **A long-lived supervisor per WorkScope, not a Dome per command.** The supervisor is the
  Dome's process 1; its `/proc` entry is the entry handle and its death is the kill
  switch. Per-command Domes would recreate exactly the limitation that rules out option 3.
- **Egress is proxied through `pasta`/`slirp4netns` by default, and its absence is a named
  tier rather than a silent condition.** A Dome that cannot fetch dependencies is
  usable but must announce itself; discovering it through a failed `cargo fetch`
  misattributes the failure to the network.
- **The Dome is opt-in per project.** Containment changes what a user's own tools can
  reach. Making that the default would surprise users in a way that is hard to diagnose
  from under the Dome.
- **The name is "the Dome", and the metaphor is corrected where it misleads.** A dome is
  raised over a *place*, sits on the ground it covers rather than replacing it, and comes
  down all at once — which map exactly onto per-project scoping, host-rootfs passthrough,
  and namespace teardown. The metaphor fails on symmetry: a physical dome keeps things out
  as well as in, while this one is a one-way membrane where reads pass inward freely. That
  asymmetry is not incidental, it is what makes host-toolchain reuse possible, so the
  correction is specified (REQ-DOME-015) rather than left to the name to imply.

## Consequences

- **Positive:** no image to build, download, or maintain; the Dome's userland is the
  developer's own; startup is process-spawn fast; `localhost:3000` becomes project-scoped
  with no per-project configuration; orphan cleanup becomes structural (namespace
  teardown) rather than heuristic (process-tree walking).
- **Negative:** Linux only — macOS and Windows hosts are classified unavailable and keep
  the narrower per-command Explore sandbox. Depends on unprivileged user namespaces, which
  some hardened distributions disable. Loses the reproducibility an image provides: two
  machines with different host toolchains get different Domes, so this is a
  containment mechanism, not a build-reproducibility one. The writable-cache problem
  becomes explicit design work (REQ-DOME-011) rather than being answered by an image's
  isolation.
- **Neutral:** every process-spawning subsystem (bash, the interactive terminal, tmux,
  browser) must be taught to enter the Dome. The interactive terminal is the sharpest of
  these: it is a human-driven shell, so leaving it outside would not be a partial Dome but
  no Dome at all. Because one subsystem left outside is a complete bypass, an unenterable
  subsystem is disabled for the project rather than run outside (REQ-DOME-013) — a visible
  functionality loss that is preferable to a silent hole.

## References

- `specs/dome/requirements.md`, `specs/dome/dome.allium`
- `specs/bash` REQ-BASH-012 — the per-command Explore sandbox this generalizes from
- `specs/projects` REQ-PROJ-013 — the existing precedent for surfacing a detected host
  capability rather than silently varying behaviour
- `phoenix_core::dome::DomeTier` — the tier detector
- `scripts/dome_spike.py` — reproduces the mechanism check on any host
