import { fromGrid } from '@kristofsbe/parcel-geom';
import { describe, expect, test } from 'vite-plus/test';
import { line, m, parcel, rect, run, stateWith } from '../state/test/fixtures.ts';
import { mapData, parcelBounds } from './mapData.ts';

const field = parcel('f', rect(0, 0, 100, 40), 'Field');
const other = parcel('g', rect(100, 0, 130, 40), 'Other');

describe('mapData', () => {
  test('parcels carry selection; corners only for the selected parcel', () => {
    const s = run(stateWith(field, other), { type: 'select', parcelId: 'f' });
    const d = mapData(s);
    expect(d.parcels.features.map((f) => f.properties)).toEqual([
      { id: 'f', name: 'Field', selected: true, target: false },
      { id: 'g', name: 'Other', selected: false, target: false },
    ]);
    expect(d.corners.features).toHaveLength(4);
    const first = d.parcels.features[0]?.geometry;
    expect(first?.type).toBe('Polygon');
    if (first?.type === 'Polygon')
      expect(first.coordinates[0]?.[0]).toEqual([...fromGrid(m(0, 0))]);
  });

  test('a split plan shows its lines and preview pieces', () => {
    const s = run(
      stateWith(field),
      { type: 'startSplitPlan', parcelId: 'f' },
      { type: 'addPlanLine', line: line(m(50, -1), m(50, 41)) },
      { type: 'addPlanLine', line: line(m(-1, 20), m(101, 20)) },
    );
    const d = mapData(s);
    expect(d.lines.features).toHaveLength(2);
    expect(d.preview.features).toHaveLength(4);
    expect(d.parcels.features[0]?.properties['target']).toBe(true);
  });

  test('the drawing in progress: points and an outline from two points on', () => {
    const one = run(stateWith(), { type: 'placeCorner', point: m(0, 0) });
    expect(mapData(one).draft.features.map((f) => f.geometry.type)).toEqual(['Point']);
    const two = run(one, { type: 'placeCorner', point: m(10, 0) });
    expect(mapData(two).draft.features.map((f) => f.geometry.type)).toEqual([
      'LineString',
      'Point',
      'Point',
    ]);
  });

  test('a cut line in progress shows its points, outline and live preview pieces', () => {
    const s1 = run(
      stateWith(field),
      { type: 'placeCutPoint', parcelId: 'f', point: m(50, -5) },
      { type: 'placeCutPoint', point: m(60, 20) },
    );
    const d1 = mapData(s1);
    expect(d1.draft.features.map((f) => f.geometry.type)).toEqual(['LineString', 'Point', 'Point']);
    expect(d1.draft.features[2]?.properties['last']).toBe(true);
    expect(d1.preview.features).toHaveLength(0);

    const s2 = run(s1, { type: 'placeCutPoint', point: m(50, 45) });
    const d2 = mapData(s2);
    expect(d2.draft.features).toHaveLength(4);
    expect(d2.preview.features).toHaveLength(2);
    expect(d2.parcels.features[0]?.properties['target']).toBe(true);
  });

  test('a split plan with a pending polyline shows the live combined preview', () => {
    const s = run(
      stateWith(field),
      { type: 'startSplitPlan', parcelId: 'f' },
      { type: 'addPlanLine', line: line(m(50, -5), m(50, 45)) },
      { type: 'placeCutPoint', point: m(-5, 20) },
      { type: 'placeCutPoint', point: m(50, 25) },
      { type: 'placeCutPoint', point: m(105, 20) },
    );
    const d = mapData(s);
    expect(d.lines.features).toHaveLength(1);
    expect(d.draft.features).toHaveLength(4);
    expect(d.preview.features).toHaveLength(4);
  });

  test('bounds cover all parcels; none without parcels', () => {
    expect(parcelBounds(stateWith())).toBeNull();
    const b = parcelBounds(stateWith(field, other));
    const corners = [m(0, 0), m(130, 0), m(130, 40), m(0, 40)].map((p) => fromGrid(p));
    expect(b).toEqual([
      [Math.min(...corners.map((c) => c[0])), Math.min(...corners.map((c) => c[1]))],
      [Math.max(...corners.map((c) => c[0])), Math.max(...corners.map((c) => c[1]))],
    ]);
  });
});
