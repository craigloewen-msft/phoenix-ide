import { memo, useMemo } from 'react';
import { HouseSprite } from './HouseSprite';
import { isoPoint, stagingShape, TILE_H, TILE_W, type House, type Land } from './kingdomModel';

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
 * One project, drawn as a plot of ground carrying its districts and tasks.
 *
 * District ground is drawn as filled diamonds whose tone carries churn, so the
 * parts of the codebase that work flows through read as worn ground. Wear is
 * on the ground rather than on elevation because building height already
 * encodes priority; two signals on one channel would make both unreadable.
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

  // Houses are positioned by district rather than by array index, so array
  // order no longer matches screen depth. Painter's algorithm needs the
  // southern-most building drawn last, or a house will punch through the one
  // in front of it.
  const drawOrder = useMemo(
    () => [...land.houses].sort((a, b) => a.gy + a.gx - (b.gy + b.gx)),
    [land.houses],
  );

  const houseByUid = useMemo(
    () => new Map(land.houses.map((house) => [house.uid, house])),
    [land.houses],
  );

  // A newly built house lands in the staging quarter: it has claimed nothing
  // yet, which is exactly where unplaced work belongs.
  const stagingCount = land.houses.filter((house) => house.district === null).length;
  const { cols: stagingCols, top: stagingTop } = stagingShape(
    land.districts,
    stagingCount,
    land.cols,
  );
  const nextCell = isoPoint(
    (stagingCount % stagingCols) + pad + 0.5,
    stagingTop + Math.floor(stagingCount / stagingCols) + pad + 0.5,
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

      {/* District ground, drawn before the edge so the land's outline stays on
          top of its interior regions. */}
      {land.districts.map((district) => {
        const dOrigin = isoPoint(district.ox + pad, district.oy + pad);
        const dN = isoPoint(0, 0);
        const dE = isoPoint(district.cols, 0);
        const dS = isoPoint(district.cols, district.rows);
        const dW = isoPoint(0, district.rows);
        const centre = isoPoint(district.cols / 2, district.rows / 2);
        return (
          <g
            key={district.name}
            className="kingdom-district"
            transform={`translate(${dOrigin.x} ${dOrigin.y})`}
          >
            <title>
              {`${district.name} — ${district.files} ${district.files === 1 ? 'file' : 'files'}, ${district.churn} recent changes`}
            </title>
            <path
              className="kingdom-district__ground"
              d={`M${dN.x} ${dN.y} L${dE.x} ${dE.y} L${dS.x} ${dS.y} L${dW.x} ${dW.y} Z`}
              // Wear is a continuous value, so it drives opacity directly
              // rather than through a bucketed class.
              style={{ opacity: 0.12 + district.wear * 0.5 }}
            />
            <path
              className="kingdom-district__edge"
              d={`M${dN.x} ${dN.y} L${dE.x} ${dE.y} L${dS.x} ${dS.y} L${dW.x} ${dW.y} Z`}
            />
            <text
              className="kingdom-district__name"
              textAnchor="middle"
              x={centre.x}
              y={centre.y}
            >
              {district.name}
            </text>
          </g>
        );
      })}

      <path className="kingdom-land__edge" d={ground} />

      <g className="kingdom-land__banner" transform={`translate(${labelAt.x} ${labelAt.y - 26})`}>
        <text className="kingdom-land__name" textAnchor="middle">{land.label}</text>
        <text className="kingdom-land__count" textAnchor="middle" y={15}>
          {unsurveyed
            ? 'unsurveyed'
            : `${land.houses.length} ${land.houses.length === 1 ? 'house' : 'houses'}`}
        </text>
      </g>

      {/* Contested ground: a line between two houses whose work touches the
          same files. Drawn under the buildings so it reads as ground marking
          rather than as something standing on it. */}
      {land.overlaps.map((overlap) => {
        const a = houseByUid.get(overlap.aUid);
        const b = houseByUid.get(overlap.bUid);
        if (!a || !b) return null;
        const pa = isoPoint(a.gx + pad + 0.5, a.gy + pad + 0.5);
        const pb = isoPoint(b.gx + pad + 0.5, b.gy + pad + 0.5);
        const count = overlap.sharedPaths.length;
        return (
          <g key={`${overlap.aUid}~${overlap.bUid}`} className="kingdom-overlap">
            <title>
              {`${a.slug} and ${b.slug} both change ${count} ${count === 1 ? 'file' : 'files'}:\n${overlap.sharedPaths.slice(0, 8).join('\n')}${count > 8 ? `\n… and ${count - 8} more` : ''}`}
            </title>
            <path
              className="kingdom-overlap__link"
              d={`M${pa.x} ${pa.y} L${pb.x} ${pb.y}`}
            />
            <circle
              className="kingdom-overlap__marker"
              cx={(pa.x + pb.x) / 2}
              cy={(pa.y + pb.y) / 2}
              r={7}
            />
            <text
              className="kingdom-overlap__count"
              textAnchor="middle"
              x={(pa.x + pb.x) / 2}
              y={(pa.y + pb.y) / 2 + 3}
            >
              {count}
            </text>
          </g>
        );
      })}

      {drawOrder.map((house) => {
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
