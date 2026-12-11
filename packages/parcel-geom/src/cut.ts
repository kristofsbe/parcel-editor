/**
 * cut(): one straight line splits a parcel into exactly two pieces, or is
 * refused with a reason. Checks, in order: line endpoints on the grid and in
 * the extent, line not degenerate, no endpoint strictly inside, no overlap
 * with a boundary edge, exactly one chord through the interior, valid pieces
 * after snapping, minimum area.
 */
import { arrange, chordOf, CHORD_REASONS, minArea2Of, type InsertedVertex } from './arrangement.ts';
import { GRID, type GridLine } from './grid.ts';
import { vertices, type ValidPolygon } from './validate.ts';

export const CUT_REASONS = [
  ...CHORD_REASONS,
  'cut-snap-invalid',
  'piece-below-minimum-area',
] as const;

export type CutReason = (typeof CUT_REASONS)[number];

export interface CutOptions {
  /** Minimum area of each piece in mm². Default GRID.minAreaMm2Default (1 m²). */
  readonly minAreaMm2?: number;
}

export type CutResult =
  | {
      readonly ok: true;
      /** The two pieces, canonical, sorted by ring. */
      readonly pieces: readonly [ValidPolygon, ValidPolygon];
      /** Snapped vertices added to the boundary (cuts through existing vertices add none). */
      readonly inserted: readonly InsertedVertex[];
      /** The parcel with the inserted vertices; the pieces tile it exactly. */
      readonly parent: ValidPolygon;
    }
  | { readonly ok: false; readonly reason: CutReason; readonly detail: string };

export function cut(polygon: ValidPolygon, line: GridLine, options: CutOptions = {}): CutResult {
  const ring = vertices(polygon);
  const chord = chordOf(ring, line);
  if (!chord.ok) return chord;
  const r = arrange(ring, [chord.chord], minArea2Of(options.minAreaMm2, GRID.minAreaMm2Default));
  if (!r.ok) return r;
  const [a, b] = r.value.pieces;
  if (a === undefined || b === undefined || r.value.pieces.length !== 2) {
    return {
      ok: false,
      reason: 'cut-snap-invalid',
      detail: `expected 2 pieces, got ${r.value.pieces.length}`,
    };
  }
  return { ok: true, pieces: [a, b], inserted: r.value.inserted, parent: r.value.parent };
}
