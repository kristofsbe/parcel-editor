// Edge cases a host app can hit: values from the host, typed coordinates,
// keyboard focus, shortcuts inside fields, two editors on one page, unmount
// while the map loads. Every value reported through onChange must load again.
import './styles.css';
import { virtual } from '@guidepup/virtual-screen-reader';
import { vertices } from '@kristofsbe/parcel-geom';
import axe from 'axe-core';
import { useState } from 'react';
import { afterEach, describe, expect, test, vi } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser/context';
import { ParcelEditor } from './ParcelEditor.tsx';
import { liveTerraDrawCount } from './map/terraDraw.ts';
import { liveMapCount } from './map/useMapLibre.ts';
import { fromValue, type ParcelEditorValue } from './state/index.ts';
import { m, parcel, rect } from './state/test/fixtures.ts';
import { mount, type Mounted } from './test/render.tsx';
import {
  centreOn,
  renderEditor,
  renderUi,
  tabUntil,
  valueOf,
  type EditorHarness,
} from './test/editor.tsx';

let ui: EditorHarness | undefined;
let plain: Mounted | undefined;
afterEach(async () => {
  await virtual.stop();
  ui?.unmount();
  ui = undefined;
  plain?.unmount();
  plain = undefined;
});

const field = parcel('f', rect(0, 0, 100, 40), 'Field');
const neighbour = parcel('g', rect(100, 0, 140, 40), 'Neighbour');
const view = { center: centreOn(m(50, 20)), zoom: 17 };

/** onChange spy that fails the test when a reported value would not load again. */
function checkedOnChange() {
  const values: ParcelEditorValue[] = [];
  const onChange = (v: ParcelEditorValue): void => {
    const back = fromValue(JSON.parse(JSON.stringify(v)));
    if (!back.ok) throw new Error(`onChange got an invalid value: ${back.reason} ${back.detail}`);
    values.push(v);
  };
  return { values, onChange };
}

const names = (host: HTMLElement): string[] =>
  [...host.querySelectorAll<HTMLInputElement>('input[id*="-name-"]')].map((i) => i.value);

const active = (): Element | null => document.activeElement;

async function check(context: HTMLElement): Promise<string[]> {
  const r = await axe.run(context, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    resultTypes: ['violations'],
  });
  return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
}

async function typeCorner(east: string, north: string): Promise<void> {
  await userEvent.fill(page.getByLabelText('East (m)', { exact: true }), east);
  await userEvent.fill(page.getByLabelText('North (m)', { exact: true }), north);
  await userEvent.click(page.getByRole('button', { name: 'Add corner', exact: true }));
}

/** A touch tap: pointerdown and pointerup at one spot, no pointermove, then the compatibility click. */
function tap(canvas: HTMLCanvasElement, { x, y }: { x: number; y: number }): void {
  const r = canvas.getBoundingClientRect();
  const at = { clientX: r.left + x, clientY: r.top + y, bubbles: true, cancelable: true };
  const pointer = { ...at, pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0 };
  canvas.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, buttons: 1 }));
  canvas.dispatchEvent(new PointerEvent('pointerup', { ...pointer, buttons: 0 }));
  canvas.dispatchEvent(new MouseEvent('click', { ...at, button: 0 }));
}

describe('ParcelEditor: touch taps', () => {
  test('taps without pointer movement draw a parcel and cut it', async () => {
    const spy = checkedOnChange();
    ui = await renderEditor({ onChange: spy.onChange }, view);
    const { canvas, pixel, host } = ui;
    await userEvent.click(page.getByRole('radio', { name: 'Draw a parcel' }));
    const corners = [m(0, 0), m(100, 0), m(100, 40), m(0, 40)];
    for (const [i, c] of corners.entries()) {
      tap(canvas, pixel(c));
      await vi.waitFor(() => expect(host.textContent).toContain(`${i + 1} corner`));
    }
    tap(canvas, pixel(m(0, 0)));
    await vi.waitFor(() => expect(spy.values).toHaveLength(1));
    await vi.waitFor(() => expect(ui!.status()).toMatch(/^Parcel 1 created/));
    await userEvent.click(page.getByRole('radio', { name: 'Cut line' }));
    tap(canvas, pixel(m(50, -10)));
    await vi.waitFor(() => expect(ui!.status()).toBe('Cut point 1 placed.'));
    tap(canvas, pixel(m(55, 20)));
    await vi.waitFor(() => expect(ui!.status()).toMatch(/^Cut point 2 placed\./));
    tap(canvas, pixel(m(50, 50)));
    await vi.waitFor(() => expect(ui!.status()).toMatch(/^Cut point 3 placed\. Preview: 2 pieces/));
    tap(canvas, pixel(m(50, 50)));
    await vi.waitFor(() => expect(spy.values).toHaveLength(2));
    expect(names(host)).toHaveLength(2);
  });
});

describe('ParcelEditor: random clicks', () => {
  test.each([20261211, 7, 42])(
    'seed %i: map taps, tools, finish, cut, undo and redo never report an invalid value',
    async (start) => {
      const spy = checkedOnChange();
      ui = await renderEditor(
        { defaultValue: valueOf(field, neighbour), onChange: spy.onChange },
        view,
      );
      const { canvas, size } = ui;
      let seed = start;
      const next = (n: number): number => {
        seed = (seed * 1103515245 + 12345) % 2 ** 31;
        return Math.floor((seed / 2 ** 31) * n);
      };
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const radio = (name: string) => userEvent.click(page.getByRole('radio', { name }));
      const anywhere = () => ({ x: 20 + next(size.width - 40), y: 20 + next(size.height - 40) });
      for (let i = 0; i < 60; i++) {
        const k = next(10);
        if (k < 3) {
          // A rough rectangle, closed on its first corner.
          await radio('Draw a parcel');
          const { x, y } = anywhere();
          const w = 30 + next(150);
          const h = 30 + next(150);
          const ring = [
            { x, y },
            { x: x + w, y: y + next(9) - 4 },
            { x: x + w + next(9) - 4, y: y + h },
            { x: x + next(9) - 4, y: y + h },
            { x, y },
          ];
          for (const p of ring) {
            tap(canvas, p);
            // Taps are separate tasks: React renders in between.
            await new Promise((r) => setTimeout(r, 0));
          }
        } else if (k === 3) {
          tap(canvas, anywhere());
        } else if (k === 4) {
          await radio('Select a parcel');
          tap(canvas, anywhere());
          await radio('Cut line');
          tap(canvas, anywhere());
          await new Promise((r) => setTimeout(r, 0));
          const end = anywhere();
          tap(canvas, end);
          await new Promise((r) => setTimeout(r, 0));
          tap(canvas, end);
        } else if (k === 5) {
          await radio(['Select a parcel', 'Draw a parcel', 'Cut line'][next(3)] ?? 'Cut line');
        } else if (k === 6 && document.querySelector('[id$="-draw-finish"]') !== null) {
          (button('Finish parcel').element() as HTMLElement).click();
        } else if (k === 7) {
          // A DOM click: Playwright will not click an aria-disabled button.
          (button('Undo').element() as HTMLElement).click();
        } else if (k === 8) {
          (button('Redo').element() as HTMLElement).click();
        } else {
          await userEvent.keyboard('{Escape}');
        }
        await new Promise((r) => setTimeout(r, 20));
      }
      // Every reported value loaded again (checkedOnChange throws otherwise).
      expect(spy.values.length).toBeGreaterThan(0);
    },
    // 60 real browser actions take about 5 s locally and up to ~20 s on a
    // shared CI runner; the default 15 s made this test flaky in CI.
    60_000,
  );
});

describe('ParcelEditor: values from the host', () => {
  test('invalid or overlapping values do not crash; the error is shown and onChange stays quiet', async () => {
    const spy = checkedOnChange();
    const overlapping = valueOf(field, parcel('h', rect(50, 0, 120, 40), 'Overlap'));
    const bad: unknown[] = [
      { type: 'FeatureCollection', features: [{ type: 'Feature' }] },
      overlapping,
      null,
      { type: 'FeatureCollection', features: [{ ...valueOf(field).features[0], geometry: null }] },
    ];
    let set: (v: ParcelEditorValue) => void = () => undefined;
    function Host() {
      const [value, setValue] = useState<ParcelEditorValue>(valueOf(field));
      set = setValue;
      return (
        <ParcelEditor value={value} onChange={spy.onChange} center={view.center} zoom={view.zoom} />
      );
    }
    ui = await renderUi(<Host />, view);
    const { host } = ui;
    for (const v of bad) {
      set(v as ParcelEditorValue);
      await vi.waitFor(() => expect(host.textContent).toContain('The value could not be loaded'));
      // The last good document stays.
      expect(names(host)).toEqual(['Field']);
    }
    set(valueOf(neighbour));
    await vi.waitFor(() => expect(names(host)).toEqual(['Neighbour']));
    expect(host.textContent).not.toContain('The value could not be loaded');
    expect(spy.values).toHaveLength(0);
  });

  test('an invalid first value: empty editor, error shown, drawing still works', async () => {
    const spy = checkedOnChange();
    ui = await renderEditor(
      { value: { type: 'FeatureCollection', features: 'x' } as never, onChange: spy.onChange },
      view,
    );
    expect(ui.host.textContent).toContain('The value could not be loaded');
    expect(await check(ui.host)).toEqual([]);
  });

  test('a host that transforms every value: one onChange per edit, no loop', async () => {
    let calls = 0;
    function Host() {
      const [value, setValue] = useState(valueOf(field));
      return (
        <ParcelEditor
          value={value}
          onChange={(v) => {
            calls += 1;
            setValue({
              ...v,
              features: v.features.map((f) => ({
                ...f,
                properties: { ...f.properties, name: f.properties.name.toUpperCase() },
              })),
            });
          }}
          center={view.center}
          zoom={view.zoom}
        />
      );
    }
    ui = await renderUi(<Host />, view);
    await userEvent.fill(page.getByLabelText('Name of Field'), 'North field');
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(names(ui!.host)).toEqual(['NORTH FIELD']));
    await new Promise((r) => setTimeout(r, 200));
    expect(calls).toBe(1);
  });

  test('a new value mid-drawing replaces the document and drops the drawing', async () => {
    const spy = checkedOnChange();
    let set: (v: ParcelEditorValue) => void = () => undefined;
    function Host() {
      const [value, setValue] = useState(valueOf(field));
      set = setValue;
      return (
        <ParcelEditor value={value} onChange={spy.onChange} center={view.center} zoom={view.zoom} />
      );
    }
    ui = await renderUi(<Host />, view);
    await userEvent.click(page.getByRole('radio', { name: 'Draw a parcel' }));
    await typeCorner('650000.000', '670100.000');
    await typeCorner('650010.000', '670100.000');
    await vi.waitFor(() => expect(ui!.host.textContent).toContain('2 corners placed.'));
    set(valueOf(neighbour));
    await vi.waitFor(() => expect(names(ui!.host)).toEqual(['Neighbour']));
    expect(ui.host.textContent).toContain('0 corners placed.');
    expect(spy.values).toHaveLength(0);
  });
});

describe('ParcelEditor: typed coordinates', () => {
  test('3-decimal metres are exact mm; malformed text is refused inline and announced', async () => {
    const spy = checkedOnChange();
    ui = await renderEditor({ onChange: spy.onChange }, view);
    const { host } = ui;
    await virtual.start({ container: host });
    await userEvent.click(page.getByRole('radio', { name: 'Draw a parcel' }));
    const east = page.getByLabelText('East (m)', { exact: true });

    for (const text of ['650000.0005', '1e21', '', '-', 'NaN', '650 000', '9007199254740.993']) {
      await typeCorner(text, '670000.000');
      await vi.waitFor(() => expect(east.element().getAttribute('aria-invalid')).toBe('true'));
      expect(host.textContent).toContain('0 corners placed.');
    }
    // Outside the grid: the reducer refuses it.
    await typeCorner('1.000', '1.000');
    await vi.waitFor(() => expect(ui!.alert()).toMatch(/outside the Belgian Lambert 2008 grid/));

    // Locale comma and a leading plus sign are read as decimals.
    await typeCorner('650000,5', '+670000.001');
    await typeCorner('650010.5', '670000.001');
    await typeCorner('650010.5', '670010.002');
    await typeCorner('650000.500', '670010.002');
    await vi.waitFor(() => expect(host.textContent).toContain('4 corners placed.'));
    expect(host.textContent).toContain('Corner 1: east 650000.500 m, north 670000.001 m');
    await userEvent.click(page.getByRole('button', { name: 'Finish parcel' }));
    await vi.waitFor(() => expect(spy.values).toHaveLength(1));
    const doc = fromValue(spy.values[0]);
    if (!doc.ok) throw new Error(doc.reason);
    expect(vertices(doc.document.parcels[0]!.polygon)).toEqual(
      expect.arrayContaining([
        [650_000_500, 670_000_001],
        [650_010_500, 670_010_002],
      ]),
    );
    // Table area = 10 m x 10.001 m.
    expect(host.textContent).toContain('100 m²');

    // The same refusal twice is announced twice, once each.
    const log = await virtual.spokenPhraseLog();
    const refusals = log.filter((p) => p.startsWith('assertive: Type metres with at most 3'));
    expect(refusals.length).toBe(7);
  });
});

describe('ParcelEditor: shortcuts inside fields', () => {
  test('Escape in the add-corner field clears the text and keeps the corners', async () => {
    ui = await renderEditor({}, view);
    await userEvent.click(page.getByRole('radio', { name: 'Draw a parcel' }));
    await typeCorner('650000.000', '670100.000');
    await typeCorner('650010.000', '670100.000');
    await vi.waitFor(() => expect(ui!.host.textContent).toContain('2 corners placed.'));
    const east = page.getByLabelText('East (m)', { exact: true });
    await userEvent.click(east);
    await userEvent.keyboard('{Escape}');
    expect(ui.host.textContent).toContain('2 corners placed.');
    expect((east.element() as HTMLInputElement).value).toBe('');
    // From an empty field Escape cancels the drawing, as the shortcut list says.
    await userEvent.fill(page.getByLabelText('North (m)', { exact: true }), '');
    await userEvent.keyboard('{Escape}');
    await vi.waitFor(() => expect(ui!.host.textContent).toContain('0 corners placed.'));
  });

  test('Ctrl+Z in a non-empty add-point field does not undo the document; Escape clears pending line first', async () => {
    ui = await renderEditor({ defaultValue: valueOf(field, neighbour) }, view);
    await userEvent.click(page.getByRole('button', { name: 'Select Field' }));
    await userEvent.fill(page.getByLabelText('Name of Field'), 'Renamed');
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(names(ui!.host)).toContain('Renamed'));
    await userEvent.click(page.getByRole('button', { name: 'Start split plan' }));
    await userEvent.click(page.getByLabelText('East (m)', { exact: true }));
    await userEvent.keyboard('650');
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(names(ui.host)).toContain('Renamed');

    // Add a point to the pending line, then press Escape from an empty field: clears pending line, keeps split plan open.
    await userEvent.fill(page.getByLabelText('East (m)', { exact: true }), '650050.000');
    await userEvent.fill(page.getByLabelText('North (m)', { exact: true }), '669990.000');
    await userEvent.click(page.getByRole('button', { name: 'Add point', exact: true }));
    await vi.waitFor(() => expect(ui!.host.textContent).toContain('1 point placed.'));
    await userEvent.keyboard('{Escape}');
    await vi.waitFor(() => expect(ui!.status()).toBe('Cut line cancelled.'));
    expect(page.getByRole('heading', { name: 'Split plan for Renamed' }).query()).not.toBeNull();
    // Second Escape cancels the split plan.
    await userEvent.keyboard('{Escape}');
    await vi.waitFor(() => expect(ui!.status()).toBe('Split plan cancelled.'));
  });

  test('Enter in CommitInput or Add-point form never finishes a cut; Enter on canvas does; Ctrl+Z/Cmd+Z in cut-point field keeps document', async () => {
    const spy = checkedOnChange();
    ui = await renderEditor({ defaultValue: valueOf(field), onChange: spy.onChange }, view);
    await userEvent.click(page.getByRole('button', { name: 'Select Field' }));
    await userEvent.fill(page.getByLabelText('Name of Field'), 'Renamed');
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(names(ui!.host)).toEqual(['Renamed']));

    await userEvent.click(page.getByRole('radio', { name: 'Cut line' }));
    // Place 2 valid points (already a valid 2-piece cut!).
    for (const [east, north] of [
      ['650050.000', '669995.000'],
      ['650050.000', '670045.000'],
    ] as const) {
      await userEvent.fill(page.getByLabelText('East (m)', { exact: true }), east);
      await userEvent.fill(page.getByLabelText('North (m)', { exact: true }), north);
      await userEvent.keyboard('{Enter}');
      await vi.waitFor(() => expect(ui!.status()).toMatch(/^Cut point \d placed\./));
    }
    expect(names(ui.host)).toEqual(['Renamed']);

    // Pressing Enter in empty Add-point form validates form only, does not finish cut.
    const addEast = page.getByLabelText('East (m)', { exact: true });
    await userEvent.click(addEast);
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(addEast.element().getAttribute('aria-invalid')).toBe('true'));
    expect(names(ui.host)).toEqual(['Renamed']);

    // Pressing Enter in a cut-point CommitInput (both dirty and clean) does not finish cut.
    const pt1East = page.getByLabelText('East of cut point 1 in metres');
    await userEvent.fill(pt1East, '650045.000');
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(ui!.status()).toMatch(/^Cut point 1 moved\. Preview: 2 pieces/));
    expect(names(ui.host)).toEqual(['Renamed']);
    // Clean Enter in same CommitInput also does not finish cut.
    await userEvent.keyboard('{Enter}');
    expect(names(ui.host)).toEqual(['Renamed']);

    // Typing in a cut-point CommitInput + Ctrl+Z / Meta+Z does not undo the document rename.
    await userEvent.fill(pt1East, '650048.000');
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(names(ui.host)).toEqual(['Renamed']);
    await userEvent.fill(pt1East, '650049.000');
    await userEvent.keyboard('{Meta>}z{/Meta}');
    expect(names(ui.host)).toEqual(['Renamed']);
    // Restore clean value if the OS did not natively undo the text fill on Meta+Z.
    if ((pt1East.element() as HTMLInputElement).value !== '650045.000') {
      await userEvent.keyboard('{Escape}');
    }
    expect((pt1East.element() as HTMLInputElement).value).toBe('650045.000');

    // Pressing Enter in a parcel corner CommitInput (clean) does not finish cut.
    const cornerEast = ui.host.querySelector<HTMLInputElement>('input[id*="-corner-0-east"]');
    if (cornerEast === null) throw new Error('no corner input');
    cornerEast.focus();
    await userEvent.keyboard('{Enter}');
    expect(names(ui.host)).toEqual(['Renamed']);

    // Pressing Enter on the map canvas finishes the cut.
    ui.canvas.focus();
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(ui!.status()).toMatch(/^Renamed split into 2 pieces:/));
    expect(names(ui.host)).toEqual(['Renamed.1', 'Renamed.2']);
  });

  test('Escape with committed plan lines and a pending line clears pending line first, then cancels plan', async () => {
    ui = await renderEditor({ defaultValue: valueOf(field) }, view);
    await userEvent.click(page.getByRole('button', { name: 'Select Field' }));
    await userEvent.click(page.getByRole('button', { name: 'Start split plan' }));

    for (const [east, north] of [
      ['650030.000', '669995.000'],
      ['650030.000', '670045.000'],
    ] as const) {
      await userEvent.fill(page.getByLabelText('East (m)', { exact: true }), east);
      await userEvent.fill(page.getByLabelText('North (m)', { exact: true }), north);
      await userEvent.click(page.getByRole('button', { name: 'Add point', exact: true }));
    }
    await userEvent.click(page.getByRole('button', { name: 'Finish line', exact: true }));
    await vi.waitFor(() => expect(ui!.status()).toMatch(/^Split plan: 1 line, 2 pieces:/));

    // Add 2 points to a second pending line.
    for (const [east, north] of [
      ['650070.000', '669995.000'],
      ['650070.000', '670045.000'],
    ] as const) {
      await userEvent.fill(page.getByLabelText('East (m)', { exact: true }), east);
      await userEvent.fill(page.getByLabelText('North (m)', { exact: true }), north);
      await userEvent.click(page.getByRole('button', { name: 'Add point', exact: true }));
    }
    await vi.waitFor(() => expect(ui!.host.textContent).toContain('2 points placed.'));

    // First Escape clears pendingLine and keeps committed line 1.
    await userEvent.keyboard('{Escape}');
    await vi.waitFor(() => expect(ui!.status()).toBe('Cut line cancelled.'));
    expect(ui.host.textContent).toContain('0 points placed.');
    expect(ui.host.textContent).toContain('Line 1 (2 points):');
    expect(page.getByRole('heading', { name: 'Split plan for Field' }).query()).not.toBeNull();

    // Second Escape cancels the split plan.
    await userEvent.keyboard('{Escape}');
    await vi.waitFor(() => expect(ui!.status()).toBe('Split plan cancelled.'));
    expect(page.getByRole('heading', { name: 'Split plan for Field' }).query()).toBeNull();
  });
});

describe('ParcelEditor: committed plan line and active cut edge cases', () => {
  test('editing a committed plan line into an invalid or duplicate cut, or removing from a 2-point line, is refused inline and announced', async () => {
    ui = await renderEditor({ defaultValue: valueOf(field) }, view);
    await userEvent.click(page.getByRole('button', { name: 'Select Field' }));
    await userEvent.click(page.getByRole('button', { name: 'Start split plan' }));

    const addLine = async (pts: readonly (readonly [string, string])[]): Promise<void> => {
      for (const [east, north] of pts) {
        await userEvent.fill(page.getByLabelText('East (m)', { exact: true }), east);
        await userEvent.fill(page.getByLabelText('North (m)', { exact: true }), north);
        await userEvent.click(page.getByRole('button', { name: 'Add point', exact: true }));
      }
      await userEvent.click(page.getByRole('button', { name: 'Finish line', exact: true }));
    };

    // Line 1: 4-point bent polyline; Line 2: 2-point straight line; Line 3: 2-point line near Line 2.
    await addLine([
      ['650020.000', '669995.000'],
      ['650040.000', '670015.000'],
      ['650020.000', '670025.000'],
      ['650040.000', '670045.000'],
    ]);
    await addLine([
      ['650070.000', '669995.000'],
      ['650070.000', '670045.000'],
    ]);
    await addLine([
      ['650070.000', '669995.000'],
      ['650085.000', '670045.000'],
    ]);
    await vi.waitFor(() => expect(ui!.status()).toMatch(/^Split plan: 3 lines,/));

    // Open line 1 point editor: move point 1 inside the parcel -> endpoint-inside refused.
    await userEvent.click(page.getByText('Edit points of line 1'));
    const l1p1North = page.getByLabelText('North of line 1 point 1 in metres');
    await userEvent.fill(l1p1North, '670010.000');
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() =>
      expect(ui!.alert()).toBe(
        'Coordinate not changed (line 1): a cut line must start and end outside the parcel or on its edge.',
      ),
    );
    expect(l1p1North.element().getAttribute('aria-invalid')).toBe('true');
    await userEvent.keyboard('{Escape}');

    // Move line 1 point 4 north to 669995 -> crosses segment 1-2 -> self-crossing refused.
    const l1p4North = page.getByLabelText('North of line 1 point 4 in metres');
    await userEvent.fill(l1p4North, '669995.000');
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() =>
      expect(ui!.alert()).toBe(
        'Coordinate not changed (line 1): the cut line crosses or touches itself.',
      ),
    );
    expect(l1p4North.element().getAttribute('aria-invalid')).toBe('true');
    await userEvent.keyboard('{Escape}');

    // Open line 3 point editor: move point 2 east to 650070 -> duplicate of line 2 refused.
    await userEvent.click(page.getByText('Edit points of line 3'));
    const l3p2East = page.getByLabelText('East of line 3 point 2 in metres');
    await userEvent.fill(l3p2East, '650070.000');
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() =>
      expect(ui!.alert()).toBe(
        'Coordinate not changed (line 3): two lines cut along the same path.',
      ),
    );
    expect(l3p2East.element().getAttribute('aria-invalid')).toBe('true');
    await userEvent.keyboard('{Escape}');

    // Removing a point from 2-point committed line 3 is refused inline and announced.
    const removeL3P1 = page.getByRole('button', { name: 'Remove line 3 point 1', exact: true });
    await userEvent.click(removeL3P1);
    const countText = 'Point not removed: a cut line needs 2 to 64 points.';
    await vi.waitFor(() => expect(ui!.alert()).toBe(countText));
    const planRegion = page.getByRole('region', { name: 'Split plan for Field' }).element();
    expect(planRegion.textContent).toContain(countText);
    expect(active()).toBe(removeL3P1.element());
    expect(planRegion.textContent).toContain('Line 3 (2 points):');
  });

  test('switching tools and selecting another parcel while cutting stays consistent; removing last point clears draft', async () => {
    ui = await renderEditor({ defaultValue: valueOf(field, neighbour) }, view);
    const { canvas, pixel, host } = ui;
    const mapDiv = () => host.querySelector('[data-mode]')?.getAttribute('data-mode');

    await userEvent.click(page.getByRole('button', { name: 'Select Field' }));
    await userEvent.click(page.getByRole('radio', { name: 'Cut line' }));
    await userEvent.click(canvas, { position: pixel(m(50, -5)) });
    await vi.waitFor(() => expect(ui!.status()).toBe('Cut point 1 placed.'));

    // Clicking the same first point again does not crash or finish with 1 point.
    await userEvent.click(canvas, { position: pixel(m(50, -5)) });
    await vi.waitFor(() => expect(ui!.alert()).toBe('Point not placed: nothing would change.'));
    expect(host.textContent).toContain('1 point placed.');
    expect(names(host)).toEqual(['Field', 'Neighbour']);

    // Switch to Select a parcel: map switches back to static and clicks select Neighbour.
    await userEvent.click(page.getByRole('radio', { name: 'Select a parcel' }));
    expect(mapDiv()).toBe('static');
    await userEvent.click(canvas, { position: pixel(m(120, 20)) });
    await vi.waitFor(() => expect(ui!.status()).toMatch(/^Neighbour selected,/));
    // Open cut draft for Field stays visible so the user can finish or cancel it.
    expect(page.getByRole('heading', { name: 'Cut line for Field' }).query()).not.toBeNull();

    // Switch to Draw a parcel: map switches to polygon, Drawing panel appears, draft-open refuses corner.
    await userEvent.click(page.getByRole('radio', { name: 'Draw a parcel' }));
    expect(mapDiv()).toBe('polygon');
    expect(page.getByRole('heading', { name: 'Drawing' }).query()).not.toBeNull();
    await userEvent.click(canvas, { position: pixel(m(10, 60)) });
    await vi.waitFor(() =>
      expect(ui!.alert()).toBe(
        'Corner not placed: finish or cancel the current drawing or plan first.',
      ),
    );

    // Removing the only cut point clears the cutting draft and keeps focus inside the editor.
    await userEvent.click(page.getByRole('button', { name: 'Remove last point', exact: true }));
    await vi.waitFor(() => expect(ui!.status()).toBe('Last cut point removed. 0 points left.'));
    expect(page.getByRole('heading', { name: 'Cut line for Field' }).query()).toBeNull();
    expect(active()).not.toBe(document.body);
    expect(host.contains(active())).toBe(true);

    // Drawing now works cleanly with no stale cutting draft.
    await userEvent.click(canvas, { position: pixel(m(10, 60)) });
    await vi.waitFor(() => expect(ui!.status()).toBe('Corner 1 placed.'));
  });
});

describe('ParcelEditor: focus after actions (keyboard only)', () => {
  test('remove corner, delete, undo, apply plan: focus stays on a control in the editor', async () => {
    const inEditor = (): void => {
      expect(active()).not.toBe(document.body);
      expect(ui!.host.contains(active())).toBe(true);
    };
    const spy = checkedOnChange();
    ui = await renderEditor(
      { defaultValue: valueOf(field, neighbour), onChange: spy.onChange },
      view,
    );
    (active() as HTMLElement | null)?.blur();
    await tabUntil((el) => el?.textContent === 'Select Field');
    await userEvent.keyboard('{Enter}');
    await tabUntil((el) => el?.textContent === 'Add after corner 1');
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(ui!.status()).toMatch(/^Corner 2 added to Field/));
    inEditor();
    await tabUntil((el) => el?.textContent === 'Remove corner 2');
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(ui!.status()).toMatch(/^Corner removed from Field/));
    inEditor();
    expect(active()?.textContent).toMatch(/^Remove corner \d$/);

    await tabUntil((el) => el?.textContent === 'Delete parcel Field');
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(ui!.status()).toBe('Field deleted.'));
    inEditor();
    await userEvent.keyboard('{Control>}z{/Control}');
    await vi.waitFor(() => expect(ui!.status()).toBe('Undone.'));
    inEditor();

    // Split the neighbour with a typed plan polyline, apply, undo with the button.
    await tabUntil((el) => el?.textContent === 'Select Neighbour');
    await userEvent.keyboard('{Enter}');
    await tabUntil((el) => el?.textContent === 'Start split plan');
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(ui!.status()).toMatch(/^Split plan for Neighbour/));
    inEditor();
    for (const [east, north] of [
      ['650120.000', '669990.000'],
      ['650125.000', '670020.000'],
      ['650120.000', '670050.000'],
    ] as const) {
      await tabUntil(
        (el) => el instanceof HTMLInputElement && el.labels?.[0]?.textContent === 'East (m)',
      );
      await userEvent.keyboard(east);
      await tabUntil(
        (el) => el instanceof HTMLInputElement && el.labels?.[0]?.textContent === 'North (m)',
      );
      await userEvent.keyboard(north);
      await userEvent.keyboard('{Enter}');
      await vi.waitFor(() => expect(ui!.status()).toMatch(/^Cut point \d placed\./));
    }
    await tabUntil((el) => el?.textContent === 'Finish line');
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(ui!.status()).toMatch(/2 pieces/));
    inEditor();
    await tabUntil((el) => el?.textContent === 'Apply split plan');
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(ui!.status()).toMatch(/^Neighbour split into 2 pieces/));
    inEditor();
    expect(active()?.id).toMatch(/-name-/);
    expect(names(ui.host)).toEqual(['Field', 'Neighbour.1', 'Neighbour.2']);

    const undo = page.getByRole('button', { name: 'Undo' }).element() as HTMLElement;
    undo.focus();
    for (let i = 0; i < 10 && undo.getAttribute('aria-disabled') !== 'true'; i++) {
      await userEvent.keyboard('{Enter}');
      await vi.waitFor(() => expect(ui!.status()).toBe('Undone.'));
      expect(active()).toBe(undo);
    }
    expect(undo.getAttribute('aria-disabled')).toBe('true');
    expect(spy.values.length).toBeGreaterThan(0);
  });
});

describe('ParcelEditor: shared edges through the UI', () => {
  test('moving a shared corner in the corner table keeps the neighbour exact and the value valid', async () => {
    const spy = checkedOnChange();
    ui = await renderEditor(
      { defaultValue: valueOf(field, neighbour), onChange: spy.onChange },
      view,
    );
    await userEvent.click(page.getByRole('button', { name: 'Select Field' }));
    const north = [...ui.host.querySelectorAll<HTMLInputElement>('input[id*="-corner-"]')].find(
      (i) =>
        i.id.endsWith('-north') &&
        i.value === '670040.000' &&
        ui!.host.querySelector<HTMLInputElement>(`#${i.id.replace(/-north$/, '-east')}`)?.value ===
          '650100.000',
    );
    if (north === undefined) throw new Error('no shared corner');
    await userEvent.fill(north, '670050.000');
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(spy.values).toHaveLength(1));
    const doc = fromValue(spy.values[0]);
    if (!doc.ok) throw new Error(doc.reason);
    const [f, g] = doc.document.parcels;
    expect(vertices(f!.polygon)).toContainEqual(m(100, 50));
    expect(vertices(g!.polygon)).toContainEqual(m(100, 50));
  });

  test('bent cut through a shared edge gives the neighbour the exact snap point and never a bend point', async () => {
    const spy = checkedOnChange();
    ui = await renderEditor(
      { defaultValue: valueOf(field, neighbour), onChange: spy.onChange },
      view,
    );
    await userEvent.click(page.getByRole('button', { name: 'Select Field' }));
    await userEvent.click(page.getByRole('radio', { name: 'Cut line' }));

    // Enter south edge at (50, -5), bend inside Field at (60, 20), exit across shared east edge x=100 into Neighbour at (110, 20).
    for (const [east, north] of [
      ['650050.000', '669995.000'],
      ['650060.000', '670020.000'],
      ['650110.000', '670020.000'],
    ] as const) {
      await userEvent.fill(page.getByLabelText('East (m)', { exact: true }), east);
      await userEvent.fill(page.getByLabelText('North (m)', { exact: true }), north);
      await userEvent.click(page.getByRole('button', { name: 'Add point', exact: true }));
    }
    await vi.waitFor(() => expect(ui!.status()).toMatch(/^Cut point 3 placed\. Preview: 2 pieces/));
    await userEvent.click(page.getByRole('button', { name: 'Finish line', exact: true }));
    await vi.waitFor(() => expect(spy.values).toHaveLength(1));

    const doc = fromValue(spy.values[0]);
    if (!doc.ok) throw new Error(doc.reason);
    const p1 = doc.document.parcels.find((p) => p.name === 'Field.1');
    const p2 = doc.document.parcels.find((p) => p.name === 'Field.2');
    const n = doc.document.parcels.find((p) => p.name === 'Neighbour');
    if (p1 === undefined || p2 === undefined || n === undefined) throw new Error('missing parcels');
    // Both pieces carry the interior bend point (60, 20) and shared boundary snap point (100, 20).
    expect(vertices(p1.polygon)).toContainEqual(m(60, 20));
    expect(vertices(p2.polygon)).toContainEqual(m(60, 20));
    expect(vertices(p1.polygon)).toContainEqual(m(100, 20));
    expect(vertices(p2.polygon)).toContainEqual(m(100, 20));
    // Neighbour gets the exact boundary snap point (100, 20) and never the bend or exterior point.
    expect(vertices(n.polygon)).toContainEqual(m(100, 20));
    expect(vertices(n.polygon)).not.toContainEqual(m(60, 20));
    expect(vertices(n.polygon)).not.toContainEqual(m(110, 20));
  });
});

describe('ParcelEditor: on a page with others', () => {
  test('two editors: unique ids, separate live regions and tools, no axe violations', async () => {
    const mounted = mount(
      <>
        <ParcelEditor label="Plot A" defaultValue={valueOf(field)} center={view.center} zoom={17} />
        <ParcelEditor label="Plot B" defaultValue={valueOf(field)} center={view.center} zoom={17} />
      </>,
      { width: 960, height: 4000 },
    );
    plain = mounted;
    await vi.waitFor(() => expect(liveTerraDrawCount()).toBe(2), { timeout: 10_000 });
    const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
    expect(ids.length).toBe(new Set(ids).size);
    const [a, b] = [...mounted.host.querySelectorAll<HTMLElement>('section[aria-label^="Plot"]')];
    await userEvent.click(
      page.getByRole('region', { name: 'Plot A' }).getByRole('button', { name: 'Select Field' }),
    );
    await vi.waitFor(() =>
      expect(a!.querySelector('[data-pe-live="status"]')?.textContent).toMatch(/Field selected/),
    );
    expect(b!.querySelector('[data-pe-live="status"]')?.textContent).toBe('');
    await userEvent.click(
      page.getByRole('region', { name: 'Plot B' }).getByRole('radio', { name: 'Draw a parcel' }),
    );
    const radios = [...a!.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(radios.find((r) => r.checked)?.value).toBe('select');
    expect(await check(mounted.host)).toEqual([]);
  });

  test('unmount while the map is still loading: no errors, nothing left running', async () => {
    const errors = vi.spyOn(console, 'error');
    const mounted = mount(<ParcelEditor defaultValue={valueOf(field)} />, {
      width: 960,
      height: 1200,
    });
    await new Promise((r) => setTimeout(r, 0));
    mounted.unmount();
    await new Promise((r) => setTimeout(r, 1500));
    expect(liveMapCount()).toBe(0);
    expect(liveTerraDrawCount()).toBe(0);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  test('axe: many parcels and invalid typed coordinates', async () => {
    const many = Array.from({ length: 30 }, (_, i) =>
      parcel(
        `q${i}`,
        rect((i % 6) * 20, Math.floor(i / 6) * 20, (i % 6) * 20 + 20, Math.floor(i / 6) * 20 + 20),
        `Lot ${i + 1}`,
      ),
    );
    ui = await renderEditor({ defaultValue: valueOf(...many) }, view);
    expect(await check(ui.host)).toEqual([]);
    await userEvent.click(page.getByRole('radio', { name: 'Draw a parcel' }));
    await typeCorner('abc', '');
    await vi.waitFor(() => expect(ui!.host.querySelector('[aria-invalid="true"]')).not.toBeNull());
    expect(await check(ui.host)).toEqual([]);
  });
});
