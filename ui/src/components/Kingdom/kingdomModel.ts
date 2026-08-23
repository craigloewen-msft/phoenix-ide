/**
 * Kingdom model — the pure mapping from Phoenix data to the kingdom-level map.
 *
 * The metaphor, and what each piece is in real data (ADR-037):
 *
 *   Kingdom  the dev folder the user designates. Its lands are the git repos
 *            found directly inside it. When no folder has been chosen yet, the
 *            seat falls back to the deepest common ancestor of whatever
 *            projects exist so the map still draws something truthful.
 *   Land     one project (a git repo root), drawn as a plot at this zoom.
 *            Entering a land draws its contents as a city; that layout lives in
 *            `cityModel`, because a land's plot and a land's city are different
 *            scales with different inputs.
 *
 * This module is deliberately free of React and DOM: it is the part worth
 * testing, and keeping it pure means the layout can be asserted directly
 * rather than through a rendered tree.
 */

import type { Project } from '../../api';

export interface Land {
  projectId: string;
  /** Disambiguated display label, e.g. `phoenix-ide` or `acme/api`. */
  label: string;
  path: string;
  /** Plot origin in world tile units. */
  ox: number;
  oy: number;
  /** Plot size in tile units. */
  cols: number;
  rows: number;
}

export interface Kingdom {
  /**
   * The kingdom's seat: the designated dev folder, or — when none is set — the
   * common ancestor of the lands. Null only when there is neither.
   */
  seat: string | null;
  lands: Land[];
  /** World extent in tile units, for fit-to-view. */
  cols: number;
  rows: number;
}

/**
 * Deepest directory containing every path.
 *
 * Compared segment-wise rather than by string prefix: a character-level common
 * prefix of `/home/dev/api` and `/home/dev/api-client` is `/home/dev/api`,
 * which names a real but wrong directory — it would make one land appear to
 * contain its sibling.
 */
export function commonAncestor(paths: readonly string[]): string | null {
  const split = paths.map((p) => p.replace(/\/+$/, '').split('/'));
  const [first, ...rest] = split;
  if (first === undefined) return null;
  let end = first.length;
  for (const parts of rest) {
    let i = 0;
    while (i < end && i < parts.length && parts[i] === first[i]) i += 1;
    end = i;
  }
  const prefix = first.slice(0, end).join('/');
  if (prefix === '') return '/';
  return prefix;
}

/**
 * Every land occupies the same plot.
 *
 * A land's real size is its file count, which is known only after surveying it,
 * and surveying every land to lay out the kingdom would pay for geometry that
 * is never drawn. Sizing by something cheaper but unrelated — conversations,
 * say — would make the map's most prominent variable mean nothing, and would
 * reshuffle the kingdom as agents start and stop.
 */
const LAND_COLS = 6;
const LAND_ROWS = 6;

export function buildKingdom(
  projects: readonly Project[],
  labels: ReadonlyMap<string, string>,
  /**
   * The designated dev folder. Used verbatim when set: the seat is a fact the
   * user stated, not one inferred from which projects happen to be registered,
   * so a single stray project can no longer relocate the whole kingdom.
   */
  root?: string | null,
): Kingdom {
  const ordered = [...projects].sort((a, b) =>
    a.canonical_path.localeCompare(b.canonical_path),
  );

  const lands: Land[] = [];
  // Lands are packed left-to-right and wrapped, so the kingdom grows into a
  // block rather than a single ever-widening row.
  const perRow = Math.max(1, Math.ceil(Math.sqrt(ordered.length || 1)));
  const GUTTER = 3;

  let cursorX = 0;
  let cursorY = 0;
  let worldCols = 0;

  ordered.forEach((project, index) => {
    if (index > 0 && index % perRow === 0) {
      cursorX = 0;
      cursorY += LAND_ROWS + GUTTER;
    }

    lands.push({
      projectId: project.id,
      label: labels.get(project.canonical_path) ?? project.canonical_path,
      path: project.canonical_path,
      ox: cursorX,
      oy: cursorY,
      cols: LAND_COLS,
      rows: LAND_ROWS,
    });

    cursorX += LAND_COLS + GUTTER;
    worldCols = Math.max(worldCols, cursorX - GUTTER);
  });

  return {
    seat: root ?? commonAncestor(ordered.map((p) => p.canonical_path)),
    lands,
    cols: worldCols,
    rows: ordered.length === 0 ? 0 : cursorY + LAND_ROWS,
  };
}

/** Isometric projection: tile grid -> screen offset, in unscaled px. */
export const TILE_W = 64;
export const TILE_H = 32;

export function isoPoint(gx: number, gy: number): { x: number; y: number } {
  return {
    x: (gx - gy) * (TILE_W / 2),
    y: (gx + gy) * (TILE_H / 2),
  };
}
