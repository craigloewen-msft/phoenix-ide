import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api';
import { DevFolderChooser } from './DevFolderChooser';
import { LandPlot } from './LandPlot';
import { subscribeKingdomHighlight, type KingdomHighlight } from './kingdomHighlight';
import { useCamera } from './useCamera';
import { useKingdom } from './useKingdom';
import { isoPoint, TILE_H, TILE_W, type House, type Land } from './kingdomModel';
import './Kingdom.css';

interface KingdomMapProps {
  /** Called when the user commits to working somewhere; carries the land's path. */
  onChooseLand: (path: string) => void;
  onOpenTask?: (land: Land, house: House) => void;
}

/** How long a newly-arrived house keeps its raise-from-the-ground animation. */
const FRESH_MS = 1400;

export function KingdomMap({ onChooseLand, onOpenTask }: KingdomMapProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const { kingdom, loading, error, root, rootExists, outside, unsurveyed, refresh } = useKingdom();
  const { camera, panning, moved, zoomBy, fit } = useCamera(viewportRef);
  const [highlight, setHighlight] = useState<KingdomHighlight>(null);
  const [choosingFolder, setChoosingFolder] = useState(false);
  const [rescanning, setRescanning] = useState(false);

  const handleFolderChosen = useCallback(() => {
    setChoosingFolder(false);
    refresh();
  }, [refresh]);

  const handleRescan = useCallback(async () => {
    setRescanning(true);
    try {
      await api.rescanKingdom();
    } finally {
      setRescanning(false);
      refresh();
    }
  }, [refresh]);

  useEffect(() => subscribeKingdomHighlight(setHighlight), []);

  // --- New-house detection -------------------------------------------------
  // A task that appears after the first successful load is *new*, and gets a
  // construction animation. The first load is excluded deliberately: animating
  // every existing house on mount would make "the kingdom loaded" look
  // identical to "twenty tasks were just created".
  const knownHouseUidsRef = useRef<Set<string> | null>(null);
  const [freshHouseUids, setFreshHouseUids] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    if (loading) return;
    const current = new Set<string>();
    for (const land of kingdom.lands) {
      for (const house of land.houses) current.add(house.uid);
    }

    const known = knownHouseUidsRef.current;
    knownHouseUidsRef.current = current;
    if (known === null) return; // first load: everything is pre-existing

    const added = [...current].filter((id) => !known.has(id));
    if (added.length === 0) return;

    setFreshHouseUids(new Set(added));
    const timer = window.setTimeout(() => setFreshHouseUids(new Set()), FRESH_MS);
    return () => window.clearTimeout(timer);
  }, [kingdom, loading]);

  // Re-read the kingdom when the window regains focus: tasks are files on disk
  // that the agent creates while the user is elsewhere, so returning to this
  // page is exactly when the map is most likely to be stale.
  useEffect(() => {
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh]);

  // --- World bounds --------------------------------------------------------
  const bounds = useMemo(() => {
    if (kingdom.lands.length === 0) {
      return { minX: 0, minY: 0, width: 0, height: 0 };
    }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const land of kingdom.lands) {
      const pad = 1;
      const corners = [
        isoPoint(land.ox - pad, land.oy - pad),
        isoPoint(land.ox + land.cols + pad, land.oy - pad),
        isoPoint(land.ox + land.cols + pad, land.oy + land.rows + pad),
        isoPoint(land.ox - pad, land.oy + land.rows + pad),
      ];
      for (const c of corners) {
        minX = Math.min(minX, c.x);
        maxX = Math.max(maxX, c.x);
        minY = Math.min(minY, c.y);
        maxY = Math.max(maxY, c.y);
      }
    }
    // Headroom for banners above and tall roofs.
    minY -= 64;
    return { minX, minY, width: maxX - minX, height: maxY - minY };
  }, [kingdom]);

  const fitAll = useCallback(() => {
    fit(bounds.width, bounds.height, bounds.minX, bounds.minY);
  }, [fit, bounds]);

  // Frame the kingdom once it is first measurable, and whenever its extent
  // changes shape (a land added or removed), but not on every task poll.
  const framedRef = useRef('');
  useEffect(() => {
    if (loading || kingdom.lands.length === 0) return;
    const signature = `${kingdom.lands.length}:${Math.round(bounds.width)}x${Math.round(bounds.height)}`;
    if (framedRef.current === signature) return;
    framedRef.current = signature;
    fitAll();
  }, [loading, kingdom.lands.length, bounds.width, bounds.height, fitAll]);

  // A fit computed for one viewport size is wrong at another, and as the page
  // background the map is resized by the sidebar and terminal panes, not only
  // by the window. Re-frame on resize, but never over a view the user chose
  // themselves.
  const movedRef = useRef(moved);
  movedRef.current = moved;
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      if (!movedRef.current) fitAll();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [fitAll]);

  // --- Highlight resolution ------------------------------------------------
  const { highlightedLandId, highlightedHouseUids } = useMemo(() => {
    if (!highlight) {
      return { highlightedLandId: null as string | null, highlightedHouseUids: new Set<string>() };
    }
    if (highlight.kind === 'land') {
      return { highlightedLandId: highlight.projectId, highlightedHouseUids: new Set<string>() };
    }
    if (highlight.kind === 'house') {
      return {
        highlightedLandId: highlight.projectId,
        highlightedHouseUids: new Set([highlight.houseUid]),
      };
    }
    const ids = new Set<string>();
    let landId: string | null = highlight.projectId;
    for (const land of kingdom.lands) {
      for (const house of land.houses) {
        if (house.conversationSlug === highlight.conversationSlug) {
          ids.add(house.uid);
          landId = land.projectId;
        }
      }
    }
    return { highlightedLandId: landId, highlightedHouseUids: ids };
  }, [highlight, kingdom]);

  const anyHighlight = highlightedLandId !== null || highlightedHouseUids.size > 0;

  const handleBuild = useCallback((land: Land) => {
    onChooseLand(land.path);
  }, [onChooseLand]);

  const handleSelectHouse = useCallback((land: Land, house: House) => {
    if (onOpenTask) onOpenTask(land, house);
    else onChooseLand(land.path);
  }, [onOpenTask, onChooseLand]);

  if (error) {
    return (
      <div className="kingdom kingdom--message">
        <p className="kingdom__message-text">{error}</p>
        <button type="button" className="kingdom__btn" onClick={refresh}>Retry</button>
      </div>
    );
  }

  if (choosingFolder) {
    return (
      <div className="kingdom kingdom--message">
        <DevFolderChooser
          current={root}
          onChosen={handleFolderChosen}
          onCancel={() => setChoosingFolder(false)}
        />
      </div>
    );
  }

  // No dev folder chosen is a distinct state from an empty one: it needs a
  // chooser, not an explanation of why the map is bare.
  if (!loading && root === null) {
    return (
      <div className="kingdom kingdom--message">
        <DevFolderChooser current={null} onChosen={handleFolderChosen} />
      </div>
    );
  }

  if (!loading && !rootExists) {
    return (
      <div className="kingdom kingdom--message">
        <p className="kingdom__message-text">✗ Your dev folder is missing.</p>
        <p className="kingdom__message-hint">{root}</p>
        <button type="button" className="kingdom__btn" onClick={() => setChoosingFolder(true)}>
          Choose another folder
        </button>
      </div>
    );
  }

  if (!loading && kingdom.lands.length === 0) {
    return (
      <div className="kingdom kingdom--message">
        <p className="kingdom__message-text">No lands in {root} yet.</p>
        <p className="kingdom__message-hint">
          Clone or create a git repository directly inside this folder, then rescan.
        </p>
        <div className="kingdom-chooser__actions">
          <button type="button" className="kingdom__btn" onClick={handleRescan} disabled={rescanning}>
            {rescanning ? 'Surveying...' : 'Rescan'}
          </button>
          <button type="button" className="kingdom__btn" onClick={() => setChoosingFolder(true)}>
            Change folder
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="kingdom">
      <div className="kingdom__chrome">
        <div className="kingdom__seat">
          <span className="kingdom__seat-label">Kingdom</span>
          <button
            type="button"
            className="kingdom__seat-path kingdom__seat-path--button"
            title={`${kingdom.seat ?? ''} — change dev folder`}
            onClick={() => setChoosingFolder(true)}
          >
            {kingdom.seat ?? '—'}
          </button>
        </div>
        <div className="kingdom__tools">
          <span className="kingdom__stat">
            {kingdom.lands.length} {kingdom.lands.length === 1 ? 'land' : 'lands'}
          </span>
          {outside.length > 0 && (
            <span
              className="kingdom__stat kingdom__stat--outside"
              title={outside.map((p) => p.canonical_path).join('\n')}
            >
              {outside.length} outside
            </span>
          )}
          <button
            type="button"
            className="kingdom__btn"
            onClick={handleRescan}
            disabled={rescanning}
            title="Rescan the dev folder for new repositories"
          >
            {rescanning ? '...' : '⟳'}
          </button>
          <button type="button" className="kingdom__btn" onClick={() => zoomBy(1 / 1.25)} aria-label="Zoom out">−</button>
          <span className="kingdom__zoom">{Math.round(camera.scale * 100)}%</span>
          <button type="button" className="kingdom__btn" onClick={() => zoomBy(1.25)} aria-label="Zoom in">+</button>
          <button type="button" className="kingdom__btn kingdom__btn--wide" onClick={fitAll}>Fit</button>
        </div>
      </div>

      <div
        ref={viewportRef}
        className={`kingdom__viewport${panning ? ' kingdom__viewport--panning' : ''}`}
        role="application"
        aria-label="Kingdom map of lands and houses"
      >
        <div
          className="kingdom__world"
          style={{
            transform: `translate3d(${camera.x}px, ${camera.y}px, 0) scale(${camera.scale})`,
          }}
        >
          <svg
            className={`kingdom__svg${anyHighlight ? ' kingdom__svg--focusing' : ''}`}
            width={Math.max(bounds.width, 1)}
            height={Math.max(bounds.height, 1)}
            viewBox={`${bounds.minX} ${bounds.minY} ${Math.max(bounds.width, 1)} ${Math.max(bounds.height, 1)}`}
            style={{ marginLeft: bounds.minX, marginTop: bounds.minY }}
          >
            {kingdom.lands.map((land) => (
              <LandPlot
                key={land.projectId}
                land={land}
                dimmed={anyHighlight && highlightedLandId !== land.projectId}
                highlighted={highlightedLandId === land.projectId}
                unsurveyed={unsurveyed.has(land.projectId)}
                highlightedHouseUids={highlightedHouseUids}
                freshHouseUids={freshHouseUids}
                onSelectHouse={handleSelectHouse}
                onBuild={handleBuild}
              />
            ))}
          </svg>
        </div>

        {loading && <div className="kingdom__loading">Surveying the kingdom…</div>}
      </div>

      <div className="kingdom__legend">
        <span className="kingdom__legend-item kingdom__legend-item--lit">In progress</span>
        <span className="kingdom__legend-item kingdom__legend-item--halted">Blocked</span>
        <span className="kingdom__legend-item kingdom__legend-item--foundation">Planned</span>
        <span className="kingdom__legend-item kingdom__legend-item--settled">Done</span>
      </div>
    </div>
  );
}

// Re-exported so the tile size is available to consumers positioning overlays.
export { TILE_H, TILE_W };
