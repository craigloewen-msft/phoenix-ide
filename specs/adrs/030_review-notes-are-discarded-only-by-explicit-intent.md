# ADR-030: Pending review notes are discarded only by explicit user intent

- **Status:** Accepted
- **Date:** 2026-05-19
- **Affects:** REQ-PF-008, REQ-PF-009, REQ-PF-010, REQ-PF-011, REQ-PF-017

## Context

A reviewer annotates lines in the file, diff, and message viewers; the notes
accumulate into a pending pile that is later formatted and sent to the agent as
one message. The pile is client state — nothing is written to the server until
the user sends.

The pile is scoped to a conversation, and that scope was originally realised by
owning the store at the conversation route and rebuilding it whenever the route
parameter changed. Scope isolation and store lifetime were therefore the same
mechanism: a pile could not leak between conversations because it did not
survive the transition.

That conflation makes ordinary navigation destructive. Leaving the conversation
route — to the conversation list, to another conversation, to any other surface
— unmounts the owner and takes the pending pile with it, silently and with no
confirmation. The reviewer finds out on returning to an empty panel. The
existing unsaved-notes guard covers only viewer exit, so the lossy path is also
the unguarded one.

The question is how long a pending note should live, and what may end it.

## Options considered

1. **Keep the pile bounded to one conversation visit** (the superseded
   decision, stated in the original REQ-PF-011 as "notes are ephemeral per
   review session"). Simple, and no lifetime to manage. It fails the actual use
   — a reviewer routinely leaves a conversation mid-review to consult something
   else — and destroys work as a side effect of an action that does not mean
   "discard".
2. **App-wide in-memory piles, keyed by conversation, discarded only by send or
   explicit clear.** Notes survive navigation and conversation switches for the
   lifetime of the session. Requires separating store ownership from scope
   selection, and an explicit rule for scopes whose conversation no longer
   exists. A page reload still clears.
3. **Browser-local persistence** (localStorage, as message drafts use).
   Additionally survives reload. Costs a serialisation format for note anchors
   — which reference lines in files and diffs that may have changed by the time
   the notes are rehydrated — plus a staleness policy and a storage-cleanup
   path.
4. **Server-side persistence.** Notes become durable data, surviving reload and
   following the user across browsers. Costs a table, routes, wire types, and
   sync; and it promotes an inherently transient artifact — a pile that exists
   to be turned into one chat message — into persistent state.

## Decision

Option 2. A pending note is discarded only when the user sends the pile, clears
it, or deletes the note. No navigation event discards notes.

What makes it the right cut is that it fixes the whole reported failure with
the smallest surface: the loss is caused by *store lifetime*, not by *absent
persistence*. Moving the store above the router and keying piles by
conversation removes the loss without introducing a serialisation format for
anchors whose referents can change underneath them (option 3) or a persistence
layer for data that exists only to become a chat message (option 4).

Store ownership and scope selection become separate concerns — a provider that
owns the piles, and a scope component that declares which one is active — so
the conflation that caused the bug cannot be reintroduced by moving a provider.

The one non-user discard is a conversation ceasing to exist: its scope key no
longer denotes anything, and the server may reuse the identifier, which would
otherwise surface a dead conversation's notes under a live one. This is
cleanup of a dead scope, not a discard of live work.

Reload clears the piles. This is accepted rather than merely tolerated: the
reviewer's own session is the natural bound for work that is about to become a
single message, and reload is an explicit act rather than an incidental one.

## Consequences

- **Positive:** The reported loss is gone — review survives leaving the
  conversation and coming back. Discard is confined to actions that mean
  discard. Scope isolation is now enforced by keying rather than by
  destruction, so it holds even with two scopes mounted at once.
- **Negative:** Piles now outlive the surface that created them, so a scope
  whose conversation disappears must be cleaned up explicitly — a lifetime
  obligation that did not exist when the store died with the route. A reload
  still loses pending notes, which remains a real (if narrower) way to lose
  work, and the UI gives no warning before it.
- **Neutral:** Piles are keyed by the conversation's route slug. The same
  conversation reached by id and by slug therefore resolves to two distinct
  piles; unifying them requires a scope key derived from conversation identity
  rather than route shape. Durability across reloads (options 3 and 4) remains
  available as a later decision — this one does not foreclose it.

## References

- `specs/prose-feedback/requirements.md` — REQ-PF-011, which this decision
  rewrote from its superseded "ephemeral per review session" form.
- `ReviewNotesProvider` (owns the piles), `ReviewNotesScope` (declares the
  active pile), `dropReviewNotesScopes` (dead-scope cleanup), and
  `useConversationsRefreshDriver` (the hard-delete cascade that calls it).
- `useFileReviewNotes`, `useDiffReviewNotes`, and `formatNotesForSend` — the
  send and clear paths that remain the only user-facing discards.
