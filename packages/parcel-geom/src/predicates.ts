/**
 * Exact predicates. Grid coordinates reach ~8e8 mm, so cross products of
 * coordinate differences can exceed 2^53. Every predicate here is exact:
 * a double fast path when all differences are below 2^26 (products then stay
 * below 2^52), BigInt otherwise. Computed points are rationals with BigInt parts.
 */
import { at, type GridPoint } from './grid.ts';

export type Sign = -1 | 0 | 1;

const FAST = 2 ** 26;

function signOf(v: number | bigint): Sign {
  return v > 0 ? 1 : v < 0 ? -1 : 0;
}

/** Exact cross product (a - o) × (b - o) as a BigInt. */
export function cross(o: GridPoint, a: GridPoint, b: GridPoint): bigint {
  const ox = BigInt(o[0]);
  const oy = BigInt(o[1]);
  return (BigInt(a[0]) - ox) * (BigInt(b[1]) - oy) - (BigInt(a[1]) - oy) * (BigInt(b[0]) - ox);
}

/** Orientation of c relative to the directed line a → b: 1 left, -1 right, 0 collinear. */
export function orient(a: GridPoint, b: GridPoint, c: GridPoint): Sign {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const acx = c[0] - a[0];
  const acy = c[1] - a[1];
  if (
    Math.abs(abx) < FAST &&
    Math.abs(aby) < FAST &&
    Math.abs(acx) < FAST &&
    Math.abs(acy) < FAST
  ) {
    return signOf(abx * acy - aby * acx);
  }
  return signOf(cross(a, b, c));
}

/** Exact dot product (a - o) · (b - o). */
export function dot(o: GridPoint, a: GridPoint, b: GridPoint): bigint {
  const ox = BigInt(o[0]);
  const oy = BigInt(o[1]);
  return (BigInt(a[0]) - ox) * (BigInt(b[0]) - ox) + (BigInt(a[1]) - oy) * (BigInt(b[1]) - oy);
}

/** Squared distance as a BigInt. */
export function dist2(a: GridPoint, b: GridPoint): bigint {
  const dx = BigInt(b[0] - a[0]);
  const dy = BigInt(b[1] - a[1]);
  return dx * dx + dy * dy;
}

/** True when c lies on the closed segment a–b. */
export function onSegment(a: GridPoint, b: GridPoint, c: GridPoint): boolean {
  return (
    orient(a, b, c) === 0 &&
    Math.min(a[0], b[0]) <= c[0] &&
    c[0] <= Math.max(a[0], b[0]) &&
    Math.min(a[1], b[1]) <= c[1] &&
    c[1] <= Math.max(a[1], b[1])
  );
}

/** True when the closed segments a–b and c–d share at least one point. */
export function segmentsIntersect(a: GridPoint, b: GridPoint, c: GridPoint, d: GridPoint): boolean {
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  if (o1 * o2 < 0 && o3 * o4 < 0) return true;
  if (o1 === 0 && onSegment(a, b, c)) return true;
  if (o2 === 0 && onSegment(a, b, d)) return true;
  if (o3 === 0 && onSegment(c, d, a)) return true;
  if (o4 === 0 && onSegment(c, d, b)) return true;
  return false;
}

/** True when a–b and c–d cross at a single point interior to both segments. */
export function properlyCross(a: GridPoint, b: GridPoint, c: GridPoint, d: GridPoint): boolean {
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  return o1 * o2 < 0 && o3 * o4 < 0;
}

// ---------------------------------------------------------------------------
// Rational points

/** An exact rational point (x / d, y / d) with d > 0 and gcd(x, y, d) = 1. */
export interface QPoint {
  readonly x: bigint;
  readonly y: bigint;
  readonly d: bigint;
}

function abs(v: bigint): bigint {
  return v < 0n ? -v : v;
}

export function gcd(a: bigint, b: bigint): bigint {
  let x = abs(a);
  let y = abs(b);
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

/** Floor division for BigInt (BigInt `/` truncates toward zero). */
export function floorDiv(a: bigint, b: bigint): bigint {
  const q = a / b;
  return a % b !== 0n && a < 0n !== b < 0n ? q - 1n : q;
}

export function qPoint(x: bigint, y: bigint, d: bigint): QPoint {
  if (d < 0n) {
    x = -x;
    y = -y;
    d = -d;
  }
  const g = gcd(gcd(x, y), d);
  return g > 1n ? { x: x / g, y: y / g, d: d / g } : { x, y, d };
}

export function qFromGrid(p: GridPoint): QPoint {
  return { x: BigInt(p[0]), y: BigInt(p[1]), d: 1n };
}

export function qKey(p: QPoint): string {
  return p.d === 1n ? `${p.x},${p.y}` : `${p.x},${p.y}/${p.d}`;
}

export function qEquals(a: QPoint, b: QPoint): boolean {
  return a.x === b.x && a.y === b.y && a.d === b.d;
}

export function qIsGrid(p: QPoint): boolean {
  return p.d === 1n;
}

/**
 * Snap to the grid: per axis floor(v + 1/2), i.e. round half toward +infinity,
 * computed exactly. Matches JTS PrecisionModel(1.0).makePrecise (Java Math.round).
 */
export function snapToGrid(p: QPoint): GridPoint {
  const twoD = 2n * p.d;
  return [Number(floorDiv(2n * p.x + p.d, twoD)), Number(floorDiv(2n * p.y + p.d, twoD))];
}

export function qMid(a: QPoint, b: QPoint): QPoint {
  return qPoint(a.x * b.d + b.x * a.d, a.y * b.d + b.y * a.d, 2n * a.d * b.d);
}

/** Orientation of c relative to a → b for rational points. */
export function qOrient(a: QPoint, b: QPoint, c: QPoint): Sign {
  // Scale each difference by the product of the two denominators (always positive).
  const abx = b.x * a.d - a.x * b.d;
  const aby = b.y * a.d - a.y * b.d;
  const acx = c.x * a.d - a.x * c.d;
  const acy = c.y * a.d - a.y * c.d;
  return signOf(abx * acy - aby * acx);
}

/** Sign of (b - a) · (c - a) for rational points. */
export function qDotSign(a: QPoint, b: QPoint, c: QPoint): Sign {
  const abx = b.x * a.d - a.x * b.d;
  const aby = b.y * a.d - a.y * b.d;
  const acx = c.x * a.d - a.x * c.d;
  const acy = c.y * a.d - a.y * c.d;
  return signOf(abx * acx + aby * acy);
}

/**
 * Compare two rational points by their position along an integer direction
 * (dx, dy): sign of (a - b) · dir.
 */
export function qCompareAlong(a: QPoint, b: QPoint, dx: bigint, dy: bigint): Sign {
  const pa = (a.x * dx + a.y * dy) * b.d;
  const pb = (b.x * dx + b.y * dy) * a.d;
  return signOf(pa - pb);
}

/**
 * Intersection point of segment p–q with the infinite line through a–b,
 * assuming p and q lie on opposite sides (or one on the line).
 */
export function lineSegmentPoint(a: GridPoint, b: GridPoint, p: GridPoint, q: GridPoint): QPoint {
  const cp = cross(a, b, p);
  const cq = cross(a, b, q);
  // X = (p * (-cq) + q * cp) / (cp - cq)
  return qPoint(
    BigInt(p[0]) * -cq + BigInt(q[0]) * cp,
    BigInt(p[1]) * -cq + BigInt(q[1]) * cp,
    cp - cq,
  );
}

/** Intersection of two rational segments known to cross properly. */
export function qCrossingPoint(a: QPoint, b: QPoint, c: QPoint, d: QPoint): QPoint {
  // Work in a common denominator so all four points become integer vectors.
  const D = a.d * b.d * c.d * d.d;
  const s = (p: QPoint): [bigint, bigint] => [p.x * (D / p.d), p.y * (D / p.d)];
  const [ax, ay] = s(a);
  const [bx, by] = s(b);
  const [cx, cy] = s(c);
  const [dx, dy] = s(d);
  const cr = (ox: bigint, oy: bigint, px: bigint, py: bigint, qx: bigint, qy: bigint): bigint =>
    (px - ox) * (qy - oy) - (py - oy) * (qx - ox);
  const cc = cr(ax, ay, bx, by, cx, cy);
  const cd = cr(ax, ay, bx, by, dx, dy);
  // X = (c * (-cd) + d * cc) / (cc - cd), still scaled by D.
  return qPoint(cx * -cd + dx * cc, cy * -cd + dy * cc, (cc - cd) * D);
}

// ---------------------------------------------------------------------------
// Point location

export type Location = 'inside' | 'boundary' | 'outside';

/** Locate a rational point relative to a simple ring (open, no closing vertex). Exact. */
export function locate(p: QPoint, ring: readonly GridPoint[]): Location {
  let winding = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = at(ring, i);
    const b = at(ring, i + 1);
    const ay = BigInt(a[1]) * p.d;
    const by = BigInt(b[1]) * p.d;
    const ax = BigInt(a[0]) * p.d;
    const bx = BigInt(b[0]) * p.d;
    const c = (bx - ax) * (p.y - ay) - (by - ay) * (p.x - ax);
    if (c === 0n) {
      const minX = ax < bx ? ax : bx;
      const maxX = ax < bx ? bx : ax;
      const minY = ay < by ? ay : by;
      const maxY = ay < by ? by : ay;
      if (p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY) return 'boundary';
    }
    if (ay <= p.y) {
      if (by > p.y && c > 0n) winding++;
    } else if (by <= p.y && c < 0n) {
      winding--;
    }
  }
  return winding !== 0 ? 'inside' : 'outside';
}

export function locatePoint(p: GridPoint, ring: readonly GridPoint[]): Location {
  return locate(qFromGrid(p), ring);
}
