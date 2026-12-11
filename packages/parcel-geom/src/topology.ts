/**
 * Cuts inside a set of parcels (the topology rule).
 *
 * Each point where a cut meets the target's boundary is computed once, snapped
 * once, and inserted into every parcel whose boundary passes through it, in the
 * same command. That holds for every chord end point: a snapped point inside a
 * target edge, and an existing target vertex that lies strictly inside a
 * neighbour's edge. Where a neighbour shares only part of the edge, the end
 * points of the shared part are first inserted into both edges (they are grid
 * points on the edge, so nothing moves), so the snapped point lands on an
 * identical edge in both parcels. The whole resulting set is then validated:
 * every polygon valid and no two interiors intersect.
 *
 * Check phases (grid.json checkOrder.set, then checkOrder.cut or
 * checkOrder.splitPlan):
 *   1. Set: duplicate-parcel-id, unknown-parcel, set-overlap.
 *   2. Lines, each as a cut of the target alone. cutInSet: the chord reasons
 *      and cut-snap-invalid of that cut. splitPlanInSet: plan-empty, then
 *      plan-line-invalid (every cut check, minimum area included), then
 *      plan-duplicate-line.
 *   3. cut-snap-invalid: pieces, parent and neighbours after snapping are
 *      valid and no two interiors intersect.
 *   4. piece-below-minimum-area, last, so a geometry that cannot be built is
 *      never reported as a small piece.
 */
import { ringArea2 } from './area.ts';
import { arrange, chordOf, minArea2Of, type InsertedVertex } from './arrangement.ts';
import type { CutReason } from './cut.ts';
import {
  at,
  GRID,
  isGridPoint,
  minAreaOption,
  samePoint,
  type GridLine,
  type GridPoint,
} from './grid.ts';
import { overlaps, ringsOverlap } from './overlaps.ts';
import {
  dot,
  qFromGrid,
  onSegment,
  qCompareAlong,
  qEquals,
  qOrient,
  type QPoint,
} from './predicates.ts';
import { planChords, type PlanFailure, type SplitPlanOptions } from './splitPlan.ts';
import { validate, vertices, type ValidPolygon } from './validate.ts';

export interface SetParcel {
  readonly id: string;
  readonly polygon: ValidPolygon;
}

export const SET_REASONS = ['unknown-parcel', 'duplicate-parcel-id', 'set-overlap'] as const;
export type SetReason = (typeof SET_REASONS)[number];

type SetFailure = { readonly ok: false; readonly reason: SetReason; readonly detail: string };

export interface SetSuccess {
  readonly ok: true;
  /** Pieces of the target, canonical, sorted by ring. */
  readonly pieces: readonly ValidPolygon[];
  readonly inserted: readonly InsertedVertex[];
  /** The target with every inserted boundary vertex; the pieces tile it exactly. */
  readonly parent: ValidPolygon;
  /** Every other parcel of the set, in input order, with inserted vertices where needed. */
  readonly neighbours: readonly SetParcel[];
  /** Ids of neighbours whose ring changed. */
  readonly changed: readonly string[];
}

export type SplitPlanInSetResult = SetSuccess | PlanFailure | SetFailure;

export type CutInSetResult =
  | (Omit<SetSuccess, 'pieces'> & { readonly pieces: readonly [ValidPolygon, ValidPolygon] })
  | { readonly ok: false; readonly reason: CutReason | SetReason; readonly detail: string };

type Extra = Map<number, Array<{ q: QPoint; grid: GridPoint }>>;

/** Insert extra points (all on the edge) into each edge, ordered along it. */
function insertIntoEdges(
  ring: readonly GridPoint[],
  extra: ReadonlyMap<number, ReadonlyArray<{ readonly q: QPoint; readonly grid: GridPoint }>>,
): Array<{ readonly q: QPoint; readonly grid: GridPoint }> {
  const out: Array<{ q: QPoint; grid: GridPoint }> = [];
  for (let i = 0; i < ring.length; i++) {
    const p = at(ring, i);
    const q = at(ring, i + 1);
    out.push({ q: qFromGrid(p), grid: p });
    const list = [...(extra.get(i) ?? [])];
    const dx = BigInt(q[0] - p[0]);
    const dy = BigInt(q[1] - p[1]);
    list.sort((u, v) => qCompareAlong(u.q, v.q, dx, dy));
    for (const e of list) {
      const last = out[out.length - 1];
      if (last !== undefined && qEquals(last.q, e.q)) continue;
      out.push(e);
    }
  }
  return out;
}

/** True when the exact point x lies on segment u–v, excluding its end points. */
function strictlyInside(u: GridPoint, v: GridPoint, x: QPoint): boolean {
  const qu = qFromGrid(u);
  const qv = qFromGrid(v);
  if (qOrient(qu, qv, x) !== 0 || qEquals(qu, x) || qEquals(qv, x)) return false;
  const dx = BigInt(v[0] - u[0]);
  const dy = BigInt(v[1] - u[1]);
  return qCompareAlong(x, qu, dx, dy) > 0 && qCompareAlong(qv, x, dx, dy) > 0;
}

function pointStrictlyInside(u: GridPoint, v: GridPoint, w: GridPoint): boolean {
  return !samePoint(u, w) && !samePoint(v, w) && onSegment(u, v, w);
}

function addExtra(map: Extra, edge: number, grid: GridPoint): void {
  const list = map.get(edge) ?? [];
  if (!list.some((e) => samePoint(e.grid, grid))) list.push({ q: qFromGrid(grid), grid });
  map.set(edge, list);
}

/** Shape of a set entry: a string id and a polygon object with a ring of grid points. */
function isSetParcel(v: unknown): v is SetParcel {
  if (typeof v !== 'object' || v === null) return false;
  const { id, polygon } = v as { id?: unknown; polygon?: unknown };
  if (typeof id !== 'string' || typeof polygon !== 'object' || polygon === null) return false;
  const ring: unknown = (polygon as { ring?: unknown }).ring;
  return Array.isArray(ring) && ring.length >= 4 && ring.every((p) => isGridPoint(p));
}

/** Phase 1: the set itself. */
function checkSet(set: readonly SetParcel[], targetId: string): SetFailure | number {
  if (!Array.isArray(set))
    return { ok: false, reason: 'unknown-parcel', detail: 'the set must be an array of parcels' };
  for (let i = 0; i < set.length; i++) {
    if (!isSetParcel(set[i]))
      return {
        ok: false,
        reason: 'unknown-parcel',
        detail: `set entry ${i} is not { id, polygon }`,
      };
  }
  const ids = new Set<string>();
  for (const p of set) {
    if (ids.has(p.id))
      return { ok: false, reason: 'duplicate-parcel-id', detail: `id ${p.id} occurs twice` };
    ids.add(p.id);
  }
  const targetIndex = set.findIndex((p) => p.id === targetId);
  if (targetIndex < 0)
    return { ok: false, reason: 'unknown-parcel', detail: `no parcel with id ${String(targetId)}` };
  const clash = overlaps(set.map((p) => p.polygon))[0];
  if (clash !== undefined) {
    const [i, j] = clash;
    return {
      ok: false,
      reason: 'set-overlap',
      detail: `parcels ${set[i]?.id} and ${set[j]?.id} overlap`,
    };
  }
  return targetIndex;
}

/**
 * Phases 1 to 4 for one or more lines. `lineMinAreaMm2` is the minimum area of
 * the per-line check in phase 2 (0 for a single cut, so that phase 3 comes
 * before the minimum area as checkOrder.cut requires).
 */
function inSet(
  set: readonly SetParcel[],
  targetId: string,
  lines: unknown,
  minAreaMm2: number | undefined,
  lineMinAreaMm2: number | undefined,
): SplitPlanInSetResult {
  // Phase 1.
  const targetIndex = checkSet(set, targetId);
  if (typeof targetIndex !== 'number') return targetIndex;
  const target = set[targetIndex] as SetParcel;

  // Phase 2.
  const ring = vertices(target.polygon);
  const first = planChords(target.polygon, ring, lines, lineMinAreaMm2);
  if (!first.ok) return first;
  const lineList = lines as readonly GridLine[];

  // Phase 3a: conform partially shared edges on every edge that gets a snapped boundary point.
  const others = set
    .map((p, i) => ({ index: i, parcel: p, ring: vertices(p.polygon) }))
    .filter((o) => o.index !== targetIndex);
  const targetExtra: Extra = new Map();
  const otherExtra = others.map((): Extra => new Map());
  for (const chord of first.chords) {
    for (const bp of [chord.from, chord.to]) {
      if (bp.kind !== 'edge') continue;
      const p = at(ring, bp.edge);
      const q = at(ring, bp.edge + 1);
      others.forEach((o, k) => {
        for (let e = 0; e < o.ring.length; e++) {
          const u = at(o.ring, e);
          const v = at(o.ring, e + 1);
          // Any neighbour edge that shares part of the cut edge, whether or not the
          // exact point lies in the shared part: the snapped vertex bends only the
          // sub-edge that contains it, so every shared part must end at a vertex.
          if (!collinearOverlap(p, q, u, v)) continue;
          for (const w of [u, v])
            if (pointStrictlyInside(p, q, w)) addExtra(targetExtra, bp.edge, w);
          for (const w of [p, q])
            if (pointStrictlyInside(u, v, w)) addExtra(otherExtra[k] as Extra, e, w);
        }
      });
    }
  }
  const conformed = insertIntoEdges(ring, targetExtra).map((e) => e.grid);

  // Phase 3b: the arrangement of the target, without the minimum area.
  const chords = [];
  for (let i = 0; i < lineList.length; i++) {
    const c = chordOf(conformed, lineList[i]);
    if (!c.ok)
      return { ok: false, reason: 'cut-snap-invalid', detail: `internal: line ${i}: ${c.detail}` };
    chords.push(c.chord);
  }
  const r = arrange(conformed, chords, 0n);
  if (!r.ok) return r;

  // Every chord end point, exact, with the grid point it becomes: snapped
  // points inside target edges, and target vertices the chords pass through.
  const endPoints: Array<{ readonly exact: QPoint; readonly grid: GridPoint }> = [
    ...r.value.boundarySnaps,
  ];
  for (const c of chords) {
    for (const bp of [c.from, c.to])
      if (bp.kind === 'vertex') endPoints.push({ exact: bp.point, grid: at(conformed, bp.index) });
  }

  // Phase 3c: insert the end points into the neighbours and validate them.
  const neighbours: SetParcel[] = [];
  const changed: string[] = [];
  for (let k = 0; k < others.length; k++) {
    const o = others[k] as (typeof others)[number];
    const withConform = insertIntoEdges(o.ring, otherExtra[k] as Extra);
    const extra: Extra = new Map();
    for (let e = 0; e < withConform.length; e++) {
      const u = (withConform[e] as { grid: GridPoint }).grid;
      const v = (withConform[(e + 1) % withConform.length] as { grid: GridPoint }).grid;
      for (const s of endPoints) {
        if (!strictlyInside(u, v, s.exact)) continue;
        const list = extra.get(e) ?? [];
        list.push({ q: s.exact, grid: s.grid });
        extra.set(e, list);
      }
    }
    const before = withConform.map((x) => x.grid);
    if (extra.size === 0 && before.length === o.ring.length) {
      neighbours.push(o.parcel);
      continue;
    }
    const after = insertIntoEdges(before, extra).map((x) => x.grid);
    const v = validate(after);
    if (!v.ok) {
      return {
        ok: false,
        reason: 'cut-snap-invalid',
        detail: `neighbour ${o.parcel.id} after snapping: ${v.detail}`,
      };
    }
    neighbours.push({ id: o.parcel.id, polygon: v.polygon });
    changed.push(o.parcel.id);
  }

  // Phase 3d: no overlaps between pieces and neighbours, or between changed neighbours.
  const finalRings = [...r.value.pieces, ...neighbours.map((p) => p.polygon)].map(vertices);
  for (let i = 0; i < r.value.pieces.length; i++) {
    for (let j = r.value.pieces.length; j < finalRings.length; j++) {
      if (ringsOverlap(finalRings[i] as GridPoint[], finalRings[j] as GridPoint[])) {
        const id = neighbours[j - r.value.pieces.length]?.id;
        return {
          ok: false,
          reason: 'cut-snap-invalid',
          detail: `piece ${i} overlaps parcel ${id} after snapping`,
        };
      }
    }
  }
  if (changed.length > 0 && overlaps(neighbours.map((p) => p.polygon)).length > 0) {
    return { ok: false, reason: 'cut-snap-invalid', detail: 'neighbours overlap after snapping' };
  }

  // Phase 4.
  const minArea2 = minArea2Of(minAreaMm2, GRID.minAreaMm2Default);
  for (let i = 0; i < r.value.pieces.length; i++) {
    const a2 = ringArea2(vertices(r.value.pieces[i] as ValidPolygon));
    if (a2 < minArea2) {
      return {
        ok: false,
        reason: 'piece-below-minimum-area',
        detail: `piece ${i} has doubled area ${a2} mm², minimum is ${minArea2}`,
      };
    }
  }
  return {
    ok: true,
    pieces: r.value.pieces,
    inserted: r.value.inserted,
    parent: r.value.parent,
    neighbours,
    changed,
  };
}

/**
 * Several lines in one step inside a set. Order: checkOrder.set, then
 * checkOrder.splitPlan (each line first as a full cut of the target alone).
 */
export function splitPlanInSet(
  set: readonly SetParcel[],
  targetId: string,
  lines: readonly GridLine[],
  options: SplitPlanOptions = {},
): SplitPlanInSetResult {
  const minAreaMm2 = minAreaOption(options);
  return inSet(set, targetId, lines, minAreaMm2, minAreaMm2);
}

/** One cut inside a set. Order: checkOrder.set, then checkOrder.cut. */
export function cutInSet(
  set: readonly SetParcel[],
  targetId: string,
  line: GridLine,
  options: SplitPlanOptions = {},
): CutInSetResult {
  const r = inSet(set, targetId, [line], minAreaOption(options), 0);
  if (!r.ok) {
    if (r.reason === 'plan-line-invalid')
      return { ok: false, reason: r.lineReason, detail: r.detail };
    if (r.reason === 'plan-empty' || r.reason === 'plan-duplicate-line') {
      return { ok: false, reason: 'cut-snap-invalid', detail: `internal: ${r.detail}` };
    }
    return { ok: false, reason: r.reason, detail: r.detail };
  }
  const [a, b] = r.pieces;
  if (a === undefined || b === undefined || r.pieces.length !== 2) {
    return {
      ok: false,
      reason: 'cut-snap-invalid',
      detail: `expected 2 pieces, got ${r.pieces.length}`,
    };
  }
  return {
    ok: true,
    pieces: [a, b],
    inserted: r.inserted,
    parent: r.parent,
    neighbours: r.neighbours,
    changed: r.changed,
  };
}

/**
 * Edges of different parcels that overlap collinearly over a positive length but
 * are not identical. Empty for a conforming set (every shared edge is exactly
 * shared). T-junctions in the input show up here; a cut never adds new ones.
 */
export function sharedEdgeMismatches(set: readonly ValidPolygon[]): Array<{
  readonly a: number;
  readonly b: number;
  readonly edgeA: GridLine;
  readonly edgeB: GridLine;
}> {
  const rings = set.map(vertices);
  const out: Array<{ a: number; b: number; edgeA: GridLine; edgeB: GridLine }> = [];
  for (let i = 0; i < rings.length; i++) {
    const ra = rings[i] as GridPoint[];
    for (let j = i + 1; j < rings.length; j++) {
      const rb = rings[j] as GridPoint[];
      for (let x = 0; x < ra.length; x++) {
        const p = at(ra, x);
        const q = at(ra, x + 1);
        for (let y = 0; y < rb.length; y++) {
          const u = at(rb, y);
          const v = at(rb, y + 1);
          if (!collinearOverlap(p, q, u, v)) continue;
          const same = (samePoint(p, u) && samePoint(q, v)) || (samePoint(p, v) && samePoint(q, u));
          if (!same) out.push({ a: i, b: j, edgeA: [p, q], edgeB: [u, v] });
        }
      }
    }
  }
  return out;
}

function collinearOverlap(p: GridPoint, q: GridPoint, u: GridPoint, v: GridPoint): boolean {
  if (qOrient(qFromGrid(p), qFromGrid(q), qFromGrid(u)) !== 0) return false;
  if (qOrient(qFromGrid(p), qFromGrid(q), qFromGrid(v)) !== 0) return false;
  const len = dot(p, q, q);
  const tu = dot(p, q, u);
  const tv = dot(p, q, v);
  const lo = tu < tv ? tu : tv;
  const hi = tu < tv ? tv : tu;
  const a = lo > 0n ? lo : 0n;
  const b = hi < len ? hi : len;
  return a < b;
}
