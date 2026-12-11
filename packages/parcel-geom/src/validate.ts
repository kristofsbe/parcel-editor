/**
 * Validity and canonical form. This is the only module that may mint the
 * ValidPolygon brand.
 *
 * Rules, checked in this order:
 *   non-integer-coordinate, out-of-extent, (open/closed both accepted,
 *   consecutive repeats removed), too-few-vertices (< 3 distinct),
 *   duplicate-vertex (a vertex repeated non-consecutively = self-touch),
 *   zero-area (all vertices collinear), self-intersection (any two
 *   non-adjacent edges touch or cross; adjacent edges overlap = spike).
 * Canonical form: counter-clockwise, starting at the lexicographically smallest
 * (x, then y) vertex, closed (first vertex repeated last), collinear vertices kept.
 */
import { ringArea2 } from './area.ts';
import { at, comparePoints, inExtent, isGridPoint, samePoint, type GridPoint } from './grid.ts';
import { dot, orient, segmentsIntersect } from './predicates.ts';

declare const validPolygonBrand: unique symbol;

/** A polygon that passed validate(): canonical closed ring of grid points. */
export type ValidPolygon = {
  readonly ring: readonly GridPoint[];
  readonly [validPolygonBrand]: true;
};

export const VALIDATE_REASONS = [
  'non-integer-coordinate',
  'out-of-extent',
  'too-few-vertices',
  'duplicate-vertex',
  'zero-area',
  'self-intersection',
] as const;

export type ValidateReason = (typeof VALIDATE_REASONS)[number];

export type ValidateResult =
  | { readonly ok: true; readonly polygon: ValidPolygon }
  | { readonly ok: false; readonly reason: ValidateReason; readonly detail: string };

function fail(reason: ValidateReason, detail: string): ValidateResult {
  return { ok: false, reason, detail };
}

function fmt(p: GridPoint): string {
  return `(${p[0]}, ${p[1]})`;
}

/** Validate a ring given as [x, y] pairs in grid millimetres, open or closed, any orientation. */
export function validate(input: readonly (readonly number[])[]): ValidateResult {
  if (!Array.isArray(input)) return fail('too-few-vertices', 'ring must be an array of points');
  const raw: GridPoint[] = [];
  for (let i = 0; i < input.length; i++) {
    const p: unknown = input[i];
    if (!Array.isArray(p) || !isGridPoint(p as readonly number[])) {
      return fail('non-integer-coordinate', `point ${i} must be two safe integers`);
    }
    raw.push([p[0] as number, p[1] as number]);
  }
  for (let i = 0; i < raw.length; i++) {
    const p = raw[i] as GridPoint;
    if (!inExtent(p))
      return fail('out-of-extent', `point ${i} ${fmt(p)} is outside the grid extent`);
  }

  const pts = openRing(raw);
  const distinct = [...pts].sort(comparePoints);
  let distinctCount = distinct.length > 0 ? 1 : 0;
  let repeated: GridPoint | undefined;
  for (let i = 1; i < distinct.length; i++) {
    if (samePoint(distinct[i - 1] as GridPoint, distinct[i] as GridPoint)) repeated ??= distinct[i];
    else distinctCount++;
  }
  if (distinctCount < 3)
    return fail('too-few-vertices', `${distinctCount} distinct vertices, at least 3 needed`);
  if (repeated !== undefined)
    return fail('duplicate-vertex', `vertex ${fmt(repeated)} occurs more than once`);

  if (allCollinear(pts)) return fail('zero-area', 'all vertices are collinear');

  const crossing = findSelfIntersection(pts);
  if (crossing !== undefined) return fail('self-intersection', crossing);

  return { ok: true, polygon: mint(canonicalise(pts)) };
}

/** Drop consecutive repeats (including the closing vertex). */
function openRing(raw: readonly GridPoint[]): GridPoint[] {
  const pts: GridPoint[] = [];
  for (const p of raw) {
    const last = pts[pts.length - 1];
    if (last === undefined || !samePoint(last, p)) pts.push(p);
  }
  while (pts.length > 1 && samePoint(pts[0] as GridPoint, pts[pts.length - 1] as GridPoint))
    pts.pop();
  return pts;
}

function allCollinear(pts: readonly GridPoint[]): boolean {
  const a = pts[0] as GridPoint;
  const b = pts.find((p) => !samePoint(p, a));
  if (b === undefined) return true;
  return pts.every((p) => orient(a, b, p) === 0);
}

function findSelfIntersection(pts: readonly GridPoint[]): string | undefined {
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = at(pts, i - 1);
    const b = at(pts, i);
    const c = at(pts, i + 1);
    // Adjacent edges a–b and b–c overlap when they fold back along one line.
    if (orient(a, b, c) === 0 && dot(b, a, c) > 0n) return `spike at vertex ${fmt(b)}`;
  }
  for (let i = 0; i < n; i++) {
    const a = at(pts, i);
    const b = at(pts, i + 1);
    const minX = Math.min(a[0], b[0]);
    const maxX = Math.max(a[0], b[0]);
    const minY = Math.min(a[1], b[1]);
    const maxY = Math.max(a[1], b[1]);
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // adjacent through the closing vertex
      const c = at(pts, j);
      const d = at(pts, j + 1);
      if (Math.max(c[0], d[0]) < minX || Math.min(c[0], d[0]) > maxX) continue;
      if (Math.max(c[1], d[1]) < minY || Math.min(c[1], d[1]) > maxY) continue;
      if (segmentsIntersect(a, b, c, d)) {
        return `edge ${fmt(a)}-${fmt(b)} touches edge ${fmt(c)}-${fmt(d)}`;
      }
    }
  }
  return undefined;
}

function canonicalise(pts: readonly GridPoint[]): GridPoint[] {
  const ccw = ringArea2(pts) < 0n ? [...pts].reverse() : [...pts];
  let start = 0;
  for (let i = 1; i < ccw.length; i++) {
    if (comparePoints(ccw[i] as GridPoint, ccw[start] as GridPoint) < 0) start = i;
  }
  const out: GridPoint[] = [];
  for (let i = 0; i <= ccw.length; i++) {
    const p = at(ccw, start + i);
    out.push(Object.freeze([p[0], p[1]] as const));
  }
  return out;
}

function mint(ring: GridPoint[]): ValidPolygon {
  return Object.freeze({ ring: Object.freeze(ring) }) as ValidPolygon;
}

/** The vertices of a valid polygon without the closing repeat. */
export function vertices(polygon: ValidPolygon): readonly GridPoint[] {
  return polygon.ring.slice(0, -1);
}
