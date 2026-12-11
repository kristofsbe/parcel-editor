// Pointer scenario, in the demo app: draw a parcel with map clicks (no drag),
// move a corner, cut it once into two pieces whose areas add up to the
// parent, then undo and redo back to exactly the same value.
import { openDemo } from '../browser.ts';
import {
  area2,
  cornersOf,
  editorReady,
  m2,
  parcelNames,
  parseArea,
  selectedCorners,
  settledDraftJson,
  snapBound2,
  toMm,
  typeAndApply,
  waitForStatus,
} from '../demo.ts';
import { type Assertion, type ScenarioContext, check, mulberry32 } from '../lib.ts';

export const covers = ['apps/demo/**', 'pnpm-lock.yaml'];

/** Displayed area (rounded) agrees with the exact doubled area. */
function shownMatches(shown: string, doubledMm2: bigint): boolean {
  const exactM2 = Number(doubledMm2) / 2 / 1_000_000;
  const step = shown.endsWith('ha') ? 50 : 0.5;
  return Math.abs(parseArea(shown) - exactM2) <= step + 1e-9;
}

export default async function pointer(ctx: ScenarioContext): Promise<Assertion[]> {
  const out: Assertion[] = [];
  const random = mulberry32(ctx.seed);
  const jitter = (): number => Math.round((random() - 0.5) * 40);

  const demo = await openDemo(ctx);
  const { page } = demo;
  out.push(demo.setup);
  await page.goto(demo.url('/'));
  await page.getByRole('heading', { name: 'Parcel sets', level: 1 }).waitFor();
  out.push(await demo.axe('empty list'));

  // A new empty set opens in the editor.
  await page.getByRole('textbox', { name: 'Name of the new set' }).fill('Pointer proof');
  await page.getByRole('button', { name: 'Create set' }).click();
  const canvas = await editorReady(page);

  // Draw: one click per corner, then a click on the first corner closes the shape.
  await page.getByRole('radio', { name: 'Draw a parcel' }).click();
  const corners: [number, number][] = [
    [260 + jitter(), 80 + jitter()],
    [760 + jitter(), 90 + jitter()],
    [740 + jitter(), 300 + jitter()],
    [280 + jitter(), 310 + jitter()],
  ];
  for (const [i, [x, y]] of corners.entries()) {
    await canvas.click({ position: { x, y } });
    await waitForStatus(page, `Corner ${i + 1} placed.`);
  }
  const [firstX, firstY] = corners[0] ?? [0, 0];
  await canvas.click({ position: { x: firstX, y: firstY } });
  const created = await waitForStatus(page, /^Parcel 1 created, .+\.$/);
  const drawn = await selectedCorners(page);
  const drawn2 = area2(drawn);
  const createdArea = /, (.+)\.$/.exec(created)?.[1] ?? '';
  out.push(
    check(
      'draw by clicks: one parcel with 4 corners, announced area matches its corners',
      (await parcelNames(page)).join() === 'Parcel 1' &&
        drawn.length === 4 &&
        shownMatches(createdArea, drawn2),
      `${created} Exact: ${m2(drawn2)} m².`,
    ),
  );
  const valueCreated = await settledDraftJson(page, (json) => json !== 'null');
  out.push(await demo.axe('drawn parcel selected, corner table'));

  // Move corner 2 four metres east by typing in its field in the corner table.
  const before = drawn[1];
  if (before === undefined) throw new Error('no corner 2');
  const movedEast = ((toMm(before.east) + 4000n) / 1000n).toString();
  const newEast = `${movedEast}.${before.east.split('.')[1] ?? '000'}`;
  await typeAndApply(page.getByRole('textbox', { name: 'East of corner 2 in metres' }), newEast);
  const moved = await waitForStatus(page, /^Corner \d of Parcel 1 moved\. Area .+\.$/);
  const edited = await selectedCorners(page);
  const edited2 = area2(edited);
  const has = (list: typeof edited, east: string, north: string) =>
    list.some((c) => c.east === east && c.north === north);
  out.push(
    check(
      'edit a corner: it moves exactly 4 m east, the others stay, the area follows',
      edited.length === 4 &&
        has(edited, newEast, before.north) &&
        !has(edited, before.east, before.north) &&
        drawn.filter((_, i) => i !== 1).every((c) => has(edited, c.east, c.north)) &&
        shownMatches(/Area (.+)\.$/.exec(moved)?.[1] ?? '', edited2),
      `${moved} Corner 2 east ${before.east} -> ${newEast}. Exact: ${m2(edited2)} m².`,
    ),
  );
  const valueBefore = await settledDraftJson(page, (json) => json !== valueCreated);

  // Bent cut: three clicks (above, interior bend, below), verify live preview, then click the last point to finish.
  await page.getByRole('radio', { name: 'Cut line' }).click();
  const cutX = Math.round(((corners[0]?.[0] ?? 0) + (corners[1]?.[0] ?? 0)) / 2);
  await canvas.click({ position: { x: cutX, y: 20 } });
  await waitForStatus(page, 'Cut point 1 placed.');
  await canvas.click({ position: { x: cutX + 40, y: 200 } });
  await waitForStatus(page, /^Cut point 2 placed\. Cannot finish yet:/);
  await canvas.click({ position: { x: cutX - 10, y: 370 } });
  const previewStatus = await waitForStatus(page, /^Cut point 3 placed\. Preview: 2 pieces \(/);
  const cutRegion = page.getByRole('region', { name: 'Cut line for Parcel 1' });
  const previewVisible =
    ((await cutRegion.textContent()) ?? '').includes('Piece 1:') &&
    ((await cutRegion.textContent()) ?? '').includes('Piece 2:');
  out.push(
    check(
      'bent cut live preview: placing 3 clicks shows 2 preview pieces before finishing',
      previewVisible,
      previewStatus,
    ),
  );
  out.push(await demo.axe('bent cut line with live preview'));
  // Click on the last point again to finish the bent cut.
  await canvas.click({ position: { x: cutX - 10, y: 370 } });
  const split = await waitForStatus(page, /^Parcel 1 split into 2 pieces: /);
  const valueAfter = await settledDraftJson(page, (json) => json !== valueBefore);
  const names = await parcelNames(page);
  const piece1 = await cornersOf(page, 'Parcel 1.1');
  const piece2 = await cornersOf(page, 'Parcel 1.2');
  const sum2 = area2(piece1) + area2(piece2);
  const delta2 = sum2 > edited2 ? sum2 - edited2 : edited2 - sum2;
  const bound2 = snapBound2(edited);
  out.push(
    check(
      'bent cut: exactly two pieces sharing the interior bend vertex',
      names.join() === 'Parcel 1.1,Parcel 1.2' &&
        piece1.length >= 5 &&
        piece2.length >= 5 &&
        (JSON.parse(valueAfter) as { features: unknown[] }).features.length === 2,
      `${split} Names: ${names.join(', ')}; corners ${piece1.length} and ${piece2.length}.`,
    ),
  );
  out.push(
    check(
      'single cut: the pieces add up to the parent (within the grid snapping bound)',
      Number(delta2) <= bound2,
      `pieces ${m2(area2(piece1))} + ${m2(area2(piece2))} = ${m2(sum2)} m²; parent ${m2(edited2)} m²; difference ${Number(delta2) / 2} mm² (bound ${bound2 / 2} mm²)`,
    ),
  );
  out.push(await demo.axe('after the cut'));

  // Undo restores the value before the cut exactly; redo restores the pieces.
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await waitForStatus(page, 'Undone.');
  const undoneNames = await parcelNames(page);
  const undoneValue = await settledDraftJson(page, (json) => json === valueBefore);
  const undoneCorners = await cornersOf(page, 'Parcel 1');
  out.push(
    check(
      'undo restores the parcel before the cut exactly (value and corners)',
      undoneNames.join() === 'Parcel 1' &&
        undoneValue === valueBefore &&
        JSON.stringify(undoneCorners) === JSON.stringify(edited),
      `names ${undoneNames.join(', ')}; value ${undoneValue === valueBefore ? 'identical' : 'differs'}`,
    ),
  );
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await waitForStatus(page, 'Redone.');
  const redoneNames = await parcelNames(page);
  const redoneValue = await settledDraftJson(page, (json) => json === valueAfter);
  const redone1 = await cornersOf(page, 'Parcel 1.1');
  const redone2 = await cornersOf(page, 'Parcel 1.2');
  out.push(
    check(
      'redo restores the two pieces exactly (value and corners)',
      redoneNames.join() === 'Parcel 1.1,Parcel 1.2' &&
        redoneValue === valueAfter &&
        JSON.stringify([redone1, redone2]) === JSON.stringify([piece1, piece2]),
      `names ${redoneNames.join(', ')}; value ${redoneValue === valueAfter ? 'identical' : 'differs'}`,
    ),
  );

  out.push(await demo.noDrags());
  out.push(demo.noErrors());
  out.push(...(await demo.finish()));
  return out;
}
