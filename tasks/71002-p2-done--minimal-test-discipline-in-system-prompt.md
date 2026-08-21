# Add a minimal-test discipline directive to the base system prompt

## Problem

Phoenix agents habitually add large numbers of low-value tests to whatever
project they work on: tests that restate the implementation, assert on
trivial getters, duplicate coverage already provided by an existing test, or
exercise scenarios nobody has a stake in. Nothing in the system prompt tells
the agent that tests have a cost, so the model falls back on its default
"more tests is better" prior.

The fix belongs in the prompt layer that applies to *every* project, not in
this repo's `AGENTS.md` — the complaint is about Phoenix's behaviour in any
codebase it touches.

## Where

- `crates/phoenix-core/src/llm_language.rs` — holds all system-prompt text
  variants, one arm per `LlmLanguage` (`PhoenixNative`, `Caveman`).
  `base_prompt()` is the head of every prompt; `mermaid_rendering_hint()` is
  the precedent for a short always-appended directive.
- `crates/phoenix-ide/src/system_prompt.rs` — `build_system_prompt_with_options`
  assembles: persona-or-base → mermaid hint → project guidance → skills →
  worktree note → mode block → sub-agent suffix.

## Plan

1. Add `pub fn testing_discipline_hint(lang: LlmLanguage) -> &'static str` in
   `llm_language.rs`, next to `mermaid_rendering_hint`, with both language
   arms. Content (phoenix-native), kept tight — prompt budget matters:

   > Tests are a liability as well as an asset: every test costs review time,
   > runtime, and future maintenance. Add the minimal set of tests that
   > actually earn their place — typically a test for behaviour a user or
   > caller depends on, a regression test pinning a bug you just fixed, or a
   > test for a non-obvious edge case or invariant. Do not add tests that
   > restate the implementation, assert trivial accessors or constants,
   > duplicate coverage an existing test already provides, or exist only to
   > raise a coverage number. Prefer one precise test over several
   > overlapping ones. If a change needs no new test, say so instead of
   > inventing one; follow the project's existing testing conventions when
   > they are stricter than this.

   Caveman arm: short paraphrase in the established register.

2. Append it in `build_system_prompt_with_options` immediately after the
   mermaid hint, so it applies to all modes, personas, and sub-agents. It is
   deliberately *before* `<project_guidance>` so a project's own `AGENTS.md`
   testing rules override it by recency.

3. Also apply it to the persona/sub-agent path — no special-casing needed if
   it goes where the mermaid hint goes (that line already runs for personas).

4. Check the other prompt entry points that bypass `build_system_prompt_*`
   and decide, explicitly, whether each needs it:
   `build_coordinator_system_prompt` (read-only surveyor — no),
   `chain_qa_agent_system_prompt` and `COMMISSION_REVIEW_SYSTEM` (reviewers
   that can *recommend* tests — likely yes, a one-line variant).

## Verification (deliberately small — per the rule being added)

- One test in `llm_language.rs` asserting every `LlmLanguage::ALL` variant
  returns a non-empty testing hint (mirrors the existing catalog-coverage
  test's shape).
- Extend the existing `test_build_system_prompt_with_guidance` /
  persona test assertions rather than adding new test functions, to confirm
  the directive is present and ordered before `<project_guidance>`.
- No new snapshot or per-mode test — the assembly path is already covered.

## Out of scope

- Changing this repo's `AGENTS.md` testing guidance (separate concern).
- Any tool-level enforcement (e.g. rejecting test files). Prompt-level
  guidance first; measure before adding machinery.
