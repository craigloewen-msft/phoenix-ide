/**
 * City model — the pure mapping from a land's files to a drawable city.
 *
 * The metaphor, and what each piece is in real data (ADR-037):
 *
 *   Land      one project (a git repo root). Holds a city.
 *   District  one folder. Districts nest, because folders do.
 *   House     one file. Its height is its size, so the skyline reads as
 *             where the weight of the codebase sits.
 *
 * Like `kingdomModel`, this module is deliberately free of React and DOM: the
 * layout is the part worth testing, and keeping it pure means it can be
 * asserted directly rather than through a rendered tree.
 */

import type { CityEntry } from '../../generated/CityEntry';
import type { LandCityResponse } from '../../generated/LandCityResponse';
import { isoPoint } from './kingdomModel';

/**
 * What a house is made of, for colour. Derived from the viewer classification
 * the backend already computes, rather than a second extension table that
 * would drift from it.
 */
export type HouseCategory = 'code' | 'prose' | 'config' | 'plain' | 'image' | 'opaque';

export function categoryForViewer(viewer: CityEntry['viewer']): HouseCategory {
  if (viewer.kind === 'image') return 'image';
  if (viewer.kind === 'opaque') return 'opaque';
  switch (viewer.category) {
    case 'markdown':
      return 'prose';
    case 'code':
      return 'code';
    case 'config':
      return 'config';
    default:
      return 'plain';
  }
}

/** Tower height bounds, in unscaled px. */
export const MIN_HOUSE_H = 10;
export const MAX_HOUSE_H = 120;

/**
 * Size at which a tower reaches full height; beyond it, height clamps.
 *
 * Without a ceiling a single generated lockfile decides the scale of every
 * other building, and the skyline stops carrying information.
 */
const HEIGHT_REFERENCE_BYTES = 262_144;

/**
 * File size -> tower height, log-scaled.
 *
 * Linear scaling makes a repository look like one spike surrounded by a
 * carpet: source files span several orders of magnitude, so the mode of the
 * distribution would render flat.
 */
export function houseHeight(size: number): number {
  const clamped = Math.max(0, Math.min(size, HEIGHT_REFERENCE_BYTES));
  const t = Math.log1p(clamped) / Math.log1p(HEIGHT_REFERENCE_BYTES);
  return MIN_HOUSE_H + (MAX_HOUSE_H - MIN_HOUSE_H) * t;
}

export interface CityHouse {
  /**
   * Identity unique across the kingdom (REQ-KGD-003), built from the land id
   * and the file's path. A path alone is not enough: two lands routinely hold
   * files at the same relative path, and addressing by path would light one
   * house in every land at once.
   */
  uid: string;
  /** Path relative to the land root. */
  path: string;
  /** Final path segment — the label. */
  name: string;
  /** Containing district's path; `''` for a file at the land root. */
  districtPath: string;
  size: number;
  height: number;
  category: HouseCategory;
  /** Position in tile units within the city. */
  gx: number;
  gy: number;
}

export interface District {
  /** Path relative to the land root; `''` is the land root itself. */
  path: string;
  name: string;
  /** 0 for the root district. */
  depth: number;
  /** Origin in tile units within the city. */
  ox: number;
  oy: number;
  cols: number;
  rows: number;
  /** Houses anywhere in this district's subtree, for the zoomed-out label. */
  houseCount: number;
}

export interface City {
  /**
   * Flattened, ordered parents-before-children so painter's-algorithm depth is
   * correct: a nested district must be drawn over the ground it sits on.
   */
  districts: District[];
  /** Ordered back-to-front, for the same reason. */
  houses: CityHouse[];
  /** City extent in tile units. */
  cols: number;
  rows: number;
  /**
   * Set when the survey hit its cap. Carried through the model so the view can
   * report the city as incomplete: a truncated city and a small one are
   * different facts, and only one is actionable.
   */
  truncated: { limit: number } | null;
  /** Set when the land could not be read at all. */
  unreadable: string | null;
}

export const EMPTY_CITY: City = {
  districts: [],
  houses: [],
  cols: 0,
  rows: 0,
  truncated: null,
  unreadable: null,
};

/** Breathing room inside a district, in tiles, so nesting is visible. */
const DISTRICT_PAD = 1;

interface Node {
  name: string;
  path: string;
  files: CityEntry[];
  children: Map<string, Node>;
}

function emptyNode(name: string, path: string): Node {
  return { name, path, files: [], children: new Map() };
}

/** Fold flat paths into a district tree. */
function foldDistricts(entries: readonly CityEntry[]): Node {
  const root = emptyNode('', '');
  for (const entry of entries) {
    const segments = entry.path.split('/');
    const fileName = segments.pop();
    if (fileName === undefined || fileName === '') continue;

    let node = root;
    let prefix = '';
    for (const segment of segments) {
      if (segment === '') continue;
      prefix = prefix === '' ? segment : `${prefix}/${segment}`;
      let next = node.children.get(segment);
      if (next === undefined) {
        next = emptyNode(segment, prefix);
        node.children.set(segment, next);
      }
      node = next;
    }
    node.files.push(entry);
  }
  return root;
}

interface Box {
  w: number;
  h: number;
}

/**
 * Shelf-pack boxes into a compact area, returning each box's offset.
 *
 * Boxes are placed tallest-first into rows, wrapping at a target width. No
 * gutter is added: every district already carries [`DISTRICT_PAD`] on each
 * side, so neighbours are separated by two tiles of their own padding, and a
 * third would compound at every level of a deep tree.
 *
 * The target width is chosen by trying candidate widths and keeping the best
 * result. A single area-derived guess packs a district of mixed-size children
 * badly — one wide child forces a wide shelf and the rest of the row is wasted
 * — and that waste compounds up the tree.
 *
 * `cols + rows` is the score because it is what the isometric bounding box
 * scales with: the drawn diamond spans `(cols + rows)` half-tiles however the
 * area is distributed, so minimising the sum minimises the picture.
 *
 * Offsets are returned in input order, so the caller can zip them back onto
 * whatever the boxes measured.
 */
function shelfPack(boxes: readonly Box[]): {
  offsets: { x: number; y: number }[];
  cols: number;
  rows: number;
} {
  if (boxes.length === 0) return { offsets: [], cols: 0, rows: 0 };

  const area = boxes.reduce((sum, b) => sum + b.w * b.h, 0);
  const widest = boxes.reduce((max, b) => Math.max(max, b.w), 0);

  // Tie-broken by input index, which is name-sorted, so the packing is a pure
  // function of the input and a re-survey never reshuffles the city.
  const order = boxes
    .map((box, index) => ({ box, index }))
    .sort((a, b) => b.box.h - a.box.h || a.index - b.index);

  const candidates = new Set<number>([
    Math.max(widest, Math.ceil(Math.sqrt(area))),
  ]);
  let running = 0;
  for (const { box } of order) {
    running += box.w;
    if (running >= widest) candidates.add(running);
  }

  let best: { offsets: { x: number; y: number }[]; cols: number; rows: number } | null =
    null;

  for (const target of candidates) {
    const offsets = boxes.map(() => ({ x: 0, y: 0 }));
    let cursorX = 0;
    let cursorY = 0;
    let rowHeight = 0;
    let usedCols = 0;

    for (const { box, index } of order) {
      if (cursorX > 0 && cursorX + box.w > target) {
        cursorX = 0;
        cursorY += rowHeight;
        rowHeight = 0;
      }
      offsets[index] = { x: cursorX, y: cursorY };
      cursorX += box.w;
      usedCols = Math.max(usedCols, cursorX);
      rowHeight = Math.max(rowHeight, box.h);
    }

    const result = { offsets, cols: usedCols, rows: cursorY + rowHeight };
    if (best === null || result.cols + result.rows < best.cols + best.rows) {
      best = result;
    }
  }

  return best!;
}

/**
 * A measured district: its size, and where its parts sit relative to its own
 * origin.
 *
 * Measuring is separate from placing because a district cannot know its
 * absolute position until its siblings have been packed, while its children's
 * positions are only ever relative to it.
 */
interface Measured {
  node: Node;
  depth: number;
  cols: number;
  rows: number;
  houseCount: number;
  children: { measured: Measured; rx: number; ry: number }[];
  files: CityEntry[];
  fileCols: number;
  filesAt: { x: number; y: number };
}

function measure(node: Node, depth: number): Measured {
  const childNodes = [...node.children.values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const childMeasured = childNodes.map((child) => measure(child, depth + 1));

  const files = [...node.files].sort((a, b) => a.path.localeCompare(b.path));
  const fileCols = files.length === 0 ? 0 : Math.ceil(Math.sqrt(files.length));
  const fileRows = fileCols === 0 ? 0 : Math.ceil(files.length / fileCols);

  // A district's own files pack as one block alongside its sub-districts, so a
  // folder's own contents stay visually together rather than scattered around
  // its children.
  const boxes: Box[] = childMeasured.map((m) => ({ w: m.cols, h: m.rows }));
  const filesBoxIndex = files.length > 0 ? boxes.length : -1;
  if (filesBoxIndex >= 0) boxes.push({ w: fileCols, h: fileRows });

  const packed = shelfPack(boxes);

  return {
    node,
    depth,
    cols: packed.cols + DISTRICT_PAD * 2,
    rows: packed.rows + DISTRICT_PAD * 2,
    houseCount:
      files.length + childMeasured.reduce((sum, m) => sum + m.houseCount, 0),
    children: childMeasured.map((measured, i) => ({
      measured,
      rx: packed.offsets[i]!.x,
      ry: packed.offsets[i]!.y,
    })),
    files,
    fileCols,
    filesAt: filesBoxIndex >= 0 ? packed.offsets[filesBoxIndex]! : { x: 0, y: 0 },
  };
}

function place(
  m: Measured,
  ox: number,
  oy: number,
  landId: string,
  districts: District[],
  houses: CityHouse[],
): void {
  districts.push({
    path: m.node.path,
    name: m.node.name,
    depth: m.depth,
    ox,
    oy,
    cols: m.cols,
    rows: m.rows,
    houseCount: m.houseCount,
  });

  const innerX = ox + DISTRICT_PAD;
  const innerY = oy + DISTRICT_PAD;

  for (const child of m.children) {
    place(child.measured, innerX + child.rx, innerY + child.ry, landId, districts, houses);
  }

  m.files.forEach((file, i) => {
    houses.push({
      uid: `${landId}:${file.path}`,
      path: file.path,
      name: file.path.slice(file.path.lastIndexOf('/') + 1),
      districtPath: m.node.path,
      size: file.size,
      height: houseHeight(file.size),
      category: categoryForViewer(file.viewer),
      gx: innerX + m.filesAt.x + (i % m.fileCols),
      gy: innerY + m.filesAt.y + Math.floor(i / m.fileCols),
    });
  });
}

/**
 * Lay out one land's city.
 *
 * `landId` scopes house identities to the land, per REQ-KGD-003.
 */
export function buildCity(response: LandCityResponse, landId: string): City {
  if (response.kind === 'unreadable') {
    return { ...EMPTY_CITY, unreadable: response.reason };
  }

  const truncated = response.kind === 'partial' ? { limit: response.limit } : null;
  if (response.entries.length === 0) {
    return { ...EMPTY_CITY, truncated };
  }

  const root = measure(foldDistricts(response.entries), 0);
  const districts: District[] = [];
  const houses: CityHouse[] = [];
  place(root, 0, 0, landId, districts, houses);

  // Painter's algorithm: in this projection screen depth increases with
  // gx + gy, so drawing in that order makes nearer buildings overlap further
  // ones. Districts sort shallowest-first so a nested district is drawn on top
  // of the ground it stands on.
  districts.sort((a, b) => a.depth - b.depth || a.oy + a.ox - (b.oy + b.ox));
  houses.sort((a, b) => a.gy + a.gx - (b.gy + b.gx) || a.gx - b.gx);

  return { districts, houses, cols: root.cols, rows: root.rows, truncated, unreadable: null };
}

/**
 * What the city draws at a given camera scale.
 *
 * A city has one node per file, which at a whole-land zoom is both unreadable
 * and too much geometry to render. Below the threshold only districts are
 * drawn, so the cost of a large land is bounded by its folder count rather
 * than its file count.
 */
export type DetailLevel = 'districts' | 'houses';

/**
 * Threshold chosen so a house is at least a few pixels across before it is
 * drawn at all: below it, individual towers are visual noise.
 */
const HOUSE_DETAIL_SCALE = 0.55;

export function detailLevelForScale(scale: number): DetailLevel {
  return scale >= HOUSE_DETAIL_SCALE ? 'houses' : 'districts';
}

/** A viewport in world (unscaled iso px) coordinates. */
export interface ViewRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * Houses whose towers intersect `view`.
 *
 * Culling lives here rather than in the component because it decides how much
 * geometry exists, which is the property worth asserting directly.
 */
export function cullHouses(
  houses: readonly CityHouse[],
  view: ViewRect,
): CityHouse[] {
  return houses.filter((house) => {
    const p = isoPoint(house.gx, house.gy);
    // A tower is drawn upward from its ground point, so its occupied box
    // extends above that point by its height.
    return (
      p.x >= view.minX - MAX_HOUSE_H &&
      p.x <= view.maxX + MAX_HOUSE_H &&
      p.y >= view.minY - house.height &&
      p.y <= view.maxY + MAX_HOUSE_H
    );
  });
}

/**
 * Path lookups into a city, built once and reused.
 *
 * An index is a pure function of the city, but rebuilding one per agent turns
 * placing agents into O(agents × city). Hoisting it into a value the caller
 * memoises on the city keeps that linear.
 */
export interface CityIndex {
  houseByPath: ReadonlyMap<string, CityHouse>;
  districtByPath: ReadonlyMap<string, District>;
}

export function indexCity(city: City): CityIndex {
  return {
    houseByPath: new Map(city.houses.map((h) => [h.path, h])),
    districtByPath: new Map(city.districts.map((d) => [d.path, d])),
  };
}

/**
 * Where an agent hovers: over the centre of the files it is changing.
 *
 * A changed path need not correspond to a standing house — an agent that
 * creates a file, or works on a branch where it does not yet exist in the
 * land's tree, is changing something the city has no tower for. Such a path
 * resolves to its deepest existing ancestor district instead, so the agent is
 * placed over the part of the codebase it is touching rather than vanishing.
 * Dropping it would under-report exactly the work the map exists to show.
 *
 * Returns `null` only when nothing resolves at all: an agent with no changed
 * paths, or an empty city.
 */
export function agentAnchor(
  index: CityIndex,
  changedPaths: readonly string[],
): { x: number; y: number } | null {
  if (changedPaths.length === 0) return null;

  let sumX = 0;
  let sumY = 0;
  let hits = 0;

  const add = (x: number, y: number) => {
    sumX += x;
    sumY += y;
    hits += 1;
  };

  for (const path of changedPaths) {
    const house = index.houseByPath.get(path);
    if (house) {
      const p = isoPoint(house.gx, house.gy);
      add(p.x, p.y);
      continue;
    }

    // Walk up to the deepest district that exists. The root district ('') is
    // always present in a non-empty city, so this terminates.
    const segments = path.split('/');
    segments.pop();
    for (;;) {
      const district = index.districtByPath.get(segments.join('/'));
      if (district) {
        const c = isoPoint(
          district.ox + district.cols / 2,
          district.oy + district.rows / 2,
        );
        add(c.x, c.y);
        break;
      }
      if (segments.length === 0) break;
      segments.pop();
    }
  }

  if (hits === 0) return null;
  return { x: sumX / hits, y: sumY / hits };
}

/**
 * How far above the city an agent hovers, in unscaled px.
 *
 * Lives with the layout rather than the sprite because the frame has to reserve
 * room for it: an agent drawn outside the computed bounds is clipped at fit.
 */
export const AGENT_HOVER_H = 190;

/** World bounds of a city, including headroom for towers and hovering agents. */
export function cityBounds(city: City): {
  minX: number;
  minY: number;
  width: number;
  height: number;
} {
  if (city.cols === 0 || city.rows === 0) {
    return { minX: 0, minY: 0, width: 0, height: 0 };
  }
  const corners = [
    isoPoint(0, 0),
    isoPoint(city.cols, 0),
    isoPoint(city.cols, city.rows),
    isoPoint(0, city.rows),
  ];
  const xs = corners.map((c) => c.x);
  const ys = corners.map((c) => c.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys) - MAX_HOUSE_H - AGENT_HOVER_H - 40;
  return {
    minX,
    minY,
    width: Math.max(...xs) - minX,
    height: Math.max(...ys) - minY,
  };
}
