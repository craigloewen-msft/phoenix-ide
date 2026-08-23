/**
 * The kingdom's name at the head of the sidebar list.
 *
 * The sidebar's own body is the grouped task list -- one group per land -- so
 * this row exists only to name the kingdom those lands sit in. It reads the
 * shared survey (`useKingdom`) rather than fetching projects a second time; two
 * reads of one fact diverge, and then the sidebar and the map disagree about
 * what is standing (REQ-KGD-006).
 */

import { useKingdom } from './useKingdom';
import './KingdomSidebarHeader.css';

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

interface KingdomSidebarHeaderProps {
  /** Conversations currently listed beneath, across every land. */
  count: number;
}

export function KingdomSidebarHeader({ count }: KingdomSidebarHeaderProps) {
  const { kingdom, loading } = useKingdom();
  if (!loading && kingdom.lands.length === 0) return null;

  return (
    <div className="kingdom-header" title={kingdom.seat ?? 'Your kingdom'}>
      <span className="kingdom-header__label">Kingdom</span>
      <span className="kingdom-header__path">{seatLabel(kingdom.seat)}</span>
      <span className="kingdom-header__count">{count}</span>
    </div>
  );
}
