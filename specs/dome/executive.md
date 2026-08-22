# The Dome — Executive Summary

## Status

Phase 1 of six. Host-tier detection is implemented and the isolation mechanism is verified
on a Linux host by an executable spike; nothing yet raises a Dome in the server.

## Current reality

`phoenix_core::dome::DomeTier::detect` classifies the host into
`Full { egress }`, `NoEgress`, or `Unavailable { reason }` by pure inspection — kernel
knobs and `PATH` lookups, no namespace creation — so it is safe to call from the
long-running server. It sits beside `PlatformCapability`, which answers the narrower
question of whether one command can be wrapped in `nono`.

`scripts/dome_spike.py` raises a real Dome and asserts each mechanism the
feature depends on. On the development host (WSL2 aarch64 Arch, unprivileged user
namespaces enabled, `pasta`/`slirp4netns` absent) it reports `NoEgress` and all thirteen
mechanism checks pass: read-only host rootfs with a read-write project directory, writes
outside the project rejected, host `python3`/`uv`/`cargo` resolving to their host paths
with nothing downloaded, a dev server bound on the Dome's `localhost:3000` reachable
from a later join and invisible to the host, and namespace teardown reaping the detached
server.

No project can be domed yet: the setting, the supervisor, admission, and
port forwarding are phases 2 through 4.

## Requirement coverage

| Requirement | Status | Notes |
| --- | --- | --- |
| **REQ-DOME-001:** Host Capability Detection | ✅ Complete | `DomeTier::detect`; typed `DomeUnavailable` reasons; inspection only |
| **REQ-DOME-002:** No Silent Downgrade | 🟡 Partial | `DomeTier::summary` explains every tier including the working ones; not yet surfaced in the UI |
| **REQ-DOME-003:** Opt-In Per Project | ❌ Not started | Needs the per-project setting and its persistence |
| **REQ-DOME-004:** One Dome Per WorkScope | ❌ Not started | Supervisor lifecycle, phase 2 |
| **REQ-DOME-005:** Filesystem Containment | 🟡 Spike only | Mechanism verified by `dome_spike.py`; no Rust implementation |
| **REQ-DOME-006:** Process Containment | 🟡 Spike only | Teardown-reaps-descendants verified by the spike |
| **REQ-DOME-007:** Network Containment | 🟡 Spike only | Private-loopback and host-port-stays-free verified by the spike |
| **REQ-DOME-008:** Deliberate Network Egress | 🟡 Partial | Backend preference (`pasta` over `slirp4netns`) decided and tested; no proxy launched |
| **REQ-DOME-009:** Ingress Discovery and Forwarding | ❌ Not started | Phase 3 |
| **REQ-DOME-010:** Host Toolchains Shared | 🟡 Spike only | Spike asserts host `python3`/`uv`/`cargo` resolve under the Dome |
| **REQ-DOME-011:** Writable Cache Classification | ❌ Not started | Phase 5; the allowlist defaults empty, so every cache is overlaid |
| **REQ-DOME-012:** Credential Scoping | ❌ Not started | Phase 5 |
| **REQ-DOME-013:** Everything Phoenix Spawns Is Under the Dome | ❌ Not started | Bash and the interactive terminal land together in phase 2; tmux and browser in phase 4 |
| **REQ-DOME-014:** Dome State Observable | ❌ Not started | Phase 3 |
| **REQ-DOME-015:** Legible Where Work Happens | ❌ Not started | Phase 3, with the observable state it renders |

## Verification

| Surface | Covered by |
| --- | --- |
| Tier classification across every host shape | `dome::tests` (8 tests, injected `DomeProbe`) |
| Egress backend preference and fallback | `full_tier_prefers_pasta_over_slirp4netns`, `slirp4netns_is_the_fallback_backend` |
| Missing-`nsenter` treated as unavailable, not degraded | `missing_nsenter_is_unavailable_even_though_unshare_exists` |
| Every tier carries an explanation | `every_tier_explains_itself` |
| End-to-end isolation mechanism on a real host | `scripts/dome_spike.py` (13 checks) |

The spike is a host diagnostic rather than a CI test: it needs unprivileged user
namespaces, which a build container may not grant. It is the way to answer "does this host
support the Dome, and which part fails?" without reading the Rust.

## Remaining phases

2. Dome supervisor plus bash and terminal admission, sharing the host network namespace so
   nothing breaks. Delivers filesystem and process containment. The interactive terminal is
   in this phase rather than later because a terminal outside the Dome is not a partial
   Dome but no Dome — it is a human-driven shell with unrestricted access.
3. Network isolation, port discovery and forwarding, the observable state of REQ-DOME-014,
   and the UI legibility of REQ-DOME-015.
4. tmux and browser admission — closing the remaining bypasses REQ-DOME-013 names.
5. Cache classification, private home, and the credential allowlist.
6. Resource limits (cgroups), which compose with the containment above.

## Where the terminal enters the Dome

`phoenix_terminal::spawn_pty` already performs its own `fork` and `exec` by hand rather
than going through `std::process::Command`: `fork` → `setsid` → `TIOCSCTTY` → `dup2` →
`execve`. Dome admission is a `setns` against the supervisor's namespace file descriptors
inserted immediately before the `exec`, so the PTY child is never observable outside the
Dome, not even briefly.

The tmux branch of the same function needs a different treatment: attaching a client to a
tmux *server* that is itself outside the Dome leaves every pane outside it. The server, not
the client, is what must be admitted — which is why tmux is phase 4 work rather than a
repeat of the PTY change.
