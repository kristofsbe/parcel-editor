/**
 * The canonical grid: EPSG:3812 (Belgian Lambert 2008), integer millimetres.
 * These constants mirror fixtures/grid.json; a test keeps them in sync.
 */

/** A point on the grid: [x (easting), y (northing)] in integer millimetres. */
export type GridPoint = readonly [x: number, y: number];

/** A straight segment given by two grid end points (an edge, or a straight cut line). */
export type GridLine = readonly [GridPoint, GridPoint];

/**
 * A cut line: a polyline of 2 to GRID.cutLineMaxPoints grid points. The ends
 * may lie outside the parcel; bend points may lie inside. A GridLine is a cut
 * line of two points.
 */
export type CutLine = readonly GridPoint[];

export interface Extent {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export const GRID = {
  crs: 'EPSG:3812',
  unit: 'mm',
  /** Inclusive bounds every coordinate must lie in. Covers Belgium with a margin. */
  extent: { minX: 500_000_000, minY: 500_000_000, maxX: 810_000_000, maxY: 760_000_000 },
  /** Default minimum piece area for cuts, split plans and divide: 1 m². */
  minAreaMm2Default: 1_000_000,
  /** Most points a cut line may have (as given, before repeated points are dropped). */
  cutLineMaxPoints: 64,
  /** Decimal places of WGS84 degrees produced by fromGrid(). */
  wgs84Decimals: 9,
  /** Divide-by-area tolerance: max(floor, perimeter in mm × factor in mm). */
  divideToleranceFloorMm2: 500_000,
  divideTolerancePerimeterFactorMm: 1,
} as const;

export function isGridCoordinate(v: number): boolean {
  return Number.isSafeInteger(v);
}

/** True when p is an array of exactly two safe integers. Accepts any value; never throws. */
export function isGridPoint(p: unknown): p is GridPoint {
  return (
    Array.isArray(p) &&
    p.length === 2 &&
    typeof p[0] === 'number' &&
    typeof p[1] === 'number' &&
    isGridCoordinate(p[0]) &&
    isGridCoordinate(p[1])
  );
}

/** True when l is an array of grid points (any length). Accepts any value; never throws. */
export function isPointList(l: unknown): l is readonly GridPoint[] {
  if (!Array.isArray(l)) return false;
  // A plain loop, not every(): every() skips the holes of a sparse array.
  for (let i = 0; i < l.length; i++) if (!isGridPoint(l[i])) return false;
  return true;
}

/**
 * The minimum-area option of an options argument, or undefined when the
 * argument is not an object (callers then use the default).
 */
export function minAreaOption(options: unknown): number | undefined {
  if (typeof options !== 'object' || options === null) return undefined;
  const v: unknown = (options as { minAreaMm2?: unknown }).minAreaMm2;
  return typeof v === 'number' ? v : undefined;
}

export function inExtent(p: GridPoint, extent: Extent = GRID.extent): boolean {
  return p[0] >= extent.minX && p[0] <= extent.maxX && p[1] >= extent.minY && p[1] <= extent.maxY;
}

export function samePoint(a: GridPoint, b: GridPoint): boolean {
  return a[0] === b[0] && a[1] === b[1];
}

/** Lexicographic order: x first, then y. */
export function comparePoints(a: GridPoint, b: GridPoint): number {
  return a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1];
}

/** Lexicographic order of two rings, vertex by vertex, shorter first on a tie. */
export function compareRings(a: readonly GridPoint[], b: readonly GridPoint[]): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const c = comparePoints(a[i] as GridPoint, b[i] as GridPoint);
    if (c !== 0) return c;
  }
  return a.length - b.length;
}

/** Indexing helper for arrays whose bounds the caller has already checked. */
export function at<T>(xs: readonly T[], i: number): T {
  const n = xs.length;
  return xs[((i % n) + n) % n] as T;
}
