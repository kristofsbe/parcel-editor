// Host-facing behaviour added in 0.2.1: refused values are announced, numeric
// feature ids load, blank names are refused, duplicate parcel names get
// distinct accessible names, and the class strings are clean.
import './styles.css';
import { virtual } from '@guidepup/virtual-screen-reader';
import axe from 'axe-core';
import { useState } from 'react';
import { afterEach, describe, expect, test, vi } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser/context';
import { ParcelEditor } from './ParcelEditor.tsx';
import type { ParcelEditorValue, ParcelEditorValueInput } from './state/index.ts';
import { m, parcel, rect } from './state/test/fixtures.ts';
import { centreOn, renderEditor, renderUi, valueOf, type EditorHarness } from './test/editor.tsx';

let ui: EditorHarness | undefined;
afterEach(async () => {
  await virtual.stop();
  ui?.unmount();
  ui = undefined;
});

const view = { center: centreOn(m(70, 20)), zoom: 17 };
const field = parcel('f', rect(0, 0, 100, 40), 'Field');
const neighbour = parcel('g', rect(100, 0, 140, 40), 'Neighbour');

const withName = (value: ParcelEditorValue, name: string): ParcelEditorValue => ({
  ...value,
  features: value.features.map((f) => ({ ...f, properties: { ...f.properties, name } })),
});

const summary = async (context: HTMLElement): Promise<string[]> => {
  const r = await axe.run(context, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    resultTypes: ['violations'],
  });
  return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
};

describe('ParcelEditor: host values', () => {
  test('a refused controlled value is announced in the alert region and shown', async () => {
    let setValue: (v: ParcelEditorValueInput) => void = () => undefined;
    function Host() {
      const [value, set] = useState<ParcelEditorValueInput>(valueOf(field));
      setValue = set;
      return <ParcelEditor value={value} onChange={set} center={view.center} zoom={view.zoom} />;
    }
    ui = await renderUi(<Host />, view);
    const { host, alert } = ui;
    expect(alert()).toBe('');

    setValue(withName(valueOf(field), ''));
    const text = 'The value could not be loaded: the name is empty.';
    await vi.waitFor(() => expect(alert()).toBe(text));
    expect(host.querySelector('[role="alert"]')?.textContent?.trim()).toBe(text);
    expect(host.querySelector('[data-pe-value-error]')?.textContent).toBe(text);
    // The document is kept.
    expect(page.getByRole('button', { name: 'Select Field' }).query()).not.toBeNull();

    // A second refused value is announced again.
    setValue({ type: 'FeatureCollection', features: [{ ...valueOf(field).features[0]!, id: '' }] });
    await vi.waitFor(() =>
      expect(alert()).toBe('The value could not be loaded: the value is not a parcel collection.'),
    );

    // A good value clears the visible error.
    setValue(valueOf(field, neighbour));
    await vi.waitFor(() => expect(host.querySelector('[data-pe-value-error]')).toBeNull());
  });

  test('a refused default value is announced at mount', async () => {
    ui = await renderEditor({ defaultValue: withName(valueOf(field), ' ') }, view);
    await vi.waitFor(() =>
      expect(ui?.alert()).toBe('The value could not be loaded: the name is empty.'),
    );
    expect(page.getByText('No parcels yet', { exact: false }).query()).not.toBeNull();
  });

  test('numeric feature ids load; onChange reports string ids and the echo keeps the history', async () => {
    const reported: ParcelEditorValue[] = [];
    const numeric: ParcelEditorValueInput = {
      type: 'FeatureCollection',
      features: valueOf(field, neighbour).features.map((f, i) => ({ ...f, id: i + 1 })),
    };
    function Host() {
      const [value, set] = useState<ParcelEditorValueInput>(numeric);
      return (
        <ParcelEditor
          value={value}
          onChange={(v) => {
            reported.push(v);
            set(v);
          }}
          center={view.center}
          zoom={view.zoom}
        />
      );
    }
    ui = await renderUi(<Host />, view);
    expect(ui.alert()).toBe('');
    await userEvent.fill(page.getByLabelText('Name of Field'), 'North field');
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(reported).toHaveLength(1));
    expect(reported[0]?.features.map((f) => f.id)).toEqual(['1', '2']);
    expect(reported[0]?.features[0]?.properties.name).toBe('North field');
    // The echoed value was recognised: undo is still available.
    const undo = page.getByRole('button', { name: 'Undo' });
    await vi.waitFor(() => expect(undo.element().getAttribute('aria-disabled')).toBeNull());
    await userEvent.click(undo);
    await vi.waitFor(() => expect(reported).toHaveLength(2));
    expect(reported[1]?.features[0]?.properties.name).toBe('Field');
  });
});

describe('ParcelEditor: duplicate parcel names', () => {
  const twins = [
    parcel('a', rect(0, 0, 40, 40), 'Field'),
    parcel('b', rect(40, 0, 80, 40), 'Field'),
    parcel('c', rect(80, 0, 140, 40), 'Neighbour'),
  ];

  test('controls of parcels with the same name have distinct accessible names', async () => {
    ui = await renderEditor({ defaultValue: valueOf(...twins) }, view);
    const names = [...ui.host.querySelectorAll('button[aria-pressed]')].map((b) =>
      (b.textContent ?? '').trim(),
    );
    expect(names).toEqual([
      'Select Field (parcel 1)',
      'Select Field (parcel 2)',
      'Select Neighbour',
    ]);
    for (const label of [
      'Name of Field (parcel 1)',
      'Name of Field (parcel 2)',
      'Declared area of Field (parcel 1) in m²',
      'Declared area of Field (parcel 2) in m²',
    ]) {
      expect(page.getByLabelText(label, { exact: true }).elements()).toHaveLength(1);
    }
    expect(page.getByLabelText('Name of Neighbour', { exact: true }).elements()).toHaveLength(1);
    expect(await summary(ui.host)).toEqual([]);

    // Names that differ only in case or spacing are read the same way.
    await userEvent.fill(page.getByLabelText('Name of Neighbour', { exact: true }), ' field ');
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() =>
      expect(page.getByRole('button', { name: 'Select field (parcel 3)' }).query()).not.toBeNull(),
    );
    // Renaming one twin makes both names unique again.
    await userEvent.fill(page.getByLabelText('Name of Field (parcel 2)', { exact: true }), 'East');
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() =>
      expect(page.getByRole('button', { name: 'Select East', exact: true }).query()).not.toBeNull(),
    );
    expect(page.getByRole('button', { name: 'Select Field (parcel 1)' }).query()).not.toBeNull();
    expect(await summary(ui.host)).toEqual([]);
  });

  test('screen reader: the two Select buttons are read differently', async ({ annotate }) => {
    ui = await renderEditor({ defaultValue: valueOf(...twins) }, view);
    await virtual.start({ container: ui.host });
    const spoken: string[] = [];
    for (let i = 0; i < 400 && spoken.length < 3; i++) {
      await virtual.next();
      const phrase = await virtual.lastSpokenPhrase();
      if (phrase.startsWith('button, Select ')) spoken.push(phrase);
    }
    expect(spoken).toEqual([
      'button, Select Field (parcel 1), not pressed',
      'button, Select Field (parcel 2), not pressed',
      'button, Select Neighbour, not pressed',
    ]);
    await annotate(`Simulated transcript: ${JSON.stringify(spoken)}`);
  });
});

describe('ParcelEditor: class strings', () => {
  test('root classes have no stray space; the tools fieldset lays out in a row', async () => {
    ui = await renderEditor({}, view);
    const root = ui.host.querySelector('section');
    expect(root?.className).toBe(
      'pe-root pe:flex pe:flex-col pe:gap-3 pe:font-sans pe:text-gray-900',
    );
    const tools = ui.host.querySelector('fieldset');
    const classes = tools?.className.split(' ') ?? [];
    expect(classes).toContain('pe:flex-row');
    expect(classes).not.toContain('pe:flex-col');
    expect(getComputedStyle(tools!).flexDirection).toBe('row');
    ui.unmount();
    ui = await renderEditor({ className: 'host-class' }, view);
    expect(ui.host.querySelector('section')?.className).toBe(
      'pe-root pe:flex pe:flex-col pe:gap-3 pe:font-sans pe:text-gray-900 host-class',
    );
  });
});
