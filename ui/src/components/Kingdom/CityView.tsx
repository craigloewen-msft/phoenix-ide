import { useCallback, useMemo } from 'react';
import { isoPoint } from './kingdomModel';
import {
  agentAnchor,
  AGENT_HOVER_H,
  cullHouses,
  detailLevelForScale,
  indexCity,
  type City,
  type CityHouse,
  type District,
} from './cityModel';
import { DistrictBlock } from './DistrictBlock';
import { HouseTower, type HouseAgentMark } from './HouseTower';
import { AgentMarker } from './AgentMarker';
import type { CityAgent } from './useCityAgents';
import type { ViewRect } from './cityModel';

interface CityViewProps {
  city: City;
  agents: readonly CityAgent[];
  scale: number;
  /** Viewport in world coordinates, for culling. */
  view: ViewRect;
  /** Conversation slug hovered elsewhere, for cross-surface highlight. */
  highlightedConversationSlug: string | null;
  selectedAgentId: string | null;
  onSelectAgent: (agent: CityAgent | null) => void;
  onOpenHouse: (house: CityHouse) => void;
  onOpenDistrict: (district: District) => void;
}

export function CityView({
  city, agents, scale, view, highlightedConversationSlug,
  selectedAgentId, onSelectAgent, onOpenHouse, onOpenDistrict,
}: CityViewProps) {
  const detail = detailLevelForScale(scale);

  const selectedAgent = useMemo(
    () => agents.find((a) => a.conversationId === selectedAgentId) ?? null,
    [agents, selectedAgentId],
  );

  /**
   * Which agent, if any, has changed each file. Built once per render rather
   * than searched per house: a city has thousands of houses and a scan per
   * house would be quadratic.
   */
  const marks = useMemo(() => {
    const byPath = new Map<string, HouseAgentMark>();
    for (const agent of agents) {
      for (const path of agent.changedPaths) byPath.set(path, 'changed');
    }
    return byPath;
  }, [agents]);

  /**
   * Paths the focus (a selected agent, or one hovered in the sidebar) has
   * changed. Non-empty means everything else on the map dims.
   */
  const focusPaths = useMemo(() => {
    const focus =
      selectedAgent ??
      agents.find((a) => a.conversationSlug === highlightedConversationSlug) ??
      null;
    return focus === null ? null : new Set(focus.changedPaths);
  }, [selectedAgent, agents, highlightedConversationSlug]);

  /**
   * Changed files per district, counted up the ancestor chain.
   *
   * Without this a zoomed-out city says nothing about agents: individual towers
   * are not drawn at that detail level, so the district block has to carry the
   * fact that work is happening inside it.
   */
  const changedPerDistrict = useMemo(() => {
    const counts = new Map<string, number>();
    const changed = new Set<string>();
    for (const agent of agents) for (const p of agent.changedPaths) changed.add(p);
    for (const path of changed) {
      const segments = path.split('/');
      segments.pop();
      let prefix = '';
      counts.set('', (counts.get('') ?? 0) + 1);
      for (const segment of segments) {
        prefix = prefix === '' ? segment : `${prefix}/${segment}`;
        counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
      }
    }
    return counts;
  }, [agents]);

  /** Districts on the path to any focused file, so ancestors stay lit. */
  const focusDistricts = useMemo(() => {
    const set = new Set<string>();
    if (focusPaths === null) return set;
    for (const path of focusPaths) {
      const segments = path.split('/');
      segments.pop();
      let prefix = '';
      set.add('');
      for (const segment of segments) {
        prefix = prefix === '' ? segment : `${prefix}/${segment}`;
        set.add(prefix);
      }
    }
    return set;
  }, [focusPaths]);

  const visibleHouses = useMemo(
    () => (detail === 'houses' ? cullHouses(city.houses, view) : []),
    [detail, city.houses, view],
  );

  /**
   * Houses a focused agent changed are drawn even when culled or when detail is
   * off: the whole point of focusing an agent is to see where it is working, so
   * its files must not disappear because the camera is zoomed out.
   */
  const focusHouses = useMemo(() => {
    if (focusPaths === null || focusPaths.size === 0) return [];
    const shown = new Set(visibleHouses.map((h) => h.uid));
    return city.houses.filter((h) => focusPaths.has(h.path) && !shown.has(h.uid));
  }, [focusPaths, visibleHouses, city.houses]);

  // Built once per city rather than once per agent: the index is what makes
  // placing agents linear in the city rather than quadratic.
  const index = useMemo(() => indexCity(city), [city]);

  const positionedAgents = useMemo(
    () =>
      agents
        .map((agent) => ({ agent, anchor: agentAnchor(index, agent.changedPaths) }))
        .filter((a): a is { agent: CityAgent; anchor: { x: number; y: number } } =>
          a.anchor !== null,
        ),
    [agents, index],
  );

  const renderHouse = useCallback(
    (house: CityHouse) => {
      const p = isoPoint(house.gx, house.gy);
      const mark = marks.get(house.path) ?? null;
      return (
        <HouseTower
          key={house.uid}
          house={house}
          x={p.x}
          y={p.y}
          mark={mark}
          dimmed={focusPaths !== null && !focusPaths.has(house.path)}
          onSelect={onOpenHouse}
        />
      );
    },
    [marks, focusPaths, onOpenHouse],
  );

  return (
    <g className="city">
      {city.districts.map((district) => (
        <DistrictBlock
          key={district.path || '/'}
          district={district}
          summarised={detail === 'districts'}
          dimmed={focusPaths !== null && !focusDistricts.has(district.path)}
          agentCount={changedPerDistrict.get(district.path) ?? 0}
          onSelect={onOpenDistrict}
        />
      ))}

      {visibleHouses.map(renderHouse)}
      {focusHouses.map(renderHouse)}

      {positionedAgents.map(({ agent, anchor }) => (
        <AgentMarker
          key={agent.conversationId}
          agent={agent}
          x={anchor.x}
          y={anchor.y - AGENT_HOVER_H}
          selected={agent.conversationId === selectedAgentId}
          dimmed={
            selectedAgentId !== null && agent.conversationId !== selectedAgentId
          }
          onSelect={(a) =>
            onSelectAgent(a.conversationId === selectedAgentId ? null : a)
          }
        />
      ))}
    </g>
  );
}
