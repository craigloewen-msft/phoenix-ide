import { describe, expect, it } from 'vitest';
import { clampScale, MAX_SCALE, MIN_SCALE, zoomAt } from './useCamera';

describe('zoomAt', () => {
  it('keeps the world point under the cursor fixed', () => {
    // This is the whole contract of cursor-anchored zoom: whatever the user is
    // pointing at must not drift while they scroll.
    const camera = { scale: 1, x: 40, y: -25 };
    const [fx, fy] = [300, 180];
    const worldBefore = { x: (fx - camera.x) / camera.scale, y: (fy - camera.y) / camera.scale };

    const zoomed = zoomAt(camera, 1.7, fx, fy);
    const worldAfter = { x: (fx - zoomed.x) / zoomed.scale, y: (fy - zoomed.y) / zoomed.scale };

    expect(worldAfter.x).toBeCloseTo(worldBefore.x, 6);
    expect(worldAfter.y).toBeCloseTo(worldBefore.y, 6);
  });

  it('does not drift when a zoom is undone by its inverse', () => {
    const camera = { scale: 1, x: 12, y: 8 };
    const round = zoomAt(zoomAt(camera, 1.4, 200, 150), 1 / 1.4, 200, 150);
    expect(round.scale).toBeCloseTo(camera.scale, 6);
    expect(round.x).toBeCloseTo(camera.x, 6);
    expect(round.y).toBeCloseTo(camera.y, 6);
  });

  it('holds the anchor even when the zoom is clamped at a limit', () => {
    // At the limit the scale stops changing, so the pan must stop too —
    // otherwise continued scrolling slides the map sideways forever.
    const atMax = { scale: MAX_SCALE, x: 5, y: 5 };
    const clamped = zoomAt(atMax, 4, 100, 100);
    expect(clamped).toEqual(atMax);
  });
});

describe('clampScale', () => {
  it('bounds zoom to the usable range', () => {
    expect(clampScale(99)).toBe(MAX_SCALE);
    expect(clampScale(0.001)).toBe(MIN_SCALE);
  });
});
