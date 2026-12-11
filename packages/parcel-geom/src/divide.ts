/**
 * divideByArea(): parallel straight cuts, slid by bisection until each piece
 * has its target area within tolerance. Every candidate goes through cut().
 *
 * Lines run along an integer direction d = (dx, dy). The offset of a point P is
 * s(P) = dx * Py - dy * Px; the cut line with offset k is { P : s(P) = k }. For a
 * primitive d every integer k is reachable through grid points, so offsets move
 * in steps of 1 / |d| mm and the area on the low side is monotone in k (up to
 * the snapping of boundary points). The split-off piece and the first of the
 * equal parts lie on the low-offset side.
 *
 * Normative (grid.json divideTolerance.normative): the direction rule, the
 * sweep side, the piece count, validity, area conservation and each piece
 * within the tolerance of its target. Which of several cuts within the
 * tolerance is returned (this code picks the closest offset found by the
 * bisection) is reference output only.
 *
 * Check phases: divide-invalid-target, then divide-invalid-angle (both before
 * any cut), then the search (divide-angle-not-possible, cut-snap-invalid or
 * divide-tolerance-not-met, whichever the bisection meets first), then the
 * final cut or split plan (cut-snap-invalid before piece-below-minimum-area).
 */
import { area2 } from './area.ts';
import type { InsertedVertex } from './arrangement.ts';
import { cut, type CutResult } from './cut.ts';
import { at, GRID, minAreaOption, samePoint, type GridLine, type GridPoint } from './grid.ts';
import { dist2, floorDiv, gcd } from './predicates.ts';
import { splitPlan } from './splitPlan.ts';
import { vertices, type ValidPolygon } from './validate.ts';

export type DivideTarget =
  | { readonly mode: 'split-off'; readonly targetMm2: number }
  | { readonly mode: 'equal-parts'; readonly parts: number };

export interface DivideOptions {
  /** Direction of the cut lines in degrees, counter-clockwise from grid east. Default: perpendicular to the longest edge. */
  readonly angleDeg?: number;
  /** Minimum area of each piece in mm². Default GRID.minAreaMm2Default. */
  readonly minAreaMm2?: number;
}

/** In check order for the two input checks; the rest depends on the search (see above). */
export const DIVIDE_REASONS = [
  'divide-invalid-target',
  'divide-invalid-angle',
  'divide-angle-not-possible',
  'divide-tolerance-not-met',
  'cut-snap-invalid',
  'piece-below-minimum-area',
] as const;

export type DivideReason = (typeof DIVIDE_REASONS)[number];

export type DivideResult =
  | {
      readonly ok: true;
      /** Pieces in sweep order: the split-off piece (or first part) first. */
      readonly pieces: readonly ValidPolygon[];
      readonly lines: readonly GridLine[];
      readonly inserted: readonly InsertedVertex[];
      readonly parent: ValidPolygon;
      /** Target area of each piece in mm² (the last split-off remainder has none). */
      readonly targetsMm2: readonly number[];
      readonly toleranceMm2: number;
    }
  | { readonly ok: false; readonly reason: DivideReason; readonly detail: string };

const MAX_PARTS = 1000;

function fail(reason: DivideReason, detail: string): DivideResult {
  return { ok: false, reason, detail };
}

function absBig(v: bigint): bigint {
  return v < 0n ? -v : v;
}

/** Tolerance in mm²: max(floor, perimeter in mm × factor in mm), rounded up. */
export function divideToleranceMm2(polygon: ValidPolygon): number {
  const ring = vertices(polygon);
  let perimeter = 0;
  for (let i = 0; i < ring.length; i++)
    perimeter += Math.sqrt(Number(dist2(at(ring, i), at(ring, i + 1))));
  return Math.max(
    GRID.divideToleranceFloorMm2,
    Math.ceil(perimeter * GRID.divideTolerancePerimeterFactorMm),
  );
}

/** Primitive integer direction for an angle, exact for multiples of 90 degrees. */
export function directionForAngle(angleDeg: number): readonly [bigint, bigint] | undefined {
  if (!Number.isFinite(angleDeg)) return undefined;
  const a = ((angleDeg % 360) + 360) % 360;
  if (a === 0) return [1n, 0n];
  if (a === 90) return [0n, 1n];
  if (a === 180) return [-1n, 0n];
  if (a === 270) return [0n, -1n];
  const rad = (a * Math.PI) / 180;
  const x = BigInt(Math.round(Math.cos(rad) * 1_000_000));
  const y = BigInt(Math.round(Math.sin(rad) * 1_000_000));
  const g = gcd(x, y);
  return g === 0n ? undefined : [x / g, y / g];
}

/** Direction perpendicular to the longest edge (first in canonical order on a tie), pointing inward. */
export function defaultDirection(polygon: ValidPolygon): readonly [bigint, bigint] {
  const ring = vertices(polygon);
  let best = 0;
  let bestLen = -1n;
  for (let i = 0; i < ring.length; i++) {
    const l = dist2(at(ring, i), at(ring, i + 1));
    if (l > bestLen) {
      bestLen = l;
      best = i;
    }
  }
  const p = at(ring, best);
  const q = at(ring, best + 1);
  const ex = BigInt(q[0] - p[0]);
  const ey = BigInt(q[1] - p[1]);
  const g = gcd(ex, ey);
  return [-ey / g, ex / g];
}

/** Extended Euclid: [g, s, t] with a*s + b*t = g >= 0. */
function egcd(a: bigint, b: bigint): [bigint, bigint, bigint] {
  let [r0, r1] = [a, b];
  let [s0, s1] = [1n, 0n];
  let [t0, t1] = [0n, 1n];
  while (r1 !== 0n) {
    const q = r0 / r1;
    [r0, r1] = [r1, r0 - q * r1];
    [s0, s1] = [s1, s0 - q * s1];
    [t0, t1] = [t1, t0 - q * t1];
  }
  return r0 < 0n ? [-r0, -s0, -t0] : [r0, s0, t0];
}

interface Sweep {
  readonly polygon: ValidPolygon;
  readonly dx: bigint;
  readonly dy: bigint;
  readonly kMin: bigint;
  readonly kMax: bigint;
  readonly lowVertex: GridPoint;
  readonly centre: readonly [bigint, bigint];
  readonly reach: bigint;
}

function offset(dx: bigint, dy: bigint, p: GridPoint): bigint {
  return dx * BigInt(p[1]) - dy * BigInt(p[0]);
}

function makeSweep(polygon: ValidPolygon, dx: bigint, dy: bigint): Sweep {
  const ring = vertices(polygon);
  let kMin = offset(dx, dy, ring[0] as GridPoint);
  let kMax = kMin;
  let lowVertex = ring[0] as GridPoint;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of ring) {
    const k = offset(dx, dy, p);
    if (k < kMin) {
      kMin = k;
      lowVertex = p;
    }
    if (k > kMax) kMax = k;
    minX = Math.min(minX, p[0]);
    minY = Math.min(minY, p[1]);
    maxX = Math.max(maxX, p[0]);
    maxY = Math.max(maxY, p[1]);
  }
  const centre: [bigint, bigint] = [
    BigInt(Math.floor((minX + maxX) / 2)),
    BigInt(Math.floor((minY + maxY) / 2)),
  ];
  const len = Math.sqrt(Number(dx * dx + dy * dy));
  const reach = BigInt(Math.ceil((Math.hypot(maxX - minX, maxY - minY) + 2) / len) + 1);
  return { polygon, dx, dy, kMin, kMax, lowVertex, centre, reach };
}

/** The cut line with offset k: two grid points on it, well outside the parcel. */
export function lineAtOffset(sw: Sweep, k: bigint): GridLine {
  const { dx, dy } = sw;
  const [, s, t] = egcd(dx, dy); // dx*s + dy*t = 1 for a primitive direction
  let qx = -t * k;
  let qy = s * k;
  const n2 = dx * dx + dy * dy;
  const along = (sw.centre[0] - qx) * dx + (sw.centre[1] - qy) * dy;
  const m = floorDiv(2n * along + n2, 2n * n2);
  qx += m * dx;
  qy += m * dy;
  // Keep both endpoints inside the extent (a parcel near the extent edge would
  // otherwise get an out-of-extent line); an endpoint may then lie on the boundary.
  let lo = -sw.reach;
  let hi = sw.reach;
  const clip = (q: bigint, d: bigint, min: number, max: number): void => {
    if (d === 0n) return;
    // q + t * d lies in [min, max] for t in [ceil(a / |d|), floor(b / |d|)].
    const a = d > 0n ? BigInt(min) - q : q - BigInt(max);
    const b = d > 0n ? BigInt(max) - q : q - BigInt(min);
    const nd = d > 0n ? d : -d;
    const tMin = -floorDiv(-a, nd);
    const tMax = floorDiv(b, nd);
    if (tMin > lo) lo = tMin;
    if (tMax < hi) hi = tMax;
  };
  clip(qx, dx, GRID.extent.minX, GRID.extent.maxX);
  clip(qy, dy, GRID.extent.minY, GRID.extent.maxY);
  if (lo >= hi) {
    lo = -sw.reach;
    hi = sw.reach;
  }
  return [
    [Number(qx + lo * dx), Number(qy + lo * dy)],
    [Number(qx + hi * dx), Number(qy + hi * dy)],
  ];
}

type Probe =
  | { readonly ok: true; readonly k: bigint; readonly low2: bigint; readonly line: GridLine }
  | { readonly ok: false; readonly reason: DivideReason; readonly detail: string };

/** Cut at offset k (or the nearest workable offset strictly between lo and hi). */
function probe(sw: Sweep, k: bigint, lo: bigint, hi: bigint): Probe {
  let last: CutResult | undefined;
  for (const step of [0n, 1n, -1n, 2n, -2n, 3n, -3n]) {
    const kk = k + step;
    if (kk <= lo || kk >= hi) continue;
    const line = lineAtOffset(sw, kk);
    const r = cut(sw.polygon, line, { minAreaMm2: 0 });
    if (r.ok) {
      const low = r.pieces.find((p) => p.ring.some((v) => samePoint(v, sw.lowVertex)));
      if (low === undefined)
        return { ok: false, reason: 'cut-snap-invalid', detail: 'internal: low piece not found' };
      return { ok: true, k: kk, low2: area2(low), line };
    }
    if (r.reason === 'cut-more-than-two-pieces') {
      return {
        ok: false,
        reason: 'divide-angle-not-possible',
        detail: 'a cut at this angle crosses the parcel more than once',
      };
    }
    last = r;
  }
  const why = last !== undefined && !last.ok ? `${last.reason}: ${last.detail}` : 'no offset left';
  return {
    ok: false,
    reason: 'cut-snap-invalid',
    detail: `no workable cut near offset ${k} (${why})`,
  };
}

/** Bisection for the offset whose low-side doubled area is closest to target2. */
function solve(sw: Sweep, target2: bigint): Probe {
  let lo = sw.kMin;
  let hi = sw.kMax;
  let loProbe: Probe | undefined;
  let hiProbe: Probe | undefined;
  while (hi - lo > 1n) {
    const mid = floorDiv(lo + hi, 2n);
    const p = probe(sw, mid, lo, hi);
    if (!p.ok) return p;
    if (p.low2 < target2) {
      lo = p.k;
      loProbe = p;
    } else {
      hi = p.k;
      hiProbe = p;
    }
  }
  if (loProbe === undefined && hiProbe === undefined) {
    return {
      ok: false,
      reason: 'divide-tolerance-not-met',
      detail: 'parcel too narrow in this direction',
    };
  }
  if (loProbe === undefined || !loProbe.ok) return hiProbe as Probe;
  if (hiProbe === undefined || !hiProbe.ok) return loProbe;
  return absBig(hiProbe.low2 - target2) < absBig(loProbe.low2 - target2) ? hiProbe : loProbe;
}

/** Phase 1: the target, read defensively (it is user input). */
function checkTarget(
  target: unknown,
  total2: bigint,
):
  | { readonly ok: true; readonly target: DivideTarget }
  | { readonly ok: false; readonly detail: string } {
  if (typeof target !== 'object' || target === null)
    return { ok: false, detail: 'target must be an object with a mode' };
  const t = target as { mode?: unknown; targetMm2?: unknown; parts?: unknown };
  if (t.mode === 'split-off') {
    const v = t.targetMm2;
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || 2 * v >= Number(total2))
      return { ok: false, detail: 'target must be positive and smaller than the parcel' };
    return { ok: true, target: { mode: 'split-off', targetMm2: v } };
  }
  if (t.mode === 'equal-parts') {
    const n = t.parts;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 2 || n > MAX_PARTS)
      return { ok: false, detail: `parts must be an integer from 2 to ${MAX_PARTS}` };
    return { ok: true, target: { mode: 'equal-parts', parts: n } };
  }
  return { ok: false, detail: `unknown mode ${String(t.mode)}` };
}

export function divideByArea(
  polygon: ValidPolygon,
  target: DivideTarget,
  options: DivideOptions = {},
): DivideResult {
  const total2 = area2(polygon);
  const checked = checkTarget(target, total2);
  if (!checked.ok) return fail('divide-invalid-target', checked.detail);
  const opts: { angleDeg?: unknown } =
    typeof options === 'object' && options !== null ? options : {};
  const angleDeg = opts.angleDeg;
  const dir =
    angleDeg === undefined
      ? defaultDirection(polygon)
      : typeof angleDeg === 'number'
        ? directionForAngle(angleDeg)
        : undefined;
  if (dir === undefined) return fail('divide-invalid-angle', 'angle must be a finite number');
  const sw = makeSweep(polygon, dir[0], dir[1]);
  const toleranceMm2 = divideToleranceMm2(polygon);
  const tol2 = 2n * BigInt(toleranceMm2);
  const minAreaMm2 = minAreaOption(options);
  const minArea = minAreaMm2 === undefined ? {} : { minAreaMm2 };

  const goal = checked.target;
  switch (goal.mode) {
    case 'split-off': {
      const t = goal.targetMm2;
      const target2 = BigInt(Math.round(2 * t));
      const p = solve(sw, target2);
      if (!p.ok) return p;
      if (absBig(p.low2 - target2) > tol2) {
        return fail(
          'divide-tolerance-not-met',
          `closest piece is ${absBig(p.low2 - target2)} doubled mm² off`,
        );
      }
      const r = cut(polygon, p.line, minArea);
      if (!r.ok)
        return r.reason === 'piece-below-minimum-area'
          ? fail(r.reason, r.detail)
          : fail('cut-snap-invalid', r.detail);
      const pieces = sweepOrder(sw, r.pieces);
      return {
        ok: true,
        pieces,
        lines: [p.line],
        inserted: r.inserted,
        parent: r.parent,
        targetsMm2: [t],
        toleranceMm2,
      };
    }
    case 'equal-parts': {
      const n = goal.parts;
      const parts = BigInt(n);
      const lines: GridLine[] = [];
      let previous = sw.kMin;
      for (let i = 1n; i < parts; i++) {
        const cumulative2 = floorDiv(2n * i * total2 + parts, 2n * parts);
        const p = solve(sw, cumulative2);
        if (!p.ok) return p;
        if (p.k <= previous)
          return fail('divide-tolerance-not-met', 'parts too small for the cut resolution');
        previous = p.k;
        lines.push(p.line);
      }
      const r = splitPlan(polygon, lines, minArea);
      if (!r.ok) {
        const reason = r.reason === 'plan-line-invalid' ? r.lineReason : r.reason;
        if (reason === 'cut-more-than-two-pieces')
          return fail('divide-angle-not-possible', r.detail);
        if (reason === 'piece-below-minimum-area') return fail(reason, r.detail);
        return fail('cut-snap-invalid', r.detail);
      }
      const pieces = sweepOrder(sw, r.pieces);
      for (const piece of pieces) {
        if (absBig(parts * area2(piece) - total2) > parts * tol2) {
          return fail('divide-tolerance-not-met', 'a part misses its target area');
        }
      }
      const each = Number(total2) / 2 / n;
      return {
        ok: true,
        pieces,
        lines,
        inserted: r.inserted,
        parent: r.parent,
        targetsMm2: pieces.map(() => each),
        toleranceMm2,
      };
    }
    default: {
      const never: never = goal;
      return fail('divide-invalid-target', `unknown target ${String(never)}`);
    }
  }
}

/**
 * Order pieces along the sweep by the offset of their centroid. The offset is
 * linear, so the centroid offset is the area-weighted mean offset of the piece,
 * which lies inside the strip between its two cut lines.
 */
function sweepOrder(sw: Sweep, pieces: readonly ValidPolygon[]): ValidPolygon[] {
  const keyed = pieces.map((p) => {
    const ring = vertices(p);
    let num = 0n;
    for (let i = 0; i < ring.length; i++) {
      const a = at(ring, i);
      const b = at(ring, i + 1);
      const c = BigInt(a[0]) * BigInt(b[1]) - BigInt(b[0]) * BigInt(a[1]);
      num += (offset(sw.dx, sw.dy, a) + offset(sw.dx, sw.dy, b)) * c;
    }
    return { p, num, den: 3n * area2(p) };
  });
  keyed.sort((a, b) => {
    const d = a.num * b.den - b.num * a.den;
    return d < 0n ? -1 : d > 0n ? 1 : 0;
  });
  return keyed.map((k) => k.p);
}
