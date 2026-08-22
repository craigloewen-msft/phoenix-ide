import { memo } from 'react';
import { HouseSprite } from './HouseSprite';
import { isoPoint, TILE_H, TILE_W, type House, type Land } from './kingdomModel';

interface LandPlotProps {
  land: Land;
  dimmed: boolean;
  highlighted: boolean;
  unsurveyed: boolean;
  highlightedHouseUids: ReadonlySet<string>;
  freshHouseUids: ReadonlySet<string>;
  onSelectHouse: (land: Land, house: House) => void;
  onBuild: (land: Land) => void;
}

/**
 * One project, drawn as a plot of ground carrying its tasks.
 *
 * The ground is drawn as a single diamond rather than per-tile cells: at the
 * zoom levels where a whole kingdom is visible, a tile grid becomes visual
 * noise that competes with the houses, which are the actual content.
 */
export const LandPlot = memo(function LandPlot({
  land, dimmed, highlighted, unsurveyed, highlightedHouseUids, freshHouseUids,
  onSelectHouse, onBuild,
}: LandPlotProps) {
  // Ground extends half a tile beyond the house grid on each side so buildings
  // sit inside their land rather than on its edge.
  const pad = 1;
  const w = land.cols + pad * 2;
  const h = land.rows + pad * 2;

  const origin = isoPoint(land.ox - pad, land.oy - pad);
  const north = isoPoint(0, 0);
  const east = isoPoint(w, 0);
  const south = isoPoint(w, h);
  const west = isoPoint(0, h);

  const ground = `M${north.x} ${north.y} L${east.x} ${east.y} L${south.x} ${south.y} L${west.x} ${west.y} Z`;

  // The next free grid cell, where a newly built house would appear. Showing it
  // makes "add a task here" a place on the map rather than a button elsewhere.
  const nextIndex = land.houses.length;
  const nextCell = isoPoint(
    (nextIndex % land.cols) + pad + 0.5,
    Math.floor(nextIndex / land.cols) + pad + 0.5,
  );

  const labelAt = isoPoint(w / 2, 0);

  const cls = [
    'kingdom-land',
    dimmed ? 'kingdom-land--dimmed' : '',
    highlighted ? 'kingdom-land--highlighted' : '',
  ].filter(Boolean).join(' ');

  return (
    <g className={cls} transform={`translate(${origin.x} ${origin.y})`}>
      <path className="kingdom-land__ground" d={ground} />
      <path className="kingdom-land__edge" d={ground} />

      <g className="kingdom-land__banner" transform={`translate(${labelAt.x} ${labelAt.y - 26})`}>
        <text className="kingdom-land__name" textAnchor="middle">{land.label}</text>
        <text className="kingdom-land__count" textAnchor="middle" y={15}>
          {unsurveyed
            ? 'unsurveyed'
            : `${land.houses.length} ${land.houses.length === 1 ? 'house' : 'houses'}`}
        </text>
      </g>

      {/* Buildings are emitted in grid order so painter's-algorithm depth is
          correct: a building further south must overlap the one behind it. */}
      {land.houses.map((house) => {
        const p = isoPoint(house.gx + pad + 0.5, house.gy + pad + 0.5);
        return (
          <HouseSprite
            key={house.uid}
            house={house}
            x={p.x}
            y={p.y}
            dimmed={dimmed}
            highlighted={highlightedHouseUids.has(house.uid)}
            fresh={freshHouseUids.has(house.uid)}
            onSelect={(h) => onSelectHouse(land, h)}
          />
        );
      })}

      <g
        className="kingdom-land__build"
        role="button"
        tabIndex={0}
        aria-label={`Start a new task in ${land.label}`}
        transform={`translate(${nextCell.x} ${nextCell.y})`}
        onClick={() => onBuild(land)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onBuild(land);
          }
        }}
      >
        <title>{`Start a new task in ${land.label}`}</title>
        <path
          className="kingdom-land__build-plot"
          d={`M0 ${-TILE_H * 0.52} L${TILE_W * 0.52} 0 L0 ${TILE_H * 0.52} L${-TILE_W * 0.52} 0 Z`}
        />
        <path className="kingdom-land__build-plus" d="M-6 0 H6 M0 -6 V6" />
      </g>
    </g>
  );
});
