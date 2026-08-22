# Project containerization: per-WorkScope namespace jail with host toolchain passthrough

## Goal

When Phoenix runs against a project, every process Phoenix launches for that project
(bash tool, tmux windows, terminal panel, dev servers, tests, sub-agents) runs inside a
per-project isolation domain that:

- has its **own PID namespace** — process names/pids are project-scoped, and tearing the
  domain down reliably reaps everything (no orphaned dev servers, no reap heuristics);
- **cannot escape the project folder** for writes;
- has its **own network namespace** — `localhost:3000` means *this project's* 3000. Two
  projects can both bind 3000 with no port registry and no per-project config rewriting.

Explicit non-goal: shipping an image. No `FROM ubuntu`, no re-downloading Python/uv/node
per project. The host's installed toolchain *is* the container's userland.

## The central idea: a container is a set of namespaces, not an image

Docker = namespaces + cgroups + *a private rootfs*. Only the last part costs disk and
downloads. Drop it, keep everything else:

```mermaid
flowchart LR
  subgraph Host
    T["host /usr, ~/.local, mise, uv, node"]
    P["project worktree"]
  end
  subgraph Jail["per-WorkScope jail (user+mount+pid+net+uts+ipc ns)"]
    RO["/ bind-mounted READ-ONLY"]
    RW["project dir READ-WRITE"]
    NET["fresh netns: lo only"]
  end
  T -->|ro bind| RO
  P -->|rw bind| RW
```

The jail's rootfs *is* the host's, mounted read-only. `python`, `uv`, `node`, `cargo`
resolve to the exact host binaries at the same paths — same inodes, zero copies, zero
download, instant startup. What changes is only what a process may *write*, *see*, and
*talk to*.

Phoenix already owns half of this: `nono` in `crates/phoenix-tools/src/bash/sandbox.rs`
already does read-broad / write-narrow / network-blocked for Explore bash. This feature
generalizes it from "one bash invocation" to "a long-lived project domain that every
Phoenix-spawned process joins".

## Architecture: the sandbox supervisor

One long-lived **supervisor** per WorkScope. It creates the namespaces, holds them open,
and exposes a join handle. Every Phoenix child (bash, tmux server, terminal PTY, browser)
is spawned *into* it rather than each re-creating its own jail.

```mermaid
sequenceDiagram
  participant Phx as Phoenix server (host ns)
  participant Sup as jail supervisor (pid 1 of jail)
  participant Job as bash / tmux / dev server
  Phx->>Sup: spawn (unshare user,mount,pid,net,uts,ipc)
  Sup->>Sup: ro-bind /, rw-bind project, mount /proc, bring up lo
  Phx->>Sup: join(cmd) via nsenter into held ns fds
  Sup->>Job: fork + exec inside jail
  Job-->>Phx: stdout/stderr over existing pipes
  Phx->>Sup: teardown -> whole PID ns dies
```

Why a supervisor rather than per-command jails:

- a dev server started by one bash call must still be reachable by the next one;
- the netns must persist so `localhost:3000` survives across tool calls;
- PID-namespace teardown becomes the single reliable kill switch.

## What gets isolated, and what deliberately does not

| Namespace | Isolated? | Why |
|---|---|---|
| **mount** | yes | The whole point: ro host rootfs + rw project only. |
| **pid** | yes | Project-scoped process names; teardown kills all descendants. |
| **net** | yes | `localhost:3000` is per project; also blocks lateral reach into another project's servers. |
| **uts** | yes | Hostname = project slug. Free, makes prompts and logs self-identifying. |
| **ipc** | yes | Stray SysV/POSIX shm doesn't leak between projects. Free. |
| **user** | yes (rootless) | Required to obtain the others without root. Same uid mapped through. |
| **cgroup** | phase 6 | Memory/pids caps so a runaway `cargo build -j64` or fork bomb can't take the host down. |
| **time** | no | Nothing wants a skewed clock; breaks TLS and caches. |

Answering "should other things be containerized too?" — beyond your three: **yes to UTS
and IPC (free), yes to cgroups (later), and yes to two non-namespace concerns**:

1. **Credential scoping.** A jail that shares `$HOME` shares `~/.ssh`, `~/.aws`,
   `~/.netrc`, `~/.config/gh`. Process isolation without credential isolation is theater:
   a compromised transitive dep in project A can still exfiltrate project B's tokens.
   Proposal: synthetic per-project `$HOME` (Phoenix already builds one for Explore bash)
   plus an explicit allowlist of ro-bound credential paths.
2. **Writable-cache policy.** The sharp edge of toolchain sharing — see below.

Explicitly **not**: uid remapping beyond the rootless identity map (would break ownership
on the project dir), and not a bespoke `/dev` beyond the standard minimal set.

## The hard part: sharing host toolchains without sharing host mutability

"Use the host's uv" is easy for the *binary* (ro bind). The problem is that real
toolchains write: `~/.cache/uv`, `~/.cargo/registry`, `~/.rustup`, the pnpm store,
`~/.npm`, `~/.m2`, mise/asdf shims. And they *must* write, or the entire
"don't re-download" benefit evaporates.

Three tiers, decided per cache:

| Tier | Behaviour | Use for |
|---|---|---|
| **shared-rw** | host cache bound read-write | content-addressed stores that are safe to share (uv cache, pnpm store, cargo registry) |
| **overlay** | host cache as ro lowerdir + per-project upperdir | caches with mutable metadata or in-place rewriting |
| **private** | fresh empty dir per project | anything carrying credentials or project-specific state (`~/.npmrc` with tokens) |

Default unknown caches to **overlay**: reads still hit the host's existing content for
free, writes can't corrupt another project. Ship a curated shared-rw allowlist for the
big content-addressed stores where re-download cost is highest.

## Networking: isolate, then re-expose deliberately

A fresh netns has only `lo` — that alone delivers the goal. Two things must be re-added:

- **Ingress.** The developer's browser is on the host, possibly on another machine (see
  AGENTS.md "the server filesystem is not the user's filesystem" — the same split applies
  to ports). Phoenix runs a userspace forwarder: host `127.0.0.1:<allocated>` → jail
  `127.0.0.1:3000`, with the mapping surfaced in the UI. Ports are *discovered* by polling
  the jail's `/proc/net/tcp`, not declared, so no per-project config is needed.
- **Egress.** Needed for `uv pip install`, `cargo fetch`, `git push`. Rootless options:
  `pasta`/`passt` (preferred, no extra privilege), `slirp4netns` (fallback), or none
  (hardened mode). Make it a per-project setting: `none` / `proxied` / `host` (share the
  host netns, explicitly opting out of network isolation).

## Portability: capability tiers, detected not assumed

This dev host is WSL2 aarch64 Arch: `unshare`/`nsenter` present, unprivileged userns
enabled, but **no** `bwrap`, `podman`, `pasta`, or `slirp4netns`. macOS has no namespaces
at all. So the feature must degrade explicitly rather than fail:

| Tier | Requires | Delivers |
|---|---|---|
| **full** | Linux + unpriv userns + pasta/slirp4netns | all three goals |
| **no-egress** | Linux + unpriv userns | all three goals; jail cannot reach the internet |
| **fs-only** | a `nono` backend (macOS/Linux) | filesystem containment + network *block*; no per-project localhost |
| **none** | — | today's behaviour; feature reports unavailable with a reason string |

The tier must be a typed value surfaced to the UI with a human-readable reason, mirroring
how `nono::Sandbox::support_info()` is already surfaced (`specs/projects` REQ-PROJ-013).
Never a silent downgrade.

## Integration points in Phoenix (survey)

- `crates/phoenix-tools/src/bash/sandbox.rs` — generalize `ExploreReadOnlyPolicy` into a
  reusable policy type; the jail is the same idea with a longer lifetime.
- `crates/phoenix-tools/src/bash/operations.rs` (`Command::new("bash")`) — must join the jail.
- `crates/phoenix-tools/src/tmux/*` — the tmux **server** must start inside the jail or
  panes escape it; its socket path must live somewhere jail-visible.
- `crates/phoenix-terminal/src/spawn.rs` — PTY child joins the jail.
- `crates/phoenix-browser` — decide deliberately: inside the jail it can reach the
  project's `localhost:3000` (desirable) but needs `/dev/shm` and a wider syscall set.
- WorkScope lifecycle + `./dev.py reap` — jail is created/torn down with the WorkScope;
  orphan reaping becomes namespace teardown.

## Proposed phasing

1. **Spike + capability detection.** Prove rootless `unshare -Umnpiu` + ro-root bind +
   rw-project on this host; land the tier detector and surface it. No behaviour change.
2. **Jail supervisor + bash.** One WorkScope, bash only, egress `host` so nothing breaks.
   Delivers fs + pid isolation.
3. **Network isolation + port forwarding + discovery UI.** Delivers the `localhost:3000` promise.
4. **tmux, terminal panel, browser join the jail.** Closes the escape hatches.
5. **Cache tiering + synthetic HOME + credential allowlist.**
6. **cgroups (memory/pids caps) + teardown-as-kill-switch.**

Each phase is independently shippable and revertible.

## Open questions for the user

1. Egress default: `proxied` (requires installing pasta/slirp4netns) or `host` (works
   today, weaker isolation)?
2. Must this work on macOS, or is Linux-full / macOS-fs-only acceptable?
3. Jail opt-in per project, or default-on with an escape hatch?

## Deliverable of this task

Spec-first: produce `specs/project-sandbox/requirements.md` (REQ-PSBX-*),
`specs/project-sandbox/project-sandbox.allium` (jail lifecycle is a genuine state machine
with preconditions — a good Allium candidate), an ADR under `specs/adrs/` recording the
namespaces-without-an-image decision, plus the phase-1 spike and capability detector.
Phases 2+ get their own tasks.
