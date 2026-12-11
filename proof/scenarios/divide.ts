// Divide by area scenario, in the demo app: "4 equal parts" (each piece
// within the divide tolerance of a quarter of the parent) and "split off
// 2,500 m²" (one piece within the tolerance of 2,500 m²), on a sample field
// picked by the seed.
import { openDemo } from '../browser.ts';
import {
  area2,
  cornersOf,
  divideToleranceMm2,
  m2,
  openSampleSet,
  parcelNames,
  selectParcel,
  snapBound2,
  waitForStatus,
} from '../demo.ts';
import { type Assertion, type ScenarioContext, check, mulberry32 } from '../lib.ts';

export const covers = ['apps/demo/**', 'pnpm-lock.yaml'];

/** The rectangular sample fields; all are larger than 2,500 m². */
const FIELDS = ['North field', 'West meadow', 'South field', 'Pond meadow'];
const SPLIT_OFF_M2 = 2500;

export default async function divide(ctx: ScenarioContext): Promise<Assertion[]> {
  const out: Assertion[] = [];
  const random = mulberry32(ctx.seed);
  const field = FIELDS[Math.floor(random() * FIELDS.length)] ?? 'North field';

  const demo = await openDemo(ctx);
  const { page } = demo;
  out.push(demo.setup);
  await openSampleSet(page, demo.url('/'));
  const parent = await cornersOf(page, field);
  const parent2 = area2(parent);
  const tolerance = divideToleranceMm2(parent);
  const bound2 = snapBound2(parent, 3);
  const namesBefore = await parcelNames(page);

  // 4 equal parts.
  await page.getByRole('radio', { name: 'Equal parts' }).click();
  await page.getByLabel('Number of parts').fill('4');
  await page.getByRole('button', { name: 'Preview divide' }).click();
  const preview = await waitForStatus(page, new RegExp(`^Divide preview for ${field}: `));
  out.push(
    check(
      '4 equal parts: the preview lists 4 pieces',
      preview.startsWith(`Divide preview for ${field}: 4 pieces: `),
      preview,
    ),
  );
  out.push(await demo.axe('divide preview, 4 equal parts'));
  await page.getByRole('button', { name: 'Apply divide' }).click();
  const applied = await waitForStatus(page, new RegExp(`^${field} split into 4 pieces: `));
  const quarters: bigint[] = [];
  for (let i = 1; i <= 4; i++) quarters.push(area2(await cornersOf(page, `${field}.${i}`)));
  // Compare in doubled mm²: |2 * piece - parent / 2| <= 2 * tolerance, exact in integers.
  const off = quarters.map((q2) => {
    const d = 4n * q2 - parent2;
    return Number(d < 0n ? -d : d) / 8;
  });
  const sum2 = quarters.reduce((a, b) => a + b, 0n);
  const delta2 = sum2 > parent2 ? sum2 - parent2 : parent2 - sum2;
  out.push(
    check(
      '4 equal parts: each piece within the divide tolerance of a quarter of the parent',
      off.every((mm2) => mm2 <= tolerance),
      `${applied} Parent ${m2(parent2)} m², quarter ${(Number(parent2) / 8 / 1e6).toFixed(3)} m²; pieces ${quarters.map(m2).join(', ')} m²; largest difference ${Math.max(...off)} mm² (tolerance ${tolerance} mm² = max(0.5 m², perimeter x 1 mm), fixtures/grid.json)`,
    ),
  );
  out.push(
    check(
      '4 equal parts: the pieces add up to the parent (within the grid snapping bound)',
      Number(delta2) <= bound2,
      `sum ${m2(sum2)} m²; difference ${Number(delta2) / 2} mm² (bound ${bound2 / 2} mm²)`,
    ),
  );

  // One undo brings the field back; then split off 2,500 m².
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await waitForStatus(page, 'Undone.');
  const undone = await parcelNames(page);
  out.push(
    check(
      'one undo reverts the divide',
      JSON.stringify(undone) === JSON.stringify(namesBefore),
      undone.join(', '),
    ),
  );
  await selectParcel(page, field);
  await page.getByRole('radio', { name: 'Split off an area' }).click();
  await page.getByLabel('Area to split off (m²)').fill(String(SPLIT_OFF_M2));
  await page.getByRole('button', { name: 'Preview divide' }).click();
  const splitPreview = await waitForStatus(page, new RegExp(`^Divide preview for ${field}: `));
  out.push(
    check(
      'split off 2,500 m²: the preview lists 2 pieces, one of 2,500 m²',
      splitPreview.startsWith(`Divide preview for ${field}: 2 pieces: `) &&
        splitPreview.includes('2,500 m²'),
      splitPreview,
    ),
  );
  out.push(await demo.axe('divide preview, split off 2,500 m²'));
  await page.getByRole('button', { name: 'Apply divide' }).click();
  const splitApplied = await waitForStatus(page, new RegExp(`^${field} split into 2 pieces: `));
  const pieces = [
    area2(await cornersOf(page, `${field}.1`)),
    area2(await cornersOf(page, `${field}.2`)),
  ];
  const target2 = BigInt(SPLIT_OFF_M2) * 2_000_000n;
  const offs = pieces.map((p2) => Number(p2 > target2 ? p2 - target2 : target2 - p2) / 2);
  const best = Math.min(...offs);
  const rest2 = pieces[offs.indexOf(best) === 0 ? 1 : 0] ?? 0n;
  const restOff = Number(parent2 - target2 - rest2) / 2;
  out.push(
    check(
      'split off 2,500 m²: one piece within the divide tolerance of 2,500 m²',
      best <= tolerance,
      `${splitApplied} Pieces ${pieces.map(m2).join(', ')} m²; split-off piece differs ${best} mm² from 2,500 m² (tolerance ${tolerance} mm²); the rest differs ${restOff} mm² from parent - 2,500 m²`,
    ),
  );
  out.push(await demo.axe('after split off'));
  out.push(demo.noErrors());
  out.push(...(await demo.finish()));
  return out;
}
