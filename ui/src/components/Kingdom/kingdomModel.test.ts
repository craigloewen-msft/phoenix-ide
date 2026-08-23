import { describe, expect, it } from 'vitest';
import type { Project, TaskEntry } from '../../api';
import { buildKingdom, commonAncestor, houseStateForStatus } from './kingdomModel';

function project(id: string, path: string): Project {
  return {
    id,
    canonical_path: path,
    main_ref: 'main',
    created_at: '2026-01-01T00:00:00Z',
    conversation_count: 0,
  };
}

function task(id: string, status: string, extra: Partial<TaskEntry> = {}): TaskEntry {
  return {
    id,
    priority: 'p2',
    status,
    slug: `slug-${id}`,
    path: `/repo/tasks/${id}.md`,
    ...extra,
  };
}

describe('commonAncestor', () => {
  it('stops at a directory boundary rather than a shared character prefix', () => {
    // The character-level prefix here is "/home/dev/api", which names a real
    // directory that does NOT contain the second path. Seating the kingdom
    // there would show one land as containing its sibling.
    expect(commonAncestor(['/home/dev/api', '/home/dev/api-client'])).toBe('/home/dev');
  });

  it('falls back to the filesystem root when lands share no directory', () => {
    expect(commonAncestor(['/srv/a', '/opt/b'])).toBe('/');
  });
});

describe('houseStateForStatus', () => {
  it('keeps blocked distinct from not-yet-started', () => {
    // Both are "not progressing", but only one is a problem the user can act
    // on; collapsing them would hide it.
    expect(houseStateForStatus('blocked')).toBe('halted');
    expect(houseStateForStatus('ready')).toBe('foundation');
  });

  it('renders an unrecognised status rather than dropping it', () => {
    expect(houseStateForStatus('some-future-status')).toBe('foundation');
  });
});

describe('buildKingdom', () => {
  it('places every task as a house on its own project land', () => {
    const kingdom = buildKingdom(
      [project('p1', '/dev/alpha'), project('p2', '/dev/beta')],
      { p1: [task('1', 'done'), task('2', 'in-progress')], p2: [task('3', 'ready')] },
      new Map([['/dev/alpha', 'alpha'], ['/dev/beta', 'beta']]),
    );

    expect(kingdom.seat).toBe('/dev');
    expect(kingdom.lands.map((l) => l.label)).toEqual(['alpha', 'beta']);
    expect(kingdom.lands[0]!.houses).toHaveLength(2);
    expect(kingdom.lands[1]!.houses).toHaveLength(1);
  });

  it('seats the kingdom at the designated dev folder, not at what the projects imply', () => {
    // The whole point of a designated root: a project registered somewhere
    // unrelated must not drag the seat up to a common ancestor of both.
    const kingdom = buildKingdom(
      [project('p1', '/home/me/dev/alpha')],
      { p1: [] },
      new Map(),
      '/home/me/dev',
    );

    expect(kingdom.seat).toBe('/home/me/dev');
  });

  it('gives lands non-overlapping plots', () => {
    const kingdom = buildKingdom(
      [project('p1', '/dev/alpha'), project('p2', '/dev/beta')],
      { p1: [task('1', 'done')], p2: [task('2', 'done')] },
      new Map(),
    );
    const [a, b] = kingdom.lands;
    // Same row: the second land must start beyond the first land's extent, or
    // houses from different projects would be drawn on top of each other.
    expect(b!.ox).toBeGreaterThanOrEqual(a!.ox + a!.cols);
  });

  it('orders houses independently of the order tasks arrive in', () => {
    // Tasks come from an unordered directory read; a layout that followed
    // arrival order would reshuffle the city on every poll.
    const tasks = [task('3', 'in-progress'), task('1', 'done'), task('2', 'ready')];
    const forward = buildKingdom([project('p1', '/dev/a')], { p1: tasks }, new Map());
    const reversed = buildKingdom(
      [project('p1', '/dev/a')],
      { p1: [...tasks].reverse() },
      new Map(),
    );

    const positions = (k: typeof forward) =>
      k.lands[0]!.houses.map((h) => `${h.taskId}@${h.gx},${h.gy}`);
    expect(positions(forward)).toEqual(positions(reversed));
  });

  it('still gives an empty project a plot to build on', () => {
    const kingdom = buildKingdom([project('p1', '/dev/a')], { p1: [] }, new Map());
    expect(kingdom.lands[0]!.cols).toBeGreaterThan(0);
    expect(kingdom.lands[0]!.rows).toBeGreaterThan(0);
  });

  it('gives houses an identity that is unique across lands, not just within one', () => {
    // Task ids come from taskmd filenames and are per-repo, so the same id
    // routinely names different tasks in different projects. Anything that
    // addresses a house kingdom-wide must not collide across lands: keying a
    // hover highlight on the bare task id lit the house up in every land at
    // once.
    const kingdom = buildKingdom(
      [project('p1', '/dev/alpha'), project('p2', '/dev/beta')],
      { p1: [task('22001', 'done')], p2: [task('22001', 'in-progress')] },
      new Map(),
    );

    const uids = kingdom.lands.flatMap((l) => l.houses.map((h) => h.uid));
    expect(uids).toHaveLength(2);
    expect(new Set(uids).size).toBe(2);
  });

  it('keeps houses distinct when one land holds two tasks with the same id', () => {
    // taskmd ids are allocated per repo and do collide in practice, so a house
    // identity built from the task id is not unique even within one land. A
    // collision here makes React treat the two houses as one and drop a task
    // off the map — under-reporting the land's work, silently.
    const kingdom = buildKingdom(
      [project('p1', '/dev/alpha')],
      {
        p1: [
          task('00035', 'done', { path: '/dev/alpha/tasks/00035-p1-done--block-contacts.md' }),
          task('00035', 'done', { path: '/dev/alpha/tasks/00035-p1-done--import-subscribers.md' }),
        ],
      },
      new Map(),
    );

    const uids = kingdom.lands.flatMap((l) => l.houses.map((h) => h.uid));
    expect(uids).toHaveLength(2);
    expect(new Set(uids).size).toBe(2);
  });

  it('carries the owning conversation onto the house, for sidebar hover linking', () => {
    const kingdom = buildKingdom(
      [project('p1', '/dev/a')],
      { p1: [task('1', 'in-progress', { conversation_slug: 'brave-otter' })] },
      new Map(),
    );
    expect(kingdom.lands[0]!.houses[0]!.conversationSlug).toBe('brave-otter');
  });
});
