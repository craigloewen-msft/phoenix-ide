# ADR-034: A persisted conversation error is resumable by construction

- **Status:** Accepted
- **Date:** 2026-08-24
- **Affects:** REQ-BED-006, REQ-LLM-006, REQ-CONV-021; Allium `UserDismissesError`

## Context

An `ErrorKind` carries two independent policies: `auto_retry_policy` (may the
runtime retry this in-flight, without asking?) and `user_resume_policy` (may the
user resume the persisted conversation?). The split is deliberate and correct:
an auth failure must not spin in a retry loop but must be resumable once
credentials are fixed.

`user_resume_policy` was applied on the theory that some errors are genuine dead
ends — a malformed request, a content-filter block — and that a conversation
holding one should be abandoned for a fresh one. `InvalidRequest`,
`ContentFilter` and `Cancelled` were classified `NotResumable`.

That classification turns out not to describe the system. The state machine's
user-message arm is

```rust
(CoreState::Idle | CoreState::Error { .. }, CoreEvent::UserMessage { .. })
    => LlmRequesting { attempt: 1 } + RequestLlm
```

— no `error_kind` guard, and `check_user_message_acceptable` mirrors it. So the
server already accepts a new message from *any* persisted error and resumes the
turn. `NotResumable` never closed that path; it only hid the affordances that
lead to it, because `can_user_resume` is what the error banner's Retry and
Dismiss buttons, the composer, the `dismiss_error` endpoint, and the
`DismissError` transition all gate on.

The user-visible result is a conversation that reports a bad request and offers
nothing but "start a new conversation", while the machinery behind it would have
happily continued the task. A 4xx is also a broad net: `from_http_status` routes
every non-401/403/429 4xx to `InvalidRequest`, so a stale model id or a transient
gateway response strands the work just as firmly as a genuinely malformed
request.

## Options considered

1. **Keep the classification and close the path to match it.** Add an
   `error_kind` guard to the user-message arm so a non-resumable error really
   does refuse new messages. Makes the spec's stated rationale true, but it
   deletes the one recovery route that currently works, and it is the opposite
   of what the user wants when the underlying cause was a bad model id or a
   transient gateway 4xx. It converts a UI bug into a real dead end.

2. **Leave the classification and add a bypass.** Keep `NotResumable` but expose
   a "force continue" affordance that ignores it. Two contradictory policies
   remain in the codebase, plus a third mechanism to escape them.

3. **Narrow the error taxonomy first.** Split `InvalidRequest` into permanent
   and transient sub-kinds so only truly permanent ones stay non-resumable. This
   is worth doing on its own merits, but it does not resolve the contradiction —
   whatever remains classified non-resumable still hides a path the state
   machine leaves open.

4. **Make the classification follow the state machine.** Treat "the parent
   `Error` state accepts a user message" as the ground truth it already is, and
   classify every kind reachable there as `Resumable`.

## Decision

Option 4. Reachability into `ConvState::Error` is the ground truth;
`user_resume_policy` is a projection of it for the UI, not an independent
policy that may disagree.

Concretely, `InvalidRequest`, `ContentFilter` and `Cancelled` become
`Resumable`. `auto_retry_policy` is untouched for all three — a 400 must never
be auto-hammered, which is exactly the separation REQ-LLM-006 already calls for.
`SubAgentError`, `ContextExhausted` and `TurnLimitExhausted` remain
`NotResumable`: they are not reachable as a parent `Error` (context exhaustion
is intercepted into `ConvState::ContextExhausted`, the other two are sub-agent
`Failed` kinds), and `check_user_message_acceptable` correctly rejects a message
from each of those states.

Option 1 was the live alternative and lost on user outcome: the resume path
works, users need it, and the failures reaching `InvalidRequest` are frequently
not the operator's fault and frequently not permanent.

The agreement is enforced rather than documented.
`every_reachable_parent_error_kind_is_user_resumable` drives every `LlmOutcome`
variant through `handle_outcome` from `LlmRequesting` and asserts that any kind
landing in `Error` is user-resumable. Reachability is derived from the
production path, so a new outcome or a re-classified kind is checked
automatically rather than relying on someone remembering this ADR.

## Consequences

- **Positive:** A conversation that hits a bad request can be retried,
  continued, or dismissed. No class of LLM failure strands work that is already
  recoverable server-side.
- **Positive:** One authority for "can this error be resumed", derived from the
  transition graph and pinned by a test, replacing two tables that could
  disagree silently.
- **Negative:** A user can now retry an error that really is permanent — a
  persistently malformed request will fail again identically. The cost is a
  wasted round-trip and a repeated banner; the previous behaviour spent a whole
  abandoned conversation to avoid it.
- **Negative:** `UserResumePolicy` now has only three `NotResumable` members,
  none of which are reachable as a parent `Error`. The enum is close to
  redundant at this layer, and a future change may fold it into the state
  machine entirely rather than keeping a parallel table.
- **Neutral:** `from_http_status` gains a `408` arm routing request timeouts to
  `Network` (retryable) instead of the 4xx catch-all. Narrowing the rest of the
  4xx range — 404 as "model unavailable", 413 as a context-window failure — is
  left open; each needs its own recovery story, and resumability makes them all
  survivable meanwhile.

## References

- `specs/bedrock/requirements.md` REQ-BED-006 and `specs/bedrock/bedrock.allium`
  rule `UserDismissesError`, whose prior rationale this ADR corrects.
- `specs/llm/requirements.md` REQ-LLM-006 — the auto-retry / user-resume split.
- `specs/conversation-ui/requirements.md` REQ-CONV-021 — the banner affordance.
- Code: `ErrorKind::user_resume_policy`, `LlmErrorKind::user_resume_policy`,
  `check_user_message_acceptable`, `transition_core`, `handle_outcome`,
  `LlmError::from_http_status`, `getErrorPresentation`.
