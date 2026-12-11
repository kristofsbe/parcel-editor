import './styles.css';
import { fromGrid } from '@kristofsbe/parcel-geom';
import { startTransition, useState } from 'react';
import { afterEach, describe, expect, test, vi } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser/context';
import { ParcelEditor } from './ParcelEditor.tsx';
import { liveTerraDrawCount } from './map/terraDraw.ts';
import { liveMapCount } from './map/useMapLibre.ts';
import type { ParcelEditorValue } from './state/index.ts';
import { lField, m, parcel, rect } from './state/test/fixtures.ts';
import { centreOn, renderEditor, renderUi, valueOf, type EditorHarness } from './test/editor.tsx';

let ui: EditorHarness | undefined;
afterEach(() => {
  ui?.unmount();
  ui = undefined;
});

const field = parcel('f', rect(0, 0, 100, 40), 'Field');
const fieldValue = valueOf(field);
const fieldView = { center: centreOn(m(50, 20)), zoom: 17 };
const lView = { center: centreOn(m(50, 50)), zoom: 17 };

/** Pointer events that would mean a drag: a move with a button held, or HTML drag and drop. */
function watchDrags(target: EventTarget) {
  let drags = 0;
  const onMove = (e: Event) => {
    if ((e as MouseEvent).buttons !== 0) drags += 1;
  };
  const onDrag = () => (drags += 1);
  target.addEventListener('pointermove', onMove, true);
  target.addEventListener('mousemove', onMove, true);
  target.addEventListener('dragstart', onDrag, true);
  return () => drags;
}

const parcelNames = (host: HTMLElement): string[] =>
  [...host.querySelectorAll<HTMLInputElement>('input[id*="-name-"]')].map((i) => i.value);

describe('ParcelEditor: click only', () => {
  test('draw with clicks, bent cut with clicks and live preview, undo and redo; no drag events', async () => {
    ui = await renderEditor();
    const { canvas, status, host } = ui;
    const drags = watchDrags(document);
    await userEvent.click(page.getByRole('radio', { name: 'Draw a parcel' }));
    const corners: [number, number][] = [
      [150, 80],
      [450, 90],
      [440, 300],
      [160, 310],
    ];
    for (const [x, y] of corners) await userEvent.click(canvas, { position: { x, y } });
    await vi.waitFor(() => expect(status()).toBe('Corner 4 placed.'));
    // A click on the first corner closes the shape.
    await userEvent.click(canvas, { position: { x: 150, y: 80 } });
    await vi.waitFor(() => expect(status()).toMatch(/^Parcel 1 created, [\d.,]+ (m²|ha)\.$/));
    expect(parcelNames(host)).toEqual(['Parcel 1']);
    expect((await ui.source('parcels')).features).toHaveLength(1);

    await userEvent.click(page.getByRole('radio', { name: 'Cut line' }));
    await userEvent.click(canvas, { position: { x: 300, y: 40 } });
    await vi.waitFor(() => expect(status()).toBe('Cut point 1 placed.'));
    // Interior bend point: live preview reports endpoint inside.
    await userEvent.click(canvas, { position: { x: 340, y: 200 } });
    await vi.waitFor(() =>
      expect(status()).toMatch(/^Cut point 2 placed\. Cannot finish yet:/),
    );
    expect((await ui.source('preview')).features).toHaveLength(0);
    // Exit point outside: live preview shows 2 pieces before finishing!
    await userEvent.click(canvas, { position: { x: 280, y: 360 } });
    await vi.waitFor(() => expect(status()).toMatch(/^Cut point 3 placed\. Preview: 2 pieces \(/));
    await vi.waitFor(async () => expect((await ui?.source('preview'))?.features).toHaveLength(2));
    // Click on the last point again finishes the bent cut.
    await userEvent.click(canvas, { position: { x: 280, y: 360 } });
    await vi.waitFor(() => expect(status()).toMatch(/^Parcel 1 split into 2 pieces: Parcel 1\.1/));
    expect(parcelNames(host)).toEqual(['Parcel 1.1', 'Parcel 1.2']);
    await vi.waitFor(async () => expect((await ui?.source('parcels'))?.features).toHaveLength(2));

    await userEvent.click(page.getByRole('button', { name: 'Undo' }));
    await vi.waitFor(() => expect(status()).toBe('Undone.'));
    expect(parcelNames(host)).toEqual(['Parcel 1']);
    await userEvent.click(page.getByRole('button', { name: 'Redo' }));
    await vi.waitFor(() => expect(status()).toBe('Redone.'));
    expect(parcelNames(host)).toEqual(['Parcel 1.1', 'Parcel 1.2']);
    expect(drags()).toBe(0);
  });

  test('bent cut can be finished with Enter or the Finish line button', async () => {
    ui = await renderEditor({ defaultValue: fieldValue }, fieldView);
    const { canvas, pixel, status, host } = ui;
    await userEvent.click(page.getByRole('button', { name: 'Select Field' }));
    await userEvent.click(page.getByRole('radio', { name: 'Cut line' }));
    await userEvent.click(canvas, { position: pixel(m(50, -5)) });
    await userEvent.click(canvas, { position: pixel(m(60, 20)) });
    await userEvent.click(canvas, { position: pixel(m(50, 45)) });
    await vi.waitFor(() => expect(status()).toMatch(/^Cut point 3 placed\. Preview: 2 pieces/));
    // Focus map canvas and press Enter to finish.
    canvas.focus();
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(status()).toMatch(/^Field split into 2 pieces:/));
    expect(parcelNames(host)).toEqual(['Field.1', 'Field.2']);

    // Undo and finish via the Finish line button instead.
    await userEvent.click(page.getByRole('button', { name: 'Undo' }));
    await vi.waitFor(() => expect(status()).toBe('Undone.'));
    await userEvent.click(page.getByRole('button', { name: 'Select Field' }));
    await userEvent.click(page.getByRole('radio', { name: 'Cut line' }));
    await userEvent.click(canvas, { position: pixel(m(50, -5)) });
    await userEvent.click(canvas, { position: pixel(m(40, 20)) });
    await userEvent.click(canvas, { position: pixel(m(50, 45)) });
    await vi.waitFor(() => expect(status()).toMatch(/^Cut point 3 placed\. Preview: 2 pieces/));
    await userEvent.click(page.getByRole('button', { name: 'Finish line' }));
    await vi.waitFor(() => expect(status()).toMatch(/^Field split into 2 pieces:/));
    expect(parcelNames(host)).toEqual(['Field.1', 'Field.2']);
  });

  test('a map click selects a parcel; a click outside clears the selection', async () => {
    ui = await renderEditor({ defaultValue: fieldValue }, fieldView);
    const inside = ui.pixel(m(50, 20));
    await userEvent.click(ui.canvas, { position: inside });
    await vi.waitFor(() => expect(ui?.status()).toMatch(/^Field selected, 4,000 m²\.$/));
    expect(page.getByRole('heading', { name: 'Selected: Field' }).query()).not.toBeNull();
    await userEvent.click(ui.canvas, { position: ui.pixel(m(50, 70)) });
    await vi.waitFor(() => expect(ui?.status()).toBe('Selection cleared.'));
  });

  test('a corner click near an existing corner snaps to it', async () => {
    ui = await renderEditor({ defaultValue: fieldValue }, fieldView);
    await userEvent.click(page.getByRole('radio', { name: 'Draw a parcel' }));
    const near = ui.pixel(m(101, 41));
    await userEvent.click(ui.canvas, { position: near });
    await vi.waitFor(() => expect(ui?.status()).toBe('Corner 1 placed. Snapped to a corner.'));
    expect(ui.host.textContent).toContain('Corner 1: east 650100.000 m, north 670040.000 m');
  });

  test('an L-shaped field refuses a cut that would make three pieces, and says why', async () => {
    const l = parcel('l', lField(), 'L field');
    ui = await renderEditor({ defaultValue: valueOf(l) }, lView);
    await userEvent.click(ui.canvas, { position: ui.pixel(m(20, 20)) });
    await vi.waitFor(() => expect(ui?.status()).toMatch(/^L field selected/));
    await userEvent.click(page.getByRole('radio', { name: 'Cut line' }));
    // x + y = 130 m runs through both arms and across the missing corner.
    await userEvent.click(ui.canvas, { position: ui.pixel(m(20, 110)) });
    await userEvent.click(ui.canvas, { position: ui.pixel(m(110, 20)) });
    await userEvent.click(ui.canvas, { position: ui.pixel(m(110, 20)) });
    await vi.waitFor(() =>
      expect(ui?.alert()).toBe(
        'Cut line refused: the line crosses the parcel boundary more than twice and would make more than two pieces.',
      ),
    );
    expect(ui.host.querySelector('[role="alert"]')?.textContent).toContain('more than twice');
    expect(parcelNames(ui.host)).toEqual(['L field']);
  });

  test('self-intersecting and re-entering cut lines are refused inline and announced', async () => {
    ui = await renderEditor({ defaultValue: fieldValue }, fieldView);
    await userEvent.click(page.getByRole('button', { name: 'Select Field' }));
    await userEvent.click(page.getByRole('radio', { name: 'Cut line' }));
    const { canvas, pixel } = ui;

    // Self-intersecting bowtie polyline.
    for (const pt of [m(20, -10), m(80, 30), m(20, 30), m(80, -10)]) {
      await userEvent.click(canvas, { position: pixel(pt) });
    }
    await userEvent.click(page.getByRole('button', { name: 'Finish line' }));
    const selfText = 'Cut line refused: the cut line crosses or touches itself.';
    await vi.waitFor(() => expect(ui?.alert()).toBe(selfText));
    expect(page.getByRole('region', { name: 'Cut line for Field' }).element().textContent).toContain(
      selfText,
    );

    // Clear and try a re-entering polyline (goes through, exits, re-enters).
    await userEvent.click(page.getByRole('button', { name: 'Cancel cut' }));
    for (const pt of [m(20, -10), m(20, 50), m(60, 50), m(60, -10)]) {
      await userEvent.click(canvas, { position: pixel(pt) });
    }
    await userEvent.click(page.getByRole('button', { name: 'Finish line' }));
    const reenterText =
      'Cut line refused: the cut line leaves the parcel and comes back, or touches the edge from inside, and would make more than two pieces.';
    await vi.waitFor(() => expect(ui?.alert()).toBe(reenterText));
    expect(page.getByRole('region', { name: 'Cut line for Field' }).element().textContent).toContain(
      reenterText,
    );
    expect(parcelNames(ui.host)).toEqual(['Field']);
  });
});

async function typePlanPolyline(pts: readonly (readonly [number, number])[]): Promise<void> {
  for (const [x, y] of pts) {
    await userEvent.fill(page.getByLabelText('East (m)', { exact: true }), (x / 1000).toFixed(3));
    await userEvent.fill(page.getByLabelText('North (m)', { exact: true }), (y / 1000).toFixed(3));
    await userEvent.click(page.getByRole('button', { name: 'Add point', exact: true }));
  }
  await userEvent.click(page.getByRole('button', { name: 'Finish line', exact: true }));
}

describe('ParcelEditor: split plan and divide', () => {
  test('three crossing polylines typed in the plan: preview with areas, apply as one step', async () => {
    ui = await renderEditor({ defaultValue: fieldValue }, fieldView);
    await userEvent.click(page.getByRole('button', { name: 'Select Field' }));
    await userEvent.click(page.getByRole('button', { name: 'Start split plan' }));
    await vi.waitFor(() => expect(ui?.status()).toBe('Split plan for Field. Add cut lines.'));
    expect(document.activeElement?.textContent).toBe('Split plan for Field');

    const lines = [
      [m(-1, -1), m(50, 18), m(101, 41)],
      [m(-1, 41), m(101, -1)],
      [m(30, -1), m(30, 41)],
    ];
    for (const pts of lines) {
      await typePlanPolyline(pts);
    }
    await vi.waitFor(() => expect(ui?.status()).toMatch(/^Split plan: 3 lines, 7 pieces: /));
    // Committed plan line points are editable in place.
    await userEvent.click(page.getByText('Edit points').first());
    const bendNorth = page.getByLabelText('North of line 1 point 2 in metres');
    await userEvent.fill(bendNorth, '670022.000');
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(ui?.status()).toMatch(/^Split plan: 3 lines, 7 pieces: /));
    const preview = ui.host.textContent ?? '';
    expect(preview).toContain('Piece 7:');
    // Lines and preview pieces are on the map too.
    expect((await ui.source('lines')).features).toHaveLength(3);
    expect((await ui.source('preview')).features).toHaveLength(7);

    await userEvent.click(page.getByRole('button', { name: 'Apply split plan' }));
    await vi.waitFor(() => expect(ui?.status()).toMatch(/^Field split into 7 pieces: Field\.1, /));
    expect(parcelNames(ui.host)).toHaveLength(7);
    // Focus is on the first piece's name, ready to rename it.
    expect((document.activeElement as HTMLInputElement).value).toBe('Field.1');
    await userEvent.click(page.getByRole('button', { name: 'Undo' }));
    await vi.waitFor(() => expect(parcelNames(ui!.host)).toEqual(['Field']));
  });

  test('divide into 4 equal parts: preview, then apply', async () => {
    ui = await renderEditor({ defaultValue: fieldValue }, fieldView);
    await userEvent.click(page.getByRole('button', { name: 'Select Field' }));
    await userEvent.click(page.getByRole('radio', { name: 'Equal parts' }));
    await userEvent.fill(page.getByLabelText('Number of parts'), '4');
    await userEvent.click(page.getByRole('button', { name: 'Preview divide' }));
    await vi.waitFor(() =>
      expect(ui?.status()).toBe(
        'Divide preview for Field: 4 pieces: 1,000 m², 1,000 m², 1,000 m², 1,000 m².',
      ),
    );
    expect((await ui.source('preview')).features).toHaveLength(4);
    await userEvent.click(page.getByRole('button', { name: 'Apply divide' }));
    await vi.waitFor(() =>
      expect(ui?.status()).toBe(
        'Field split into 4 pieces: Field.1, 1,000 m²; Field.2, 1,000 m²; Field.3, 1,000 m²; Field.4, 1,000 m².',
      ),
    );
    expect(parcelNames(ui.host)).toEqual(['Field.1', 'Field.2', 'Field.3', 'Field.4']);
  });

  test('split off 2,500 m²', async () => {
    ui = await renderEditor({ defaultValue: fieldValue }, fieldView);
    await userEvent.click(page.getByRole('button', { name: 'Select Field' }));
    await userEvent.click(page.getByRole('radio', { name: 'Split off an area' }));
    await userEvent.fill(page.getByLabelText('Area to split off (m²)'), '2500');
    await userEvent.click(page.getByRole('button', { name: 'Preview divide' }));
    await vi.waitFor(() =>
      expect(ui?.status()).toBe('Divide preview for Field: 2 pieces: 2,500 m², 1,500 m².'),
    );
  });

  test('a plan line through both arms of an L-shaped field is refused inline and announced', async () => {
    const l = parcel('l', lField(), 'L field');
    ui = await renderEditor({ defaultValue: valueOf(l) }, lView);
    await userEvent.click(page.getByRole('button', { name: 'Select L field' }));
    await userEvent.click(page.getByRole('button', { name: 'Start split plan' }));
    await typePlanPolyline([m(20, 110), m(110, 20)]);
    const text =
      'Cut line refused (line 1): the line crosses the parcel boundary more than twice and would make more than two pieces.';
    await vi.waitFor(() => expect(ui?.alert()).toBe(text));
    const section = page.getByRole('region', { name: 'Split plan for L field' }).element();
    expect(section.textContent).toContain(text);
  });
});

describe('ParcelEditor: controlled value and forms', () => {
  test('controlled round trip: onChange reports edits; a new value replaces the document', async () => {
    const seen: ParcelEditorValue[] = [];
    let setFromHost: (v: ParcelEditorValue) => void = () => undefined;
    function Host() {
      const [value, setValue] = useState(fieldValue);
      setFromHost = setValue;
      return (
        <ParcelEditor
          value={value}
          onChange={(v) => {
            seen.push(v);
            setValue(v);
          }}
          center={fieldView.center}
          zoom={fieldView.zoom}
        />
      );
    }
    ui = await renderUi(<Host />, fieldView);
    const name = page.getByLabelText('Name of Field');
    await userEvent.fill(name, 'North field');
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]?.features[0]?.properties.name).toBe('North field');
    // The echoed value keeps the history: undo still works.
    expect(
      page.getByRole('button', { name: 'Undo' }).element().getAttribute('aria-disabled'),
    ).toBeNull();

    const other = valueOf(parcel('g', rect(0, 0, 30, 30), 'Other'));
    startTransition(() => setFromHost(other));
    await vi.waitFor(() => expect(parcelNames(ui!.host)).toEqual(['Other']));
    expect(page.getByRole('button', { name: 'Undo' }).element().getAttribute('aria-disabled')).toBe(
      'true',
    );
    expect(seen).toHaveLength(1);
  });

  test('a host that ignores onChange: the editor keeps its edits and still reports them', async () => {
    const onChange = vi.fn();
    ui = await renderEditor({ value: fieldValue, onChange }, fieldView);
    await userEvent.fill(page.getByLabelText('Name of Field'), 'Kept');
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect(parcelNames(ui.host)).toEqual(['Kept']);
  });

  test('React 19 form action: the hidden input carries the GeoJSON value', async () => {
    const submitted: string[] = [];
    function Form() {
      return (
        <form
          action={(data: FormData) => {
            const value = data.get('parcels');
            submitted.push(typeof value === 'string' ? value : '');
          }}
        >
          <ParcelEditor
            name="parcels"
            defaultValue={fieldValue}
            center={fieldView.center}
            zoom={fieldView.zoom}
          />
          <button type="submit">Save</button>
        </form>
      );
    }
    ui = await renderUi(<Form />, fieldView);
    await userEvent.fill(page.getByLabelText('Name of Field'), 'Saved field');
    await userEvent.keyboard('{Tab}');
    await vi.waitFor(() => expect(parcelNames(ui!.host)).toEqual(['Saved field']));
    await userEvent.click(page.getByRole('button', { name: 'Save' }));
    await vi.waitFor(() => expect(submitted).toHaveLength(1));
    const value = JSON.parse(submitted[0] ?? '') as ParcelEditorValue;
    expect(value.type).toBe('FeatureCollection');
    expect(value.features[0]?.properties.name).toBe('Saved field');
    const ring = value.features[0]?.geometry.coordinates[0] ?? [];
    expect(ring).toContainEqual([...fromGrid(m(100, 40))]);
  });

  test('StrictMode: mount, unmount and mount again leave one map and no console errors', async () => {
    const errors = vi.spyOn(console, 'error');
    ui = await renderEditor({ defaultValue: fieldValue }, fieldView);
    expect(liveMapCount()).toBe(1);
    ui.unmount();
    ui = undefined;
    expect(liveMapCount()).toBe(0);
    expect(liveTerraDrawCount()).toBe(0);
    ui = await renderEditor({ defaultValue: fieldValue }, fieldView);
    expect(liveMapCount()).toBe(1);
    expect(liveTerraDrawCount()).toBe(1);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});
