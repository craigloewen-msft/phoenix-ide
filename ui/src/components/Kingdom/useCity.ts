import { useEffect, useState } from 'react';
import { api } from '../../api';
import { buildCity, EMPTY_CITY, type City } from './cityModel';

interface CityData {
  city: City;
  loading: boolean;
  /**
   * Set when the survey could not be reached at all. Distinct from
   * `city.unreadable`, which is the server's verdict on a land it *did* reach:
   * a network failure and a missing directory need different answers.
   */
  error: string | null;
}

/**
 * Survey one land's files and lay them out as a city.
 *
 * Keyed on the land rather than fetched for every land at once: a city is one
 * file-tree walk per land, and only the focused land is ever drawn, so surveying
 * the whole kingdom would pay for geometry nothing renders.
 */
export function useCity(landPath: string | null, landId: string | null): CityData {
  const [city, setCity] = useState<City>(EMPTY_CITY);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (landPath === null || landId === null) {
      setCity(EMPTY_CITY);
      setError(null);
      setLoading(false);
      return undefined;
    }

    const controller = new AbortController();
    let cancelled = false;

    setLoading(true);
    setError(null);
    // The previous land's city is cleared immediately: leaving it up while the
    // next one loads would show one land's files under another land's name.
    setCity(EMPTY_CITY);

    (async () => {
      try {
        const response = await api.getLandCity(landPath, controller.signal);
        if (cancelled) return;
        setCity(buildCity(response, landId));
      } catch (error) {
        if (!cancelled) {
          console.debug('kingdom: land survey failed', { landPath, error });
          setError('Could not survey this land.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [landPath, landId]);

  return { city, loading, error };
}
