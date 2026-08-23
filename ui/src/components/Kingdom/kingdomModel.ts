/**
 * Kingdom model — the pure mapping from Phoenix data to the city-builder scene.
 *
 * The metaphor, and what each piece is in real data:
 *
 *   Kingdom  the dev folder the user designates. Its lands are the git repos
 *            found directly inside it. When no folder has been chosen yet, the
 *            seat falls back to the deepest common ancestor of whatever
 *            projects exist so the map still draws something truthful.
 *   Land     one project (a git repo root). Its plot area is sized to the work
 *            it holds, so a busy project reads as a larger settlement.
 *   House    one task. Its state comes from the task's status: settled houses
 *            are finished work, lit houses are in progress, and foundations are
 *            work not yet started.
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
   * Derived from the task's file path, which is unique on disk. Task ids are
   * not: two lands routinely hold different tasks with the same id, and a
   * single land can too when taskmd ids collide. Anything that addresses a
   * house (highlighting, selection, React keys) must key on this, or it will
   * act on several houses at once — or silently drop one.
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
}

export interface Land {
  projectId: string;
  /** Disambiguated display label, e.g. `phoenix-ide` or `acme/api`. */
  label: string;
  path: string;
  houses: House[];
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

export function buildKingdom(
  projects: readonly Project[],
  tasksByProjectId: Readonly<Record<string, readonly TaskEntry[]>>,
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
  const GUTTER = 2;

  let cursorX = 0;
  let cursorY = 0;
  let rowHeight = 0;
  let worldCols = 0;

  ordered.forEach((project, index) => {
    const tasks = tasksByProjectId[project.id] ?? [];
    const houses: House[] = tasks
      .map((task) => ({
        uid: `${project.id}:${task.path}`,
        taskId: task.id,
        slug: task.slug,
        priority: task.priority,
        status: task.status,
        state: houseStateForStatus(task.status),
        conversationSlug: task.conversation_slug ?? null,
        gx: 0,
        gy: 0,
      }))
      .sort((a, b) =>
        STATE_RANK[a.state] - STATE_RANK[b.state] || a.taskId.localeCompare(b.taskId),
      );

    const { cols, rows } = plotShape(houses.length);
    houses.forEach((house, i) => {
      house.gx = i % cols;
      house.gy = Math.floor(i / cols);
    });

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
    seat: root ?? commonAncestor(ordered.map((p) => p.canonical_path)),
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
