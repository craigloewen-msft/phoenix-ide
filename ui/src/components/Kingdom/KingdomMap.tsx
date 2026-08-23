import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, type Conversation } from '../../api';
import { AgentPanel } from './AgentPanel';
import { CityView } from './CityView';
import { DevFolderChooser } from './DevFolderChooser';
import { LandPlot } from './LandPlot';
import {
  emitKingdomHighlight,
  subscribeKingdomHighlight,
  type KingdomHighlight,
} from './kingdomHighlight';
import { useCamera } from './useCamera';
import { useCity } from './useCity';
import { useCityAgents, type CityAgent } from './useCityAgents';
import { useKingdom } from './useKingdom';
import { cityBounds, detailLevelForScale, type ViewRect } from './cityModel';
import { isoPoint, TILE_H, TILE_W, type Land } from './kingdomModel';
import './Kingdom.css';
import './City.css';

interface KingdomMapProps {
  /** Called when the user commits to working somewhere; carries the land's path. */
  onChooseLand: (path: string) => void;
  /**
   * Called when the user picks a file or folder in a land's city, with the path
   * relative to that land. The composer turns it into a reference.
   */
  onPickPath?: (land: Land, relativePath: string) => void;
  /** Open a conversation by slug, from an agent's panel. */
  onOpenConversation?: (slug: string) => void;
}

export function KingdomMap({
  onChooseLand, onPickPath, onOpenConversation,
}: KingdomMapProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const { kingdom, loading, error, root, rootExists, outside, refresh } = useKingdom();
  const { camera, panning, moved, zoomBy, fit } = useCamera(viewportRef);
  const [highlight, setHighlight] = useState<KingdomHighlight>(null);
  const [choosingFolder, setChoosingFolder] = useState(false);
  const [rescanning, setRescanning] = useState(false);

  /** The land whose city is open, or null for the kingdom view. */
  const [focusedLandId, setFocusedLandId] = useState<string | null>(null);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);

  const focusedLand = useMemo(
    () => kingdom.lands.find((l) => l.projectId === focusedLandId) ?? null,
    [kingdom.lands, focusedLandId],
  );

  const { city, loading: cityLoading, error: cityError } = useCity(
    focusedLand?.path ?? null,
    focusedLand?.projectId ?? null,
  );

  // Conversations drive the agents on the map. Read once here and passed down,
  // rather than fetched per land, so the kingdom and city views agree about who
  // is working (REQ-KGD-006).
  const [conversations, setConversations] = useState<Conversation[]>([]);

  useEffect(() => {
    let cancelled = false;
    // Reads are triggered by both an interval and window focus, so they can
    // overlap; a sequence number keeps a slow earlier response from landing on
    // top of a faster later one.
    let latest = 0;

    const load = async () => {
      const ticket = ++latest;
      try {
        const rows = await api.listConversations();
        if (cancelled || ticket !== latest) return;
        setConversations(rows);
      } catch (error) {
        // The last-known agents stay on the map: a transient read failure is
        // not evidence that the agents stopped, and blanking them would report
        // one as the other.
        console.debug('kingdom: conversation read failed, keeping last known agents', error);
      }
    };

    void load();
    const timer = window.setInterval(() => void load(), 8000);
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  const agents = useCityAgents(focusedLandId, conversations);

  /** Active agents per land, for the kingdom-view plots. */
  const agentsPerLand = useMemo(() => {
    const counts = new Map<string, number>();
    for (const conv of conversations) {
      if (conv.archived || !conv.project_id) continue;
      const state = conv.state;
      if (!state || state.type === 'idle') continue;
      counts.set(conv.project_id, (counts.get(conv.project_id) ?? 0) + 1);
    }
    return counts;
  }, [conversations]);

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

  // Re-read the kingdom when the window regains focus: repositories change on
  // disk while the user is elsewhere, so returning to this page is exactly when
  // the land list is most likely to be stale.
  useEffect(() => {
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh]);

  // --- World bounds --------------------------------------------------------
  const bounds = useMemo(() => {
    if (focusedLand) return cityBounds(city);
    if (kingdom.lands.length === 0) return { minX: 0, minY: 0, width: 0, height: 0 };

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const land of kingdom.lands) {
      const pad = 1;
      for (const c of [
        isoPoint(land.ox - pad, land.oy - pad),
        isoPoint(land.ox + land.cols + pad, land.oy - pad),
        isoPoint(land.ox + land.cols + pad, land.oy + land.rows + pad),
        isoPoint(land.ox - pad, land.oy + land.rows + pad),
      ]) {
        minX = Math.min(minX, c.x);
        maxX = Math.max(maxX, c.x);
        minY = Math.min(minY, c.y);
        maxY = Math.max(maxY, c.y);
      }
    }
    // Headroom for banners above and the skyline stubs.
    minY -= 72;
    return { minX, minY, width: maxX - minX, height: maxY - minY };
  }, [focusedLand, city, kingdom]);

  const fitAll = useCallback(() => {
    fit(bounds.width, bounds.height, bounds.minX, bounds.minY);
  }, [fit, bounds]);

  // Frame the view once it is first measurable, and whenever its extent changes
  // shape — including when entering or leaving a land, which replaces the world
  // entirely. The origin is part of the signature, not just the size: a world
  // that moves without resizing still needs re-framing, and comparing size
  // alone would leave the camera pointed at where it used to be.
  const framedRef = useRef('');
  useEffect(() => {
    if (bounds.width <= 0 || bounds.height <= 0) return;
    const signature = [
      focusedLandId ?? 'kingdom',
      Math.round(bounds.minX),
      Math.round(bounds.minY),
      Math.round(bounds.width),
      Math.round(bounds.height),
    ].join(':');
    if (framedRef.current === signature) return;
    framedRef.current = signature;
    fitAll();
  }, [focusedLandId, bounds.minX, bounds.minY, bounds.width, bounds.height, fitAll]);

  // A fit computed for one viewport size is wrong at another, and as the page
  // background the map is resized by the sidebar and terminal panes, not only
  // by the window. Re-frame on resize, but never over a view the user chose.
  const movedRef = useRef(moved);
  movedRef.current = moved;
  const [viewportSize, setViewportSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      setViewportSize({ w: el.clientWidth, h: el.clientHeight });
      if (!movedRef.current) fitAll();
    });
    observer.observe(el);
    setViewportSize({ w: el.clientWidth, h: el.clientHeight });
    return () => observer.disconnect();
  }, [fitAll]);

  /**
   * The viewport in world coordinates, which is what the city culls against.
   * Derived from the camera rather than measured from the DOM so it stays a
   * pure function of state that is already tracked.
   */
  const view: ViewRect = useMemo(() => {
    const w = viewportSize.w || 1200;
    const h = viewportSize.h || 800;
    return {
      minX: -camera.x / camera.scale,
      minY: -camera.y / camera.scale,
      maxX: (-camera.x + w) / camera.scale,
      maxY: (-camera.y + h) / camera.scale,
    };
  }, [camera, viewportSize]);

  // --- Highlight resolution ------------------------------------------------
  const highlightedLandId = useMemo(() => {
    if (!highlight) return null;
    if (highlight.kind === 'land') return highlight.projectId;
    if (highlight.kind === 'house') return highlight.projectId;
    return highlight.projectId;
  }, [highlight]);

  const highlightedConversationSlug =
    highlight?.kind === 'conversation' ? highlight.conversationSlug : null;

  const handleEnterLand = useCallback((land: Land) => {
    setFocusedLandId(land.projectId);
    setSelectedAgentId(null);
    // Entering a land is also a statement about where to work, so the composer
    // follows: the map is a way into work, not a picture of it (REQ-KGD-005).
    onChooseLand(land.path);
  }, [onChooseLand]);

  const handleLeaveLand = useCallback(() => {
    setFocusedLandId(null);
    setSelectedAgentId(null);
  }, []);

  const handlePickPath = useCallback((relativePath: string) => {
    if (focusedLand && onPickPath) onPickPath(focusedLand, relativePath);
  }, [focusedLand, onPickPath]);

  const handleSelectAgent = useCallback((agent: CityAgent | null) => {
    setSelectedAgentId(agent?.conversationId ?? null);
  }, []);

  const selectedAgent = useMemo(
    () => agents.find((a) => a.conversationId === selectedAgentId) ?? null,
    [agents, selectedAgentId],
  );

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

  const detail = detailLevelForScale(camera.scale);
  const workingAgents = agents.filter((a) => a.working).length;

  return (
    <div className="kingdom">
      <div className="kingdom__chrome">
        <div className="kingdom__seat">
          {focusedLand ? (
            <>
              <button
                type="button"
                className="kingdom__back"
                onClick={handleLeaveLand}
                title="Back to the kingdom"
              >
                ‹ Kingdom
              </button>
              <span className="kingdom__seat-path">{focusedLand.label}</span>
            </>
          ) : (
            <>
              <span className="kingdom__seat-label">Kingdom</span>
              <button
                type="button"
                className="kingdom__seat-path kingdom__seat-path--button"
                title={`${kingdom.seat ?? ''} — change dev folder`}
                onClick={() => setChoosingFolder(true)}
              >
                {kingdom.seat ?? '—'}
              </button>
            </>
          )}
        </div>
        <div className="kingdom__tools">
          {focusedLand ? (
            <>
              <span className="kingdom__stat">
                {city.houses.length} {city.houses.length === 1 ? 'file' : 'files'}
              </span>
              {city.truncated && (
                <span
                  className="kingdom__stat kingdom__stat--outside"
                  title={`Only the first ${city.truncated.limit} files are shown.`}
                >
                  partial survey
                </span>
              )}
              {workingAgents > 0 && (
                <span className="kingdom__stat kingdom__stat--agents">
                  {workingAgents} at work
                </span>
              )}
            </>
          ) : (
            <>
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
            </>
          )}
          <button type="button" className="kingdom__btn" onClick={() => zoomBy(1 / 1.25)} aria-label="Zoom out">−</button>
          <span className="kingdom__zoom">{Math.round(camera.scale * 100)}%</span>
          <button type="button" className="kingdom__btn" onClick={() => zoomBy(1.25)} aria-label="Zoom in">+</button>
          <button type="button" className="kingdom__btn kingdom__btn--wide" onClick={fitAll}>Fit</button>
        </div>
      </div>

      {/* Lands are also listed as buttons, not only drawn as plots. The map is
          the background of a page whose composer floats over its middle, so a
          plot's centre — where a user aims — can be covered; a row in the chrome
          is reachable whatever the geometry, and with many lands it is the
          faster way in regardless. */}
      {!focusedLand && kingdom.lands.length > 0 && (
        <div className="kingdom__lands" role="list" aria-label="Lands">
          {kingdom.lands.map((land) => {
            const working = agentsPerLand.get(land.projectId) ?? 0;
            return (
              <button
                key={land.projectId}
                type="button"
                role="listitem"
                className={`kingdom__land-chip${working > 0 ? ' kingdom__land-chip--worked' : ''}`}
                title={land.path}
                onClick={() => handleEnterLand(land)}
                onMouseEnter={() =>
                  emitKingdomHighlight({ kind: 'land', projectId: land.projectId })
                }
                onMouseLeave={() => emitKingdomHighlight(null)}
              >
                {land.label}
                {working > 0 && (
                  <span className="kingdom__land-chip-count">{working}</span>
                )}
              </button>
            );
          })}
        </div>
      )}

      <div
        ref={viewportRef}
        className={`kingdom__viewport${panning ? ' kingdom__viewport--panning' : ''}`}
        role="application"
        aria-label={
          focusedLand
            ? `City of ${focusedLand.label}: files, folders, and the agents working on them`
            : 'Kingdom map of lands'
        }
      >
        <div
          className="kingdom__world"
          style={{
            transform: `translate3d(${camera.x}px, ${camera.y}px, 0) scale(${camera.scale})`,
          }}
        >
          <svg
            className="kingdom__svg"
            width={Math.max(bounds.width, 1)}
            height={Math.max(bounds.height, 1)}
            viewBox={`${bounds.minX} ${bounds.minY} ${Math.max(bounds.width, 1)} ${Math.max(bounds.height, 1)}`}
            style={{ marginLeft: bounds.minX, marginTop: bounds.minY }}
          >
            {focusedLand ? (
              <CityView
                city={city}
                agents={agents}
                scale={camera.scale}
                view={view}
                highlightedConversationSlug={highlightedConversationSlug}
                selectedAgentId={selectedAgentId}
                onSelectAgent={handleSelectAgent}
                onOpenHouse={(house) => handlePickPath(house.path)}
                onOpenDistrict={(district) => handlePickPath(district.path)}
              />
            ) : (
              kingdom.lands.map((land) => (
                <LandPlot
                  key={land.projectId}
                  land={land}
                  dimmed={highlightedLandId !== null && highlightedLandId !== land.projectId}
                  highlighted={highlightedLandId === land.projectId}
                  agentCount={agentsPerLand.get(land.projectId) ?? 0}
                  onEnter={handleEnterLand}
                />
              ))
            )}
          </svg>
        </div>

        {(loading || cityLoading) && (
          <div className="kingdom__loading">
            {cityLoading ? 'Surveying the city…' : 'Surveying the kingdom…'}
          </div>
        )}

        {cityError && focusedLand && (
          <div className="kingdom__loading">{cityError}</div>
        )}

        {city.unreadable && focusedLand && (
          <div className="kingdom__loading">
            This land could not be read: {city.unreadable}
          </div>
        )}

        {selectedAgent && (
          <AgentPanel
            agent={selectedAgent}
            onClose={() => setSelectedAgentId(null)}
            onOpenFile={handlePickPath}
            onOpenConversation={(slug) => onOpenConversation?.(slug)}
          />
        )}
      </div>

      {focusedLand && (
        <div className="kingdom__legend">
          <span className="city-legend-item city-legend-item--code">Code</span>
          <span className="city-legend-item city-legend-item--prose">Docs</span>
          <span className="city-legend-item city-legend-item--config">Config</span>
          <span className="city-legend-item city-legend-item--changed">Being changed</span>
          <span className="kingdom__legend-hint">
            {detail === 'districts' ? 'Zoom in for files' : 'Height = file size'}
          </span>
        </div>
      )}
    </div>
  );
}

// Re-exported so the tile size is available to consumers positioning overlays.
export { TILE_H, TILE_W };
