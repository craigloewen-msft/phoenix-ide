# A `bad request` error strands the conversation: make every persisted parent `Error` resumable

## Symptom

A conversation that hits a "bad request" error is stuck. The error banner shows
no Retry and no Dismiss, the composer disappears, and the only guidance is
*"Start a new conversation to continue."* The task cannot be continued.

## Root cause: two contradictory policies over the same state

The state machine and the resume-policy table disagree about whether
`ConvState::Error` accepts a new user message.

**The state machine says yes, unconditionally.** `transition_core` has one arm
for user messages:

```rust
(CoreState::Idle | CoreState::Error { .. }, CoreEvent::UserMessage { .. })
    => LlmRequesting { attempt: 1 } + RequestLlm
```

No `error_kind` guard. `check_user_message_acceptable` mirrors it:
`ConvState::Idle | ConvState::Error { .. } => Ok(())`. So the backend will
happily resume a conversation sitting in `Error { error_kind: InvalidRequest }`.

**The policy table says no.** `ErrorKind::InvalidRequest.user_resume_policy()`
is `NotResumable`, and that single fact closes every door the user can see:

| Surface | Behaviour when `can_user_resume == false` |
|---|---|
| `ErrorBanner.tsx` | Hides both Retry and Dismiss; renders the "start a new conversation" hint |
| `ConversationPage.tsx` | Gates the composer on `error?.can_user_resume`, so no input box |
| `dismiss_error` handler | 409 `non_resumable_error` |
| `transition_parent` `DismissError` arm | Guarded on `is_user_resumable()`, falls through to `InvalidTransition` |

So `NotResumable` does not actually prevent resumption — the message path is
wide open server-side. Its *only* effect is to hide the affordances that would
let the user walk through it. That is the bug.

`specs/bedrock/bedrock.allium` justifies the restriction with a claim that is
false against the implementation:

> Returning it to idle would reopen the normal idle -> llm_requesting message
> path (UserSendsMessage) that the resume policy explicitly denies.

The resume policy denies nothing; `transition_core` never consults it.

## Why this fires so often

`LlmError::from_http_status` funnels *every* 4xx that is not 401/403/429 into
`InvalidRequest`:

```rust
400..=499 => Self::invalid_request(format!("Bad request ({status}): {body}")),
```

That sweeps in 404 (model id no longer served), 408 (request timeout), and 413
(payload too large) alongside genuine malformed-request 400s. Most of these are
transient or fixable by the user switching model or sending something
different — exactly the recovery the dead-end policy forbids.

## The invariant to establish

> Every `ErrorKind` reachable as a persisted parent `ConvState::Error` is
> user-resumable, because the state machine already accepts a user message from
> that state.

Kinds reachable there: `Auth`, `RateLimit`, `UsageLimitReached`, `Network`,
`InvalidRequest`, `InvalidResponse`, `ServerError`, `ServerOverloaded`,
`TimedOut`, `Cancelled`, `ContentFilter`. Three are currently `NotResumable`.

`ContextExhausted`, `SubAgentError` and `TurnLimitExhausted` stay
`NotResumable`: they are never parent `Error` (context exhaustion is
intercepted into `ConvState::ContextExhausted`, the other two are sub-agent
`Failed` kinds), and `check_user_message_acceptable` correctly rejects those
states.

## Plan

### 1. Flip the policy for the three reachable kinds

In `crates/phoenix-core/src/domain/db_schema.rs` (`ErrorKind`) and
`crates/phoenix-core/src/domain/llm_error_kind.rs` (`LlmErrorKind`), move
`InvalidRequest`, `ContentFilter` and `Cancelled` from `NotResumable` to
`Resumable` in `user_resume_policy()`.

`auto_retry_policy()` is untouched — a 400 must never be auto-hammered. This is
precisely the auto-retry-vs-user-resume split REQ-LLM-006 already calls for; it
was just applied inconsistently to this kind.

Update the expected rows in the two existing table tests
(`all_error_kinds_have_explicit_auto_retry_and_user_resume_policy`, one per
crate).

### 2. Pin the invariant so it cannot drift back

Add one test in `crates/phoenix-state-machine/src/transition.rs`: for every
`ErrorKind`, if `check_user_message_acceptable(&ConvState::Error { error_kind })`
returns `Ok`, then `error_kind.is_user_resumable()` must hold. This is the same
drift-protection shape as the existing
`prop_check_user_message_acceptable_matches_transition`, and it makes the
"banner hides the door the state machine left open" bug class unrepresentable.

This is the only new test the change needs. The existing policy-table tests and
`dismiss_error_from_non_resumable_error_is_invalid` already cover the rest
(that last one needs its fixture kind swapped to one that is still
non-resumable, e.g. `ContextExhausted`).

### 3. Mirror the table in the UI

`ui/src/errorPresentation.ts` duplicates the policy client-side. Move
`invalid_request`, `content_filter` and `cancelled` into the
`can_auto_retry: false, can_user_resume: true` group. Update the
`invalid_request` case in `ui/src/components/ErrorBanner.test.tsx`, which
currently asserts the dead-end rendering.

The non-resumable branch of `ErrorBanner` stays — `ErrorPresentation` is also
built for `CreationFailed` / `Failed` states whose kinds remain non-resumable.

### 4. Stop mis-classifying a timeout as a bad request

In `LlmError::from_http_status`, route `408` to `Self::network(..)` before the
`400..=499` catch-all. A request timeout is retryable and is currently
presented to the user as a permanent malformed request. One assertion added to
the existing `from_http_status` test covers it.

### 5. Specs

- **New ADR** under `specs/adrs/` recording the reversal: a persisted parent
  error is resumable by construction, because the state machine's user-message
  arm is unguarded; the previous "dead end" decision hid affordances without
  closing the path. Add it to `specs/adrs/README.md`.
- `specs/bedrock/bedrock.allium` — correct the `UserDismissesError` guidance:
  drop the false "the resume policy explicitly denies" rationale and update the
  enumerated `user_resumable` kinds.
- `specs/llm/requirements.md` REQ-LLM-006 — add the clause that a persisted
  conversation error which the state machine will accept a message from is
  classified user-resumable regardless of auto-retry policy.
- `specs/conversation-ui/requirements.md` REQ-CONV-021 — its non-resumable
  example list says "usage-limit exhaustion or context exhaustion"; usage-limit
  has been `Resumable` in code for some time, so this is pre-existing drift.
  Reduce the example to context exhaustion.
- Touch the matching `executive.md` rows.

## Verification

- `./dev.py check`
- Manual: drive a conversation into a 400 (a mock provider bad-request response
  is the cheapest path), confirm the banner offers Retry and Dismiss, that
  Retry resumes the turn, and that Dismiss returns the conversation to idle
  with the composer available.

## Out of scope

- Broader re-classification of 4xx (404 → a "model unavailable" kind, 413 →
  context-window family). Worth doing, but each needs its own user-facing
  recovery story; `InvalidRequest` being resumable makes them all survivable in
  the meantime.
- The orphaned-`tool_use` shape of a permanent 400. `reset_all_to_idle` already
  repairs it on restart via `repair_orphaned_tool_use`.
