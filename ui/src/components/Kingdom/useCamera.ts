import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

export interface Camera {
  scale: number;
  x: number;
  y: number;
}

/**
 * Zoom bounds.
 *
 * The floor is low because a land's city is far larger than the kingdom that
 * contains it: a repository of a few thousand files needs an order of magnitude
 * more zoom-out than a plot of lands does, and a floor set for the kingdom view
 * would leave "fit" unable to frame a city at all.
 */
export const MIN_SCALE = 0.04;
export const MAX_SCALE = 2.5;

export function clampScale(scale: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

/**
 * Zoom toward a focal point, keeping the world position under that point fixed.
 *
 * Zooming about the viewport centre instead would drift whatever the user is
 * looking at off-screen, which is the difference between a map that feels
 * direct and one that feels like it is fighting back.
 */
export function zoomAt(camera: Camera, factor: number, fx: number, fy: number): Camera {
  const scale = clampScale(camera.scale * factor);
  // Solve for the pan that leaves (fx, fy) over the same world point:
  //   (f - x) / s  ==  (f - x') / s'
  const ratio = scale / camera.scale;
  return {
    scale,
    x: fx - (fx - camera.x) * ratio,
    y: fy - (fy - camera.y) * ratio,
  };
}

interface UseCameraResult {
  camera: Camera;
  /** True while a drag-pan is in flight, for cursor affordance. */
  panning: boolean;
  /**
   * True once the user has zoomed or panned, and false again after `fit`.
   *
   * Auto-framing must not fight the user: a caller that re-fits on viewport
   * resize would otherwise throw away a pan the moment a neighbouring pane
   * moved. Gating on this makes "the user has chosen a view" a fact the camera
   * owns rather than one each caller has to track.
   */
  moved: boolean;
  zoomBy: (factor: number) => void;
  fit: (worldW: number, worldH: number, worldMinX: number, worldMinY: number) => void;
}

/**
 * Pointer-driven camera for the Kingdom map.
 *
 * Wheel zooms about the cursor; drag pans. The wheel listener is attached
 * natively rather than through React's `onWheel` because React attaches wheel
 * passively at the root, and a passive listener cannot call `preventDefault` —
 * without which the browser scrolls the page while the user is zooming the map.
 */
export function useCamera(viewportRef: RefObject<HTMLElement | null>): UseCameraResult {
  const [camera, setCamera] = useState<Camera>({ scale: 1, x: 0, y: 0 });
  const [panning, setPanning] = useState(false);
  const [moved, setMoved] = useState(false);
  const dragRef = useRef<{ id: number; startX: number; startY: number; camX: number; camY: number } | null>(null);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return undefined;

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      // deltaY is in lines for some devices and pixels for others; exponentiating
      // a per-notch constant keeps the zoom rate perceptually even across both,
      // and makes zoom-in and zoom-out exact inverses.
      const factor = Math.exp(-event.deltaY * 0.0015);
      setMoved(true);
      setCamera((prev) =>
        zoomAt(prev, factor, event.clientX - rect.left, event.clientY - rect.top),
      );
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [viewportRef]);

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.id !== event.pointerId) return;
      setMoved(true);
      setCamera((prev) => ({
        ...prev,
        x: drag.camX + (event.clientX - drag.startX),
        y: drag.camY + (event.clientY - drag.startY),
      }));
    };
    const onUp = (event: PointerEvent) => {
      if (dragRef.current?.id !== event.pointerId) return;
      dragRef.current = null;
      setPanning(false);
    };
    // Bound on window, not the viewport: a pan that leaves the element must keep
    // tracking, and must still end if the pointer is released outside it.
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, []);

  // The listener reads the camera through a ref rather than closing over it, so
  // it is attached once. Depending on the camera would detach and re-attach on
  // every frame of a pan, and a pointerdown arriving during that gap is lost.
  const cameraRef = useRef(camera);
  cameraRef.current = camera;

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return undefined;
    const onDown = (event: PointerEvent) => {
      // Primary button only, and never when the press begins on an interactive
      // element: dragging off a house button would otherwise swallow its click.
      if (event.button !== 0) return;
      if ((event.target as HTMLElement).closest('button, a')) return;
      dragRef.current = {
        id: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        camX: cameraRef.current.x,
        camY: cameraRef.current.y,
      };
      setPanning(true);
    };
    el.addEventListener('pointerdown', onDown);
    return () => el.removeEventListener('pointerdown', onDown);
  }, [viewportRef]);

  const zoomBy = useCallback((factor: number) => {
    const el = viewportRef.current;
    const cx = el ? el.clientWidth / 2 : 0;
    const cy = el ? el.clientHeight / 2 : 0;
    setMoved(true);
    setCamera((prev) => zoomAt(prev, factor, cx, cy));
  }, [viewportRef]);

  const fit = useCallback(
    (worldW: number, worldH: number, worldMinX: number, worldMinY: number) => {
      const el = viewportRef.current;
      if (!el || worldW <= 0 || worldH <= 0) return;
      const pad = 72;
      const scale = clampScale(
        Math.min(
          (el.clientWidth - pad * 2) / worldW,
          (el.clientHeight - pad * 2) / worldH,
        ),
      );
      setCamera({
        scale,
        x: el.clientWidth / 2 - (worldMinX + worldW / 2) * scale,
        y: el.clientHeight / 2 - (worldMinY + worldH / 2) * scale,
      });
      setMoved(false);
    },
    [viewportRef],
  );

  return { camera, panning, moved, zoomBy, fit };
}
