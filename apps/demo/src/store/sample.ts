/**
 * Synthetic sample set: five fields on a made-up farm near x 650,000 m,
 * y 670,000 m in EPSG:3812. Neighbours share whole edges exactly. The
 * orchard is L-shaped, so a straight cut through both legs is refused.
 */
import type { ParcelEditorValue, ParcelFeature } from '@kristofsbe/parcel-editor';
import { toGeoJson, validate } from '@kristofsbe/parcel-geom';

const ORIGIN_X_MM = 650_000_000;
const ORIGIN_Y_MM = 670_000_000;

interface SampleField {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  /** Corners in metres from the origin. */
  readonly corners: readonly (readonly [number, number])[];
  readonly declaredAreaMm2?: number;
}

const FIELDS: readonly SampleField[] = [
  {
    id: 'sample-north',
    name: 'North field',
    description: 'Winter wheat',
    corners: [
      [0, 100],
      [200, 100],
      [200, 220],
      [0, 220],
    ],
    declaredAreaMm2: 24_100_000_000,
  },
  {
    id: 'sample-west',
    name: 'West meadow',
    description: 'Permanent grassland',
    corners: [
      [0, 0],
      [120, 0],
      [120, 100],
      [0, 100],
    ],
  },
  {
    id: 'sample-south',
    name: 'South field',
    description: 'Maize',
    corners: [
      [120, 0],
      [200, 0],
      [200, 100],
      [120, 100],
    ],
  },
  {
    id: 'sample-pond',
    name: 'Pond meadow',
    description: 'Wet grassland',
    corners: [
      [200, 100],
      [260, 100],
      [260, 220],
      [200, 220],
    ],
  },
  {
    id: 'sample-orchard',
    name: 'Orchard',
    description: 'Apple trees, L-shaped',
    corners: [
      [200, 0],
      [320, 0],
      [320, 220],
      [260, 220],
      [260, 100],
      [200, 100],
    ],
  },
];

export const SAMPLE_NAME = 'Sample farm';

export function sampleValue(): ParcelEditorValue {
  const features = FIELDS.map((field): ParcelFeature => {
    const ring = field.corners.map(([x, y]) => [ORIGIN_X_MM + x * 1000, ORIGIN_Y_MM + y * 1000]);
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
