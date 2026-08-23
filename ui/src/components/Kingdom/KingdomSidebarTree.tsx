/**
 * The kingdom as a tree: the seat, its lands, and the houses standing in each.
 *
 * This is the sidebar's half of the taxonomy (`specs/kingdom/requirements.md`).
 * It reads the same survey the map does via `useKingdom`, rather than fetching
 * projects and tasks a second time -- two reads of one fact diverge, and then
 * the sidebar and the map disagree about what is standing (REQ-KGD-006).
 *
 * Only *active* houses are listed. A land's full task history belongs on the
 * map, where space is spatial; in a narrow column a settled house is noise
 * between the user and the work that needs them.
 */

import { useCallback, useMemo, useState } from 'react';
import type { Conversation } from '../../api';
import { emitKingdomHighlight } from './kingdomHighlight';
import type { House, Land } from './kingdomModel';
import { useKingdom } from './useKingdom';
import './KingdomSidebarTree.css';

/** Houses worth a row in a narrow column: work in flight or work that is stuck. */
function activeHouses(land: Land): House[] {
  return land.houses.filter((h) => h.state === 'lit' || h.state === 'halted');
}

/**
 * The seat's own directory name.
 *
 * The full path is the row's tooltip. A sidebar column is too narrow to show a
 * path without ellipsising the end, which truncates exactly the segment that
 * identifies the kingdom.
 */
function seatLabel(seat: string | null): string {
  if (!seat) return 'No lands yet';
  const name = seat.replace(/\/+$/, '').split('/').pop();
  return name === undefined || name === '' ? '/' : name;
}

interface KingdomSidebarTreeProps {
  conversations: readonly Conversation[];
  activeProjectId: string | null;
  onSelectLand: (projectId: string | null) => void;
  onOpenConversation: (conv: Conversation) => void;
}

export function KingdomSidebarTree({
  conversations,
  activeProjectId,
  onSelectLand,
  onOpenConversation,
}: KingdomSidebarTreeProps) {
  const { kingdom, loading } = useKingdom();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());

  const toggleLand = useCallback((projectId: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (!next.delete(projectId)) next.add(projectId);
      return next;
    });
  }, []);

  // A house names the task; the conversation building it is what the user can
  // actually open, so the row needs both.
  const convBySlug = useMemo(() => {
    const map = new Map<string, Conversation>();
    for (const conv of conversations) map.set(conv.slug, conv);
    return map;
  }, [conversations]);

  const countForLand = useCallback(
    (projectId: string) => conversations.filter((c) => c.project_id === projectId).length,
    [conversations],
  );

  if (!loading && kingdom.lands.length === 0) return null;

  return (
    <nav className="kingdom-tree" aria-label="Your kingdom">
      <button
        type="button"
        className={`kingdom-tree__seat ${activeProjectId === null ? 'active' : ''}`}
        onClick={() => onSelectLand(null)}
        onMouseLeave={() => emitKingdomHighlight(null)}
        title={kingdom.seat ?? 'Your kingdom'}
        aria-pressed={activeProjectId === null}
      >
        <span className="kingdom-tree__seat-label">Kingdom</span>
        <span className="kingdom-tree__seat-path">{seatLabel(kingdom.seat)}</span>
        <span className="kingdom-tree__count">{conversations.length}</span>
      </button>

      <ul className="kingdom-tree__lands">
        {kingdom.lands.map((land) => {
          const houses = activeHouses(land);
          const isCollapsed = collapsed.has(land.projectId);
          return (
            <li key={land.projectId} className="kingdom-tree__land">
              <div
                className={`kingdom-tree__land-row ${activeProjectId === land.projectId ? 'active' : ''}`}
                onMouseEnter={() => emitKingdomHighlight({ kind: 'land', projectId: land.projectId })}
                onMouseLeave={() => emitKingdomHighlight(null)}
              >
                {/* Disclosure is its own control: collapsing a land and scoping
                    to it are different intents, and one button doing both makes
                    the common one (scoping) unreachable without side effects. */}
                <button
                  type="button"
                  className="kingdom-tree__twisty"
                  onClick={() => toggleLand(land.projectId)}
                  aria-expanded={!isCollapsed}
                  aria-label={isCollapsed ? `Expand ${land.label}` : `Collapse ${land.label}`}
                  disabled={houses.length === 0}
                >
                  {houses.length === 0 ? '·' : isCollapsed ? '▸' : '▾'}
                </button>
                <button
                  type="button"
                  className="kingdom-tree__land-name"
                  onClick={() => onSelectLand(activeProjectId === land.projectId ? null : land.projectId)}
                  title={land.path}
                  aria-pressed={activeProjectId === land.projectId}
                >
                  <span className="kingdom-tree__land-label">{land.label}</span>
                  <span className="kingdom-tree__count">{countForLand(land.projectId)}</span>
                </button>
              </div>

              {!isCollapsed && houses.length > 0 && (
                <ul className="kingdom-tree__houses">
                  {houses.map((house) => {
                    const conv = house.conversationSlug
                      ? convBySlug.get(house.conversationSlug) ?? null
                      : null;
                    return (
                      <li key={house.uid}>
                        <button
                          type="button"
                          className={`kingdom-tree__house kingdom-tree__house--${house.state}`}
                          onMouseEnter={() => emitKingdomHighlight({
                            kind: 'house',
                            houseUid: house.uid,
                            projectId: land.projectId,
                          })}
                          onMouseLeave={() => emitKingdomHighlight(null)}
                          onClick={() => {
                            if (conv) onOpenConversation(conv);
                            else onSelectLand(land.projectId);
                          }}
                          title={conv
                            ? `Open "${conv.slug}" — task ${house.taskId}`
                            : `Task ${house.taskId} (${house.status})`}
                          disabled={!conv && activeProjectId === land.projectId}
                        >
                          <span className="kingdom-tree__house-glyph" aria-hidden="true" />
                          <span className="kingdom-tree__house-slug">{house.slug}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
