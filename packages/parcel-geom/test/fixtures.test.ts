/** Example tests: every fixture case's hand-written `expected` against the implementation. */
import { describe, expect, it } from 'vite-plus/test';
import {
  area2,
  areaMm2,
  cut,
  cutInSet,
  divideByArea,
  fromGrid,
  overlaps,
  splitPlan,
  splitPlanInSet,
  toGrid,
  validate,
  type GridLine,
  type GridPoint,
  type ValidPolygon,
} from '../src/index.ts';
import {
  load,
  sortArea2,
  type CutCase,
  type DivideCase,
  type NeighbourCase,
  type Pt,
  type RoundtripCase,
  type SplitPlanCase,
  type ValidateCase,
} from './helpers/fixtures.ts';

function valid(ring: readonly Pt[]): ValidPolygon {
  const r = validate(ring);
  if (!r.ok) throw new Error(`fixture input invalid: ${r.reason} ${r.detail}`);
  return r.polygon;
}

function gcd(a: bigint, b: bigint): bigint {
  let [x, y] = [a < 0n ? -a : a, b < 0n ? -b : b];
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
}

/** grid.json divideTolerance.direction, written out again for the test. */
function sweepDirection(ring: readonly Pt[], angleDeg: number | undefined): [bigint, bigint] {
  if (angleDeg === undefined) {
    let best = 0;
    let bestLen = -1n;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i] as Pt;
      const q = ring[(i + 1) % ring.length] as Pt;
      const l = BigInt(q[0] - p[0]) ** 2n + BigInt(q[1] - p[1]) ** 2n;
      if (l > bestLen) [best, bestLen] = [i, l];
    }
    const p = ring[best] as Pt;
    const q = ring[(best + 1) % ring.length] as Pt;
    const [ex, ey] = [BigInt(q[0] - p[0]), BigInt(q[1] - p[1])];
    const g = gcd(ex, ey);
    return [-ey / g, ex / g];
  }
  const a = ((angleDeg % 360) + 360) % 360;
  const exact: Record<number, [bigint, bigint]> = {
    0: [1n, 0n],
    90: [0n, 1n],
    180: [-1n, 0n],
    270: [0n, -1n],
  };
  if (exact[a] !== undefined) return exact[a];
  const x = BigInt(Math.round(Math.cos((a * Math.PI) / 180) * 1e6));
  const y = BigInt(Math.round(Math.sin((a * Math.PI) / 180) * 1e6));
  const g = gcd(x, y);
  return [x / g, y / g];
}

const sortPoints = (pts: readonly GridPoint[]): GridPoint[] =>
  [...pts].sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));

describe('validate.json', () => {
  for (const c of load<ValidateCase>('validate.json').cases) {
    it(c.id, () => {
      const r = validate(c.input.ring);
      if (!c.expected.ok) {
        expect(r.ok ? 'ok' : r.reason).toBe(c.expected.reason);
        return;
      }
      if (!r.ok) throw new Error(`expected ok, got ${r.reason}: ${r.detail}`);
      expect(area2(r.polygon).toString()).toBe(c.expected.area2Mm2);
      expect(areaMm2(r.polygon)).toBe(c.expected.areaMm2);
      expect(r.polygon.ring.length - 1).toBe(c.expected.vertexCount);
      if (c.expected.ring !== undefined) expect(r.polygon.ring).toEqual(c.expected.ring);
    });
  }
});

describe('cut.json', () => {
  for (const c of load<CutCase>('cut.json').cases) {
    it(c.id, () => {
      const options = c.input.minAreaMm2 === undefined ? {} : { minAreaMm2: c.input.minAreaMm2 };
      const r = cut(valid(c.input.ring), c.input.line as GridLine, options);
      if (!c.expected.ok) {
        expect(r.ok ? 'ok' : r.reason).toBe(c.expected.reason);
        return;
      }
      if (!r.ok) throw new Error(`expected ok, got ${r.reason}: ${r.detail}`);
      expect(r.pieces.length).toBe(c.expected.pieceCount);
      if (c.expected.pieceAreas2Mm2)
        expect(sortArea2(r.pieces.map(area2))).toEqual(c.expected.pieceAreas2Mm2);
      if (c.expected.parentArea2Mm2)
        expect(area2(r.parent).toString()).toBe(c.expected.parentArea2Mm2);
      if (c.expected.inserted)
        expect(sortPoints(r.inserted.map((v) => v.point))).toEqual(c.expected.inserted);
    });
  }
});

describe('split-plan.json', () => {
  for (const c of load<SplitPlanCase>('split-plan.json').cases) {
    it(c.id, () => {
      const options = c.input.minAreaMm2 === undefined ? {} : { minAreaMm2: c.input.minAreaMm2 };
      const r = splitPlan(valid(c.input.ring), c.input.lines as GridLine[], options);
      if (!c.expected.ok) {
        expect(r.ok ? 'ok' : r.reason).toBe(c.expected.reason);
        if (!r.ok && c.expected.lineIndex !== undefined) {
          expect('lineIndex' in r ? r.lineIndex : undefined).toBe(c.expected.lineIndex);
        }
        if (!r.ok && c.expected.lineReason !== undefined) {
          expect('lineReason' in r ? r.lineReason : undefined).toBe(c.expected.lineReason);
        }
        return;
      }
      if (!r.ok) throw new Error(`expected ok, got ${r.reason}: ${r.detail}`);
      expect(r.pieces.length).toBe(c.expected.pieceCount);
      if (c.expected.pieceAreas2Mm2)
        expect(sortArea2(r.pieces.map(area2))).toEqual(c.expected.pieceAreas2Mm2);
      if (c.expected.parentArea2Mm2)
        expect(area2(r.parent).toString()).toBe(c.expected.parentArea2Mm2);
      if (c.expected.inserted)
        expect(sortPoints(r.inserted.map((v) => v.point))).toEqual(c.expected.inserted);
      expect(overlaps(r.pieces)).toEqual([]);
    });
  }
});

describe('divide.json', () => {
  for (const c of load<DivideCase>('divide.json').cases) {
    it(c.id, () => {
      const options = {
        ...(c.input.angleDeg === undefined ? {} : { angleDeg: c.input.angleDeg }),
        ...(c.input.minAreaMm2 === undefined ? {} : { minAreaMm2: c.input.minAreaMm2 }),
      };
      const r = divideByArea(valid(c.input.ring), c.input.target, options);
      if (!c.expected.ok) {
        expect(r.ok ? 'ok' : r.reason).toBe(c.expected.reason);
        return;
      }
      if (!r.ok) throw new Error(`expected ok, got ${r.reason}: ${r.detail}`);
      expect(r.pieces.length).toBe(c.expected.pieceCount);
      expect(r.toleranceMm2).toBe(c.expected.toleranceMm2);
      // Each target is met by the piece in the same sweep position, within tolerance.
      c.expected.targetsMm2.forEach((t, i) => {
        const piece = r.pieces[i];
        if (piece === undefined) throw new Error(`no piece ${i}`);
        expect(Math.abs(areaMm2(piece) - t)).toBeLessThanOrEqual(
          c.expected.ok ? c.expected.toleranceMm2 : 0,
        );
      });
      // Normative sweep side: the first piece holds every parcel vertex with the
      // smallest offset dx * y - dy * x.
      const ring = valid(c.input.ring).ring.slice(0, -1) as Pt[];
      const [dx, dy] = sweepDirection(ring, c.input.angleDeg);
      const off = (p: Pt): bigint => dx * BigInt(p[1]) - dy * BigInt(p[0]);
      const low = ring.reduce((m, p) => (off(p) < m ? off(p) : m), off(ring[0] as Pt));
      for (const v of ring.filter((p) => off(p) === low))
        expect(r.pieces[0]?.ring).toContainEqual(v);
      // Reference output only (grid.json divideTolerance.referenceOnly): parcel-geom's closest offset.
      if (c.expected.pieceAreas2Mm2)
        expect(sortArea2(r.pieces.map(area2))).toEqual(c.expected.pieceAreas2Mm2);
      expect(overlaps(r.pieces)).toEqual([]);
    });
  }
});

describe('neighbour-cut.json', () => {
  for (const c of load<NeighbourCase>('neighbour-cut.json').cases) {
    it(c.id, () => {
      const set = c.input.parcels.map((p) => ({ id: p.id, polygon: valid(p.ring) }));
      const options = c.input.minAreaMm2 === undefined ? {} : { minAreaMm2: c.input.minAreaMm2 };
      const lines = c.input.lines as GridLine[];
      const r =
        lines.length === 1
          ? cutInSet(set, c.input.targetId, lines[0] as GridLine, options)
          : splitPlanInSet(set, c.input.targetId, lines, options);
      if (!c.expected.ok) {
        expect(r.ok ? 'ok' : r.reason).toBe(c.expected.reason);
        return;
      }
      if (!r.ok) throw new Error(`expected ok, got ${r.reason}: ${r.detail}`);
      expect(r.pieces.length).toBe(c.expected.pieceCount);
      if (c.expected.pieceAreas2Mm2)
        expect(sortArea2(r.pieces.map(area2))).toEqual(c.expected.pieceAreas2Mm2);
      if (c.expected.inserted)
        expect(sortPoints(r.inserted.map((v) => v.point))).toEqual(c.expected.inserted);
      for (const n of c.expected.neighbours) {
        const got = r.neighbours.find((p) => p.id === n.id);
        if (got === undefined) throw new Error(`neighbour ${n.id} missing`);
        expect(got.polygon.ring.length - 1).toBe(n.vertexCount);
        expect(area2(got.polygon).toString()).toBe(n.area2Mm2);
        for (const v of n.contains ?? []) expect(got.polygon.ring).toContainEqual(v);
      }
      expect(overlaps([...r.pieces, ...r.neighbours.map((p) => p.polygon)])).toEqual([]);
    });
  }
});

describe('roundtrip.json', () => {
  for (const c of load<RoundtripCase>('roundtrip.json').cases) {
    it(c.id, () => {
      // Exact for parcel-geom (its own output is normative); other engines use
      // grid.json wgs84.crossEngine.
      expect(fromGrid(c.input.grid)).toEqual(c.expected.lonLat);
      expect(toGrid(c.expected.lonLat)).toEqual(c.input.grid);
    });
  }
});
