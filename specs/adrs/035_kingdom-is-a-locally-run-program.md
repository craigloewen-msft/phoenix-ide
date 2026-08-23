# ADR-035: Kingdom is a locally-run program, not a managed service

- **Status:** Accepted
- **Date:** 2026-07-24
- **Affects:** REQ-RU-001 through REQ-RU-010 (retired), REQ-DEPLOY-* (retired),
  REQ-DEPINFO-* (reduced)

## Context

Kingdom is used as a local development tool: an operator runs it on their own
machine, against their own checkouts, and rebuilds it from source when they want
newer code. Around that usage the codebase had accumulated the machinery of a
deployed service — in-app release discovery and approval, systemd/launchd/bare
supervisor backends, staged transactions with manifests and rollback,
runtime-ownership probing, TLS certificate issuance, and privileged deploy
helpers.

That machinery imposes real costs on every reader and every change. It spans
three languages, requires Python and `uv` on the host at upgrade time, and
fetches a controller script over the network to execute locally. It also forces
unrelated features to reason about a world they never actually inhabit: whether
the viewing browser is remote, whether the process is supervised, whether an
upgrade is mid-flight.

None of it serves the operator who builds and runs the program locally.

## Options considered

1. **Keep the deployment product, port its Python to Rust.** Preserves
   self-update and service management, removes the runtime Python dependency and
   the download-and-execute-a-script shape. But it is weeks of work on the most
   delicate code in the repo — a live supervisor handover and privileged helpers
   referenced by unit files already on deployed hosts — to preserve capabilities
   that local usage does not need. This was the natural next step under ADR-018
   and ADR-019, both of which assumed a managed production installation was a
   goal worth engineering toward.

2. **Keep the machinery, leave it unmaintained.** Cheapest today. But dead code
   that still compiles and still routes is worse than no code: it must be kept
   building, it appears in searches, and it keeps teaching every new reader that
   Kingdom is a service.

3. **Delete it; the program is built and run locally.** Removes the capability
   outright and with it roughly 13,000 lines, one runtime language, and the
   entire remote/supervised problem space.

## Decision

Kingdom is a program you build and run locally. Upgrading is rebuilding and
relaunching; there is no in-app update, no service manager integration, and no
background daemon.

Option 3 wins because the capability, not merely its implementation, is what
fails to earn its place. Porting it (option 1) would spend the project's hardest
engineering on preserving something no user of a local tool reaches, and would
leave the same conceptual weight — ownership states, transactions, rollback — in
every reader's path.

This supersedes ADR-018, whose approval-bound preview model presumed in-app
installation is a capability worth having, and ADR-019, whose positive-evidence
ownership rule existed to decide whether such an installation was eligible. Both
decisions were sound given that premise; the premise is what changed.

## Consequences

- **Positive:** Python is no longer a runtime dependency of the shipped program,
  and nothing downloads a script to execute during upgrade. Features that
  previously had to reason about remote viewers or supervised processes collapse
  to their local case — `client_is_local` and socket-activation handover stop
  being decisions at all. The surviving `dev.py` becomes dev-only tooling with
  no shipped surface, which makes a later port to `cargo xtask` mechanical.
- **Negative:** Kingdom cannot update itself, cannot be managed by systemd or
  launchd, and does not survive a reboot. Operators who were running it as a
  long-lived service must relaunch it manually. Restoring any of this means
  rebuilding it, not reverting a flag.
- **Neutral:** Hosts with an existing systemd unit, launchd plist, or bare
  supervisor keep those artifacts on disk; they simply reference a binary that
  no longer cooperates with them and should be removed by hand.

## References

- Supersedes ADR-018 (release previews and approval-bound installations) and
  ADR-019 (runtime ownership requires positive evidence).
- Retires `specs/release-updates/`, `specs/production-deployment/`,
  `specs/launchd-deployment/`; reduces `specs/deployment-info/`.
- Removes `api::release_updates` and `api::installation_ownership`; reduces
  `api::local_reveal::client_is_local` and `hot_restart`.
