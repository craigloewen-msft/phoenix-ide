import { describe, expect, it } from 'vitest';
import type { Project } from '../../api';
import { buildKingdom, commonAncestor } from './kingdomModel';

function project(id: string, path: string): Project {
  return {
    id,
    canonical_path: path,
    main_ref: 'main',
    created_at: '2026-01-01T00:00:00Z',
    conversation_count: 0,
  };
}

const noLabels = new Map<string, string>();

describe('commonAncestor', () => {
  it('stops at a directory boundary rather than a shared character prefix', () => {
    // The character-level prefix here is "/home/dev/api", which names a real
    // directory that does NOT contain the second path. Seating the kingdom
    // there would show one land as containing its sibling.
    expect(commonAncestor(['/home/dev/api', '/home/dev/api-client'])).toBe('/home/dev');
  });

  it('falls back to the filesystem root when nothing else is shared', () => {
    expect(commonAncestor(['/srv/one', '/opt/two'])).toBe('/');
  });

  it('has no ancestor for no paths', () => {
    expect(commonAncestor([])).toBeNull();
  });
});

describe('buildKingdom', () => {
  it('uses the designated root verbatim rather than inferring one', () => {
    // A project outside the dev folder must not relocate the kingdom.
    const kingdom = buildKingdom(
      [project('a', '/home/dev/api'), project('b', '/elsewhere/stray')],
      noLabels,
      '/home/dev',
    );
    expect(kingdom.seat).toBe('/home/dev');
  });

  it('infers a seat only when no root is designated', () => {
    const kingdom = buildKingdom(
      [project('a', '/home/dev/api'), project('b', '/home/dev/ui')],
      noLabels,
      null,
    );
    expect(kingdom.seat).toBe('/home/dev');
  });

  it('orders lands by path so the map does not reshuffle between reads', () => {
    const forward = buildKingdom(
      [project('b', '/home/dev/zed'), project('a', '/home/dev/api')],
      noLabels,
      '/home/dev',
    );
    const reversed = buildKingdom(
      [project('a', '/home/dev/api'), project('b', '/home/dev/zed')],
      noLabels,
      '/home/dev',
    );
    expect(forward.lands).toEqual(reversed.lands);
    expect(forward.lands.map((l) => l.path)).toEqual([
      '/home/dev/api',
      '/home/dev/zed',
    ]);
  });

  it('never overlaps two land plots', () => {
    const kingdom = buildKingdom(
      Array.from({ length: 7 }, (_, i) => project(`p${i}`, `/home/dev/r${i}`)),
      noLabels,
      '/home/dev',
    );
    for (const a of kingdom.lands) {
      for (const b of kingdom.lands) {
        if (a === b) continue;
        const disjoint =
          a.ox + a.cols <= b.ox ||
          b.ox + b.cols <= a.ox ||
          a.oy + a.rows <= b.oy ||
          b.oy + b.rows <= a.oy;
        expect(disjoint).toBe(true);
      }
    }
  });

  it('has no extent when the kingdom holds no lands', () => {
    const kingdom = buildKingdom([], noLabels, '/home/dev');
    expect(kingdom.lands).toEqual([]);
    expect(kingdom.rows).toBe(0);
    expect(kingdom.cols).toBe(0);
  });
});
