// axe-core checks of the editor in its main states (WCAG 2.0, 2.1 and 2.2 A and AA rules).
import '../styles.css';
import axe from 'axe-core';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser/context';
import { m, parcel, rect } from '../state/test/fixtures.ts';
import { centreOn, renderEditor, valueOf, type EditorHarness } from '../test/editor.tsx';

let ui: EditorHarness | undefined;
afterEach(() => {
  ui?.unmount();
  ui = undefined;
});

const view = { center: centreOn(m(50, 20)), zoom: 17 };
const field = parcel('f', rect(0, 0, 100, 40), 'Field');
const neighbour = parcel('g', rect(100, 0, 140, 40), 'Neighbour');

async function check(context: HTMLElement): Promise<axe.AxeResults> {
  return axe.run(context, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    resultTypes: ['violations'],
  });
}

const summary = (r: axe.AxeResults) =>
  r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);

describe('axe', () => {
  test('no violations: empty editor, drawing panel', async ({ annotate }) => {
    ui = await renderEditor();
    expect(summary(await check(ui.host))).toEqual([]);
    await userEvent.click(page.getByRole('radio', { name: 'Draw a parcel' }));
    expect(summary(await check(ui.host))).toEqual([]);
    await annotate(`axe-core ${axe.version}: 0 violations (empty, drawing)`);
  });

  test('no violations: parcels, selection with corner table, split plan, divide preview, refusal', async ({
    annotate,
  }) => {
    ui = await renderEditor({ defaultValue: { ...valueOf(field, neighbour) } }, view);
    await userEvent.click(page.getByRole('button', { name: 'Select Field' }));
    const selected = await check(ui.host);
    expect(summary(selected)).toEqual([]);
    // The rules did run: color-contrast, label, button-name and others pass.
    const passed = selected.passes.map((r) => r.id);
    expect(passed).toEqual(
      expect.arrayContaining(['color-contrast', 'label', 'button-name', 'aria-allowed-attr']),
    );

    await userEvent.click(page.getByRole('radio', { name: 'Cut line' }));
    await userEvent.fill(page.getByLabelText('East (m)', { exact: true }), '650050.000');
    await userEvent.fill(page.getByLabelText('North (m)', { exact: true }), '669995.000');
    await userEvent.click(page.getByRole('button', { name: 'Add point', exact: true }));
    await userEvent.fill(page.getByLabelText('East (m)', { exact: true }), '650060.000');
    await userEvent.fill(page.getByLabelText('North (m)', { exact: true }), '670020.000');
    await userEvent.click(page.getByRole('button', { name: 'Add point', exact: true }));
    await userEvent.fill(page.getByLabelText('East (m)', { exact: true }), '650050.000');
    await userEvent.fill(page.getByLabelText('North (m)', { exact: true }), '670045.000');
    await userEvent.click(page.getByRole('button', { name: 'Add point', exact: true }));
    expect(summary(await check(ui.host))).toEqual([]);
    await userEvent.click(page.getByRole('button', { name: 'Cancel cut' }));

    await userEvent.click(page.getByRole('button', { name: 'Start split plan' }));
    await userEvent.fill(page.getByLabelText('East (m)', { exact: true }), '650050.000');
    await userEvent.fill(page.getByLabelText('North (m)', { exact: true }), '669995.000');
    await userEvent.click(page.getByRole('button', { name: 'Add point', exact: true }));
    await userEvent.fill(page.getByLabelText('East (m)', { exact: true }), '650060.000');
    await userEvent.fill(page.getByLabelText('North (m)', { exact: true }), '670020.000');
    await userEvent.click(page.getByRole('button', { name: 'Add point', exact: true }));
    await userEvent.fill(page.getByLabelText('East (m)', { exact: true }), '650050.000');
    await userEvent.fill(page.getByLabelText('North (m)', { exact: true }), '670045.000');
    await userEvent.click(page.getByRole('button', { name: 'Add point', exact: true }));
    expect(summary(await check(ui.host))).toEqual([]);
    await userEvent.click(page.getByRole('button', { name: 'Finish line', exact: true }));
    await userEvent.click(page.getByRole('button', { name: 'Finish line', exact: true }));
    expect(summary(await check(ui.host))).toEqual([]);
    await userEvent.click(page.getByRole('button', { name: 'Cancel split plan' }));

    await userEvent.fill(page.getByLabelText('Number of parts'), '3');
    await userEvent.click(page.getByRole('button', { name: 'Preview divide' }));
    expect(summary(await check(ui.host))).toEqual([]);
    await userEvent.click(page.getByRole('button', { name: 'Cancel divide' }));

    await userEvent.fill(page.getByLabelText('Declared area of Field in m²'), '3000');
    await userEvent.keyboard('{Enter}');
    expect(ui.host.textContent).toContain('Warning: the drawn area');
    const last = await check(ui.host);
    expect(summary(last)).toEqual([]);
    await annotate(
      `axe-core ${axe.version}: 0 violations (selection, split plan, divide preview, declared-area warning); ${passed.length} rules passed; needs review: ${last.incomplete.map((r) => r.id).join(', ') || 'none'}`,
    );
  });
});
