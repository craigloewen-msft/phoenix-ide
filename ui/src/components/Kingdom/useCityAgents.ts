import { useEffect, useMemo, useState } from 'react';
import { api, isTerminalConversationState, type Conversation } from '../../api';

/**
 * An agent working in a land, and the files it has actually changed.
 *
 * There is deliberately no "planned files" field. Phoenix does not store what
 * an agent intends to touch, and a field inferred from prose would be
 * indistinguishable at the type level from one read off the worktree — the map
 * would then present a guess and a fact identically (ADR-037).
 */
export interface CityAgent {
  conversationId: string;
  conversationSlug: string;
  title: string;
  /** Conversation state label, for the panel. */
  stateLabel: string;
  /** True while the agent is mid-turn, which drives the pulse. */
  working: boolean;
  /** Paths relative to the land root, as reported by the worktree. */
  changedPaths: string[];
}

/** How often a working agent's worktree is re-read. */
const POLL_MS = 4000;

function stateLabelOf(conv: Conversation): string {
  const state = conv.state;
  if (!state) return 'idle';
  return state.type.replace(/_/g, ' ');
}

/**
 * Whether this conversation's file changes are attributable to it alone.
 *
 * Only a conversation with its own worktree has an isolated view of the
 * filesystem. A conversation running directly in the land shares that directory
 * with the user's editor and with every other direct conversation, so the
 * directory's changed files cannot be pinned on any one of them — rendering
 * them as that agent's work would put a guess on the map as though it were a
 * fact (ADR-037). Such agents are still counted on their land in the kingdom
 * view, where the claim is only "work is happening here", which is true.
 */
function hasOwnWorktree(conv: Conversation): boolean {
  return typeof conv.worktree_path === 'string' && conv.worktree_path !== '';
}

/**
 * Whether this conversation is mid-turn.
 *
 * This gates *polling*, not visibility. A finished agent that left uncommitted
 * changes still has a footprint in the city and must be shown — it is the most
 * common thing a user comes to this map to find — but its worktree is static,
 * so one read covers it and repeating that read would buy nothing.
 */
function isWorking(conv: Conversation): boolean {
  const state = conv.state;
  if (!state) return false;
  if (state.type === 'idle') return false;
  return !isTerminalConversationState(state);
}

/**
 * The agents standing over one land's city.
 *
 * Files come from each conversation's worktree git status, which is a live read
 * rather than a stored projection — Phoenix has no persisted per-conversation
 * file list, and inventing one here would create a second representation of
 * something git already owns.
 */
export function useCityAgents(
  landId: string | null,
  conversations: readonly Conversation[],
): CityAgent[] {
  const inLand = useMemo(
    () =>
      landId === null
        ? []
        : conversations.filter(
            (c) => c.project_id === landId && !c.archived && hasOwnWorktree(c),
          ),
    [landId, conversations],
  );

  // Keyed by conversation id so a slow git read for one agent never blanks
  // another's marks.
  const [pathsById, setPathsById] = useState<Record<string, string[]>>({});

  // Identities of the read sets, so the effect does not restart on every
  // unrelated conversation-list update.
  const allIds = useMemo(
    () => inLand.map((c) => c.id).sort().join(','),
    [inLand],
  );
  const workingIds = useMemo(
    () => inLand.filter(isWorking).map((c) => c.id).sort().join(','),
    [inLand],
  );

  useEffect(() => {
    if (allIds === '') {
      setPathsById({});
      return undefined;
    }

    const controller = new AbortController();
    let cancelled = false;

    const readFor = async (ids: readonly string[]) => {
      const settled = await Promise.all(
        ids.map(async (id) => {
          try {
            const status = await api.getConversationGitStatus(id, controller.signal);
            if (status.kind === 'snapshot') {
              return [id, status.changed_paths.map((p) => p.path)] as const;
            }
            if (status.kind === 'unavailable') {
              // The server said why; losing that here would make an
              // unreadable worktree indistinguishable from a clean one.
              console.debug(
                'kingdom: no file marks for agent — worktree status unavailable',
                { conversationId: id, reason: status.reason },
              );
            }
            return [id, [] as string[]] as const;
          } catch (error) {
            // A worktree that cannot be read yields no marks for this agent.
            // The agent itself still renders if it has a footprint elsewhere;
            // failing the whole read would under-report activity.
            if (!controller.signal.aborted) {
              console.debug('kingdom: worktree read failed for agent', {
                conversationId: id,
                error,
              });
            }
            return [id, [] as string[]] as const;
          }
        }),
      );
      if (cancelled) return;
      // Merged rather than replaced: the interval re-reads only the working
      // subset, and a replace would erase the one-shot results for every
      // finished agent on the first tick.
      setPathsById((prev) => ({ ...prev, ...Object.fromEntries(settled) }));
    };

    // Every agent in the land is read once, so finished-but-dirty worktrees
    // appear. Only the working ones are then polled.
    void readFor(allIds.split(','));

    if (workingIds === '') return () => {
      cancelled = true;
      controller.abort();
    };

    const ids = workingIds.split(',');
    const timer = window.setInterval(() => void readFor(ids), POLL_MS);
    return () => {
      cancelled = true;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [allIds, workingIds]);

  return useMemo(
    () =>
      inLand.map((conv) => ({
        conversationId: conv.id,
        conversationSlug: conv.slug,
        title: conv.task_title || conv.title || conv.slug,
        stateLabel: stateLabelOf(conv),
        working: isWorking(conv),
        changedPaths: pathsById[conv.id] ?? [],
      })),
    [inLand, pathsById],
  );
}
