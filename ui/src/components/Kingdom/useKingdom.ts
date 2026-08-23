import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, type Project, type TaskEntry } from '../../api';
import { getDisambiguatedPathLabels } from '../../utils/conversationIdentity';
import { buildKingdom, type Kingdom } from './kingdomModel';

interface KingdomData {
  kingdom: Kingdom;
  loading: boolean;
  /** Set when the projects list failed; the map cannot be drawn at all. */
  error: string | null;
  /**
   * The designated dev folder, or null when the user has not chosen one. The
   * map renders a chooser for null rather than an empty kingdom, because
   * "no folder chosen" and "folder holds no repos" need different answers.
   */
  root: string | null;
  /** False when a dev folder is set but no longer resolves on the server. */
  rootExists: boolean;
  /**
   * Projects registered outside the dev folder. They are real — each was opened
   * as a conversation cwd — so they are reported rather than dropped.
   */
  outside: Project[];
  /**
   * Lands whose task read failed, by project id. These still render as plots —
   * the project exists — but are marked unsurveyed rather than shown empty,
   * because "we could not read this land" and "this land has no work" are
   * different facts and only one of them is actionable.
   */
  unsurveyed: ReadonlySet<string>;
  refresh: () => void;
}

/**
 * Loads the kingdom: the designated dev folder, the lands found in it, and each
 * land's tasks.
 *
 * Tasks come from a per-project endpoint, so this fans out one request per
 * land. They are issued together and settled independently: one project with an
 * unreadable `tasks/` directory must not blank the whole map.
 */
export function useKingdom(): KingdomData {
  const [projects, setProjects] = useState<Project[]>([]);
  const [root, setRoot] = useState<string | null>(null);
  const [rootExists, setRootExists] = useState(true);
  const [outside, setOutside] = useState<Project[]>([]);
  const [tasksByProjectId, setTasksByProjectId] = useState<Record<string, TaskEntry[]>>({});
  const [unsurveyed, setUnsurveyed] = useState<ReadonlySet<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    (async () => {
      setError(null);
      let rows: Project[];
      try {
        const kingdomRoot = await api.getKingdomRoot(controller.signal);
        if (cancelled) return;
        rows = kingdomRoot.projects;
        setRoot(kingdomRoot.path);
        setRootExists(kingdomRoot.exists);
        setOutside(kingdomRoot.outside);
      } catch {
        if (!cancelled) {
          setError('Could not reach the kingdom.');
          setLoading(false);
        }
        return;
      }
      if (cancelled) return;
      setProjects(rows);

      const settled = await Promise.all(
        rows.map(async (project) => {
          try {
            const { tasks } = await api.listProjectTasks(
              project.canonical_path,
              controller.signal,
            );
            return { project, tasks, ok: true as const };
          } catch {
            // A project without a tasks/ directory is the common case here, not
            // an error worth surfacing loudly; it simply has no houses yet.
            return { project, tasks: [] as TaskEntry[], ok: false as const };
          }
        }),
      );
      if (cancelled) return;

      const byId: Record<string, TaskEntry[]> = {};
      const failed = new Set<string>();
      for (const entry of settled) {
        byId[entry.project.id] = entry.tasks;
        if (!entry.ok) failed.add(entry.project.id);
      }
      setTasksByProjectId(byId);
      setUnsurveyed(failed);
      setLoading(false);
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [nonce]);

  const labels = useMemo(
    () => getDisambiguatedPathLabels(projects.map((p) => p.canonical_path)),
    [projects],
  );

  const kingdom = useMemo(
    () => buildKingdom(projects, tasksByProjectId, labels, root),
    [projects, tasksByProjectId, labels, root],
  );

  return { kingdom, loading, error, root, rootExists, outside, unsurveyed, refresh };
}
