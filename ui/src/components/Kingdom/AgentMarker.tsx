import { memo } from 'react';
import { AGENT_HOVER_H } from './cityModel';
import type { CityAgent } from './useCityAgents';

interface AgentMarkerProps {
  agent: CityAgent;
  x: number;
  y: number;
  selected: boolean;
  dimmed: boolean;
  onSelect: (agent: CityAgent) => void;
}

/**
 * One agent, drawn hovering over the files it is changing.
 *
 * It floats rather than standing on the ground because an agent is not a place:
 * the ground is the codebase, and an agent is something acting on it from
 * outside. The tether makes the relationship legible without requiring a click.
 */
export const AgentMarker = memo(function AgentMarker({
  agent, x, y, selected, dimmed, onSelect,
}: AgentMarkerProps) {
  const cls = [
    'city-agent',
    agent.working ? 'city-agent--working' : 'city-agent--idle',
    selected ? 'city-agent--selected' : '',
    dimmed ? 'city-agent--dimmed' : '',
  ].filter(Boolean).join(' ');

  const count = agent.changedPaths.length;

  return (
    <g
      className={cls}
      transform={`translate(${x} ${y})`}
      role="button"
      tabIndex={0}
      aria-label={`${agent.title} — ${count} ${count === 1 ? 'file' : 'files'} changed`}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(agent);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(agent);
        }
      }}
    >
      <title>{`${agent.title} — ${agent.stateLabel}`}</title>

      {/* Tether down to the ground it is working over. */}
      <line className="city-agent__tether" x1={0} y1={0} x2={0} y2={AGENT_HOVER_H} />

      <g className="city-agent__craft">
        <ellipse className="city-agent__shadow" cy={14} rx={22} ry={5} />
        <ellipse className="city-agent__hull" rx={20} ry={8} />
        <ellipse className="city-agent__dome" cy={-6} rx={11} ry={9} />
        <circle className="city-agent__core" cy={-6} r={3.5} />
      </g>

      {count > 0 && (
        <g className="city-agent__badge" transform="translate(20 -16)">
          <circle r={9} />
          <text textAnchor="middle" y={3.5}>{count}</text>
        </g>
      )}

      <text className="city-agent__name" textAnchor="middle" y={-26}>
        {agent.title}
      </text>
    </g>
  );
});
