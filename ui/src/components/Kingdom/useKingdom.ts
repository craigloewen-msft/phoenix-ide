import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, type Project } from '../../api';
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
  refresh: () => void;
}

/**
 * Loads the kingdom: the designated dev folder and the lands found in it.
 *
 * A land's contents are not read here. A city is one filesystem walk per land
 * and only the entered land is ever drawn, so surveying every land up front
 * would pay for geometry nothing renders; `useCity` reads one on demand.
 */
export function useKingdom(): KingdomData {
  const [projects, setProjects] = useState<Project[]>([]);
  const [root, setRoot] = useState<string | null>(null);
  const [rootExists, setRootExists] = useState(true);
  const [outside, setOutside] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    (async () => {
      setError(null);
      try {
        const kingdomRoot = await api.getKingdomRoot(controller.signal);
        if (cancelled) return;
        setProjects(kingdomRoot.projects);
        setRoot(kingdomRoot.path);
        setRootExists(kingdomRoot.exists);
        setOutside(kingdomRoot.outside);
      } catch (error) {
        if (!cancelled) {
          console.debug('kingdom: root read failed', error);
          setError('Could not reach the kingdom.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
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
    () => buildKingdom(projects, labels, root),
    [projects, labels, root],
  );

  return { kingdom, loading, error, root, rootExists, outside, refresh };
}
