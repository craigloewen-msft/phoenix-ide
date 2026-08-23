import { memo } from 'react';
import { TILE_H, TILE_W, type House } from './kingdomModel';

interface HouseSpriteProps {
  house: House;
  x: number;
  y: number;
  dimmed: boolean;
  highlighted: boolean;
  /** True for a house that appeared after first paint, so it can raise itself. */
  fresh: boolean;
  onSelect: (house: House) => void;
}

/**
 * One task, drawn as an isometric building.
 *
 * Height encodes priority (p0 tallest) and the roof/window treatment encodes
 * state, so the two facts a user scans for -- what is urgent, and what is
 * moving -- are readable at a glance without reading any text, and stay
 * readable when zoomed out past the point where labels are legible.
 */
export const HouseSprite = memo(function HouseSprite({
  house, x, y, dimmed, highlighted, fresh, onSelect,
}: HouseSpriteProps) {
  const w = TILE_W * 0.52;
  const h = TILE_H * 0.52;

  const priorityRank = Number(house.priority.replace(/^p/, ''));
  const body = 20 + (Number.isNaN(priorityRank) ? 2 : 4 - priorityRank) * 7;

  const cls = [
    'kingdom-house',
    `kingdom-house--${house.state}`,
    dimmed ? 'kingdom-house--dimmed' : '',
    highlighted ? 'kingdom-house--highlighted' : '',
    fresh ? 'kingdom-house--fresh' : '',
    house.crossCutting ? 'kingdom-house--cross-cutting' : '',
  ].filter(Boolean).join(' ');

  // Where the work lands is part of what a house is, so it belongs in the
  // accessible label rather than only in the visual placement.
  const place = house.district
    ? `${house.crossCutting ? 'spans' : 'in'} ${house.district}, ${house.claimedFiles} ${house.claimedFiles === 1 ? 'file' : 'files'}`
    : 'no ground claimed yet';
  const label = `${house.slug} - ${house.status} (${house.priority}) - ${place}`;
  const activate = () => onSelect(house);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      activate();
    }
  };

  // A foundation is a plot outline only: work that is planned but not begun has
  // nothing standing on it yet, which is the honest depiction.
  if (house.state === 'foundation') {
    return (
      <g
        className={cls}
        transform={`translate(${x} ${y})`}
        role="button"
        tabIndex={0}
        aria-label={label}
        onClick={activate}
        onKeyDown={onKeyDown}
      >
        <title>{label}</title>
        <path className="kingdom-house__plot" d={`M0 ${-h} L${w} 0 L0 ${h} L${-w} 0 Z`} />
      </g>
    );
  }

  return (
    <g
      className={cls}
      transform={`translate(${x} ${y})`}
      role="button"
      tabIndex={0}
      aria-label={label}
      onClick={activate}
      onKeyDown={onKeyDown}
    >
      <title>{label}</title>

      <ellipse className="kingdom-house__shadow" cx={0} cy={h * 0.7} rx={w * 0.95} ry={h * 0.6} />

      {/* Left and right walls, lit differently so the volume reads as solid. */}
      <path
        className="kingdom-house__wall kingdom-house__wall--left"
        d={`M${-w} 0 L0 ${h} L0 ${h - body} L${-w} ${-body} Z`}
      />
      <path
        className="kingdom-house__wall kingdom-house__wall--right"
        d={`M${w} 0 L0 ${h} L0 ${h - body} L${w} ${-body} Z`}
      />

      <path
        className="kingdom-house__roof"
        d={`M0 ${-body - h} L${w} ${-body} L0 ${h - body} L${-w} ${-body} Z`}
      />
      <path className="kingdom-house__ridge" d={`M0 ${-body - h} L0 ${h - body}`} />

      {/* Windows. Only a lit house gets glowing ones; that is the whole signal. */}
      <rect
        className="kingdom-house__window"
        x={-w * 0.62}
        y={-body * 0.62}
        width={w * 0.3}
        height={body * 0.3}
        rx={1}
      />
      <rect
        className="kingdom-house__window"
        x={w * 0.32}
        y={-body * 0.62}
        width={w * 0.3}
        height={body * 0.3}
        rx={1}
      />
    </g>
  );
});
