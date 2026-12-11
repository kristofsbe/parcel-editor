/**
 * Sample set: five fields traced roughly on the field edges of the Flemish
 * aerial photo, on farmland in Haspengouw near x 711,500 m, y 663,500 m in
 * EPSG:3812. The shapes are traced, the names and crops are made up.
 * Neighbours share corners, so shared edges are exact. The orchard is not
 * convex: a straight cut through both of its legs is refused.
 */
import type { ParcelEditorValue, ParcelFeature } from '@kristofsbe/parcel-editor';
import { toGeoJson, validate } from '@kristofsbe/parcel-geom';

/** Sample origin in EPSG:3812 mm; corners below are whole metres from it. */
export const SAMPLE_ORIGIN_MM = [711_500_000, 663_500_000] as const;

/** Shared corners, in metres east and north of the origin. */
const P = {
  a: [150, 587],
  b: [290, 494],
  c: [471, 373],
  d: [628, 268],
  e: [67, 462],
  f: [207, 369],
  g: [404, 245],
  h: [569, 180],
  i: [494, 230],
  j: [16, 304],
  k: [118, 200],
  l: [317, 76],
  m: [385, 40],
} as const satisfies Record<string, readonly [number, number]>;

type Corner = keyof typeof P;

interface SampleField {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly corners: readonly Corner[];
  readonly declaredAreaMm2?: number;
}

const FIELDS: readonly SampleField[] = [
  {
    id: 'sample-north',
    name: 'North field',
    description: 'Winter wheat',
    corners: ['a', 'e', 'f', 'b'],
    declaredAreaMm2: 25_000_000_000,
  },
  {
    id: 'sample-west',
    name: 'West meadow',
    description: 'Permanent grassland',
    corners: ['e', 'j', 'k', 'f'],
  },
  {
    id: 'sample-south',
    name: 'South field',
    description: 'Sugar beet',
    corners: ['f', 'k', 'l', 'g'],
  },
  {
    id: 'sample-pond',
    name: 'Pond meadow',
    description: 'Wet grassland',
    corners: ['b', 'f', 'g', 'c'],
  },
  {
    id: 'sample-orchard',
    name: 'Orchard',
    description: 'Pear trees, not convex',
    corners: ['c', 'g', 'l', 'm', 'i', 'h', 'd'],
  },
];

export const SAMPLE_NAME = 'Sample farm';

export function sampleValue(): ParcelEditorValue {
  const features = FIELDS.map((field): ParcelFeature => {
    const ring = field.corners.map((name) => {
      const [x, y] = P[name];
      return [SAMPLE_ORIGIN_MM[0] + x * 1000, SAMPLE_ORIGIN_MM[1] + y * 1000];
    });
    const polygon = validate(ring);
    if (!polygon.ok) throw new Error(`sample field ${field.id}: ${polygon.reason}`);
    return {
      type: 'Feature',
      id: field.id,
      geometry: toGeoJson(polygon.polygon),
      properties: {
        name: field.name,
        description: field.description,
        parentId: null,
        declaredAreaMm2: field.declaredAreaMm2 ?? null,
      },
    };
  });
  return { type: 'FeatureCollection', features };
}
