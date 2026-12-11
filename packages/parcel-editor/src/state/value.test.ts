import { GRID, toGeoJson } from '@kristofsbe/parcel-geom';
import fc from 'fast-check';
import { describe, expect, test } from 'vite-plus/test';
import { createEditorState, reduce } from './reduce.ts';
import { lField, line, m, parcel, polygon, rect, run, stateWith } from './test/fixtures.ts';
import type { EditorDocument, Parcel } from './types.ts';
import { documentsEqual } from './document.ts';
import { EMPTY_VALUE, fromValue, toValue } from './value.ts';

function roundTrip(doc: EditorDocument): void {
  const value = toValue({ document: doc });
  const json = JSON.parse(JSON.stringify(value)) as unknown;
  const back = fromValue(json);
  if (!back.ok) throw new Error(`${back.reason}: ${back.detail}`);
  expect(back.document).toEqual(doc);
  expect(toValue(back)).toEqual(value);
}

describe('value adapter', () => {
  test('empty and example documents round-trip exactly through JSON', () => {
    expect(toValue(createEditorState())).toEqual(EMPTY_VALUE);
    const s = run(
      stateWith(parcel('a', rect(0, 0, 50.001, 40.0005), 'West'), parcel('l', lField(80, 0), 'L')),
      { type: 'cut', parcelId: 'a', line: line(m(20, -5), m(51, 30)) },
      { type: 'setDeclaredArea', parcelId: 'l', areaMm2: 6_400_000_000 },
      { type: 'setDescription', parcelId: 'l', description: 'Pasture, "north" side' },
    );
    roundTrip(s.document);
    const f = toValue(s).features.find((x) => x.id === 'p100');
    expect(f?.properties).toEqual({
      name: 'West.1',
      description: '',
      parentId: 'a',
      declaredAreaMm2: null,
    });
    expect(f?.geometry.type).toBe('Polygon');
  });

  test('invalid values are refused with a reason', () => {
    const good = toValue(
      stateWith(parcel('a', rect(0, 0, 50, 40)), parcel('b', rect(50, 0, 100, 40))),
    );
    expect(fromValue(null)).toMatchObject({ ok: false, reason: 'value-invalid' });
    expect(fromValue({ type: 'FeatureCollection' })).toMatchObject({
      ok: false,
      reason: 'value-invalid',
    });
    const dup = { ...good, features: [good.features[0], good.features[0]] };
    expect(fromValue(dup)).toMatchObject({ ok: false, reason: 'duplicate-parcel-id' });
    const overlapping = {
      ...good,
      features: [
        good.features[0],
        { ...good.features[1], geometry: toGeoJson(rect(40, 0, 100, 40)) },
      ],
    };
    expect(fromValue(overlapping)).toMatchObject({ ok: false, reason: 'set-overlap' });
    const holes = {
      ...good,
      features: [{ ...good.features[0], geometry: { type: 'Polygon', coordinates: [[], []] } }],
    };
    expect(fromValue(holes)).toMatchObject({ ok: false, reason: 'holes-not-supported' });
    const tiny = {
      ...good,
      features: [{ ...good.features[0], geometry: toGeoJson(rect(0, 0, 0.5, 0.5)) }],
    };
    expect(fromValue(tiny)).toMatchObject({ ok: false, reason: 'below-minimum-area' });
    for (const id of [null, '', true, Number.NaN, Number.POSITIVE_INFINITY]) {
      const badId = { ...good, features: [{ ...good.features[0], id }] };
      expect(fromValue(badId)).toMatchObject({ ok: false, reason: 'value-invalid' });
    }
  });

  test('numeric feature ids (RFC 7946) load as their JavaScript string form', () => {
    const good = toValue(
      stateWith(parcel('1', rect(0, 0, 50, 40)), parcel('2.5', rect(50, 0, 100, 40))),
    );
    const numeric = {
      ...good,
      features: good.features.map((f, i) => ({ ...f, id: [1, 2.5][i] })),
    };
    const back = fromValue(JSON.parse(JSON.stringify(numeric)));
    if (!back.ok) throw new Error(back.detail);
    expect(back.document.parcels.map((p) => p.id)).toEqual(['1', '2.5']);
    // The value the editor reports (string ids) describes the same document.
    const again = fromValue(toValue(back));
    if (!again.ok) throw new Error(again.detail);
    expect(documentsEqual(again.document, back.document)).toBe(true);
    expect(fromValue({ ...good, features: [{ ...good.features[0], id: 0 }] })).toMatchObject({
      ok: true,
      document: { parcels: [{ id: '0' }] },
    });
    // 1 and "1" are the same id.
    const clash = { ...good, features: [good.features[0], { ...good.features[1], id: 1 }] };
    expect(fromValue(clash)).toMatchObject({ ok: false, reason: 'duplicate-parcel-id' });
  });

  test('a blank name is refused like a blank name typed in the editor', () => {
    const good = toValue(stateWith(parcel('a', rect(0, 0, 50, 40), 'Field')));
    const named = (name: string) => ({
      ...good,
      features: [{ ...good.features[0], properties: { ...good.features[0]?.properties, name } }],
    });
    for (const name of ['', ' ', '\t\n']) {
      expect(fromValue(named(name))).toMatchObject({ ok: false, reason: 'invalid-name' });
    }
    // Names are kept as given, surrounding spaces included.
    expect(fromValue(named(' Field '))).toMatchObject({
      ok: true,
      document: { parcels: [{ name: ' Field ' }] },
    });
    const blank: EditorDocument = { parcels: [parcel('a', rect(0, 0, 50, 40), '')] };
    const r = reduce(createEditorState(), { type: 'load', document: blank });
    expect(r.outcome).toMatchObject({ ok: false, reason: 'invalid-name' });
  });

  test('load replaces the document and clears history; a bad document is refused', () => {
    const s0 = run(stateWith(parcel('a', rect(0, 0, 50, 40))), {
      type: 'rename',
      parcelId: 'a',
      name: 'X',
    });
    const doc = fromValue(toValue(stateWith(parcel('b', rect(0, 0, 10, 10)))));
    if (!doc.ok) throw new Error('bad');
    const loaded = run(s0, { type: 'load', document: doc.document });
    expect(loaded.history).toEqual({ past: [], future: [] });
    expect(loaded.document).toBe(doc.document);
    const bad: EditorDocument = {
      parcels: [parcel('a', rect(0, 0, 50, 40)), parcel('a', rect(60, 0, 70, 40))],
    };
    const r = reduce(s0, { type: 'load', document: bad });
    expect(r.state).toBe(s0);
    expect(r.outcome).toMatchObject({ ok: false, reason: 'duplicate-parcel-id' });
  });

  test('property: documents built by cuts anywhere in the grid extent round-trip exactly', () => {
    const cut = fc.tuple(
      fc.nat({ max: 100 }),
      fc.double({ min: 0.1, max: 0.9, noNaN: true }),
      fc.integer({ min: 0, max: 179 }),
    );
    fc.assert(
      fc.property(
        fc.integer({ min: GRID.extent.minX, max: GRID.extent.maxX - 200_000 }),
        fc.integer({ min: GRID.extent.minY, max: GRID.extent.maxY - 100_000 }),
        fc.array(cut, { maxLength: 4 }),
        fc.option(fc.integer({ min: 1, max: 9_000_000_000 }), { nil: undefined }),
        (x0, y0, cuts, declared) => {
          const field = polygon([
            [x0, y0],
            [x0 + 200_000, y0],
            [x0 + 200_000, y0 + 100_000],
            [x0, y0 + 100_000],
          ]);
          let s = stateWith({
            ...parcel('f', field, 'Field'),
            ...(declared ? { declaredAreaMm2: declared } : {}),
          });
          for (const [pick, f, a] of cuts) {
            const ps = s.document.parcels;
            const target = ps[pick % ps.length] as Parcel;
            const ring = target.polygon.ring;
            const xs = ring.map((p) => p[0]);
            const ys = ring.map((p) => p[1]);
            const cx = Math.round(Math.min(...xs) + (Math.max(...xs) - Math.min(...xs)) * f);
            const cy = Math.round((Math.min(...ys) + Math.max(...ys)) / 2);
            const rad = (a * Math.PI) / 180;
            const d = 300_000;
            const l = line(
              [cx - Math.round(Math.cos(rad) * d), cy - Math.round(Math.sin(rad) * d)],
              [cx + Math.round(Math.cos(rad) * d), cy + Math.round(Math.sin(rad) * d)],
            );
            s = reduce(s, { type: 'cut', parcelId: target.id, line: l }).state;
          }
          roundTrip(s.document);
        },
      ),
    );
  });
});
