/**
 * Cross-surface hover linking between the sidebar and the Kingdom map.
 *
 * The sidebar and the Kingdom are siblings under `DesktopLayout` with no shared
 * owner of hover state, and hover is high-frequency, transient, and irrelevant
 * to every other consumer. Routing it through a context provider would rerender
 * the entire subtree on each pointer move; a DOM custom event reaches the map
 * directly and costs nothing when the map is not mounted. This mirrors the
 * existing `contextMenuEvents` module rather than inventing a second pattern.
 */

export const KINGDOM_HIGHLIGHT_EVENT = 'phoenix:kingdom-highlight';

/**
 * What the pointer is over. A null payload clears the highlight.
 *
 * `conversationSlug` highlights the house that conversation is working;
 * `houseUid` highlights one named house; `projectId` alone highlights a whole
 * land. They are separate variants rather than one optional-field shape so
 * "hovering a project" cannot be confused with "hovering a conversation whose
 * project is unknown".
 *
 * A house is addressed by `uid`, never by task id: task ids are unique only
 * within a land, so a task-id highlight would light the same-numbered house in
 * every land at once.
 */
export type KingdomHighlight =
  | { kind: 'conversation'; conversationSlug: string; projectId: string | null }
  | { kind: 'house'; houseUid: string; projectId: string }
  | { kind: 'land'; projectId: string }
  | null;

export function emitKingdomHighlight(highlight: KingdomHighlight): void {
  window.dispatchEvent(
    new CustomEvent<KingdomHighlight>(KINGDOM_HIGHLIGHT_EVENT, { detail: highlight }),
  );
}

export function subscribeKingdomHighlight(
  onChange: (highlight: KingdomHighlight) => void,
): () => void {
  const handler = (event: Event) => {
    onChange((event as CustomEvent<KingdomHighlight>).detail);
  };
  window.addEventListener(KINGDOM_HIGHLIGHT_EVENT, handler);
  return () => window.removeEventListener(KINGDOM_HIGHLIGHT_EVENT, handler);
}
