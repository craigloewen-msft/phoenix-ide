# Project Sandbox — Executive Summary

## Status

Phase 1 of six. Host-tier detection is implemented and the isolation mechanism is verified
on a Linux host by an executable spike; nothing yet creates a sandbox in the server.

## Current reality

`phoenix_core::project_sandbox::ProjectSandboxTier::detect` classifies the host into
`Full { egress }`, `NoEgress`, or `Unavailable { reason }` by pure inspection — kernel
knobs and `PATH` lookups, no namespace creation — so it is safe to call from the
long-running server. It sits beside `PlatformCapability`, which answers the narrower
question of whether one command can be wrapped in `nono`.

`scripts/project_jail_spike.py` builds a real sandbox and asserts each mechanism the
feature depends on. On the development host (WSL2 aarch64 Arch, unprivileged user
namespaces enabled, `pasta`/`slirp4netns` absent) it reports `NoEgress` and all thirteen
mechanism checks pass: read-only host rootfs with a read-write project directory, writes
outside the project rejected, host `python3`/`uv`/`cargo` resolving to their host paths
with nothing downloaded, a dev server bound on the sandbox's `localhost:3000` reachable
from a later join and invisible to the host, and namespace teardown reaping the detached
server.

No project can be sandboxed yet: the setting, the supervisor, membership admission, and
port forwarding are phases 2 through 4.

## Requirement coverage

| Requirement | Status | Notes |
| --- | --- | --- |
| **REQ-PSBX-001:** Host Capability Detection | ✅ Complete | `ProjectSandboxTier::detect`; typed `JailUnavailable` reasons; inspection only |
| **REQ-PSBX-002:** No Silent Downgrade | 🟡 Partial | `ProjectSandboxTier::summary` explains every tier including the working ones; not yet surfaced in the UI |
| **REQ-PSBX-003:** Opt-In Per Project | ❌ Not started | Needs the per-project setting and its persistence |
| **REQ-PSBX-004:** One Sandbox Per WorkScope | ❌ Not started | Supervisor lifecycle, phase 2 |
| **REQ-PSBX-005:** Filesystem Containment | 🟡 Spike only | Mechanism verified by `project_jail_spike.py`; no Rust implementation |
| **REQ-PSBX-006:** Process Containment | 🟡 Spike only | Teardown-reaps-descendants verified by the spike |
| **REQ-PSBX-007:** Network Containment | 🟡 Spike only | Private-loopback and host-port-stays-free verified by the spike |
| **REQ-PSBX-008:** Deliberate Network Egress | 🟡 Partial | Backend preference (`pasta` over `slirp4netns`) decided and tested; no proxy launched |
| **REQ-PSBX-009:** Ingress Discovery and Forwarding | ❌ Not started | Phase 3 |
| **REQ-PSBX-010:** Host Toolchains Shared | 🟡 Spike only | Spike asserts host `python3`/`uv`/`cargo` resolve inside the sandbox |
| **REQ-PSBX-011:** Writable Cache Classification | ❌ Not started | Phase 5; the allowlist defaults empty, so every cache is overlaid |
| **REQ-PSBX-012:** Credential Scoping | ❌ Not started | Phase 5 |
| **REQ-PSBX-013:** Membership Is Not Optional | ❌ Not started | Phase 4; bash, tmux, terminal, and browser each need a join path |
| **REQ-PSBX-014:** Sandbox State Observable | ❌ Not started | Phase 3 |

## Verification

| Surface | Covered by |
| --- | --- |
| Tier classification across every host shape | `project_sandbox::tests` (8 tests, injected `JailProbe`) |
| Egress backend preference and fallback | `full_tier_prefers_pasta_over_slirp4netns`, `slirp4netns_is_the_fallback_backend` |
| Missing-`nsenter` treated as unavailable, not degraded | `missing_nsenter_is_unavailable_even_though_unshare_exists` |
| Every tier carries an explanation | `every_tier_explains_itself` |
| End-to-end isolation mechanism on a real host | `scripts/project_jail_spike.py` (13 checks) |

The spike is a host diagnostic rather than a CI test: it needs unprivileged user
namespaces, which a build container may not grant. It is the way to answer "does this host
support the sandbox, and which part fails?" without reading the Rust.

## Remaining phases

2. Sandbox supervisor plus bash membership, sharing the host network namespace so nothing
   breaks. Delivers filesystem and process containment.
3. Network isolation, port discovery and forwarding, and the observable state of
   REQ-PSBX-014.
4. tmux, terminal panel, and browser membership — closing the bypasses REQ-PSBX-013 names.
5. Cache classification, private home, and the credential allowlist.
6. Resource limits (cgroups), which compose with the containment above.
