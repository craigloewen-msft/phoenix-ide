// Tests for the per-scope behavior of the conversation-scoped providers used
// by ConversationPage.
//
// Pending review notes are user work in progress: they are discarded only when
// the user sends them or explicitly clears them. Navigation is not a discard.
// The store lives above the router and holds one pile per scope, so these
// tests pin both halves of that contract — piles survive scope changes and
// unmounts, and remain isolated from one another.

import { describe, it, expect } from 'vitest';
import { render, act } from '@testing-library/react';
import { useEffect } from 'react';
import {
  ReviewNotesProvider,
  ReviewNotesScope,
  dropReviewNotesScopes,
  useFileReviewNotesData,
  useReviewNotesCommands,
} from './ReviewNotesContext';
import type { ReviewNote, ReviewNotesCommands } from './ReviewNotesContext';

const PATH = '/repo/x.ts';

function NotesConsumer({
  onCommands,
  onNotes,
}: {
  onCommands: (commands: ReviewNotesCommands) => void;
  onNotes: (notes: ReviewNote[]) => void;
}) {
  const commands = useReviewNotesCommands();
  const fileNotes = useFileReviewNotesData(PATH);
  useEffect(() => { onCommands(commands); }, [commands, onCommands]);
  useEffect(() => { onNotes(fileNotes); }, [fileNotes, onNotes]);
  return null;
}

/** Harness capturing the latest commands + visible notes for the active scope. */
function useCapture() {
  const captured = { commands: null as ReviewNotesCommands | null, notes: [] as ReviewNote[] };
  return {
    captured,
    onCommands: (c: ReviewNotesCommands) => { captured.commands = c; },
    onNotes: (n: ReviewNote[]) => { captured.notes = n; },
  };
}

function addNote(commands: ReviewNotesCommands, body: string, lineNumber = 7) {
  act(() => {
    commands.addNote({ kind: 'file', filePath: PATH, lineNumber }, '  const x = 1;', body);
  });
}

describe('review notes persist until explicitly discarded', () => {
  it('preserves a scope\u2019s pile when the active scope changes and returns to it', () => {
    const { captured, onCommands, onNotes } = useCapture();

    const { rerender } = render(
      <ReviewNotesProvider>
        <ReviewNotesScope scopeKey="conv-A">
          <NotesConsumer onCommands={onCommands} onNotes={onNotes} />
        </ReviewNotesScope>
      </ReviewNotesProvider>,
    );

    addNote(captured.commands!, 'rename to count');
    expect(captured.notes).toHaveLength(1);

    // Switching conversations must not destroy A's pile — B simply has its own.
    rerender(
      <ReviewNotesProvider>
        <ReviewNotesScope scopeKey="conv-B">
          <NotesConsumer onCommands={onCommands} onNotes={onNotes} />
        </ReviewNotesScope>
      </ReviewNotesProvider>,
    );
    expect(captured.notes).toHaveLength(0);

    rerender(
      <ReviewNotesProvider>
        <ReviewNotesScope scopeKey="conv-A">
          <NotesConsumer onCommands={onCommands} onNotes={onNotes} />
        </ReviewNotesScope>
      </ReviewNotesProvider>,
    );
    expect(captured.notes).toHaveLength(1);
    expect(captured.notes[0]!.body).toBe('rename to count');
  });

  it('preserves the pile when the scope unmounts and remounts', () => {
    const { captured, onCommands, onNotes } = useCapture();

    // The reported symptom: add notes, navigate away (the conversation route
    // unmounts entirely), navigate back.
    const { rerender } = render(
      <ReviewNotesProvider>
        <ReviewNotesScope scopeKey="conv-A">
          <NotesConsumer onCommands={onCommands} onNotes={onNotes} />
        </ReviewNotesScope>
      </ReviewNotesProvider>,
    );
    addNote(captured.commands!, 'first');
    addNote(captured.commands!, 'second', 9);
    expect(captured.notes).toHaveLength(2);

    rerender(<ReviewNotesProvider><div /></ReviewNotesProvider>);

    rerender(
      <ReviewNotesProvider>
        <ReviewNotesScope scopeKey="conv-A">
          <NotesConsumer onCommands={onCommands} onNotes={onNotes} />
        </ReviewNotesScope>
      </ReviewNotesProvider>,
    );
    expect(captured.notes.map((n) => n.body)).toEqual(['first', 'second']);
  });

  it('preserves notes on re-render with the same scopeKey', () => {
    const { captured, onCommands, onNotes } = useCapture();

    const { rerender } = render(
      <ReviewNotesProvider>
        <ReviewNotesScope scopeKey="conv-A">
          <NotesConsumer onCommands={onCommands} onNotes={onNotes} />
        </ReviewNotesScope>
      </ReviewNotesProvider>,
    );
    addNote(captured.commands!, 'note', 1);
    expect(captured.notes).toHaveLength(1);

    rerender(
      <ReviewNotesProvider>
        <ReviewNotesScope scopeKey="conv-A">
          <NotesConsumer onCommands={onCommands} onNotes={onNotes} />
        </ReviewNotesScope>
      </ReviewNotesProvider>,
    );
    expect(captured.notes).toHaveLength(1);
  });

  it('clear() empties only the active scope', () => {
    const a = useCapture();
    const b = useCapture();

    // Both scopes mounted at once so a cross-scope clear would be observable.
    render(
      <ReviewNotesProvider>
        <ReviewNotesScope scopeKey="conv-A">
          <NotesConsumer onCommands={a.onCommands} onNotes={a.onNotes} />
        </ReviewNotesScope>
        <ReviewNotesScope scopeKey="conv-B">
          <NotesConsumer onCommands={b.onCommands} onNotes={b.onNotes} />
        </ReviewNotesScope>
      </ReviewNotesProvider>,
    );

    addNote(a.captured.commands!, 'a note');
    addNote(b.captured.commands!, 'b note');
    expect(a.captured.notes).toHaveLength(1);
    expect(b.captured.notes).toHaveLength(1);

    act(() => a.captured.commands!.clear());
    expect(a.captured.notes).toHaveLength(0);
    expect(b.captured.notes).toHaveLength(1);
  });

  it('keeps a scope\u2019s notes invisible to another scope', () => {
    const a = useCapture();
    const b = useCapture();

    render(
      <ReviewNotesProvider>
        <ReviewNotesScope scopeKey="conv-A">
          <NotesConsumer onCommands={a.onCommands} onNotes={a.onNotes} />
        </ReviewNotesScope>
        <ReviewNotesScope scopeKey="conv-B">
          <NotesConsumer onCommands={b.onCommands} onNotes={b.onNotes} />
        </ReviewNotesScope>
      </ReviewNotesProvider>,
    );

    addNote(a.captured.commands!, 'only in A');
    expect(a.captured.notes.map((n) => n.body)).toEqual(['only in A']);
    expect(b.captured.notes).toHaveLength(0);
    expect(b.captured.commands!.getSnapshot()).toHaveLength(0);
  });

  it('drops the pile for a scope that no longer denotes a conversation', () => {
    const { captured, onCommands, onNotes } = useCapture();

    render(
      <ReviewNotesProvider>
        <ReviewNotesScope scopeKey="doomed">
          <NotesConsumer onCommands={onCommands} onNotes={onNotes} />
        </ReviewNotesScope>
      </ReviewNotesProvider>,
    );
    addNote(captured.commands!, 'note on a doomed conversation');
    expect(captured.notes).toHaveLength(1);

    // The hard-delete cascade announces the slug is gone. A slug the server
    // later reuses must not surface the dead conversation's notes.
    act(() => dropReviewNotesScopes(['doomed']));
    expect(captured.notes).toHaveLength(0);
  });
});
