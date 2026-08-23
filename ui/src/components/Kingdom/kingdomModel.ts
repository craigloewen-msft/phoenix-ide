/**
 * Kingdom model — the pure mapping from Phoenix data to the city-builder scene.
 *
 * The metaphor, and what each piece is in real data:
 *
 *   Kingdom  the directory that contains every registered project. Derived as
 *            the deepest common ancestor of the project paths rather than
 *            configured, so it needs no new persistence and follows the user
 *            as they add projects.
 *   Land     one project (a git repo root). Its plot area is sized to the work
 *            it holds, so a busy project reads as a larger settlement.
 *   District one area of a land's codebase. Sized by churn rather than file
 *            count: a directory that merely accumulates files is not where the
 *            work happens, and sizing by file count would make the map's
 *            largest region the one nobody edits.
 *   House    one task. Its state comes from the task's status: settled houses
 *            are finished work, lit houses are in progress, and foundations are
 *            work not yet started.
 *
 * A house stands in the district its work actually touches. That is the whole
 * point of the map: position carries meaning, so "where is this task changing
 * the land" is answerable at a glance. Work that has not begun has touched
 * nothing and therefore has no location — it waits at the land's edge rather
 * than being placed somewhere invented.
 *
 * This module is deliberately free of React and DOM: it is the part worth
 * testing, and keeping it pure means the layout can be asserted directly
 * rather than through a rendered tree.
 */

import type { Project, TaskEntry } from '../../api';

/** What a house looks like, derived from its task's status. */
export type HouseState = 'settled' | 'lit' | 'foundation' | 'halted';

/**
 * Task status -> house state.
 *
 * `blocked` gets its own state rather than folding into `foundation`: a blocked
 * task is not merely unstarted, and a kingdom where stalled work is
 * indistinguishable from unstarted work hides the thing the user most needs to
 * see.
 */
export function houseStateForStatus(status: string): HouseState {
  switch (status) {
    case 'done':
    case 'wont-do':
      return 'settled';
    case 'in-progress':
      return 'lit';
    case 'blocked':
      return 'halted';
    default:
      // ready, brainstorming, and any status a future taskmd version adds.
      // Defaulting unknown statuses to `foundation` keeps them visible; a
      // dropped house would silently under-report the work in a land.
      return 'foundation';
  }
}

export interface House {
  /**
   * Globally-unique house identity.
   *
   * Task ids come from taskmd filenames and are unique only *within* a project,
   * so two lands routinely hold different tasks with the same id. Anything that
   * addresses a house across the whole kingdom (highlighting, selection) must
   * key on this rather than on `taskId`, or it will act on every land at once.
   */
  uid: string;
  taskId: string;
  slug: string;
  priority: string;
  status: string;
  state: HouseState;
  /** Conversation working this task, when one is. Drives sidebar hover linking. */
  conversationSlug: string | null;
  /** Grid position within the land, in tile units. */
  gx: number;
  gy: number;
  /**
   * District this house stands in, or null when its work has not touched the
   * land yet. A null district is what puts a house in the staging strip.
   */
  district: string | null;
  /**
   * True when the task's changes are spread across districts rather than
   * concentrated in one. Such a house sits on its district's edge: forcing
   * cross-cutting work into a single district would overstate how localised
   * it is.
   */
  crossCutting: boolean;
  /** Files this task has changed. Zero for work that has not begun. */
  claimedFiles: number;
}

/**
 * Two live houses whose work touches the same files.
 *
 * Keyed by house uid pair rather than task id for the same reason houses are:
 * a dispute is between two specific houses in one land.
 */
export interface OverlappingClaim {
  aUid: string;
  bUid: string;
  /** Files both houses have changed. Always non-empty. */
  sharedPaths: string[];
}

export interface District {
  name: string;
  churn: number;
  files: number;
  /**
   * Ground wear, 0..1, relative to the busiest district in the land. Drives
   * the ground texture rather than elevation: building height already encodes
   * priority, and stacking a second signal on height makes both unreadable.
   */
  wear: number;
  /** Plot origin within the land, in tile units. */
  ox: number;
  oy: number;
  cols: number;
  rows: number;
}

export interface Land {
  projectId: string;
  /** Disambiguated display label, e.g. `phoenix-ide` or `acme/api`. */
  label: string;
  path: string;
  houses: House[];
  /**
   * Districts of this land's codebase, busiest first. Empty when the survey is
   * unavailable, which is what makes the map fall back to a packed layout
   * rather than rendering an empty land.
   */
  districts: District[];
  /** Live tasks contending for the same files. */
  overlaps: OverlappingClaim[];
  /** Plot origin in world tile units. */
  ox: number;
  oy: number;
  /** Plot size in tile units. */
  cols: number;
  rows: number;
}

export interface Kingdom {
  /** Common ancestor directory of every land, or null when there are none. */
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
 * A land's survey: the shape of its codebase and what live work claims of it.
 *
 * Mirrors `GET /api/kingdom/survey`. Absent when the survey failed, which the
 * layout treats as "position is unknown" rather than "nothing is claimed".
 */
export interface LandSurvey {
  districts: readonly { name: string; churn: number; files: number }[];
  claims: readonly {
    conversation_slug: string;
    task_id?: string;
    paths: readonly string[];
  }[];
}

/**
 * Assigns a claimed path to the district that owns it.
 *
 * Districts are path prefixes of differing depth, so the longest match wins:
 * `crates/phoenix-ide` must beat a hypothetical `crates/` for a path under it.
 * Returns null when no district matches, which folds the path into whichever
 * district the caller treats as the remainder.
 */
export function districtForPath(
  path: string,
  districtNames: readonly string[],
): string | null {
  let best: string | null = null;
  for (const name of districtNames) {
    // A district ending in `/` is a whole top-level directory; one without is a
    // specific subdirectory and needs a separator appended so `crates/phoenix`
    // cannot match `crates/phoenix-ide`.
    const prefix = name.endsWith('/') ? name : `${name}/`;
    if (!path.startsWith(prefix)) continue;
    if (best === null || name.length > best.length) best = name;
  }
  return best;
}

/**
 * Where a claim's work is concentrated.
 *
 * A task rarely edits one district cleanly. The district holding the most of
 * its files is the honest single answer, but when no district holds a majority
 * the work is genuinely cross-cutting and is flagged rather than rounded into
 * whichever district happened to win by one file.
 */
export function placeClaim(
  paths: readonly string[],
  districtNames: readonly string[],
): { district: string | null; crossCutting: boolean } {
  if (paths.length === 0) return { district: null, crossCutting: false };

  const counts = new Map<string, number>();
  for (const path of paths) {
    const name = districtForPath(path, districtNames);
    if (name === null) continue;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  if (counts.size === 0) return { district: null, crossCutting: false };

  // Ties break by name so a task straddling two districts evenly does not
  // hop between them across polls.
  let winner = '';
  let top = -1;
  for (const [name, count] of [...counts].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (count > top) {
      top = count;
      winner = name;
    }
  }
  const placed = [...counts.values()].reduce((sum, n) => sum + n, 0);
  return { district: winner, crossCutting: top * 2 <= placed && counts.size > 1 };
}

/**
 * Live tasks whose claims touch the same files.
 *
 * Only claims that are both non-empty can overlap, so this is O(live²) over a
 * handful of active work-scopes rather than over every task in the kingdom.
 */
export function findOverlaps(
  claims: ReadonlyMap<string, readonly string[]>,
): OverlappingClaim[] {
  const entries = [...claims].sort((a, b) => a[0].localeCompare(b[0]));
  const overlaps: OverlappingClaim[] = [];

  for (let i = 0; i < entries.length; i += 1) {
    const [aUid, aPaths] = entries[i]!;
    for (let j = i + 1; j < entries.length; j += 1) {
      const [bUid, bPaths] = entries[j]!;
      const bSet = new Set(bPaths);
      const sharedPaths = aPaths.filter((p: string) => bSet.has(p)).sort();
      if (sharedPaths.length > 0) overlaps.push({ aUid, bUid, sharedPaths });
    }
  }
  return overlaps;
}

/**
 * Packing of a land's staging quarter, where work that has claimed no ground
 * waits.
 *
 * Shared by the layout and the renderer so the build plot lands on the
 * quarter's true next cell. Two copies of this arithmetic would drift, and the
 * symptom would be a build plot sitting on top of an existing house.
 *
 * Packed as a square block rather than a strip the width of the districts: a
 * land's finished and unstarted work vastly outnumbers its live work, and a
 * district-width strip turns that into a long tail that dwarfs the districts
 * it sits under.
 */
export function stagingShape(
  districts: readonly District[],
  unplacedCount: number,
  fallbackCols: number,
): { cols: number; top: number } {
  if (districts.length === 0) return { cols: Math.max(fallbackCols, 1), top: 0 };
  const districtCols = Math.max(...districts.map((d) => d.ox + d.cols));
  return {
    cols: Math.max(districtCols, Math.ceil(Math.sqrt(unplacedCount || 1))),
    top: Math.max(...districts.map((d) => d.oy + d.rows)) + 1,
  };
}

/** Houses are laid out in a square-ish block so a land stays compact as it grows. */
function plotShape(houseCount: number): { cols: number; rows: number } {
  // An empty land still occupies a plot: it is a place that exists and can be
  // built on, and collapsing it to nothing would make "no tasks yet" look
  // identical to "no such project".
  const n = Math.max(houseCount, 1);
  const cols = Math.max(2, Math.ceil(Math.sqrt(n)));
  const rows = Math.ceil(n / cols);
  return { cols, rows };
}

/**
 * Order houses so the layout is stable and readable.
 *
 * Sorted by state first (settled at the back, active toward the front), then by
 * task id. Stability matters: tasks arrive from an unordered directory read, and
 * a layout keyed on arrival order would reshuffle the city on every poll.
 */
const STATE_RANK: Record<HouseState, number> = {
  settled: 0,
  foundation: 1,
  halted: 2,
  lit: 3,
};

/**
 * Lays out a land's districts as plots, each sized to its churn.
 *
 * Districts are packed left-to-right and wrapped, mirroring how lands pack
 * within the kingdom, so the two levels of the map read the same way.
 */
function layoutDistricts(
  survey: readonly { name: string; churn: number; files: number }[],
): { districts: District[]; cols: number; rows: number } {
  if (survey.length === 0) return { districts: [], cols: 0, rows: 0 };

  const maxChurn = Math.max(...survey.map((d) => d.churn), 1);
  const perRow = Math.max(1, Math.ceil(Math.sqrt(survey.length)));
  const GUTTER = 1;

  const districts: District[] = [];
  let cursorX = 0;
  let cursorY = 0;
  let rowHeight = 0;
  let worldCols = 0;

  survey.forEach((entry, index) => {
    // Plot area grows with churn but is bounded: an unbounded mapping lets one
    // dominant district crowd every other off the map.
    const share = entry.churn / maxChurn;
    const side = 2 + Math.round(share * 3);

    if (index > 0 && index % perRow === 0) {
      cursorX = 0;
      cursorY += rowHeight + GUTTER;
      rowHeight = 0;
    }

    districts.push({
      name: entry.name,
      churn: entry.churn,
      files: entry.files,
      wear: share,
      ox: cursorX,
      oy: cursorY,
      cols: side,
      rows: side,
    });

    cursorX += side + GUTTER;
    worldCols = Math.max(worldCols, cursorX - GUTTER);
    rowHeight = Math.max(rowHeight, side);
  });

  return { districts, cols: worldCols, rows: cursorY + rowHeight };
}

export function buildKingdom(
  projects: readonly Project[],
  tasksByProjectId: Readonly<Record<string, readonly TaskEntry[]>>,
  labels: ReadonlyMap<string, string>,
  surveysByProjectId: Readonly<Record<string, LandSurvey>> = {},
): Kingdom {
  const ordered = [...projects].sort((a, b) =>
    a.canonical_path.localeCompare(b.canonical_path),
  );

  const lands: Land[] = [];
  // Lands are packed left-to-right and wrapped, so the kingdom grows into a
  // block rather than a single ever-widening row.
  const perRow = Math.max(1, Math.ceil(Math.sqrt(ordered.length || 1)));
  const GUTTER = 2;

  let cursorX = 0;
  let cursorY = 0;
  let rowHeight = 0;
  let worldCols = 0;

  ordered.forEach((project, index) => {
    const tasks = tasksByProjectId[project.id] ?? [];
    const survey = surveysByProjectId[project.id];
    const districtNames = (survey?.districts ?? []).map((d) => d.name);

    // Claims are keyed by conversation; houses know their conversation slug, so
    // this is the join between "what changed" and "which task changed it".
    const claimsBySlug = new Map<string, readonly string[]>();
    for (const claim of survey?.claims ?? []) {
      claimsBySlug.set(claim.conversation_slug, claim.paths);
    }

    const houses: House[] = tasks
      .map((task) => {
        const conversationSlug = task.conversation_slug ?? null;
        const paths = conversationSlug ? claimsBySlug.get(conversationSlug) ?? [] : [];
        const { district, crossCutting } = placeClaim(paths, districtNames);
        return {
          uid: `${project.id}:${task.id}`,
          taskId: task.id,
          slug: task.slug,
          priority: task.priority,
          status: task.status,
          state: houseStateForStatus(task.status),
          conversationSlug,
          gx: 0,
          gy: 0,
          district,
          crossCutting,
          claimedFiles: paths.length,
        };
      })
      .sort((a, b) =>
        STATE_RANK[a.state] - STATE_RANK[b.state] || a.taskId.localeCompare(b.taskId),
      );

    const claimsByUid = new Map<string, readonly string[]>();
    for (const house of houses) {
      if (house.claimedFiles > 0 && house.conversationSlug) {
        claimsByUid.set(house.uid, claimsBySlug.get(house.conversationSlug) ?? []);
      }
    }
    const overlaps = findOverlaps(claimsByUid);

    const {
      districts,
      cols: districtCols,
      rows: districtRows,
    } = layoutDistricts(survey?.districts ?? []);

    let cols: number;
    let rows: number;

    if (districts.length === 0) {
      // No survey: fall back to the packed grid. The land still shows its work,
      // it just cannot say where in the codebase that work lives.
      const shape = plotShape(houses.length);
      cols = shape.cols;
      rows = shape.rows;
      houses.forEach((house, i) => {
        house.gx = i % cols;
        house.gy = Math.floor(i / cols);
      });
    } else {
      const byName = new Map(districts.map((d) => [d.name, d]));
      // Next free cell per district, so houses in the same district stack
      // rather than overlapping.
      const fill = new Map<string, number>();
      const unplaced: House[] = [];

      for (const house of houses) {
        const district = house.district ? byName.get(house.district) : undefined;
        if (!district) {
          unplaced.push(house);
          continue;
        }
        const slot = fill.get(district.name) ?? 0;
        fill.set(district.name, slot + 1);
        // Houses wrap within their district's plot. Past capacity they continue
        // along the last row: a district cannot hide work by being too small.
        house.gx = district.ox + (slot % district.cols);
        house.gy =
          district.oy + Math.min(Math.floor(slot / district.cols), district.rows - 1);
      }

      const { cols: stagingCols, top: stagingRow } = stagingShape(
        districts,
        unplaced.length,
        districtCols,
      );
      unplaced.forEach((house, i) => {
        house.gx = i % stagingCols;
        house.gy = stagingRow + Math.floor(i / stagingCols);
      });

      cols = Math.max(districtCols, unplaced.length > 0 ? stagingCols : 0);
      rows =
        unplaced.length > 0
          ? stagingRow + Math.ceil(unplaced.length / stagingCols)
          : districtRows;
    }

    if (index > 0 && index % perRow === 0) {
      cursorX = 0;
      cursorY += rowHeight + GUTTER;
      rowHeight = 0;
    }

    lands.push({
      projectId: project.id,
      label: labels.get(project.canonical_path) ?? project.canonical_path,
      path: project.canonical_path,
      houses,
      districts,
      overlaps,
      ox: cursorX,
      oy: cursorY,
      cols,
      rows,
    });

    cursorX += cols + GUTTER;
    worldCols = Math.max(worldCols, cursorX - GUTTER);
    rowHeight = Math.max(rowHeight, rows);
  });

  return {
    seat: commonAncestor(ordered.map((p) => p.canonical_path)),
    lands,
    cols: worldCols,
    rows: cursorY + rowHeight,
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
