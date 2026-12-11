// Keyboard-only flow, with a transcript from Guidepup's virtual screen reader.
// The transcript is simulated from the accessibility tree; it is not output
// from a real screen reader.
import '../styles.css';
import { virtual } from '@guidepup/virtual-screen-reader';
import { fromGrid } from '@kristofsbe/parcel-geom';
import { afterEach, describe, expect, test, vi } from 'vite-plus/test';
import { commands, userEvent } from 'vite-plus/test/browser/context';
import { m, parcel, rect } from '../state/test/fixtures.ts';
import {
  centreOn,
  renderEditor,
  retype,
  tabUntil,
  valueOf,
  type EditorHarness,
} from '../test/editor.tsx';

let ui: EditorHarness | undefined;
afterEach(async () => {
  await virtual.stop();
  ui?.unmount();
  ui = undefined;
});

const field = parcel('f', rect(0, 0, 100, 40), 'Field');
const view = { center: centreOn(m(50, 20)), zoom: 17 };

const isButton = (name: string) => (el: Element | null) =>
  el instanceof HTMLButtonElement && el.textContent === name;

/** The id of the `axis` field of the corner at (east, north). */
function cornerField(
  host: HTMLElement,
  east: string,
  north: string,
  axis: 'east' | 'north',
): string {
  const input = [...host.querySelectorAll<HTMLInputElement>('input[id$="-east"]')].find(
    (i) =>
      i.id.includes('-corner-') &&
      i.value === east &&
      host.querySelector<HTMLInputElement>(`#${i.id.replace(/-east$/, '-north')}`)?.value === north,
  );
  if (input === undefined) throw new Error(`no corner at ${east}, ${north}`);
  return axis === 'east' ? input.id : input.id.replace(/-east$/, '-north');
}

describe('ParcelEditor: keyboard only', () => {
  test('tab into the corner table, change a coordinate, the map follows, the change is announced, focus returns', async ({
    annotate,
  }) => {
    ui = await renderEditor({ defaultValue: valueOf(field) }, view);
    const { host, status } = ui;
    await virtual.start({ container: host });
    (document.activeElement as HTMLElement | null)?.blur();

    // Select the parcel from the parcel table.
    await tabUntil(isButton('Select Field'));
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(status()).toBe('Field selected, 4,000 m².'));
    expect(document.activeElement?.textContent).toBe('Select Field');

    // Tab to the north field of the corner at (100 m, 40 m) and type a new value.
    const north = cornerField(host, '650100.000', '670040.000', 'north');
    await tabUntil((el) => el?.id === north);
    await retype('670050.000');
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() =>
      expect(status()).toMatch(/^Corner \d of Field moved\. Area 4,500 m²\.$/),
    );

    // Focus is on the same field of the moved corner, at the index the reducer reported.
    const index = Number(/^Corner (\d)/.exec(status())?.[1]) - 1;
    expect(document.activeElement?.id).toMatch(new RegExp(`-corner-${index}-north$`));
    expect((document.activeElement as HTMLInputElement).value).toBe('670050.000');

    // The map draws the moved corner.
    const [lng, lat] = fromGrid(m(100, 50));
    await vi.waitFor(async () => {
      const data = await ui?.source('parcels');
      const rings = data?.features[0]?.geometry.coordinates as number[][][] | undefined;
      const ring = rings?.[0] ?? [];
      expect(ring).toContainEqual([lng, lat]);
    });

    // Undo and redo with the keyboard shortcuts.
    await userEvent.keyboard('{Control>}z{/Control}');
    await vi.waitFor(() => expect(status()).toBe('Undone.'));
    expect((document.activeElement as HTMLInputElement).value).toBe('670040.000');
    await userEvent.keyboard('{Shift>}{Control>}z{/Control}{/Shift}');
    await vi.waitFor(() => expect(status()).toBe('Redone.'));

    // Add a corner after corner 1: focus moves to the new corner's east field.
    await tabUntil(isButton('Add after corner 1'));
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(status()).toMatch(/^Corner (\d) added to Field\./));
    const added = Number(/^Corner (\d)/.exec(status())?.[1]) - 1;
    expect(document.activeElement?.id).toMatch(new RegExp(`-corner-${added}-east$`));

    // A coordinate outside the grid is refused and announced as an alert.
    await retype('1.000');
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() =>
      expect(ui?.alert()).toBe(
        'Coordinate not changed: a point lies outside the Belgian Lambert 2008 grid.',
      ),
    );
    expect(document.activeElement?.getAttribute('aria-invalid')).toBe('true');
    // Escape restores the field.
    await userEvent.keyboard('{Escape}');
    expect(document.activeElement?.getAttribute('aria-invalid')).toBeNull();

    const log = await virtual.spokenPhraseLog();
    expect(log).toContain('polite: Field selected, 4,000 m².');
    expect(log.some((p) => /^polite: Corner \d of Field moved\. Area 4,500 m²\.$/.test(p))).toBe(
      true,
    );
    expect(log.some((p) => p.startsWith('assertive: Coordinate not changed'))).toBe(true);
    const transcript = [
      '# Keyboard-only flow: simulated screen-reader transcript',
      '# Simulated from the accessibility tree (Guidepup virtual screen reader 0.32.1);',
      '# not output from a real screen reader.',
      '',
      ...log,
      '',
    ].join('\n');
    await annotate(transcript);
    // Relative to the package root: reports/ at the repo root (gitignored, part of the proof pack).
    await commands.writeFile('../../reports/parcel-editor-keyboard-transcript.txt', transcript);
  });

  test('keyboard-only bent cut: type points, insert bend, edit coordinate, remove point, finish line', async () => {
    ui = await renderEditor({ defaultValue: valueOf(field) }, view);
    const { host, status } = ui;
    (document.activeElement as HTMLElement | null)?.blur();

    // Select Field and switch tool to Cut line using keyboard only.
    await tabUntil(isButton('Select Field'));
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(status()).toBe('Field selected, 4,000 m².'));

    await tabUntil(
      (el) => el instanceof HTMLInputElement && el.type === 'radio' && el.value === 'select',
    );
    await userEvent.keyboard('{ArrowRight}{ArrowRight}');
    expect((document.activeElement as HTMLInputElement).value).toBe('cut');

    // Type start and end points of the cut line.
    for (const [east, north] of [
      ['650050.000', '669995.000'],
      ['650050.000', '670045.000'],
    ] as const) {
      await tabUntil(
        (el) => el instanceof HTMLInputElement && el.labels?.[0]?.textContent === 'East (m)',
      );
      await retype(east);
      await tabUntil(
        (el) => el instanceof HTMLInputElement && el.labels?.[0]?.textContent === 'North (m)',
      );
      await retype(north);
      await userEvent.keyboard('{Enter}');
      await vi.waitFor(() => expect(status()).toMatch(/^Cut point \d placed\./));
    }

    // Insert a midpoint bend after cut point 1; focus moves to point 2's east field.
    await tabUntil(isButton('Add after cut point 1'));
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(status()).toMatch(/^Cut point 2 added\. Preview: 2 pieces/));
    expect(document.activeElement?.id).toMatch(/-cut-pt-1-east$/);

    // Edit the bend point's east coordinate to 650065.000 (bends east).
    await retype('650065.000');
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(status()).toMatch(/^Cut point 2 moved\. Preview: 2 pieces/));
    expect((document.activeElement as HTMLInputElement).value).toBe('650065.000');

    // Insert an extra point after point 2 and then remove it via the table button.
    await tabUntil(isButton('Add after cut point 2'));
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(status()).toMatch(/^Cut point 3 added\./));
    await tabUntil(isButton('Remove cut point 3'));
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(status()).toMatch(/^Cut point removed\. 3 points left\./));

    // Finish line with keyboard.
    await tabUntil(isButton('Finish line'));
    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(status()).toMatch(/^Field split into 2 pieces: Field\.1,/));
    expect((document.activeElement as HTMLInputElement).value).toBe('Field.1');
    const inputs = [...host.querySelectorAll<HTMLInputElement>('input[id*="-name-"]')].map(
      (i) => i.value,
    );
    expect(inputs).toEqual(['Field.1', 'Field.2']);
  });
});
