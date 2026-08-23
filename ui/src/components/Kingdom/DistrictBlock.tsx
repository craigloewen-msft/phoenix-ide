import { memo } from 'react';
import { isoPoint } from './kingdomModel';
import type { District } from './cityModel';

interface DistrictBlockProps {
  district: District;
  /** True when houses are not being drawn, so the block carries the count. */
  summarised: boolean;
  dimmed: boolean;
  agentCount: number;
  onSelect: (district: District) => void;
}

/**
 * One folder, drawn as ground its houses stand on.
 *
 * Depth is expressed by fill opacity rather than elevation: raising each level
 * would make a six-deep tree taller than its own buildings, and the buildings
 * are the content.
 */
export const DistrictBlock = memo(function DistrictBlock({
  district, summarised, dimmed, agentCount, onSelect,
}: DistrictBlockProps) {
  const origin = isoPoint(district.ox, district.oy);
  const north = isoPoint(0, 0);
  const east = isoPoint(district.cols, 0);
  const south = isoPoint(district.cols, district.rows);
  const west = isoPoint(0, district.rows);
  const ground = `M${north.x} ${north.y} L${east.x} ${east.y} L${south.x} ${south.y} L${west.x} ${west.y} Z`;

  const label = isoPoint(district.cols / 2, district.rows / 2);
  const isRoot = district.depth === 0;

  const cls = [
    'city-district',
    `city-district--d${Math.min(district.depth, 4)}`,
    dimmed ? 'city-district--dimmed' : '',
    agentCount > 0 ? 'city-district--worked' : '',
  ].filter(Boolean).join(' ');

  return (
    <g
      className={cls}
      transform={`translate(${origin.x} ${origin.y})`}
      role={isRoot ? undefined : 'button'}
      tabIndex={-1}
      onClick={(e) => {
        if (isRoot) return;
        e.stopPropagation();
        onSelect(district);
      }}
    >
      {!isRoot && <title>{`${district.path} — ${district.houseCount} files`}</title>}
      <path className="city-district__ground" d={ground} />
      <path className="city-district__edge" d={ground} />

      {/* The name is shown only when this district's own houses are not drawn:
          once towers are visible they carry the detail, and every folder
          labelling itself at once is unreadable. */}
      {summarised && !isRoot && (
        <g className="city-district__label" transform={`translate(${label.x} ${label.y})`}>
          <text className="city-district__name" textAnchor="middle">{district.name}</text>
          <text className="city-district__count" textAnchor="middle" y={13}>
            {district.houseCount}
          </text>
        </g>
      )}
    </g>
  );
});
