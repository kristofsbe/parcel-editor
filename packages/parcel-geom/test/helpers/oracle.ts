/**
 * An independent oracle for overlap, gaps and area. It shares no code with
 * src/: areas are a triangle-fan sum, and point location is a plain BigInt
 * crossing-number test on probe points with odd doubled coordinates (so a probe
 * is never a grid vertex). Probes: a lattice over the bounding box plus the four
 * diagonal neighbours (±0.5 mm) of every vertex, where snapping slivers would
 * show up.
 */
import { expect } from 'vite-plus/test';
import type { GridPoint, ValidPolygon } from '../../src/index.ts';

type Ring = readonly GridPoint[];

function open(p: ValidPolygon): Ring {
  return p.ring.slice(0, -1);
}

/** Doubled area as a triangle fan from the first vertex (signed, counter-clockwise positive). */
export function fanArea2(ring: Ring): bigint {
  const [ox, oy] = [BigInt((ring[0] as GridPoint)[0]), BigInt((ring[0] as GridPoint)[1])];
  let sum = 0n;
  for (let i = 1; i + 1 < ring.length; i++) {
    const a = ring[i] as GridPoint;
    const b = ring[i + 1] as GridPoint;
    sum += (BigInt(a[0]) - ox) * (BigInt(b[1]) - oy) - (BigInt(a[1]) - oy) * (BigInt(b[0]) - ox);
  }
  return sum;
}

type Where = 'in' | 'out' | 'edge';

/** Locate the probe (px / 2, py / 2) against the ring; px and py are odd. */
function locate2(px: bigint, py: bigint, ring: Ring): Where {
  let inside = false;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i] as GridPoint;
    const b = ring[(i + 1) % ring.length] as GridPoint;
    const ax = 2n * BigInt(a[0]);
    const ay = 2n * BigInt(a[1]);
    const bx = 2n * BigInt(b[0]);
    const by = 2n * BigInt(b[1]);
    const cross = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
    const inBox =
      px >= (ax < bx ? ax : bx) &&
      px <= (ax < bx ? bx : ax) &&
      py >= (ay < by ? ay : by) &&
      py <= (ay < by ? by : ay);
    if (cross === 0n && inBox) return 'edge';
    // Half-open rule on y: count an edge when the probe's y is in [min, max).
    if (ay > py !== by > py) {
      // x of the edge at the probe's y, compared without division.
      const lhs = (px - ax) * (by - ay);
      const rhs = (bx - ax) * (py - ay);
      if (by > ay ? lhs < rhs : lhs > rhs) inside = !inside;
    }
  }
  return inside ? 'in' : 'out';
}

function probes(rings: readonly Ring[], lattice: number): Array<[bigint, bigint]> {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const out: Array<[bigint, bigint]> = [];
  for (const ring of rings) {
    for (const [x, y] of ring) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      for (const [dx, dy] of [
        [1n, 1n],
        [1n, -1n],
        [-1n, 1n],
        [-1n, -1n],
      ] as const)
        out.push([2n * BigInt(x) + dx, 2n * BigInt(y) + dy]);
    }
  }
  for (let i = 0; i < lattice; i++) {
    for (let j = 0; j < lattice; j++) {
      const x = Math.floor(minX + ((maxX - minX) * (i + 0.37)) / lattice);
      const y = Math.floor(minY + ((maxY - minY) * (j + 0.61)) / lattice);
      out.push([2n * BigInt(x) + 1n, 2n * BigInt(y) + 1n]);
    }
  }
  return out;
}

/**
 * The pieces tile the parent: piece areas (triangle fans) add up to the
 * parent's, and every probe strictly inside the parent is strictly inside
 * exactly one piece, every probe outside is in none. `others` (neighbours)
 * must not contain a probe that is inside a piece or inside another neighbour.
 */
export function expectOracleTiling(
  parent: ValidPolygon,
  pieces: readonly ValidPolygon[],
  others: readonly ValidPolygon[] = [],
  lattice = 20,
): void {
  const parentRing = open(parent);
  const pieceRings = pieces.map(open);
  const otherRings = others.map(open);
  let sum = 0n;
  for (const r of pieceRings) {
    const a = fanArea2(r);
    expect(a > 0n).toBe(true);
    sum += a;
  }
  expect(sum).toBe(fanArea2(parentRing));
  for (const [px, py] of probes([parentRing, ...pieceRings, ...otherRings], lattice)) {
    const inParent = locate2(px, py, parentRing);
    const where = pieceRings.map((r) => locate2(px, py, r));
    const whereOther = otherRings.map((r) => locate2(px, py, r));
    if (inParent === 'edge' || where.includes('edge') || whereOther.includes('edge')) continue;
    const count = where.filter((w) => w === 'in').length;
    expect(count).toBe(inParent === 'in' ? 1 : 0);
    expect(count + whereOther.filter((w) => w === 'in').length).toBeLessThanOrEqual(1);
  }
}
