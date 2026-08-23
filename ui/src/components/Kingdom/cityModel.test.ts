import { describe, expect, it } from 'vitest';
import type { CityEntry } from '../../generated/CityEntry';
import type { LandCityResponse } from '../../generated/LandCityResponse';
import {
  agentAnchor,
  buildCity,
  cullHouses,
  detailLevelForScale,
  houseHeight,
  indexCity,
  MAX_HOUSE_H,
  MIN_HOUSE_H,
} from './cityModel';
import { isoPoint } from './kingdomModel';

const file = (path: string, size = 100): CityEntry => ({
  path,
  size,
  viewer: { kind: 'text', category: 'code' },
});

const surveyed = (entries: CityEntry[]): LandCityResponse => ({
  kind: 'surveyed',
  entries,
});

describe('buildCity', () => {
  it('folds paths into nested districts, each containing its own houses', () => {
    const city = buildCity(
      surveyed([
        file('README.md'),
        file('src/main.rs'),
        file('src/api/mod.rs'),
        file('src/api/routes.rs'),
      ]),
      'land-1',
    );

    const byPath = new Map(city.districts.map((d) => [d.path, d]));
    expect([...byPath.keys()].sort()).toEqual(['', 'src', 'src/api']);

    // A district's count covers its whole subtree, so a collapsed district
    // reports everything it hides.
    expect(byPath.get('')!.houseCount).toBe(4);
    expect(byPath.get('src')!.houseCount).toBe(3);
    expect(byPath.get('src/api')!.houseCount).toBe(2);

    expect(
      city.houses.find((h) => h.path === 'src/api/routes.rs')!.districtPath,
    ).toBe('src/api');
  });

  it('nests a district strictly inside its parent', () => {
    const city = buildCity(
      surveyed([file('a.rs'), file('deep/b.rs'), file('deep/deeper/c.rs')]),
      'land-1',
    );
    const within = (childPath: string, parentPath: string) => {
      const child = city.districts.find((d) => d.path === childPath)!;
      const parent = city.districts.find((d) => d.path === parentPath)!;
      return (
        child.ox >= parent.ox &&
        child.oy >= parent.oy &&
        child.ox + child.cols <= parent.ox + parent.cols &&
        child.oy + child.rows <= parent.oy + parent.rows
      );
    };
    expect(within('deep', '')).toBe(true);
    expect(within('deep/deeper', 'deep')).toBe(true);
  });

  it('places every house inside its own district', () => {
    const city = buildCity(
      surveyed([
        file('root.rs'),
        file('src/one.rs'),
        file('src/two.rs'),
        file('src/api/three.rs'),
        file('ui/four.rs'),
      ]),
      'land-1',
    );

    for (const house of city.houses) {
      const district = city.districts.find((d) => d.path === house.districtPath)!;
      expect(house.gx).toBeGreaterThanOrEqual(district.ox);
      expect(house.gy).toBeGreaterThanOrEqual(district.oy);
      expect(house.gx).toBeLessThan(district.ox + district.cols);
      expect(house.gy).toBeLessThan(district.oy + district.rows);
    }
  });

  it('never puts two houses on the same tile', () => {
    const entries = [
      file('a.rs'),
      file('b.rs'),
      file('src/c.rs'),
      file('src/d.rs'),
      file('src/e.rs'),
      file('src/api/f.rs'),
      file('src/api/g.rs'),
      file('ui/h.rs'),
    ];
    const city = buildCity(surveyed(entries), 'land-1');
    const tiles = city.houses.map((h) => `${h.gx},${h.gy}`);
    expect(new Set(tiles).size).toBe(entries.length);
  });

  it('lays out identically regardless of entry order', () => {
    const entries = [
      file('src/b.rs'),
      file('a.rs'),
      file('src/api/d.rs'),
      file('src/c.rs'),
    ];
    const forward = buildCity(surveyed([...entries]), 'land-1');
    const reversed = buildCity(surveyed([...entries].reverse()), 'land-1');
    expect(reversed.houses).toEqual(forward.houses);
    expect(reversed.districts).toEqual(forward.districts);
  });

  it('scopes house identity to the land', () => {
    const one = buildCity(surveyed([file('src/main.rs')]), 'land-1');
    const two = buildCity(surveyed([file('src/main.rs')]), 'land-2');
    expect(one.houses[0]!.uid).not.toBe(two.houses[0]!.uid);
  });

  it('keeps a truncated city distinguishable from a complete one', () => {
    const partial = buildCity(
      { kind: 'partial', entries: [file('a.rs')], limit: 1 },
      'land-1',
    );
    expect(partial.truncated).toEqual({ limit: 1 });
    expect(buildCity(surveyed([file('a.rs')]), 'land-1').truncated).toBeNull();
  });

  it('reports an unreadable land rather than an empty one', () => {
    const city = buildCity({ kind: 'unreadable', reason: 'gone' }, 'land-1');
    expect(city.unreadable).toBe('gone');
    expect(buildCity(surveyed([]), 'land-1').unreadable).toBeNull();
  });
});

describe('agentAnchor', () => {
  const city = buildCity(
    surveyed([file('src/a.rs'), file('src/b.rs'), file('docs/c.md')]),
    'land-1',
  );
  const index = indexCity(city);

  it('has no position for an agent that has changed nothing', () => {
    expect(agentAnchor(index, [])).toBeNull();
  });

  /**
   * A newly-created file has no tower yet, but the agent creating it is doing
   * the most visible work on the map. Anchoring to the nearest standing
   * district keeps it placed instead of dropping it.
   */
  it('places an agent whose changed file does not exist in the tree', () => {
    const anchor = agentAnchor(index, ['src/brand-new.rs']);
    expect(anchor).not.toBeNull();

    const src = city.districts.find((d) => d.path === 'src')!;
    const centre = isoPoint(src.ox + src.cols / 2, src.oy + src.rows / 2);
    expect(anchor).toEqual(centre);
  });

  it('falls back to the land itself for a new file at an unknown depth', () => {
    expect(agentAnchor(index, ['brand/new/deep/path.rs'])).not.toBeNull();
  });
});

describe('houseHeight', () => {
  it('keeps an empty file visible and clamps a huge one', () => {
    expect(houseHeight(0)).toBe(MIN_HOUSE_H);
    expect(houseHeight(50_000_000)).toBe(MAX_HOUSE_H);
  });

  it('separates ordinary source files rather than flattening them', () => {
    // The failure mode of a linear scale: a 1 KB and a 20 KB file must not
    // render at indistinguishable heights just because a lockfile exists.
    expect(houseHeight(20_000) - houseHeight(1_000)).toBeGreaterThan(10);
  });

  it('is monotonic in size', () => {
    const sizes = [0, 10, 1_000, 100_000, 262_144];
    for (let i = 1; i < sizes.length; i += 1) {
      expect(houseHeight(sizes[i]!)).toBeGreaterThan(houseHeight(sizes[i - 1]!));
    }
  });
});

describe('level of detail', () => {
  it('drops individual towers when they would be too small to read', () => {
    expect(detailLevelForScale(1)).toBe('houses');
    expect(detailLevelForScale(0.2)).toBe('districts');
  });

  it('culls houses outside the viewport but keeps those straddling its edge', () => {
    const city = buildCity(
      surveyed(Array.from({ length: 400 }, (_, i) => file(`f${i}.rs`))),
      'land-1',
    );
    const near = city.houses[0]!;
    const p = isoPoint(near.gx, near.gy);
    const view = { minX: p.x - 5, minY: p.y - 5, maxX: p.x + 5, maxY: p.y + 5 };

    const visible = cullHouses(city.houses, view);
    expect(visible).toContain(near);
    expect(visible.length).toBeLessThan(city.houses.length);
  });
});
