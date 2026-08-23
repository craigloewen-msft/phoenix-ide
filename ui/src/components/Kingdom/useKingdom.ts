import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, type Project, type TaskEntry } from '../../api';
import { getDisambiguatedPathLabels } from '../../utils/conversationIdentity';
import { buildKingdom, type Kingdom, type LandSurvey } from './kingdomModel';

interface KingdomData {
  kingdom: Kingdom;
  loading: boolean;
  /** Set when the projects list failed; the map cannot be drawn at all. */
  error: string | null;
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
 * Loads the kingdom: every project, its tasks, and its land survey.
 *
 * Tasks and surveys come from per-project endpoints, so this fans out two
 * requests per land. They are issued together and settled independently: one
 * project with an unreadable `tasks/` directory must not blank the whole map,
 * and a failed survey must cost only that land's district layout — the land
 * falls back to a packed grid rather than disappearing.
 */
export function useKingdom(): KingdomData {
  const [projects, setProjects] = useState<Project[]>([]);
  const [tasksByProjectId, setTasksByProjectId] = useState<Record<string, TaskEntry[]>>({});
  const [surveysByProjectId, setSurveysByProjectId] = useState<Record<string, LandSurvey>>({});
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
        rows = await api.getProjects();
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
          const [tasks, survey] = await Promise.all([
            api
              .listProjectTasks(project.canonical_path, controller.signal)
              .then((r) => ({ tasks: r.tasks, ok: true as const }))
              // A project without a tasks/ directory is the common case here, not
              // an error worth surfacing loudly; it simply has no houses yet.
              .catch(() => ({ tasks: [] as TaskEntry[], ok: false as const })),
            api
              .surveyLand(project.canonical_path, controller.signal)
              .catch(() => null),
          ]);
          return { project, ...tasks, survey };
        }),
      );
      if (cancelled) return;

      const byId: Record<string, TaskEntry[]> = {};
      const surveys: Record<string, LandSurvey> = {};
      const failed = new Set<string>();
      for (const entry of settled) {
        byId[entry.project.id] = entry.tasks;
        if (!entry.ok) failed.add(entry.project.id);
        if (entry.survey) surveys[entry.project.id] = entry.survey;
      }
      setTasksByProjectId(byId);
      setSurveysByProjectId(surveys);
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
    () => buildKingdom(projects, tasksByProjectId, labels, surveysByProjectId),
    [projects, tasksByProjectId, labels, surveysByProjectId],
  );

  return { kingdom, loading, error, unsurveyed, refresh };
}
