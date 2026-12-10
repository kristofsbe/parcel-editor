// Known-bad canary for 002-no-cast-to-validpolygon-tsx. Never imported or built.
import type { Ring, ValidPolygon } from './types.ts';

export const Canary = ({ ring }: { ring: Ring }) => (
  <ParcelView value={ring as unknown as ValidPolygon} />
);
