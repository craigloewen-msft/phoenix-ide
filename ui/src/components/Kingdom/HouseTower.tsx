import { memo } from 'react';
import { TILE_H, TILE_W } from './kingdomModel';
import type { CityHouse } from './cityModel';

/**
 * How an agent relates to this house.
 *
 * `changed` is a fact read from the worktree; `touched` is a weaker fact (the
 * agent read or inspected the file). They are separate rather than a single
 * boolean because the map must not present having-looked-at as having-edited.
 */
export type HouseAgentMark = 'changed' | 'touched' | null;

interface HouseTowerProps {
  house: CityHouse;
  x: number;
  y: number;
  mark: HouseAgentMark;
  dimmed: boolean;
  onSelect: (house: CityHouse) => void;
}

/** Half-width and half-depth of a tower's footprint, inset inside its tile. */
const FW = TILE_W * 0.34;
const FD = TILE_H * 0.34;

/**
 * One file, drawn as a tower rising from its tile.
 *
 * Three faces only — top, left, right — which is the minimum that reads as a
 * solid in this projection. Windows and other detail are deliberately absent:
 * at the density a real repository produces they become noise, and the tower's
 * height and colour already carry everything the map claims to say.
 */
export const HouseTower = memo(function HouseTower({
  house, x, y, mark, dimmed, onSelect,
}: HouseTowerProps) {
  const h = house.height;

  const cls = [
    'city-house',
    `city-house--${house.category}`,
    mark ? `city-house--${mark}` : '',
    dimmed ? 'city-house--dimmed' : '',
  ].filter(Boolean).join(' ');

  // Ground diamond corners, then the same corners lifted by the tower height.
  const top = `M0 ${-h} L${FW} ${-FD - h} L0 ${-FD * 2 - h} L${-FW} ${-FD - h} Z`;
  const left = `M${-FW} ${-FD - h} L0 ${-h} L0 0 L${-FW} ${-FD} Z`;
  const right = `M${FW} ${-FD - h} L0 ${-h} L0 0 L${FW} ${-FD} Z`;

  return (
    <g
      className={cls}
      transform={`translate(${x} ${y})`}
      role="button"
      tabIndex={-1}
      aria-label={`${house.path}, ${house.size} bytes`}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(house);
      }}
    >
      <title>{house.path}</title>
      <path className="city-house__left" d={left} />
      <path className="city-house__right" d={right} />
      <path className="city-house__top" d={top} />
      {mark === 'changed' && (
        // A beacon rather than only a colour change: a changed house must be
        // findable in a skyline, not merely different once located.
        <circle className="city-house__beacon" cy={-FD * 2 - h - 7} r={3.5} />
      )}
    </g>
  );
});
