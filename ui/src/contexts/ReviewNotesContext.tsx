import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react';
import type { ReactNode } from 'react';
import { generateUUID } from '../utils/uuid';
/**
 * Which sub-section of the diff viewer a note was anchored in. The same file
 * can appear in both sections (committed and uncommitted), so the section
 * discriminator is required to disambiguate notes — it is also baked into the
 * Pierre `CodeView` item id (`${section}:${filePath}`) so the two can never
 * collide on lookup or jump.
 */
export type DiffSection = 'committed' | 'uncommitted';

/**
 * Anchor identifying where a review note attaches.
 *
 * `kind: 'file'` — note on a single file's line, addressed by absolute path
 * and 1-based line number.
 *
 * `kind: 'diff'` — note on a line in a unified diff, identified by
 * (`section`, `filePath`, side + line number): `newLine` for an addition or
 * context line, `oldLine` for a deletion. `diffPos` (the raw line index within
 * the unified diff text) is an optional legacy field — the Pierre renderer
 * identifies and jumps to lines by side + line number, never by `diffPos`. It
 * is retained only so notes carrying it continue to format/label correctly.
 *
 * `kind: 'diff-file'` — file-level diff note (no line anchor; the user is
 * commenting on the whole file change). Also section-scoped.
 */
export type NoteAnchor =
  | { kind: 'file'; filePath: string; lineNumber: number }
  | { kind: 'message'; sequenceId: number; messageId?: string | undefined; lineNumber: number }
  | {
      kind: 'diff';
      section: DiffSection;
      filePath: string;
      newLine?: number | undefined;
      oldLine?: number | undefined;
      diffPos?: number | undefined;
    }
  | {
      kind: 'diff-file';
      section: DiffSection;
      filePath: string;
    };

export interface ReviewNote {
  id: string;
  anchor: NoteAnchor;
  /** The line of source the note refers to (empty for file-level). Stored
   *  so the formatted send-to-LLM message can quote the line even after
   *  the underlying file/diff has changed. */
  lineContent: string;
  body: string;
  createdAt: number;
}
/**
 * Stable command surface for one scope's review-notes pile. The function
 * identities never change for the lifetime of a scope, so a command-only
 * consumer placed in {@link ReviewNotesCommandContext} never re-renders when
 * the notes data mutates. `getSnapshot` reads the scope's whole pile
 * imperatively (used by the send path) without subscribing — calling it does
 * not create a render dependency.
 *
 * Every operation is confined to the scope the commands were obtained for: a
 * `clear()` issued while reviewing one conversation cannot empty another's.
 */
export interface ReviewNotesCommands {
  addNote: (anchor: NoteAnchor, lineContent: string, body: string) => void;
  updateNote: (id: string, body: string) => void;
  removeNote: (id: string) => void;
  clear: () => void;
  /** Read the entire pile without subscribing — for one-shot reads like the
   *  send path that formats every note. Does not establish a render
   *  dependency on the notes data. */
  getSnapshot: () => ReviewNote[];
}

/**
 * External store holding one notes pile per scope. A single source of truth
 * backs the data so command consumers and per-scope selector consumers cannot
 * diverge. Subscribers attached via `useSyncExternalStore` are notified on
 * every mutation; each selector hook narrows that to its own scope and note
 * family, so an unrelated pile does not trigger a re-render.
 */
interface ReviewNotesStore {
  subscribe: (listener: () => void) => () => void;
  getNotes: (scopeKey: string) => ReviewNote[];
  /** Identity-stable per scope, so command-only consumers never re-render. */
  commandsFor: (scopeKey: string) => ReviewNotesCommands;
  /** Drop a scope's pile outright. For a scope that no longer denotes a live
   *  conversation — never as a response to navigation. */
  removeScope: (scopeKey: string) => void;
}

/** Shared empty pile. One identity for every scope with no notes keeps the
 *  selector hooks' snapshot comparison stable. */
const NO_NOTES: ReviewNote[] = [];

function createReviewNotesStore(): ReviewNotesStore {
  const byScope = new Map<string, ReviewNote[]>();
  const commandsByScope = new Map<string, ReviewNotesCommands>();
  const listeners = new Set<() => void>();

  const emit = () => {
    for (const l of listeners) l();
  };

  const read = (scopeKey: string): ReviewNote[] => byScope.get(scopeKey) ?? NO_NOTES;

  // An empty pile is dropped rather than stored as `[]`, so a long session that
  // visits many conversations does not accumulate a map entry per visit.
  const write = (scopeKey: string, next: ReviewNote[]) => {
    if (next.length === 0) byScope.delete(scopeKey);
    else byScope.set(scopeKey, next);
    emit();
  };

  const commandsFor = (scopeKey: string): ReviewNotesCommands => {
    const existing = commandsByScope.get(scopeKey);
    if (existing) return existing;
    const commands: ReviewNotesCommands = {
      addNote: (anchor, lineContent, body) => {
        write(scopeKey, [
          ...read(scopeKey),
          {
            id: generateUUID(),
            anchor,
            lineContent,
            body,
            createdAt: Date.now(),
          },
        ]);
      },
      updateNote: (id, body) => {
        write(scopeKey, read(scopeKey).map((n) => (n.id === id ? { ...n, body } : n)));
      },
      removeNote: (id) => {
        write(scopeKey, read(scopeKey).filter((n) => n.id !== id));
      },
      clear: () => write(scopeKey, []),
      getSnapshot: () => read(scopeKey),
    };
    commandsByScope.set(scopeKey, commands);
    return commands;
  };

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getNotes: read,
    commandsFor,
    removeScope: (scopeKey) => {
      commandsByScope.delete(scopeKey);
      if (byScope.delete(scopeKey)) emit();
    },
  };
}

const ReviewNotesCommandContext = createContext<ReviewNotesCommands | null>(null);
const ReviewNotesStoreContext = createContext<ReviewNotesStore | null>(null);
const ReviewNotesScopeContext = createContext<string | null>(null);

/**
 * Window event announcing that scopes no longer denote live conversations, so
 * their piles should be dropped. Dispatched by the hard-delete cascade, which
 * owns conversation lifetime but sits outside this provider's tree.
 */
const REVIEW_NOTES_SCOPES_REMOVED_EVENT = 'phoenix:review-notes-scopes-removed';

/** Announce that `scopeKeys` no longer denote live conversations. */
// eslint-disable-next-line react-refresh/only-export-components
export function dropReviewNotesScopes(scopeKeys: readonly string[]): void {
  if (scopeKeys.length === 0) return;
  window.dispatchEvent(
    new CustomEvent(REVIEW_NOTES_SCOPES_REMOVED_EVENT, {
      detail: { scopeKeys: [...scopeKeys] },
    }),
  );
}

/**
 * Owns the review-notes store for the whole application.
 *
 * Pending notes are work in progress: they are discarded only when the user
 * sends them or explicitly clears them, never as a side effect of navigation.
 * The store therefore lives above the router and holds one pile per scope, so
 * leaving a conversation — or the conversation surface entirely — and coming
 * back finds the pile intact.
 *
 * Piles are held in memory only; a page reload starts empty.
 *
 * Which pile is active is declared separately by {@link ReviewNotesScope}, so
 * store lifetime and scope selection cannot be conflated.
 *
 * Data is consumed through narrow selector hooks
 * ({@link useFileReviewNotesData}, {@link useDiffReviewNotesData}) so a
 * mutation in one note family only re-renders consumers of that family.
 * Commands are exposed separately ({@link useReviewNotesCommands}) with stable
 * identity, so a command-only consumer never re-renders on data changes.
 */
export function ReviewNotesProvider({ children }: { children: ReactNode }) {
  const store = useMemo(() => createReviewNotesStore(), []);

  // A scope key denotes a conversation. Once that conversation is gone, so is
  // any claim its notes have on the user's attention — and the server may reuse
  // the slug, which would otherwise surface a dead conversation's notes under a
  // live one.
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ scopeKeys?: string[] }>).detail;
      for (const scopeKey of detail?.scopeKeys ?? []) store.removeScope(scopeKey);
    };
    window.addEventListener(REVIEW_NOTES_SCOPES_REMOVED_EVENT, handler);
    return () => window.removeEventListener(REVIEW_NOTES_SCOPES_REMOVED_EVENT, handler);
  }, [store]);

  return (
    <ReviewNotesStoreContext.Provider value={store}>{children}</ReviewNotesStoreContext.Provider>
  );
}

/**
 * Declares which pile the review-note hooks operate on. Mounted at the
 * conversation route; changing `scopeKey` switches piles and never destroys
 * one.
 */
export function ReviewNotesScope({
  children,
  scopeKey,
}: {
  children: ReactNode;
  /** Scope identifier — the active conversation's route slug. */
  scopeKey: string;
}) {
  const store = useReviewNotesStore();
  const commands = store.commandsFor(scopeKey);
  return (
    <ReviewNotesScopeContext.Provider value={scopeKey}>
      <ReviewNotesCommandContext.Provider value={commands}>
        {children}
      </ReviewNotesCommandContext.Provider>
    </ReviewNotesScopeContext.Provider>
  );
}

function useReviewNotesStore(): ReviewNotesStore {
  const store = useContext(ReviewNotesStoreContext);
  if (!store) {
    throw new Error(
      'review-notes hooks must be used inside <ReviewNotesProvider>. ' +
        'Mount the provider above the router.',
    );
  }
  return store;
}

/** The active scope. Throws outside a scope: a review-note consumer with no
 *  conversation to attach to is a bug, and must not write to a nowhere-pile. */
function useReviewNotesScopeKey(): string {
  const scopeKey = useContext(ReviewNotesScopeContext);
  if (scopeKey === null) {
    throw new Error(
      'review-notes hooks must be used inside <ReviewNotesScope>. ' +
        'Wrap the conversation page in the scope.',
    );
  }
  return scopeKey;
}

/**
 * Stable command surface for the active scope's pile. A consumer of this hook
 * never re-renders when the notes data mutates — only the selector hooks below
 * do.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function useReviewNotesCommands(): ReviewNotesCommands {
  const commands = useContext(ReviewNotesCommandContext);
  if (!commands) {
    throw new Error(
      'useReviewNotesCommands must be used inside <ReviewNotesScope>. ' +
        'Wrap the conversation page in the scope.',
    );
  }
  return commands;
}

/**
 * Subscribe to the active scope's notes for a single file path. Re-renders
 * only when the filtered slice for `absolutePath` changes — a note added to
 * another path, to the diff scope, or to another conversation's pile does not
 * re-render this consumer. The returned array is referentially stable while
 * its contents are unchanged, so it is safe to use directly as a dependency.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function useFileReviewNotesData(absolutePath: string): ReviewNote[] {
  const store = useReviewNotesStore();
  const scopeKey = useReviewNotesScopeKey();
  const cacheRef = useRef<ReviewNote[]>([]);
  const getSnapshot = () => {
    const next = store
      .getNotes(scopeKey)
      .filter((n) => n.anchor.kind === 'file' && n.anchor.filePath === absolutePath);
    return sameNotes(cacheRef.current, next) ? cacheRef.current : (cacheRef.current = next);
  };
  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot);
}

/** Subscribe to the active scope's notes for a single chat message. */
// eslint-disable-next-line react-refresh/only-export-components
export function useMessageReviewNotesData(sequenceId: number): ReviewNote[] {
  const store = useReviewNotesStore();
  const scopeKey = useReviewNotesScopeKey();
  const cacheRef = useRef<ReviewNote[]>([]);
  const getSnapshot = () => {
    const next = store
      .getNotes(scopeKey)
      .filter((n) => n.anchor.kind === 'message' && n.anchor.sequenceId === sequenceId);
    return sameNotes(cacheRef.current, next) ? cacheRef.current : (cacheRef.current = next);
  };
  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot);
}

/**
 * Subscribe to the active scope's diff-scoped notes (both `diff` line anchors
 * and `diff-file` anchors). Re-renders only when that slice changes — a note
 * added to a file scope does not re-render this consumer. The returned array
 * is referentially stable while its contents are unchanged.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function useDiffReviewNotesData(): ReviewNote[] {
  const store = useReviewNotesStore();
  const scopeKey = useReviewNotesScopeKey();
  const cacheRef = useRef<ReviewNote[]>([]);
  const getSnapshot = () => {
    const next = store
      .getNotes(scopeKey)
      .filter((n) => n.anchor.kind === 'diff' || n.anchor.kind === 'diff-file');
    return sameNotes(cacheRef.current, next) ? cacheRef.current : (cacheRef.current = next);
  };
  return useSyncExternalStore(store.subscribe, getSnapshot, getSnapshot);
}

/**
 * Reference-stable equality for a filtered notes slice: same length and same
 * element identities in order. Notes are immutable (mutations replace the
 * object), so identity comparison is sufficient to detect a changed slice.
 */
function sameNotes(a: ReviewNote[], b: ReviewNote[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}
