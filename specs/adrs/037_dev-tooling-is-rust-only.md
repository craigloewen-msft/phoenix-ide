# ADR-037: Dev tooling is Rust-only

- **Status:** Accepted
- **Date:** 2026-05-26
- **Affects:** methodology-level

## Context

Starting Kingdom locally required a 7,887-line Python script, `dev.py`. It was
the only supported entry point because it was the only thing that read
`.phoenix-ide.env` / `.phoenix-ide.dev.env` and passed them to the server — the
repo's own instructions said "do NOT use `cargo run` directly". Around that
load-bearing core it had accreted incremental check-lane gating with a crate
reverse-dependency closure, an OpenTelemetry tracer for the dev commands
themselves, a CPU-profiling harness with generated nextest configs, fourteen
Ladle screenshot-capture subcommands, a TLS certificate-authority CLI, a task
file validator, and per-worktree port-offset hashing with orphan reaping. A
second Python program (`tests/e2e/run.py`, 1,774 lines) drove the API-boundary
tests, a third (`phoenix-client.py`) was a CLI API client, and ~3,000 lines of
Python unit tests existed solely to test `dev.py`. Roughly 10,000 lines of
Python sat in front of a Rust project.

Most of that surface served the tooling rather than the developer. Lane gating
existed because `check` was slow; the profiling harness existed to measure the
lane gating; the tracer existed to observe the profiling. CI encoded the whole
shape as five conditionally-executed jobs plus a plan-computation job.

## Options considered

1. **Keep `dev.py`** — no migration cost, and the incremental gating genuinely
   saves CI minutes. But it keeps Python as a hard dependency of a Rust
   project, keeps `cargo run` unsupported, and leaves ~10k lines whose failure
   modes nobody can hold in their head.
2. **Port `dev.py` to Rust at parity** — one language, same features. But it
   preserves the accidental complexity in a new language, and the parts most
   expensive to port (lane gating, profiling, screenshot capture) are exactly
   the parts with the weakest justification.
3. **Delete the machinery; port only the load-bearing slice** — accept losing
   incremental gating and QA automation in exchange for a dev CLI a person can
   read in one sitting.
4. **No dev CLI at all** — shell aliases plus `cargo run`. Simplest, but
   nothing then supervises the Vite dev server or records pids/ports, so
   "start everything" becomes an undocumented ritual.

## Decision

Option 3. All Python is removed. A single `crates/xtask` binary, invoked as
`cargo x`, provides seven commands: `up`, `down`, `restart`, `status`, `check`,
`seed`, `codegen`.

The root cause is fixed rather than re-wrapped: the server loads
`.phoenix-ide.env` and `.phoenix-ide.dev.env` itself at startup, so
`cargo run -p phoenix_ide` is a supported way to run Kingdom. `cargo x up` is
then genuinely optional convenience — it adds the release build, the Vite dev
server, and pid/port bookkeeping, and nothing else.

`check` is a flat ordered list of steps that always runs to completion and
prints a pass/fail summary. There are no lanes, no path gating, and no plan
file, so CI is one job running `cargo x check`. The e2e scenarios are a
`#[tokio::test]` in `crates/phoenix-ide/tests/e2e.rs` that spawns the real
binary against the mock provider, so they run under plain `cargo test`.

Deleted with no replacement: dev-command OTel tracing, `check` CPU profiling,
lane gating and `check-plan`, the `--pretty` lane table, `qa *` screenshot
capture, `tls ca|issue|install`, `graph`, `audit-specs`, `tasks
validate|fix`, `reap`/orphan-DB pruning, and the perf-hunt and Ladle-fixture
skill chains built on those verbs.

## Consequences

**Buys.** One language and one build system. `cargo run` works. The dev CLI is
~700 lines of Rust that is type-checked, clippy-linted, and tested by the same
`check` it implements. CI is one job instead of six. A new contributor needs
Rust and Node, not Rust, Node, Python, and `uv`.

**Costs.** CI wall-clock regresses: every push runs the full check rather than
the gated subset, and the check no longer splits across runners. This is
accepted deliberately — the gating was bought with the complexity being
removed, and if `check` is too slow the honest fix is a faster test suite.
QA screenshot capture loses its CLI verb; the `pnpm qa:*` scripts it wrapped
still exist and an agent can drive Ladle with browser tooling. Dev TLS
certificate minting is gone; the server's own `PHOENIX_TLS=auto|manual`
remains. Seed fidelity drops: the branch-mode diff-review fixture, the
ContextExhausted fixture, and the QA/perf fixtures are no longer seeded, so
those UI states must be reached by using the app.
