// Split plan scenario, in the demo app: three crossing cut lines on the
// sample North field, a preview with seven pieces and their areas, apply in
// one step (one undo reverts all of it), then rename the pieces.
import { openDemo } from '../browser.ts';
import {
  addPlanLine,
  area2,
  cornersOf,
  m2,
  openSampleSet,
  parcelNames,
  parseArea,
  quadPoint,
  savedValueJson,
  selectParcel,
  settledDraftJson,
  snapBound2,
  typeAndApply,
  waitForStatus,
} from '../demo.ts';
import { type Assertion, type ScenarioContext, check, mulberry32 } from '../lib.ts';

export const covers = ['apps/demo/**', 'pnpm-lock.yaml'];

const FIELD = 'North field';
const SAMPLE_NAMES = ['North field', 'West meadow', 'South field', 'Pond meadow', 'Orchard'];
const PIECES = 7;

export default async function splitPlan(ctx: ScenarioContext): Promise<Assertion[]> {
  const out: Assertion[] = [];
  const random = mulberry32(ctx.seed);
  const jitter = (max: number): number => Math.floor(random() * (max + 1));

  const demo = await openDemo(ctx);
  const { page } = demo;
  out.push(demo.setup);
  await openSampleSet(page, demo.url('/'));
  const savedValue = await savedValueJson(page);
  const parent = await cornersOf(page, FIELD);
  const parent2 = area2(parent);

  await page.getByRole('button', { name: 'Start split plan' }).click();
  await waitForStatus(page, `Split plan for ${FIELD}. Add cut lines.`);

  // North field has four corners. In its own frame (u along its first edge,
  // v along its last, 0..1 inside), two lines cross like an X and a third,
  // across u, crosses both west of their crossing. Every line starts and
  // ends outside the field: 3 lines, 7 pieces.
  const j = (): number => jitter(5) / 100;
  const lines: [[number, number], [number, number]][] = [
    [
      [-0.05, 0.1 + j()],
      [1.05, 0.9 - j()],
    ],
    [
      [-0.05, 0.9 - j()],
      [1.05, 0.1 + j()],
    ],
  ];
  const across = 0.3 + j();
  lines.push([
    [across, -0.05],
    [across, 1.05],
  ]);
  const typed = lines.map(([[au, av], [bu, bv]]) => [
    quadPoint(parent, au, av),
    quadPoint(parent, bu, bv),
  ]);
  for (const [i, [start, end]] of typed.entries()) {
    if (start === undefined || end === undefined) throw new Error('line without ends');
    await addPlanLine(page, i + 1, start, end);
  }
  const planned = await waitForStatus(page, /^Split plan: 3 lines, \d+ pieces: .+\.$/);
  const preview = page.getByRole('region', { name: `Split plan for ${FIELD}` });
  const previewText = (await preview.textContent()) ?? '';
  const previewAreas = [...previewText.matchAll(/Piece (\d+): ([\d,.]+ (?:m²|ha))/g)].map(
    (m) => m[2] ?? '',
  );
  const previewSum = previewAreas.reduce((sum, a) => sum + parseArea(a), 0);
  const parentM2 = Number(parent2) / 2 / 1_000_000;
  out.push(
    check(
      'split plan preview: 3 crossing lines give 7 pieces, listed with areas',
      planned.startsWith(`Split plan: 3 lines, ${PIECES} pieces: `) &&
        previewAreas.length === PIECES &&
        Math.abs(previewSum - parentM2) <= PIECES * 0.5 + 1,
      `${planned} Lines (EPSG:3812 m): ${JSON.stringify(typed)}. Preview areas add up to ${previewSum} m² (parent ${parentM2} m²).`,
    ),
  );
  out.push(await demo.axe('split plan with preview'));

  // Apply as one step.
  await page.getByRole('button', { name: 'Apply split plan' }).click();
  const applied = await waitForStatus(page, new RegExp(`^${FIELD} split into ${PIECES} pieces: `));
  const pieceNames = Array.from({ length: PIECES }, (_, i) => `${FIELD}.${i + 1}`);
  const appliedValue = await settledDraftJson(page, (json) => json !== 'null');
  const appliedAreas = [...applied.matchAll(/\.\d+, ([\d,.]+ (?:m²|ha))/g)].map((m) => m[1] ?? '');
  out.push(
    check(
      'apply: seven pieces with the previewed areas',
      pieceNames.every((n) => applied.includes(n)) &&
        JSON.stringify(appliedAreas.toSorted()) === JSON.stringify(previewAreas.toSorted()),
      applied,
    ),
  );

  // Exact areas from each piece's corner table.
  const pieces2: bigint[] = [];
  for (const name of pieceNames) pieces2.push(area2(await cornersOf(page, name)));
  const sum2 = pieces2.reduce((a, b) => a + b, 0n);
  const delta2 = sum2 > parent2 ? sum2 - parent2 : parent2 - sum2;
  const bound2 = snapBound2(parent, 2);
  out.push(
    check(
      'apply: the pieces add up to the parent (within the grid snapping bound)',
      Number(delta2) <= bound2,
      `pieces ${pieces2.map(m2).join(' + ')} = ${m2(sum2)} m²; parent ${m2(parent2)} m²; difference ${Number(delta2) / 2} mm² (bound ${bound2 / 2} mm²)`,
    ),
  );

  // One undo reverts the whole plan, neighbours included.
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await waitForStatus(page, 'Undone.');
  const undoneNames = await parcelNames(page);
  const undoneValue = await settledDraftJson(page, (json) => json === savedValue);
  out.push(
    check(
      'one undo reverts the whole plan: the saved sample value is back',
      JSON.stringify(undoneNames.toSorted()) === JSON.stringify(SAMPLE_NAMES.toSorted()) &&
        undoneValue === savedValue,
      `names ${undoneNames.join(', ')}; value ${undoneValue === savedValue ? 'identical to the saved set' : 'differs from the saved set'}`,
    ),
  );
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await waitForStatus(page, 'Redone.');
  const redoneValue = await settledDraftJson(page, (json) => json === appliedValue);
  out.push(
    check(
      'redo applies the plan again in one step',
      redoneValue === appliedValue,
      `value ${redoneValue === appliedValue ? 'identical' : 'differs'}`,
    ),
  );

  // Rename every piece in the parcel table.
  const newNames = pieceNames.map((_, i) => `Plot ${String.fromCharCode(65 + i)}`);
  for (const [i, name] of pieceNames.entries()) {
    const to = newNames[i] ?? '';
    await typeAndApply(page.getByRole('textbox', { name: `Name of ${name}`, exact: true }), to);
    await waitForStatus(page, `Renamed to ${to}.`);
  }
  const renamedValue = await settledDraftJson(page, (json) =>
    newNames.every((n) => json.includes(`"name":"${n}"`)),
  );
  const names = await parcelNames(page);
  const valueNames = (
    JSON.parse(renamedValue) as { features: { properties: { name: string } }[] }
  ).features.map((f) => f.properties.name);
  out.push(
    check(
      'pieces renamed: the table and the editor value carry the new names',
      newNames.every((n) => names.includes(n) && valueNames.includes(n)) &&
        !names.some((n) => n.startsWith(`${FIELD}.`)),
      `table: ${names.join(', ')}`,
    ),
  );
  await selectParcel(page, newNames[0] ?? '');
  out.push(await demo.axe('renamed pieces, first piece selected'));
  out.push(demo.noErrors());
  out.push(...(await demo.finish()));
  return out;
}
