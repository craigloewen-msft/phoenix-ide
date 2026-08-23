# Strip deployment machinery: make Phoenix a locally-run program

Phoenix currently carries a full service-deployment product — in-app release
updates, systemd/launchd/bare-supervisor backends, transaction manifests with
rollback, runtime-ownership probing, TLS certificate issuance, and a Python
controller downloaded from GitHub and executed at upgrade time. None of it is
the IDE.

The target is: **build it, run it, locally.** No daemon, no background service,
no self-update, no privileged helpers. Rebuild and relaunch is the upgrade
mechanism. This deletes roughly 13,000 lines and removes Python (`uv`) as a
runtime dependency of the shipped program.

## Non-goals

- Porting `dev.py` to `cargo xtask`. That is a separate, mechanical project and
  is much easier *after* this task, because what remains of `dev.py` is then
  dev-only tooling with no shipped surface.
- Removing Python from the dev toolchain. `check`, `seed`, `qa`, and codegen
  stay in `dev.py` for now.
- Changing anything in the conversation runtime, state machine, tools, LLM
  providers, or persistence.

## Phase 1 — Delete in-app release updates

Self-contained; unblocks everything else.

Backend:
- Delete `crates/phoenix-ide/src/api/release_updates.rs` (1064).
- Delete `crates/phoenix-ide/src/api/installation_ownership.rs` (426).
- Unregister routes in `crates/phoenix-ide/src/api/handlers.rs`:
  `GET /api/release-updates`, `GET /api/release-updates/transaction`,
  `POST /api/release-updates/approve`.
- Drop `installation_ownership` from `DeploymentInfo` in `api/deployment.rs`.

Frontend:
- Delete `ui/src/pages/ReleaseUpdatePanel.tsx` (363) and its test.
- Remove its embed from `ui/src/pages/AboutDeploymentPage.tsx`.
- Generated types `ReleaseUpdateSnapshot`, `ReleaseUpdateAuthority`,
  `ReleaseTransactionStatus`, `ApproveReleaseUpdateRequest`,
  `ApproveReleaseUpdateResponse` disappear via `./dev.py codegen` — never by
  hand-editing `ui/src/generated/`.

Specs:
- Delete `specs/release-updates/` (3 files).
- Add an ADR recording that in-app updates are removed in favour of
  rebuild-and-relaunch, superseding ADR-018 and ADR-019.

## Phase 2 — Delete the deployment backends

`dev.py` regions (~2,700 lines): systemd native deploy (`7585-8116`), shared
prod env/TLS preflight (`8117-8338`), bare supervisor (`8363-8731`), launchd
(`8845-9886`), release/controller mode (`9053-9421`), `detect_prod_env`
(`7559-7578`). Remove the `prod` subparser and all `cmd_prod_*` dispatchers.

`scripts/` (2,477 lines): delete `bare_supervisor.py` (808),
`launchd_deploy_helper.py` (539), `systemd_deploy_helper.py` (1130).

Tests (~3,150 lines) — delete outright, they only test the above:
- `tests/devpy/test_bare_deploy.py` (366), `test_launchd_deploy.py` (850),
  `test_systemd_deploy.py` (278), `test_systemd_deploy_helper.py` (623).
- `tests/integration/bare_supervisor_scenario.py` (177),
  `launchd_deploy_harness.py` (219), `systemd_transaction_scenario.py` (264),
  `systemd_vm_harness.py` (370).

Specs — delete `specs/production-deployment/`, `specs/launchd-deployment/`,
`specs/dome/`. Edit the specs that merely reference them:
`specs/process-inspector/requirements.md`, `specs/work-scope-ui/requirements.md`,
`specs/api/executive.md`.

Docs — delete `LAUNCHD.md`; strip prod sections from `README.md` and
`AGENTS.md`; delete the `phoenix-deployment` skill.

## Phase 3 — Collapse the remote-browser affordances

With the program local-only, machinery that reasons about a possibly-remote
viewer becomes dead weight.

- `crates/phoenix-ide/src/api/local_reveal.rs` (233 → ~30). The peer-IP /
  `if-addrs` / `X-Forwarded-For` locality gate collapses to "always local".
  Keep the folder-only (never open-a-file) rule — a real safety property, not a
  deployment artifact. Drop the `if-addrs` dependency.
- `crates/phoenix-ide/src/hot_restart.rs` (291). Socket-activation handover
  exists so a daemon can replace itself in place. Replace with a plain exit.
- `DeploymentInfo.local_access` becomes constant-true, so delete the field
  rather than leave one that can only hold one value. Update
  `ui/src/components/LocalServicesPanel.tsx` (167) to stop gating on it.
- `dev.py` TLS: delete `tls ca/issue/install` and auto-TLS path selection
  (`2057-2128`, `3728-3913`, ~158 lines). Delete `TLS.md`, and the
  `phoenix-tls` crate only if nothing else consumes it — **verify first**,
  `phoenix-terminal` may.

## Phase 4 — Simplify the About page

`ui/src/pages/AboutDeploymentPage.tsx` (1111) is built around deployment facts
that no longer exist. Reduce to: version, build commit, database path, log
path, managed-worktree cleanup.

Keep on the backend: `POST /api/deployment/disk/managed-worktrees/cleanup` and
`GET /api/deployment/disk` — genuinely useful locally.
`GET /api/about/resources` (live CPU/memory charts) is service monitoring;
delete it and drop `sysinfo` if unused elsewhere.

Rename the `/about` route and trim `specs/deployment-info/` to match what
survives, rather than deleting it wholesale.

## Phase 5 — One foreground launcher

End state: `./dev.py up` runs Phoenix and Vite in the foreground, Ctrl-C stops
both. No PID files, no port files, no reaping, no background management.

Keep: per-worktree port derivation (so parallel worktrees don't collide),
`.phoenix-ide.env` loading, build-or-reuse of the Rust binary, optional DB seed
before launch.

Delete: `cmd_reap` (~120), PID/port-file persistence, `cmd_status`, `cmd_down`,
and the backend-dispatching `cmd_restart`. `restart` becomes Ctrl-C then `up`.

Deliberately last — most disruptive to daily workflow, least valuable in lines
removed. Can be dropped if the foreground model proves annoying; phases 1–4
stand on their own.

## Verification

Each phase ends green on `./dev.py check`, plus:

- `./dev.py codegen` leaves `ui/src/generated/` clean.
- Zero orphan references after each phase: grep `release_updates`,
  `installation_ownership`, `local_access`, `bare_supervisor`, `launchd`,
  `systemd`.
- `./dev.py check --lanes spec-anchors` catches specs citing deleted symbols.
- The IDE starts, a conversation runs end to end, and a tool executes. That is
  the actual acceptance criterion.

No new tests are owed: this deletes code and its tests together, and the
surviving behaviour (folder-only reveal, worktree cleanup) already has coverage.

## Sequencing

Phases 1–2 are the bulk of the win (~9,000 lines) at near-zero risk — they
remove code no local user reaches. Phase 3 needs care around `phoenix-tls`
ownership. Phase 5 is a workflow change, not a cleanup, and should be judged
separately.
