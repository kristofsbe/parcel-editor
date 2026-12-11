/**
 * snap(): pull a clicked point onto existing geometry. Nearest vertex within
 * tolerance first; else the nearest point on an edge (snapped to the grid);
 * else the point itself. Ties go to the lowest polygon index, then the lowest
 * vertex or edge index. Distances are compared exactly.
 */
import { at, isGridPoint, isPointList, type GridPoint } from './grid.ts';
import { dist2, snapToGrid, qPoint } from './predicates.ts';
import { vertices, type ValidPolygon } from './validate.ts';

function isPolygonShape(v: unknown): boolean {
  if (typeof v !== 'object' || v === null) return false;
  const ring: unknown = (v as { ring?: unknown }).ring;
  return isPointList(ring) && ring.length >= 4;
}

export type SnapResult =
  | {
      readonly kind: 'vertex';
      readonly point: GridPoint;
      readonly polygon: number;
      readonly vertex: number;
    }
  | {
      readonly kind: 'edge';
      readonly point: GridPoint;
      readonly polygon: number;
      readonly edge: number;
    }
  | { readonly kind: 'none'; readonly point: GridPoint };

/**
 * Tolerance is in whole millimetres (fractions are dropped); a negative or
 * non-finite one snaps nothing. A point that is not two safe integers, or a set
 * that is not an array, snaps nothing either (kind 'none', the point as given).
 */
export function snap(
  point: GridPoint,
  set: readonly ValidPolygon[],
  toleranceMm: number,
): SnapResult {
  const none: SnapResult = { kind: 'none', point };
  if (
    !isGridPoint(point) ||
    !Array.isArray(set) ||
    typeof toleranceMm !== 'number' ||
    !Number.isFinite(toleranceMm) ||
    toleranceMm < 0
  )
    return none;
  for (let i = 0; i < set.length; i++) if (!isPolygonShape(set[i])) return none;
  const tol = BigInt(Math.floor(toleranceMm));
  const tol2 = tol * tol;

  let best: SnapResult | undefined;
  let bestD2 = 0n;
  set.forEach((polygon, pi) => {
    vertices(polygon).forEach((v, vi) => {
      const d2 = dist2(point, v);
      if (d2 <= tol2 && (best === undefined || d2 < bestD2)) {
        best = { kind: 'vertex', point: v, polygon: pi, vertex: vi };
        bestD2 = d2;
      }
    });
  });
  if (best !== undefined) return best;

  // Edge distance squared is cross² / len²; keep it as a fraction.
  let bestNum = 0n;
  let bestDen = 1n;
  const px = BigInt(point[0]);
  const py = BigInt(point[1]);
  set.forEach((polygon, pi) => {
    const ring = vertices(polygon);
    for (let ei = 0; ei < ring.length; ei++) {
      const u = at(ring, ei);
      const v = at(ring, ei + 1);
      const ux = BigInt(u[0]);
      const uy = BigInt(u[1]);
      const ex = BigInt(v[0]) - ux;
      const ey = BigInt(v[1]) - uy;
      const len2 = ex * ex + ey * ey;
      const t = (px - ux) * ex + (py - uy) * ey;
      if (t <= 0n || t >= len2) continue; // nearest point is a vertex, already out of tolerance
      const c = ex * (py - uy) - ey * (px - ux);
      const num = c * c;
      if (num > tol2 * len2) continue;
      if (best === undefined || num * bestDen < bestNum * len2) {
        const foot = snapToGrid(qPoint(ux * len2 + ex * t, uy * len2 + ey * t, len2));
        best = { kind: 'edge', point: foot, polygon: pi, edge: ei };
        bestNum = num;
        bestDen = len2;
      }
    }
  });
  return best ?? none;
}
