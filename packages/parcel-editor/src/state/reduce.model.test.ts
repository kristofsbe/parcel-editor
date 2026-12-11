/**
 * Model-based test of the reducer (fc.commands). The model is the expected
 * undo and redo stacks, kept as serialised snapshots. After every command,
 * including refused ones: nothing throws, a refusal returns the same state,
 * every polygon re-validates, no two parcels overlap, every shared edge is
 * identical, and undo/redo give back exactly the stored documents. At the
 * end, undo-all returns to the start and redo-all to the end.
 */
import {
  area2,
  overlaps,
  samePoint,
  sharedEdgeMismatches,
  validate,
  vertices,
  type GridLine,
  type GridPoint,
  type ValidPolygon,
} from '@kristofsbe/parcel-geom';
import fc from 'fast-check';
import { expect, test } from 'vite-plus/test';
import { MIN_AREA_MM2, samePolygon } from './geometry.ts';
import { createEditorState, reduce } from './reduce.ts';
import { lField, m, polygon } from './test/fixtures.ts';
import type { Command, EditorDocument, EditorState, Parcel } from './types.ts';

/** Outcome counts per command, to show the generators reach the interesting cases. */
const seen = new Map<string, number>();

interface Model {
  past: string[];
  future: string[];
}

interface Real {
  state: EditorState;
}

const snapshot = (doc: EditorDocument): string =>
  JSON.stringify(doc, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));

function checkInvariants(state: EditorState): void {
  const parcels = state.document.parcels;
  const polys = parcels.map((p) => p.polygon);
  const ids = new Set(parcels.map((p) => p.id));
  expect(ids.size).toBe(parcels.length);
  for (const p of parcels) {
    const v = validate(p.polygon.ring);
    expect(v.ok).toBe(true);
    if (v.ok) expect(samePolygon(v.polygon, p.polygon)).toBe(true);
    expect(area2(p.polygon) >= 2n * BigInt(MIN_AREA_MM2)).toBe(true);
  }
  expect(overlaps(polys)).toEqual([]);
  expect(sharedEdgeMismatches(polys)).toEqual([]);
  if (state.selection !== null) expect(ids.has(state.selection)).toBe(true);
  const d = state.draft;
  if (d.kind === 'cutting' || d.kind === 'split-plan' || d.kind === 'divide-preview')
    expect(ids.has(d.targetId)).toBe(true);
}

// ---------------------------------------------------------------------------
// Picks resolved against the current state at run time.

type Build = (state: EditorState) => Command | Command[];

function pickParcel(state: EditorState, pick: number): Parcel | undefined {
  const ps = state.document.parcels;
  return ps.length === 0 ? undefined : ps[pick % ps.length];
}

function parcelId(state: EditorState, pick: number): string {
  return pickParcel(state, pick)?.id ?? 'missing';
}

interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function boxOf(ring: readonly GridPoint[]): Box {
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  return {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys),
  };
}

/** A line at `angle` through a point of the box, long enough to leave it on both sides. */
function lineThrough(b: Box, fx: number, fy: number, angleDeg: number): GridLine {
  const cx = b.minX + Math.round((b.maxX - b.minX) * fx);
  const cy = b.minY + Math.round((b.maxY - b.minY) * fy);
  const half = Math.hypot(b.maxX - b.minX, b.maxY - b.minY) + 10_000;
  const dx = Math.cos((angleDeg * Math.PI) / 180) * half;
  const dy = Math.sin((angleDeg * Math.PI) / 180) * half;
  return [
    [Math.round(cx - dx), Math.round(cy - dy)],
    [Math.round(cx + dx), Math.round(cy + dy)],
  ];
}

/** A bent 3-point polyline through the box, with an interior bend offset. */
function bentLineThrough(
  b: Box,
  fx: number,
  fy: number,
  angleDeg: number,
  bend: number,
): GridPoint[] {
  const [a, c] = lineThrough(b, fx, fy, angleDeg);
  const mx = Math.round((a[0] + c[0]) / 2);
  const my = Math.round((a[1] + c[1]) / 2);
  const rad = ((angleDeg + 90) * Math.PI) / 180;
  return [a, [mx + Math.round(Math.cos(rad) * bend), my + Math.round(Math.sin(rad) * bend)], c];
}

const WORLD: Box = {
  minX: m(-20, -20)[0],
  minY: m(-20, -20)[1],
  maxX: m(320, 220)[0],
  maxY: m(320, 220)[1],
};

const has = (polygon: ValidPolygon, p: GridPoint): boolean =>
  vertices(polygon).some((q) => samePoint(q, p));

/** Command-specific checks of the topology rule: shared corners and edges change in every parcel. */
function checkTopologyRule(before: EditorState, after: EditorState, command: Command): void {
  const target = (id: string | undefined): Parcel | undefined =>
    before.document.parcels.find((p) => p.id === id);
  switch (command.type) {
    case 'moveCorner':
    case 'setCornerCoordinate': {
      const t = target(command.parcelId);
      const from = t && vertices(t.polygon)[command.index];
      const to = command.type === 'moveCorner' ? command.to : command.point;
      if (!from) throw new Error('accepted move of a missing corner');
      for (const p of before.document.parcels) {
        const now = after.document.parcels.find((q) => q.id === p.id);
        if (!now) throw new Error(`parcel ${p.id} vanished`);
        expect(has(now.polygon, from)).toBe(false);
        if (has(p.polygon, from)) expect(has(now.polygon, to)).toBe(true);
      }
      break;
    }
    case 'removeCorner': {
      const t = target(command.parcelId);
      const point = t && vertices(t.polygon)[command.index];
      if (!point) throw new Error('accepted removal of a missing corner');
      for (const p of after.document.parcels) expect(has(p.polygon, point)).toBe(false);
      break;
    }
    case 'insertCorner': {
      const t = target(command.parcelId);
      if (!t) throw new Error('accepted insert into a missing parcel');
      const ring = vertices(t.polygon);
      const a = ring[command.edge] as GridPoint;
      const b = ring[(command.edge + 1) % ring.length] as GridPoint;
      const point = command.point ?? [Math.floor((a[0] + b[0]) / 2), Math.floor((a[1] + b[1]) / 2)];
      for (const p of before.document.parcels) {
        const r = vertices(p.polygon);
        const sharesEdge = r.some((u, k) => {
          const v = r[(k + 1) % r.length] as GridPoint;
          return (samePoint(u, a) && samePoint(v, b)) || (samePoint(u, b) && samePoint(v, a));
        });
        const now = after.document.parcels.find((q) => q.id === p.id);
        if (sharesEdge) expect(now && has(now.polygon, point)).toBe(true);
      }
      break;
    }
    case 'cut':
    case 'finishCutLine':
    case 'applySplitPlan':
    case 'divideByArea': {
      const id =
        command.type === 'applySplitPlan' && before.draft.kind === 'split-plan'
          ? before.draft.targetId
          : command.type === 'finishCutLine' && before.draft.kind === 'cutting'
            ? before.draft.targetId
            : 'parcelId' in command
              ? command.parcelId
              : undefined;
      if (after.document === before.document) break;
      expect(after.document.parcels.some((p) => p.id === id)).toBe(false);
      const pieces = after.document.parcels.filter(
        (p) => p.parentId === id && !before.document.parcels.includes(p),
      );
      expect(pieces.length).toBeGreaterThanOrEqual(2);
      if (command.type === 'cut' || command.type === 'finishCutLine')
        expect(pieces).toHaveLength(2);
      // Every edge the parent shared with a neighbour is now a chain of edges
      // the neighbour shares with the pieces: no gap, no sliver.
      const parent = target(id);
      if (!parent) throw new Error('split of a missing parcel');
      const key = (a: GridPoint, b: GridPoint): string => `${a[0]},${a[1]}>${b[0]},${b[1]}`;
      const edgesOf = (polygons: readonly ValidPolygon[]): Set<string> => {
        const out = new Set<string>();
        for (const poly of polygons) {
          const r = vertices(poly);
          r.forEach((u, k) => out.add(key(u, r[(k + 1) % r.length] as GridPoint)));
        }
        return out;
      };
      const parentEdges = edgesOf([parent.polygon]);
      const pieceEdges = edgesOf(pieces.map((p) => p.polygon));
      for (const n of before.document.parcels) {
        if (n.id === id) continue;
        const now = after.document.parcels.find((q) => q.id === n.id);
        if (!now) throw new Error(`neighbour ${n.id} vanished`);
        const rb = vertices(n.polygon);
        const ra = vertices(now.polygon);
        rb.forEach((p, k) => {
          const q = rb[(k + 1) % rb.length] as GridPoint;
          if (!parentEdges.has(key(q, p))) return;
          let i = ra.findIndex((x) => samePoint(x, p));
          expect(i).toBeGreaterThanOrEqual(0);
          for (let steps = 0; !samePoint(ra[i] as GridPoint, q); steps++) {
            expect(steps).toBeLessThan(ra.length);
            const x = ra[i] as GridPoint;
            const y = ra[(i + 1) % ra.length] as GridPoint;
            expect(pieceEdges.has(key(y, x)), `edge ${key(x, y)} of ${n.id} has no twin`).toBe(
              true,
            );
            i = (i + 1) % ra.length;
          }
        });
      }
      break;
    }
    default:
      break;
  }
}

function applyChecked(model: Model, real: Real, command: Command): void {
  const before = real.state;
  const r = reduce(before, command);
  const effect = r.outcome.ok ? r.outcome.effect : undefined;
  const shared =
    effect !== undefined && 'changed' in effect && effect.changed.length > 0 ? ':neighbours' : '';
  const key = `${command.type}:${r.outcome.ok ? 'ok' : r.outcome.reason}${shared}`;
  seen.set(key, (seen.get(key) ?? 0) + 1);
  if (!r.outcome.ok) {
    expect(r.outcome.reason).not.toBe('internal-error');
    expect(r.state).toBe(before);
    if (command.type === 'undo') expect(model.past).toHaveLength(0);
    if (command.type === 'redo') expect(model.future).toHaveLength(0);
    return;
  }
  const was = snapshot(before.document);
  if (command.type === 'undo') {
    expect(snapshot(r.state.document)).toBe(model.past.pop());
    model.future.push(was);
  } else if (command.type === 'redo') {
    expect(snapshot(r.state.document)).toBe(model.future.pop());
    model.past.push(was);
  } else if (r.state.document !== before.document) {
    expect(snapshot(r.state.document)).not.toBe(was);
    model.past.push(was);
    model.future = [];
  }
  // The document before the command is untouched (no mutation in place).
  expect(snapshot(before.document)).toBe(was);
  checkInvariants(r.state);
  checkTopologyRule(before, r.state, command);
  real.state = r.state;
}

class Step implements fc.Command<Model, Real> {
  private last = '';
  private readonly label: string;
  private readonly build: Build;
  constructor(label: string, build: Build) {
    this.label = label;
    this.build = build;
  }

  check(): boolean {
    return true;
  }

  run(model: Model, real: Real): void {
    const built = this.build(real.state);
    const list = Array.isArray(built) ? built : [built];
    this.last = list.map((c) => JSON.stringify(c)).join(' ');
    for (const command of list) applyChecked(model, real, command);
  }

  toString(): string {
    return `${this.label} ${this.last}`;
  }
}

const pick = fc.nat({ max: 1000 });
const frac = fc.double({ min: 0.05, max: 0.95, noNaN: true });
const angle = fc.integer({ min: 0, max: 179 });
const delta = fc.integer({ min: -25_000, max: 25_000 });

const commands = [
  fc.tuple(frac, frac, fc.constantFrom(0, 500, 3000)).map(
    ([fx, fy, snapMm]) =>
      new Step('placeCorner', () => ({
        type: 'placeCorner',
        point: [
          WORLD.minX + Math.round((WORLD.maxX - WORLD.minX) * fx),
          WORLD.minY + Math.round((WORLD.maxY - WORLD.minY) * fy),
        ],
        snapMm,
      })),
  ),
  fc.constant(new Step('closeDraft', () => ({ type: 'closeDraft' }))),
  fc.constant(new Step('removeLastCorner', () => ({ type: 'removeLastCorner' }))),
  fc.constant(new Step('cancelDraft', () => ({ type: 'cancelDraft' }))),
  fc.tuple(pick, pick, delta, delta).map(
    ([p, c, dx, dy]) =>
      new Step('moveCorner', (s) => {
        const parcel = pickParcel(s, p);
        const ring = parcel ? vertices(parcel.polygon) : [];
        const index = c % (ring.length + 1); // sometimes one past the end
        const from = ring[index] ?? m(0, 0);
        return {
          type: 'moveCorner',
          parcelId: parcel?.id ?? 'missing',
          index,
          to: [from[0] + dx, from[1] + dy],
        };
      }),
  ),
  fc.tuple(pick, pick, pick).map(
    ([p, c, q]) =>
      new Step('setCornerCoordinate', (s) => {
        // Type in the coordinate of another parcel's corner (often refused, sometimes shared).
        const parcel = pickParcel(s, p);
        const other = pickParcel(s, q);
        const ring = parcel ? vertices(parcel.polygon) : [];
        const otherRing = other ? vertices(other.polygon) : [m(1, 1)];
        const point = otherRing[q % otherRing.length] ?? m(1, 1);
        return {
          type: 'setCornerCoordinate',
          parcelId: parcel?.id ?? 'missing',
          index: c % Math.max(1, ring.length),
          point,
        };
      }),
  ),
  fc.tuple(pick, pick, fc.option(delta, { nil: undefined })).map(
    ([p, e, off]) =>
      new Step('insertCorner', (s) => {
        const parcel = pickParcel(s, p);
        const ring = parcel ? vertices(parcel.polygon) : [];
        const edge = e % Math.max(1, ring.length);
        if (off === undefined || parcel === undefined)
          return { type: 'insertCorner', parcelId: parcel?.id ?? 'missing', edge };
        const a = ring[edge] as GridPoint;
        const b = ring[(edge + 1) % ring.length] as GridPoint;
        const point: GridPoint = [
          Math.floor((a[0] + b[0]) / 2) + off,
          Math.floor((a[1] + b[1]) / 2) - off,
        ];
        return { type: 'insertCorner', parcelId: parcel.id, edge, point };
      }),
  ),
  fc.tuple(pick, pick).map(
    ([p, c]) =>
      new Step('removeCorner', (s) => {
        const parcel = pickParcel(s, p);
        const n = parcel ? vertices(parcel.polygon).length : 1;
        return { type: 'removeCorner', parcelId: parcel?.id ?? 'missing', index: c % n };
      }),
  ),
  fc
    .tuple(pick, fc.string({ maxLength: 8 }))
    .map(
      ([p, name]) =>
        new Step('rename', (s) => ({ type: 'rename', parcelId: parcelId(s, p), name })),
    ),
  fc.tuple(pick, fc.string({ maxLength: 8 })).map(
    ([p, description]) =>
      new Step('setDescription', (s) => ({
        type: 'setDescription',
        parcelId: parcelId(s, p),
        description,
      })),
  ),
  fc.tuple(pick, fc.option(fc.integer({ min: -5, max: 5_000_000_000 }), { nil: null })).map(
    ([p, areaMm2]) =>
      new Step('setDeclaredArea', (s) => ({
        type: 'setDeclaredArea',
        parcelId: parcelId(s, p),
        areaMm2,
      })),
  ),
  fc
    .tuple(pick)
    .map(
      ([p]) =>
        new Step('deleteParcel', (s) => ({ type: 'deleteParcel', parcelId: parcelId(s, p) })),
    ),
  fc
    .tuple(
      pick,
      frac,
      frac,
      angle,
      fc.option(fc.integer({ min: -12_000, max: 12_000 }), { nil: undefined }),
    )
    .map(
      ([p, fx, fy, a, bend]) =>
        new Step('cut', (s) => {
          const parcel = pickParcel(s, p);
          const box = parcel ? boxOf(vertices(parcel.polygon)) : WORLD;
          return {
            type: 'cut',
            parcelId: parcel?.id ?? 'missing',
            line:
              bend === undefined
                ? lineThrough(box, fx, fy, a)
                : bentLineThrough(box, fx, fy, a, bend),
          };
        }),
    ),
  fc
    .tuple(
      pick,
      frac,
      frac,
      angle,
      fc.integer({ min: -10_000, max: 10_000 }),
      fc.constantFrom(0, 1000),
    )
    .map(
      ([p, fx, fy, a, bend, snapMm]) =>
        new Step('bentCutDraft', (s) => {
          const parcel = pickParcel(s, p);
          const box = parcel ? boxOf(vertices(parcel.polygon)) : WORLD;
          const pts = bentLineThrough(box, fx, fy, a, bend);
          const id = parcel?.id ?? 'missing';
          return [
            { type: 'cancelDraft' },
            { type: 'placeCutPoint', parcelId: id, point: pts[0]!, snapMm },
            { type: 'placeCutPoint', point: pts[1]!, snapMm },
            { type: 'placeCutPoint', point: pts[2]!, snapMm },
            { type: 'finishCutLine' },
          ];
        }),
    ),
  fc.tuple(pick, frac, frac, delta).map(
    ([idx, fx, fy, d]) =>
      new Step('editCutDraft', (s) => {
        const pts =
          s.draft.kind === 'cutting'
            ? s.draft.points
            : s.draft.kind === 'split-plan'
              ? s.draft.pendingLine
              : [];
        const i = pts.length === 0 ? 0 : idx % pts.length;
        const base = pts[i] ?? [
          WORLD.minX + Math.round((WORLD.maxX - WORLD.minX) * fx),
          WORLD.minY + Math.round((WORLD.maxY - WORLD.minY) * fy),
        ];
        const kind = idx % 4;
        if (kind === 0)
          return { type: 'setCutPointCoordinate', index: i, point: [base[0] + d, base[1] - d] };
        if (kind === 1) return { type: 'insertCutPoint', index: i };
        if (kind === 2) return { type: 'removeCutPoint', index: i };
        return { type: 'cancelCutLine' };
      }),
  ),
  fc
    .tuple(pick)
    .map(
      ([p]) =>
        new Step('startSplitPlan', (s) => ({ type: 'startSplitPlan', parcelId: parcelId(s, p) })),
    ),
  fc
    .tuple(
      frac,
      frac,
      angle,
      fc.option(fc.integer({ min: -10_000, max: 10_000 }), { nil: undefined }),
    )
    .map(
      ([fx, fy, a, bend]) =>
        new Step('addPlanLine', (s) => {
          const d = s.draft;
          const target =
            d.kind === 'split-plan'
              ? s.document.parcels.find((q) => q.id === d.targetId)
              : undefined;
          const box = target ? boxOf(vertices(target.polygon)) : WORLD;
          return {
            type: 'addPlanLine',
            line:
              bend === undefined
                ? lineThrough(box, fx, fy, a)
                : bentLineThrough(box, fx, fy, a, bend),
          };
        }),
    ),
  fc.tuple(pick, pick, delta).map(
    ([li, pi, d]) =>
      new Step('editPlanLine', (s) => {
        if (s.draft.kind !== 'split-plan' || s.draft.lines.length === 0) {
          return { type: 'removePlanLinePoint', lineIndex: 0, index: 0 };
        }
        const lineIndex = li % s.draft.lines.length;
        const l = s.draft.lines[lineIndex]!;
        const index = pi % l.length;
        const pt = l[index]!;
        const mode = (li + pi) % 3;
        if (mode === 0) {
          return { type: 'setPlanLinePoint', lineIndex, index, point: [pt[0] + d, pt[1] - d] };
        }
        if (mode === 1) return { type: 'insertPlanLinePoint', lineIndex, index };
        return { type: 'removePlanLinePoint', lineIndex, index };
      }),
  ),
  fc.tuple(pick).map(
    ([i]) =>
      new Step('removePlanLine', (s) => ({
        type: 'removePlanLine',
        index: s.draft.kind === 'split-plan' ? i % (s.draft.lines.length + 1) : 0,
      })),
  ),
  fc.constant(new Step('applySplitPlan', () => ({ type: 'applySplitPlan' }))),
  fc
    .tuple(
      pick,
      fc.boolean(),
      fc.oneof(
        fc.integer({ min: 2, max: 4 }).map((parts) => ({ mode: 'equal-parts' as const, parts })),
        fc
          .double({ min: 0.1, max: 0.9, noNaN: true })
          .map((f) => ({ mode: 'split-off' as const, f })),
      ),
      fc.option(angle, { nil: undefined }),
    )
    .map(
      ([p, preview, t, angleDeg]) =>
        new Step(preview ? 'previewDivide' : 'divideByArea', (s) => {
          const parcel = pickParcel(s, p);
          const total = parcel ? Number(area2(parcel.polygon)) / 2 : 1;
          const target =
            t.mode === 'equal-parts'
              ? t
              : { mode: 'split-off' as const, targetMm2: Math.round(total * t.f) };
          return {
            type: preview ? 'previewDivide' : 'divideByArea',
            parcelId: parcel?.id ?? 'missing',
            target,
            ...(angleDeg === undefined ? {} : { angleDeg }),
          };
        }),
    ),
  fc.option(pick, { nil: null }).map(
    (p) =>
      new Step('select', (s) => ({
        type: 'select',
        parcelId: p === null ? null : parcelId(s, p),
      })),
  ),
  // Macros: a whole drawing or a whole split plan, each command checked on its own.
  fc
    .tuple(
      frac,
      frac,
      fc.integer({ min: 3, max: 6 }),
      fc.integer({ min: 4_000, max: 40_000 }),
      fc.constantFrom(0, 3000),
    )
    .map(
      ([fx, fy, n, r, snapMm]) =>
        new Step('draw', () => {
          const cx = WORLD.minX + Math.round((WORLD.maxX - WORLD.minX) * fx);
          const cy = WORLD.minY + Math.round((WORLD.maxY - WORLD.minY) * fy);
          const corners: Command[] = [];
          for (let i = 0; i < n; i++) {
            const a = (2 * Math.PI * i) / n;
            const point: GridPoint = [
              cx + Math.round(r * Math.cos(a)),
              cy + Math.round(r * Math.sin(a)),
            ];
            corners.push({ type: 'placeCorner', point, snapMm });
          }
          return [{ type: 'cancelDraft' }, ...corners, { type: 'closeDraft' }];
        }),
    ),
  fc.tuple(pick, fc.array(fc.tuple(frac, frac, angle), { minLength: 1, maxLength: 3 })).map(
    ([p, lines]) =>
      new Step('plan', (s) => {
        const parcel = pickParcel(s, p);
        const box = parcel ? boxOf(vertices(parcel.polygon)) : WORLD;
        return [
          { type: 'cancelDraft' },
          { type: 'startSplitPlan', parcelId: parcel?.id ?? 'missing' },
          ...lines.map(([fx, fy, a]): Command => ({
            type: 'addPlanLine',
            line: lineThrough(box, fx, fy, a),
          })),
          { type: 'applySplitPlan' },
        ];
      }),
  ),
  fc.constant(new Step('undo', () => ({ type: 'undo' }))),
  fc.constant(new Step('redo', () => ({ type: 'redo' }))),
];

// ---------------------------------------------------------------------------
// Start: a conforming grid of fields with jittered (so slanted) shared corners,
// and sometimes an L-shaped field next to it.

const layout = fc
  .record({
    widths: fc.array(fc.integer({ min: 25_000, max: 70_000 }), { minLength: 1, maxLength: 3 }),
    heights: fc.array(fc.integer({ min: 25_000, max: 60_000 }), { minLength: 1, maxLength: 2 }),
    jitter: fc.array(
      fc.tuple(fc.integer({ min: -6_000, max: 6_000 }), fc.integer({ min: -6_000, max: 6_000 })),
      {
        minLength: 12,
        maxLength: 12,
      },
    ),
    withL: fc.boolean(),
  })
  .map(({ widths, heights, jitter, withL }): EditorDocument => {
    const xs = [0];
    for (const w of widths) xs.push((xs[xs.length - 1] as number) + w);
    const ys = [0];
    for (const h of heights) ys.push((ys[ys.length - 1] as number) + h);
    const node = (i: number, j: number): GridPoint => {
      const inner = i > 0 && i < xs.length - 1 && j > 0 && j < ys.length - 1;
      const edgeX = (i === 0 || i === xs.length - 1) && j > 0 && j < ys.length - 1;
      const edgeY = (j === 0 || j === ys.length - 1) && i > 0 && i < xs.length - 1;
      const [jx, jy] = jitter[(i * ys.length + j) % jitter.length] as [number, number];
      // Inner nodes move freely, outer edge nodes along the edge, corners stay.
      const x = (xs[i] as number) + (inner || edgeY ? jx : 0);
      const y = (ys[j] as number) + (inner || edgeX ? jy : 0);
      return m(x / 1000, y / 1000);
    };
    const parcels: Parcel[] = [];
    for (let i = 0; i < widths.length; i++) {
      for (let j = 0; j < heights.length; j++) {
        const ring = [node(i, j), node(i + 1, j), node(i + 1, j + 1), node(i, j + 1)];
        parcels.push({
          id: `g${i}${j}`,
          name: `Field ${i}${j}`,
          description: '',
          polygon: polygon(ring),
        });
      }
    }
    if (withL) {
      const x0 = (xs[xs.length - 1] as number) / 1000 + 20;
      parcels.push({ id: 'l', name: 'L field', description: '', polygon: lField(x0, 0) });
    }
    return { parcels };
  });

function polygonsOf(doc: EditorDocument): ValidPolygon[] {
  return doc.parcels.map((p) => p.polygon);
}

test('random command sequences keep every invariant; undo and redo are exact', () => {
  fc.assert(
    fc.property(layout, fc.commands(commands, { maxCommands: 30, size: 'max' }), (start, cmds) => {
      expect(overlaps(polygonsOf(start))).toEqual([]);
      expect(sharedEdgeMismatches(polygonsOf(start))).toEqual([]);
      const initial = createEditorState(start);
      const model: Model = { past: [], future: [] };
      const real: Real = { state: initial };
      fc.modelRun(() => ({ model, real }), cmds);

      const end = real.state;
      const endSnap = snapshot(end.document);
      let s = end;
      let undos = 0;
      for (;;) {
        const r = reduce(s, { type: 'undo' });
        if (!r.outcome.ok) break;
        s = r.state;
        undos++;
      }
      expect(undos).toBe(model.past.length);
      expect(snapshot(s.document)).toBe(snapshot(initial.document));
      for (let i = 0; i < undos; i++) s = reduce(s, { type: 'redo' }).state;
      expect(snapshot(s.document)).toBe(endSnap);
    }),
  );
  if (process.env['FC_STATS'] === '1')
    console.log(
      [...seen]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k} ${v}`)
        .join('\n'),
    );
  // The generators must reach the cases that matter, or the property says little.
  for (const key of [
    'closeDraft:ok',
    'closeDraft:would-overlap',
    'moveCorner:ok:neighbours',
    'moveCorner:would-overlap',
    'insertCorner:ok:neighbours',
    'removeCorner:ok:neighbours',
    'cut:ok:neighbours',
    'cut:cut-more-than-two-pieces',
    'finishCutLine:ok:neighbours',
    'applySplitPlan:ok:neighbours',
    'applySplitPlan:piece-below-minimum-area',
    'divideByArea:ok:neighbours',
    'divideByArea:divide-angle-not-possible',
    'undo:ok',
    'redo:ok',
  ]) {
    expect(seen.get(key) ?? 0, key).toBeGreaterThan(0);
  }
});
