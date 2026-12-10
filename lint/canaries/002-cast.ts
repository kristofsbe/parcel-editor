// Known-bad canary for 002-no-cast-to-validpolygon. Never imported or built.
import type { Ring, ValidPolygon } from './types.ts';

export function canary(ring: Ring): ValidPolygon {
  return ring as unknown as ValidPolygon;
}
