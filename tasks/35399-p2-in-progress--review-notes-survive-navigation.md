# Review comments must survive navigating away and back

## Symptom

Add comments in review mode, click away to do something else, come back to
review mode — the comments are gone. No warning, no confirmation, no recovery.

## Root cause

Pending review comments ("review notes") live in an in-memory store created by
`ReviewNotesProvider` in `ui/src/contexts/ReviewNotesContext.tsx`. Two
independent mechanisms destroy the pile:

1. **The provider is mounted inside the conversation route.**
   `ui/src/pages/ConversationPage.tsx` renders `<ReviewNotesProvider
   scopeKey={slug}>`. Navigating to the conversation list, to another
   conversation, or reloading unmounts `ConversationPage`, and the store dies
   with it.
2. **The store is rebuilt on every scope change.**
   `useMemo(() => createReviewNotesStore(), [scopeKey])` deliberately throws the
   pile away whenever the slug changes.

The provider docstring states this as intent ("Notes are NOT persisted across
page reloads or conversation switches"), and `specs/prose-feedback`
REQ-PF-011 mandates it ("notes are ephemeral per review session"; "WHEN user
reopens the same file THE SYSTEM SHALL start with zero notes").

The unsaved-notes guard that does exist (`useFocusedReviewExit`) only fires on
*viewer* exit, not on route change — so the destructive path is also the
unguarded one.

## Decision

Notes persist **in memory, app-wide**, and are discarded **only** by an
explicit user action: Send, Clear All, or deleting individual notes.

- Navigating away and back, and switching conversations and back, preserve the
  pile.
- A full page reload still clears it (no storage layer). This is the accepted
  trade for the smallest correct change; browser-local or server-side
  durability is a separate, larger decision.

## Plan

### 1. Rework the store to hold one pile per scope

`ui/src/contexts/ReviewNotesContext.tsx`:

- `createReviewNotesStore()` holds `Map<scopeKey, ReviewNote[]>` instead of a
  single `ReviewNote[]`. Created **once**, never rebuilt — remove the
  `scopeKey` dependency on the `useMemo`, and with it the eslint-disable and
  the "reset trigger" comment that documents the current behaviour.
- A pile that drops to zero notes is removed from the map, so the map does not
  grow unbounded across a long session.
- Split the provider in two, so store lifetime and scope selection are separate
  concerns and cannot be conflated again:
  - `<ReviewNotesProvider>` — owns the store. Mounted in `ui/src/App.tsx`
    alongside `ConversationProvider` / `ChainProvider`.
  - `<ReviewNotesScope scopeKey={slug}>` — declares which pile is active.
    Mounted where `ReviewNotesProvider` sits today, in `ConversationPage`.
- Commands and selector hooks resolve the active scope from
  `ReviewNotesScope`. With no active scope they throw, exactly as they throw
  today with no provider — a review-note consumer outside a conversation is a
  bug, and must stay loud rather than silently writing to a nowhere-pile.
- `getSnapshot`, `clear`, and the selector hooks all operate on the **active
  scope's** pile. This preserves today's within-conversation semantics: Send
  All still drops the whole pile for that conversation (file notes, diff notes,
  and message notes together), and never touches another conversation's.

Scope key stays the route slug, matching `DraftStore`'s precedent. Note the
pre-existing aliasing caveat: `/c/<id>` and `/c/<slug>` for the same
conversation resolve to different scope keys and therefore different piles.
That is unchanged by this task and explicitly out of scope — today both piles
are lost anyway.

### 2. Remove the remaining implicit clear paths

- `ConversationPage`: `<ReviewNotesProvider scopeKey={slug}>` →
  `<ReviewNotesScope scopeKey={slug}>`.
- `App.tsx`: mount `<ReviewNotesProvider>` above the routes.
- Audit the `commands.clear()` call sites (`useDiffReviewNotes`,
  `useFileReviewNotes`, `MessageViewer`) — all are reached from explicit Send /
  Clear All, so they stay. Confirm none are reachable from an effect or an
  unmount path.
- Keep `showPanel` / `annotating` / `highlightedNoteId` as component-local
  state. Those are transient view state, not user work; resetting them on
  unmount is correct.

### 3. Clean up piles for conversations that no longer exist

The hard-delete cascade in `ui/src/conversation/useConversationsRefresh.ts`
already drops per-slug state (`clearLastViewer`, `clearTerminalPaneStorage`,
`draftStore.remove`). Add the review-notes pile to that cascade so a deleted
conversation does not strand notes, and so a slug reused by a future
conversation cannot inherit them. This is cleanup of a dead scope, not an
implicit discard of live work.

### 4. Tests

- `ui/src/contexts/ScopedProviders.test.tsx` currently asserts the bug:
  *"clears the notes pile when scopeKey changes"*. Invert it — a scope change
  must **preserve** the pile, and returning to the original scope must return
  the original notes.
- Add: pile survives unmount/remount of the scope component (the
  navigate-away-and-back case, which is the reported symptom).
- Add: notes in scope A are not visible from scope B (isolation is preserved by
  the map, not by destruction).
- Add: `clear()` empties only the active scope.
- Add: hard-delete cascade removes the pile for the deleted slug.
- `ui/src/contexts/ReviewNotesContext.test.tsx`: the render-isolation
  guarantees must still hold — a mutation in one scope family must not
  re-render an unrelated consumer.
- `ui/src/fixtures/metaViewer/renderFixture.tsx` nests provider + scope. No
  back-compat shim that accepts `scopeKey` on the provider — one way to do it.

### 5. Specs

- `specs/prose-feedback/requirements.md` — rewrite REQ-PF-011 ("Note
  Persistence Within Session"). It currently mandates the bug. New statement:
  pending notes persist for the lifetime of the application session and are
  discarded only by send or by explicit clear; reopening a file, closing a
  viewer, or navigating between conversations preserves them. State it
  timelessly — no "previously", no task references.
- `specs/prose-feedback/executive.md` — update the REQ-PF-011 status row, whose
  note currently reads "Notes cleared on close".
- `specs/adrs/030_*.md` — new ADR recording the reversal: context (notes were
  scoped to a conversation visit for simplicity), the options (app-wide
  in-memory / browser-local / server-side), the decision (app-wide in-memory,
  explicit-discard-only), and the consequence (a page reload still clears;
  durability across reloads remains open). Add it to `specs/adrs/README.md`.

## Verification

- `./dev.py check`
- Manual, against the reported repro: open a conversation → review mode → add
  two comments → navigate to the conversation list → back into the conversation
  → reopen review mode. Both comments are present, the badge count is right,
  and Send All still sends both.
- Manual, isolation: add a comment in conversation A, switch to B, confirm B's
  pile is empty, return to A, confirm A's comment is still there.
- Manual, explicit discard: Clear All empties the pile and it stays empty after
  navigating away and back.

## Out of scope

- Surviving a page reload (needs a storage layer).
- Server-side note persistence / cross-device sync.
- The `/c/<id>` vs `/c/<slug>` scope-key aliasing described above.
- Any change to note formatting or the send path.
