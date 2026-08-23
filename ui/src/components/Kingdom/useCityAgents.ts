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
 * Whether this conversation is doing something right now.
 *
 * Only non-terminal, non-idle conversations are polled: a finished agent's
 * worktree does not change, so polling it would buy nothing and cost a request
 * per land per interval.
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
        : conversations.filter((c) => c.project_id === landId && !c.archived),
    [landId, conversations],
  );

  // Keyed by conversation id so a slow git read for one agent never blanks
  // another's marks.
  const [pathsById, setPathsById] = useState<Record<string, string[]>>({});

  // Identity of the polled set, so the effect does not restart on every
  // unrelated conversation-list update.
  const workingIds = useMemo(
    () => inLand.filter(isWorking).map((c) => c.id).sort().join(','),
    [inLand],
  );

  useEffect(() => {
    if (workingIds === '') {
      setPathsById({});
      return undefined;
    }
    const ids = workingIds.split(',');
    const controller = new AbortController();
    let cancelled = false;

    const read = async () => {
      const settled = await Promise.all(
        ids.map(async (id) => {
          try {
            const status = await api.getConversationGitStatus(id, controller.signal);
            if (status.kind !== 'snapshot') return [id, [] as string[]] as const;
            return [id, status.changed_paths.map((p) => p.path)] as const;
          } catch {
            // A worktree that cannot be read yields no marks for this agent.
            // The agent itself still renders: it is present and working, and
            // hiding it would under-report activity.
            return [id, [] as string[]] as const;
          }
        }),
      );
      if (cancelled) return;
      setPathsById(Object.fromEntries(settled));
    };

    void read();
    const timer = window.setInterval(() => void read(), POLL_MS);
    return () => {
      cancelled = true;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [workingIds]);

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
