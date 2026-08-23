import { memo } from 'react';
import { isoPoint, type Land } from './kingdomModel';

interface LandPlotProps {
  land: Land;
  dimmed: boolean;
  highlighted: boolean;
  /** Agents currently working in this land. */
  agentCount: number;
  onEnter: (land: Land) => void;
}

/**
 * One project, drawn as a plot of ground in the kingdom view.
 *
 * At this zoom a land is a place, not its contents: its files are a city of
 * thousands and are drawn only once the land is entered. The plot therefore
 * carries just enough to choose between lands — its name, and whether agents
 * are at work in it.
 */
export const LandPlot = memo(function LandPlot({
  land, dimmed, highlighted, agentCount, onEnter,
}: LandPlotProps) {
  const pad = 1;
  const w = land.cols + pad * 2;
  const h = land.rows + pad * 2;

  const origin = isoPoint(land.ox - pad, land.oy - pad);
  const north = isoPoint(0, 0);
  const east = isoPoint(w, 0);
  const south = isoPoint(w, h);
  const west = isoPoint(0, h);

  const ground = `M${north.x} ${north.y} L${east.x} ${east.y} L${south.x} ${south.y} L${west.x} ${west.y} Z`;
  const labelAt = isoPoint(w / 2, 0);
  const centre = isoPoint(w / 2, h / 2);

  const cls = [
    'kingdom-land',
    dimmed ? 'kingdom-land--dimmed' : '',
    highlighted ? 'kingdom-land--highlighted' : '',
    agentCount > 0 ? 'kingdom-land--worked' : '',
  ].filter(Boolean).join(' ');

  return (
    <g
      className={cls}
      transform={`translate(${origin.x} ${origin.y})`}
      role="button"
      tabIndex={0}
      aria-label={`Enter ${land.label}`}
      onClick={() => onEnter(land)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onEnter(land);
        }
      }}
    >
      <title>{`${land.path} — click to enter`}</title>
      <path className="kingdom-land__ground" d={ground} />
      <path className="kingdom-land__edge" d={ground} />

      {/* A skyline stub rather than a literal city: at kingdom zoom the real
          city is unreadable, but a bare diamond would not read as a place that
          holds one. */}
      <g className="kingdom-land__skyline" transform={`translate(${centre.x} ${centre.y})`}>
        <path d="M-26 0 L-26 -22 L-14 -22 L-14 0 Z" />
        <path d="M-10 0 L-10 -38 L4 -38 L4 0 Z" />
        <path d="M8 0 L8 -16 L24 -16 L24 0 Z" />
      </g>

      <g className="kingdom-land__banner" transform={`translate(${labelAt.x} ${labelAt.y - 26})`}>
        <text className="kingdom-land__name" textAnchor="middle">{land.label}</text>
        {agentCount > 0 && (
          <text className="kingdom-land__count" textAnchor="middle" y={15}>
            {agentCount} {agentCount === 1 ? 'agent' : 'agents'} at work
          </text>
        )}
      </g>
    </g>
  );
});
