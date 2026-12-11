/**
 * splitPlan(): several cut lines applied in one step. Each line on its own must
 * be a valid two-piece cut of the original parcel. Lines may cross; every
 * crossing is snapped once and shared by all pieces meeting there. The result
 * is the set of faces of the arrangement of the boundary and all lines.
 */
import { arrange, chordOf, minArea2Of, type Chord, type InsertedVertex } from './arrangement.ts';
import { cut, type CutReason } from './cut.ts';
import { GRID, type GridLine, type GridPoint } from './grid.ts';
import { qKey } from './predicates.ts';
import { vertices, type ValidPolygon } from './validate.ts';

export const PLAN_REASONS = [
  'plan-empty',
  'plan-line-invalid',
  'plan-duplicate-line',
  'cut-snap-invalid',
  'piece-below-minimum-area',
] as const;

export type PlanReason = (typeof PLAN_REASONS)[number];

export interface SplitPlanOptions {
  /** Minimum area of each piece in mm². Default GRID.minAreaMm2Default (1 m²). */
  readonly minAreaMm2?: number;
}

export type PlanFailure =
  | {
      readonly ok: false;
      readonly reason: 'plan-line-invalid';
      readonly lineIndex: number;
      readonly lineReason: CutReason;
      readonly detail: string;
    }
  | {
      readonly ok: false;
      readonly reason: 'plan-duplicate-line';
      readonly lineIndex: number;
      readonly detail: string;
    }
  | {
      readonly ok: false;
      readonly reason: 'plan-empty' | 'cut-snap-invalid' | 'piece-below-minimum-area';
      readonly detail: string;
    };

export type SplitPlanResult =
  | {
      readonly ok: true;
      /** The pieces, canonical, sorted by ring. */
      readonly pieces: readonly ValidPolygon[];
      readonly inserted: readonly InsertedVertex[];
      /** The parcel with every inserted boundary vertex; the pieces tile it exactly. */
      readonly parent: ValidPolygon;
    }
  | PlanFailure;

/**
 * Check every line against the original parcel and return the chords on `ring`
 * (the parcel's ring, possibly with extra collinear vertices).
 */
export function planChords(
  polygon: ValidPolygon,
  ring: readonly GridPoint[],
  lines: readonly GridLine[],
  minAreaMm2: number | undefined,
): { readonly ok: true; readonly chords: readonly Chord[] } | PlanFailure {
  if (!Array.isArray(lines) || lines.length === 0)
    return { ok: false, reason: 'plan-empty', detail: 'no lines' };
  const options = minAreaMm2 === undefined ? {} : { minAreaMm2 };
  for (let i = 0; i < lines.length; i++) {
    const r = cut(polygon, lines[i] as GridLine, options);
    if (!r.ok) {
      return {
        ok: false,
        reason: 'plan-line-invalid',
        lineIndex: i,
        lineReason: r.reason,
        detail: r.detail,
      };
    }
  }
  const chords: Chord[] = [];
  const seen = new Map<string, number>();
  for (let i = 0; i < lines.length; i++) {
    const c = chordOf(ring, lines[i] as GridLine);
    if (!c.ok)
      return { ok: false, reason: 'cut-snap-invalid', detail: `internal: line ${i}: ${c.detail}` };
    const ka = qKey(c.chord.from.point);
    const kb = qKey(c.chord.to.point);
    const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
    const first = seen.get(key);
    if (first !== undefined) {
      return {
        ok: false,
        reason: 'plan-duplicate-line',
        lineIndex: i,
        detail: `line ${i} cuts along the same chord as line ${first}`,
      };
    }
    seen.set(key, i);
    chords.push(c.chord);
  }
  return { ok: true, chords };
}

export function splitPlan(
  polygon: ValidPolygon,
  lines: readonly GridLine[],
  options: SplitPlanOptions = {},
): SplitPlanResult {
  const ring = vertices(polygon);
  const pre = planChords(polygon, ring, lines, options.minAreaMm2);
  if (!pre.ok) return pre;
  const r = arrange(ring, pre.chords, minArea2Of(options.minAreaMm2, GRID.minAreaMm2Default));
  if (!r.ok) return r;
  return { ok: true, pieces: r.value.pieces, inserted: r.value.inserted, parent: r.value.parent };
}
