/**
 * The canonical grid: EPSG:3812 (Belgian Lambert 2008), integer millimetres.
 * These constants mirror fixtures/grid.json; a test keeps them in sync.
 */

/** A point on the grid: [x (easting), y (northing)] in integer millimetres. */
export type GridPoint = readonly [x: number, y: number];

/** A straight cut line given by two grid endpoints. */
export type GridLine = readonly [GridPoint, GridPoint];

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
  /** Decimal places of WGS84 degrees produced by fromGrid(). */
  wgs84Decimals: 9,
  /** Divide-by-area tolerance: max(floor, perimeter in mm × factor in mm). */
  divideToleranceFloorMm2: 500_000,
  divideTolerancePerimeterFactorMm: 1,
} as const;

export function isGridCoordinate(v: number): boolean {
  return Number.isSafeInteger(v);
}

export function isGridPoint(p: readonly number[]): boolean {
  return (
    p.length === 2 && isGridCoordinate(p[0] ?? Number.NaN) && isGridCoordinate(p[1] ?? Number.NaN)
  );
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
