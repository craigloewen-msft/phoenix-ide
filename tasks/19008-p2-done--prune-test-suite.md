# Prune the test suite down to a critical, high-signal subset

## Why

The suite has grown far past the point of paying for itself:

| Metric | Count |
|---|---|
| Rust test attributes (`#[test]` / `#[tokio::test]`) | ~2,818 |
| Rust LOC in `#[cfg(test)]` blocks / `proptests.rs` / `tests/` | ~149,600 of ~247,500 (**60%**) |
| UI test files / cases | 146 files, ~2,160 `it()`/`test()`, ~50,500 LOC |
| Python `tests/devpy` files | 22 |

Worst offenders by test LOC in one file:

- `crates/phoenix-ide/src/runtime/executor.rs` — 14,916 test lines
- `crates/phoenix-ide/src/api/handlers.rs` — 14,074
- `crates/phoenix-db/src/workflow/wake.rs` — 8,937
- `crates/phoenix-db/src/lib.rs` — 7,988
- `crates/phoenix-state-machine/src/proptests.rs` — 2,408 (+1,080 `project_proptests.rs`)
- `ui/src/components/MessageList.test.tsx` — 3,337; `MessageComponents.test.tsx` — 3,245

A crude scan finds **~702 tests with ≤1 assertion and <25 lines** — the bulk of which are one-line restatements of a match arm or a table entry (e.g. `bash_check.rs` alone has 52 such tests, one per shell string, all exercising the same three code paths).

This costs real time on every `./dev.py check`, and (worse) it makes the suite unreadable: a genuine regression signal is buried under hundreds of tautologies.

## Guardrails (non-negotiable)

Deletion must be **evidence-driven, not vibes-driven**. Before deleting any test:

1. **Never delete a test that is the sole coverage of a `REQ-*` requirement or an Allium invariant/transition.** 96 Rust files reference `REQ-` IDs. Build the requirement→test map first (grep `REQ-` in `crates/` + `specs/*/executive.md` verification tables) and treat those tests as protected.
2. **Never delete a regression test tied to a fixed bug** (identifiable by task-ID references or `regression`/`does_not_`/`no_longer` naming) unless an equivalent survives.
3. **Coverage must not drop on critical paths.** Take a `cargo llvm-cov` (or tarpaulin) baseline for `phoenix-state-machine`, `phoenix-db` persistence/migrations, `phoenix-tools/src/patch`, and `bash/sandbox` before and after. Any line that goes from covered → uncovered in those modules is a blocker.
4. **Delete whole tests, not assertions.** Weakening a surviving test is worse than removing a redundant one.

## What to delete (in priority order)

1. **Table-restatement clusters** — N near-identical single-assert tests over the same code path. Collapse into one parameterized/table-driven test with the same input set (same coverage, ~1/20th the lines). Prime targets: `bash_check.rs` (52), `phoenix-llm/src/registry.rs` (32), `phoenix-core/src/domain/db_schema.rs`, `patch/matching.rs`.
2. **Unit tests fully subsumed by a proptest** in the same module (or vice versa — keep whichever is cheaper and stronger; usually keep the proptest + 2–3 named edge cases, drop the rest).
3. **Serde round-trip / getter / Display tests** for types with no hand-written impls — these test `derive`, not us.
4. **Duplicate coverage across layers** — the same behaviour asserted in a Rust handler test, an SSE parity test, *and* a UI test. Keep the one closest to the invariant; drop the echoes. `handlers.rs` + `sse.rs` + `ui/src/sseSchemas.test.ts` is the obvious triple.
5. **UI tests asserting DOM/markup shape** rather than behaviour (class names, element ordering with no semantics). Keep interaction and state-machine tests.
6. **Snapshot-ish giant fixtures** in `MessageList.test.tsx` / `MessageComponents.test.tsx` that re-assert the same render contract per block type — collapse to one per distinct branch.

## Explicitly out of scope (keep)

- `phoenix-state-machine` transition + invariant tests and its proptests (the deterministic core).
- Migration tests in `phoenix-db/src/migrations.rs` (schema evolution is unrecoverable when wrong).
- `bash/sandbox.rs` and path-admission tests in `handlers.rs` (security boundary).
- `patch/` executor + matching correctness tests.
- Crash-recovery / durable-workflow (`wake.rs`, `direct_turn.rs`) *behavioural* tests — but its 8,937 lines are fair game for dedup within that constraint.
- `tests/devpy` — cheap and guards the dev workflow.

## Plan

1. Build the protected-set map (REQ-IDs, Allium obligations, regression-named tests) and commit it as a scratch artifact for review.
2. Capture `cargo llvm-cov` baseline + `./dev.py check --all` wall-clock baseline.
3. Prune per category above, **one commit per crate/category**, so any single deletion batch is revertible.
4. Re-run coverage; diff against baseline; restore anything that uncovered a protected line.
5. Report final numbers: tests before/after, test LOC before/after, `check` wall-clock before/after, coverage delta per critical module.

## Success criteria

- Test LOC share drops from ~60% of the Rust tree to **≤35%**.
- `./dev.py check --all` wall-clock improves measurably (report the number; no target imposed).
- Zero coverage regression on the protected modules listed above.
- Every deleted cluster is justified in its commit message by category (1–6).
