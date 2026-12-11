import './styles.css';
import { afterEach, describe, expect, test, vi } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser/context';
import { renderEditor, type EditorHarness } from './test/editor.tsx';

let ui: EditorHarness | undefined;
afterEach(() => {
  ui?.unmount();
  ui = undefined;
});

/** Pointer events that would mean a drag: a move with a button held, or HTML drag and drop. */
function watchDrags(target: EventTarget) {
  let drags = 0;
  const onMove = (e: Event) => {
    if ((e as PointerEvent).buttons !== 0) drags += 1;
  };
  const onDrag = () => (drags += 1);
  target.addEventListener('pointermove', onMove, true);
  target.addEventListener('mousemove', onMove, true);
  target.addEventListener('dragstart', onDrag, true);
  return () => drags;
}

describe('ParcelEditor: click only', () => {
  test('draw with clicks, cut with two clicks, undo and redo; no drag events', async () => {
    ui = await renderEditor();
    const { canvas, status } = ui;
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
    await userEvent.click(canvas, { position: { x: 150, y: 80 } });
    await vi.waitFor(() => expect(status()).toMatch(/^Parcel 1 created, [\d.,]+ (m²|ha)\.$/));

    await userEvent.click(page.getByRole('radio', { name: 'Cut line' }));
    await userEvent.click(canvas, { position: { x: 300, y: 40 } });
    await userEvent.click(canvas, { position: { x: 300, y: 360 } });
    await vi.waitFor(() => expect(status()).toMatch(/^Parcel 1 split into 2 pieces: Parcel 1\.1/));
    const rows = () => ui?.host.querySelectorAll('tbody tr').length;
    expect(rows()).toBe(2);

    await userEvent.click(page.getByRole('button', { name: 'Undo' }));
    await vi.waitFor(() => expect(status()).toBe('Undone.'));
    expect(rows()).toBe(1);
    await userEvent.click(page.getByRole('button', { name: 'Redo' }));
    await vi.waitFor(() => expect(status()).toBe('Redone.'));
    expect(rows()).toBe(2);
    expect(drags()).toBe(0);
  });
});
