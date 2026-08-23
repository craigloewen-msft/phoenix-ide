# Delete all Python; replace with a tiny Rust dev CLI

Remove every Python file in the repo (~10k lines) and replace the small slice of
it that is actually load-bearing with a single Rust `xtask` binary. The goal is
simplification, not parity: most of `dev.py`'s surface is machinery that exists
to serve machinery, and it goes away.

One task, one PR, no staging.

## What exists today

| File(s) | Lines | Fate |
|---|---|---|
| `dev.py` | 7,887 | ~6 subcommands survive, ported to Rust; rest deleted |
| `tests/e2e/run.py` | 1,774 | ported to a Rust integration test (subset of scenarios) |
| `phoenix-client.py` | 681 | **deleted** |
| `tests/devpy/*.py` (13 files) | ~3k | **deleted** (they only test `dev.py`) |
| `tests/test_phoenix_client.py` | 77 | **deleted** |
| `scripts/*.py` (6 files) | - | **deleted** |
| `skills/phoenix-perf-review/scripts/stats.py` | - | **deleted** with the perf-hunt skill chain |

## Target: `crates/xtask`

New workspace member, one binary, `clap` derive. Wire `.cargo/config.toml`:

```toml
[alias]
x = "run --quiet --package xtask --"
```

The developer verb becomes `cargo x up`, `cargo x check`. No shell shim, no
`uv`, no `.py` anywhere.

### Commands kept (the whole surface)

- `up [--port N] [--no-seed]` - build release binary, seed if DB empty, spawn
  Phoenix + `pnpm dev`, write PID/port files, print URLs.
- `down` - stop both from PID files.
- `restart` - rebuild Rust, restart Phoenix only.
- `status` - what's running, which ports, DB path.
- `check` - in order, failing fast: `cargo fmt --check`, `cargo clippy
  --all-targets -- -D warnings`, `cargo nextest run` (fallback `cargo test`),
  codegen-stale guard (`git diff --exit-code -- ui/src/generated/`),
  `pnpm tsc -b --noEmit`, `pnpm lint`, `pnpm vitest run`. Straight-line, no lanes.
- `seed` - populate the dev DB (see below).
- `codegen` - `cargo test` in the crate that emits `ui/src/generated/`.

### Deleted outright (no Rust replacement)

OTel dev tracing and the `_DevTracing` bootstrap; `check --profile-work` and the
whole `CheckWorkProfile` / nextest profile-config apparatus; `check-plan`,
`--lanes`, `--all`, `PHOENIX_CHECK_BASE` path-gating and the crate reverse-dep
closure; `--pretty` rich lane table; `qa *` (14 Ladle screenshot capture
subcommands); `tls ca|issue|install`; `graph`; `audit-specs`;
`tasks validate|fix`; `reap` / orphan-DB pruning / per-worktree port-offset
hashing; accelerator detection and reporting.

Rationale per group:

- **Lane gating / profiling / tracing** - infrastructure whose only user is
  itself. Plain sequential `check` on a warm cargo cache is fast enough; if it
  isn't, that is a test-suite problem to fix directly.
- **`qa`** - screenshot capture is an agent-driven workflow; the agent can drive
  Ladle with the browser tool without a bespoke CLI verb per fixture.
- **`tls`** - dev is `http://localhost`. The server already has
  `crates/phoenix-ide/src/tls.rs` for anyone who needs HTTPS; the cert-minting
  wrapper is not needed to run locally.
- **`tasks validate|fix`** - `taskmd` is a separate tool already on PATH.
- **Worktree port offsets / reap** - replaced by "bind the next free port from
  8042, write the chosen port to `.phoenix/dev-port`". Same outcome, ~20 lines
  instead of ~400.

### Env loading moves into the server

`dev.py`'s reason for existing is that `cargo run` doesn't load
`.phoenix-ide.env` / `.phoenix-ide.dev.env`. Fix that at the root: the server
loads both at startup (dev overrides layered over base, process env wins over
both), so **`cargo run -p phoenix-ide` becomes a supported way to start
Phoenix**. `xtask up` then only adds "build + also start Vite + PID files".

### Seed

Port a deliberately reduced seed to Rust, writing through `phoenix-db` types
(not raw SQL): the three direct-mode standalones, the 3-member and 2-member
chains, and the explore chain. **Dropped**: the branch-mode diff-review git
fixture, the ContextExhausted fixture, and `--repair-fixtures` QA/perf fixture
restoration - those exist for the QA/perf workflows being deleted. Expect ~200
Rust lines against ~1,000 Python.

### E2E

`crates/phoenix-ide/tests/e2e.rs`: spawn the built binary on an ephemeral port
with a temp SQLite DB and `PHOENIX_ENABLE_MOCK_MODEL=1`, drive it over reqwest +
SSE. Port the scenarios that assert real API-boundary behaviour; drop duplicates
of unit coverage. It runs as part of `cargo test`, so the separate e2e lane
disappears. Mock scenario markers in `llm/mock.rs` are unchanged.

## CI

`.github/workflows/ci.yml` collapses from five gated jobs to one `cargo x check`
step (optionally split rust / ui into two jobs for wall-clock). No plan file, no
group inventory, no `PHOENIX_CHECK_ALL` / `PHOENIX_CHECK_BASE`. `release.yml` is
untouched unless it shells to Python.

## Docs

`AGENTS.md` / `CLAUDE.md` currently spend a large section on `dev.py`
accelerators, lane reading, and check-output grepping - all obsolete. Rewrite
the "Development" section down to the six commands. Then sweep the ~895 `dev.py`
references across `README.md`, `specs/**`, `skills/**`, `.agents/skills/**`.

Sweep policy, to keep the diff reviewable:

- `AGENTS.md`, `CLAUDE.md`, `README.md`, `docs/**`: rewritten by hand.
- `skills/**` + `.agents/skills/**`: mechanical `./dev.py X` -> `cargo x X`;
  **delete** `phoenix-perf-find-target`, `phoenix-perf-hunt`,
  `phoenix-perf-preflight`, `phoenix-perf-review`, `phoenix-perf-submit`, and
  `phoenix-ladle-fixture` - each is built on a deleted verb.
- `specs/**`: only `executive.md` / `requirements.md` files whose commands are
  now wrong. Historical ADRs are **not** rewritten; they are point-in-time.
- `tasks/*-done--*.md`: not touched.

Add one ADR: `specs/adrs/NNN_dev-tooling-is-rust-only.md` - context (a 7.9k-line
Python wrapper as the only supported entry point), decision (Rust xtask +
self-loading env), consequences (lost: incremental lane gating, QA screenshot
automation, dev tracing, TLS minting; gained: one language, one build, no `uv`).

## Verification

1. `find . -name '*.py' -not -path './target/*' -not -path '*/node_modules/*'`
   returns nothing.
2. `grep -rn 'dev\.py\|uv run' --include='*.md' --include='*.yml' .` returns only
   historical ADR/task-file hits.
3. `cargo x up` from a clean worktree -> UI loads, a conversation streams.
4. `cargo run -p phoenix-ide` alone starts a working server with LLM config.
5. `cargo x check` green locally and in CI.
6. `cargo x down` leaves no listening ports.

## Risks

- **CI wall-clock regresses.** Gating and lane splitting were bought with the
  complexity being deleted. Accepted; revisit only with a measurement.
- **Seed fidelity drops.** Some UI states (diff review, ContextExhausted) will no
  longer have a seeded example. Accepted - they are reachable by using the app.
- **Ported e2e finds behaviour differences.** The Python client had its own SSE
  quirks; treat any diff as a bug in the port, not the server, until proven
  otherwise.
