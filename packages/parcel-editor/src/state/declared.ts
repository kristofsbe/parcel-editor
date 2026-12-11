/**
 * Declared area (the legal or cadastral figure) against the area measured
 * from the shape. The measured area always comes from the polygon.
 */
import { area2 } from '@kristofsbe/parcel-geom';
import type { Parcel } from './types.ts';

/** Warn when the drawn area differs from the declared area by more than this fraction (2 %). */
export const DECLARED_AREA_TOLERANCE = 0.02;

export interface DeclaredAreaCheck {
  readonly measuredArea2: bigint;
  readonly declaredMm2: number;
  /** (measured - declared) / declared. */
  readonly difference: number;
  readonly exceedsTolerance: boolean;
}

export function declaredAreaCheck(parcel: Parcel): DeclaredAreaCheck | undefined {
  const declared = parcel.declaredAreaMm2;
  if (declared === undefined) return undefined;
  const measuredArea2 = area2(parcel.polygon);
  // Exact comparison: |2m - 2d| > tol * 2d, with tol as a ratio of integers.
  const d2 = 2n * BigInt(declared);
  const diff2 = measuredArea2 - d2;
  const abs2 = diff2 < 0n ? -diff2 : diff2;
  const exceedsTolerance =
    abs2 * 10_000n > BigInt(Math.round(DECLARED_AREA_TOLERANCE * 10_000)) * d2;
  return {
    measuredArea2,
    declaredMm2: declared,
    difference: Number(diff2) / Number(d2),
    exceedsTolerance,
  };
}
